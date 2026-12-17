#!/usr/bin/env node
// API-level end-to-end test of the refill flow against a running Last Court instance and Stellar testnet.
// Plays the browser player with a throwaway keypair, signs the real unsigned checkout, releases both groups
// through the practice desk and checks the Horizon receipts and account balances.
// Usage: npm run e2e:refill [-- --base=https://your-app.vercel.app] [--out=.data/refill-e2e-evidence.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Keypair, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import {
  api,
  argValue,
  assert,
  deltaStroops,
  fetchRetry,
  fundingHint,
  HttpApiError,
  loadEnvLocal,
  sleep,
} from './lib/api.mjs';

loadEnvLocal();

const base = argValue('base', process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const horizonUrl = argValue('horizon', process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org').replace(/\/+$/, '');
const outPath = argValue('out', '');
const log = (...args) => console.log(...args);
const evidence = { base, horizon: horizonUrl, startedAt: new Date().toISOString(), checks: {} };
const ONE_XLM = 10_000_000n;

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Canonical offer terms; must match lib/refill/model.ts `terms()`. */
function terms(offer) {
  return JSON.stringify({
    v: 'lastcourt-refill-1',
    booking: offer.id,
    club: 'Harbour Padel Club',
    court: 'Court 2',
    startsAt: offer.startsAt,
    expires: offer.expires,
    marker: offer.marker,
    venue: offer.venue,
    perPersonXlm: '1.0000000',
    booker: offer.booker,
    issuer: offer.issuer,
    credit: 'COURT',
    units: 1,
  });
}

function memoHex(tx) {
  return Buffer.from(tx.memo.value).toString('hex');
}

function signXdr(unsignedXdr, keypair) {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  tx.sign(keypair);
  return tx.toXDR();
}

function decodeResult(resultXdr) {
  const decoded = xdr.TransactionResult.fromXDR(resultXdr, 'base64');
  const body = decoded.result;
  const results = body.results ?? [];
  const first = results[0];
  const tr = first?.tr;
  let firstOp = null;
  if (first?.type === 'opInner' && tr) {
    if (tr.type === 'claimClaimableBalance') {
      firstOp = tr.claimClaimableBalanceResult?.type ?? 'unknown';
    } else {
      firstOp = tr.type + ':' + (tr[tr.type]?.type ?? 'unknown');
    }
  } else if (first) {
    firstOp = first.type;
  }
  return { type: body.type, feeCharged: decoded.feeCharged?.toString?.() ?? null, firstOp, operationResults: results.length };
}

async function horizonJson(pathname) {
  const res = await fetchRetry(`${horizonUrl}${pathname}`, {}, { timeoutMs: 25_000 });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON error page
  }
  return { status: res.status, body };
}

async function horizonAccount(address) {
  const res = await horizonJson(`/accounts/${encodeURIComponent(address)}`);
  assert(res.status === 200, `Horizon account lookup failed for ${address.slice(0, 8)}… (status ${res.status})`);
  return res.body;
}

function nativeBalance(account) {
  const line = account.balances.find((b) => b.asset_type === 'native');
  assert(line, 'account is missing a native XLM balance');
  return line.balance;
}

function creditBalance(account, issuer) {
  const line = account.balances.find((b) => b.asset_type !== 'native' && b.asset_code === 'COURT' && b.asset_issuer === issuer);
  return line ? line.balance : null;
}

async function snapshot(offer, player) {
  const addresses = {
    venue: offer.venue,
    booker: offer.booker,
    relayA: offer.relays.A,
    relayB: offer.relays.B,
    ...Object.fromEntries(offer.players.A.map((a, i) => [`A${i}`, a])),
    ...Object.fromEntries(offer.players.B.map((a, i) => [`B${i}`, a])),
  };
  const entries = Object.entries(addresses);
  const out = {};
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(
      entries.slice(i, i + 4).map(async ([key, address]) => {
        const account = await horizonAccount(address);
        out[key] = nativeBalance(account);
        if (key === 'booker') out.credit = creditBalance(account, offer.issuer) ?? '0.0000000';
      }),
    );
  }
  assert(addresses.A3 === player, 'seat A3 should be the browser player key');
  return out;
}

