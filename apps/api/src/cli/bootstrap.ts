import { Pool } from 'pg';
import { loadConfig } from '../platform/config/config';
import { hashPassword } from '../platform/security/password';

/**
 * Production first run: creates the platform owner account ("admin") if the platform has no operator yet.
 * No demo restaurants, no support account (the owner adds people from /admin). Idempotent: an existing operator is never touched,
 * so changing PLATFORM_ADMIN_PASSWORD later does NOT reset anybody's password (they change it from the panel).
 */
export async function bootstrapPlatformOwner(ownerUrl: string, password: string) {
  const pool = new Pool({ connectionString: ownerUrl });
  try {
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM platform.admins');
    if (rows[0].n > 0) return 'exists';
    await pool.query(`INSERT INTO platform.admins (username, display_name, password_hash, role_id)
      SELECT 'admin', 'مدیر پلتفرم', $1, id FROM platform.admin_roles WHERE key = 'platform_owner'`, [hashPassword(password)]);
    return 'created';
  } finally { await pool.end(); }
}

if (require.main === module) {
  const cfg = loadConfig();
  bootstrapPlatformOwner(cfg.MIGRATE_DATABASE_URL ?? cfg.DATABASE_URL, cfg.PLATFORM_ADMIN_PASSWORD ?? '')
    .then((r) => console.log(r === 'created' ? 'platform owner "admin" created' : 'platform owner already exists, left untouched'))
    .catch((e) => { console.error(e); process.exit(1); });
}
