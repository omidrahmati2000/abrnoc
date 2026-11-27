import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** A size rarely scales the whole recipe: it uses more (or less) of SOME materials. Per-size, per-ingredient adjustments on top of the base recipe. */
describe('size-specific stock consumption (not one fixed multiplier)', () => {
  let app: INestApplication, pool: Pool, owner: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); owner = new Pool({ connectionString: process.env.MIGRATE_DATABASE_URL }); t = await seedTenant(pool); });
  afterAll(async () => { await app.close(); await pool.end(); await owner.end(); });

  const used = async (lineId: string) => Object.fromEntries((await owner.query(
    `SELECT i.name, -sum(m.qty_delta) AS q FROM inventory.stock_movements m JOIN inventory.ingredients i ON i.id = m.ingredient_id
     WHERE m.source_id = $1 AND m.kind = 'consumption' GROUP BY i.name`, [lineId])).rows.map((r) => [r.name, Number(r.q)]));

  it('uses base x factor + this size\'s own per-ingredient delta; unrelated materials stay at the base amount', async () => {
    const boss = await login(app, t.prefix + 'owner'), cashier = await login(app, t.prefix + 'cashier');
    const item = t.items.find((i) => i.name === 'لاته')!.id;
    const opt = (await boss.put(`/api/menu/items/${item}/options`).send({
      variants: [{ name: 'کوچک', priceDelta: -20000, recipeFactor: 1 }, { name: 'متوسط', priceDelta: 0, recipeFactor: 1, isDefault: true }, { name: 'بزرگ', priceDelta: 30000, recipeFactor: 1 }], addons: [] }).expect(200)).body;
    const [small, , big] = opt.variants.map((v: any) => v.id);
    const ing = async (name: string) => (await boss.get('/api/ingredients')).body.find((i: any) => i.name === name).id;
    const milk = await ing('شیر'), coffee = await ing('دانه قهوه');
    await boss.put(`/api/menu/variants/${big}/recipe`).send({ lines: [{ ingredientId: milk, qty: 120 }] }).expect(200);
    await boss.put(`/api/menu/variants/${small}/recipe`).send({ lines: [{ ingredientId: milk, qty: -80 }, { ingredientId: coffee, qty: -500 }] }).expect(200);   // -500 clamps to "none", never a stock refund

    const o = (await cashier.post('/api/orders').send({ tableLabel: 'V1' }).expect(201)).body.id;
    const bigLine = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: item, qty: 2, variantId: big }).expect(201)).body.line;
    const smallLine = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: item, qty: 1, variantId: small }).expect(201)).body.line;
    await cashier.post(`/api/orders/${o}/send`).expect(200);

    expect(await used(bigLine.id)).toEqual({ 'شیر': 2 * (200 + 120), 'دانه قهوه': 2 * 18 });        // more milk, SAME coffee: no blanket ratio
    expect(await used(smallLine.id)).toEqual({ 'شیر': 200 - 80 });                                   // coffee delta overshoots: base+delta <= 0, nothing recorded
    expect((await boss.get(`/api/menu/variants/${big}/recipe`).expect(200)).body).toEqual([{ ingredientId: milk, name: 'شیر', unit: 'ml', qty: 120 }]);
  });

  it('rejects zero deltas, duplicates and unknown sizes; cashiers cannot edit them; audit is written', async () => {
    const boss = await login(app, t.prefix + 'owner'), cashier = await login(app, t.prefix + 'cashier');
    const item = t.items.find((i) => i.name === 'لاته')!.id;
    const v = (await boss.get(`/api/menu/items/${item}/options`)).body.variants[0].id;
    const milk = (await boss.get('/api/ingredients')).body.find((i: any) => i.name === 'شیر').id;
    await boss.put(`/api/menu/variants/${v}/recipe`).send({ lines: [{ ingredientId: milk, qty: 0 }] }).expect(400);
    await boss.put(`/api/menu/variants/${v}/recipe`).send({ lines: [{ ingredientId: milk, qty: 5 }, { ingredientId: milk, qty: 6 }] }).expect(400);
    await boss.put('/api/menu/variants/00000000-0000-4000-8000-000000000000/recipe').send({ lines: [] }).expect(404);
    await cashier.put(`/api/menu/variants/${v}/recipe`).send({ lines: [] }).expect(403);
    await boss.put(`/api/menu/variants/${v}/recipe`).send({ lines: [{ ingredientId: milk, qty: 7 }] }).expect(200);
    const n = (await owner.query("SELECT count(*)::int n FROM platform.audit_log WHERE tenant_id = $1 AND action = 'variant_recipe.update'", [t.tenantId])).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });
});
