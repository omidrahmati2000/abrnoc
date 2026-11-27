import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { PASSWORD, appPool, createApp, login, seedTenant } from './helpers';

describe('staff management', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any; let roleOf: Record<string, string>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool); owner = await login(app, A.prefix + 'owner');
    roleOf = Object.fromEntries((await owner.get('/api/roles')).body.map((r: any) => [r.key, r.id])); });
  afterAll(async () => { await app.close(); await pool.end(); });

  const mk = (name: string, extra: object = {}) => owner.post('/api/users').send({ username: A.prefix + name, displayName: 'کارمند تازه', roleId: roleOf.cashier, branchId: A.branches[0].id, password: 'passw0rd-new', ...extra });

  it('owner creates staff who can sign in with the role they were given; others cannot manage staff', async () => {
    await mk('newcashier').expect(201);
    const c = await login(app, A.prefix + 'newcashier').catch(() => null); // PASSWORD differs from helper password
    expect(c).toBeNull();
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/auth/login').send({ username: A.prefix + 'newcashier', password: 'passw0rd-new' }).expect(200);
    expect((await agent.get('/api/auth/me')).body.user.role).toBe('cashier');
    await agent.get('/api/users').expect(403);
    await agent.post('/api/users').send({}).expect(403);
  });

  it('validates input and rejects duplicates and missing branches', async () => {
    await mk('x1', { password: 'short' }).expect(400);
    await mk('x2', { username: 'A B' }).expect(400);
    await mk('x3', { branchId: null }).expect(400);                       // cashier needs a branch
    await mk('dup').expect(201); await mk('dup').expect(409);
    await mk('x4', { branchId: '00000000-0000-4000-8000-000000000000' }).expect(404);
  });

  it('deactivating or resetting a password signs the person out immediately', async () => {
    await mk('victim').expect(201);
    const v = request.agent(app.getHttpServer());
    await v.post('/api/auth/login').send({ username: A.prefix + 'victim', password: 'passw0rd-new' }).expect(200);
    await v.get('/api/auth/me').expect(200);
    const id = (await owner.get('/api/users')).body.find((u: any) => u.username === A.prefix + 'victim').id;
    await owner.post(`/api/users/${id}/password`).send({ password: 'another-pass-1' }).expect(200);
    await v.get('/api/auth/me').expect(401);
    await request(app.getHttpServer()).post('/api/auth/login').send({ username: A.prefix + 'victim', password: 'passw0rd-new' }).expect(401);
    const v2 = request.agent(app.getHttpServer());
    await v2.post('/api/auth/login').send({ username: A.prefix + 'victim', password: 'another-pass-1' }).expect(200);
    await owner.patch(`/api/users/${id}`).send({ active: false }).expect(200);
    await v2.get('/api/auth/me').expect(401);
    await request(app.getHttpServer()).post('/api/auth/login').send({ username: A.prefix + 'victim', password: 'another-pass-1' }).expect(401);
  });

  it('never leaves the restaurant without an owner or lets the owner lock themself out', async () => {
    const me = (await owner.get('/api/auth/me')).body.user.id;
    await owner.patch(`/api/users/${me}`).send({ active: false }).expect(409);
    await owner.patch(`/api/users/${me}`).send({ roleId: roleOf.cashier, branchId: A.branches[0].id }).expect(409);
    await mk('owner2', { roleId: roleOf.owner, branchId: null }).expect(201);
    const o2 = (await owner.get('/api/users')).body.find((u: any) => u.username === A.prefix + 'owner2').id;
    await owner.patch(`/api/users/${o2}`).send({ active: false }).expect(200); // fine: the original owner remains
  });

  it('users can change their own password (current required); other devices are signed out', async () => {
    const phone = await login(app, A.prefix + 'kitchen');
    const tablet = await login(app, A.prefix + 'kitchen');
    await phone.post('/api/auth/password').send({ current: 'wrong-pass-1', next: 'brand-new-pass' }).expect(403);
    await phone.post('/api/auth/password').send({ current: PASSWORD, next: 'brand-new-pass' }).expect(200);
    await phone.get('/api/auth/me').expect(200);
    await tablet.get('/api/auth/me').expect(401);
  });

  it('tenant B cannot see or change tenant A staff', async () => {
    const bOwner = await login(app, B.prefix + 'owner');
    const aId = (await owner.get('/api/users')).body[0].id;
    expect((await bOwner.get('/api/users')).body.some((u: any) => u.id === aId)).toBe(false);
    await bOwner.patch(`/api/users/${aId}`).send({ active: false }).expect(404);
    await bOwner.post(`/api/users/${aId}/password`).send({ password: 'hijack-pass-1' }).expect(404);
  });
});
