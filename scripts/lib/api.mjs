// Small shared helpers for Last Court local scripts (no secrets printed, test XLM only).
import path from 'node:path';
import dotenv from 'dotenv';

export function loadEnvLocal() {
  try {
    dotenv.config({ path: path.join(process.cwd(), '.env.local'), quiet: true });
  } catch {
    // .env.local is optional for scripts that only talk to HTTP.
  }
}

export function argValue(name, fallback = undefined) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  return fallback;
}

export function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

export class HttpApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'HttpApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api(baseUrl, method, pathname, body, options = {}) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}${pathname}`;
  const timeoutMs = options.timeoutMs ?? 120_000;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`Could not reach ${method} ${url}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // leave json null for non-JSON responses
  }
  if (!res.ok) {
    const e = json?.error ?? {};
    throw new HttpApiError(
      res.status,
      e.code ?? 'http_error',
      e.message ?? `HTTP ${res.status} for ${method} ${pathname}`,
      { opCodes: e.opCodes, fields: e.fields, raw: json ?? text.slice(0, 300) },
    );
  }
  return json;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Fetch with a few retries for flaky gateways (502/503/504/network errors). Never retries POST/PUT. */
export async function fetchRetry(url, init = {}, { attempts = 4, timeoutMs = 20_000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        if (attempt < attempts) {
          await sleep(500 * attempt);
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt >= attempts) throw err;
      await sleep(500 * attempt);
    }
  }
  throw lastError ?? new Error(`Request failed: ${url}`);
}

export function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

/** Convert a decimal XLM string to stroops as BigInt without floating point. */
export function xlmToStroops(value) {
  const raw = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(raw);
  if (!match) throw new Error(`Invalid XLM amount string: ${value}`);
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? '').padEnd(7, '0') || '0');
  return whole * 10_000_000n + frac;
}

export function stroopsToXlmString(stroops) {
  const n = BigInt(stroops);
  const whole = n / 10_000_000n;
  const frac = (n % 10_000_000n).toString().padStart(7, '0');
  return `${whole}.${frac}`;
}

export function deltaStroops(before, after) {
  return xlmToStroops(after) - xlmToStroops(before);
}

export async function fetchNativeBalance(horizonUrl, address) {
  const res = await fetch(`${String(horizonUrl).replace(/\/+$/, '')}/accounts/${encodeURIComponent(address)}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon account lookup returned ${res.status} for ${address}`);
  const record = await res.json();
  const native = record.balances?.find((b) => b.asset_type === 'native');
  return native ? native.balance : null;
}

export function fundingHint(baseUrl) {
  return `Start the app first (for example "npm run dev" in another terminal) or pass --base=https://your-deployment.vercel.app. Current base: ${baseUrl}`;
}
