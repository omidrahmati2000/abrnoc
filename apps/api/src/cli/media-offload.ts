import { Pool } from 'pg';
import { loadConfig } from '../platform/config/config';
import { createMediaStore, mediaKey } from '../platform/storage/media-store';

/**
 * One-off, idempotent: moves photos that still sit in the legacy catalog.media.bytes column into the media store and empties the column.
 * Safe to run on every deploy (it does nothing once the column is empty). Runs as the database owner, so it sees every tenant.
 * The file is written and verified BEFORE the row is changed, so an interruption never loses a photo.
 */
export async function offloadMedia(ownerUrl: string, dir: string) {
  const store = createMediaStore(dir), pool = new Pool({ connectionString: ownerUrl });
  let moved = 0;
  try {
    for (;;) {
      const { rows } = await pool.query('SELECT id, tenant_id, bytes FROM catalog.media WHERE bytes IS NOT NULL AND storage_key IS NULL ORDER BY created_at LIMIT 50');
      if (!rows.length) break;
      for (const r of rows) {
        const key = mediaKey(r.tenant_id, r.id);
        await store.put(key, r.bytes);
        const back = await store.get(key);
        if (!back || !back.equals(r.bytes)) throw new Error(`verification failed for ${key}`);
        await pool.query('UPDATE catalog.media SET storage_key = $2, bytes = NULL WHERE id = $1', [r.id, key]);
        moved++;
      }
    }
    return moved;
  } finally { await pool.end(); }
}

if (require.main === module) {
  const cfg = loadConfig();
  offloadMedia(cfg.MIGRATE_DATABASE_URL ?? cfg.DATABASE_URL, cfg.MEDIA_DIR)
    .then((n) => console.log(`media offload: ${n} photo(s) moved to files`))
    .catch((e) => { console.error(e); process.exit(1); });
}
