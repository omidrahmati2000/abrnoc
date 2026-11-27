import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** stock_balances is a trigger-maintained running total of the ledger: it must never disagree with SUM(ledger) and the app cannot write it. */
describe('stock balances (running total of the ledger)', () => {
  let app: INestApplication, pool: Pool, owner: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); owner = new Pool({ connectionString: process.env.MIGRATE_DATABASE_URL }); t = await seedTenant(pool); });
  afterAll(async () => { await app.close(); await pool.end(); await owner.end(); });

  const drift = async () => (await owner.query(
    `SELECT count(*)::int AS n FROM (
       SELECT l.branch_id, l.ingredient_id, l.s, b.balance FROM (SELECT branch_id, ingredient_id, sum(qty_delta) s FROM inventory.stock_movements WHERE tenant_id = $1 GROUP BY 1, 2) l
       FULL JOIN (SELECT branch_id, ingredient_id, balance FROM inventory.stock_balances WHERE tenant_id = $1) b USING (branch_id, ingredient_id)
       WHERE l.s IS DISTINCT FROM b.balance) d`, [t.tenantId])).rows[0].n;

  it('matches SUM(ledger) after seeding, sends, cancels, receipts, waste and counts', async () => {
    expect(await drift()).toBe(0);                                                       // seed history
    const cashier = await login(app, t.prefix + 'cashier'), stock = await login(app, t.prefix + 'stock'), kitchen = await login(app, t.prefix + 'kitchen');
    const item = t.items.find((i) => i.name === 'لاته')!.id;
    const o = (await cashier.post('/api/orders').send({ tableLabel: 'B1' }).expect(201)).body.id;
    const l = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: item, qty: 3 }).expect(201)).body.line;
    await cashier.post(`/api/orders/${o}/send`).expect(200);
    expect(await drift()).toBe(0);
    await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'cancel' }).expect(200);   // reversal row
    expect(await drift()).toBe(0);
    const ing = (await stock.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((i: any) => i.name === 'شیر');
    await stock.post('/api/stock/movements').set('x-branch-id', t.branches[0].id).send({ ingredientId: ing.id, kind: 'receipt', qty: 5000 }).expect(201);
    await stock.post('/api/stock/movements').set('x-branch-id', t.branches[0].id).send({ ingredientId: ing.id, kind: 'waste', qty: 120, reason: 'ریخت' }).expect(201);
    await stock.post('/api/stock/movements').set('x-branch-id', t.branches[0].id).send({ ingredientId: ing.id, kind: 'adjustment', qty: 4321, reason: 'شمارش' }).expect(201);
    expect(await drift()).toBe(0);
    const shown = (await stock.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((i: any) => i.id === ing.id).balance;
    expect(shown).toBeCloseTo(4321, 3);                                                  // the count wins, and the screen reads the running total
    void kitchen;
  });

  it('stays exact under concurrent sends, and the app role can neither write nor delete balances', async () => {
    const cashier = await login(app, t.prefix + 'cashier');
    const item = t.items.find((i) => i.name === 'چای')!.id;
    await Promise.all(Array.from({ length: 12 }, async (_, i) => {
      const o = (await cashier.post('/api/orders').send({ tableLabel: `C${i}` })).body.id;
      await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: item, qty: 2 });
      await cashier.post(`/api/orders/${o}/send`);
    }));
    expect(await drift()).toBe(0);
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]);
      await expect(c.query('UPDATE inventory.stock_balances SET balance = 1')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK'); await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]);
      await expect(c.query('DELETE FROM inventory.stock_balances')).rejects.toThrow(/permission denied/);
    } finally { await c.query('ROLLBACK').catch(() => undefined); c.release(); }
  });
});
