import crypto from 'node:crypto';
import {
  claimAgentKeypair,
  channelKeypair,
  demoActorKeypair,
  demoActorsEnabled,
  ensureTestnetAccount,
  isValidPublicKey,
  randomChannelIndex,
} from '@/lib/stellar/accounts';
import {
  claimableBalanceStatus,
  fetchBaseFee,
  findClaimingTransaction,
  loadAccount,
  submitTx,
  type TxErrorInfo,
} from '@/lib/stellar/network';
import { assembleSignedTransaction, buildGroupAttempt, buildLockTransaction, extractPlayerSignature, signXdrWithKeypair } from '@/lib/stellar/tx';
import {
  GROUP_KEYS,
  MAX_GROUPS,
  SEATS_PER_GROUP,
  STALE_SUBMIT_MS,
  isGroupKey,
  type GroupError,
  type GroupKey,
  type GroupRecord,
  type PlayerRecord,
  type SlotRecord,
  type WalletKind,
} from '@/lib/shared/types';
import { parseXlmToStroops, stroopsToXlm } from '@/lib/shared/price';
import { ApiError } from './errors';
import { getStore, withKeyLock, type StorageAdapter } from './store';

const SLOT_PREFIX = 'slots/';
const slotPath = (id: string) => `${SLOT_PREFIX}${id}.json`;
const MIN_PRICE_STROOPS = 1_000_000; // 0.1 XLM
const MAX_PRICE_STROOPS = 10_000_000_000; // 1,000 XLM

export interface CreateSlotInput {
  venueName: string;
  court: string;
  startsAt: string;
  priceXlm: string;
  notes?: string;
  venue: string;
  demo?: boolean;
  seed?: boolean;
}

export interface JoinGroupInput {
  name: string;
  address: string;
  wallet?: WalletKind;
}

async function store(): Promise<StorageAdapter> {
  return getStore();
}

function findGroup(slot: SlotRecord, key: GroupKey): GroupRecord {
  const group = slot.groups.find((g) => g.key === key);
  if (!group) throw new ApiError(404, 'group_not_found', 'That group does not exist for this court.');
  return group;
}

function cleanText(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new ApiError(400, 'invalid_input', `${field} is required.`, { fields: { [field]: 'Required' } });
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length < min || cleaned.length > max) {
    throw new ApiError(400, 'invalid_input', `${field} must be ${min}–${max} characters.`, {
      fields: { [field]: `${min}–${max} characters` },
    });
  }
  return cleaned;
}

