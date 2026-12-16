import { describe, expect, it } from 'vitest';
import { Account, Keypair } from '@stellar/stellar-sdk';
import {
  assembleSignedTransaction,
  buildGroupAttempt,
  buildLockTransaction,
  extractPlayerSignature,
  signXdrWithKeypair,
} from '@/lib/stellar/tx';
import { transactionFromXdr } from '@/lib/stellar/network';
import type { SlotRecord } from '@/lib/shared/types';

const claimAgent = Keypair.random();
const channel = Keypair.random();
const venue = Keypair.random();
const players = Array.from({ length: 4 }, (_, i) => ({ kp: Keypair.random(), name: `Player ${i + 1}` }));

describe('lock transaction', () => {
  it('commits the final terms hash (including the real balance ID) in the hash memo', () => {
    const account = new Account(claimAgent.publicKey(), '77');
    const built = buildLockTransaction(claimAgent, account, 100, {
      slotId: 'slot-abc',
      venue: venue.publicKey(),
      court: 'Court 2',
      startsAt: '2026-12-20T19:00:00.000Z',
      priceStroops: 120_000_000,
    });

    expect(built.balanceId).toBe(built.tx.getClaimableBalanceId(0));
    expect(built.balanceId).not.toBe('pending');
    expect(built.tx.memo.type).toBe('hash');
    expect(Buffer.from(built.tx.memo.value as Uint8Array).toString('hex')).toBe(built.termsHash);
    expect(built.terms.balanceId).toBe(built.balanceId);
    expect(built.tx.operations).toHaveLength(1);
    const op = built.tx.operations[0] as unknown as {
      type: string;
      amount: string;
      asset: { isNative(): boolean };
      claimants: Array<{ destination: string; predicate: { type: string } }>;
    };
    expect(op.type).toBe('createClaimableBalance');
    expect(op.amount).toBe('0.0000001');
    expect(op.asset.isNative()).toBe(true);
    expect(op.claimants).toHaveLength(1);
    expect(op.claimants[0].destination).toBe(claimAgent.publicKey());
    expect(op.claimants[0].predicate.type).toBe('claimPredicateUnconditional');
    expect(built.tx.fee).toBe('100');
  });

  it('produces a different balance ID and terms hash for a different sequence number', () => {
    const first = buildLockTransaction(claimAgent, new Account(claimAgent.publicKey(), '77'), 100, {
      slotId: 'slot-abc',
      venue: venue.publicKey(),
      court: 'Court 2',
      startsAt: '2026-12-20T19:00:00.000Z',
      priceStroops: 120_000_000,
    });
    const second = buildLockTransaction(claimAgent, new Account(claimAgent.publicKey(), '78'), 100, {
      slotId: 'slot-abc',
      venue: venue.publicKey(),
      court: 'Court 2',
      startsAt: '2026-12-20T19:00:00.000Z',
      priceStroops: 120_000_000,
    });
    expect(second.balanceId).not.toBe(first.balanceId);
    expect(second.termsHash).not.toBe(first.termsHash);
  });
});

