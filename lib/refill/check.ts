import type { Transaction } from '@stellar/stellar-sdk/base';
import type { GroupKey } from '@/lib/shared/types';
import { CREDIT, SHARE, type Offer } from './model';

// The browser and desk independently check the complete envelope before signing.
export function checkCheckout(tx: Transaction, offer: Offer, group: GroupKey, memo: string) {
  const roster = offer.players[group];
  const accounts = [
    offer.venue,
    offer.issuer,
    offer.booker,
    offer.relays.A,
    offer.relays.B,
    ...offer.players.A,
    ...offer.players.B,
  ];
  const [claim, ...ops] = tx.operations;
  const credit = ops[4];
  if (
    accounts.length !== 13 ||
    new Set(accounts).size !== 13 ||
    tx.source !== offer.relays[group] ||
    tx.memo.type !== 'hash' ||
    Array.from(tx.memo.value as Uint8Array, (b) => b.toString(16).padStart(2, '0')).join('') !== memo ||
    Number(tx.timeBounds?.maxTime) !== offer.expires ||
    Number(tx.timeBounds?.minTime) !== 0 ||
    offer.expires >= offer.startsAt ||
    roster.length !== 4 ||
    ops.length !== 5 ||
    claim.type !== 'claimClaimableBalance' ||
    claim.balanceId !== offer.marker ||
    claim.source !== offer.issuer ||
    ops
      .slice(0, 4)
      .some(
        (op, i) =>
          op.type !== 'payment' ||
          op.source !== roster[i] ||
          op.destination !== offer.venue ||
          !op.asset.isNative() ||
          op.amount !== SHARE,
      ) ||
    credit.type !== 'payment' ||
    credit.source !== offer.issuer ||
    credit.destination !== offer.booker ||
    credit.asset.code !== CREDIT ||
    credit.asset.issuer !== offer.issuer ||
    credit.amount !== '1.0000000'
  )
    throw new Error('This checkout does not match the court, players or club credit. Approval stopped.');
}