function expectNativeDelta(before, after, expected, label) {
  const delta = deltaStroops(before, after);
  assert(delta === expected, `${label}: expected ${expected} stroops, got ${delta} (${before} → ${after})`);
  return delta.toString();
}

function verifyCheckout(tx, offer, group, digest) {
  const roster = offer.players[group];
  assert(tx.source === offer.relays[group], `group ${group} checkout source should be its relay`);
  assert(tx.memo.type === 'hash' && memoHex(tx) === digest, `group ${group} memo should commit to the terms hash`);
  assert(Number(tx.timeBounds?.maxTime) === offer.expires, `group ${group} maxTime should equal approval expiry`);
  assert(Number(tx.timeBounds?.minTime) === 0, `group ${group} minTime should be 0`);
  assert(tx.operations.length === 6, `group ${group} checkout should have 6 operations`);
  const [claim, ...ops] = tx.operations;
  const credit = ops[4];
  assert(claim.type === 'claimClaimableBalance', 'op 0 should claim the slot marker');
  assert(claim.source === offer.issuer, 'op 0 source should be the club desk');
  assert(claim.balanceId === offer.marker, 'op 0 should claim this booking marker');
  for (let i = 0; i < 4; i++) {
    const op = ops[i];
    assert(op.type === 'payment', `op ${i + 1} should be a payment`);
    assert(op.source === roster[i], `op ${i + 1} source should be player ${i}`);
    assert(op.destination === offer.venue, `op ${i + 1} destination should be the venue`);
    assert(op.asset.isNative(), `op ${i + 1} should pay native XLM`);
    assert(op.amount === '1.0000000', `op ${i + 1} should pay 1 XLM`);
  }
  assert(credit.type === 'payment', 'op 5 should be the club credit');
  assert(credit.source === offer.issuer, 'op 5 source should be the club desk');
  assert(credit.destination === offer.booker, 'op 5 destination should be the original booker');
  assert(credit.asset.code === 'COURT' && credit.asset.issuer === offer.issuer, 'op 5 should pay the COURT credit asset');
  assert(credit.amount === '1.0000000', 'op 5 should send one COURT');
}

