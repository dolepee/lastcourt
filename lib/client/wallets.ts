import { TESTNET_PASSPHRASE } from '@/lib/shared/types';

export interface LocalWallet {
  id: string;
  label: string;
  address: string;
  kind: 'burner' | 'freighter';
  /** Present only for testnet burner wallets. Never sent to the server. */
  secret?: string;
  createdAt: string;
}

const WALLETS_KEY = 'lastcourt.wallets.v1';

function isWallet(value: unknown): value is LocalWallet {
  if (!value || typeof value !== 'object') return false;
  const w = value as Partial<LocalWallet>;
  return (
    typeof w.id === 'string' &&
    typeof w.label === 'string' &&
    typeof w.address === 'string' &&
    (w.kind === 'burner' || w.kind === 'freighter') &&
    (w.kind === 'freighter' || typeof w.secret === 'string')
  );
}

export function loadWallets(): LocalWallet[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WALLETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isWallet);
  } catch {
    return [];
  }
}

function persist(wallets: LocalWallet[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
  } catch {
    // Storage may be full or blocked (private browsing). The wallet still works for this page view.
  }
}

export function addWallet(wallet: LocalWallet): LocalWallet[] {
  const current = loadWallets();
  const existing = current.find((w) => w.address === wallet.address);
  const next = existing ? current : [...current, wallet];
  persist(next);
  return next;
}

export function updateWallet(id: string, patch: Partial<Pick<LocalWallet, 'label'>>): LocalWallet[] {
  const next = loadWallets().map((w) => (w.id === id ? { ...w, ...patch } : w));
  persist(next);
  return next;
}

export function removeWallet(id: string): LocalWallet[] {
  const next = loadWallets().filter((w) => w.id !== id);
  persist(next);
  return next;
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Create a brand-new Stellar testnet keypair that lives only in this browser. */
export async function generateBurnerWallet(label: string): Promise<LocalWallet> {
  const { Keypair } = await import('@stellar/stellar-sdk/base');
  const keypair = Keypair.random();
  return {
    id: makeId(),
    label,
    address: keypair.publicKey(),
    kind: 'burner',
    secret: keypair.secret(),
    createdAt: new Date().toISOString(),
  };
}

export interface FreighterConnection {
  address: string;
}

/** Ask Freighter for the testnet address, refusing any other network. */
export async function connectFreighter(): Promise<FreighterConnection> {
  let freighter: typeof import('@stellar/freighter-api');
  try {
    freighter = await import('@stellar/freighter-api');
  } catch {
    throw new Error('Could not load the Freighter connector. Reload and try again.');
  }
  const conn = await freighter.isConnected();
  if (conn.error) throw new Error(conn.error.message || 'Freighter did not respond.');
  if (!conn.isConnected) throw new Error('Freighter was not detected in this browser. Install the extension or use a test wallet instead.');

  const network = await freighter.getNetwork();
  if (network.error) throw new Error(network.error.message || 'Could not read Freighter’s network.');
  if (network.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new Error('Freighter is on a different network. Switch it to Stellar Testnet, then try again.');
  }

  const access = await freighter.requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message || 'Freighter did not share an address.');
  return { address: access.address };
}

/** Sign an unsigned testnet transaction XDR with a wallet held by this browser. */
export async function signXdrWithWallet(wallet: LocalWallet, unsignedXdr: string): Promise<string> {
  if (wallet.kind === 'burner') {
    if (!wallet.secret) throw new Error('This test wallet is missing its key. Create a new test wallet to sign.');
    const { Keypair, TransactionBuilder } = await import('@stellar/stellar-sdk/base');
    const tx = TransactionBuilder.fromXDR(unsignedXdr, TESTNET_PASSPHRASE);
    tx.sign(Keypair.fromSecret(wallet.secret));
    return tx.toXDR();
  }

  const freighter = await import('@stellar/freighter-api');
  const res = await freighter.signTransaction(unsignedXdr, {
    networkPassphrase: TESTNET_PASSPHRASE,
    address: wallet.address,
  });
  if (res.error) throw new Error(res.error.message || 'Freighter declined to sign this checkout.');
  if (res.signerAddress && res.signerAddress !== wallet.address) {
    throw new Error('Freighter signed with a different address. Switch back to the seat wallet and try again.');
  }
  return res.signedTxXdr;
}
