import { Pool } from 'pg';
import { appPool, seedTenant } from './helpers';

/**
 * The isolation tests above list tables by hand, which rots as the schema grows. This one DISCOVERS every table that has a
 * tenant_id column (any context) from the catalog, so a new tenant table without row-level security fails the build.
 */
describe('row-level security covers every tenant table (discovered, not listed)', () => {
  let pool: Pool, owner: Pool;
  let A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let tables: { name: string; rls: boolean; policies: number }[];
  beforeAll(async () => {
    pool = appPool(); owner = new Pool({ connectionString: process.env.MIGRATE_DATABASE_URL });
    A = await seedTenant(pool); B = await seedTenant(pool);
    tables = (await owner.query(
      `SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS rls,
              (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname) AS policies
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
       WHERE c.relkind IN ('r','p') AND n.nspname IN ('identity','catalog','inventory','ordering','platform') ORDER BY 1`)).rows;
  });
  afterAll(async () => { await pool.end(); await owner.end(); });

  it('discovers a realistic number of tenant tables (guards against the discovery query silently finding nothing)', () => {
    expect(tables.length).toBeGreaterThanOrEqual(20);
    for (const must of ['ordering.orders', 'inventory.stock_balances', 'catalog.media', 'catalog.item_variants', 'inventory.addon_recipe_lines', 'inventory.variant_recipe_lines', 'identity.sessions']) {
      expect(tables.map((t) => t.name)).toContain(must);
    }
  });

  it('every tenant table has RLS enabled and at least one policy', () => {
    expect(tables.filter((t) => !t.rls || t.policies < 1).map((t) => t.name)).toEqual([]);
  });

  it('as the app role: no tenant set => zero rows everywhere; tenant B set => no row of any other tenant is visible', async () => {
    const c = await pool.connect();
    try {
      for (const t of tables) {
        await c.query('BEGIN');
        expect((await c.query(`SELECT count(*)::int AS n FROM ${t.name}`)).rows[0].n).toBe(0);
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
        expect((await c.query(`SELECT count(*)::int AS n FROM ${t.name} WHERE tenant_id <> $1`, [B.tenantId])).rows[0].n).toBe(0);
        await c.query('ROLLBACK');
      }
    } finally { c.release(); }
    void A;
  });

  it('documents the accepted limit: the app role itself can switch tenant if it can run arbitrary SQL (DECISIONS R-7)', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);            // possible: this is what SQL injection would give an attacker
      expect((await c.query('SELECT count(*)::int AS n FROM ordering.orders WHERE tenant_id = $1', [A.tenantId])).rows[0].n).toBeGreaterThan(0);
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });
});
