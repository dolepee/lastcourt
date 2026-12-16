import { apiFetch } from '@/lib/client/api';
import { generateBurnerWallet, signXdrWithWallet, type LocalWallet } from '@/lib/client/wallets';
import { TESTNET_PASSPHRASE } from '@/lib/shared/types';
import { checkCheckout } from './check';
import { terms, type RefillView } from './model';

const KEY = 'lastcourt.refill.v2';
interface Session {
  token: string;
  wallet: LocalWallet;
  id?: string;
}

export function session(): Session | null {
  return JSON.parse(localStorage.getItem(KEY) || 'null');
}

export async function setup(fresh = false) {
  const current = !fresh && session();
  const wallet = current ? current.wallet : await generateBurnerWallet('Standby player');
  const token = current
    ? current.token
    : Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
      );
  localStorage.setItem(KEY, JSON.stringify({ token, wallet }));
  const result = await request('prepare', { player: wallet.address });
  localStorage.setItem(KEY, JSON.stringify({ token, wallet, id: result.offer.id }));
  return result;
}

export function request(action: string, args: Record<string, string>) {
  const current = session();
  if (!current || (args.id && args.id !== current.id))
    throw new Error('Booking changed. Reload this page to continue.');
  return apiFetch<RefillView>('/api/refill', {
    method: 'POST',
    body: JSON.stringify({ action, ...args, token: current.token }),
  });
}

export async function approve(v: RefillView) {
  const s = session();
  if (!s || s.id !== v.offer.id || !v.unsigned || v.offer.players.A[3] !== s.wallet.address) {
    throw new Error('This seat belongs to a different test wallet. Reopen the original browser.');
  }
  const { Transaction, TransactionBuilder } = await import('@stellar/stellar-sdk/base');
  const tx = TransactionBuilder.fromXDR(v.unsigned, TESTNET_PASSPHRASE);
  if (!(tx instanceof Transaction)) throw new Error('Unexpected checkout type.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(terms(v.offer)));
  const memo = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  checkCheckout(tx, v.offer, 'A', memo);
  const signed = await signXdrWithWallet(s.wallet, v.unsigned);
  return request('approve', { id: v.offer.id, signed });
}