export async function createSlot(input: CreateSlotInput): Promise<SlotRecord> {
  const fields: Record<string, string> = {};
  let venueName = '';
  let court = '';
  try {
    venueName = cleanText(input.venueName, 'Venue name', 2, 48);
  } catch {
    fields.venueName = '2–48 characters';
  }
  try {
    court = cleanText(input.court, 'Court', 2, 32);
  } catch {
    fields.court = '2–32 characters';
  }

  const startsAtDate = new Date(input.startsAt);
  const now = Date.now();
  if (Number.isNaN(startsAtDate.getTime())) {
    fields.startsAt = 'Choose a valid date and time';
  } else if (startsAtDate.getTime() < now - 60_000) {
    fields.startsAt = 'Choose a time in the future';
  } else if (startsAtDate.getTime() > now + 180 * 86_400_000) {
    fields.startsAt = 'Choose a time within the next 180 days';
  }

  const priceStroops = parseXlmToStroops(String(input.priceXlm ?? ''));
  if (priceStroops === null || priceStroops < MIN_PRICE_STROOPS || priceStroops > MAX_PRICE_STROOPS) {
    fields.priceXlm = 'Enter 0.1–1,000 XLM with up to 7 decimals';
  }

  if (!isValidPublicKey(String(input.venue ?? ''))) {
    fields.venue = 'Enter a valid Stellar testnet payout address';
  }

  let notes: string | undefined;
  if (input.notes !== undefined && String(input.notes).trim() !== '') {
    if (typeof input.notes !== 'string' || input.notes.trim().length > 240) {
      fields.notes = '240 characters max';
    } else {
      notes = input.notes.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  if (Object.keys(fields).length > 0) {
    throw new ApiError(400, 'invalid_input', 'Check the highlighted fields.', { fields });
  }

  const startsAt = startsAtDate.toISOString();
  const priceXlm = stroopsToXlm(priceStroops as number);
  const claimAgent = claimAgentKeypair();

  // Make sure the claim agent exists and can pay for the 1-stroop lock + reserve.
  await ensureTestnetAccount(claimAgent.publicKey());

  const s = await store();
  for (let idTry = 0; idTry < 4; idTry++) {
    const slotId = crypto.randomBytes(5).toString('hex');
    if (await s.readDoc<SlotRecord>(slotPath(slotId))) continue;

    let lastError: TxErrorInfo | null = null;
    let lockResult: { hash: string; ledger: number; balanceId: string; termsHash: string; fee: string } | null = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const account = await loadAccount(claimAgent.publicKey());
        const baseFee = await fetchBaseFee();
        const built = buildLockTransaction(claimAgent, account, baseFee, {
          slotId,
          venue: input.venue,
          court,
          startsAt,
          priceStroops: priceStroops as number,
        });
        built.tx.sign(claimAgent);
        const res = await submitTx(built.tx);
        if (res.ok) {
          lockResult = { hash: res.hash, ledger: res.ledger, balanceId: built.balanceId, termsHash: built.termsHash, fee: built.fee };
          break;
        }
        lastError = res.error;
        if (res.error.codes?.transaction === 'tx_bad_seq') continue;
        break;
      } catch (err) {
        lastError = { message: err instanceof Error ? err.message : String(err) };
        // Network hiccup: briefly reload and try again.
      }
    }

    if (!lockResult) {
      throw new ApiError(502, 'lock_failed', `Could not lock this slot on Stellar testnet. ${lastError?.codes?.transaction ?? lastError?.message ?? 'Try again.'}`.trim());
    }

    // Wait briefly for Horizon to index the new claimable balance.
    let visible = false;
    for (let i = 0; i < 4; i++) {
      const entry = await claimableBalanceStatus(lockResult.balanceId);
      if (entry.status === 200) {
        visible = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (!visible) {
      throw new ApiError(502, 'lock_not_visible', 'The lock transaction landed but Horizon has not indexed the claimable balance yet. Try publishing again in a moment.');
    }

    const iso = new Date().toISOString();
    const record: SlotRecord = {
      id: slotId,
      createdAt: iso,
      updatedAt: iso,
      venueName,
      court,
      startsAt,
      priceXlm,
      priceStroops: priceStroops as number,
      ...(notes ? { notes } : {}),
      venue: input.venue,
      claimAgent: claimAgent.publicKey(),
      balanceId: lockResult.balanceId,
      termsHash: lockResult.termsHash,
      lockTxHash: lockResult.hash,
      lockLedger: lockResult.ledger,
      status: 'open',
      groups: [],
      ...(input.demo ? { demo: true } : {}),
      ...(input.seed ? { seed: true } : {}),
    };
    try {
      await s.writeDoc(slotPath(slotId), record, { createOnly: true });
      return record;
    } catch (err) {
      if (err instanceof Error && err.name === 'ConflictError') continue;
      throw err;
    }
  }
  throw new ApiError(500, 'slot_id_failed', 'Could not allocate a slot ID. Try again.');
}

async function readSlot(slotId: string): Promise<SlotRecord | null> {
  const s = await store();
  const doc = await s.readDoc<SlotRecord>(slotPath(slotId));
  return doc?.data ?? null;
}

async function readSlotOrThrow(slotId: string): Promise<SlotRecord> {
  const slot = await readSlot(slotId);
  if (!slot) throw new ApiError(404, 'slot_not_found', 'That released court could not be found.');
  return slot;
}

async function mutateSlot<T>(slotId: string, mutator: (draft: SlotRecord) => Promise<T> | T): Promise<{ slot: SlotRecord; result: T }> {
  const s = await store();
  return withKeyLock(`slot:${slotId}`, async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const doc = await s.readDoc<SlotRecord>(slotPath(slotId));
      if (!doc) throw new ApiError(404, 'slot_not_found', 'That released court could not be found.');
      const draft = structuredClone(doc.data);
      const result = await mutator(draft);
      draft.updatedAt = new Date().toISOString();
      try {
        await s.writeDoc(slotPath(slotId), draft, { etag: doc.etag });
        return { slot: draft, result };
      } catch (err) {
        if (err instanceof Error && err.name === 'ConflictError') {
          await new Promise((resolve) => setTimeout(resolve, 25 + Math.random() * 90));
          continue;
        }
        throw err;
      }
    }
    throw new ApiError(409, 'busy', 'The slot is being updated by another request. Try again.');
  });
}

