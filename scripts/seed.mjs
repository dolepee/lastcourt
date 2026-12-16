#!/usr/bin/env node
// Seed a deployment with live testnet proof: one scripted race plus an open slot with two seats taken.
// Usage: npm run seed [-- --base=https://your-app.vercel.app] [--skip-race] [--out=.data/seed-summary.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { api, argValue, assert, fundingHint, hasFlag, HttpApiError, loadEnvLocal, sleep } from './lib/api.mjs';

loadEnvLocal();

const base = (argValue('base', process.env.BASE_URL || 'http://127.0.0.1:3000')).replace(/\/+$/, '');
const skipRace = hasFlag('skip-race');
const outPath = argValue('out', '');
const log = (...args) => console.log(...args);
const summary = { base, generatedAt: new Date().toISOString(), race: null, openSlot: null, errors: [] };

function demoActor(masterSecret, label) {
  const master = Keypair.fromSecret(masterSecret.trim());
  const seed = crypto.createHmac('sha256', Buffer.from(master.rawSecretKey())).update(`lastcourt-demo-v1:${label}`).digest();
  return Keypair.fromRawEd25519Seed(seed);
}

async function ensureLane(slot, key) {
  if (slot.groups.some((g) => g.key === key)) return slot;
  const data = await api(base, 'POST', `/api/slots/${slot.id}/groups`, { key });
  return data.slot;
}

async function joinSeat(slotId, key, name, keypair) {
  await api(base, 'POST', '/api/testnet/fund', { address: keypair.publicKey() });
  const data = await api(base, 'POST', `/api/slots/${slotId}/groups/${key}/join`, {
    name,
    address: keypair.publicKey(),
    wallet: 'burner',
  });
  return data.slot;
}

