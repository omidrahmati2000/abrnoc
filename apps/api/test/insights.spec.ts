import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** One material under the microscope: which orders moved it, split by recipe part; cancellations net out; archive rules protect recipes. */
describe('ingredient insights and lifecycle', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  beforeAll(async () => { app = await createApp(); pool = appPool(); t = await seedTenant(pool); });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('splits consumption into base / size / add-on, names the orders, and nets a cancelled line to zero', async () => {
    const boss = await login(app, t.prefix + 'owner'), cashier = await login(app, t.prefix + 'cashier'), stock = await login(app, t.prefix + 'stock');
    const item = t.items.find((i) => i.name === 'لاته')!.id;
    const opt = (await boss.put(`/api/menu/items/${item}/options`).send({
      variants: [{ name: 'متوسط', priceDelta: 0, recipeFactor: 1, isDefault: true }, { name: 'بزرگ', priceDelta: 30000, recipeFactor: 1 }],
      addons: [{ name: 'شیر بدون لاکتوز', price: 20000, maxQty: 2 }] }).expect(200)).body;
    const big = opt.variants[1].id, addon = opt.addons[0].id;
    const milk = (await boss.get('/api/ingredients')).body.find((i: any) => i.name === 'شیر').id;
    await boss.put(`/api/menu/variants/${big}/recipe`).send({ lines: [{ ingredientId: milk, qty: 120 }] }).expect(200);
    await boss.put(`/api/menu/addons/${addon}/recipe`).send({ lines: [{ ingredientId: milk, qty: 50 }] }).expect(200);

    const before = (await stock.get(`/api/stock/ingredients/${milk}/insights?days=30`).set('x-branch-id', t.branches[0].id).expect(200)).body;
    const o = (await cashier.post('/api/orders').send({ tableLabel: 'I1' }).expect(201)).body.id;
    const line = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: item, qty: 2, variantId: big, addons: [{ id: addon, qty: 1 }] }).expect(201)).body.line;
    await cashier.post(`/api/orders/${o}/send`).expect(200);

    const r = (await stock.get(`/api/stock/ingredients/${milk}/insights?days=30`).set('x-branch-id', t.branches[0].id).expect(200)).body;
    expect(r.totals.consumed - before.totals.consumed).toBeCloseTo(2 * (200 + 120 + 50), 3);                    // base 200 + size +120 + add-on 50, for 2 cups (the add-on is per line qty)
    expect(r.byPart.size - before.byPart.size).toBeCloseTo(240, 3);
    expect(r.byPart.addon - before.byPart.addon).toBeCloseTo(100, 3);
    const mine = r.orders.find((x: any) => x.kind === 'consumption' && x.item === 'لاته' && x.variant === 'بزرگ');
    expect(mine).toMatchObject({ units: 2, orderNumber: expect.any(Number), addons: ['شیر بدون لاکتوز'] });
    expect(mine.used).toBeCloseTo(740, 3);
    expect(r.byItem.find((x: any) => x.item === 'لاته' && x.variant === 'بزرگ')).toMatchObject({ units: 2 });

    await cashier.post(`/api/order-lines/${line.id}/transition`).send({ action: 'cancel' }).expect(200);
    const after = (await stock.get(`/api/stock/ingredients/${milk}/insights?days=30`).set('x-branch-id', t.branches[0].id).expect(200)).body;
    expect(after.totals.consumed).toBeCloseTo(before.totals.consumed, 3);                                          // the reversal copied the snapshot: every report nets out
    expect(after.byPart.size).toBeCloseTo(before.byPart.size, 3);
    expect(after.byItem.find((x: any) => x.variant === 'بزرگ')).toBeUndefined();                                    // zero rows are hidden
  });

  it('lets a tenant define and archive its own materials, but protects recipes and units', async () => {
    const stock = await login(app, t.prefix + 'stock'), cashier = await login(app, t.prefix + 'cashier');
    const b = t.branches[0].id;
    const made = (await stock.post('/api/ingredients').send({ name: 'ریحان', unit: 'g', parLevel: 200 }).expect(201)).body.id;
    await stock.post('/api/ingredients').send({ name: 'ریحان', unit: 'g' }).expect(409);                         // names are unique per tenant
    await stock.patch(`/api/ingredients/${made}`).send({ unit: 'ml', name: 'ریحان تازه', parLevel: 300 }).expect(200);  // free to change while unused
    await stock.post('/api/stock/movements').set('x-branch-id', b).send({ ingredientId: made, kind: 'receipt', qty: 500 }).expect(201);
    await stock.patch(`/api/ingredients/${made}`).send({ unit: 'g' }).expect(409);                                // unit is locked after the first movement
    const milk = (await stock.get('/api/ingredients')).body.find((i: any) => i.name === 'شیر').id;
    await stock.patch(`/api/ingredients/${milk}`).send({ active: false }).expect(409);                            // used by recipes
    await stock.patch(`/api/ingredients/${made}`).send({ active: false }).expect(200);
    expect((await stock.get('/api/stock').set('x-branch-id', b)).body.some((r: any) => r.id === made)).toBe(false);
    expect((await stock.get('/api/ingredients')).body.some((r: any) => r.id === made)).toBe(false);
    await cashier.get(`/api/stock/ingredients/${milk}/insights`).set('x-branch-id', b).expect(403);              // reporting is a permission, not a given
    await cashier.patch(`/api/ingredients/${made}`).send({ active: true }).expect(403);
  });

  it('rejects incompatible units and invalid quantities at the boundary (AC-12)', async () => {
    const stock = await login(app, t.prefix + 'stock'), b = t.branches[0].id;
    await stock.post('/api/ingredients').send({ name: 'واحد بد', unit: 'kg' }).expect(400);                          // only g / ml / pcs exist
    await stock.post('/api/ingredients').send({ name: 'مقدار منفی', unit: 'g', parLevel: -5 }).expect(400);
    const id = (await stock.post('/api/ingredients').send({ name: 'ماده مرزی', unit: 'g', parLevel: 10 }).expect(201)).body.id;
    await stock.post('/api/stock/movements').set('x-branch-id', b).send({ ingredientId: id, kind: 'receipt', qty: -3 }).expect(400);
    await stock.post('/api/stock/movements').set('x-branch-id', b).send({ ingredientId: id, kind: 'receipt', qty: 0 }).expect(400);
    await stock.post('/api/stock/movements').set('x-branch-id', b).send({ ingredientId: id, kind: 'waste', qty: 2 }).expect(409);   // waste needs a reason
    const boss = await login(app, t.prefix + 'owner');
    const item = t.items[0].id;
    await boss.put(`/api/menu/items/${item}/recipe`).send({ lines: [{ ingredientId: id, qty: -1 }] }).expect(400);
  });
});
