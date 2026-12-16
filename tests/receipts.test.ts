import { expect, it } from 'vitest';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { transactionFromXdr, hexOf } from '@/lib/stellar/network';
import { horizonUrl } from '@/lib/stellar/config';
import { terms } from '@/lib/refill/model';
import { digest } from '@/lib/refill/stellar';
import { checkCheckout } from '@/lib/refill/check';
import race from './receipts/race.json';
import retry from './receipts/retry.json';
import recovery from './receipts/recovery.json';

const live = process.env.VERIFY_HORIZON === '1';
type Archive = typeof race.setup;

async function verify(r: Archive) {
  if (live) {
    const response = await fetch(horizonUrl() + '/transactions/' + r.hash, {
      signal: AbortSignal.timeout(30_000),
    });
    expect(response.ok, 'Horizon lookup failed for ' + r.hash).toBe(true);
    expect(await response.json()).toMatchObject(r);
  }
  const tx = transactionFromXdr(r.envelope_xdr);
  expect(hexOf(tx.hash())).toBe(r.hash);
  const signers = new Set([tx.source, ...tx.operations.map((op) => op.source || tx.source)]);
  expect(tx.signatures).toHaveLength(signers.size);
  for (const address of signers) {
    expect(
      tx.signatures.some((sig) => Keypair.fromPublicKey(address).verify(tx.hash(), sig.signature.value)),
    ).toBe(true);
  }
  const result = xdr.TransactionResult.fromXdr(r.result_xdr, 'base64').result;
  if (result.type !== 'txSuccess' && result.type !== 'txFailed') throw new Error(result.type);
  expect(result.type).toBe(r.successful ? 'txSuccess' : 'txFailed');
  const codes = result.results.map((op) => (op.type === 'opInner' ? op.tr.value.type : op.type));
  expect(codes).toHaveLength(tx.operations.length);
  return { tx, codes };
}

for (const [name, f] of Object.entries({ race, retry, recovery })) {
  it(
    'checks signed Stellar testnet receipts for ' + name,
    async () => {
      const { offer } = f;
      const initial = await verify(f.setup);
      expect(f.setup.successful).toBe(true);
      expect(initial.tx.source).toBe(offer.issuer);
      expect(initial.tx.getClaimableBalanceId(0)).toBe(offer.marker);
      expect(initial.tx.operations[0]).toMatchObject({
        type: 'createClaimableBalance',
        claimants: [{ destination: offer.issuer }],
      });
      expect(initial.tx.operations[13]).toMatchObject({
        type: 'changeTrust',
        source: offer.booker,
        limit: '1.0000000',
      });
      expect(initial.tx.operations[14]).toMatchObject({
        type: 'payment',
        source: offer.booker,
        destination: offer.venue,
        amount: '4.0000000',
      });
      const expected = digest(terms(offer));
      expect(hexOf(initial.tx.memo.value as Uint8Array)).toBe(expected);
      const a = await verify(f.A);
      const b = await verify(f.B);
      checkCheckout(a.tx, offer, 'A', expected);
      checkCheckout(b.tx, offer, 'B', expected);
      expect(a.tx.source).not.toBe(b.tx.source);
      expect([f.A, f.B].filter((r) => r.successful)).toHaveLength(1);
      const alreadyTaken = 'claimClaimableBalanceDoesNotExist';
      if ('retry' in f) {
        expect(f.A.successful).toBe(true);
        expect(b.codes[0]).toBe(alreadyTaken);
        const second = await verify(f.retry);
        checkCheckout(second.tx, offer, 'B', expected);
        expect(BigInt(second.tx.sequence)).toBeGreaterThan(BigInt(b.tx.sequence));
        expect(f.retry.successful).toBe(false);
        expect(second.codes[0]).toBe(alreadyTaken);
        // Account snapshots are observations, separate from signed envelopes.
        const observed = f.observed;
        expect(observed.replayHash).toEqual(f.A.hash);
        expect(observed.replayLedger).toEqual(f.A.ledger);
        expect(observed.before).toMatchObject({ credit: '0.0000000', venue: '7.0000000' });
        expect(observed.after).toMatchObject({ credit: '1.0000000', venue: '11.0000000' });
        for (const seat of ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3'] as const) {
          expect(observed.before[seat]).toBe('3.0000000');
          expect(observed.after[seat]).toBe(seat.startsWith('A') ? '2.0000000' : '3.0000000');
        }
        expect(observed.afterReplayAndRetry).toEqual({ ...observed.after, relayB: '2.9998800' });
      } else if ('restore' in f) {
        const remove = await verify(f.remove);
        const restore = await verify(f.restore);
        expect(f.remove.successful && f.restore.successful && f.B.successful).toBe(true);
        for (const t of [remove, restore]) expect(t.tx.source).toBe(offer.booker);
        expect(remove.tx.operations[0]).toMatchObject({ type: 'changeTrust', limit: '0.0000000' });
        expect(restore.tx.operations[0]).toMatchObject({ type: 'changeTrust', limit: '1.0000000' });
        expect(f.remove.ledger).toBeLessThan(f.A.ledger);
        expect(f.A.ledger).toBeLessThan(f.restore.ledger);
        expect(f.restore.ledger).toBeLessThan(f.B.ledger);
        expect(a.codes).toEqual([
          'claimClaimableBalanceSuccess',
          ...Array(4).fill('paymentSuccess'),
          'paymentNoTrust',
        ]);
      } else {
        expect(f.B.successful).toBe(true);
        expect(f.A.ledger).toBe(f.B.ledger);
        expect(a.codes[0]).toBe(alreadyTaken);
      }
    },
    180000,
  );
}
