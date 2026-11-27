import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Several people touching the same order at once: nothing lost, nothing doubled, conflicts are loud. */
describe('concurrency on one order', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  let cashier: any, cashierB: any, kitchen: any, owner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    cashier = await login(app, t.prefix + 'cashier'); kitchen = await login(app, t.prefix + 'kitchen'); owner = await login(app, t.prefix + 'owner');
    cashierB = await login(app, t.prefix + 'cashier');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  let seq = 0; // one open tab per table is enforced, so every test order gets its own table label
  const newOrder = async () => (await cashier.post('/api/orders').send({ tableLabel: `T${++seq}` }).expect(201)).body.id as string;
  const consumptionRows = async (lineId: string) => {
    // read the ledger through the tenant-scoped API path: movements endpoint (owner)
    const h = (await owner.get('/api/stock/movements?limit=500').set('x-branch-id', t.branches[0].id)).body;
    return h.filter((m: any) => m.kind === 'consumption').length;
  };

  it('keeps every line when many staff add items simultaneously', async () => {
    const oid = await newOrder();
    const names = ['چای', 'دوغ', 'نوشابه', 'لاته', 'اسپرسو', 'کاپوچینو', 'سالاد شیرازی', 'فرنی'];
    const rs = await Promise.all(names.map((n, i) => (i % 2 ? cashier : cashierB).post(`/api/orders/${oid}/lines`).send({ menuItemId: item(n), clientKey: `k-${oid}-${i}` })));
    expect(rs.map((r) => r.status)).toEqual(names.map(() => 201));
    const o = (await cashier.get(`/api/orders/${oid}`)).body;
    expect(o.lines).toHaveLength(names.length);
  });

  it('a double-tapped add (same client key) creates one line', async () => {
    const oid = await newOrder();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای'), clientKey: 'same-key-' + oid })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect((await cashier.get(`/api/orders/${oid}`)).body.lines).toHaveLength(1);
  });

  it('simultaneous sends of one line consume stock exactly once', async () => {
    const oid = await newOrder();
    const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('لاته'), qty: 3 })).body.line;
    const before = (await owner.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((i: any) => i.name === 'دانه قهوه').balance;
    const rs = await Promise.all(Array.from({ length: 6 }, () => cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' })));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(rs.filter((r) => !r.body.noop)).toHaveLength(1);
    const after = (await owner.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((i: any) => i.name === 'دانه قهوه').balance;
    expect(before - after).toBeCloseTo(54, 3); // 3 lattes x 18g, once
  });

  it('two cashiers discounting from the same screen: one wins, one gets a loud conflict', async () => {
    const oid = await newOrder();
    await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') });
    const v = (await cashier.get(`/api/orders/${oid}`)).body.version;
    const [a, b] = await Promise.all([
      cashier.post(`/api/orders/${oid}/discount`).send({ percent: 5, expectedVersion: v }),
      cashierB.post(`/api/orders/${oid}/discount`).send({ percent: 10, expectedVersion: v }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('version_conflict');
    expect(loser.body.current.version).toBe(v + 1);
  });

  it('kitchen and waiter touching different lines never conflict; cancelling a started line is refused for cashier', async () => {
    const oid = await newOrder();
    const burger = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('برگر مخصوص نارنج') })).body.line;
    await cashier.post(`/api/order-lines/${burger.id}/transition`).send({ action: 'send' }).expect(200);
    const [prep, add] = await Promise.all([
      kitchen.post(`/api/order-lines/${burger.id}/transition`).send({ action: 'prepare' }),
      cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('کاپوچینو') }),
    ]);
    expect([prep.status, add.status]).toEqual([200, 201]);
    await cashier.post(`/api/order-lines/${burger.id}/transition`).send({ action: 'cancel' }).expect(403);
    await owner.post(`/api/order-lines/${burger.id}/transition`).send({ action: 'cancel' }).expect(409); // reason required
    await owner.post(`/api/order-lines/${burger.id}/transition`).send({ action: 'cancel', reason: 'سوخته' }).expect(200);
  });

  it('cancelling an unstarted sent line returns exactly what it consumed', async () => {
    const oid = await newOrder();
    const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('لاته'), qty: 2 })).body.line;
    const bal = async () => (await owner.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((i: any) => i.name === 'شیر').balance;
    const b0 = await bal();
    await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' }).expect(200);
    expect(await bal()).toBeCloseTo(b0 - 400, 3);
    await Promise.all([1, 2, 3].map(() => cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'cancel' }).expect(200)));
    expect(await bal()).toBeCloseTo(b0, 3); // refunded once, not three times
  });

  it('close racing an add: the bill closed is always the bill that was shown', async () => {
    for (let i = 0; i < 8; i++) {
      const oid = await newOrder();
      const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') })).body.line;
      await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' });
      await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'ready' });
      const shown = (await cashier.get(`/api/orders/${oid}`)).body.total;
      const [close, add] = await Promise.all([
        cashier.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: shown }),
        cashierB.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('دوغ') }),
      ]);
      const final = (await cashier.get(`/api/orders/${oid}`)).body;
      if (close.status === 200) { expect(add.status).toBe(409); expect(final.total).toBe(shown); }
      else { expect(close.status).toBe(409); expect(add.status).toBe(201); expect(final.status).toBe('open'); }
    }
  });
});
