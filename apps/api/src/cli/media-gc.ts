import { Pool } from 'pg';
import { loadConfig } from '../platform/config/config';
import { createMediaStore } from '../platform/storage/media-store';

/**
 * Removes stored files that no database row points to (replaced photos, abandoned uploads, a crash between "file written" and "row inserted").
 * Only files older than `graceMs` are touched, so an upload that is being written right now is never collected.
 * Never deletes a file a row references. With dryRun it only reports.
 */
export async function collectMedia(ownerUrl: string, dir: string, opts: { graceMs?: number; dryRun?: boolean } = {}) {
  const graceMs = opts.graceMs ?? 3_600_000, store = createMediaStore(dir), pool = new Pool({ connectionString: ownerUrl });
  const removed: string[] = [];
  try {
    for await (const f of store.list()) {
      if (f.ageMs < graceMs) continue;
      if (f.key.endsWith('.tmp')) { if (!opts.dryRun) await rmTmp(dir, f.key); removed.push(f.key); continue; }
      const { rows } = await pool.query('SELECT 1 FROM catalog.media WHERE storage_key = $1', [f.key]);
      if (rows.length) continue;
      if (!opts.dryRun) await store.delete(f.key);
      removed.push(f.key);
    }
    return removed;
  } finally { await pool.end(); }
}

async function rmTmp(dir: string, key: string) {
  const { promises: fs } = await import('node:fs');
  const { resolve, sep } = await import('node:path');
  const root = resolve(dir), p = resolve(root, key);
  if (p.startsWith(root + sep)) await fs.unlink(p).catch(() => undefined);
}

if (require.main === module) {
  const cfg = loadConfig(), dry = process.argv.includes('--dry-run');
  collectMedia(cfg.MIGRATE_DATABASE_URL ?? cfg.DATABASE_URL, cfg.MEDIA_DIR, { dryRun: dry })
    .then((r) => console.log(`media gc${dry ? ' (dry run)' : ''}: ${r.length} unreferenced file(s) ${dry ? 'would be ' : ''}removed`))
    .catch((e) => { console.error(e); process.exit(1); });
}
