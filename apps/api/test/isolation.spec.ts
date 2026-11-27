import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Restaurant A must never see restaurant B's anything: proven at the API and, independently, at the database. */
describe('tenant isolation', () => {
  let app: INestApplication, pool: Pool;
  let A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let aOrderId: string, aOwner: any, bOwner: any, bCashier: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    aOwner = await login(app, A.prefix + 'owner'); bOwner = await login(app, B.prefix + 'owner'); bCashier = await login(app, B.prefix + 'cashier');
    const aCashier = await login(app, A.prefix + 'cashier');
    aOrderId = (await aCashier.post('/api/orders').send({ tableLabel: '۱' })).body.id;
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('API: B cannot read, modify or reference anything of A (guessing real ids)', async () => {
    await bOwner.get(`/api/orders/${aOrderId}`).expect(404);
    await bCashier.get(`/api/orders/${aOrderId}`).expect(404);
    await bCashier.post(`/api/orders/${aOrderId}/lines`).send({ menuItemId: B.items[0].id }).expect(404);
    await bCashier.post(`/api/orders/${aOrderId}/cancel`).send({ reason: 'hack' }).expect(404);
    // A's menu item inside B's order
    const bOrder = (await bCashier.post('/api/orders').send({})).body.id;
    await bCashier.post(`/api/orders/${bOrder}/lines`).send({ menuItemId: A.items[0].id }).expect(404);
    await bOwner.patch(`/api/menu/items/${A.items[0].id}`).send({ price: 1 }).expect(404);
    await bOwner.put(`/api/menu/items/${A.items[0].id}/recipe`).send({ lines: [] }).expect(404);
    // A's branch via header
    await bOwner.get('/api/stock').set('x-branch-id', A.branches[0].id).expect(404);
    await bOwner.get('/api/orders').set('x-branch-id', A.branches[0].id).expect(404);
    // A's ingredient in B's ledger
    const ingA = Object.values(A.ingredients)[0] as string;
    await bOwner.post('/api/stock/movements').set('x-branch-id', B.branches[0].id)
      .send({ ingredientId: ingA, kind: 'receipt', qty: 5 }).expect(404);
  });

  it('API: listings contain only the caller\'s tenant', async () => {
    const menu = (await bOwner.get('/api/menu').set('x-branch-id', B.branches[0].id)).body;
    const ids = new Set(menu.items.map((i: any) => i.id));
    expect(A.items.some((i) => ids.has(i.id))).toBe(false);
    const audit = (await bOwner.get('/api/audit')).body;
    expect(audit.every((a: any) => !JSON.stringify(a).includes(aOrderId))).toBe(true);
  });

  it('public QR menu: token is the only key, shows only that branch\'s restaurant, and is read-only', async () => {
    const m = (await request(app.getHttpServer()).get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
    expect(m.restaurant).toContain(A.prefix);
    expect(JSON.stringify(m)).not.toContain(B.prefix);
    await request(app.getHttpServer()).get('/api/public/menu/' + 'x'.repeat(24)).expect(404);
    await request(app.getHttpServer()).get('/api/public/menu/short').expect(400);
    await request(app.getHttpServer()).post(`/api/public/menu/${A.branches[0].qr}`).expect(404);
  });

  it('database: with tenant B set, every table hides A; with no tenant set, every table is empty (fail closed)', async () => {
    const tables = ['tenants', 'tenant_settings', 'roles', 'role_permissions', 'branches', 'users', 'sessions', 'categories', 'menu_items', 'branch_items', 'ingredients', 'recipe_lines', 'orders', 'order_items', 'stock_movements', 'audit_log', 'outbox_events', 'price_history', 'payments', 'cash_counts'];
    const c = await pool.connect();
    try {
      for (const t of tables) {
        await c.query('BEGIN');
        const none = await c.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(none.rows[0].n).toBe(0); // no app.tenant_id at all
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
        const onlyB = await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE ${t === 'tenants' ? 'id' : 'tenant_id'} <> $1`, [B.tenantId]);
        expect(onlyB.rows[0].n).toBe(0);
        await c.query('ROLLBACK');
      }
      // cannot write across the boundary either
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      await expect(c.query('INSERT INTO categories (tenant_id, name) VALUES ($1, $2)', [A.tenantId, 'x'])).rejects.toThrow(/row-level security/);
      await c.query('ROLLBACK');
      // ledger and audit are append-only for the app role
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      await expect(c.query('UPDATE stock_movements SET qty_delta = 0')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      await expect(c.query('DELETE FROM audit_log')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });

  it('database: composite foreign keys reject a cross-tenant reference even with the right tenant set', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      // B tenant row pointing at A's category id
      await expect(c.query('INSERT INTO menu_items (tenant_id, category_id, name, price_toman) SELECT $1, id, $3, 1 FROM (SELECT $2::uuid AS id) s', [B.tenantId, (A.items[0] as any).id, 'x'])).rejects.toThrow();
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });

  it('roles: staff can only do their own job', async () => {
    const aCashier = await login(app, A.prefix + 'cashier'), aKitchen = await login(app, A.prefix + 'kitchen'), aStock = await login(app, A.prefix + 'stock');
    await aKitchen.post('/api/orders').send({}).expect(403);
    await aCashier.put(`/api/menu/items/${A.items[0].id}/recipe`).send({ lines: [] }).expect(403);
    await aCashier.get('/api/audit').expect(403);
    await aCashier.get('/api/stock/movements').expect(403);
    await aStock.post('/api/orders').send({}).expect(403);
    await aCashier.patch(`/api/menu/items/${A.items[0].id}`).send({ price: 1 }).expect(403);
    await request(app.getHttpServer()).get('/api/menu').expect(401);
    // a cashier fixed to a branch cannot switch to another branch of their own restaurant
    await aCashier.get('/api/orders').set('x-branch-id', '00000000-0000-4000-8000-000000000000').expect(403);
  });
});
