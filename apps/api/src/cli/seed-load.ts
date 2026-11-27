import { Pool } from 'pg';
import { loadConfig } from '../platform/config/config';
import { seedRestaurant } from './seed';

/**
 * Load-test tenants: N independent restaurants (`lt<i>_cashier`, `lt<i>_kitchen`, `lt<i>_waiter`), one branch, a small history.
 * Usage: node dist/cli/seed-load.js 100   (idempotent: skips tenants that already exist). Never run against real data.
 */
async function main() {
  const n = Number(process.argv[2] ?? 50);
  const cfg = loadConfig();
  const pool = new Pool({ connectionString: cfg.DATABASE_URL });
  const password = process.env.DEMO_PASSWORD || 'narenj-demo';
  let made = 0;
  for (let i = 1; i <= n; i++) {
    const prefix = `lt${i}_`;
    if ((await pool.query('SELECT 1 FROM auth_lookup_account($1)', [prefix + 'owner'])).rowCount) continue;
    await seedRestaurant(pool, { name: `Load ${i}`, prefix, branches: ['main'], password, days: 1, seed: 1000 + i });
    made++;
    if (i % 10 === 0) console.log(`seeded ${i}/${n}`);
  }
  console.log(`load tenants ready: ${n} (${made} new)`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