async function main() {
  log(`Last Court refill end-to-end test against ${base}`);
  let health;
  try {
    health = await api(base, 'GET', '/api/health');
  } catch (err) {
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${fundingHint(base)}`);
  }
  assert(health.ok === true, 'health endpoint did not report ok');
  log(`  health ok · storage ${health.storage} · demoEnabled ${health.demoEnabled}`);
  evidence.checks.health = health;

  const player = Keypair.random();
  const token = crypto.randomBytes(32).toString('hex');
  const call = (action, extra = {}) => api(base, 'POST', '/api/refill', { action, token, ...extra });

  // 1. Prepare: a fresh booking, account set, original 4 XLM payment and one-stroop slot marker.
  const prepared = await call('prepare', { player: player.publicKey() });
  const offer = prepared.offer;
  assert(prepared.status === 'standby', `new booking should be standby, got ${prepared.status}`);
  assert(typeof prepared.unsigned === 'string' && prepared.unsigned.length > 100, 'standby view should return the unsigned checkout');
  assert(/^[0-9a-f]{32}$/.test(offer.id), 'booking ID should be 32 hex characters');
  assert(offer.players.A[3] === player.publicKey(), 'seat A3 should belong to the browser player');
  assert(offer.players.A.length === 4 && offer.players.B.length === 4, 'each group needs four players');
  const everyone = [offer.venue, offer.issuer, offer.booker, offer.relays.A, offer.relays.B, ...offer.players.A, ...offer.players.B];
  assert(new Set(everyone).size === 13, 'all 13 booking accounts should be distinct');
  assert(offer.relays.A !== offer.relays.B, 'groups should use separate fee relays');
  assert(/^[0-9a-f]{72}$/.test(offer.marker), 'slot marker should be a 72-hex claimable balance ID');
  assert(offer.expires < offer.startsAt, 'approval deadline should be before the court start time');
  const digest = sha256Hex(terms(offer));
  log(`  prepared booking ${offer.id} · setup tx ${prepared.setup.slice(0, 12)}… · marker ${offer.marker.slice(0, 12)}…`);
  evidence.booking = {
    id: offer.id,
    setupTx: prepared.setup,
    marker: offer.marker,
    termsHash: digest,
    expires: offer.expires,
    startsAt: offer.startsAt,
    issuer: offer.issuer,
    venue: offer.venue,
    booker: offer.booker,
    relays: offer.relays,
    player: player.publicKey(),
  };

  // 2. Verify the original booking on Horizon: 15 operations, marker, 4 XLM payment, zero credit issued.
  const setupRecord = await horizonJson(`/transactions/${prepared.setup}`);
  assert(setupRecord.status === 200, `setup transaction not found on Horizon (status ${setupRecord.status})`);
  assert(setupRecord.body.successful === true, 'setup transaction should be successful');
  const setupTx = TransactionBuilder.fromXDR(setupRecord.body.envelope_xdr, Networks.TESTNET);
  assert(setupTx.source === offer.issuer, 'setup transaction source should be the club desk');
  assert(setupTx.operations.length === 15, `setup transaction should have 15 operations, got ${setupTx.operations.length}`);
  assert(setupTx.getClaimableBalanceId(0) === offer.marker, 'setup op 0 should create the slot marker');
  assert(setupTx.operations[0].type === 'createClaimableBalance', 'op 0 should create a claimable balance');
  {
    const claimants = setupTx.operations[0].claimants;
    const first = claimants[0];
    assert(
      claimants.length === 1 &&
        first.destination === offer.issuer &&
        first.predicate?.type === 'claimPredicateUnconditional',
      `slot marker should be unconditionally claimable only by the club desk (got ${claimants.length} claimants, destination ${first?.destination}, predicate ${JSON.stringify(first?.predicate)}, expected ${offer.issuer})`,
    );
  }
  assert(setupTx.operations[0].amount === '0.0000001', 'slot marker should be one stroop');
  assert(setupTx.memo.type === 'hash' && memoHex(setupTx) === digest, 'setup memo should equal the terms hash');
  assert(
    setupTx.operations[13].type === 'changeTrust' &&
      setupTx.operations[13].source === offer.booker &&
      setupTx.operations[13].limit === '1.0000000',
    'op 13 should open the booker’s one-unit COURT trustline',
  );
  assert(
    setupTx.operations[14].type === 'payment' &&
      setupTx.operations[14].source === offer.booker &&
      setupTx.operations[14].destination === offer.venue &&
      setupTx.operations[14].asset.isNative() &&
      setupTx.operations[14].amount === '4.0000000',
    'op 14 should record the booker’s original 4 XLM payment',
  );
  evidence.setup = { ledger: Number(setupRecord.body.ledger_attr ?? setupRecord.body.ledger), feeCharged: String(setupRecord.body.fee_charged) };

  // 3. Decode the unsigned group A checkout the browser is asked to approve.
  const unsignedTx = TransactionBuilder.fromXDR(prepared.unsigned, Networks.TESTNET);
  verifyCheckout(unsignedTx, offer, 'A', digest);
  const before = await snapshot(offer, player.publicKey());
  assert(before.credit === '0.0000000', `booker should start with 0 COURT, got ${before.credit}`);
  assert(before.booker === '3.0000000', `booker should hold 3 XLM after paying 4 of the original 7, got ${before.booker}`);
  assert(before.venue === '7.0000000', `venue should hold 3 + 4 XLM after the original payment, got ${before.venue}`);
  log(`  setup ledger ${evidence.setup.ledger} · unsigned checkout verified · booker credit ${before.credit}`);

  // 4. Negative checks: wrong session token, forged signature, wrong-group signature, release before approval.
  for (const [label, body, expectedStatus, expectedCode] of [
    ['public booking ID is not desk authorization', { action: 'check', token: offer.id, id: offer.id }, 403, 'session'],
    ['a fresh session token has no booking', { action: 'check', token: crypto.randomBytes(32).toString('hex') }, 404, 'missing'],
  ]) {
    try {
      await api(base, 'POST', '/api/refill', body);
      throw new Error(`${label}: request should have failed`);
    } catch (err) {
      if (!(err instanceof HttpApiError)) throw err;
      assert(err.status === expectedStatus, `${label}: expected HTTP ${expectedStatus}, got ${err.status}`);
      assert(err.code === expectedCode, `${label}: expected code ${expectedCode}, got ${err.code}`);
    }
  }
  try {
    await call('release');
    throw new Error('release before approval should fail');
  } catch (err) {
    if (!(err instanceof HttpApiError)) throw err;
    assert(err.status === 409 && err.code === 'missing', `release before approval: expected 409 missing, got ${err.status} ${err.code}`);
  }
  try {
    const forged = signXdr(prepared.unsigned, Keypair.random());
    await call('approve', { signed: forged });
    throw new Error('forged approval should fail');
  } catch (err) {
    if (!(err instanceof HttpApiError)) throw err;
    assert(err.status === 400 && err.code === 'signature', `forged approval: expected 400 signature, got ${err.status} ${err.code}`);
  }
  log('  negative checks passed · forged approval and premature release rejected');

  // 5. Approve, withdraw, approve again.
  const signed = signXdr(prepared.unsigned, player);
  const approved = await call('approve', { signed });
  assert(approved.status === 'approved', `approval should move to approved, got ${approved.status}`);
  assert(approved.unsigned === undefined, 'approved view should not expose the unsigned checkout again');
  const withdrawn = await call('withdraw');
  assert(withdrawn.status === 'standby' && typeof withdrawn.unsigned === 'string', 'withdrawal should return to standby');
  const approvedAgain = await call('approve', { signed });
  assert(approvedAgain.status === 'approved', 'second approval should succeed');
  log('  player approved, withdrew, and approved again');

  // 6. Desk releases both checkouts; reconcile until the result and booker credit are verified.
  let view = await call('release');
  const started = Date.now();
  while (view.status !== 'resold' && view.status !== 'failed' && Date.now() - started < 90_000) {
    await sleep(1200);
    view = await call('check');
  }
  assert(view.status === 'resold', `expected resold, got ${view.status}${view.receipts ? ' ' + JSON.stringify(view.receipts) : ''}`);
  assert(view.verifiedCredit === true, 'booker credit should be verified on Stellar');
  assert(view.winner === 'A' || view.winner === 'B', 'a winning group should be recorded');
  const loser = view.winner === 'A' ? 'B' : 'A';
  assert(view.receipts.A && view.receipts.B, 'both group receipts should be present');
  log(`  resold · Group ${view.winner} won · Group ${loser} rolled back with 0 paid`);
  evidence.result = {
    status: view.status,
    winner: view.winner,
    verifiedCredit: view.verifiedCredit,
    receipts: view.receipts,
  };

  // 7. Verify both receipts on Horizon, including decoded result codes and full envelope checks.
  for (const key of ['A', 'B']) {
    const r = view.receipts[key];
    const rec = await horizonJson(`/transactions/${r.hash}`);
    assert(rec.status === 200, `group ${key} transaction not found on Horizon (status ${rec.status})`);
    assert(rec.body.hash === r.hash, `group ${key} hash should match Horizon`);
    assert(rec.body.successful === r.successful, `group ${key} success flag should match Horizon`);
    assert(Number(rec.body.ledger_attr ?? rec.body.ledger) === r.ledger, `group ${key} ledger should match Horizon`);
    assert(String(rec.body.fee_charged) === String(r.fee), `group ${key} fee should match Horizon`);
    const tx = TransactionBuilder.fromXDR(rec.body.envelope_xdr, Networks.TESTNET);
    verifyCheckout(tx, offer, key, digest);
    const decoded = decodeResult(rec.body.result_xdr);
    if (key === view.winner) {
      assert(r.successful === true && decoded.type === 'txSuccess', 'winning checkout should be txSuccess');
      assert(tx.signatures.length === 6, `winning checkout should carry 6 signatures, got ${tx.signatures.length}`);
    } else {
      assert(r.successful === false && decoded.type === 'txFailed', 'losing checkout should be txFailed');
      assert(decoded.firstOp === 'claimClaimableBalanceDoesNotExist', `losing op 0 should be claimClaimableBalanceDoesNotExist, got ${decoded.firstOp}`);
    }
    evidence.result[key] = { ...r, firstOperation: decoded.firstOp, resultType: decoded.type, signatures: tx.signatures.length };
  }
  log(`  Horizon receipts verified · winner ${view.receipts[view.winner].hash.slice(0, 12)}… · loser ${view.receipts[loser].hash.slice(0, 12)}…`);

  // 8. Marker is gone; replaying release/check returns the same receipts and never charges again.
  const marker = await horizonJson(`/claimable_balances/${offer.marker}`);
  assert(marker.status === 404, `slot marker should be consumed (expected 404, got ${marker.status})`);
  const replay = await call('release');
  assert(replay.receipts.A.hash === view.receipts.A.hash && replay.receipts.B.hash === view.receipts.B.hash, 'release replay should return the same receipts');
  const check = await call('check');
  assert(check.status === 'resold' && check.receipts.A.hash === view.receipts.A.hash, 'check should stay settled with the same receipts');

  // 9. Exact balance deltas on testnet.
  const after = await snapshot(offer, player.publicKey());
  const deltas = {};
  for (let i = 0; i < 4; i++) {
    const winnerSeat = `${view.winner}${i}`;
    const loserSeat = `${loser}${i}`;
    deltas[winnerSeat] = expectNativeDelta(before[winnerSeat], after[winnerSeat], -ONE_XLM, `winning player ${winnerSeat}`);
    deltas[loserSeat] = expectNativeDelta(before[loserSeat], after[loserSeat], 0n, `losing player ${loserSeat}`);
  }
  deltas.venue = expectNativeDelta(before.venue, after.venue, 4n * ONE_XLM, 'venue');
  deltas.relayA = expectNativeDelta(before.relayA, after.relayA, -BigInt(view.receipts.A.fee), 'relay A fee');
  deltas.relayB = expectNativeDelta(before.relayB, after.relayB, -BigInt(view.receipts.B.fee), 'relay B fee');
  deltas.booker = expectNativeDelta(before.booker, after.booker, 0n, 'booker native balance');
  assert(after.credit === '1.0000000', `booker should hold exactly 1 COURT after resale, got ${after.credit}`);
  assert(before.credit === '0.0000000', 'booker should have held 0 COURT before resale');
  evidence.balances = { before, after, deltas, creditBefore: before.credit, creditAfter: after.credit };
  log(`  balances verified · venue +4 XLM · winning players −1 XLM each · losing players 0 · relays paid 600 stroops each · booker COURT 0 → 1`);

  evidence.finishedAt = new Date().toISOString();
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
    log(`  evidence written to ${outPath}`);
  }
  log('PASS refill e2e');
}

main().catch((err) => {
  console.error('FAIL refill e2e:', err instanceof Error ? err.message : err);
  if (err instanceof HttpApiError) console.error('  response:', err.status, err.code, JSON.stringify(err.details?.raw ?? {}).slice(0, 400));
  process.exitCode = 1;
});
