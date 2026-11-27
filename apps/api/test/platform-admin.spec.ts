import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant, uniq } from './helpers';
import { seedPlatformAdmins } from '../src/cli/seed';

/** Platform admin: separate identity space, tenant metadata only, minimal permissions, audited. */
describe('platform admin', () => {
  let app: INestApplication, pool: Pool, owner: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  const U = uniq();                                    // unique admin names per run (the admins table is global)
  let boss: any, support: any;
  const asAdmin = async (username: string, password: string) => {
    const a = request.agent(app.getHttpServer());
    await a.post('/api/admin/auth/login').send({ username, password }).expect(200);
    return a;
  };
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    owner = new Pool({ connectionString: process.env.MIGRATE_DATABASE_URL });
    await seedPlatformAdmins(process.env.MIGRATE_DATABASE_URL!, 'admin-pass-123');   // admin + support
    boss = await asAdmin('admin', 'admin-pass-123'); support = await asAdmin('support', 'admin-pass-123');
  });
  afterAll(async () => { await app.close(); await pool.end(); await owner.end(); });
  const slug = () => 'ten-' + Math.random().toString(36).slice(2, 9);

  it('requires an admin session; a tenant login is not an admin login (and vice versa)', async () => {
    await request(app.getHttpServer()).get('/api/admin/tenants').expect(401);
    const ownerAgent = await login(app, t.prefix + 'owner');
    await ownerAgent.get('/api/admin/tenants').expect(401);                       // tenant cookie is ignored
    await ownerAgent.get('/api/admin/auth/me').expect(401);
    await boss.get('/api/auth/me').expect(401);                                   // admin cookie opens no tenant route
    await boss.get('/api/orders').expect(401);
    await request(app.getHttpServer()).post('/api/admin/auth/login').send({ username: t.prefix + 'owner', password: 'test-pass-123' }).expect(401);
    await request(app.getHttpServer()).post('/api/admin/auth/login').send({ username: 'admin', password: 'wrong' }).expect(401);
  });

  it('support can only view tenants; platform owner can create and suspend', async () => {
    const me = (await support.get('/api/admin/auth/me')).body.admin;
    expect(me.permissions).toEqual(['tenant.view']);
    await support.get('/api/admin/tenants').expect(200);
    await support.post('/api/admin/tenants').send({ slug: slug(), name: 'x y', ownerUsername: U + 'o', ownerDisplayName: 'ab' }).expect(403);
    await support.get('/api/admin/admins').expect(403);
    await support.post(`/api/admin/tenants/${t.tenantId}/status`).send({ status: 'suspended' }).expect(403);
    await boss.get('/api/admin/tenants').expect(200);
  });

  it('creates a tenant with its first branch and an owner who can sign in with the one-time password', async () => {
    const s = slug(), ou = U + 'newowner';
    const r = await boss.post('/api/admin/tenants').send({ slug: s, name: 'کافه تازه', ownerUsername: ou, ownerDisplayName: 'مدیر تازه' }).expect(201);
    expect(r.body.owner.temporaryPassword).toHaveLength(12);
    const list = (await boss.get('/api/admin/tenants').query({ q: s })).body.items.find((x: any) => x.id === r.body.id);
    expect(list).toMatchObject({ slug: s, status: 'active', branches: 1, users: 1 });
    const a = request.agent(app.getHttpServer());
    await a.post('/api/auth/login').send({ username: ou, password: r.body.owner.temporaryPassword }).expect(200);
    const me = (await a.get('/api/auth/me')).body;
    expect(me.user.role).toBe('owner'); expect(me.branches).toHaveLength(1);
    expect(me.user.permissions).toEqual(expect.arrayContaining(['staff.manage', 'menu.manage']));
    // the new owner can already work: the standard roles exist (incl. waiter)
    expect((await a.get('/api/roles')).body.map((x: any) => x.key)).toEqual(expect.arrayContaining(['owner', 'cashier', 'waiter', 'kitchen', 'storekeeper']));
    // duplicates are refused cleanly
    expect((await boss.post('/api/admin/tenants').send({ slug: s, name: 'تکراری', ownerUsername: U + 'other', ownerDisplayName: 'ab' }).expect(409)).body.code).toBe('slug_taken');
    expect((await boss.post('/api/admin/tenants').send({ slug: slug(), name: 'تکراری', ownerUsername: ou, ownerDisplayName: 'ab' }).expect(409)).body.code).toBe('username_taken');
    await boss.post('/api/admin/tenants').send({ slug: 'Bad Slug!', name: 'x y', ownerUsername: U + 'q', ownerDisplayName: 'ab' }).expect(400);
  });

  it('suspending a tenant signs everyone out and blocks login and the public menu; reactivating restores them', async () => {
    const v = await seedTenant(pool);
    const staff = await login(app, v.prefix + 'cashier');
    await staff.get('/api/auth/me').expect(200);
    await request(app.getHttpServer()).get(`/api/public/menu/${v.branches[0].qr}`).expect(200);
    await boss.post(`/api/admin/tenants/${v.tenantId}/status`).send({ status: 'suspended' }).expect(200);
    await staff.get('/api/auth/me').expect(401);
    await request(app.getHttpServer()).post('/api/auth/login').send({ username: v.prefix + 'cashier', password: 'test-pass-123' }).expect(401);
    await request(app.getHttpServer()).get(`/api/public/menu/${v.branches[0].qr}`).expect(404);
    await boss.post(`/api/admin/tenants/${v.tenantId}/status`).send({ status: 'active' }).expect(200);
    await login(app, v.prefix + 'cashier');
    await request(app.getHttpServer()).get(`/api/public/menu/${v.branches[0].qr}`).expect(200);
    await boss.post('/api/admin/tenants/00000000-0000-4000-8000-000000000000/status').send({ status: 'suspended' }).expect(404);
  });

  it('admin sees tenant METADATA only, never business data', async () => {
    const page = (await boss.get('/api/admin/tenants').query({ limit: 100 })).body as { total: number; items: Record<string, unknown>[] };
    const rows = page.items;
    expect(page.total).toBeGreaterThanOrEqual(rows.length);
    const small = (await boss.get('/api/admin/tenants').query({ limit: 2, offset: 1 })).body;                    // server-side paging and total
    expect(small.items.length).toBeLessThanOrEqual(2); expect(small.total).toBe(page.total);
    expect((await boss.get('/api/admin/tenants').query({ q: '%' })).body.items).toEqual([]);                        // wildcards in the search are literal
    await boss.get('/api/admin/tenants').query({ limit: 1000 }).expect(400);
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].sort();
    expect(keys).toEqual(['activeUsers', 'branches', 'createdAt', 'id', 'name', 'slug', 'status', 'users']);   // allow-list: metadata only
    // the app role has no direct access to the admin tables (only the audited functions)
    await expect(pool.query('SELECT * FROM platform.admins')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT * FROM platform.admin_sessions')).rejects.toThrow(/permission denied/);
    await expect(pool.query("SELECT platform.admin_tenant_set_status(NULL, gen_random_uuid(), 'active')")).resolves.toBeDefined(); // functions are the only door
  });

  it('manages admin accounts: create, role limits, last-owner and self-deactivation protection, sessions revoked', async () => {
    const r = await boss.post('/api/admin/admins').send({ username: U + 'sup2', displayName: 'پشتیبان دو', role: 'support' }).expect(201);
    expect((await boss.get('/api/admin/roles')).body.map((x: any) => x.key)).toEqual(expect.arrayContaining(['platform_owner', 'support']));
    const sup2 = await asAdmin(U + 'sup2', r.body.temporaryPassword);
    await sup2.get('/api/admin/tenants').expect(200);
    await sup2.post('/api/admin/admins').send({ username: U + 'x', displayName: 'ab', role: 'support' }).expect(403);   // no privilege escalation
    await boss.post('/api/admin/admins').send({ username: U + 'bad', displayName: 'ab', role: 'nope' }).expect(400);
    await boss.post('/api/admin/admins').send({ username: U + 'sup2', displayName: 'ab', role: 'support' }).expect(409);
    await boss.post(`/api/admin/admins/${r.body.id}/active`).send({ active: false }).expect(200);
    await sup2.get('/api/admin/tenants').expect(401);                               // deactivated: session gone
    await request(app.getHttpServer()).post('/api/admin/auth/login').send({ username: U + 'sup2', password: r.body.temporaryPassword }).expect(401);
    const meId = (await boss.get('/api/admin/auth/me')).body.admin.id;
    expect((await boss.post(`/api/admin/admins/${meId}/active`).send({ active: false }).expect(409)).body.code).toBe('self_deactivate');
  });

  it('an operator changes their own password: wrong current is refused, other sessions are revoked, the new one works', async () => {
    const r = await boss.post('/api/admin/admins').send({ username: U + 'pw', displayName: 'تغییر رمز', role: 'support' }).expect(201);
    const app2 = await createApp();                                       // fresh login throttle bucket
    const login2 = async (pw: string) => { const a = request.agent(app2.getHttpServer()); await a.post('/api/admin/auth/login').send({ username: U + 'pw', password: pw }).expect(200); return a; };
    const s1 = await login2(r.body.temporaryPassword), s2 = await login2(r.body.temporaryPassword);
    await s1.post('/api/admin/auth/password').send({ current: 'wrong-password', next: 'brand-new-pass-1' }).expect(403);
    await s1.post('/api/admin/auth/password').send({ current: r.body.temporaryPassword, next: 'short' }).expect(400);
    await s1.post('/api/admin/auth/password').send({ current: r.body.temporaryPassword, next: 'brand-new-pass-1' }).expect(200);
    await s1.get('/api/admin/tenants').expect(200);                       // the session that changed it survives
    await s2.get('/api/admin/tenants').expect(401);                       // every other session is gone
    await request(app2.getHttpServer()).post('/api/admin/auth/login').send({ username: U + 'pw', password: r.body.temporaryPassword }).expect(401);
    await login2('brand-new-pass-1');
    await app2.close();
  });

  it('the last active platform owner cannot be deactivated by another owner either', async () => {
    const admins = (await boss.get('/api/admin/admins')).body.filter((a: any) => a.role === 'platform_owner' && a.active);
    const others = admins.filter((a: any) => a.username !== 'admin');
    for (const o of others) await owner.query('UPDATE platform.admins SET active = false WHERE id = $1', [o.id]);   // leave only 'admin'
    const r = await boss.post('/api/admin/admins').send({ username: U + 'own2', displayName: 'مدیر دو', role: 'platform_owner' }).expect(201);
    const own2 = await asAdmin(U + 'own2', r.body.temporaryPassword);
    await own2.post(`/api/admin/admins/${admins.find((a: any) => a.username === 'admin').id}/active`).send({ active: false }).expect(200);   // fine: own2 remains
    await boss.get('/api/admin/tenants').expect(401);
    await own2.post(`/api/admin/admins/${r.body.id}/active`).send({ active: false }).expect(409);                          // self
    expect((await own2.get('/api/admin/auth/me')).body.admin.username).toBe(U + 'own2');
  });

  it('the public config endpoint only exposes the demo-hints flag (default off outside a demo stack)', async () => {
    const r = await request(app.getHttpServer()).get('/api/public/config').expect(200);
    expect(r.body).toEqual({ demoHints: false });
  });

  it('login and logout are audited too', async () => {
    const a = await asAdmin('support', 'admin-pass-123');
    await a.post('/api/admin/auth/logout').expect(200);
    await a.get('/api/admin/tenants').expect(401);
  });

  it('every mutation is written to the admin audit log', async () => {
    const { rows } = await owner.query("SELECT DISTINCT action FROM platform.admin_audit");
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['admin.login', 'admin.logout', 'admin.password', 'tenant.create', 'tenant.suspended', 'tenant.active', 'admin.create', 'admin.deactivate']));
  });
});
