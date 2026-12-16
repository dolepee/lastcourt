import { Horizon, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { horizonUrl, NETWORK_PASSPHRASE } from './config';
import { termsMemoBase64 } from './terms';
import type { SlotRecord } from '@/lib/shared/types';

export interface TxErrorInfo {
  message: string;
  status?: number;
  title?: string;
  detail?: string;
  codes?: {
    transaction?: string;
    operations?: string[];
  };
}

export type SubmitResult =
  | { ok: true; hash: string; ledger: number; reconciled?: boolean }
  | { ok: false; hash: string; error: TxErrorInfo; uncertain?: boolean };

export interface HorizonAccountRecord {
  id: string;
  sequence: string;
  balances: Array<{ asset_type: string; balance: string }>;
}

let cachedServer: Horizon.Server | null = null;
let cachedServerUrl = '';

export function horizon(): Horizon.Server {
  const url = horizonUrl();
  if (!cachedServer || cachedServerUrl !== url) {
    cachedServer = new Horizon.Server(url, { allowHttp: url.startsWith('http://') });
    cachedServerUrl = url;
  }
  return cachedServer;
}

export function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * GET a Horizon URL with a short retry loop. Horizon gateways occasionally answer
 * 502/503/504 or time out; safe reads should not fail the user's request on one blip.
 */
async function horizonFetch(pathname: string, attempts = 4, timeoutMs = 12_000): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(`${horizonUrl()}${pathname}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ([502, 503, 504].includes(res.status) && attempt < attempts) {
        await sleep(250 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < attempts) {
        await sleep(250 * attempt);
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Retry any read-only Horizon SDK call a few times on network errors. */
async function retryRead<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404 || attempt >= attempts) throw err;
      await sleep(250 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchAccountRecord(address: string): Promise<HorizonAccountRecord | null> {
  let res: Response;
  try {
    res = await horizonFetch(`/accounts/${encodeURIComponent(address)}`);
  } catch (err) {
    throw new Error(`Could not reach Stellar testnet Horizon: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon account lookup returned ${res.status}`);
  return (await res.json()) as HorizonAccountRecord;
}

export async function loadAccount(address: string) {
  return retryRead(() => horizon().loadAccount(address));
}

export async function fetchBaseFee(): Promise<number> {
  const fee = await retryRead(() => horizon().fetchBaseFee());
  return Math.max(100, Number(fee) || 100);
}

export function codesOf(err: unknown): TxErrorInfo {
  const e = err as {
    message?: string;
    response?: { status?: number; data?: { title?: string; detail?: string; extras?: { result_codes?: { transaction?: string; operations?: string[] } } } };
    getResultCodes?: () => { transaction?: string; operations?: string[] };
  };
  let codes = e?.response?.data?.extras?.result_codes;
  if (!codes && typeof e?.getResultCodes === 'function') {
    try {
      codes = e.getResultCodes();
    } catch {
      // ignore
    }
  }
  return {
    message: String(e?.message || err).slice(0, 300),
    status: e?.response?.status,
    title: e?.response?.data?.title,
    detail: e?.response?.data?.detail,
    ...(codes
      ? {
          codes: {
            transaction: codes.transaction,
            operations: Array.isArray(codes.operations) ? codes.operations : undefined,
          },
        }
      : {}),
  };
}

export async function fetchTransaction(hash: string): Promise<{ hash: string; ledger: number } | null> {
  try {
    const res = await horizonFetch(`/transactions/${encodeURIComponent(hash)}`, 3);
    if (res.status !== 200) return null;
    const tx = (await res.json()) as { hash: string; ledger: number | string; successful?: boolean };
    if (tx.successful === false) return null;
    return { hash: tx.hash, ledger: Number(tx.ledger) };
  } catch {
    return null;
  }
}

/**
 * Submit a signed transaction. If the response is lost or the node errors,
 * reconcile against Horizon by hash before deciding the transaction did not land.
 */
export async function submitTx(tx: Transaction): Promise<SubmitResult> {
  const hash = hexOf(tx.hash());
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await horizon().submitTransaction(tx);
      const submittedHash = res.hash || hash;
      let ledger = Number((res as { ledger_attr?: number }).ledger_attr ?? 0);
      if (!ledger) {
        // Horizon's submit response does not always carry the ledger sequence; read it back.
        const record = await fetchTransaction(submittedHash);
        if (record) ledger = record.ledger;
      }
      return { ok: true, hash: submittedHash, ledger };
    } catch (err) {
      const info = codesOf(err);
      // The same signed transaction has the same hash, so checking before a retry is safe.
      const reconciled = await fetchTransaction(hash);
      if (reconciled) {
        return { ok: true, hash: reconciled.hash || hash, ledger: reconciled.ledger, reconciled: true };
      }
      const uncertain =
        info.status === undefined ||
        info.status >= 500 ||
        info.status === 429 ||
        info.codes?.transaction === 'tx_bad_seq';
      if (uncertain && attempt < 2) {
        await sleep(700);
        continue;
      }
      return { ok: false, hash, error: info, ...(uncertain ? { uncertain: true } : {}) };
    }
  }
  return { ok: false, hash, error: { message: 'Submission failed after retry.' }, uncertain: true };
}

/** Rebuild an unsigned transaction from XDR (testnet). */
export function transactionFromXdr(xdr: string): Transaction {
  const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
  if (!(tx instanceof Transaction)) throw new Error('Expected a classic transaction, not a fee-bump transaction');
  return tx;
}

export async function claimableBalanceStatus(balanceId: string): Promise<{ status: number; body: unknown }> {
  try {
    const res = await horizonFetch(`/claimable_balances/${encodeURIComponent(balanceId)}`, 3);
    if (res.status !== 200) return { status: res.status, body: null };
    return { status: 200, body: await res.json() };
  } catch {
    return { status: 0, body: null };
  }
}

export interface ClaimingTx {
  hash: string;
  ledger: number;
}

/**
 * Every transaction that touched a claimable balance, including the one that consumed it.
 * The lock transaction is sourced by the claim agent; the winning group transaction is sourced by a fee channel.
 */
export async function findClaimingTransaction(slot: Pick<SlotRecord, 'balanceId' | 'claimAgent' | 'termsHash'>): Promise<ClaimingTx | null> {
  const expectedMemo = termsMemoBase64(slot.termsHash);
  try {
    const res = await horizonFetch(
      `/claimable_balances/${encodeURIComponent(slot.balanceId)}/transactions?order=desc&limit=20`,
      3,
    );
    if (res.status !== 200) return null;
    const data = (await res.json()) as {
      _embedded?: {
        records?: Array<{
          hash: string;
          ledger: number | string;
          source_account?: string;
          memo_type?: string;
          memo?: string;
          successful?: boolean;
          operation_count?: number;
        }>;
      };
    };
    const records = data._embedded?.records ?? [];
    for (const record of records) {
      if (record.successful === false) continue;
      if (record.source_account === slot.claimAgent) continue;
      if (record.memo_type !== 'hash' || record.memo !== expectedMemo) continue;
      return { hash: record.hash, ledger: Number(record.ledger) };
    }
    return null;
  } catch {
    return null;
  }
}
