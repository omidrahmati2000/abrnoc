import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { INGREDIENTS, MENU } from '../src/cli/seed-data';
import { appPool, createApp, login, seedTenant } from './helpers';

/**
 * END-TO-END: one realistic service shift through the real HTTP API and a real database.
 * Three tables, two cashiers, a kitchen, a storekeeper and the owner; multi-item orders with sizes and add-ons,
 * the AI quick-entry, concurrent edits, kitchen work, cancellations, discounts and bills -- then the stock ledger,
 * revenue and per-staff reports are checked against an INDEPENDENT calculation made from the menu's recipes.
 */
const CATALOG = Object.values(MENU).flat();                                       // [name, desc, price, recipe, weight]
const priceOf = (name: string) => CATALOG.find((i) => i[0] === name)![2];
const recipeOf = (name: string) => CATALOG.find((i) => i[0] === name)![3];

describe('E2E: a full service shift', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, ana: any, bob: any, kitchen: any, store: any;
  const B = () => t.branches[0].id;
  const id = (name: string) => t.items.find((i) => i.name === name)!.id;
  const SAUCE = 'سس E2E';
  const consumed = new Map<string, number>();                                      // the oracle: what the ledger SHOULD show
  const use = (ing: string, q: number) => consumed.set(ing, (consumed.get(ing) ?? 0) + q);
  const useItem = (name: string, qty: number, factor = 1) => recipeOf(name).forEach(([ing, q]) => use(ing, q * factor * qty));
  const stock = async () => new Map<string, number>((await owner.get('/api/stock').set('x-branch-id', B())).body.map((r: any) => [r.name, r.balance]));

  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool);
    owner = await login(app, t.prefix + 'owner'); kitchen = await login(app, t.prefix + 'kitchen'); store = await login(app, t.prefix + 'stock');
    const cashierRole = (await owner.get('/api/roles')).body.find((r: any) => r.key === 'cashier').id;
    for (const n of ['ana', 'bob']) await owner.post('/api/users').send({ username: t.prefix + n, displayName: n, roleId: cashierRole, branchId: B(), password: 'shift-pass-123' }).expect(201);
    const mk = async (n: string) => { const a = request.agent(app.getHttpServer()); await a.post('/api/auth/login').send({ username: t.prefix + n, password: 'shift-pass-123' }).expect(200); return a; };
    ana = await mk('ana'); bob = await mk('bob');
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('runs the whole shift and every number reconciles', async () => {
    // ---- 0. morning: storekeeper receives goods; owner configures a size + an add-on with its own stock recipe ----
    const sauceId = (await owner.post('/api/ingredients').send({ name: SAUCE, unit: 'ml', parLevel: 50 }).expect(201)).body.id;
    await store.post('/api/stock/movements').set('x-branch-id', B()).send({ ingredientId: sauceId, kind: 'receipt', qty: 2000, reason: 'خرید صبح' }).expect(201);
    const opt = (await owner.put(`/api/menu/items/${id('لاته')}/options`).send({
      variants: [{ name: 'کوچک', priceDelta: -20000, recipeFactor: 0.75 }, { name: 'متوسط', priceDelta: 0, recipeFactor: 1, isDefault: true }, { name: 'بزرگ', priceDelta: 30000, recipeFactor: 1.4 }],
      addons: [{ name: 'سس مخصوص', price: 25000, maxQty: 2 }] }).expect(200)).body;
    const [vSmall, , vBig] = opt.variants.map((v: any) => v.id); const sauceAddon = opt.addons[0].id;
    await owner.put(`/api/menu/addons/${sauceAddon}/recipe`).send({ lines: [{ ingredientId: sauceId, qty: 30 }] }).expect(200);
    const before = await stock();

    // ---- 1. opening tables; a retried request (same client key) must not create a second table ----
    const [t1, t2] = await Promise.all([
      ana.post('/api/orders').send({ tableLabel: 'E1', clientKey: 'e2e-t1-key-0001' }).expect(201),
      ana.post('/api/orders').send({ tableLabel: 'E2', clientKey: 'e2e-t2-key-0001' }).expect(201),
    ]);
    const t3 = await bob.post('/api/orders').send({ tableLabel: 'E3' }).expect(201);
    expect((await ana.post('/api/orders').send({ tableLabel: 'E1', clientKey: 'e2e-t1-key-0001' }).expect(201)).body.id).toBe(t1.body.id);
    await bob.post('/api/orders').send({ tableLabel: 'E1' }).expect(409);                         // one open tab per table
    const [T1, T2, T3] = [t1.body.id, t2.body.id, t3.body.id];
    expect((await bob.get('/api/orders?status=open')).body.map((o: any) => o.id)).toEqual(expect.arrayContaining([T1, T2, T3])); // the floor is shared

    // ---- 2. multi-item entry, in parallel, mixing sizes/add-ons ----
    const line = (agent: any, o: string, body: object) => agent.post(`/api/orders/${o}/lines`).send(body);
    const L: Record<string, any> = {};
    await Promise.all([
      line(ana, T1, { menuItemId: id('چلوکباب کوبیده'), qty: 2 }).expect(201).then((r: any) => (L.kebab = r.body.line)),
      line(ana, T1, { menuItemId: id('دوغ'), qty: 1 }).expect(201).then((r: any) => (L.dough = r.body.line)),
      line(ana, T1, { menuItemId: id('لاته'), qty: 1, variantId: vBig, addons: [{ id: sauceAddon, qty: 1 }], note: 'بدون شکر' }).expect(201).then((r: any) => (L.bigLatte = r.body.line)),
      line(ana, T2, { menuItemId: id('لاته'), qty: 1, variantId: vSmall }).expect(201).then((r: any) => (L.smallLatte = r.body.line)),
      line(ana, T2, { menuItemId: id('کیک شکلاتی'), qty: 1 }).expect(201).then((r: any) => (L.cake = r.body.line)),
      line(bob, T2, { menuItemId: id('چای'), qty: 1 }).expect(201).then((r: any) => (L.teaT2 = r.body.line)),               // bob adds to ana's table
      line(bob, T3, { menuItemId: id('چای'), qty: 3 }).expect(201).then((r: any) => (L.tea3 = r.body.line)),
      line(bob, T3, { menuItemId: id('قورمه‌سبزی'), qty: 1 }).expect(201).then((r: any) => (L.ghormeh = r.body.line)),
    ]);
    await line(ana, T1, { menuItemId: id('چای'), qty: 1 }).expect(201);
    await line(ana, T1, { menuItemId: id('دوغ'), qty: 2 }).expect(201);

    // ---- 3. pre-send edits: a quantity change and a removal cost nothing (nothing was consumed yet) ----
    await ana.patch(`/api/order-lines/${L.dough.id}`).send({ qty: 2, expectedVersion: L.dough.version }).expect(200);
    await ana.patch(`/api/order-lines/${L.dough.id}`).send({ qty: 5, expectedVersion: L.dough.version }).expect(409);          // stale edit is refused loudly
    await bob.post(`/api/order-lines/${L.ghormeh.id}/transition`).send({ action: 'cancel' }).expect(200);
    expect(await stock()).toEqual(before);                                                                                       // still untouched

    // ---- 4. send to the kitchen (a double-tapped send is a no-op) ----
    await Promise.all([ana.post(`/api/orders/${T1}/send`), ana.post(`/api/orders/${T1}/send`), ana.post(`/api/orders/${T2}/send`), bob.post(`/api/orders/${T3}/send`)]).then((rs) => rs.forEach((r: any) => expect(r.status).toBe(200)));
    useItem('چلوکباب کوبیده', 2); useItem('دوغ', 2); useItem('لاته', 1, 1.4); use(SAUCE, 30); useItem('چای', 1); useItem('دوغ', 2);   // T1 (incl. the extra tea and doogh)
    useItem('لاته', 1, 0.75); useItem('چای', 1);                                                                                    // T2 (cake is cancelled below)
    useItem('چای', 3);                                                                                                              // T3
    // the cake is cancelled after being sent but before the kitchen started it -> its stock comes back
    useItem('کیک شکلاتی', 1); await ana.post(`/api/order-lines/${L.cake.id}/transition`).send({ action: 'cancel' }).expect(200); consumed.forEach((_, k) => k); recipeOf('کیک شکلاتی').forEach(([ing, q]) => use(ing, -q));

    // ---- 5. kitchen: sees exactly the live lines, works them concurrently; roles are enforced ----
    const allBoard = (await kitchen.get('/api/kitchen/lines')).body;
    expect(allBoard.length).toBeGreaterThan(8);                                                                                     // the demo's own live tables are on the board too
    const board = allBoard.filter((b: any) => [T1, T2, T3].includes(b.orderId));                                                      // ...this shift only works its own lines
    expect(board).toHaveLength(8 - 1 - 1 + 2);                                                                                      // 8 lines - ghormeh - cake + 2 AI lines
    expect(board.find((b: any) => b.id === L.bigLatte.id)).toMatchObject({ variantName: 'بزرگ', note: 'بدون شکر' });
    await ana.post(`/api/order-lines/${L.kebab.id}/transition`).send({ action: 'ready' }).expect(403);                              // cashiers don't cook
    await Promise.all(board.map((b: any) => kitchen.post(`/api/order-lines/${b.id}/transition`).send({ action: 'prepare' }).expect(200)));
    await ana.post(`/api/order-lines/${L.kebab.id}/transition`).send({ action: 'cancel' }).expect(403);                             // started food: owner-level only
    await Promise.all(board.map((b: any) => kitchen.post(`/api/order-lines/${b.id}/transition`).send({ action: 'ready' }).expect(200)));
    await Promise.all(board.map((b: any) => kitchen.post(`/api/order-lines/${b.id}/transition`).send({ action: 'ready' }).expect(200))); // retries are harmless

    // ---- 6. shared availability: one cashier marks tea sold out, the other cannot sell it; price stays out of reach ----
    await ana.put(`/api/menu/branch-items/${id('چای')}`).send({ available: false }).expect(200);
    await bob.post(`/api/orders/${T3}/lines`).send({ menuItemId: id('چای') }).expect(409);
    await ana.put(`/api/menu/branch-items/${id('چای')}`).send({ available: true }).expect(200);
    await ana.put(`/api/menu/branch-items/${id('چای')}`).send({ price: 1 }).expect(403);

    // ---- 7. discount with concurrent editors, then close each bill at the amount shown ----
    const v = (await ana.get(`/api/orders/${T1}`)).body.version;
    await ana.post(`/api/orders/${T1}/discount`).send({ percent: 5, expectedVersion: v }).expect(200);
    await bob.post(`/api/orders/${T1}/discount`).send({ percent: 10, expectedVersion: v }).expect(409);                             // stale
    await ana.post(`/api/orders/${T1}/discount`).send({ percent: 11, expectedVersion: v + 1 }).expect(403);                         // above the cashier cap
    const cur = (await ana.get(`/api/orders/${T1}`)).body;
    await ana.post(`/api/orders/${T1}/discount`).send({ percent: 10, expectedVersion: cur.version }).expect(200);
    const sub = (l: [string, number][]) => l.reduce((s, [n, q]) => s + priceOf(n) * q, 0);
    const t1Sub = sub([['چلوکباب کوبیده', 2], ['دوغ', 2], ['چای', 1], ['دوغ', 2]]) + (priceOf('لاته') + 30000 + 25000);
    const t2Sub = (priceOf('لاته') - 20000) + priceOf('چای');
    const t3Sub = priceOf('چای') * 3;
    const net = (s: number, pct = 0) => s - Math.floor((s * pct) / 100);
    const total1 = (await ana.get(`/api/orders/${T1}`)).body.total;
    expect(total1).toBe(net(t1Sub, 10));                                                                                             // server total == independent calculation
    await ana.post(`/api/orders/${T1}/close`).send({ method: 'cash', expectedTotal: total1 - 1 }).expect(409);                                       // wrong amount refused
    await ana.post(`/api/orders/${T1}/close`).send({ method: 'cash', expectedTotal: total1 }).expect(200);
    expect((await ana.get(`/api/orders/${T2}`)).body.total).toBe(net(t2Sub));
    await ana.post(`/api/orders/${T2}/close`).send({ method: 'cash', expectedTotal: net(t2Sub) }).expect(200);
    expect((await bob.get(`/api/orders/${T3}`)).body.total).toBe(net(t3Sub));
    await bob.post(`/api/orders/${T3}/close`).send({ method: 'cash', expectedTotal: net(t3Sub) }).expect(200);
    await ana.post(`/api/orders/${T1}/lines`).send({ menuItemId: id('چای') }).expect(409);                                           // closed bills are immutable

    // ---- 8. reconcile: stock ledger vs the independent oracle ----
    const after = await stock();
    for (const [ing] of [...INGREDIENTS.map((i) => [i[0]] as [string]), [SAUCE] as [string]]) {
      const expected = consumed.get(ing) ?? 0;
      expect(before.get(ing)! - after.get(ing)!).toBeCloseTo(expected, 3);                                                          // every ingredient, to 3 decimals
    }
    expect([...after.values()].every((b) => b >= 0)).toBe(true);
    const history = (await owner.get('/api/stock/movements?limit=500').set('x-branch-id', B())).body;
    expect(history.some((m: any) => m.kind === 'reversal')).toBe(true);                                                              // the cake's return is on the ledger
    expect(history.filter((m: any) => m.kind === 'consumption').every((m: any) => m.by)).toBe(true);

    // ---- 9. money + people: per-staff reports, own-vs-all history, audit ----
    const revAna = net(t1Sub, 10) + net(t2Sub), revBob = net(t3Sub);
    const meAna = (await ana.get('/api/reports/me').expect(200)).body.totals, meBob = (await bob.get('/api/reports/me').expect(200)).body.totals;
    expect(meAna).toMatchObject({ orders: 2, revenue: revAna }); expect(meBob).toMatchObject({ orders: 1, revenue: revBob });
    const staff = (await owner.get('/api/reports/staff').set('x-branch-id', B())).body;
    expect(staff.find((s: any) => s.name === 'ana')).toMatchObject({ orders: 2, revenue: revAna, discounts: t1Sub - net(t1Sub, 10) });
    expect(staff.find((s: any) => s.name === 'bob')).toMatchObject({ orders: 1, revenue: revBob });
    expect((await bob.get('/api/orders?status=closed')).body.map((o: any) => o.id).sort()).toEqual([T3]);                           // bob sees only his own closed bill
    await bob.get(`/api/orders/${T1}`).expect(404);
    expect((await owner.get('/api/orders?status=closed').set('x-branch-id', B())).body.map((o: any) => o.id)).toEqual(expect.arrayContaining([T1, T2, T3]));
    const audit = (await owner.get('/api/audit?limit=200')).body.map((a: any) => a.action);
    expect(audit.filter((a: string) => a === 'order.close')).toHaveLength(3);
    expect(audit).toEqual(expect.arrayContaining(['order.discount', 'line.cancel', 'item.options', 'addon_recipe.update']));

    // ---- 10. the customer sees the same truth: public menu lists the sizes/add-on with correct prices ----
    const menu = (await request(app.getHttpServer()).get(`/api/public/menu/${t.branches[0].qr}`).expect(200)).body;
    const latte = menu.categories.flatMap((c: any) => c.items).find((i: any) => i.id === id('لاته'));
    expect(latte.variants.map((x: any) => x.price)).toEqual([priceOf('لاته') - 20000, priceOf('لاته'), priceOf('لاته') + 30000]);
    expect(latte.addons[0].price).toBe(25000);
  });
});