async function loadChannelAccount(group: GroupRecord): Promise<Awaited<ReturnType<typeof loadAccount>>> {
  try {
    return await loadAccount(group.channel);
  } catch {
    // Channel may not exist yet on a fresh deployment or local reset.
    await ensureTestnetAccount(group.channel);
    return loadAccount(group.channel);
  }
}

export async function createGroup(slotId: string, requestedKey?: string): Promise<SlotRecord> {
  if (requestedKey !== undefined && !isGroupKey(requestedKey)) {
    throw new ApiError(400, 'invalid_group', 'Group must be A or B.');
  }
  const snapshot = await readSlotOrThrow(slotId);
  if (snapshot.status !== 'open') throw new ApiError(409, 'slot_settled', 'This court has already been settled.');
  const freeKeys = GROUP_KEYS.filter((k) => !snapshot.groups.some((g) => g.key === k));
  if (freeKeys.length === 0 || snapshot.groups.length >= MAX_GROUPS) {
    throw new ApiError(409, 'groups_full', 'Both group lanes already exist for this court.');
  }
  const key: GroupKey = (requestedKey as GroupKey | undefined) ?? freeKeys[0];
  if (snapshot.groups.some((g) => g.key === key)) {
    throw new ApiError(409, 'group_exists', `Group ${key} already exists.`);
  }

  // Allocate and fund this group's own fee channel before touching the slot.
  const channelIndex = randomChannelIndex();
  const channel = channelKeypair(channelIndex).publicKey();
  await ensureTestnetAccount(channel);

  const { slot } = await mutateSlot(slotId, (draft) => {
    if (draft.status !== 'open') throw new ApiError(409, 'slot_settled', 'This court has already been settled.');
    if (draft.groups.length >= MAX_GROUPS || draft.groups.some((g) => g.key === key)) {
      throw new ApiError(409, 'group_exists', `Group ${key} already exists.`);
    }
    draft.groups.push({
      key,
      name: `Group ${key}`,
      channelIndex,
      channel,
      createdAt: new Date().toISOString(),
      players: [],
      status: 'collecting',
    });
    draft.groups.sort((a, b) => a.key.localeCompare(b.key));
  });
  return slot;
}

export async function joinGroup(slotId: string, groupKey: GroupKey, input: JoinGroupInput): Promise<SlotRecord> {
  const name = cleanText(input.name, 'Player name', 1, 24);
  const address = typeof input.address === 'string' ? input.address.trim() : '';
  if (!isValidPublicKey(address)) {
    throw new ApiError(400, 'invalid_address', 'Enter a valid Stellar testnet wallet address.', { fields: { address: 'Invalid Stellar address' } });
  }
  const wallet: WalletKind = input.wallet === 'freighter' ? 'freighter' : 'burner';

  const { slot } = await mutateSlot(slotId, async (draft) => {
    if (draft.status !== 'open') throw new ApiError(409, 'slot_settled', 'This court has already been settled. No XLM was charged.');
    const group = findGroup(draft, groupKey);
    if (group.status !== 'collecting') {
      throw new ApiError(409, 'group_locked', 'This group has already moved past seat selection.');
    }
    if (group.players.length >= SEATS_PER_GROUP) {
      throw new ApiError(409, 'group_full', 'All four seats in this group are taken. Open the other group lane instead.');
    }
    if (group.players.some((p) => p.address === address)) {
      throw new ApiError(409, 'address_in_group', 'That wallet already holds a seat in this group. Each seat needs its own testnet wallet.');
    }

    const nowIso = new Date().toISOString();
    const seat = group.players.length;
    const player: PlayerRecord = { seat, name, address, wallet, joinedAt: nowIso };
    group.players.push(player);
    group.lastError = undefined;

    if (group.players.length === SEATS_PER_GROUP) {
      const channelAccount = await loadChannelAccount(group);
      const baseFee = await fetchBaseFee();
      group.attempt = buildGroupAttempt(draft, group, channelAccount, baseFee, Date.now());
      group.status = 'collecting';
    }
  });
  return slot;
}

