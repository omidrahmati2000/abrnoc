import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('price history: every price is a record, never an overwrite', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, bOwner: any, latte: string;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); bOwner = await login(app, B.prefix + 'owner');
    const cat = (await owner.post('/api/menu/categories').send({ name: 'قهوه' }).expect(201)).body.id;
    latte = (await owner.post('/api/menu/items').send({ categoryId: cat, name: 'لته', price: 100_000 }).expect(201)).body.id;
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const history = async (id = latte, agent = owner) => (await agent.get(`/api/menu/items/${id}/price-history`).expect(200)).body as any[];
  const b0 = () => ({ 'x-branch-id': A.branches[0].id });

  it('a new item starts with one record; each real change adds one (newest first) with who and the old price', async () => {
    let h = await history();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ scope: 'item', oldPrice: null, newPrice: 100_000 });
    expect(typeof h[0].by).toBe('string');
    await owner.patch(`/api/menu/items/${latte}`).send({ price: 120_000 }).expect(200);
    await owner.patch(`/api/menu/items/${latte}`).send({ price: 135_000 }).expect(200);
    h = await history();
    expect(h.map((r) => [r.oldPrice, r.newPrice])).toEqual([[120_000, 135_000], [100_000, 120_000], [null, 100_000]]);
  });

  it('saving the same price, or editing something else, writes nothing', async () => {
    const n = (await history()).length;
    await owner.patch(`/api/menu/items/${latte}`).send({ price: 135_000, name: 'لته ویژه' }).expect(200);
    await owner.patch(`/api/menu/items/${latte}`).send({ description: 'با شیر محلی' }).expect(200);
    expect(await history()).toHaveLength(n);
  });

  it('branch prices, size differences and add-on prices are recorded too, with names and the branch', async () => {
    await owner.put(`/api/menu/branch-items/${latte}`).set(b0()).send({ price: 150_000 }).expect(200);
    await owner.put(`/api/menu/branch-items/${latte}`).set(b0()).send({ price: null }).expect(200);          // back to the base price
    const r = (await owner.put(`/api/menu/items/${latte}/options`).send({
      variants: [{ name: 'بزرگ', priceDelta: 20_000, recipeFactor: 1.4, isDefault: true }], addons: [{ name: 'شات اضافه', price: 30_000, maxQty: 2 }] }).expect(200)).body;
    await owner.put(`/api/menu/items/${latte}/options`).send({
      variants: [{ id: r.variants[0].id, name: 'بزرگ', priceDelta: 25_000, recipeFactor: 1.4, isDefault: true }], addons: [{ id: r.addons[0].id, name: 'شات اضافه', price: 30_000, maxQty: 2 }] }).expect(200);
    const h = await history();
    const branch = h.filter((x) => x.scope === 'branch');
    expect(branch.map((x) => [x.oldPrice, x.newPrice])).toEqual([[150_000, null], [null, 150_000]]);
    expect(branch[0].branch).toBeTruthy();
    expect(h.filter((x) => x.scope === 'size').map((x) => [x.label, x.oldPrice, x.newPrice])).toEqual([['بزرگ', 20_000, 25_000], ['بزرگ', null, 20_000]]);
    expect(h.filter((x) => x.scope === 'addon').map((x) => [x.label, x.oldPrice, x.newPrice])).toEqual([['شات اضافه', null, 30_000]]);   // unchanged add-on price: no second record
  });

  it('the database itself records a price change made outside the API (trigger), and the app role cannot rewrite or delete history', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
      await c.query('UPDATE menu_items SET price_toman = 999 WHERE id = $1', [latte]);
      await c.query('COMMIT');
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
      await expect(c.query('UPDATE price_history SET new_price = 1')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK'); await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
      await expect(c.query('DELETE FROM price_history')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK');
    } finally { c.release(); }
    expect((await history())[0]).toMatchObject({ scope: 'item', oldPrice: 135_000, newPrice: 999, by: null });   // nobody was logged in: "system"
  });

  it('past bills keep the price they were sold at, and another restaurant cannot read this history', async () => {
    const cashier = await login(app, A.prefix + 'cashier');
    const o = (await cashier.post('/api/orders').send({ tableLabel: 'P1' }).expect(201)).body.id;
    await owner.patch(`/api/menu/items/${latte}`).send({ price: 140_000 }).expect(200);
    const line = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: latte, qty: 1 }).expect(201)).body.line;
    await owner.patch(`/api/menu/items/${latte}`).send({ price: 160_000 }).expect(200);
    const fresh = (await cashier.get(`/api/orders/${o}`).expect(200)).body;
    expect((fresh.lines ?? fresh.items).find((l: any) => l.id === line.id).price).toBe(165_000);     // 140,000 base + the 25,000 default size, as it was when added (the later 160,000 does not reach it)
    await bOwner.get(`/api/menu/items/${latte}/price-history`).expect(404);
    await cashier.get(`/api/menu/items/${latte}/price-history`).expect(403);                       // history needs menu.manage
  });
});
