import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** The full shift: order -> send (stock consumed once) -> kitchen -> discount -> close, then history stays stable. */
describe('full service workflow', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); t = await seedTenant(pool); });
  afterAll(async () => { await app.close(); await pool.end(); });

  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  const stock = async (agent: any, name: string) => {
    const r = await agent.get('/api/stock').set('x-branch-id', t.branches[0].id);
    return r.body.find((i: any) => i.name === name).balance as number;
  };

  it('runs a table from first drink to closed bill; retries never double-consume; history is immutable', async () => {
    const cashier = await login(app, t.prefix + 'cashier');
    const kitchen = await login(app, t.prefix + 'kitchen');
    const owner = await login(app, t.prefix + 'owner');
    const B = t.branches[0].id;

    const coffee0 = await stock(owner, 'دانه قهوه');
    const milk0 = await stock(owner, 'شیر');

    // create (retry with the same client key returns the same order)
    const o1 = await cashier.post('/api/orders').send({ tableLabel: '۱۳', clientKey: 'key-order-0001' }).expect(201);
    const o1b = await cashier.post('/api/orders').send({ tableLabel: '۱۳', clientKey: 'key-order-0001' }).expect(201);
    expect(o1b.body.id).toBe(o1.body.id);
    const oid = o1.body.id;

    // add 2 lattes (price comes from the server, not the client) and a dessert
    const l1 = await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('لاته'), qty: 2, price: 1 }).expect(201);
    await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('کیک شکلاتی'), qty: 1, note: 'بدون خامه' }).expect(201);
    let order = (await cashier.get(`/api/orders/${oid}`).expect(200)).body;
    expect(order.subtotal).toBe(170000 * 2 + 190000);
    expect(order.phase).toBe('draft');

    // nothing consumed before it is sent
    expect(await stock(owner, 'دانه قهوه')).toBe(coffee0);

    // send, and send again (network retry): consumed exactly once
    await cashier.post(`/api/orders/${oid}/send`).expect(200);
    await cashier.post(`/api/orders/${oid}/send`).expect(200);
    await cashier.post(`/api/order-lines/${l1.body.line.id}/transition`).send({ action: 'send' }).expect(200);
    expect(await stock(owner, 'دانه قهوه')).toBeCloseTo(coffee0 - 36, 3);
    expect(await stock(owner, 'شیر')).toBeCloseTo(milk0 - 400, 3);
    const rows = await pool.query("SELECT count(*)::int AS n FROM stock_movements WHERE source_id = $1 AND kind = 'consumption'", [l1.body.line.id]);
    expect(rows.rows[0].n).toBe(0); // app role can't see rows without a tenant: RLS fails closed

    // kitchen sees the lines and works them
    const board = (await kitchen.get('/api/kitchen/lines').expect(200)).body;
    const mine = board.filter((l: any) => l.orderId === oid);
    expect(mine).toHaveLength(2);
    for (const l of mine) {
      await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'prepare' }).expect(200);
      await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'ready' }).expect(200);
    }
    order = (await cashier.get(`/api/orders/${oid}`)).body;
    expect(order.phase).toBe('ready');

    // discount: cashier max 10%, needs the current version
    await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 20, expectedVersion: order.version }).expect(403);
    const d = await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 10, expectedVersion: order.version }).expect(200);
    expect(d.body.total).toBe(477000); // 530000 less 10%
    await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 5, expectedVersion: order.version }).expect(409); // stale

    // close the amount the customer was shown, not whatever it became
    await cashier.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: 1 }).expect(409);
    const closed = await cashier.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: d.body.total }).expect(200);
    expect(closed.body.status).toBe('closed');
    await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') }).expect(409);

    // owner reprices the latte afterwards: the closed bill does not move
    await owner.patch(`/api/menu/items/${item('لاته')}`).send({ price: 999000 }).expect(200);
    const after = (await cashier.get(`/api/orders/${oid}`)).body;
    expect(after.total).toBe(closed.body.total);
    expect(after.lines.find((l: any) => l.name === 'لاته').price).toBe(170000);

    // audit trail records the sensitive actions
    const audit = (await owner.get('/api/audit').expect(200)).body.map((a: any) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['order.close', 'order.discount', 'item.price_change']));
  });
});
