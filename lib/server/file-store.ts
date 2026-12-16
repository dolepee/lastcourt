import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ConflictError, type StorageAdapter, type StoredDoc, type WriteOptions } from './store';

/** Local development storage. JSON files under .data/ (or LASTCOURT_DATA_DIR). */
export class FileStore implements StorageAdapter {
  kind = 'file' as const;
  private baseDir: string;

  constructor(baseDir = process.env.LASTCOURT_DATA_DIR || path.join(process.cwd(), '.data')) {
    this.baseDir = path.resolve(/* turbopackIgnore: true */ baseDir);
  }

  private resolve(pathname: string): string {
    const full = path.resolve(this.baseDir, pathname);
    if (!full.startsWith(this.baseDir + path.sep)) throw new Error('Invalid storage path');
    return full;
  }

  async readDoc<T>(pathname: string): Promise<StoredDoc<T> | null> {
    try {
      const raw = await fs.readFile(this.resolve(pathname), 'utf8');
      return { data: JSON.parse(raw) as T, etag: etagOf(raw) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async writeDoc<T>(pathname: string, data: T, options: WriteOptions = {}): Promise<string | null> {
    const full = this.resolve(pathname);
    let existing: string | null = null;
    try {
      existing = await fs.readFile(full, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    if (options.createOnly && existing !== null) throw new ConflictError();
    if (options.etag !== undefined && options.etag !== null) {
      if (existing === null || etagOf(existing) !== options.etag) throw new ConflictError();
    }

    const raw = JSON.stringify(data, null, 2);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, raw, 'utf8');
    await fs.rename(tmp, full);
    return etagOf(raw);
  }

  async listDocs(prefix: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string, rel: string) => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name), childRel);
        } else if (entry.isFile() && childRel.startsWith(prefix) && childRel.endsWith('.json')) {
          out.push(childRel);
        }
      }
    };
    await walk(this.baseDir, '');
    return out.sort();
  }
}

function etagOf(raw: string): string {
  return `"${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}"`;
}
