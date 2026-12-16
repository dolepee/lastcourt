#!/usr/bin/env node
// API-level end-to-end test against a running Last Court instance and Stellar testnet.
// Usage: npm run e2e [-- --base=http://127.0.0.1:3000] [--out=.data/e2e-evidence.json]
import fs from 'node:fs';
import path from 'node:path';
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
const horizonUrl = (process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org').replace(/\/+$/, '');
const outPath = argValue('out', '');
const PRICE_XLM = '12';
const PRICE_STROOPS = 120_000_000n;
const TERMS_MEMO = (hex) => Buffer.from(hex, 'hex').toString('base64');
const log = (...args) => console.log(...args);
const evidence = { base, horizon: horizonUrl, startedAt: new Date().toISOString(), checks: {} };

function signXdr(unsignedXdr, keypair) {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  tx.sign(keypair);
  return tx.toXDR();
}

function decodeTransactionResult(resultXdr) {
  const decoded = xdr.TransactionResult.fromXDR(resultXdr, 'base64');
  const body = decoded.result;
  const results = body.results ?? [];
  const first = results[0];
  const tr = first?.tr;
  let firstOp = null;
  if (first?.type === 'opInner' && tr) {
    if (tr.type === 'claimClaimableBalance') {
      firstOp = { kind: 'claimClaimableBalance', result: tr.claimClaimableBalanceResult?.type ?? 'unknown' };
    } else if (tr.type === 'payment') {
      firstOp = { kind: 'payment', result: tr.paymentResult?.type ?? 'unknown' };
    } else {
      firstOp = { kind: tr.type, result: 'unknown' };
    }
  } else if (first) {
    firstOp = { kind: first.type, result: 'not_inner' };
  }
  return { type: body.type, feeCharged: decoded.feeCharged?.toString?.() ?? null, firstOp, operationResults: results.length };
}

async function horizonJson(pathname) {
  const res = await fetchRetry(`${horizonUrl}${pathname}`, {}, { timeoutMs: 20_000 });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // keep null
  }
  return { status: res.status, body };
}

async function balancesOf(addresses) {
  const unique = [...new Set(addresses)];
  const data = await api(base, 'GET', `/api/testnet/balances?addresses=${encodeURIComponent(unique.join(','))}`);
  const out = {};
  for (const addr of unique) {
    const entry = data.balances?.[addr];
    assert(entry && entry.exists && entry.balanceXlm, `missing live balance for ${addr.slice(0, 8)}…`);
    out[addr] = entry.balanceXlm;
  }
  return out;
}

function expectDelta(before, after, expectedStroops, label) {
  const delta = deltaStroops(before, after);
  assert(
    delta === expectedStroops,
    `${label}: expected delta ${expectedStroops} stroops, got ${delta} (${before} → ${after})`,
  );
  return delta.toString();
}

async function fund(address) {
  const res = await api(base, 'POST', '/api/testnet/fund', { address }, { timeoutMs: 120_000 });
  assert(res && res.address === address, `funding response mismatch for ${address.slice(0, 8)}…`);
  return res;
}

async function waitForSettled(slotId, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { slot } = await api(base, 'GET', `/api/slots/${slotId}`);
    if (slot.status === 'settled') return slot;
    await sleep(600);
  }
  throw new Error('Timed out waiting for the slot to settle');
}

