import { describe, expect, it } from 'vitest';
import { parseXlmToStroops, stroopsToAmount, stroopsToXlm } from '@/lib/shared/price';
import { canonicalTerms, termsHash, termsMemoBase64 } from '@/lib/stellar/terms';
import type { SlotTerms } from '@/lib/shared/types';

const base: SlotTerms = {
  v: 1,
  slotId: 'slot-1',
  venue: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  court: 'Court 2',
  startsAt: '2026-12-20T19:00:00.000Z',
  priceStroops: 120_000_000,
  asset: 'native',
  balanceId: '00000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
};

describe('XLM price helpers', () => {
  it('parses XLM into integer stroops without float drift', () => {
    expect(parseXlmToStroops('12')).toBe(120_000_000);
    expect(parseXlmToStroops('12.5')).toBe(125_000_000);
    expect(parseXlmToStroops('0.0000001')).toBe(1);
    expect(parseXlmToStroops('1234.5678901')).toBe(12_345_678_901);
  });

  it('rejects malformed and out-of-range amounts', () => {
    expect(parseXlmToStroops('')).toBeNull();
    expect(parseXlmToStroops('0')).toBeNull();
    expect(parseXlmToStroops('-4')).toBeNull();
    expect(parseXlmToStroops('1.12345678')).toBeNull();
    expect(parseXlmToStroops('12,5')).toBeNull();
    expect(parseXlmToStroops('abc')).toBeNull();
  });

  it('formats stroops for display and for Stellar payments', () => {
    expect(stroopsToXlm(120_000_000)).toBe('12');
    expect(stroopsToXlm(125_000_000)).toBe('12.5');
    expect(stroopsToXlm(1)).toBe('0.0000001');
    expect(stroopsToAmount(120_000_000)).toBe('12.0000000');
    expect(stroopsToAmount(1)).toBe('0.0000001');
  });
});

describe('canonical terms hashing', () => {
  it('locks the canonical key order', () => {
    expect(canonicalTerms(base)).toBe(
      '{"v":1,"slotId":"slot-1","venue":"GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF","court":"Court 2","startsAt":"2026-12-20T19:00:00.000Z","priceStroops":120000000,"asset":"native","balanceId":"00000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}',
    );
    expect(termsHash(base)).toHaveLength(64);
    expect(termsMemoBase64(termsHash(base))).toBe(Buffer.from(termsHash(base), 'hex').toString('base64'));
  });

  it('changes for every term a judge or player would care about', () => {
    const h = termsHash(base);
    expect(termsHash({ ...base, slotId: 'slot-2' })).not.toBe(h);
    expect(termsHash({ ...base, venue: base.venue.replace('WHF', 'WHG') })).not.toBe(h);
    expect(termsHash({ ...base, court: 'Court 1' })).not.toBe(h);
    expect(termsHash({ ...base, startsAt: '2026-12-20T19:30:00.000Z' })).not.toBe(h);
    expect(termsHash({ ...base, priceStroops: 130_000_000 })).not.toBe(h);
    expect(termsHash({ ...base, balanceId: base.balanceId.replace('aaaa', 'bbbb') })).not.toBe(h);
  });
});