describe('group transaction', () => {
  const slot = buildLockTransaction(claimAgent, new Account(claimAgent.publicKey(), '77'), 100, {
    slotId: 'slot-abc',
    venue: venue.publicKey(),
    court: 'Court 2',
    startsAt: '2026-12-20T19:00:00.000Z',
    priceStroops: 125_000_000,
  });

  const record = {
    balanceId: slot.balanceId,
    claimAgent: claimAgent.publicKey(),
    venue: venue.publicKey(),
    termsHash: slot.termsHash,
    priceStroops: 120_000_000,
  } as Pick<SlotRecord, 'balanceId' | 'claimAgent' | 'venue' | 'termsHash' | 'priceStroops'>;

  const group = {
    players: players.map((p, seat) => ({
      seat,
      name: p.name,
      address: p.kp.publicKey(),
      wallet: 'burner' as const,
      joinedAt: '2026-12-16T00:00:00.000Z',
    })),
  };

  it('builds one claim plus four direct player payments with the terms memo and timebounds', () => {
    const now = Date.UTC(2026, 11, 16, 12, 0, 0);
    const attempt = buildGroupAttempt(record, group, new Account(channel.publicKey(), '9'), 100, now);

    expect(attempt.index).toBe(1);
    expect(attempt.fee).toBe('500');
    expect(attempt.maxTime).toBe(Math.floor(now / 1000) + 1200);
    expect(attempt.expiresAt).toBe(new Date(attempt.maxTime * 1000).toISOString());
    expect(attempt.hash).toHaveLength(64);

    const tx = transactionFromXdr(attempt.xdr);
    expect(tx.operations).toHaveLength(5);
    expect(tx.timeBounds).toEqual({ minTime: '0', maxTime: String(attempt.maxTime) });
    expect(tx.memo.type).toBe('hash');
    expect(Buffer.from(tx.memo.value as Uint8Array).toString('hex')).toBe(record.termsHash);

    const claim = tx.operations[0] as unknown as { type: string; source: string; balanceId: string };
    expect(claim.type).toBe('claimClaimableBalance');
    expect(claim.source).toBe(claimAgent.publicKey());
    expect(claim.balanceId).toBe(record.balanceId);

    for (let i = 0; i < 4; i++) {
      const pay = tx.operations[i + 1] as unknown as { type: string; source: string; destination: string; amount: string; asset: { isNative(): boolean } };
      expect(pay.type).toBe('payment');
      expect(pay.source).toBe(players[i].kp.publicKey());
      expect(pay.destination).toBe(venue.publicKey());
      expect(pay.amount).toBe('12.0000000');
      expect(pay.asset.isNative()).toBe(true);
    }
  });

  it('verifies each player signature over the exact transaction hash and ignores forgeries', () => {
    const attempt = buildGroupAttempt(record, group, new Account(channel.publicKey(), '9'), 100);
    const unsigned = transactionFromXdr(attempt.xdr);

    for (const [seat, player] of players.entries()) {
      const signedXdr = signXdrWithKeypair(attempt.xdr, player.kp);
      const sig = extractPlayerSignature(signedXdr, player.kp.publicKey(), attempt.hash);
      expect(sig).toBeTruthy();
      expect(Buffer.from(sig as string, 'base64')).toHaveLength(64);
      // A signature from another seat's wallet must not verify for this address.
      expect(extractPlayerSignature(signedXdr, players[(seat + 1) % 4].kp.publicKey(), attempt.hash)).toBeNull();
      // It is bound to the exact unsigned checkout.
      expect(extractPlayerSignature(signedXdr, player.kp.publicKey(), '00'.repeat(32))).toBeNull();
    }

    // Signing does not change the transaction hash.
    const signedXdr = signXdrWithKeypair(attempt.xdr, players[0].kp);
    expect(transactionFromXdr(signedXdr).hash()).toEqual(unsigned.hash());
  });

  it('assembles the final transaction with four player, channel and claim-agent signatures', () => {
    const attempt = buildGroupAttempt(record, group, new Account(channel.publicKey(), '9'), 100);
    for (const [seat, player] of players.entries()) {
      const signedXdr = signXdrWithKeypair(attempt.xdr, player.kp);
      const signature = extractPlayerSignature(signedXdr, player.kp.publicKey(), attempt.hash);
      expect(signature).toBeTruthy();
      attempt.signatures[String(seat)] = {
        seat,
        address: player.kp.publicKey(),
        signature: signature as string,
        signedAt: new Date().toISOString(),
      };
    }

    const finalTx = assembleSignedTransaction(attempt, channel, claimAgent, record.termsHash);
    expect(Buffer.from(finalTx.hash()).toString('hex')).toBe(attempt.hash);
    expect(finalTx.signatures).toHaveLength(6);

    // Every signature must verify over the transaction hash.
    const txHash = finalTx.hash();
    const expectedSigners = [channel.publicKey(), claimAgent.publicKey(), ...players.map((p) => p.kp.publicKey())];
    for (const signer of expectedSigners) {
      const kp = signer === channel.publicKey() ? channel : signer === claimAgent.publicKey() ? claimAgent : players.find((p) => p.kp.publicKey() === signer)!.kp;
      const signed = finalTx.signatures.some((sig) => {
        const raw = (sig.signature as unknown as { value?: Uint8Array }).value;
        return raw ? kp.verify(txHash, raw) : false;
      });
      expect(signed, `missing valid signature for ${signer.slice(0, 8)}`).toBe(true);
    }
  });

  it('refuses to assemble without all four player signatures', () => {
    const attempt = buildGroupAttempt(record, group, new Account(channel.publicKey(), '9'), 100);
    attempt.signatures['0'] = {
      seat: 0,
      address: players[0].kp.publicKey(),
      signature: Buffer.alloc(64).toString('base64'),
      signedAt: new Date().toISOString(),
    };
    expect(() => assembleSignedTransaction(attempt, channel, claimAgent, record.termsHash)).toThrow(/four player signatures/i);
  });
});