try {
  let health;
  try {
    health = await api(base, 'GET', '/api/health');
  } catch (err) {
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${fundingHint(base)}`);
  }
  log(`Healthy: ${base} · network ${health.network} · storage ${health.storage} · demo race ${health.demoEnabled ? 'enabled' : 'disabled'}`);

  // 1. Live race (also warms and funds the reusable demo actors).
  if (!skipRace) {
    if (!health.demoEnabled) {
      summary.errors.push('Live race demo is disabled on this deployment (DEMO_MASTER_SECRET is missing).');
      log('Skipping race: demo is disabled on this deployment.');
    } else {
      log('\nRunning a live race on Stellar testnet (this can take 10–30 seconds)…');
      let race = null;
      for (let attempt = 1; attempt <= 2 && !race; attempt++) {
        try {
          const data = await api(base, 'POST', '/api/demo/race', undefined, { timeoutMs: 150_000 });
          race = data.slot;
        } catch (err) {
          if (err instanceof HttpApiError && err.status === 429 && attempt === 1) {
            log('A race just ran; waiting a few seconds for the cooldown…');
            await sleep(8000);
            continue;
          }
          throw err;
        }
      }
      assert(race && race.status === 'settled' && race.winnerGroupKey, 'race did not settle');
      const winner = race.groups.find((g) => g.key === race.winnerGroupKey);
      const loserKey = race.winnerGroupKey === 'A' ? 'B' : 'A';
      const loser = race.groups.find((g) => g.key === loserKey);
      summary.race = {
        slotId: race.id,
        url: `${base}/slots/${race.id}`,
        winnerGroupKey: race.winnerGroupKey,
        winningTxHash: winner?.result?.txHash ?? race.winningTxHash,
        winningLedger: winner?.result?.ledger ?? race.winningLedger,
        loserGroupKey: loserKey,
        loserReason: loser?.result?.reason ?? null,
        loserErrorCode: loser?.result?.errorCode ?? null,
        losingTxHash: loser?.result?.txHash ?? null,
        settledAt: race.settledAt,
      };
      log(`Race settled: Group ${race.winnerGroupKey} won in ledger ${summary.race.winningLedger}`);
      log(`  winning tx: ${summary.race.winningTxHash}`);
      log(`  Group ${loserKey}: ${loser?.status} (${loser?.result?.reason ?? 'unknown'}${loser?.result?.errorCode ? `, ${loser.result.errorCode}` : ''})${summary.race.losingTxHash ? ` tx ${summary.race.losingTxHash}` : ''}`);
      log(`  receipt:    ${summary.race.url}`);
    }
  }

  // 2. Open slot for visitors to try the player flow with fresh burner wallets.
  const venueKp = process.env.DEMO_MASTER_SECRET ? demoActor(process.env.DEMO_MASTER_SECRET, 'venue') : Keypair.random();
  const venueAddress = venueKp.publicKey();
  await api(base, 'POST', '/api/testnet/fund', { address: venueAddress });

  const all = (await api(base, 'GET', '/api/slots')).slots ?? [];
  let slot =
    all.find(
      (s) =>
        s.status === 'open' &&
        s.demo !== true &&
        s.venueName === 'Harbour Padel Club' &&
        s.court === 'Court 1' &&
        s.venue === venueAddress &&
        Date.parse(s.startsAt) > Date.now() + 3_600_000,
    ) ?? null;

  if (!slot) {
    const startsAt = new Date(Date.now() + 26 * 3_600_000);
    startsAt.setUTCMinutes(30, 0, 0);
    const created = await api(base, 'POST', '/api/slots', {
      venueName: 'Harbour Padel Club',
      court: 'Court 1',
      startsAt: startsAt.toISOString(),
      priceXlm: '12',
      notes: 'Released for tomorrow evening — floodlights included. Two groups of four can race for it.',
      venue: venueAddress,
    });
    slot = created.slot;
    log(`\nCreated an open slot: ${slot.id} (${slot.court} at ${slot.venueName})`);
  } else {
    log(`\nReusing open slot: ${slot.id}`);
  }

  slot = await ensureLane(slot, 'A');
  slot = await ensureLane(slot, 'B');

  const seatPlan = [
    { key: 'A', name: 'Tobi' },
    { key: 'B', name: 'Zainab' },
  ];
  for (const plan of seatPlan) {
    const group = slot.groups.find((g) => g.key === plan.key);
    if (group && group.players.length === 0) {
      const burner = Keypair.random();
      slot = await joinSeat(slot.id, plan.key, plan.name, burner);
      log(`  Joined ${plan.name} to Group ${plan.key} with a fresh testnet wallet.`);
    }
  }

  const groupA = slot.groups.find((g) => g.key === 'A');
  const groupB = slot.groups.find((g) => g.key === 'B');
  summary.openSlot = {
    slotId: slot.id,
    url: `${base}/slots/${slot.id}`,
    court: slot.court,
    venueName: slot.venueName,
    startsAt: slot.startsAt,
    priceXlm: slot.priceXlm,
    venue: slot.venue,
    lockTxHash: slot.lockTxHash,
    balanceId: slot.balanceId,
    termsHash: slot.termsHash,
    groupA: { url: `${base}/slots/${slot.id}/g/A`, joined: groupA?.players.length ?? 0, players: groupA?.players.map((p) => p.name) ?? [] },
    groupB: { url: `${base}/slots/${slot.id}/g/B`, joined: groupB?.players.length ?? 0, players: groupB?.players.map((p) => p.name) ?? [] },
  };

  log('\nOpen slot for visitors:');
  log(`  court page: ${summary.openSlot.url}`);
  log(`  Group A:    ${summary.openSlot.groupA.joined}/4 joined (${summary.openSlot.groupA.players.join(', ') || 'empty'}) — ${summary.openSlot.groupA.url}`);
  log(`  Group B:    ${summary.openSlot.groupB.joined}/4 joined (${summary.openSlot.groupB.players.join(', ') || 'empty'}) — ${summary.openSlot.groupB.url}`);
  log(`  lock tx:    ${slot.lockTxHash} (ledger ${slot.lockLedger})`);

  log('\nAll amounts are free test XLM on Stellar testnet — worth nothing.');
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
    log(`Summary written to ${outPath}`);
  }
  if (summary.errors.length > 0) {
    console.error('\nCompleted with warnings:');
    for (const e of summary.errors) console.error(`  - ${e}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`\nseed failed: ${err instanceof Error ? err.message : String(err)}`);
  if (err instanceof HttpApiError) console.error(`  code: ${err.code} status: ${err.status}${err.details?.opCodes ? ` ops: ${err.details.opCodes.join(',')}` : ''}`);
  process.exitCode = 1;
}