export async function refreshAttempt(slotId: string, groupKey: GroupKey): Promise<SlotRecord> {
  const { slot } = await mutateSlot(slotId, async (draft) => {
    if (draft.status !== 'open') throw new ApiError(409, 'slot_settled', 'This court has already been settled.');
    const group = findGroup(draft, groupKey);
    if (group.status !== 'collecting') {
      throw new ApiError(409, 'group_locked', 'This group is already sending its checkout.');
    }
    if (group.players.length !== SEATS_PER_GROUP) {
      throw new ApiError(409, 'checkout_not_ready', 'All four seats must be filled first.');
    }
    const previousAttempt = group.attempt;
    const channelAccount = await loadChannelAccount(group);
    const baseFee = await fetchBaseFee();
    group.attempt = buildGroupAttempt(draft, { players: group.players, attempt: previousAttempt }, channelAccount, baseFee, Date.now());
    group.lastError = undefined;
    for (const p of group.players) delete p.signedAt;
  });
  return slot;
}

export interface RecordSignatureResult {
  slot: SlotRecord;
  complete: boolean;
  submitted: boolean;
}

export async function recordSignature(
  slotId: string,
  groupKey: GroupKey,
  seat: number,
  signedXdr: string,
  options: { autoSubmit?: boolean } = {},
): Promise<RecordSignatureResult> {
  if (!Number.isInteger(seat) || seat < 0 || seat >= SEATS_PER_GROUP) {
    throw new ApiError(400, 'invalid_seat', 'Seat must be 0–3.');
  }
  if (typeof signedXdr !== 'string' || signedXdr.length === 0) {
    throw new ApiError(400, 'invalid_signature', 'Missing signed transaction.');
  }

  const snapshot = await readSlotOrThrow(slotId);
  if (snapshot.status !== 'open') {
    throw new ApiError(409, 'slot_settled', 'This court has already been settled. No XLM was charged.');
  }
  const snapshotGroup = findGroup(snapshot, groupKey);
  if (snapshotGroup.status === 'won' || snapshotGroup.status === 'lost' || snapshotGroup.status === 'closed') {
    throw new ApiError(409, 'group_closed', 'This group is closed.');
  }
  if (!snapshotGroup.attempt) {
    throw new ApiError(409, 'checkout_not_ready', 'All four seats must be filled before signing.');
  }
  const snapshotPlayer = snapshotGroup.players.find((p) => p.seat === seat);
  if (!snapshotPlayer) throw new ApiError(404, 'player_not_found', 'That seat has not been taken yet.');

  if (snapshotGroup.attempt.signatures[String(seat)]) {
    if (options.autoSubmit === false) return { slot: snapshot, complete: snapshotGroup.status === 'ready', submitted: false };
    const finalSlot = await submitGroup(slotId, groupKey);
    return { slot: finalSlot, complete: true, submitted: true };
  }

  // Expired signing window: replace the checkout (new sequence/timebounds) and ask everyone to sign again.
  if (Date.now() >= Date.parse(snapshotGroup.attempt.expiresAt)) {
    await refreshAttempt(slotId, groupKey);
    throw new ApiError(409, 'attempt_refreshed', 'The signing window refreshed. Sign the new checkout to continue. Nobody was charged.');
  }

  const signature = extractPlayerSignature(signedXdr, snapshotPlayer.address, snapshotGroup.attempt.hash);
  if (!signature) {
    throw new ApiError(400, 'invalid_signature', 'That signature does not match this seat or this checkout.');
  }
  const verifiedHash = snapshotGroup.attempt.hash;

  let outcome: { complete: boolean };
  let updated: SlotRecord;
  try {
    const mutated = await mutateSlot(slotId, (draft) => {
      if (draft.status !== 'open') throw new ApiError(409, 'slot_settled', 'This court has already been settled. No XLM was charged.');
      const group = findGroup(draft, groupKey);
      if (group.status === 'won' || group.status === 'lost' || group.status === 'closed') {
        throw new ApiError(409, 'group_closed', 'This group is closed.');
      }
      if (!group.attempt) throw new ApiError(409, 'checkout_not_ready', 'The checkout is not ready.');
      if (group.attempt.hash !== verifiedHash) {
        throw new ApiError(409, 'attempt_changed', 'The checkout changed while you were signing. Reload and sign again. Nobody was charged.');
      }
      if (Date.now() >= Date.parse(group.attempt.expiresAt)) {
        throw new ApiError(409, 'attempt_expired', 'The signing window expired. Reload and sign again.');
      }
      const player = group.players.find((p) => p.seat === seat);
      if (!player) throw new ApiError(404, 'player_not_found', 'That seat has not been taken yet.');
      if (player.address !== snapshotPlayer.address) {
        throw new ApiError(409, 'seat_changed', 'That seat changed hands. Reload the group.');
      }
      const nowIso = new Date().toISOString();
      group.attempt.signatures[String(seat)] = {
        seat,
        address: player.address,
        signature,
        signedAt: nowIso,
      };
      player.signedAt = nowIso;
      group.lastError = undefined;
      const count = Object.keys(group.attempt.signatures).length;
      if (count === SEATS_PER_GROUP) group.status = 'ready';
      return { complete: count === SEATS_PER_GROUP };
    });
    outcome = mutated.result;
    updated = mutated.slot;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'attempt_expired') {
      await refreshAttempt(slotId, groupKey);
      throw new ApiError(409, 'attempt_refreshed', 'The signing window refreshed. Sign the new checkout to continue. Nobody was charged.');
    }
    throw err;
  }

  if (outcome.complete && options.autoSubmit !== false) {
    const finalSlot = await submitGroup(slotId, groupKey);
    return { slot: finalSlot, complete: true, submitted: true };
  }
  return { slot: updated, complete: outcome.complete, submitted: false };
}

