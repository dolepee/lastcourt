import { Keypair } from '@stellar/stellar-sdk';
import { ApiError } from '@/lib/server/errors';
import { getStore, withKeyLock, type StoredDoc } from '@/lib/server/store';
import { ensureTestnetAccount } from '@/lib/stellar/accounts';
import {
  horizon,
  hexOf,
  fetchAccountRecord,
  loadAccount,
  submitTx,
  transactionFromXdr,
} from '@/lib/stellar/network';
import { extractPlayerSignature } from '@/lib/stellar/tx';
import { GROUP_KEYS, type GroupKey } from '@/lib/shared/types';
import { CREDIT, type Offer, type Receipt, type RefillView } from './model';
import { checkout, desk, prepareBooking, releaseTransactions, type Lanes } from './stellar';

export interface Booking {
  offer: Offer;
  setup: string;
  setupXdr: string;
  lanes?: Lanes;
  approval?: string;
  released?: boolean;
  receipts: Partial<Record<GroupKey, Receipt>>;
  winner?: GroupKey;
  verifiedCredit: boolean;
}

const path = (id: string) => 'refills/' + id + '.json';
const now = () => Math.floor(Date.now() / 1000);

export function view(b: Booking, time = now()): RefillView {
  let status: RefillView['status'] = b.approval ? 'approved' : 'standby';
  if (time >= b.offer.expires) status = 'expired';
  if (b.released) {
    status = GROUP_KEYS.every((k) => b.receipts[k]?.successful === false) ? 'failed' : 'checking';
    if (b.winner && b.receipts[b.winner]?.successful && b.verifiedCredit) status = 'resold';
  }
  return {
    offer: b.offer,
    setup: b.setup,
    status,
    receipts: b.receipts,
    winner: b.winner,
    verifiedCredit: b.verifiedCredit,
    unsigned: status === 'standby' ? b.lanes?.A.unsigned : undefined,
  };
}

async function save(b: Booking, previous?: StoredDoc<Booking>) {
  const store = await getStore();
  const etag = await store.writeDoc(
    path(b.offer.id),
    b,
    previous ? { etag: previous.etag } : { createOnly: true },
  );
  return { data: b, etag };
}

export async function prepare(player: string, id: string) {
  try {
    Keypair.fromPublicKey(player);
  } catch {
    throw new ApiError(400, 'address', 'Create a fresh test wallet to start.');
  }
  return withKeyLock('refill:setup', async () => {
    const store = await getStore();
    let doc = await store.readDoc<Booking>(path(id));
    if (doc && doc.data.offer.players.A[3] !== player)
      throw new ApiError(409, 'different_wallet', 'This booking belongs to another browser wallet.');
    if (doc?.data.lanes) return view(doc.data);
    if (!doc) {
      const issuer = desk().publicKey();
      const account = await fetchAccountRecord(issuer);
      if (!account) await ensureTestnetAccount(issuer);
      const sequence = account?.sequence ?? (await loadAccount(issuer)).sequenceNumber();
      const { setup, offer } = prepareBooking(player, sequence, now(), id);
      doc = await save({
        offer,
        setup: hexOf(setup.hash()),
        setupXdr: setup.toXDR(),
        receipts: {},
        verifiedCredit: false,
      });
    }
    const b = doc.data;
    const res = await submitTx(transactionFromXdr(b.setupXdr));
    if (!res.ok || res.hash !== b.setup) {
      const rejected = !res.ok && !res.uncertain;
      throw new ApiError(
        503,
        rejected ? 'setup_rejected' : 'setup_pending',
        rejected
          ? 'Setup failed. Try a new test wallet.'
          : 'The test booking could not be confirmed. Retry this setup.',
      );
    }
    const [relayA, relayB] = await Promise.all(GROUP_KEYS.map((k) => loadAccount(b.offer.relays[k])));
    b.lanes = {
      A: checkout(b.offer, 'A', relayA.sequenceNumber()),
      B: checkout(b.offer, 'B', relayB.sequenceNumber()),
    };
    await save(b, doc);
    return view(b);
  });
}

