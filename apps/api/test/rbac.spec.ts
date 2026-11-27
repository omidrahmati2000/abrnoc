import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { PASSWORD, appPool, createApp, login, seedTenant } from './helpers';

/** Permission-based access control: custom roles, escalation guard, immediate effect, tenant isolation. */
describe('RBAC', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, roles: any[];
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); roles = (await owner.get('/api/roles')).body;
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const roleKey = (k: string) => roles.find((r) => r.key === k);

  it('system roles come seeded; owner always holds the whole catalog and is locked', async () => {
    const catalog = (await owner.get('/api/permissions')).body.map((p: any) => p.code);
    expect(roles.map((r) => r.key)).toEqual(expect.arrayContaining(['owner', 'cashier', 'kitchen', 'storekeeper']));
    expect(roleKey('owner').permissions).toEqual(catalog.slice().sort());
    expect(roleKey('owner').locked).toBe(true);
    await owner.patch(`/api/roles/${roleKey('owner').id}`).send({ permissions: ['menu.view'] }).expect(403);
    await owner.delete(`/api/roles/${roleKey('cashier').id}`).expect(403);          // system roles cannot be deleted
  });

  it('a custom role works end to end: a "floor manager" who can discount without a cap but cannot touch staff or menu', async () => {
    const created = await owner.post('/api/roles').send({ name: 'مدیر سالن', permissions: ['menu.view', 'order.view', 'order.create', 'order.edit', 'order.send', 'order.discount', 'order.discount.unlimited', 'order.close', 'order.cancel', 'order.cancel.started', 'report.view'], requiresBranch: true }).expect(201);
    await owner.post('/api/users').send({ username: A.prefix + 'floor', displayName: 'مدیر سالن', roleId: created.body.id, branchId: A.branches[0].id, password: 'floor-pass-123' }).expect(201);
    const floor = request.agent(app.getHttpServer());
    await floor.post('/api/auth/login').send({ username: A.prefix + 'floor', password: 'floor-pass-123' }).expect(200);
    const me = (await floor.get('/api/auth/me')).body.user;
    expect(me.role).toMatch(/^custom_/); expect(me.permissions).toContain('order.discount.unlimited');
    const oid = (await floor.post('/api/orders').send({})).body.id;
    await floor.post(`/api/orders/${oid}/lines`).send({ menuItemId: A.items[0].id }).expect(201);
    const v = (await floor.get(`/api/orders/${oid}`)).body.version;
    await floor.post(`/api/orders/${oid}/discount`).send({ percent: 50, expectedVersion: v }).expect(200); // cashier cap is 10; this role has no cap
    await floor.get('/api/users').expect(403);
    await floor.patch(`/api/menu/items/${A.items[0].id}`).send({ price: 1 }).expect(403);
    await floor.get('/api/audit').expect(403);
    await floor.get('/api/reports/summary').set('x-branch-id', A.branches[0].id).expect(200);
  });

  it('permission edits apply on the very next request (no re-login)', async () => {
    const cashierId = roleKey('cashier').id, perms: string[] = roleKey('cashier').permissions;
    const cashier = await login(app, A.prefix + 'cashier');
    await cashier.post('/api/orders').send({}).expect(201);
    await owner.patch(`/api/roles/${cashierId}`).send({ permissions: perms.filter((p) => p !== 'order.create') }).expect(200);
    await cashier.post('/api/orders').send({}).expect(403);
    await owner.patch(`/api/roles/${cashierId}`).send({ permissions: perms }).expect(200);
    await cashier.post('/api/orders').send({}).expect(201);
  });

  it('privilege escalation is blocked: nobody grants or assigns what they do not hold', async () => {
    const hr = (await owner.post('/api/roles').send({ name: 'مسئول پرسنل', permissions: ['staff.view', 'staff.manage', 'role.manage', 'menu.view'] }).expect(201)).body.id;
    await owner.post('/api/users').send({ username: A.prefix + 'hr', displayName: 'مسئول پرسنل', roleId: hr, branchId: null, password: 'hr-pass-12345' }).expect(201);
    const h = request.agent(app.getHttpServer());
    await h.post('/api/auth/login').send({ username: A.prefix + 'hr', password: 'hr-pass-12345' }).expect(200);
    await h.post('/api/roles').send({ name: 'ابرمدیر', permissions: ['report.view'] }).expect(403);                 // does not hold report.view
    await h.post('/api/roles').send({ name: 'کوچک', permissions: ['menu.view'] }).expect(201);                      // may grant what it holds
    const ownerRole = roleKey('owner').id;
    await h.post('/api/users').send({ username: A.prefix + 'sneaky', displayName: 'نفوذی', roleId: ownerRole, branchId: null, password: 'sneaky-pass-1' }).expect(403); // cannot mint an owner
    const self = (await h.get('/api/auth/me')).body.user.id;
    await h.patch(`/api/users/${self}`).send({ roleId: ownerRole }).expect(403);                                        // cannot promote self
    await h.patch(`/api/roles/${hr}`).send({ permissions: ['staff.view', 'staff.manage', 'role.manage', 'menu.view', 'order.close'] }).expect(403); // cannot add to own role
  });

  it('deleting a role is blocked while people hold it; unknown permissions are rejected', async () => {
    const id = (await owner.post('/api/roles').send({ name: 'موقت', permissions: ['menu.view'] })).body.id;
    await owner.post('/api/users').send({ username: A.prefix + 'tmp', displayName: 'موقت', roleId: id, branchId: null, password: 'tmp-pass-12345' }).expect(201);
    await owner.delete(`/api/roles/${id}`).expect(409);
    await owner.post('/api/roles').send({ name: 'بد', permissions: ['made.up'] }).expect(400);
    await owner.post('/api/roles').send({ name: 'بد۲', permissions: ['made.permission'] }).expect(400);
  });

  it('roles are tenant-scoped: B cannot see, edit, delete or assign A roles', async () => {
    const bOwner = await login(app, B.prefix + 'owner');
    const aRole = roleKey('cashier').id;
    expect((await bOwner.get('/api/roles')).body.some((r: any) => r.id === aRole)).toBe(false);
    await bOwner.patch(`/api/roles/${aRole}`).send({ permissions: [] }).expect(404);
    await bOwner.delete(`/api/roles/${aRole}`).expect(404);
    await bOwner.post('/api/users').send({ username: B.prefix + 'x', displayName: 'نفوذی', roleId: aRole, branchId: B.branches[0].id, password: 'cross-tenant-1' }).expect(404);
  });

  it('a route nobody declared permissions for stays closed; sign-in still needed for self-service', async () => {
    await request(app.getHttpServer()).post('/api/auth/password').send({ current: 'x', next: 'yyyyyyyy' }).expect(401);
    expect(PASSWORD).toBeTruthy();
  });
});