function isSlotTakenError(error: TxErrorInfo): boolean {
  return error.codes?.transaction === 'tx_failed' && error.codes?.operations?.[0] === 'op_does_not_exist';
}

function describeFailure(error: TxErrorInfo, group: GroupRecord, price: string): GroupError {
  const tx = error.codes?.transaction;
  const ops = error.codes?.operations ?? [];
  const failedOp = ops.find((code) => code !== 'op_success');
  const at = new Date().toISOString();
  const base = { at, opCodes: ops };
  if (tx === 'tx_too_late') {
    return { ...base, code: 'expired', message: 'The signing window expired before the checkout landed. Nobody was charged. Sign the fresh checkout to try again.' };
  }
  if (tx === 'tx_bad_seq') {
    return { ...base, code: 'sequence', message: 'The fee channel sequence changed while sending. Nobody was charged. Sign the fresh checkout to try again.' };
  }
  if (tx === 'tx_bad_auth' || tx === 'tx_bad_auth_extra') {
    return { ...base, code: 'auth', message: 'The network rejected a signature before applying anything. Nobody was charged. Sign the fresh checkout to try again.' };
  }
  if (ops.includes('op_underfunded') || ops.includes('op_low_reserve')) {
    const idx = ops.findIndex((code) => code === 'op_underfunded' || code === 'op_low_reserve');
    const seat = idx > 0 ? idx - 1 : -1;
    const player = group.players.find((p) => p.seat === seat);
    const who = player ? `${player.name}'s test wallet` : 'A player’s test wallet';
    return {
      ...base,
      code: 'underfunded',
      ...(seat >= 0 ? { seat } : {}),
      message: `${who} could not cover the ${price} test XLM share. Stellar rolled back every payment, so nobody was charged. Top up that wallet, then sign the fresh checkout.`,
    };
  }
  return {
    ...base,
    code: tx || failedOp || 'failed',
    message: `Stellar rolled back the whole checkout (${failedOp ?? tx ?? 'unknown error'}). Nobody was charged. Sign the fresh checkout to try again.`,
  };
}

async function finalizeWin(slotId: string, groupKey: GroupKey, txHash: string, ledger: number, fallbackTermsHash?: string): Promise<{ slot: SlotRecord }> {
  return mutateSlot(slotId, (draft) => {
    const group = findGroup(draft, groupKey);
    const now = new Date().toISOString();
    if (draft.status === 'settled') {
      if (draft.winnerGroupKey === groupKey) {
        group.status = 'won';
        group.result = { outcome: 'won', txHash, ledger, at: group.result?.at ?? now };
        group.submittingAt = undefined;
        group.lastError = undefined;
      }
      return;
    }
    draft.status = 'settled';
    draft.winnerGroupKey = groupKey;
    draft.winningTxHash = txHash;
    draft.winningLedger = ledger;
    draft.settledAt = now;
    group.status = 'won';
    group.result = { outcome: 'won', txHash, ledger, at: now };
    group.submittingAt = undefined;
    group.lastError = undefined;

    for (const other of draft.groups) {
      if (other.key === groupKey) continue;
      if (other.result?.reason === 'slot_taken') {
        // Keep the concrete losing-transaction receipt.
        other.status = 'lost';
        other.submittingAt = undefined;
        continue;
      }
      other.status = 'lost';
      other.result = { outcome: 'lost', reason: 'not_submitted', at: now };
      other.submittingAt = undefined;
    }
  });
}

