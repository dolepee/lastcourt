// Last Court testnet spike — proves multi-source atomic group settlement against Stellar testnet.
// Uses the official @stellar/stellar-sdk and public testnet via the local HTTP gateway.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  Asset,
  Claimant,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const HORIZON = 'http://127.0.0.1:18081';
const FRIEND = 'http://127.0.0.1:18082';
const server = new Horizon.Server(HORIZON, { allowHttp: true });
const KEYS_FILE = path.join(HERE, 'spike-keys.json');
const EVIDENCE_FILE = path.join(HERE, 'spike-evidence.json');

const XLM = Asset.native();
const log = (...a) => console.log(...a);

function loadKeys() {
  if (fs.existsSync(KEYS_FILE)) {
    const raw = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
    const out = {};
    for (const [name, secret] of Object.entries(raw)) out[name] = Keypair.fromSecret(secret);
    return out;
  }
  return null;
}
function saveKeys(keys) {
  const raw = {};
  for (const [name, kp] of Object.entries(keys)) raw[name] = kp.secret();
  fs.writeFileSync(KEYS_FILE, JSON.stringify(raw, null, 2));
  fs.chmodSync(KEYS_FILE, 0o600);
}

async function accountExists(pub) {
  const r = await fetch(`${HORIZON}/accounts/${pub}`);
  return r.status === 200;
}
async function friendbot(pub) {
  if (await accountExists(pub)) return;
  const r = await fetch(`${FRIEND}/?addr=${encodeURIComponent(pub)}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok && !(await accountExists(pub))) {
    throw new Error(`friendbot failed for ${pub}: ${r.status} ${JSON.stringify(data).slice(0, 200)}`);
  }
}

async function ensureAccounts() {
  let keys = loadKeys();
  if (!keys) {
    const names = [
      'venue', 'channelA', 'channelB',
      ...Array.from({ length: 4 }, (_, i) => `a${i + 1}`),
      ...Array.from({ length: 4 }, (_, i) => `b${i + 1}`),
      'poor',
    ];
    keys = Object.fromEntries(names.map((n) => [n, Keypair.random()]));
    saveKeys(keys);
  }
  for (const [name, kp] of Object.entries(keys)) {
    if (name === 'poor') continue;
    await friendbot(kp.publicKey());
  }
  // Create the underfunded player with only 5 XLM from channelA if it does not exist yet.
  if (!(await accountExists(keys.poor.publicKey()))) {
    const ch = await server.loadAccount(keys.channelA.publicKey());
    const fee = String(await server.fetchBaseFee());
    const tx = new TransactionBuilder(ch, { fee, networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.createAccount({ destination: keys.poor.publicKey(), startingBalance: '5' }))
      .setTimeout(120)
      .build();
    tx.sign(keys.channelA);
    await submit(tx);
  }
  return keys;
}

function codesOf(err) {
  const data = err?.response?.data;
  let codes = data?.extras?.result_codes;
  if (!codes && typeof err?.getResultCodes === 'function') {
    try { codes = err.getResultCodes(); } catch { /* ignore */ }
  }
  return {
    message: String(err?.message || err).slice(0, 300),
    status: err?.response?.status,
    title: data?.title,
    detail: data?.detail,
    codes,
  };
}

async function submit(tx) {
  const hash = Buffer.from(tx.hash()).toString('hex');
  try {
    const res = await server.submitTransaction(tx);
    return { ok: true, hash: res.hash || hash, ledger: res.ledger_attr, raw: res };
  } catch (err) {
    const info = codesOf(err);
    // If the response was lost in transit, reconcile against the ledger by hash before judging.
    if (info.status === undefined || info.status >= 500) {
      const confirmed = await fetchTransaction(hash);
      if (confirmed) return { ok: true, hash, ledger: confirmed.ledger, reconciled: true, raw: confirmed };
    }
    return { ok: false, hash, error: info, raw: err?.response?.data };
  }
}

async function fetchTransaction(hash) {
  const r = await fetch(`${HORIZON}/transactions/${hash}`);
  if (r.status !== 200) return null;
  return r.json();
}
async function fetchBalanceEntry(id) {
  const r = await fetch(`${HORIZON}/claimable_balances/${id}`);
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
}
async function nativeBalance(pub) {
  const acct = await server.loadAccount(pub);
  const bal = acct.balances.find((b) => b.asset_type === 'native');
  return { balance: bal ? Number(bal.balance) : 0, raw: bal?.balance, sequence: acct.sequenceNumber() };
}
const stroops = (x) => Math.round(x * 1e7);
const xlmDiff = (before, after) => Number((stroops(after) - stroops(before))) / 1e7;

function termsFor(slot) {
  return {
    v: 1,
    slotId: slot.slotId,
    venue: slot.venue,
    court: slot.court,
    startsAt: slot.startsAt,
    priceXlm: slot.priceXlm,
    asset: 'native',
    balanceId: slot.balanceId,
  };
}
function termsHash(terms) {
  // Fixed key order for canonical terms hash.
  const canonical = JSON.stringify({
    v: terms.v, slotId: terms.slotId, venue: terms.venue, court: terms.court,
    startsAt: terms.startsAt, priceXlm: terms.priceXlm, asset: terms.asset, balanceId: terms.balanceId,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

async function createSlot(venueKp, { slotId, court, startsAt, priceXlm }) {
  const acct = await server.loadAccount(venueKp.publicKey());
  const fee = String(await server.fetchBaseFee());
  const placeholder = { v: 1, slotId, venue: venueKp.publicKey(), court, startsAt, priceXlm, asset: 'native', balanceId: 'pending' };
  const tx = new TransactionBuilder(acct, { fee, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.createClaimableBalance({
      asset: XLM,
      amount: '0.0000001',
      claimants: [new Claimant(venueKp.publicKey(), Claimant.predicateUnconditional())],
    }))
    .addMemo(Memo.hash(Buffer.from(termsHash(placeholder), 'hex')))
    .setTimeout(120)
    .build();
  const balanceId = tx.getClaimableBalanceId(0);
  tx.sign(venueKp);
  const res = await submit(tx);
  if (!res.ok) throw new Error(`slot lock failed: ${JSON.stringify(res.error)}`);
  const slot = { slotId, venue: venueKp.publicKey(), court, startsAt, priceXlm, asset: 'native', balanceId, lockTxHash: res.hash, lockLedger: res.ledger };
  slot.termsHash = termsHash(slot);
  const entry = await fetchBalanceEntry(balanceId);
  if (entry.status !== 200) throw new Error(`claimable balance entry not found: ${balanceId} (${entry.status})`);
  return slot;
}

function buildGroupTx({ channelKp, venueKp, playerKps, slot, maxTime, priceXlm = slot.priceXlm, channelAccount }) {
  const fee = String(buildGroupTx.baseFee || 100);
  const opsCount = 1 + playerKps.length;
  const builder = new TransactionBuilder(channelAccount, {
    fee,
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: 0, maxTime },
  })
    .addOperation(Operation.claimClaimableBalance({ balanceId: slot.balanceId, source: venueKp.publicKey() }));
  for (const p of playerKps) {
    builder.addOperation(Operation.payment({
      source: p.publicKey(),
      destination: venueKp.publicKey(),
      asset: XLM,
      amount: String(priceXlm),
    }));
  }
  builder.addMemo(Memo.hash(Buffer.from(termsHash(slot), 'hex')));
  const tx = builder.build();
  if (tx.operations.length !== opsCount) throw new Error('unexpected op count');
  return tx;
}

const signersFor = ({ channelKp, venueKp, playerKps }) => [channelKp, venueKp, ...playerKps];

async function balancesOf(keys, names) {
  const out = {};
  for (const n of names) out[n] = await nativeBalance(keys[n].publicKey());
  return out;
}

function summarizeTx(tx) {
  return {
    hash: Buffer.from(tx.hash()).toString('hex'),
    fee: tx.fee,
    timeBounds: tx.timeBounds,
    memo: tx.memo ? { type: tx.memo.type, value: tx.memo.value?.toString('hex') } : null,
    operations: tx.operations.map((op, i) => ({
      i, type: op.type, source: op.source, destination: op.destination,
      amount: op.amount, asset: op.asset?.toString?.(), balanceId: op.balanceId,
    })),
  };
}

async function main() {
  const evidence = { startedAt: new Date().toISOString(), network: 'testnet', horizon: 'https://horizon-testnet.stellar.org', tests: {}, proofs: {} };
  const keys = await ensureAccounts();
  const venue = keys.venue, channelA = keys.channelA, channelB = keys.channelB;
  const playersA = [keys.a1, keys.a2, keys.a3, keys.a4];
  const playersB = [keys.b1, keys.b2, keys.b3, keys.b4];
  const poor = keys.poor;
  buildGroupTx.baseFee = await server.fetchBaseFee();

  evidence.accounts = {
    venue: venue.publicKey(), channelA: channelA.publicKey(), channelB: channelB.publicKey(),
    playersA: playersA.map((k) => k.publicKey()), playersB: playersB.map((k) => k.publicKey()), poorPlayer: poor.publicKey(),
    baseFeeStroops: buildGroupTx.baseFee,
  };
  log('accounts ready; baseFee =', buildGroupTx.baseFee);

  const verifyBalances = async (slotName, slot, before, winner) => {
    const after = { venue: await nativeBalance(venue.publicKey()) };
    for (const n of ['channelA', 'channelB', 'a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4']) after[n] = await nativeBalance(keys[n].publicKey());
    const deltas = {
      venue: xlmDiff(before.venue.raw, after.venue.raw),
      channelA: xlmDiff(before.channelA.raw, after.channelA.raw),
      channelB: xlmDiff(before.channelB.raw, after.channelB.raw),
      playersA: ['a1', 'a2', 'a3', 'a4'].map((n) => xlmDiff(before[n].raw, after[n].raw)),
      playersB: ['b1', 'b2', 'b3', 'b4'].map((n) => xlmDiff(before[n].raw, after[n].raw)),
    };
    const losingPlayers = winner === 'A' ? deltas.playersB : deltas.playersA;
    const winningPlayers = winner === 'A' ? deltas.playersA : deltas.playersB;
    const checks = {
      winnerPaidShareEach: winningPlayers.every((d) => Math.abs(d + slot.priceXlm) < 1e-9),
      loserPaidNothing: losingPlayers.every((d) => d === 0),
      venueReceivedFourSharesPlusLock: Math.abs(deltas.venue - (4 * slot.priceXlm + 0.0000001)) < 1e-9,
    };
    const entryAfter = await fetchBalanceEntry(slot.balanceId);
    checks.slotLockConsumed = entryAfter.status === 404;
    return { after, deltas, checks, balanceEntryStatusAfter: entryAfter.status };
  };

  // ---------- Test 1: race, both groups concurrently on one fresh slot ----------
  {
    const slot = await createSlot(venue, { slotId: 'lagos-2026-12-16-1900-court2', court: 'Court 2', startsAt: '2026-12-16T19:00:00Z', priceXlm: 12 });
    const before = await balancesOf(keys, ['venue', 'channelA', 'channelB', 'a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4']);
    const maxTime = Math.floor(Date.now() / 1000) + 120;
    const txA = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime, channelAccount: await server.loadAccount(channelA.publicKey()) });
    const txB = buildGroupTx({ channelKp: channelB, venueKp: venue, playerKps: playersB, slot, maxTime, channelAccount: await server.loadAccount(channelB.publicKey()) });
    const sigsA = signersFor({ channelKp: channelA, venueKp: venue, playerKps: playersA });
    const sigsB = signersFor({ channelKp: channelB, venueKp: venue, playerKps: playersB });
    txA.sign(...sigsA); txB.sign(...sigsB);
    const [resA, resB] = await Promise.all([submit(txA), submit(txB)]);
    const winners = [resA, resB].filter((r) => r.ok);
    const winner = resA.ok && !resB.ok ? 'A' : resB.ok && !resA.ok ? 'B' : null;
    if (!winner) throw new Error(`race did not produce exactly one winner: ${JSON.stringify({ resA, resB }, null, 2)}`);
    const bal = await verifyBalances('race', slot, before, winner);
    const loserTx = winner === 'A' ? txB : txA;
    const again = await submit(loserTx);
    evidence.tests.race = {
      slot, maxTime, txA: summarizeTx(txA), txB: summarizeTx(txB),
      txA_hash: resA.hash, txB_hash: resB.hash, resultA: resA.ok ? { ok: true, ledger: resA.ledger } : { ok: false, error: resA.error },
      resultB: resB.ok ? { ok: true, ledger: resB.ledger } : { ok: false, error: resB.error },
      winner, balances: bal, resubmitLoser: again.ok ? { ok: true } : { ok: false, error: again.error },
    };
    log('TEST 1 race: winner', winner, '| A:', resA.ok ? 'ok' : JSON.stringify(resA.error?.codes), '| B:', resB.ok ? 'ok' : JSON.stringify(resB.error?.codes));
    log('  balances:', JSON.stringify(bal.deltas), 'checks:', JSON.stringify(bal.checks));
  }

  // ---------- Test 2: reversed order on a fresh slot (B submits first, then A) ----------
  {
    const slot = await createSlot(venue, { slotId: 'lagos-2026-12-16-2000-court2', court: 'Court 2', startsAt: '2026-12-16T20:00:00Z', priceXlm: 12 });
    const before = await balancesOf(keys, ['venue', 'channelA', 'channelB', 'a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4']);
    const maxTime = Math.floor(Date.now() / 1000) + 120;
    const txB = buildGroupTx({ channelKp: channelB, venueKp: venue, playerKps: playersB, slot, maxTime, channelAccount: await server.loadAccount(channelB.publicKey()) });
    txB.sign(...signersFor({ channelKp: channelB, venueKp: venue, playerKps: playersB }));
    const resB = await submit(txB);
    const txA = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime, channelAccount: await server.loadAccount(channelA.publicKey()) });
    txA.sign(...signersFor({ channelKp: channelA, venueKp: venue, playerKps: playersA }));
    const resA = await submit(txA);
    const bal = await verifyBalances('reversed', slot, before, 'B');
    evidence.tests.reversed = {
      slot, txA_hash: resA.hash, txB_hash: resB.hash,
      resultA: resA.ok ? { ok: true, ledger: resA.ledger } : { ok: false, error: resA.error },
      resultB: resB.ok ? { ok: true, ledger: resB.ledger } : { ok: false, error: resB.error },
      balances: bal,
    };
    log('TEST 2 reversed: B', resB.ok ? 'ok' : JSON.stringify(resB.error?.codes), '| A', resA.ok ? 'ok' : JSON.stringify(resA.error?.codes), 'checks', JSON.stringify(bal.checks));
    if (!(resB.ok && !resA.ok)) throw new Error('reversed test failed');
  }

  // ---------- Test 3: underfunded fourth player rolls back everything; another group then wins the same slot ----------
  {
    const slot = await createSlot(venue, { slotId: 'lagos-2026-12-16-2100-court2', court: 'Court 2', startsAt: '2026-12-16T21:00:00Z', priceXlm: 12 });
    const poorBefore = await nativeBalance(poor.publicKey());
    const before = await balancesOf(keys, ['venue', 'channelA', 'channelB', 'a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4']);
    const maxTime = Math.floor(Date.now() / 1000) + 120;
    const txC = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: [keys.a1, keys.a2, keys.a3, poor], slot, maxTime, channelAccount: await server.loadAccount(channelA.publicKey()) });
    txC.sign(...signersFor({ channelKp: channelA, venueKp: venue, playerKps: [keys.a1, keys.a2, keys.a3, poor] }));
    const resC = await submit(txC);
    const poorAfterFail = await nativeBalance(poor.publicKey());
    const afterFail = await balancesOf(keys, ['venue', 'channelA', 'channelB', 'a1', 'a2', 'a3']);
    const entryAfterFail = await fetchBalanceEntry(slot.balanceId);
    const checksFail = {
      failed: !resC.ok,
      failureIsOpUnderfunded: resC.error?.codes?.operations?.includes('op_underfunded') === true,
      failedGroupPlayersUnchanged: ['a1', 'a2', 'a3'].every((n) => xlmDiff(before[n].raw, afterFail[n].raw) === 0) && xlmDiff(poorBefore.raw, poorAfterFail.raw) === 0,
      lockStillAvailable: entryAfterFail.status === 200,
    };
    const txB = buildGroupTx({ channelKp: channelB, venueKp: venue, playerKps: playersB, slot, maxTime, channelAccount: await server.loadAccount(channelB.publicKey()) });
    txB.sign(...signersFor({ channelKp: channelB, venueKp: venue, playerKps: playersB }));
    const resB = await submit(txB);
    const entryAfterWin = await fetchBalanceEntry(slot.balanceId);
    evidence.tests.underfunded = {
      slot, poorPlayer: { before: poorBefore.raw, afterFailedTx: poorAfterFail.raw },
      txC_hash: resC.hash, resultC: resC.ok ? { ok: true } : { ok: false, error: resC.error },
      checksAfterFailedGroup: checksFail, balanceEntryStatusAfterFailedGroup: entryAfterFail.status,
      txB_hash: resB.hash, resultB: resB.ok ? { ok: true, ledger: resB.ledger } : { ok: false, error: resB.error },
      balanceEntryStatusAfterWinner: entryAfterWin.status,
    };
    log('TEST 3 underfunded:', JSON.stringify(checksFail), '| codes', JSON.stringify(resC.error?.codes), '| B then wins:', resB.ok);
    if (!(checksFail.failed && checksFail.failureIsOpUnderfunded && checksFail.failedGroupPlayersUnchanged && checksFail.lockStillAvailable && resB.ok)) throw new Error('underfunded test failed');
  }

  // ---------- Test 4: expired timebounds rejected; fresh transaction then succeeds ----------
  {
    const slot = await createSlot(venue, { slotId: 'lagos-2026-12-17-1900-court2', court: 'Court 2', startsAt: '2026-12-17T19:00:00Z', priceXlm: 12 });
    const before = await balancesOf(keys, ['venue', 'a1', 'a2', 'a3', 'a4']);
    const txExpired = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime: Math.floor(Date.now() / 1000) - 10, channelAccount: await server.loadAccount(channelA.publicKey()) });
    txExpired.sign(...signersFor({ channelKp: channelA, venueKp: venue, playerKps: playersA }));
    const resExpired = await submit(txExpired);
    const entryAfterExpired = await fetchBalanceEntry(slot.balanceId);
    const maxTime = Math.floor(Date.now() / 1000) + 120;
    const txFresh = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime, channelAccount: await server.loadAccount(channelA.publicKey()) });
    txFresh.sign(...signersFor({ channelKp: channelA, venueKp: venue, playerKps: playersA }));
    const resFresh = await submit(txFresh);
    const after = await balancesOf(keys, ['venue', 'a1', 'a2', 'a3', 'a4']);
    evidence.tests.expired = {
      slot, expiredTx: { hash: resExpired.hash, ok: resExpired.ok, error: resExpired.error || null },
      lockStatusAfterExpired: entryAfterExpired.status,
      freshTx: { hash: resFresh.hash, ok: resFresh.ok, error: resFresh.error || null, ledger: resFresh.ledger },
      playerDeltas: ['a1', 'a2', 'a3', 'a4'].map((n) => xlmDiff(before[n].raw, after[n].raw)),
    };
    log('TEST 4 expired:', resExpired.ok ? 'UNEXPECTED OK' : JSON.stringify(resExpired.error?.codes), '| lock', entryAfterExpired.status, '| fresh succeeds:', resFresh.ok);
    if (resExpired.ok || resFresh.ok !== true) throw new Error('expired test failed');
  }

  // ---------- Test 5: altered terms / tampered transaction rejected; original signatures remain usable ----------
  {
    const slot = await createSlot(venue, { slotId: 'lagos-2026-12-17-2000-court2', court: 'Court 2', startsAt: '2026-12-17T20:00:00Z', priceXlm: 12 });
    const maxTime = Math.floor(Date.now() / 1000) + 120;
    const txOk = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime, channelAccount: await server.loadAccount(channelA.publicKey()) });
    txOk.sign(...signersFor({ channelKp: channelA, venueKp: venue, playerKps: playersA }));
    // Tampered terms: player 1 pays 13 XLM instead of 12, carrying the signatures made for the 12 XLM transaction.
    const txTamperedRaw = buildGroupTx({ channelKp: channelA, venueKp: venue, playerKps: playersA, slot, maxTime, priceXlm: 13, channelAccount: await server.loadAccount(channelA.publicKey()) });
    // Attach the signatures that were valid for the original 12 XLM terms to the altered transaction.
    const tamperedEnvelope = txTamperedRaw.toEnvelope();
    tamperedEnvelope.value.signatures = txOk.toEnvelope().value.signatures;
    const txTampered = new Transaction(tamperedEnvelope, Networks.TESTNET);
    evidence.proofs.tamperedHashDiffers = Buffer.from(txTampered.hash()).toString('hex') !== Buffer.from(txOk.hash()).toString('hex');
    const beforeTampered = await balancesOf(keys, ['venue', 'channelA', 'a1', 'a2', 'a3', 'a4']);
    const resTampered = await submit(txTampered);
    const afterTampered = await balancesOf(keys, ['venue', 'channelA', 'a1', 'a2', 'a3', 'a4']);
    const tamperedUnchanged = ['venue', 'channelA', 'a1', 'a2', 'a3', 'a4'].every((n) => xlmDiff(beforeTampered[n].raw, afterTampered[n].raw) === 0);
    const entryAfterTampered = await fetchBalanceEntry(slot.balanceId);
    const resOk = await submit(txOk);
    const dupBefore = {
      venue: await nativeBalance(venue.publicKey()),
      players: await Promise.all(playersA.map((p) => nativeBalance(p.publicKey()))),
    };
    const resDup = await submit(txOk);
    const dupAfter = {
      venue: await nativeBalance(venue.publicKey()),
      players: await Promise.all(playersA.map((p) => nativeBalance(p.publicKey()))),
    };
    const duplicate = {
      ok: resDup.ok,
      error: resDup.error || null,
      venueUnchanged: xlmDiff(dupBefore.venue.raw, dupAfter.venue.raw) === 0,
      playersUnchanged: playersA.every((_, i) => xlmDiff(dupBefore.players[i].raw, dupAfter.players[i].raw) === 0),
    };
    evidence.tests.tamperedAndDuplicate = {
      slot, termsHashOriginal: termsHash(slot),
      txOk_hash: resOk.hash, txTampered_hash: resTampered.hash,
      tampered: { ok: resTampered.ok, error: resTampered.error || null, balancesUnchanged: tamperedUnchanged },
      lockStatusAfterTampered: entryAfterTampered.status,
      original: { ok: resOk.ok, ledger: resOk.ledger, error: resOk.error || null },
      duplicateSubmission: duplicate,
    };
    log('TEST 5 tampered:', resTampered.ok ? 'UNEXPECTED OK' : JSON.stringify(resTampered.error?.codes), '| lock', entryAfterTampered.status, '| original succeeds:', resOk.ok);
    log('TEST 6 duplicate:', resDup.ok ? 'idempotent ok (already applied)' : JSON.stringify(resDup.error?.codes), '| unchanged:', duplicate.venueUnchanged && duplicate.playersUnchanged);
    if (resTampered.ok || !resOk.ok || !tamperedUnchanged || !duplicate.venueUnchanged || !duplicate.playersUnchanged) throw new Error('tampered/duplicate test failed');
  }

  // Pure local term-hash sensitivity checks.
  {
    const base = { v: 1, slotId: 's', venue: 'G', court: 'Court 2', startsAt: '2026-12-16T19:00:00Z', priceXlm: 12, asset: 'native', balanceId: 'B' };
    const h = termsHash(base);
    const variants = {
      price: termsHash({ ...base, priceXlm: 13 }),
      court: termsHash({ ...base, court: 'Court 1' }),
      startsAt: termsHash({ ...base, startsAt: '2026-12-16T19:30:00Z' }),
      venue: termsHash({ ...base, venue: 'G2' }),
      balanceId: termsHash({ ...base, balanceId: 'B2' }),
    };
    evidence.proofs.termsHashSensitivity = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, v !== h]));
    if (!Object.values(evidence.proofs.termsHashSensitivity).every(Boolean)) throw new Error('terms hash collision');
  }

  evidence.finishedAt = new Date().toISOString();
  fs.writeFileSync(EVIDENCE_FILE, JSON.stringify(evidence, null, 2));
  log('\nWrote', EVIDENCE_FILE);
}

main().catch((err) => {
  console.error('SPIKE FAILED:', err?.stack || err);
  process.exit(1);
});
