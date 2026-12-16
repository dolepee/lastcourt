import {
  Account,
  Asset,
  Claimant,
  Keypair,
  Memo,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

type TxSource = ConstructorParameters<typeof TransactionBuilder>[0];
import { NETWORK_PASSPHRASE, XLM_LOCK_AMOUNT } from './config';
import { hexOf, transactionFromXdr } from './network';
import { termsHash } from './terms';
import type { AttemptRecord, GroupRecord, SlotRecord, SlotTerms } from '@/lib/shared/types';
import { ATTEMPT_TTL_SECONDS, SEATS_PER_GROUP } from '@/lib/shared/types';
import { stroopsToAmount } from '@/lib/shared/price';

export interface LockBuildResult {
  tx: Transaction;
  terms: SlotTerms;
  termsHash: string;
  balanceId: string;
  fee: string;
}

export interface NewSlotTermsInput {
  slotId: string;
  venue: string;
  court: string;
  startsAt: string;
  priceStroops: number;
}

/**
 * Build the venue's released-slot lock: a 1-stroop claimable balance whose
 * claimant is the dedicated claim agent. The memo commits to the final terms,
 * including the balance ID that is only known after the operation is built.
 */
export function buildLockTransaction(
  claimAgent: Keypair,
  claimAgentAccount: TxSource,
  baseFee: number,
  input: NewSlotTermsInput,
): LockBuildResult {
  const fee = String(Math.max(100, baseFee));
  const sequence = claimAgentAccount.sequenceNumber();
  const createLockOp = () =>
    Operation.createClaimableBalance({
      asset: Asset.native(),
      amount: XLM_LOCK_AMOUNT,
      claimants: [new Claimant(claimAgent.publicKey(), Claimant.predicateUnconditional())],
    });

  // TransactionBuilder.build() advances the source account's sequence number. Probe with a
  // throwaway clone to learn the balance ID, then build the real transaction from a fresh clone
  // at the same sequence. Balance IDs derive from (source, sequence, op index), not tx bytes.
  const probe = new TransactionBuilder(new Account(claimAgent.publicKey(), sequence), {
    fee,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(createLockOp())
    .setTimeout(180)
    .build();
  const balanceId = probe.getClaimableBalanceId(0);

  const terms: SlotTerms = {
    v: 1,
    slotId: input.slotId,
    venue: input.venue,
    court: input.court,
    startsAt: input.startsAt,
    priceStroops: input.priceStroops,
    asset: 'native',
    balanceId,
  };
  const hash = termsHash(terms);

  const tx = new TransactionBuilder(new Account(claimAgent.publicKey(), sequence), {
    fee,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(createLockOp())
    .addMemo(Memo.hash(Buffer.from(hash, 'hex')))
    .setTimeout(180)
    .build();

  const finalBalanceId = tx.getClaimableBalanceId(0);
  if (finalBalanceId !== balanceId) throw new Error('Lock balance ID changed while adding memo');
  if (tx.memo.type !== 'hash' || Buffer.from(tx.memo.value as Uint8Array).toString('hex') !== hash) {
    throw new Error('Lock memo does not match terms hash');
  }

  return { tx, terms, termsHash: hash, balanceId, fee };
}

/**
 * Build the unsigned group transaction:
 *   0: claim the 1-stroop slot lock, sourced by its sole claimant (the claim agent)
 *   1..4: each player pays their share directly to the venue payout address
 * Memo = sha256(canonical slot terms); timebounds cap how long signatures are usable.
 * Source account is the group's own fee channel, so a failed race never touches players.
 */
export function buildGroupAttempt(
  slot: Pick<SlotRecord, 'balanceId' | 'claimAgent' | 'venue' | 'termsHash' | 'priceStroops'>,
  group: Pick<GroupRecord, 'players' | 'attempt'>,
  channelAccount: TxSource,
  baseFee: number,
  nowMs = Date.now(),
): AttemptRecord {
  const players = [...group.players].sort((a, b) => a.seat - b.seat);
  if (players.length !== SEATS_PER_GROUP) throw new Error('A group checkout needs exactly four players');
  const opsCount = 1 + players.length;
  const fee = String(Math.max(100, baseFee) * opsCount);
  const maxTime = Math.floor(nowMs / 1000) + ATTEMPT_TTL_SECONDS;
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(maxTime * 1000).toISOString();

  const builder = new TransactionBuilder(channelAccount, {
    fee,
    networkPassphrase: NETWORK_PASSPHRASE,
    timebounds: { minTime: 0, maxTime },
  })
    .addOperation(Operation.claimClaimableBalance({ balanceId: slot.balanceId, source: slot.claimAgent }))
    .addMemo(Memo.hash(Buffer.from(slot.termsHash, 'hex')));

  for (const player of players) {
    builder.addOperation(
      Operation.payment({
        source: player.address,
        destination: slot.venue,
        asset: Asset.native(),
        amount: stroopsToAmount(slot.priceStroops),
      }),
    );
  }

  const tx = builder.build();
  if (tx.operations.length !== opsCount) throw new Error('Unexpected operation count in group checkout');
  const txHash = hexOf(tx.hash());

  return {
    index: (group.attempt?.index ?? 0) + 1,
    xdr: tx.toXDR(),
    hash: txHash,
    createdAt,
    expiresAt,
    maxTime,
    fee,
    signatures: {},
  };
}

function rawSignatureBytes(sig: unknown): Uint8Array | null {
  const candidate = sig as { signature?: { value?: Uint8Array } | Uint8Array };
  if (candidate?.signature) {
    if (candidate.signature instanceof Uint8Array) return candidate.signature;
    if (candidate.signature.value instanceof Uint8Array) return candidate.signature.value;
  }
  return null;
}

/**
 * Verify that `signedXdr` is the same transaction as `attemptHash` and carries a valid
 * signature from `address`. Returns the raw 64-byte signature as base64, or null.
 */
export function extractPlayerSignature(signedXdr: string, address: string, attemptHash: string): string | null {
  let tx: Transaction;
  try {
    tx = transactionFromXdr(signedXdr);
  } catch {
    return null;
  }
  if (hexOf(tx.hash()) !== attemptHash) return null;

  let keypair: Keypair;
  try {
    keypair = Keypair.fromPublicKey(address);
  } catch {
    return null;
  }
  const txHash = tx.hash();
  for (const sig of tx.signatures) {
    const raw = rawSignatureBytes(sig);
    if (!raw || raw.length !== 64) continue;
    try {
      if (keypair.verify(txHash, raw)) return Buffer.from(raw).toString('base64');
    } catch {
      // try the next signature
    }
  }
  return null;
}

/** Sign an unsigned XDR locally (used by testnet demo actors and tests). */
export function signXdrWithKeypair(unsignedXdr: string, keypair: Keypair): string {
  const tx = transactionFromXdr(unsignedXdr);
  tx.sign(keypair);
  return tx.toXDR();
}

/**
 * Assemble the final transaction: attach the four player signatures, then add
 * the fee-channel and claim-agent signatures. The transaction hash is unchanged
 * by adding signatures to an unsigned envelope.
 */
export function assembleSignedTransaction(
  attempt: AttemptRecord,
  channelKeypair: Keypair,
  claimAgentKeypair: Keypair,
  expectedTermsHash?: string,
): Transaction {
  const tx = transactionFromXdr(attempt.xdr);
  if (hexOf(tx.hash()) !== attempt.hash) throw new Error('Stored attempt hash does not match its XDR');

  // The claim agent and players must be paying the exact venue and terms committed in the memo.
  if (tx.memo.type !== 'hash' || !tx.memo.value) throw new Error('Group transaction is missing its terms memo');
  if (expectedTermsHash && Buffer.from(tx.memo.value as Uint8Array).toString('hex') !== expectedTermsHash) {
    throw new Error('Group transaction memo does not match slot terms');
  }

  const signatures = Object.values(attempt.signatures).sort((a, b) => a.seat - b.seat);
  if (signatures.length !== SEATS_PER_GROUP) throw new Error('All four player signatures are required');

  for (const sig of signatures) {
    tx.addSignature(sig.address, sig.signature);
  }
  tx.sign(channelKeypair, claimAgentKeypair);

  if (hexOf(tx.hash()) !== attempt.hash) throw new Error('Transaction hash changed after adding signatures');
  return tx;
}