async function finalizeLost(slotId: string, groupKey: GroupKey, txHash: string, errorCode: string): Promise<{ slot: SlotRecord }> {
  return mutateSlot(slotId, (draft) => {
    const group = findGroup(draft, groupKey);
    if (group.status === 'won') return;
    const now = new Date().toISOString();
    group.status = 'lost';
    group.result = { outcome: 'lost', reason: 'slot_taken', txHash, errorCode, at: now };
    group.submittingAt = undefined;
    group.lastError = undefined;
  });
}

async function finalizeUncertain(slotId: string, groupKey: GroupKey, attemptHash: string, error: TxErrorInfo): Promise<{ slot: SlotRecord }> {
  return mutateSlot(slotId, (draft) => {
    const group = findGroup(draft, groupKey);
    if (draft.status === 'settled') {
      if (group.status !== 'won') {
        group.status = 'lost';
        if (group.result?.reason !== 'slot_taken') {
          group.result = { outcome: 'lost', reason: 'not_submitted', at: new Date().toISOString() };
        }
        group.submittingAt = undefined;
      }
      return;
    }
    if (group.status !== 'submitting' || group.attempt?.hash !== attemptHash) return;
    group.status = 'ready';
    group.submittingAt = undefined;
    group.lastError = {
      code: 'network_uncertain',
      message: 'We could not confirm the network response. Retrying is safe — the same signed checkout can never charge twice.',
      at: new Date().toISOString(),
      txHash: attemptHash,
      ...(error.codes?.operations ? { opCodes: error.codes.operations } : {}),
    };
  });
}

async function finalizeRetryableFailure(slotId: string, groupKey: GroupKey, attemptHash: string, error: TxErrorInfo): Promise<{ slot: SlotRecord }> {
  return mutateSlot(slotId, async (draft) => {
    const group = findGroup(draft, groupKey);
    if (draft.status === 'settled') {
      if (group.status !== 'won') {
        group.status = 'lost';
        if (group.result?.reason !== 'slot_taken') {
          group.result = { outcome: 'lost', reason: 'not_submitted', at: new Date().toISOString() };
        }
        group.submittingAt = undefined;
      }
      return;
    }
    if (group.status !== 'submitting' || group.attempt?.hash !== attemptHash) return;

    const oldAttempt = group.attempt;
    const failure = { ...describeFailure(error, group, draft.priceXlm), txHash: attemptHash };
    group.status = 'collecting';
    group.submittingAt = undefined;
    group.result = undefined;
    group.lastError = failure;
    for (const p of group.players) delete p.signedAt;

    try {
      const channelAccount = await loadChannelAccount(group);
      const baseFee = await fetchBaseFee();
      group.attempt = buildGroupAttempt(draft, { players: group.players, attempt: oldAttempt }, channelAccount, baseFee, Date.now());
    } catch {
      group.attempt = undefined;
      group.lastError = {
        ...failure,
        message: `${failure.message} We could not prepare a fresh checkout yet; reload the group in a moment.`,
      };
    }
  });
}

