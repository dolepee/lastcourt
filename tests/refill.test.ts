import * as network from '@/lib/stellar/network';
import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authorize, reconcile, view, type Booking } from '@/lib/refill/service';
import { checkCheckout } from '@/lib/refill/check';
import { checkout, digest, prepareBooking, releaseTransactions } from '@/lib/refill/stellar';
import { terms } from '@/lib/refill/model';
import { transactionFromXdr, hexOf } from '@/lib/stellar/network';
import { signXdrWithKeypair } from '@/lib/stellar/tx';
import { POST } from '@/app/api/refill/route';

const now = 1_800_000_000;
const player = Keypair.random();
function fixture(): Booking {
  const { offer, setup } = prepareBooking(player.publicKey(), '101', now, 'f'.repeat(32));
  return {
    offer,
    setup: hexOf(setup.hash()),
    setupXdr: setup.toXDR(),
    receipts: {},
    verifiedCredit: false,
    lanes: { A: checkout(offer, 'A', '12'), B: checkout(offer, 'B', '12') },
  };
}
function sign(booking: Booking) {
  return signXdrWithKeypair(booking.lanes!.A.unsigned, player);
}

describe('one late cancellation', () => {
  beforeEach(() => {
    vi.stubEnv('DEMO_MASTER_SECRET', Keypair.random().secret());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('opens a one-unit credit line and records an original payment without issuing credit', () => {
    const b = fixture();
    const tx = transactionFromXdr(b.setupXdr);
    expect(tx.getClaimableBalanceId(0)).toBe(b.offer.marker);
    expect(tx.operations[13]).toMatchObject({ type: 'changeTrust', source: b.offer.booker, limit: '1.0000000' });
    expect(tx.operations.filter((op) => op.type === 'payment')).toMatchObject([
      { source: b.offer.booker, destination: b.offer.venue, amount: '4.0000000' },
    ]);
    expect(view(b, now).status).toBe('standby');
    expect(view(b, now)).not.toHaveProperty('setupXdr');
  });

  it('holds back release signatures, requires the right player, and supports withdrawal until release', () => {
    const b = fixture();
    expect(() => authorize(b, 'release', '', now)).toThrow(/Approve/);
    expect(() => authorize(b, 'approve', signXdrWithKeypair(b.lanes!.A.unsigned, Keypair.random()), now)).toThrow(
      /Approval/,
    );
    expect(() => authorize(b, 'approve', signXdrWithKeypair(b.lanes!.B.unsigned, player), now)).toThrow(
      /Approval/,
    );
    authorize(b, 'approve', sign(b), now);
    expect(view(b, now).status).toBe('approved');
    expect(view(b, now).verifiedCredit).toBe(false);
    expect(transactionFromXdr(b.lanes!.A.partial).signatures).toHaveLength(3);
    authorize(b, 'withdraw', '', now);
    expect(() => authorize(b, 'release', '', now)).toThrow(/Approve/);
    authorize(b, 'approve', sign(b), now);
    authorize(b, 'release', '', now);
    expect(() => authorize(b, 'withdraw', '', now)).toThrow(/already/);
    expect(view(b, now).status).toBe('checking');
    expect(view(b, b.offer.expires + 1).status).toBe('checking');
  });

  it('rejects late approval and late release even if signed in time', () => {
    const b = fixture();
    expect(() => authorize(b, 'approve', sign(b), b.offer.expires)).toThrow(/closed/);
    authorize(b, 'approve', sign(b), now);
    expect(() => authorize(b, 'release', '', b.offer.expires)).toThrow(/closed/);
    expect(view(b, b.offer.expires).status).toBe('expired');
  });

  it('binds two independent groups to the same slot, venue and original booker', () => {
    const b = fixture();
    authorize(b, 'approve', sign(b), now);
    const txs = releaseTransactions(b.offer, b.lanes!, b.approval!);
    expect(txs[0].source).not.toBe(txs[1].source);
    for (const tx of txs) {
      expect(tx.signatures).toHaveLength(6);
      expect(tx.operations).toHaveLength(6);
      expect(tx.operations[0]).toMatchObject({
        type: 'claimClaimableBalance',
        balanceId: b.offer.marker,
        source: b.offer.issuer,
      });
      for (const op of tx.operations.slice(1, 5))
        expect(op).toMatchObject({ type: 'payment', amount: '1.0000000', destination: b.offer.venue });
      expect(tx.operations[5]).toMatchObject({
        type: 'payment',
        source: b.offer.issuer,
        destination: b.offer.booker,
        amount: '1.0000000',
      });
    }
    expect(releaseTransactions(b.offer, b.lanes!, b.approval!).map((t) => hexOf(t.hash()))).toEqual(
      txs.map((t) => hexOf(t.hash())),
    );
    const hash = digest(terms(b.offer));
    for (const patch of [
      { booker: player.publicKey() },
      { venue: b.offer.booker },
      { issuer: b.offer.venue },
      { expires: b.offer.expires + 1 },
      { marker: 'other' },
    ]) {
      expect(() => checkCheckout(txs[0], { ...b.offer, ...patch }, 'A', hash)).toThrow(/does not match/);
    }
  });

  it('requires both a successful checkout and verified booker balance', () => {
    const b = fixture();
    b.released = true;
    b.winner = 'B';
    expect(view(b, now).status).toBe('checking');
    b.verifiedCredit = true;
    expect(view(b, now).status).toBe('checking');
    b.receipts.B = { successful: true, ledger: 1234, hash: b.lanes!.B.hash, fee: '600' };
    expect(view(b, now).status).toBe('resold');
  });

  it('does not accept a public booking ID as desk authorization', async () => {
    const r = await POST(
      new Request('http://localhost/api/refill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'release', id: 'a'.repeat(32) }),
      }),
    );
    expect(r.status).toBe(403);
  });

  it('recovers a delayed receipt without resubmitting or crediting a second time', async () => {
    const b = fixture();
    authorize(b, 'approve', sign(b), now);
    authorize(b, 'release', '', now);
    const lanes = b.lanes!;
    const txs = releaseTransactions(b.offer, lanes, b.approval!);
    const lookup = vi
      .fn(async (hash: string) => {
        const i = hash === lanes.A.hash ? 0 : 1;
        return { hash, ledger_attr: 777, successful: i === 0, envelope_xdr: txs[i].toXDR(), fee_charged: '600' };
      })
      .mockRejectedValueOnce(new Error('Horizon indexing'));
    vi.spyOn(network, 'horizon').mockReturnValue({
      transactions: () => ({ transaction: (hash: string) => ({ call: () => lookup(hash) }) }),
    } as unknown as ReturnType<typeof network.horizon>);
    const account = vi.spyOn(network, 'loadAccount');
    const balance = (issuer: string) =>
      ({ balances: [{ asset_code: 'COURT', asset_issuer: issuer, balance: '1.0000000' }] }) as unknown as Awaited<
        ReturnType<typeof network.loadAccount>
      >;
    account.mockResolvedValueOnce(balance(b.offer.venue)).mockResolvedValue(balance(b.offer.issuer));
    const send = vi.spyOn(network, 'submitTx').mockRejectedValue(new Error('Unexpected payment'));
    await reconcile(b);
    expect(b.receipts.A?.successful).toBe(true);
    expect(b.receipts.B?.successful).toBe(false);
    expect(view(b, now).status).toBe('checking');
    await reconcile(b);
    expect(view(b, now).status).toBe('resold');
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(send).not.toHaveBeenCalled();
  });
});
