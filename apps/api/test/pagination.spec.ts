import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Long lists page with a keyset cursor (time, id): no row twice, none skipped, even when many rows share one timestamp. */
describe('history paging and filters', () => {
  let app: INestApplication, pool: Pool, owner: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); owner = new Pool({ connectionString: process.env.MIGRATE_DATABASE_URL }); t = await seedTenant(pool); });
  afterAll(async () => { await app.close(); await pool.end(); await owner.end(); });

  async function walk(get: (cursor?: { before: string; beforeId: string }) => Promise<any[]>, at: (r: any) => string) {
    const seen: any[] = []; let cursor: { before: string; beforeId: string } | undefined;
    for (let i = 0; i < 400; i++) {
      const page = await get(cursor);
      if (!page.length) break;
      seen.push(...page);
      const last = page[page.length - 1]; cursor = { before: at(last), beforeId: last.id };
    }
    return seen;
  }

  it('stock history: pages through every movement exactly once, and filters by kind', async () => {
    const stock = await login(app, t.prefix + 'stock'), b = t.branches[0].id;
    const total = (await owner.query('SELECT count(*)::int n FROM inventory.stock_movements WHERE tenant_id = $1 AND branch_id = $2', [t.tenantId, b])).rows[0].n;
    const all = await walk(async (c) => (await stock.get('/api/stock/movements').set('x-branch-id', b).query({ limit: 50, ...c }).expect(200)).body, (r) => r.at);
    expect(all.length).toBe(total);
    expect(new Set(all.map((r) => r.id)).size).toBe(total);                                       // no duplicates across pages, although many rows share one timestamp
    const waste = await walk(async (c) => (await stock.get('/api/stock/movements').set('x-branch-id', b).query({ limit: 20, kind: 'waste', ...c }).expect(200)).body, (r) => r.at);
    expect(waste.length).toBeGreaterThan(0); expect(waste.every((r) => r.kind === 'waste')).toBe(true);
    await stock.get('/api/stock/movements').set('x-branch-id', b).query({ kind: 'nope' }).expect(400);
  });

  it('order history: pages by cursor, searches by table or number, filters by day', async () => {
    const boss = await login(app, t.prefix + 'owner'), b = t.branches[0].id;
    const total = (await owner.query("SELECT count(*)::int n FROM ordering.orders WHERE tenant_id = $1 AND branch_id = $2 AND status = 'closed'", [t.tenantId, b])).rows[0].n;
    const all = await walk(async (c) => (await boss.get('/api/orders').set('x-branch-id', b).query({ status: 'closed', limit: 40, ...c }).expect(200)).body, (r) => r.createdAt);
    expect(all.length).toBe(total); expect(new Set(all.map((r) => r.id)).size).toBe(total);
    const sample = all[Math.floor(all.length / 2)];
    const byNumber = (await boss.get('/api/orders').set('x-branch-id', b).query({ status: 'closed', q: String(sample.number) }).expect(200)).body;
    expect(byNumber.map((r: any) => r.id)).toContain(sample.id);
    const day = new Date(sample.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });
    const dayRows = (await boss.get('/api/orders').set('x-branch-id', b).query({ status: 'closed', from: day, to: day, limit: 200 }).expect(200)).body;
    expect(dayRows.length).toBeGreaterThan(0);
    expect(dayRows.every((r: any) => new Date(r.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' }) === day)).toBe(true);
    await boss.get('/api/orders').set('x-branch-id', b).query({ from: 'yesterday' }).expect(400);
    // a waiter still sees no history, whatever the filters say
    const waiter = await login(app, t.prefix + 'waiter');
    expect((await waiter.get('/api/orders').set('x-branch-id', b).query({ status: 'closed', q: String(sample.number) }).expect(200)).body).toEqual([]);
  });
});