export async function submitGroup(slotId: string, groupKey: GroupKey): Promise<SlotRecord> {
  const claim = await mutateSlot(slotId, (draft) => {
    if (draft.status !== 'open') return null;
    const group = findGroup(draft, groupKey);
    if (!group.attempt || Object.keys(group.attempt.signatures).length !== SEATS_PER_GROUP) return null;
    const now = Date.now();
    if (group.status === 'submitting') {
      const started = group.submittingAt ? Date.parse(group.submittingAt) : 0;
      if (now - started < STALE_SUBMIT_MS) return null;
    } else if (group.status !== 'ready') {
      return null;
    }
    group.status = 'submitting';
    group.submittingAt = new Date(now).toISOString();
    return {
      attempt: structuredClone(group.attempt),
      channelIndex: group.channelIndex,
      termsHash: draft.termsHash,
    };
  });

  if (!claim.result) {
    if (claim.slot.status === 'settled') {
      // A late submit request after someone else won: leave the closed receipt intact.
      return claim.slot;
    }
    return claim.slot;
  }

  const { attempt, channelIndex, termsHash } = claim.result;
  let tx;
  try {
    tx = assembleSignedTransaction(attempt, channelKeypair(channelIndex), claimAgentKeypair(), termsHash);
  } catch (err) {
    const failure: TxErrorInfo = { message: err instanceof Error ? err.message : String(err), status: 400 };
    return (await finalizeRetryableFailure(slotId, groupKey, attempt.hash, failure)).slot;
  }

  const res = await submitTx(tx);
  if (res.ok) {
    return (await finalizeWin(slotId, groupKey, res.hash, res.ledger)).slot;
  }
  if (isSlotTakenError(res.error)) {
    await finalizeLost(slotId, groupKey, attempt.hash, 'op_does_not_exist');
    return (await reconcileSlot(slotId)).slot;
  }
  if (res.uncertain) {
    return (await finalizeUncertain(slotId, groupKey, attempt.hash, res.error)).slot;
  }
  return (await finalizeRetryableFailure(slotId, groupKey, attempt.hash, res.error)).slot;
}

/**
 * Recover the winner from Horizon if a group learned its lock was consumed before the
 * winning request wrote its result. Looks up the claim transaction that spent the lock.
 */
export async function reconcileSlot(slotId: string): Promise<{ slot: SlotRecord }> {
  const current = await readSlotOrThrow(slotId);
  if (current.status === 'settled') return { slot: current };

  const entry = await claimableBalanceStatus(current.balanceId);
  if (entry.status !== 404) return { slot: current };

  const claiming = await findClaimingTransaction(current);
  if (!claiming) return { slot: current };

  return mutateSlot(slotId, (draft) => {
    if (draft.status === 'settled') return;
    const now = new Date().toISOString();
    draft.status = 'settled';
    draft.winningTxHash = claiming.hash;
    draft.winningLedger = claiming.ledger;
    draft.settledAt = now;

    const winner = draft.groups.find((g) => g.attempt?.hash === claiming.hash);
    if (winner) {
      draft.winnerGroupKey = winner.key;
      winner.status = 'won';
      winner.result = { outcome: 'won', txHash: claiming.hash, ledger: claiming.ledger, at: now };
      winner.submittingAt = undefined;
      winner.lastError = undefined;
    }
    for (const group of draft.groups) {
      if (winner && group.key === winner.key) continue;
      if (group.result?.reason === 'slot_taken') {
        group.status = 'lost';
        group.submittingAt = undefined;
        continue;
      }
      group.status = 'lost';
      group.result = { outcome: 'lost', reason: 'not_submitted', at: now };
      group.submittingAt = undefined;
    }
  });
}

/**
 * Public read with bounded self-healing: stale submissions are retried, ready groups are
 * sent, and a consumed lock with a missing winner is reconstructed from Horizon.
 */
export async function getSlot(slotId: string, options: { recover?: boolean } = {}): Promise<SlotRecord> {
  let slot = await readSlotOrThrow(slotId);
  const recover = options.recover !== false;
  if (!recover || slot.status !== 'open') return slot;

  for (const group of slot.groups) {
    if (slot.status !== 'open') break;
    const stale =
      group.status === 'submitting' &&
      group.submittingAt !== undefined &&
      Date.now() - Date.parse(group.submittingAt) >= STALE_SUBMIT_MS;
    if (group.status === 'ready' || stale) {
      try {
        slot = await submitGroup(slotId, group.key);
      } catch {
        slot = await readSlotOrThrow(slotId);
      }
    }
  }

  if (slot.status === 'open' && slot.groups.some((g) => g.result?.reason === 'slot_taken')) {
    slot = (await reconcileSlot(slotId)).slot;
  }
  return slot;
}

