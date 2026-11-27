import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Regression tests for the issues an independent review (Codex) raised against the MVP. */
describe('review hardening', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, cashier: any, cashierB: any, kitchen: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    owner = await login(app, t.prefix + 'owner'); cashier = await login(app, t.prefix + 'cashier'); cashierB = await login(app, t.prefix + 'cashier'); kitchen = await login(app, t.prefix + 'kitchen');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  let k = 0;
  const order = async (agent = cashier) => (await agent.post('/api/orders').send({ tableLabel: `H${++k}` }).expect(201)).body.id as string;
  const tenantSetting = async (sql: string) => { const c = await pool.connect(); try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]); await c.query(sql); await c.query('COMMIT'); } finally { c.release(); } };

  it('a staff manager cannot take over, reset or deactivate someone more privileged (owner)', async () => {
    const roles = (await owner.get('/api/roles')).body;
    const hrRole = (await owner.post('/api/roles').send({ name: 'مسئول پرسنل', permissions: ['staff.view', 'staff.manage', 'menu.view'] }).expect(201)).body.id;
    await owner.post('/api/users').send({ username: t.prefix + 'hr', displayName: 'HR', roleId: hrRole, branchId: null, password: 'hr-pass-12345' }).expect(201);
    const hr = request.agent(app.getHttpServer());
    await hr.post('/api/auth/login').send({ username: t.prefix + 'hr', password: 'hr-pass-12345' }).expect(200);
    // a dedicated cashier account for the reset (resetting the shared fixtures would sign them out of later tests)
    const cashRole = roles.find((r: any) => r.key === 'cashier').id;
    await owner.post('/api/users').send({ username: t.prefix + 'victim', displayName: 'Victim', roleId: cashRole, branchId: t.branches[0].id, password: 'victim-pass-123' }).expect(201);
    const users = (await hr.get('/api/users')).body;
    const ownerId = users.find((u: any) => u.role === 'owner').id, cashierId = users.find((u: any) => u.username === t.prefix + 'victim').id;
    await hr.post(`/api/users/${ownerId}/password`).send({ password: 'takeover-pass-1' }).expect(403);
    await hr.patch(`/api/users/${ownerId}`).send({ active: false }).expect(403);
    await hr.patch(`/api/users/${ownerId}`).send({ displayName: 'hacked' }).expect(403);
    await request(app.getHttpServer()).post('/api/auth/login').send({ username: t.prefix + 'owner', password: 'takeover-pass-1' }).expect(401);
    // ...but routine staff management works: HR can reset an operational account (audited)...
    await hr.post(`/api/users/${cashierId}/password`).send({ password: 'new-cashier-pass' }).expect(200);
    // ...yet cannot touch someone holding admin permissions HR lacks, nor mint/assign roles beyond its own
    const roleAdmin = (await owner.post('/api/roles').send({ name: 'ادمین نقش', permissions: ['staff.view', 'role.manage'] }).expect(201)).body.id;
    await owner.post('/api/users').send({ username: t.prefix + 'roleadmin', displayName: 'RAdmin', roleId: roleAdmin, branchId: null, password: 'ra-pass-12345' }).expect(201);
    const raId = (await owner.get('/api/users')).body.find((u: any) => u.username === t.prefix + 'roleadmin').id;
    await hr.post(`/api/users/${raId}/password`).send({ password: 'takeover-pass-2' }).expect(403);
    await hr.post('/api/users').send({ username: t.prefix + 'x1', displayName: 'XY', roleId: roles.find((r: any) => r.key === 'cashier').id, branchId: t.branches[0].id, password: 'x-pass-1234567' }).expect(403); // can't assign a role whose permissions exceed its own
    const audit = (await owner.get('/api/audit?limit=100')).body.map((a: any) => a.action);
    expect(audit).toContain('user.password_reset');
  });

  it('closing a bill cannot interleave with a quantity edit or cancellation of one of its lines', async () => {
    for (let i = 0; i < 8; i++) {
      const oid = await order();
      const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') })).body.line;
      const shown = (await cashier.get(`/api/orders/${oid}`)).body;
      // line is still 'new' so it can be edited; close would refuse unless ready -> use owner force to reach the race
      const [close, edit] = await Promise.all([
        owner.post(`/api/orders/${oid}/close`).send({ method: 'cash', expectedTotal: shown.total, force: true }).set('x-branch-id', t.branches[0].id),
        cashierB.patch(`/api/order-lines/${l.id}`).send({ qty: 3, expectedVersion: l.version }),
      ]);
      const final = (await owner.get(`/api/orders/${oid}`)).body;
      if (close.status === 200) { expect(edit.status).toBe(409); expect(final.lines[0].qty).toBe(1); expect(final.total).toBe(shown.total); }
      else { expect(close.status).toBe(409); expect(edit.status).toBe(200); expect(final.status).toBe('open'); }
    }
  });

  it('"block negative stock" holds under concurrent sends (only what is in stock can be sold)', async () => {
    await tenantSetting('UPDATE tenant_settings SET allow_negative_stock = false');
    const ing = (await owner.post('/api/ingredients').send({ name: 'ماده آزمون ' + t.prefix, unit: 'g', parLevel: 0 }).expect(201)).body.id;
    await owner.put(`/api/menu/items/${item('چای')}/recipe`).send({ lines: [{ ingredientId: ing, qty: 60 }] }).expect(200);
    await owner.post('/api/stock/movements').set('x-branch-id', t.branches[0].id).send({ ingredientId: ing, kind: 'receipt', qty: 100 }).expect(201);
    const lines: string[] = [];
    for (let i = 0; i < 5; i++) { const oid = await order(); lines.push((await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item('چای') })).body.line.id); }
    const rs = await Promise.all(lines.map((id, i) => (i % 2 ? cashier : cashierB).post(`/api/order-lines/${id}/transition`).send({ action: 'send' })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);                    // 100 g covers exactly one 60 g tea
    expect(rs.filter((r) => r.status === 409 && r.body.code === 'insufficient_stock')).toHaveLength(4);
    const bal = (await owner.get('/api/stock').set('x-branch-id', t.branches[0].id)).body.find((r: any) => r.id === ing).balance;
    expect(bal).toBe(40);                                                          // never negative
    await tenantSetting('UPDATE tenant_settings SET allow_negative_stock = true');
  });

  it('one open tab per table: a second create returns the existing order; blank/takeaway are unaffected', async () => {
    const first = (await cashier.post('/api/orders').send({ tableLabel: 'میز-۹' }).expect(201)).body;
    const dup = await cashierB.post('/api/orders').send({ tableLabel: 'میز-۹' });
    expect(dup.status).toBe(409); expect(dup.body.code).toBe('table_has_open_order'); expect(dup.body.orderId).toBe(first.id);
    await cashier.post('/api/orders').send({ tableLabel: '' }).expect(201); await cashier.post('/api/orders').send({ tableLabel: '' }).expect(201);
    await cashier.post('/api/orders').send({ service: 'takeaway' }).expect(201);
    await cashier.post(`/api/orders/${first.id}/cancel`).send({ reason: 'تست' }).expect(200);
    await cashier.post('/api/orders').send({ tableLabel: 'میز-۹' }).expect(201);   // free again once the tab is closed/cancelled
  });

  it('a reused idempotency key cannot return a line of a different order', async () => {
    const a = await order(), b = await order();
    await cashier.post(`/api/orders/${a}/lines`).send({ menuItemId: item('دوغ'), clientKey: 'shared-key-0001' }).expect(201);
    const r = await cashier.post(`/api/orders/${b}/lines`).send({ menuItemId: item('دوغ'), clientKey: 'shared-key-0001' });
    expect(r.status).toBe(409); expect(r.body.code).toBe('client_key_reused');
  });

  it('cancelling a whole order while its lines are being worked never deadlocks or corrupts', async () => {
    for (let i = 0; i < 10; i++) {
      const oid = await order();
      const lines = [];
      for (const n of ['چای', 'دوغ']) lines.push((await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item(n) })).body.line.id);
      const rs = await Promise.all([
        cashierB.post(`/api/orders/${oid}/cancel`).send({ reason: 'تست' }),
        cashier.post(`/api/order-lines/${lines[0]}/transition`).send({ action: 'send' }),
        cashierB.patch(`/api/order-lines/${lines[1]}`).send({ qty: 2, expectedVersion: 1 }),
        owner.post(`/api/order-lines/${lines[1]}/transition`).send({ action: 'cancel' }),
      ]);
      expect(rs.every((r) => r.status < 500)).toBe(true);                       // no 500s (a deadlock would surface as one)
      const final = (await owner.get(`/api/orders/${oid}`)).body;
      expect(['open', 'cancelled']).toContain(final.status);
      if (final.status === 'cancelled') expect(final.lines.every((l: any) => l.status === 'cancelled')).toBe(true);
    }
  });

  it('simultaneous creates for one table yield exactly one open order', async () => {
    const label = 'میز-همزمان';
    const rs = await Promise.all([cashier, cashierB, cashier, cashierB, cashier].map((a) => a.post('/api/orders').send({ tableLabel: label })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409 && r.body.code === 'table_has_open_order')).toHaveLength(4);
  });

  it('many orders that share ingredients can be sent at the same time (and double-tapped) without deadlocks', async () => {
    const names = ['چای', 'لاته', 'کاپوچینو', 'دوغ', 'نوشابه', 'فرنی'];
    for (let round = 0; round < 4; round++) {
      const orders = await Promise.all(names.map((_, i) => order(i % 2 ? cashier : cashierB)));
      await Promise.all(orders.map(async (oid, i) => {
        for (const n of [names[i], names[(i + 1) % names.length], names[(i + 2) % names.length]]) await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: item(n) }).expect(201);
      }));
      const rs = await Promise.all(orders.flatMap((oid) => [cashier.post(`/api/orders/${oid}/send`), cashierB.post(`/api/orders/${oid}/send`)])); // each table sent twice, all at once
      expect(rs.every((r) => r.status === 200)).toBe(true);                       // a deadlock would surface as a 500
      for (const oid of orders) expect((await owner.get(`/api/orders/${oid}`)).body.lines.every((l: any) => l.status === 'sent')).toBe(true);
    }
  });
});
