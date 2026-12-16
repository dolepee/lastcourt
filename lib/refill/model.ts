import type { GroupKey } from '@/lib/shared/types';

export const CLUB = 'Harbour Padel Club';
export const COURT = 'Court 2';
export const CREDIT = 'COURT';
export const SHARE = '1.0000000';
export const PLAYERS = { A: ['Ada', 'Femi', 'Tobi', 'You'], B: ['Efe', 'Chidi', 'Zara', 'Leo'] };
export const BOOKER = 'Amara';

export interface Offer {
  id: string;
  startsAt: number;
  expires: number;
  issuer: string;
  venue: string;
  booker: string;
  marker: string;
  players: Record<GroupKey, string[]>;
  relays: Record<GroupKey, string>;
}

export interface Receipt {
  hash: string;
  ledger: number;
  successful: boolean;
  fee: string;
}

export interface RefillView {
  offer: Offer;
  setup: string;
  status: 'standby' | 'approved' | 'checking' | 'resold' | 'expired' | 'failed';
  unsigned?: string;
  winner?: GroupKey;
  receipts: Partial<Record<GroupKey, Receipt>>;
  verifiedCredit: boolean;
}

export function terms(offer: Offer) {
  return JSON.stringify({
    v: 'lastcourt-refill-1',
    booking: offer.id,
    club: CLUB,
    court: COURT,
    startsAt: offer.startsAt,
    expires: offer.expires,
    marker: offer.marker,
    venue: offer.venue,
    perPersonXlm: SHARE,
    booker: offer.booker,
    issuer: offer.issuer,
    credit: CREDIT,
    units: 1,
  });
}
