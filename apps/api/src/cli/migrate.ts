import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { loadConfig } from '../platform/config/config';

/** Minimal forward-only migration runner. Runs as the DB owner (never as the app role). */
export async function migrate(url: string, appPassword?: string, dir = join(__dirname, '../../migrations')) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727274)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('BEGIN');
      try {
        await c.query(readFileSync(join(dir, f), 'utf8'));
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        console.log(`migrated ${f}`);
      } catch (e) { await c.query('ROLLBACK'); throw e; }
    }
    if (appPassword) await c.query(`ALTER ROLE app_user PASSWORD ${(c as any).escapeLiteral(appPassword)}`);
  } finally { await c.end(); }
}

if (require.main === module) {
  const cfg = loadConfig();
  migrate(cfg.MIGRATE_DATABASE_URL ?? cfg.DATABASE_URL, cfg.APP_DB_PASSWORD).catch((e) => { console.error(e); process.exit(1); });
}
