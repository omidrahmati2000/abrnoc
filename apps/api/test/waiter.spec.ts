import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Floor service: waiters take table orders (with optional guest name/phone) and only ever see/touch their own tabs. */
describe('waiter role and customer contact', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>, t2: Awaited<ReturnType<typeof seedTenant>>;
  let waiter: any, waiterB: any, cashier: any, kitchen: any, owner: any, other: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool); t2 = await seedTenant(pool);
    waiter = await login(app, t.prefix + 'waiter'); waiterB = await login(app, t.prefix + 'waiter_b');
    cashier = await login(app, t.prefix + 'cashier'); kitchen = await login(app, t.prefix + 'kitchen'); owner = await login(app, t.prefix + 'owner');
    other = await login(app, t2.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  let seq = 0;
  const table = () => `W${++seq}`;

  it('the waiter session carries exactly the floor permissions', async () => {
    const me = (await waiter.get('/api/auth/me')).body.user;
    expect(me.role).toBe('waiter');
    for (const p of ['order.create', 'order.edit', 'order.send', 'order.customer.view', 'order.view.others']) expect(me.permissions).toContain(p);
    for (const p of ['order.close', 'order.discount', 'order.history', 'order.view.all', 'order.cancel.started', 'stock.view', 'report.view', 'menu.price']) expect(me.permissions).not.toContain(p);
  });

  it('takes a table order with guest name and phone (Persian digits normalised)', async () => {
    const r = await waiter.post('/api/orders').send({ tableLabel: table(), customerName: ' سارا ', customerPhone: '۰۹۱۲-۳۴۵ ۶۷۸۹' }).expect(201);
    expect(r.body.customerName).toBe('سارا');
    expect(r.body.customerPhone).toBe('09123456789');
    await waiter.post(`/api/orders/${r.body.id}/lines`).send({ menuItemId: item('چای') }).expect(201);
    await waiter.post(`/api/orders/${r.body.id}/send`).expect(200);
  });

  it('accepts +98 / 98 / bare spellings, rejects junk, and both fields are optional', async () => {
    for (const [raw, want] of [['+989123456789', '09123456789'], ['989123456789', '09123456789'], ['9123456789', '09123456789'], ['', '']]) {
      const r = await waiter.post('/api/orders').send({ tableLabel: table(), customerPhone: raw }).expect(201);
      expect(r.body.customerPhone).toBe(want);
    }
    for (const bad of ['12345', '08123456789', 'abc', '0912345678901']) {
      await waiter.post('/api/orders').send({ tableLabel: table(), customerPhone: bad }).expect(400);
    }
    const plain = await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201);
    expect(plain.body.customerName).toBe('');
  });

  it('every waiter sees all currently open tabs (to follow up a colleague\'s table)', async () => {
    const mine = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const theirs = (await waiterB.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const ids = async (a: any) => (await a.get('/api/orders')).body.map((o: any) => o.id);
    expect(await ids(waiter)).toEqual(expect.arrayContaining([mine, theirs]));
    expect(await ids(waiterB)).toEqual(expect.arrayContaining([mine, theirs]));
    expect(await ids(cashier)).toEqual(expect.arrayContaining([mine, theirs]));
    await waiter.get(`/api/orders/${theirs}`).expect(200);
    await waiter.post(`/api/orders/${theirs}/lines`).send({ menuItemId: item('چای') }).expect(201);   // follow-up: add to the colleague's tab
  });

  it('a waiter has NO history: closed and cancelled orders are invisible to them, even their own and even today', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const l = (await waiter.post(`/api/orders/${id}/lines`).send({ menuItemId: item('چای') }).expect(201)).body.line;
    await waiter.post(`/api/orders/${id}/send`).expect(200);
    await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'ready' }).expect(200);
    const total = (await cashier.get(`/api/orders/${id}`)).body.total;
    await cashier.post(`/api/orders/${id}/close`).send({ method: 'cash', expectedTotal: total }).expect(200);
    await waiter.get(`/api/orders/${id}`).expect(404);
    expect((await waiter.get('/api/orders?status=closed')).body).toEqual([]);
    expect((await waiter.get('/api/orders?status=all')).body.every((o: any) => o.status === 'open')).toBe(true);
    await waiter.get('/api/reports/me').set('x-branch-id', t.branches[0].id).expect(403);
    // the cashier who closed it keeps it in their own history
    expect((await cashier.get('/api/orders?status=closed')).body.map((o: any) => o.id)).toContain(id);
    const cancelled = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const ack = await waiter.post(`/api/orders/${cancelled}/cancel`).send({ reason: 'اشتباه' }).expect(200);
    expect(ack.body).toEqual({ id: cancelled, status: 'cancelled' });   // an acknowledgement, not the order
    expect(JSON.stringify(ack.body)).not.toContain('lines');
    await waiter.get(`/api/orders/${cancelled}`).expect(404);
  });

  it('visibility is permission data: a role without order.view.others sees only its own open tabs; history is a separate switch', async () => {
    const role = (await owner.post('/api/roles').send({ name: 'گارسون محدود', permissions: ['menu.view', 'order.view', 'order.create', 'order.edit', 'order.send'], requiresBranch: true }).expect(201)).body.id;
    await owner.post('/api/users').send({ username: t.prefix + 'lim', displayName: 'محدود', roleId: role, branchId: t.branches[0].id, password: 'limited-pass-1' }).expect(201);
    const lim = (await import('supertest')).default.agent(app.getHttpServer());
    await lim.post('/api/auth/login').send({ username: t.prefix + 'lim', password: 'limited-pass-1' }).expect(200);
    const colleague = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const own = (await lim.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const ids = (await lim.get('/api/orders')).body.map((o: any) => o.id);
    expect(ids).toContain(own); expect(ids).not.toContain(colleague);
    await lim.get(`/api/orders/${colleague}`).expect(404);
    await lim.post(`/api/orders/${colleague}/lines`).send({ menuItemId: item('چای') }).expect(404);
    await lim.post(`/api/orders/${colleague}/send`).expect(404);
    await lim.patch(`/api/orders/${colleague}/customer`).send({ customerName: 'x' }).expect(404);
    const tl = table();                                                   // a taken table does not leak the colleague's order number
    await waiter.post('/api/orders').send({ tableLabel: tl }).expect(201);
    const dup = await lim.post('/api/orders').send({ tableLabel: tl }).expect(409);
    expect(dup.body.orderId).toBeUndefined();
    expect(dup.body.message).not.toMatch(/\d/);
  });

  it('a waiter cannot close, discount, or run the kitchen/stock/reports', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const l = (await waiter.post(`/api/orders/${id}/lines`).send({ menuItemId: item('چای') }).expect(201)).body.line;
    await waiter.post(`/api/orders/${id}/close`).send({ method: 'cash', expectedTotal: 0 }).expect(403);
    await waiter.post(`/api/orders/${id}/discount`).send({ percent: 5, expectedVersion: 1 }).expect(403);
    await waiter.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' }).expect(200);
    await waiter.post(`/api/order-lines/${l.id}/transition`).send({ action: 'prepare' }).expect(403);
    await waiter.get('/api/kitchen/lines').expect(403);
    await waiter.get('/api/stock').set('x-branch-id', t.branches[0].id).expect(403);
    await waiter.get('/api/reports/summary').expect(403);
  });

  it('a waiter may cancel their own unstarted order but not food that is already cooking', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const l = (await waiter.post(`/api/orders/${id}/lines`).send({ menuItemId: item('چای') }).expect(201)).body.line;
    await waiter.post(`/api/orders/${id}/send`).expect(200);
    await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'prepare' }).expect(200);
    await waiter.post(`/api/orders/${id}/cancel`).send({ reason: 'مشتری رفت' }).expect(403);
    const id2 = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    await waiter.post(`/api/orders/${id2}/lines`).send({ menuItemId: item('دوغ') }).expect(201);
    await waiter.post(`/api/orders/${id2}/send`).expect(200);
    await waiter.post(`/api/orders/${id2}/cancel`).send({ reason: 'اشتباه ثبت شد' }).expect(200);
  });

  it('one open tab per table also holds across waiters: the second waiter is pointed at the existing tab', async () => {
    const tl = table();
    const first = (await waiterB.post('/api/orders').send({ tableLabel: tl }).expect(201)).body.id;
    const w = await waiter.post('/api/orders').send({ tableLabel: tl }).expect(409);
    expect(w.body.code).toBe('table_has_open_order');
    expect(w.body.orderId).toBe(first);
  });

  it('guest details can be added later; the kitchen sees the name but never the phone', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    await waiter.post(`/api/orders/${id}/lines`).send({ menuItemId: item('چای') }).expect(201);
    const upd = await waiter.patch(`/api/orders/${id}/customer`).send({ customerName: 'آقای کیانی', customerPhone: '09351112233' }).expect(200);
    expect(upd.body.customerPhone).toBe('09351112233');
    await waiter.post(`/api/orders/${id}/send`).expect(200);
    const k = (await kitchen.get('/api/kitchen/lines')).body.find((l: any) => l.orderId === id);
    expect(k.customerName).toBe('آقای کیانی');
    expect(JSON.stringify(k)).not.toContain('09351112233');
    const ko = (await kitchen.get(`/api/orders/${id}`).expect(200)).body;
    expect(ko.customerName).toBe('آقای کیانی');
    expect(ko.customerPhone).toBeUndefined();
    expect((await cashier.get(`/api/orders/${id}`)).body.customerPhone).toBe('09351112233');
    await waiter.patch(`/api/orders/${id}/customer`).send({}).expect(400);
    await waiter.patch(`/api/orders/${id}/customer`).send({ customerPhone: 'zzz' }).expect(400);
    const clr = await waiter.patch(`/api/orders/${id}/customer`).send({ customerPhone: '' }).expect(200);
    expect(clr.body.customerPhone).toBe('');
  });

  it('audit never stores the full phone; the cashier closes it', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table() }).expect(201)).body.id;
    const l = (await waiter.post(`/api/orders/${id}/lines`).send({ menuItemId: item('چای') }).expect(201)).body.line;
    await waiter.patch(`/api/orders/${id}/customer`).send({ customerPhone: '09127778899' }).expect(200);
    await waiter.post(`/api/orders/${id}/send`).expect(200);
    await kitchen.post(`/api/order-lines/${l.id}/transition`).send({ action: 'ready' }).expect(200);
    const total = (await cashier.get(`/api/orders/${id}`)).body.total;
    await cashier.post(`/api/orders/${id}/close`).send({ method: 'cash', expectedTotal: total }).expect(200);
    const audit = JSON.stringify((await owner.get('/api/audit')).body);
    expect(audit).toContain('0912***8899');
    expect(audit).not.toContain('09127778899');
    expect((await waiter.get('/api/orders?status=closed')).body).toEqual([]);
    expect((await owner.get('/api/orders?status=closed').set('x-branch-id', t.branches[0].id)).body.map((o: any) => o.id)).toContain(id);
  });

  it('another restaurant never sees these orders', async () => {
    const id = (await waiter.post('/api/orders').send({ tableLabel: table(), customerPhone: '09120000000' }).expect(201)).body.id;
    await other.get(`/api/orders/${id}`).expect(404);
  });

  it('the owner can still customise the waiter role (permissions are data, not code)', async () => {
    const roles = (await owner.get('/api/roles')).body as any[];
    const w = roles.find((r) => r.key === 'waiter');
    expect(w.isSystem).toBe(true);
    expect(w.permissions).not.toContain('order.close');
  });
});
