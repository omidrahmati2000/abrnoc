import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Sizes (variants) and add-ons: owner-defined, server-priced, stock-aware, snapshotted into the order. */
describe('item options: sizes and add-ons', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, cashier: any, kitchen: any, store: any, bOwner: any;
  let latte: string, sauceIng: string, sauceAddon: string, milkAddon: string, vSmall: string, vMid: string, vBig: string, B_ID: string;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); cashier = await login(app, A.prefix + 'cashier'); kitchen = await login(app, A.prefix + 'kitchen'); store = await login(app, A.prefix + 'stock'); bOwner = await login(app, B.prefix + 'owner');
    B_ID = A.branches[0].id; latte = A.items.find((i) => i.name === 'لاته')!.id;
    // an add-on ingredient that is tracked automatically (optional stock section)
    sauceIng = (await owner.post('/api/ingredients').send({ name: 'سس مخصوص ' + A.prefix, unit: 'ml', parLevel: 100 }).expect(201)).body.id;
    await store.post('/api/stock/movements').set('x-branch-id', B_ID).send({ ingredientId: sauceIng, kind: 'receipt', qty: 1000 }).expect(201);
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const bal = async (name: string) => (await owner.get('/api/stock').set('x-branch-id', B_ID)).body.find((r: any) => r.name === name).balance as number;
  const newOrder = async (label: string) => (await cashier.post('/api/orders').send({ tableLabel: label }).expect(201)).body.id as string;

  it('owner defines sizes + add-ons (with an add-on stock recipe); invalid definitions and unauthorised users are refused', async () => {
    const r = await owner.put(`/api/menu/items/${latte}/options`).send({
      variants: [{ name: 'کوچک', priceDelta: -20000, recipeFactor: 0.75 }, { name: 'متوسط', priceDelta: 0, recipeFactor: 1, isDefault: true }, { name: 'بزرگ', priceDelta: 30000, recipeFactor: 1.4 }],
      addons: [{ name: 'سس مخصوص', price: 25000, maxQty: 2 }, { name: 'شیر اضافه', price: 15000, maxQty: 1 }],
    }).expect(200);
    [vSmall, vMid, vBig] = r.body.variants.map((v: any) => v.id); sauceAddon = r.body.addons[0].id; milkAddon = r.body.addons[1].id;
    expect(r.body.variants.find((v: any) => v.isDefault).name).toBe('متوسط');
    await owner.put(`/api/menu/addons/${sauceAddon}/recipe`).send({ lines: [{ ingredientId: sauceIng, qty: 30 }] }).expect(200);
    const milkId = (await owner.get('/api/ingredients')).body.find((i: any) => i.name === 'شیر').id;
    await owner.put(`/api/menu/addons/${milkAddon}/recipe`).send({ lines: [{ ingredientId: milkId, qty: 50 }] }).expect(200);   // shares an ingredient with the base recipe
    expect((await owner.get(`/api/menu/addons/${sauceAddon}/recipe`)).body[0].qty).toBe(30);
    const v = { variants: [{ name: 'کوچک', priceDelta: 0, recipeFactor: 1 }, { name: 'کوچک', priceDelta: 5, recipeFactor: 1 }], addons: [] };
    await owner.put(`/api/menu/items/${latte}/options`).send(v).expect(400);                                       // duplicate names
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [{ name: 'a', priceDelta: 0, recipeFactor: 1, isDefault: true }, { name: 'b', priceDelta: 0, recipeFactor: 1, isDefault: true }], addons: [] }).expect(400);
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [{ name: 'a', priceDelta: 0, recipeFactor: 0 }], addons: [] }).expect(400);   // factor must be > 0
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [], addons: [{ name: 'x', price: -1, maxQty: 1 }] }).expect(400);
    await cashier.put(`/api/menu/items/${latte}/options`).send({ variants: [], addons: [] }).expect(403);
    await cashier.put(`/api/menu/addons/${sauceAddon}/recipe`).send({ lines: [] }).expect(403);
    await bOwner.put(`/api/menu/items/${latte}/options`).send({ variants: [], addons: [] }).expect(404);          // other tenant
    await bOwner.put(`/api/menu/addons/${sauceAddon}/recipe`).send({ lines: [] }).expect(404);
    expect((await owner.get('/api/menu').set('x-branch-id', B_ID)).body.items.find((i: any) => i.id === latte).variants).toHaveLength(3);
  });

  it('the server prices the line from size + add-ons (client prices are ignored); bad choices are refused', async () => {
    const o = await newOrder('P1');
    const add = (body: object) => cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: latte, ...body });
    expect((await add({}).expect(201)).body.line.price).toBe(170000);                                                // default size (متوسط)
    expect((await add({ variantId: vSmall }).expect(201)).body.line.price).toBe(150000);
    const big = (await add({ variantId: vBig, addons: [{ id: sauceAddon, qty: 2 }], price: 1 }).expect(201)).body.line;
    expect(big.price).toBe(170000 + 30000 + 2 * 25000); expect(big.variantName).toBe('بزرگ'); expect(big.addons).toEqual([{ id: sauceAddon, name: 'سس مخصوص', price: 25000, qty: 2 }]);
    await add({ variantId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    await add({ addons: [{ id: '00000000-0000-4000-8000-000000000000', qty: 1 }] }).expect(400);
    await add({ addons: [{ id: sauceAddon, qty: 3 }] }).expect(400);                                                 // max 2
    await add({ addons: [{ id: sauceAddon, qty: 1 }, { id: sauceAddon, qty: 1 }] }).expect(400);                      // duplicated add-on
    const tea = A.items.find((i) => i.name === 'چای')!.id;
    await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: tea, variantId: vBig }).expect(400);            // item without sizes
    await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: tea, addons: [{ id: sauceAddon, qty: 1 }] }).expect(400); // add-on of another item
    const order = (await cashier.get(`/api/orders/${o}`)).body;
    expect(order.subtotal).toBe(170000 + 150000 + 250000);
  });

  it('stock: base recipe x size factor + add-on recipes x quantity, summed per ingredient; cancel returns exactly that; sizes without a recipe are fine', async () => {
    const o = await newOrder('S1');
    const line = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: latte, qty: 2, variantId: vBig, addons: [{ id: sauceAddon, qty: 2 }, { id: milkAddon, qty: 1 }] }).expect(201)).body.line;
    const [coffee0, milk0, sauce0] = [await bal('دانه قهوه'), await bal('شیر'), await bal('سس مخصوص ' + A.prefix)];
    await cashier.post(`/api/order-lines/${line.id}/transition`).send({ action: 'send' }).expect(200);
    // large x1.4: coffee 18*1.4*2 = 50.4 ; milk (200*1.4 + 50)*2 = 660 (ONE ledger row: base and add-on share the ingredient) ; sauce 30*2*2 = 120
    expect(coffee0 - (await bal('دانه قهوه'))).toBeCloseTo(50.4, 3);
    expect(milk0 - (await bal('شیر'))).toBeCloseTo(660, 3);
    expect(sauce0 - (await bal('سس مخصوص ' + A.prefix))).toBeCloseTo(120, 3);
    const num = (await cashier.get(`/api/orders/${o}`)).body.number;
    const rows = (await owner.get('/api/stock/movements?limit=500').set('x-branch-id', B_ID)).body.filter((m: any) => m.reason === `سفارش ${num}` && m.kind === 'consumption');
    expect(rows).toHaveLength(3);                                                                                       // coffee, milk, sauce: no duplicate ingredient rows
    await Promise.all([1, 2, 3].map(() => cashier.post(`/api/order-lines/${line.id}/transition`).send({ action: 'cancel' }).expect(200)));
    expect(await bal('دانه قهوه')).toBeCloseTo(coffee0, 3); expect(await bal('شیر')).toBeCloseTo(milk0, 3); expect(await bal('سس مخصوص ' + A.prefix)).toBeCloseTo(sauce0, 3);
    // an item with sizes but NO recipe tracks nothing and still works (stock tracking is optional)
    const dough = A.items.find((i) => i.name === 'دوغ')!.id;
    await owner.put(`/api/menu/items/${dough}/options`).send({ variants: [{ name: 'کوچک', priceDelta: -10000, recipeFactor: 1 }, { name: 'بزرگ', priceDelta: 20000, recipeFactor: 1.5, isDefault: true }], addons: [] }).expect(200);
    await owner.put(`/api/menu/items/${dough}/recipe`).send({ lines: [] }).expect(200);
    const o2 = await newOrder('S2'); const l2 = (await cashier.post(`/api/orders/${o2}/lines`).send({ menuItemId: dough }).expect(201)).body.line;
    expect(l2.price).toBe(70000 + 20000);
    const send = await cashier.post(`/api/order-lines/${l2.id}/transition`).send({ action: 'send' }).expect(200);
    expect(send.body.warnings).toEqual([]);
  });

  it('orders snapshot their options: editing or deleting sizes/add-ons later never changes an existing bill; kitchen sees the options', async () => {
    const o = await newOrder('K1');
    const l = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: latte, variantId: vBig, addons: [{ id: milkAddon, qty: 1 }], note: 'کم‌شیرین' }).expect(201)).body.line;
    await cashier.post(`/api/order-lines/${l.id}/transition`).send({ action: 'send' }).expect(200);
    const board = (await kitchen.get('/api/kitchen/lines')).body.find((x: any) => x.id === l.id);
    expect(board.variantName).toBe('بزرگ'); expect(board.addons.map((a: any) => a.name)).toEqual(['شیر اضافه']);
    const price0 = (await cashier.get(`/api/orders/${o}`)).body.total;
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [{ id: vMid, name: 'متوسط', priceDelta: 0, recipeFactor: 1, isDefault: true }], addons: [] }).expect(200); // big + all add-ons deleted
    const after = (await cashier.get(`/api/orders/${o}`)).body;
    expect(after.total).toBe(price0); expect(after.lines[0].variantName).toBe('بزرگ'); expect(after.lines[0].addons).toHaveLength(1);
    await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: latte, variantId: vBig }).expect(400);                  // the deleted size can no longer be sold
  });

  it('the public menu lists sizes (absolute prices) and add-ons; the listed price is the default size', async () => {
    const m = (await request(app.getHttpServer()).get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
    const item = m.categories.flatMap((c: any) => c.items).find((i: any) => i.id === latte);
    expect(item.variants).toHaveLength(1); expect(item.price).toBe(170000); expect(item.addons).toEqual([]);
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [{ name: 'کوچک', priceDelta: -20000, recipeFactor: 0.75 }, { name: 'بزرگ', priceDelta: 30000, recipeFactor: 1.4, isDefault: true }], addons: [{ name: 'سس مخصوص', price: 25000, maxQty: 2 }] }).expect(200);
    const m2 = (await request(app.getHttpServer()).get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
    const it2 = m2.categories.flatMap((c: any) => c.items).find((i: any) => i.id === latte);
    expect(it2.price).toBe(200000); expect(it2.variants.map((v: any) => [v.name, v.price])).toEqual([['کوچک', 150000], ['بزرگ', 200000]]); expect(it2.addons[0]).toMatchObject({ name: 'سس مخصوص', price: 25000 });
  });

  it('never shows (or charges) a negative price: a size discount larger than the item price floors at 0 everywhere', async () => {
    const tea = A.items.find((i) => i.name === 'چای')!.id;                                  // base price 60,000
    const r = await owner.put(`/api/menu/items/${tea}/options`).send({ variants: [{ name: 'نمونه', priceDelta: -90000, recipeFactor: 1, isDefault: true }], addons: [] }).expect(200);
    const menu = (await request(app.getHttpServer()).get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
    const it = menu.categories.flatMap((c: any) => c.items).find((i: any) => i.id === tea);
    expect(it.price).toBe(0); expect(it.variants[0].price).toBe(0);                             // customer side
    const o = await newOrder('Z1');
    expect((await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: tea }).expect(201)).body.line.price).toBe(0);   // cashier side: same
    await owner.put(`/api/menu/items/${tea}/options`).send({ variants: [], addons: [] }).expect(200);
    expect(r.body.variants).toHaveLength(1);
  });

  it('factors and quantities too small to store are rejected up front (not as a database error)', async () => {
    await owner.put(`/api/menu/items/${latte}/options`).send({ variants: [{ name: 'ریز', priceDelta: 0, recipeFactor: 0.0004 }], addons: [] }).expect(400);
    const milk = (await owner.get('/api/ingredients')).body.find((i: any) => i.name === 'شیر').id;
    await owner.put(`/api/menu/items/${latte}/recipe`).send({ lines: [{ ingredientId: milk, qty: 0.0004 }] }).expect(400);
    await owner.put(`/api/menu/addons/00000000-0000-4000-8000-000000000000/recipe`).send({ lines: [{ ingredientId: milk, qty: 0.0001 }] }).expect(400);
  });

  it('stock follows the recipe in force WHEN THE FOOD IS COOKED (send time); the price is fixed when the line is entered; the return is exactly what was taken', async () => {
    const tea = A.items.find((i) => i.name === 'چای')!.id;
    const sugarId = (await owner.get('/api/ingredients')).body.find((i: any) => i.name === 'شکر').id;
    const teaLeaf = (await owner.get('/api/ingredients')).body.find((i: any) => i.name === 'چای خشک').id;
    await owner.put(`/api/menu/items/${tea}/recipe`).send({ lines: [{ ingredientId: teaLeaf, qty: 4 }] }).expect(200);
    const o = await newOrder('R1');
    const line = (await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: tea, qty: 2 }).expect(201)).body.line;   // price 60,000 each, fixed now
    await owner.put(`/api/menu/items/${tea}/recipe`).send({ lines: [{ ingredientId: teaLeaf, qty: 6 }, { ingredientId: sugarId, qty: 10 }] }).expect(200); // recipe edited before sending
    const [leaf0, sugar0] = [await bal('چای خشک'), await bal('شکر')];
    await cashier.post(`/api/order-lines/${line.id}/transition`).send({ action: 'send' }).expect(200);
    expect(leaf0 - (await bal('چای خشک'))).toBeCloseTo(12, 3);                                 // the NEW recipe (6 g x 2)
    expect(sugar0 - (await bal('شکر'))).toBeCloseTo(20, 3);
    expect((await cashier.get(`/api/orders/${o}`)).body.subtotal).toBe(120000);                 // price unchanged
    await owner.put(`/api/menu/items/${tea}/recipe`).send({ lines: [] }).expect(200);           // recipe edited AGAIN after the stock was taken
    await cashier.post(`/api/order-lines/${line.id}/transition`).send({ action: 'cancel' }).expect(200);
    expect(await bal('چای خشک')).toBeCloseTo(leaf0, 3); expect(await bal('شکر')).toBeCloseTo(sugar0, 3);   // returned exactly what was consumed
  });

  it('editing recipes while sends are in flight never errors or deadlocks', async () => {
    const dough = A.items.find((i) => i.name === 'نوشابه')!.id;
    const can = (await owner.get('/api/ingredients')).body.find((i: any) => i.name === 'نوشابه (قوطی)').id;
    const ords: string[] = [];
    for (let i = 0; i < 6; i++) { const o = await newOrder('RC' + i); await cashier.post(`/api/orders/${o}/lines`).send({ menuItemId: dough }).expect(201); ords.push(o); }
    const rs = await Promise.all([
      ...ords.map((o) => cashier.post(`/api/orders/${o}/send`)),
      ...[1, 2, 3, 4].map((n) => owner.put(`/api/menu/items/${dough}/recipe`).send({ lines: [{ ingredientId: can, qty: n }] })),
    ]);
    expect(rs.every((r) => r.status === 200)).toBe(true);                                       // a deadlock would be a 500
  });
});
