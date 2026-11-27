import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Behaviour that is configured per restaurant (tenant_settings) and the outbox that future services will consume. */
describe('tenant policies and domain events', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>, cashier: any, owner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    cashier = await login(app, t.prefix + 'cashier'); owner = await login(app, t.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  const setting = async (sql: string) => {
    const c = await pool.connect();
    try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]); await c.query(sql); await c.query('COMMIT'); }
    finally { c.release(); }
  };
  const events = async () => {
    const c = await pool.connect();
    try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]);
      const r = await c.query('SELECT type FROM outbox_events ORDER BY id'); await c.query('ROLLBACK'); return r.rows.map((x) => x.type as string); }
    finally { c.release(); }
  };

  it('cashier discount cap comes from the restaurant settings, not from code', async () => {
    const oid = (await cashier.post('/api/orders').send({})).body.id;
    await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') });
    const v = (await cashier.get(`/api/orders/${oid}`)).body.version;
    await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 15, expectedVersion: v }).expect(403);
    await setting('UPDATE tenant_settings SET cashier_max_discount_percent = 20');
    await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 15, expectedVersion: v }).expect(200);
  });

  it('"block negative stock" policy rolls the whole send back; default policy only warns', async () => {
    const oid = (await cashier.post('/api/orders').send({})).body.id;
    const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('لاته'), qty: 99 })).body.line; // 99 x 200 ml milk > seeded stock
    await setting('UPDATE tenant_settings SET allow_negative_stock = false');
    const blocked = await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('insufficient_stock');
    expect((await cashier.get(`/api/orders/${oid}`)).body.lines[0].status).toBe('new'); // status change rolled back too
    await setting('UPDATE tenant_settings SET allow_negative_stock = true');
    const ok = await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' });
    expect(ok.status).toBe(200);
    expect(ok.body.warnings.length).toBeGreaterThan(0);
  });

  it('writes domain events to the outbox in the same transaction as the change', async () => {
    const oid = (await cashier.post('/api/orders').send({})).body.id;
    const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') })).body.line;
    await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' });
    await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'cancel' });
    await owner.patch(`/api/menu/items/${item('دوغ')}`).send({ price: 71000 }).expect(200);
    const types = await events();
    expect(types).toEqual(expect.arrayContaining(['order.line_sent', 'order.line_cancelled', 'catalog.price_changed']));
    // a rolled-back request leaves no event behind
    const before = (await events()).length;
    await cashier.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: 1 }).expect(409);
    expect((await events()).length).toBe(before);
  });
});
