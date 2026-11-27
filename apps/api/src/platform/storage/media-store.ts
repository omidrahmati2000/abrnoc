import { promises as fs } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Where image bytes live. The database keeps only metadata and a storage key; the bytes are behind this port.
 * Today: a directory on a Docker volume (FsMediaStore). Later: an S3-compatible bucket such as MinIO (a second
 * implementation of this same interface, see docs/ARCHITECTURE.md "Media storage"). Nothing else in the code knows where bytes are.
 *
 * Keys are `<tenant uuid>/<media uuid>`. Objects are immutable: a replaced photo gets a new key, so an old key is never overwritten
 * (that is what makes the public "cache for a year" header and the daily backup safe).
 */
export interface MediaStore {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  /** Every key currently stored with its age in ms (used only by the garbage collector). */
  list(): AsyncIterable<{ key: string; ageMs: number }>;
}

export const MEDIA_STORE = Symbol('MEDIA_STORE');

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const mediaKey = (tenantId: string, mediaId: string) => `${tenantId}/${mediaId}`;

export class FsMediaStore implements MediaStore {
  private root: string;
  constructor(dir: string) { this.root = resolve(dir); }

  /** The key shape is checked first, then the resolved path must stay inside the root: a bad key can never reach another directory. */
  private path(key: string) {
    if (!KEY.test(key)) throw new Error('invalid media key');
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error('invalid media key');
    return p;
  }

  async put(key: string, bytes: Buffer) {
    const p = this.path(key);
    await fs.mkdir(dirname(p), { recursive: true });
    // write to a temp name and rename: a reader (or a backup) never sees half a file
    const tmp = `${p}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o640 });
    await fs.rename(tmp, p);
  }

  async get(key: string) {
    try { return await fs.readFile(this.path(key)); }
    catch (e: any) { if (e.code === 'ENOENT') return null; throw e; }
  }

  async delete(key: string) {
    try { await fs.unlink(this.path(key)); } catch (e: any) { if (e.code !== 'ENOENT') throw e; }
  }

  async *list() {
    let tenants: string[];
    try { tenants = await fs.readdir(this.root); } catch (e: any) { if (e.code === 'ENOENT') return; throw e; }
    for (const t of tenants) {
      let files: string[];
      try { files = await fs.readdir(join(this.root, t)); } catch { continue; }
      for (const f of files) {
        const key = `${t}/${f}`;
        if (!KEY.test(key)) {                                    // leftover temp files from a crashed write
          if (f.endsWith('.tmp')) { const st = await fs.stat(join(this.root, t, f)).catch(() => null); if (st) yield { key: `${t}/${f}`, ageMs: Date.now() - st.mtimeMs }; }
          continue;
        }
        const st = await fs.stat(join(this.root, t, f)).catch(() => null);
        if (st) yield { key, ageMs: Date.now() - st.mtimeMs };
      }
    }
  }
}

export function createMediaStore(dir = process.env.MEDIA_DIR ?? './data/media'): MediaStore { return new FsMediaStore(dir); }
