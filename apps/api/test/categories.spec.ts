import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('menu categories: ready-made defaults, then the restaurant\'s own', () => {
  let app: INestApplication; let pool: Pool; let t: Awaited<ReturnType<typeof seedTenant>>; let owner: any; let waiter: any;
  const cats = async () => (await owner.get('/api/menu').set('x-branch-id', t.branches[0].id).expect(200)).body.categories as { id: string; name: string }[];
  beforeAll(async () => { app = await createApp(); pool = appPool(); t = await seedTenant(pool); owner = await login(app, t.prefix + 'owner'); waiter = await login(app, t.prefix + 'waiter'); });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('a brand-new restaurant starts with the default categories (created with the tenant)', async () => {
    const { rows } = await pool.query("SELECT 1");                                   // pool is the app role: use the owner connection to create a bare tenant
    expect(rows).toHaveLength(1);
    const { Pool: P } = await import('pg'); const p = new P({ connectionString: process.env.MIGRATE_DATABASE_URL });
    try {
      const id = (await p.query("INSERT INTO identity.tenants (name, slug) VALUES ('بدون منو', 'bare-' || substr(md5(random()::text), 1, 8)) RETURNING id")).rows[0].id;
      const names = (await p.query('SELECT name FROM catalog.categories WHERE tenant_id = $1 ORDER BY sort', [id])).rows.map((r) => r.name);
      expect(names).toEqual(['پیش‌غذا', 'غذای اصلی', 'نوشیدنی گرم', 'نوشیدنی سرد', 'دسر']);
    } finally { await p.end(); }
  });

  it('the owner renames, adds, reorders and deletes categories; names are unique; a used category cannot be deleted; staff cannot', async () => {
    const before = await cats();
    await waiter.patch(`/api/menu/categories/${before[0].id}`).send({ name: 'هک' }).expect(403);
    await owner.patch(`/api/menu/categories/${before[0].id}`).send({ name: 'سرپیش' }).expect(200);
    await owner.patch(`/api/menu/categories/${before[1].id}`).send({ name: ' سرپیش ' }).expect(409);                   // the same name twice
    const mine = (await owner.post('/api/menu/categories').send({ name: 'صبحانه' }).expect(201)).body;
    await owner.post('/api/menu/categories').send({ name: 'صبحانه' }).expect(409);
    let now = await cats();
    expect(now.map((c) => c.name)).toContain('سرپیش'); expect(now[now.length - 1].id).toBe(mine.id);
    // move the new one to the front
    await owner.put('/api/menu/categories/order').send({ ids: [mine.id, ...now.filter((c) => c.id !== mine.id).map((c) => c.id)] }).expect(200);
    now = await cats(); expect(now[0].id).toBe(mine.id);
    await owner.put('/api/menu/categories/order').send({ ids: [mine.id] }).expect(409);                                 // must list every category exactly once
    await owner.delete(`/api/menu/categories/${before[0].id}`).expect(409);                                             // has dishes
    await owner.delete(`/api/menu/categories/${mine.id}`).expect(200);                                                  // empty: can go
    expect((await cats()).some((c) => c.id === mine.id)).toBe(false);
    await owner.delete(`/api/menu/categories/${mine.id}`).expect(404);
  });
});