try {
  log(`Last Court API end-to-end test against ${base}`);
  let health;
  try {
    health = await api(base, 'GET', '/api/health');
  } catch (err) {
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${fundingHint(base)}`);
  }
  assert(health.ok === true, 'health endpoint did not report ok');
  log(`  health ok · network ${health.network} · storage ${health.storage}`);
  evidence.checks.health = health;

  // 1. Fresh venue wallet + published slot.
  const venue = Keypair.random();
  await fund(venue.publicKey());
  const startsAt = new Date(Date.now() + 36 * 3_600_000);
  startsAt.setUTCMinutes(0, 0, 0);
  const created = await api(base, 'POST', '/api/slots', {
    venueName: 'E2E Padel Club',
    court: 'Court 3',
    startsAt: startsAt.toISOString(),
    priceXlm: PRICE_XLM,
    notes: 'Automated end-to-end test slot.',
    venue: venue.publicKey(),
  });
  let slot = created.slot;
  assert(slot && slot.id, 'slot was not returned');
  assert(slot.status === 'open', 'new slot should be open');
  assert(slot.groups.length === 2, `expected both lanes to auto-open, got ${slot.groups.length}`);
  assert(slot.groups.some((g) => g.key === 'A') && slot.groups.some((g) => g.key === 'B'), 'lanes A and B must exist');
  assert(slot.balanceId.length === 72, 'balance ID should be 72 hex characters');
  assert(/^[0-9a-f]{64}$/.test(slot.termsHash), 'terms hash should be 64 hex characters');
  assert(slot.lockLedger > 0, 'lock ledger should be set');
  log(`  published slot ${slot.id} · lock tx ${slot.lockTxHash.slice(0, 12)}… ledger ${slot.lockLedger}`);
  evidence.slot = { id: slot.id, lockTxHash: slot.lockTxHash, lockLedger: slot.lockLedger, balanceId: slot.balanceId, termsHash: slot.termsHash, claimAgent: slot.claimAgent, venue: slot.venue };

  // 2. Verify the lock on Horizon: claimable balance, claimant, memo commit, transaction list.
  const cb = await horizonJson(`/claimable_balances/${slot.balanceId}`);
  assert(cb.status === 200, `lock claimable balance not found on Horizon (status ${cb.status})`);
  assert(cb.body.asset === 'native', 'lock asset should be native');
  assert(cb.body.amount === '0.0000001', `lock amount should be 1 stroop, got ${cb.body.amount}`);
  assert(cb.body.claimants?.length === 1, 'lock should have exactly one claimant');
  assert(cb.body.claimants[0].destination === slot.claimAgent, 'lock claimant should be the claim agent');
  assert(cb.body.claimants[0].predicate?.unconditional === true, 'lock predicate should be unconditional');
  const lockTx = await horizonJson(`/transactions/${slot.lockTxHash}`);
  assert(lockTx.status === 200 && lockTx.body.successful === true, 'lock transaction should be successful on Horizon');
  assert(lockTx.body.source_account === slot.claimAgent, 'lock transaction should be sourced by the claim agent');
  assert(lockTx.body.memo_type === 'hash' && lockTx.body.memo === TERMS_MEMO(slot.termsHash), 'lock memo should be the base64 terms hash');
  assert(Number(lockTx.body.ledger) === slot.lockLedger, 'lock ledger should match Horizon');
  const cbTxs = await horizonJson(`/claimable_balances/${slot.balanceId}/transactions?order=desc&limit=10`);
  assert(cbTxs.status === 200 && (cbTxs.body._embedded?.records ?? []).some((r) => r.hash === slot.lockTxHash), 'lock tx should reference the claimable balance');
  log('  lock verified on Horizon: 1 stroop, sole claimant = claim agent, hash memo = terms hash');
  evidence.checks.lock = { balanceId: slot.balanceId, lockTxHash: slot.lockTxHash, source: lockTx.body.source_account, memo: lockTx.body.memo };

  // 3. Fund 8 seat wallets (two groups of four).
  const names = { A: ['Ada', 'Bode', 'Chidi', 'Dayo'], B: ['Efe', 'Femi', 'Gozie', 'Hauwa'] };
  const players = { A: names.A.map(() => Keypair.random()), B: names.B.map(() => Keypair.random()) };
  for (const key of ['A', 'B']) {
    for (let i = 0; i < 4; i++) {
      await fund(players[key][i].publicKey());
    }
  }
  const allAddresses = [
    venue.publicKey(),
    ...players.A.map((k) => k.publicKey()),
    ...players.B.map((k) => k.publicKey()),
  ];
  const before = await balancesOf(allAddresses);
  const claimAgentBefore = (await balancesOf([slot.claimAgent]))[slot.claimAgent];
  log('  8 seat wallets funded with free test XLM; baseline balances snapshotted');

  // 4. Fill seats. Each 4th join must build an unsigned 5-operation checkout.
  const attempts = {};
  for (const key of ['A', 'B']) {
    for (let seat = 0; seat < 4; seat++) {
      const joined = await api(base, 'POST', `/api/slots/${slot.id}/groups/${key}/join`, {
        name: names[key][seat],
        address: players[key][seat].publicKey(),
        wallet: 'burner',
      });
      slot = joined.slot;
      const group = slot.groups.find((g) => g.key === key);
      assert(group.players.length === seat + 1, `Group ${key} seat count should be ${seat + 1}`);
      assert(group.players[seat].address === players[key][seat].publicKey(), `Group ${key} seat ${seat} address mismatch`);
      if (seat === 3) {
        assert(group.attempt, `Group ${key} should have a checkout attempt after the 4th join`);
        attempts[key] = group.attempt;
      } else {
        assert(!group.attempt, `Group ${key} should not have a checkout before 4 seats are filled`);
      }
    }
  }
  assert(attempts.A.xdr && attempts.A.hash && attempts.A.index === 1, 'Group A attempt missing fields');
  assert(attempts.B.xdr && attempts.B.hash && attempts.B.index === 1, 'Group B attempt missing fields');

  // 5. Inspect both unsigned transactions from the API response alone.
  for (const key of ['A', 'B']) {
    const group = slot.groups.find((g) => g.key === key);
    const attempt = attempts[key];
    const tx = TransactionBuilder.fromXDR(attempt.xdr, Networks.TESTNET);
    assert(tx.operations.length === 5, `Group ${key} checkout should have 5 operations`);
    assert(tx.source === group.channel, `Group ${key} tx source should be its fee channel`);
    assert(group.channel !== slot.groups.find((g) => g.key === (key === 'A' ? 'B' : 'A')).channel, 'groups must use different fee channels');
    assert(tx.memo.type === 'hash', 'checkout memo should be a hash');
    assert(Buffer.from(tx.memo.value).toString('hex') === slot.termsHash, `Group ${key} memo should equal terms hash`);
    assert(tx.timeBounds?.maxTime === String(attempt.maxTime), 'timebounds maxTime should match the attempt');
    assert(Number(attempt.maxTime) > Math.floor(Date.now() / 1000), 'signing window should be in the future');
    // TransactionBuilder takes a per-operation fee; the built envelope stores fee × operation count.
    assert(tx.fee === String(Number(attempt.fee) * tx.operations.length), 'tx fee should equal per-operation fee × 5 operations');
    const claim = tx.operations[0];
    assert(claim.type === 'claimClaimableBalance', 'operation 0 should claim the slot lock');
    assert(claim.source === slot.claimAgent, 'claim op source should be the claim agent');
    assert(claim.balanceId === slot.balanceId, 'claim op should target the slot lock balance');
    for (let i = 0; i < 4; i++) {
      const pay = tx.operations[i + 1];
      assert(pay.type === 'payment', `operation ${i + 1} should be a payment`);
      assert(pay.source === players[key][i].publicKey(), `Group ${key} payment ${i + 1} source mismatch`);
      assert(pay.destination === venue.publicKey(), `Group ${key} payment ${i + 1} destination should be the venue`);
      assert(pay.amount === '12.0000000', `Group ${key} payment ${i + 1} amount should be 12 XLM`);
      assert(pay.asset.isNative(), 'payments should be native XLM');
    }
    assert(Object.keys(attempt.signatures).length === 0, 'fresh attempt should have no signatures');
  }
  log('  both lanes filled · each unsigned checkout verified: claim + 4 direct payments + terms memo + timebounds');
  evidence.checks.checkout = {
    A: { hash: attempts.A.hash, channel: slot.groups.find((g) => g.key === 'A').channel, fee: attempts.A.fee, maxTime: attempts.A.maxTime },
    B: { hash: attempts.B.hash, channel: slot.groups.find((g) => g.key === 'B').channel, fee: attempts.B.fee, maxTime: attempts.B.maxTime },
  };

  // 6. Reject forged / wrong-seat signatures without changing state.
  {
    const wrongKeySig = signXdr(attempts.A.xdr, players.B[0]);
    let rejected = false;
    try {
      await api(base, 'POST', `/api/slots/${slot.id}/groups/A/sign`, { seat: 0, signedXdr: wrongKeySig });
    } catch (err) {
      rejected = err instanceof HttpApiError && err.status === 400 && err.code === 'invalid_signature';
    }
    assert(rejected, 'signature from another seat’s wallet should be rejected with invalid_signature');
    const validSigForWrongSeat = signXdr(attempts.A.xdr, players.A[0]);
    let rejectedWrongSeat = false;
    try {
      await api(base, 'POST', `/api/slots/${slot.id}/groups/A/sign`, { seat: 1, signedXdr: validSigForWrongSeat });
    } catch (err) {
      rejectedWrongSeat = err instanceof HttpApiError && err.status === 400 && err.code === 'invalid_signature';
    }
    assert(rejectedWrongSeat, 'valid signature posted for the wrong seat should be rejected');
    const { slot: afterReject } = await api(base, 'GET', `/api/slots/${slot.id}`);
    const groupA = afterReject.groups.find((g) => g.key === 'A');
    assert(groupA.status === 'collecting' && Object.keys(groupA.attempt.signatures).length === 0, 'rejected signatures must not change group state');
    log('  forged and wrong-seat signatures rejected (400 invalid_signature); state unchanged');
    evidence.checks.signatureGuards = { wrongWallet: 'invalid_signature', wrongSeat: 'invalid_signature' };
  }

  // 7. Collect three signatures per group, then post the fourth for both groups concurrently.
  for (const key of ['A', 'B']) {
    for (let seat = 0; seat < 3; seat++) {
      const attempt = slot.groups.find((g) => g.key === key).attempt;
      const signedXdr = signXdr(attempt.xdr, players[key][seat]);
      const res = await api(base, 'POST', `/api/slots/${slot.id}/groups/${key}/sign`, { seat, signedXdr });
      slot = res.slot;
      const group = slot.groups.find((g) => g.key === key);
      assert(res.complete === false && res.submitted === false, `seat ${seat} in Group ${key} should not complete the checkout`);
      assert(Object.keys(group.attempt.signatures).length === seat + 1, `Group ${key} should have ${seat + 1} signatures`);
      assert(group.attempt.hash === attempts[key].hash, 'adding a signature must not change the checkout hash');
    }
  }
  assert(slot.status === 'open', 'slot should still be open after 3+3 signatures');
  log('  3 of 4 signatures collected in both lanes (checkout hashes unchanged)');

  const lastSigned = {
    A: signXdr(slot.groups.find((g) => g.key === 'A').attempt.xdr, players.A[3]),
    B: signXdr(slot.groups.find((g) => g.key === 'B').attempt.xdr, players.B[3]),
  };
  const raceResults = await Promise.allSettled([
    api(base, 'POST', `/api/slots/${slot.id}/groups/A/sign`, { seat: 3, signedXdr: lastSigned.A }, { timeoutMs: 90_000 }),
    api(base, 'POST', `/api/slots/${slot.id}/groups/B/sign`, { seat: 3, signedXdr: lastSigned.B }, { timeoutMs: 90_000 }),
  ]);
  const raceResponses = raceResults.map((r) => (r.status === 'fulfilled' ? { ok: true, status: r.value.slot.status, submitted: r.value.submitted } : { ok: false, code: r.reason?.code, status: r.reason?.status, message: r.reason?.message }));
  log(`  fourth signatures posted concurrently: ${raceResponses.map((r) => (r.ok ? `ok(${r.submitted ? 'submitted' : 'recorded'})` : `${r.status} ${r.code}`)).join(' · ')}`);

  slot = await waitForSettled(slot.id);
  const winnerKey = slot.winnerGroupKey;
  const loserKey = winnerKey === 'A' ? 'B' : 'A';
  assert(winnerKey === 'A' || winnerKey === 'B', 'settled slot must name a winning group');
  const winner = slot.groups.find((g) => g.key === winnerKey);
  const loser = slot.groups.find((g) => g.key === loserKey);
  assert(winner.status === 'won', 'winning group should be marked won');
  assert(winner.result?.outcome === 'won' && winner.result.txHash === slot.winningTxHash, 'winning group should carry the winning tx hash');
  assert(winner.result.ledger === slot.winningLedger && slot.winningLedger > slot.lockLedger, 'winning ledger should be newer than the lock ledger');
  assert(loser.status === 'lost', 'losing group should be marked lost');
  assert(loser.result?.outcome === 'lost', 'losing group should carry a loss result');
  assert(loser.result.reason === 'slot_taken' || loser.result.reason === 'not_submitted', 'losing reason should be slot_taken or not_submitted');
  if (loser.result.reason === 'slot_taken') {
    assert(loser.result.errorCode === 'op_does_not_exist', 'slot_taken loss should record op_does_not_exist');
    assert(/^[0-9a-f]{64}$/.test(loser.result.txHash ?? ''), 'slot_taken loss should carry the rejected tx hash');
  }
  log(`  settled: Group ${winnerKey} won in ledger ${slot.winningLedger} · Group ${loserKey} ${loser.result.reason}${loser.result.errorCode ? ` (${loser.result.errorCode})` : ''}`);
  evidence.settlement = {
    slotId: slot.id,
    winnerGroupKey: winnerKey,
    winningTxHash: slot.winningTxHash,
    winningLedger: slot.winningLedger,
    loserGroupKey: loserKey,
    loserReason: loser.result.reason,
    loserErrorCode: loser.result.errorCode ?? null,
    losingTxHash: loser.result.txHash ?? null,
    raceResponses,
  };

  // 8. Verify the winning and losing transactions on Horizon.
  const winTx = await horizonJson(`/transactions/${slot.winningTxHash}`);
  assert(winTx.status === 200 && winTx.body.successful === true, 'winning tx should be successful on Horizon');
  assert(Number(winTx.body.ledger) === slot.winningLedger, 'winning ledger should match Horizon');
  assert(winTx.body.operation_count === 5, 'winning tx should contain 5 operations');
  assert(winTx.body.memo_type === 'hash' && winTx.body.memo === TERMS_MEMO(slot.termsHash), 'winning memo should commit to the terms hash');
  assert(winTx.body.source_account === winner.channel, 'winning tx should be sourced by the winning group fee channel');

  const cbAfter = await horizonJson(`/claimable_balances/${slot.balanceId}`);
  assert(cbAfter.status === 404, `lock balance should be consumed (404), got ${cbAfter.status}`);
  const cbTxsAfter = await horizonJson(`/claimable_balances/${slot.balanceId}/transactions?order=desc&limit=10`);
  assert(cbTxsAfter.status === 200, 'should list transactions for the consumed balance');
  const claimingRecord = (cbTxsAfter.body._embedded?.records ?? []).find((r) => r.hash === slot.winningTxHash);
  assert(claimingRecord, 'winning transaction should appear in the lock balance transaction list');
  assert(claimingRecord.source_account === winner.channel && claimingRecord.source_account !== slot.claimAgent, 'claim tx source should be the group fee channel, not the claim agent');

  let loseTxRecord = null;
  if (loser.result.reason === 'slot_taken' && loser.result.txHash) {
    const loseTx = await horizonJson(`/transactions/${loser.result.txHash}`);
    assert(loseTx.status === 200, 'rejected losing tx should be found on Horizon');
    assert(loseTx.body.successful === false, 'losing tx must be unsuccessful on Horizon');
    assert(loseTx.body.source_account === loser.channel, 'losing tx should be sourced by the losing group fee channel');
    // Horizon's transaction record has no result_codes field; decode result_xdr instead.
    // On a failed atomic transaction, Stellar reports op results as if applied, then rolls them back.
    const decoded = decodeTransactionResult(loseTx.body.result_xdr);
    assert(decoded.type === 'txFailed', `losing tx should be txFailed (got ${decoded.type})`);
    assert(
      decoded.firstOp?.kind === 'claimClaimableBalance' && decoded.firstOp?.result === 'claimClaimableBalanceDoesNotExist',
      `losing tx first op should fail with claimable balance does not exist (got ${JSON.stringify(decoded.firstOp)})`,
    );
    loseTxRecord = {
      hash: loseTx.body.hash,
      successful: loseTx.body.successful,
      ledger: Number(loseTx.body.ledger),
      fee_charged: loseTx.body.fee_charged,
      source_account: loseTx.body.source_account,
      decodedResult: decoded,
    };
    log(`  Horizon: winning tx successful (5 ops, ledger ${slot.winningLedger}); losing tx ${loser.result.txHash.slice(0, 12)}… failed (claimable balance does not exist, result_xdr decoded); lock balance is 404`);
  } else {
    log(`  Horizon: winning tx successful (5 ops, ledger ${slot.winningLedger}); lock balance is 404; losing lane never submitted a transaction`);
  }
  evidence.checks.horizon = {
    winning: { hash: winTx.body.hash, ledger: Number(winTx.body.ledger), source_account: winTx.body.source_account, memo: winTx.body.memo, operation_count: winTx.body.operation_count, fee_charged: winTx.body.fee_charged },
    losing: loseTxRecord,
    lockBalanceStatusAfter: cbAfter.status,
    claimingRecordFound: true,
  };

  // 9. Verify exact balance movements: winners -price, losers 0, venue +4*price, claim agent +1 stroop.
  const after = await balancesOf(allAddresses);
  const claimAgentAfter = (await balancesOf([slot.claimAgent]))[slot.claimAgent];
  const deltas = {};
  for (let i = 0; i < 4; i++) {
    const addr = players[winnerKey][i].publicKey();
    deltas[`winner_${winnerKey}${i + 1}`] = expectDelta(before[addr], after[addr], -PRICE_STROOPS, `winning player ${names[winnerKey][i]}`);
  }
  for (let i = 0; i < 4; i++) {
    const addr = players[loserKey][i].publicKey();
    deltas[`loser_${loserKey}${i + 1}`] = expectDelta(before[addr], after[addr], 0n, `losing player ${names[loserKey][i]}`);
  }
  deltas.venue = expectDelta(before[venue.publicKey()], after[venue.publicKey()], PRICE_STROOPS * 4n, 'venue payout');
  deltas.claimAgent = expectDelta(claimAgentBefore, claimAgentAfter, 1n, 'claim agent lock return');
  log('  balances verified: 4 winners −12 XLM each · 4 losers 0 · venue +48 XLM · claim agent +1 stroop lock');
  evidence.checks.balances = {
    priceStroops: PRICE_STROOPS.toString(),
    deltasStroops: deltas,
    venueBefore: before[venue.publicKey()],
    venueAfter: after[venue.publicKey()],
    claimAgentBefore,
    claimAgentAfter,
    winnerPlayers: names[winnerKey].map((name, i) => ({ name, before: before[players[winnerKey][i].publicKey()], after: after[players[winnerKey][i].publicKey()] })),
    loserPlayers: names[loserKey].map((name, i) => ({ name, before: before[players[loserKey][i].publicKey()], after: after[players[loserKey][i].publicKey()] })),
  };

  // 10. Public API returns the same settled state (idempotent read + self-heal).
  const { slot: finalSlot } = await api(base, 'GET', `/api/slots/${slot.id}`);
  assert(finalSlot.status === 'settled' && finalSlot.winnerGroupKey === winnerKey && finalSlot.winningTxHash === slot.winningTxHash, 'GET slot should stay settled with the same winner');
  const listed = await api(base, 'GET', '/api/slots');
  assert((listed.slots ?? []).some((s) => s.id === slot.id && s.status === 'settled'), 'settled slot should appear on the board listing');

  evidence.completedAt = new Date().toISOString();
  evidence.ok = true;
  log('\nPASS — Last Court API end-to-end flow verified on Stellar testnet.');
  log(`  slot:        ${base}/slots/${slot.id}`);
  log(`  winning tx:  ${slot.winningTxHash}`);
  if (loser.result.txHash) log(`  rejected tx: ${loser.result.txHash}`);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`);
    log(`  evidence:    ${outPath}`);
  }
  log('  All amounts are free test XLM on Stellar testnet — worth nothing.');
} catch (err) {
  console.error(`\nFAIL — ${err instanceof Error ? err.message : String(err)}`);
  if (err instanceof HttpApiError) {
    console.error(`  code: ${err.code} · status: ${err.status}${err.details?.opCodes ? ` · ops: ${err.details.opCodes.join(',')}` : ''}`);
  }
  if (err instanceof Error && err.stack && !(err instanceof HttpApiError)) console.error(err.stack.split('\n').slice(1, 4).join('\n'));
  process.exitCode = 1;
}
