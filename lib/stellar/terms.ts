import { createHash } from 'node:crypto';
import type { SlotTerms } from '@/lib/shared/types';

/**
 * The canonical byte string a slot commits to in its memo.
 * Key order is fixed and the shape is versioned so hashes stay stable forever.
 */
export function canonicalTerms(terms: SlotTerms): string {
  return JSON.stringify({
    v: terms.v,
    slotId: terms.slotId,
    venue: terms.venue,
    court: terms.court,
    startsAt: terms.startsAt,
    priceStroops: terms.priceStroops,
    asset: terms.asset,
    balanceId: terms.balanceId,
  });
}

export function termsHash(terms: SlotTerms): string {
  return createHash('sha256').update(canonicalTerms(terms)).digest('hex');
}

export function termsMemoBase64(hash: string): string {
  return Buffer.from(hash, 'hex').toString('base64');
}
