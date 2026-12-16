#!/usr/bin/env node
// Check testnet connectivity and fund the server-side testnet accounts.
// Usage: npm run setup:testnet   (uses .env.local or the process environment)
import crypto from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { assert, fetchRetry, loadEnvLocal } from './lib/api.mjs';

loadEnvLocal();

const horizon = (process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org').replace(/\/+$/, '');
const friend = (process.env.FRIEND_URL || 'https://friendbot.stellar.org').replace(/\/+$/, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function requireSecret(name) {
  const value = process.env[name];
  assert(value && value.trim().length > 0, `${name} is missing. Run "node scripts/bootstrap-env.mjs" or set it in the environment.`);
  const kp = Keypair.fromSecret(value.trim());
  return kp;
}

function demoActor(master, label) {
  const seed = crypto.createHmac('sha256', Buffer.from(master.rawSecretKey())).update(`lastcourt-demo-v1:${label}`).digest();
  return Keypair.fromRawEd25519Seed(seed);
}

async function checkHorizon() {
  let res;
  try {
    res = await fetchRetry(`${horizon}/`, {}, { timeoutMs: 20_000 });
  } catch (err) {
    throw new Error(
      `Could not reach Horizon at ${horizon}: ${err instanceof Error ? err.message : String(err)}. If this machine needs the local gateway, set HORIZON_URL and FRIEND_URL in .env.local.`,
    );
  }
  assert(res.ok, `Horizon at ${horizon} returned HTTP ${res.status}`);
  const info = await res.json();
  console.log(`Horizon reachable: ${horizon} (protocol ${info.current_protocol_version ?? 'unknown'}, network ${info.network_passphrase ?? 'unknown'})`);
}

async function accountBalance(pub) {
  const res = await fetchRetry(`${horizon}/accounts/${encodeURIComponent(pub)}`, {}, { timeoutMs: 20_000 });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon account lookup for ${pub} returned HTTP ${res.status}`);
  const record = await res.json();
  return record.balances?.find((b) => b.asset_type === 'native')?.balance ?? null;
}

async function ensureFunded(label, pub, { required = true } = {}) {
  const existing = await accountBalance(pub);
  if (existing !== null) {
    console.log(`  ${label.padEnd(20)} ${pub}  ${Number(existing).toLocaleString('en-US')} test XLM (exists)`);
    return existing;
  }
  let friendError = '';
  try {
    const res = await fetchRetry(`${friend}/?addr=${encodeURIComponent(pub)}`, {}, { timeoutMs: 30_000 });
    const text = await res.text().catch(() => '');
    if (!res.ok) friendError = `HTTP ${res.status} ${text.slice(0, 120)}`;
  } catch (err) {
    friendError = err instanceof Error ? err.message : String(err);
  }
  for (let i = 0; i < 20; i++) {
    const balance = await accountBalance(pub);
    if (balance !== null) {
      console.log(`  ${label.padEnd(20)} ${pub}  ${Number(balance).toLocaleString('en-US')} test XLM (funded by Friendbot)`);
      return balance;
    }
    await sleep(500);
  }
  const message = `Could not fund ${label} (${pub}) from Friendbot ${friend}${friendError ? `: ${friendError}` : ''}. The app will also try its funder fallback at runtime.`;
  if (required) throw new Error(message);
  console.log(`  ${label.padEnd(20)} ${pub}  not funded yet — ${message}`);
  return null;
}

try {
  const claimAgent = requireSecret('CLAIM_AGENT_SECRET');
  requireSecret('CHANNEL_MASTER_SECRET');
  const funder = requireSecret('FUNDER_SECRET');
  const demoMaster = process.env.DEMO_MASTER_SECRET ? requireSecret('DEMO_MASTER_SECRET') : null;

  await checkHorizon();

  console.log('\nServer-side testnet accounts:');
  await ensureFunded('claim agent', claimAgent.publicKey());
  await ensureFunded('funder', funder.publicKey());
  if (demoMaster) {
    await ensureFunded('demo venue', demoActor(demoMaster, 'venue').publicKey(), { required: false });
    await ensureFunded('demo seat a1', demoActor(demoMaster, 'a1').publicKey(), { required: false });
    await ensureFunded('demo seat b1', demoActor(demoMaster, 'b1').publicKey(), { required: false });
  } else {
    console.log('  DEMO_MASTER_SECRET is not set — the scripted live race demo is disabled.');
  }

  console.log('\nEnvironment:');
  console.log(`  storage mode:        ${process.env.STORAGE === 'file' ? 'local JSON files (.data/)' : process.env.BLOB_READ_WRITE_TOKEN ? 'Vercel Blob (private store)' : 'local JSON files (.data/) — BLOB_READ_WRITE_TOKEN is not set'}`);
  console.log(`  demo race enabled:   ${demoMaster ? 'yes' : 'no'}`);
  console.log('\nAll amounts are free test XLM on Stellar testnet — worth nothing.');
  console.log('Next: start the app with "npm run dev", then run "npm run e2e" and "npm run seed".');
} catch (err) {
  console.error(`\nsetup:testnet failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
