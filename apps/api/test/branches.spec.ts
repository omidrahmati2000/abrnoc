import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import request from 'supertest';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('an owner grows the restaurant: adds and renames branches', () => {
  let app: INestApplication; let pool: Pool; let A: Awaited<ReturnType<typeof seedTenant>>; let B: Awaited<ReturnType<typeof seedTenant>>; let owner: any; let manager: any; let bOwner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); manager = await login(app, A.prefix + 'manager'); bOwner = await login(app, B.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('only the owner manages branches; a new branch gets its own QR link, shows up in the account and starts empty', async () => {
    await manager.get('/api/branches').expect(403);
    await manager.post('/api/branches').send({ name: 'شعبه ممنوع' }).expect(403);
    const before = (await owner.get('/api/branches').expect(200)).body;
    const made = (await owner.post('/api/branches').send({ name: '  شعبهٔ تازه  ' }).expect(201)).body;
    expect(made.name).toBe('شعبهٔ تازه'); expect(made.qrToken.length).toBeGreaterThan(20); expect(made.staff).toBe(0);
    const after = (await owner.get('/api/branches').expect(200)).body;
    expect(after).toHaveLength(before.length + 1); expect(after[after.length - 1].id).toBe(made.id);       // listed last: in creation order
    const me = (await owner.get('/api/auth/me').expect(200)).body;
    expect(me.branches.map((b: any) => b.id)).toContain(made.id);                                           // the owner works in it at once
    expect((me.branches.find((b: any) => b.id === made.id)).qr_token).toBe(made.qrToken);
    await request(app.getHttpServer()).get(`/api/public/menu/${made.qrToken}`).expect(200);                // its QR menu works (shared menu)
    const o = (await owner.post('/api/orders').set('x-branch-id', made.id).send({ tableLabel: '1' }).expect(201)).body;
    expect(o.number).toBe(1);                                                                               // its own order numbering
    const stock = (await owner.get('/api/stock').set('x-branch-id', made.id).expect(200)).body;
    expect(stock.every((r: any) => r.balance === 0)).toBe(true);                                            // its own, empty stock
    const mgr = (await manager.get('/api/auth/me').expect(200)).body;
    expect(mgr.branches.map((b: any) => b.id)).not.toContain(made.id);                                      // a branch manager is not given it
  });

  it('names are unique inside a restaurant (not across restaurants), can be changed, and another restaurant cannot touch them', async () => {
    const mine = (await owner.get('/api/branches').expect(200)).body;
    await owner.post('/api/branches').send({ name: mine[0].name }).expect(409);                             // the same name twice
    const shared = 'Branch ' + Math.random().toString(36).slice(2, 6);
    await owner.post('/api/branches').send({ name: shared }).expect(201);
    await owner.post('/api/branches').send({ name: shared.toUpperCase() }).expect(409);                     // any letter case
    await owner.post('/api/branches').send({ name: 'x' }).expect(400);                                      // too short
    const dup = (await bOwner.post('/api/branches').send({ name: shared }).expect(201)).body;         // the other restaurant may use it
    await owner.patch(`/api/branches/${mine[0].id}`).send({ name: 'ولیعصر نو' }).expect(200);
    expect((await owner.get('/api/branches').expect(200)).body.find((b: any) => b.id === mine[0].id).name).toBe('ولیعصر نو');
    await owner.patch(`/api/branches/${dup.id}`).send({ name: 'هک' }).expect(404);                          // not visible: another restaurant
    expect((await bOwner.get('/api/branches').expect(200)).body.some((b: any) => b.id === mine[0].id)).toBe(false);
  });
});
