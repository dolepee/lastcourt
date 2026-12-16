import { Account, Asset, Claimant, Keypair, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHash } from 'node:crypto';
import { demoActorKeypair } from '@/lib/stellar/accounts';
import { NETWORK_PASSPHRASE, XLM_LOCK_AMOUNT } from '@/lib/stellar/config';
import { transactionFromXdr } from '@/lib/stellar/network';
import { GROUP_KEYS, type GroupKey } from '@/lib/shared/types';
import { CREDIT, SHARE, terms, type Offer } from './model';
import { checkCheckout } from './check';

export const desk = () => demoActorKeypair('refill-desk');
export const actor = (id: string, role: string) => demoActorKeypair('refill/' + id + '/' + role);
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const config = { fee: '1000', networkPassphrase: NETWORK_PASSPHRASE };

export function prepareBooking(player: string, sequence: string, now: number, id: string) {
  Keypair.fromPublicKey(player);
  // One fresh player address identifies one isolated rehearsal. Repeating setup
  // for it cannot succeed twice because all fixture accounts already exist.
  const booker = actor(id, 'booker');
  const pub = (role: string) => actor(id, role).publicKey();
  const issuer = desk().publicKey();
  const venue = pub('venue');
  const players = {
    A: [pub('A0'), pub('A1'), pub('A2'), player],
    B: [pub('B0'), pub('B1'), pub('B2'), pub('B3')],
  };
  const relays = { A: pub('relayA'), B: pub('relayB') };
  const start = Math.ceil((now + 2700) / 900) * 900;
  const slotLock = () =>
    Operation.createClaimableBalance({
      asset: Asset.native(),
      amount: XLM_LOCK_AMOUNT,
      claimants: [new Claimant(issuer, Claimant.predicateUnconditional())],
    });
  const builder = new TransactionBuilder(new Account(issuer, sequence), config).addOperation(slotLock());
  // The original 4 test XLM payment and zero-balance credit line are real testnet operations.
  for (const destination of [venue, ...Object.values(relays), ...players.A, ...players.B, booker.publicKey()]) {
    builder.addOperation(
      Operation.createAccount({ destination, startingBalance: destination === booker.publicKey() ? '7' : '3' }),
    );
  }
  builder
    .addOperation(
      Operation.changeTrust({
        asset: new Asset(CREDIT, issuer),
        source: booker.publicKey(),
        limit: '1',
      }),
    )
    .addOperation(
      Operation.payment({
        source: booker.publicKey(),
        destination: venue,
        amount: '4',
        asset: Asset.native(),
      }),
    );
  const marker = new TransactionBuilder(new Account(issuer, sequence), config)
    .addOperation(slotLock())
    .setTimeout(180)
    .build()
    .getClaimableBalanceId(0);
  const offer: Offer = {
    id,
    startsAt: start,
    expires: now + 1200,
    issuer,
    venue,
    booker: booker.publicKey(),
    players,
    relays,
    marker,
  };
  const setup = builder
    .addMemo(Memo.hash(Buffer.from(digest(terms(offer)), 'hex')))
    .setTimeout(180)
    .build();
  if (setup.getClaimableBalanceId(0) !== marker) throw new Error('Slot marker mismatch');
  setup.sign(desk(), booker);
  return { setup, offer };
}

export function checkout(offer: Offer, key: GroupKey, sequence: string) {
  const hash = digest(terms(offer));
  const builder = new TransactionBuilder(new Account(offer.relays[key], sequence), {
    ...config,
    timebounds: { minTime: 0, maxTime: offer.expires },
  })
    .addMemo(Memo.hash(Buffer.from(hash, 'hex')))
    .addOperation(Operation.claimClaimableBalance({ balanceId: offer.marker, source: offer.issuer }));
  for (const source of offer.players[key]) {
    builder.addOperation(
      Operation.payment({ source, destination: offer.venue, amount: SHARE, asset: Asset.native() }),
    );
  }
  // The only credit instruction shares the same rollback boundary as the claim and all four payments.
  const tx = builder
    .addOperation(
      Operation.payment({
        asset: new Asset(CREDIT, offer.issuer),
        amount: '1',
        destination: offer.booker,
        source: offer.issuer,
      }),
    )
    .build();
  checkCheckout(tx, offer, key, hash);
  const unsigned = tx.toXDR();
  for (let i = 0; i < (key === 'A' ? 3 : 4); i++) tx.sign(actor(offer.id, key + i));
  return { unsigned, partial: tx.toXDR(), hash: Buffer.from(tx.hash()).toString('hex') };
}

export type Lanes = Record<GroupKey, ReturnType<typeof checkout>>;

export function releaseTransactions(offer: Offer, lanes: Lanes, signature: string) {
  return GROUP_KEYS.map((key) => {
    const tx = transactionFromXdr(lanes[key].partial);
    checkCheckout(tx, offer, key, digest(terms(offer)));
    if (Buffer.from(tx.hash()).toString('hex') !== lanes[key].hash) throw new Error('Checkout changed');
    if (key === 'A') tx.addSignature(offer.players.A[3], signature);
    for (const addr of offer.players[key]) {
      if (!tx.signatures.some((sig) => Keypair.fromPublicKey(addr).verify(tx.hash(), sig.signature.value))) {
        throw new Error('Missing player approval');
      }
    }
    // Only the desk's explicit release supplies these last two signatures.
    tx.sign(actor(offer.id, 'relay' + key), desk());
    return tx;
  });
}
