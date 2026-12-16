import crypto from 'node:crypto';
import { Asset, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { FAILURE_FEE_RESERVE_XLM, friendbotUrl, NETWORK_PASSPHRASE } from './config';
import { fetchAccountRecord, fetchBaseFee, loadAccount, submitTx } from './network';

function requiredSecret(name: string): Keypair {
  const secret = process.env[name];
  if (!secret) {
    throw new Error(`${name} is not configured. Run "node scripts/bootstrap-env.mjs" or set it in the environment.`);
  }
  return Keypair.fromSecret(secret.trim());
}

/** Claims the 1-stroop slot locks. It never receives player payments. */
export function claimAgentKeypair(): Keypair {
  return requiredSecret('CLAIM_AGENT_SECRET');
}

/** Derives one deterministic fee channel per group from a master key. */
export function channelKeypair(index: number): Keypair {
  const master = requiredSecret('CHANNEL_MASTER_SECRET');
  const seed = deriveSeed(master, `lastcourt-channel-v1:${index}`);
  return Keypair.fromRawEd25519Seed(seed);
}

/** Testnet-only demo actors derived from DEMO_MASTER_SECRET. */
export function demoActorKeypair(label: string): Keypair {
  const master = requiredSecret('DEMO_MASTER_SECRET');
  return Keypair.fromRawEd25519Seed(deriveSeed(master, `lastcourt-demo-v1:${label}`));
}

export function demoActorsEnabled(): boolean {
  return Boolean(process.env.DEMO_MASTER_SECRET);
}

function deriveSeed(master: Keypair, label: string): Uint8Array {
  return crypto.createHmac('sha256', Buffer.from(master.rawSecretKey())).update(label).digest();
}

export function randomChannelIndex(): number {
  return crypto.randomInt(1, 2_147_483_647);
}

export function isValidPublicKey(address: string): boolean {
  try {
    Keypair.fromPublicKey(address);
    return true;
  } catch {
    return false;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface EnsureAccountResult {
  address: string;
  existed: boolean;
  fundedBy?: 'friendbot' | 'funder';
  balanceXlm?: string;
}

export const TOP_UP_AMOUNT_XLM = '200';

const topUpTracker = globalThis as typeof globalThis & { __lastcourtTopUps?: Map<string, number> };
if (!topUpTracker.__lastcourtTopUps) topUpTracker.__lastcourtTopUps = new Map();

/**
 * Make sure a testnet account exists. Friendbot is tried first; if it fails or is rate-limited,
 * a small amount is sent from the optional server funder account. With `topUp`, an existing
 * account also receives free test XLM from the funder (rate limited per address).
 * Test XLM only — worth nothing.
 */
export async function ensureTestnetAccount(
  address: string,
  options: { topUp?: boolean } = {},
): Promise<EnsureAccountResult> {
  const existing = await fetchAccountRecord(address);
  if (existing && !options.topUp) return { address, existed: true, balanceXlm: nativeBalanceOf(existing) };

  if (existing && options.topUp) {
    const last = topUpTracker.__lastcourtTopUps!.get(address) ?? 0;
    if (Date.now() - last < 30_000) {
      throw new Error('That test wallet was topped up less than 30 seconds ago. Try again shortly.');
    }
    const sent = await sendFromFunder(address, TOP_UP_AMOUNT_XLM, 'payment');
    if (!sent) throw new Error('The test XLM top-up could not be sent. Try again in a moment.');
    topUpTracker.__lastcourtTopUps!.set(address, Date.now());
    const after = await fetchAccountRecord(address);
    return { address, existed: true, fundedBy: 'funder', balanceXlm: after ? nativeBalanceOf(after) : undefined };
  }

  // 1. Friendbot
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch(`${friendbotUrl()}/?addr=${encodeURIComponent(address)}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      await res.text().catch(() => undefined);
    } finally {
      clearTimeout(timer);
    }
    const after = await waitForAccount(address, 12, 400);
    if (after) return { address, existed: false, fundedBy: 'friendbot', balanceXlm: nativeBalanceOf(after) };
  } catch {
    // fall through to the funder
  }

  // 2. Fallback funder
  if (process.env.FUNDER_SECRET) {
    const funded = await fundFromFunder(address);
    if (funded) {
      const after = await fetchAccountRecord(address);
      return { address, existed: false, fundedBy: 'funder', balanceXlm: after ? nativeBalanceOf(after) : undefined };
    }
  }

  const again = await fetchAccountRecord(address);
  if (again) return { address, existed: false, balanceXlm: nativeBalanceOf(again) };
  throw new Error('Could not create the testnet account. Friendbot may be busy; try again in a moment.');
}

async function waitForAccount(address: string, tries: number, delayMs: number) {
  for (let i = 0; i < tries; i++) {
    const rec = await fetchAccountRecord(address);
    if (rec) return rec;
    await sleep(delayMs);
  }
  return null;
}

async function fundFromFunder(destination: string): Promise<boolean> {
  return sendFromFunder(destination, FAILURE_FEE_RESERVE_XLM, 'createAccount');
}

async function sendFromFunder(destination: string, amountXlm: string, kind: 'createAccount' | 'payment'): Promise<boolean> {
  if (!process.env.FUNDER_SECRET) return false;
  const funder = Keypair.fromSecret(process.env.FUNDER_SECRET.trim());
  // If the funder itself is missing, bootstrap it from Friendbot once.
  if (!(await fetchAccountRecord(funder.publicKey()))) {
    try {
      await fetch(`${friendbotUrl()}/?addr=${encodeURIComponent(funder.publicKey())}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000),
      });
      if (!(await waitForAccount(funder.publicKey(), 12, 400))) return false;
    } catch {
      return false;
    }
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const acct = await loadAccount(funder.publicKey());
      const baseFee = await fetchBaseFee();
      const operation =
        kind === 'createAccount'
          ? Operation.createAccount({ destination, startingBalance: amountXlm })
          : Operation.payment({ destination, asset: Asset.native(), amount: amountXlm });
      const tx = new TransactionBuilder(acct, {
        fee: String(baseFee),
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(operation)
        .setTimeout(60)
        .build();
      tx.sign(funder);
      const res = await submitTx(tx);
      if (res.ok) return true;
      const ops = res.error.codes?.operations ?? [];
      if (ops.includes('op_already_exists')) return kind === 'createAccount' ? true : false;
      if (res.error.codes?.transaction === 'tx_bad_seq') {
        await sleep(80 + attempt * 80);
        continue;
      }
      return false;
    } catch {
      await sleep(120 + attempt * 120);
    }
  }
  return false;
}

export function nativeBalanceOf(record: { balances: Array<{ asset_type: string; balance: string }> }): string | undefined {
  return record.balances.find((b) => b.asset_type === 'native')?.balance;
}
