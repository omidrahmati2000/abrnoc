import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { PASSWORD, appPool, createApp, login, seedTenant } from './helpers';

/** Several cashiers, each with their own account: shared floor data, private history, attributable actions. */
describe('per-staff accountability', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, ana: any, bob: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    owner = await login(app, t.prefix + 'owner');
    const roleId = (await owner.get('/api/roles')).body.find((r: any) => r.key === 'cashier').id;
    for (const n of ['ana', 'bob']) await owner.post('/api/users').send({ username: t.prefix + n, displayName: n, roleId, branchId: t.branches[0].id, password: 'cashier-pass-1' }).expect(201);
    const mk = async (n: string) => { const a = request.agent(app.getHttpServer()); await a.post('/api/auth/login').send({ username: t.prefix + n, password: 'cashier-pass-1' }).expect(200); return a; };
    ana = await mk('ana'); bob = await mk('bob');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;

  async function closedBy(agent: any, name: string) {
    const oid = (await agent.post('/api/orders').send({ tableLabel: name })).body.id;
    const l = (await agent.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') })).body.line;
    await agent.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' }).expect(200);
    const kitchen = await login(app, t.prefix + 'kitchen');
    await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'ready' }).expect(200);
    const total = (await agent.get(`/api/orders/${oid}`)).body.total;
    await agent.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: total }).expect(200);
    return oid as string;
  }

  it('open tables are shared across the floor; closed history is private to whoever handled it', async () => {
    const shared = (await ana.post('/api/orders').send({ tableLabel: 'مشترک' })).body.id;
    expect((await bob.get('/api/orders?status=open')).body.some((o: any) => o.id === shared)).toBe(true);      // bob can continue ana's table
    await bob.post(`/api/orders/${shared}/lines`).send({ menuItemId: item('دوغ') }).expect(201);
    const anaOrder = await closedBy(ana, 'a1');
    expect((await ana.get('/api/orders?status=closed')).body.some((o: any) => o.id === anaOrder)).toBe(true);
    expect((await bob.get('/api/orders?status=closed')).body.some((o: any) => o.id === anaOrder)).toBe(false); // not bob's data
    await bob.get(`/api/orders/${anaOrder}`).expect(404);
    expect((await owner.get('/api/orders?status=closed').set('x-branch-id', t.branches[0].id)).body.some((o: any) => o.id === anaOrder)).toBe(true); // manager sees all
    const detail = (await owner.get(`/api/orders/${anaOrder}`)).body;
    expect(detail.closedByName).toBe('ana'); expect(detail.createdByName).toBe('ana');
  });

  it('each cashier gets their own sales report; the manager gets the per-staff comparison; cashiers cannot see it', async () => {
    await closedBy(bob, 'b1'); await closedBy(bob, 'b2');
    const mineAna = (await ana.get('/api/reports/me')).body.totals, mineBob = (await bob.get('/api/reports/me')).body.totals;
    expect(mineAna.orders).toBe(1); expect(mineBob.orders).toBe(2);
    expect(mineBob.revenue).toBe(2 * 60000);
    const staff = (await owner.get('/api/reports/staff').set('x-branch-id', t.branches[0].id)).body;
    expect(staff.find((s: any) => s.name === 'bob').orders).toBe(2);
    expect(staff.find((s: any) => s.name === 'ana').orders).toBe(1);
    await ana.get('/api/reports/staff').expect(403);
    await ana.get('/api/reports/summary').expect(403);
  });

  it('shared data stays shared: any cashier can switch item availability, none can change prices', async () => {
    await ana.put(`/api/menu/branch-items/${item('نوشابه')}`).send({ available: false }).expect(200);
    const seenByBob = (await bob.get('/api/menu')).body.items.find((i: any) => i.id === item('نوشابه'));
    expect(seenByBob.available).toBe(false);                                                                    // bob sees ana's change
    const oid = (await bob.post('/api/orders').send({})).body.id;
    await bob.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('نوشابه') }).expect(409);                // and can't sell it
    await ana.put(`/api/menu/branch-items/${item('نوشابه')}`).send({ available: true }).expect(200);
    await ana.put(`/api/menu/branch-items/${item('نوشابه')}`).send({ price: 1 }).expect(403);                   // price is not theirs
    await ana.patch(`/api/menu/items/${item('نوشابه')}`).send({ active: false }).expect(403);
    expect(PASSWORD).toBeTruthy();
  });

  it('every sensitive action is attributable to the person who did it', async () => {
    const audit = (await owner.get('/api/audit?limit=100')).body;
    const closes = audit.filter((a: any) => a.action === 'order.close').map((a: any) => a.by);
    expect(closes).toEqual(expect.arrayContaining(['ana', 'bob']));
  });

  it('branches are listed in a stable creation order (the owner\'s default branch must not change between environments)', async () => {
    const T = await seedTenant(pool, ['اول', 'دوم', 'سوم']);
    const o = await login(app, T.prefix + 'owner');
    for (let i = 0; i < 3; i++) expect((await o.get('/api/auth/me')).body.branches.map((b: any) => b.name)).toEqual(['اول', 'دوم', 'سوم']);
  });
});