export function authorize(b: Booking, action: 'approve' | 'withdraw' | 'release', signed: string, time = now()) {
  if (b.released) throw new ApiError(409, 'released', 'The desk already opened this court. Check the result.');
  if (!b.lanes || time >= b.offer.expires)
    throw new ApiError(409, 'expired', 'The approval window has closed. Start a new booking.');
  if (action === 'approve') {
    const sig = extractPlayerSignature(signed, b.offer.players.A[3], b.lanes.A.hash);
    if (!sig)
      throw new ApiError(400, 'signature', 'Approval must come from your test wallet for this exact booking.');
    b.approval = sig;
  } else if (action === 'withdraw') {
    delete b.approval;
  } else {
    if (!b.approval) throw new ApiError(409, 'missing', 'Approve your share before releasing both groups.');
    releaseTransactions(b.offer, b.lanes, b.approval);
    b.released = true;
  }
}

async function receipt(hash: string): Promise<Receipt | undefined> {
  try {
    const r = await horizon().transactions().transaction(hash).call();
    if (
      r.hash !== hash ||
      hexOf(transactionFromXdr(r.envelope_xdr).hash()) !== hash ||
      typeof r.successful !== 'boolean'
    )
      return;
    return { hash, ledger: Number(r.ledger_attr), successful: r.successful, fee: String(r.fee_charged) };
  } catch {
    return;
  } // A missing read is not evidence of a loss.
}

export async function reconcile(b: Booking) {
  if (!b.released || !b.lanes || !b.approval) return;
  const lanes = b.lanes;
  const txs = releaseTransactions(b.offer, lanes, b.approval);
  await Promise.all(
    GROUP_KEYS.map(async (key, index) => {
      if (b.receipts[key]) return;
      const hash = hexOf(txs[index].hash());
      // Horizon may expose the two receipts at different times, even in one ledger.
      const first = await receipt(hash);
      if (first) {
        b.receipts[key] = first;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
      b.receipts[key] = await receipt(hash);
    }),
  );
  const winners = GROUP_KEYS.filter((key) => b.receipts[key]?.successful);
  if (winners.length > 1) throw new Error('Conflicting receipts for one claimable balance');
  if (winners.length === 1) {
    b.winner = winners[0];
    const booker = await loadAccount(b.offer.booker);
    const line = booker.balances.find(
      (line) => 'asset_code' in line && line.asset_code === CREDIT && line.asset_issuer === b.offer.issuer,
    );
    b.verifiedCredit = line?.balance === '1.0000000';
  }
}

export async function change(id: string, action: 'approve' | 'withdraw' | 'release' | 'check', signed = '') {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new ApiError(400, 'invalid', 'Invalid booking reference.');
  return withKeyLock(path(id), async () => {
    let doc = await (await getStore()).readDoc<Booking>(path(id));
    if (!doc?.data.lanes)
      throw new ApiError(404, 'missing', 'This test booking is unavailable. Prepare a new one.');
    const b = doc.data;
    if (action !== 'check' && !(action === 'release' && b.released)) {
      authorize(b, action, signed);
      // Persist release before sending. A recovery uses only the same signed hashes.
      doc = await save(b, doc);
    }
    if (!b.released || (b.verifiedCredit && b.receipts.A && b.receipts.B)) return view(b);
    if (action === 'release' && !b.winner && now() < b.offer.expires) {
      if (!b.lanes || !b.approval) throw new Error('Released checkout missing approval');
      const txs = releaseTransactions(b.offer, b.lanes, b.approval);
      await Promise.allSettled(txs.map((tx) => submitTx(tx)));
    }
    await reconcile(b);
    await save(b, doc);
    return view(b);
  });
}