export async function listSlots(limit = 24): Promise<SlotRecord[]> {
  const s = await store();
  const paths = await s.listDocs(SLOT_PREFIX);
  const docs = await Promise.all(paths.map((p) => s.readDoc<SlotRecord>(p)));
  return docs
    .map((d) => d?.data)
    .filter((slot): slot is SlotRecord => Boolean(slot))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Scripted live race demo: every step runs the same service functions */
/* against real Stellar testnet.                                      */
/* ------------------------------------------------------------------ */

const globalDemo = globalThis as typeof globalThis & { __lastcourtDemoStartedAt?: number };

export async function runDemoRace(): Promise<SlotRecord> {
  if (!demoActorsEnabled()) {
    throw new ApiError(503, 'demo_disabled', 'The live race demo is not enabled on this deployment.');
  }
  const lastStarted = globalDemo.__lastcourtDemoStartedAt ?? 0;
  if (Date.now() - lastStarted < 7_000) {
    throw new ApiError(429, 'demo_busy', 'A live race just ran. Give it a few seconds, then run another.');
  }
  globalDemo.__lastcourtDemoStartedAt = Date.now();

  return withKeyLock('demo-race', async () => {
    const venueActor = demoActorKeypair('venue');
    const labels = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'];
    const namesA = ['Ada', 'Bode', 'Chidi', 'Dayo'];
    const namesB = ['Efe', 'Femi', 'Gozie', 'Hauwa'];

    // Fund the reusable demo actors if they do not exist yet (test XLM only).
    await Promise.all([ensureTestnetAccount(venueActor.publicKey()), ...labels.map((l) => ensureTestnetAccount(demoActorKeypair(l).publicKey()))]);

    const startsAt = nextDemoStartTime();
    const slot = await createSlot({
      venueName: 'Harbour Padel Club',
      court: 'Court 2',
      startsAt,
      priceXlm: '12',
      notes: 'Scripted live race: both groups collected four real signatures, then both transactions were sent at the same instant on Stellar testnet.',
      venue: venueActor.publicKey(),
      demo: true,
    });

    await createGroup(slot.id, 'A');
    await createGroup(slot.id, 'B');

    await Promise.all(
      (['A', 'B'] as const).map(async (key) => {
        const names = key === 'A' ? namesA : namesB;
        const actors = key === 'A' ? labels.slice(0, 4) : labels.slice(4);
        for (let seat = 0; seat < SEATS_PER_GROUP; seat++) {
          await joinGroup(slot.id, key, {
            name: names[seat],
            address: demoActorKeypair(actors[seat]).publicKey(),
            wallet: 'burner',
          });
        }
      }),
    );

    // Collect all eight signatures first without auto-submitting either group.
    for (const key of ['A', 'B'] as const) {
      const actors = key === 'A' ? labels.slice(0, 4) : labels.slice(4);
      const current = await readSlotOrThrow(slot.id);
      const group = findGroup(current, key);
      if (!group.attempt) throw new ApiError(502, 'demo_failed', 'A demo group did not prepare its checkout.');
      const signedXdr = signXdrWithKeypair(group.attempt.xdr, demoActorKeypair(actors[0]));
      for (let seat = 0; seat < SEATS_PER_GROUP; seat++) {
        const sigXdr = seat === 0 ? signedXdr : signXdrWithKeypair(group.attempt.xdr, demoActorKeypair(actors[seat]));
        await recordSignature(slot.id, key, seat, sigXdr, { autoSubmit: false });
      }
    }

    // Race both fully signed groups at the same instant.
    const results = await Promise.allSettled([submitGroup(slot.id, 'A'), submitGroup(slot.id, 'B')]);
    let final = await readSlotOrThrow(slot.id);
    if (final.status !== 'settled') {
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        final = (await reconcileSlot(slot.id)).slot;
      }
      if (final.status !== 'settled') {
        final = await getSlot(slot.id, { recover: true });
      }
    }
    if (final.status !== 'settled' || !final.winnerGroupKey) {
      throw new ApiError(502, 'demo_failed', 'The live race could not settle a winner. Try again in a moment.');
    }
    return final;
  });
}

function nextDemoStartTime(): string {
  const d = new Date();
  d.setUTCSeconds(0, 0);
  if (d.getUTCMinutes() < 30) {
    d.setUTCMinutes(30);
    d.setUTCHours(d.getUTCHours() + 2);
  } else {
    d.setUTCMinutes(0);
    d.setUTCHours(d.getUTCHours() + 3);
  }
  return d.toISOString();
}
