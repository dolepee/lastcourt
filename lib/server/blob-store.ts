import {
  BlobNotFoundError,
  BlobPreconditionFailedError,
  get,
  list,
  put,
} from '@vercel/blob';
import { ConflictError, STORE_PREFIX, type StorageAdapter, type StoredDoc, type WriteOptions } from './store';

/**
 * Vercel Blob returns weak ETags (`W/"…"`) for blobs served with a content encoding,
 * but `ifMatch` only accepts the strong form. Strip the weakness prefix so conditional
 * writes keep working for documents of any size.
 */
export function strongEtag(etag: string | null | undefined): string | null {
  if (!etag) return null;
  return etag.replace(/^W\//, '');
}

/** Production storage on a private Vercel Blob store using ETag conditional writes. */
export class BlobStore implements StorageAdapter {
  kind = 'blob' as const;
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  private key(pathname: string): string {
    return `${STORE_PREFIX}${pathname}`;
  }

  async readDoc<T>(pathname: string): Promise<StoredDoc<T> | null> {
    try {
      const result = await get(this.key(pathname), {
        access: 'private',
        useCache: false,
        token: this.token,
      });
      if (!result) return null;
      if (result.statusCode !== 200 || !result.stream) return null;
      const text = await new Response(result.stream).text();
      return { data: JSON.parse(text) as T, etag: strongEtag(result.blob.etag) };
    } catch (err) {
      if (err instanceof BlobNotFoundError) return null;
      if (err instanceof Error && /not found|404/i.test(err.message)) return null;
      throw err;
    }
  }

  async writeDoc<T>(pathname: string, data: T, options: WriteOptions = {}): Promise<string | null> {
    try {
      const result = await put(this.key(pathname), JSON.stringify(data), {
        access: 'private',
        addRandomSuffix: false,
        contentType: 'application/json',
        cacheControlMaxAge: 60,
        allowOverwrite: options.createOnly ? false : true,
        ...(options.etag && strongEtag(options.etag) ? { ifMatch: strongEtag(options.etag) as string } : {}),
        token: this.token,
      });
      return strongEtag(result.etag);
    } catch (err) {
      if (err instanceof BlobPreconditionFailedError) throw new ConflictError();
      if (isConflictError(err)) throw new ConflictError();
      throw err;
    }
  }

  async listDocs(prefix: string): Promise<string[]> {
    const fullPrefix = this.key(prefix);
    const out: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await list({
        prefix: fullPrefix,
        limit: 1000,
        token: this.token,
        ...(cursor ? { cursor } : {}),
      });
      for (const blob of result.blobs) {
        if (!blob.pathname.endsWith('.json')) continue;
        if (!blob.pathname.startsWith(STORE_PREFIX)) continue;
        out.push(blob.pathname.slice(STORE_PREFIX.length));
      }
      if (!result.hasMore || !result.cursor) break;
      cursor = result.cursor;
    }
    return out.sort();
  }
}

function isConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; status?: number; message?: string; name?: string };
  if (e.statusCode === 409 || e.statusCode === 412 || e.status === 409 || e.status === 412) return true;
  if (e.name === 'BlobPreconditionFailedError') return true;
  return Boolean(e.message && /already exists|precondition|overwrite|conflict/i.test(e.message));
}
