export class ConflictError extends Error {
  constructor(message = 'Document changed while writing') {
    super(message);
    this.name = 'ConflictError';
  }
}

export interface StoredDoc<T> {
  data: T;
  etag: string | null;
}

export interface WriteOptions {
  etag?: string | null;
  createOnly?: boolean;
}

export interface StorageAdapter {
  kind: 'file' | 'blob';
  readDoc<T>(path: string): Promise<StoredDoc<T> | null>;
  writeDoc<T>(path: string, data: T, options?: WriteOptions): Promise<string | null>;
  listDocs(prefix: string): Promise<string[]>;
}

export const STORE_PREFIX = 'lastcourt/v1/';

interface LockState {
  chains: Map<string, Promise<unknown>>;
}

const globalLocks = globalThis as typeof globalThis & { __lastcourtLocks?: LockState };
if (!globalLocks.__lastcourtLocks) globalLocks.__lastcourtLocks = { chains: new Map() };

/** Serialize work for one key inside this process. Cross-instance safety comes from storage ETags. */
export async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const chains = globalLocks.__lastcourtLocks!.chains;
  const previous = chains.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => current);
  chains.set(key, tail);
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (chains.get(key) === tail) chains.delete(key);
  }
}

let adapter: StorageAdapter | null = null;

export async function getStore(): Promise<StorageAdapter> {
  if (adapter) return adapter;
  const useFile = process.env.STORAGE === 'file' || !process.env.BLOB_READ_WRITE_TOKEN;
  if (useFile) {
    const { FileStore } = await import('./file-store');
    adapter = new FileStore();
  } else {
    const { BlobStore } = await import('./blob-store');
    adapter = new BlobStore(process.env.BLOB_READ_WRITE_TOKEN as string);
  }
  return adapter;
}

export async function resetStoreForTests(next: StorageAdapter) {
  adapter = next;
}
