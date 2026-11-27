import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

/** Restaurant-defined item attributes (tags, calories, anything) and preparation-time estimates. */
describe('dynamic attributes and preparation time', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, cashier: any, kitchen: any, bOwner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); cashier = await login(app, A.prefix + 'cashier'); kitchen = await login(app, A.prefix + 'kitchen'); bOwner = await login(app, B.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => A.items.find((i) => i.name === n)!.id;
  const pub = () => request(app.getHttpServer());

  it('a restaurant defines its own attributes: each type is validated, definitions are per restaurant, presets are one click', async () => {
    const tags = (await owner.post('/api/menu/attributes').send({ key: 'team_tags', label: 'برچسب‌های ما', type: 'multiselect', options: [{ value: 'signature', label: 'ویژهٔ ما' }, { value: 'family', label: 'خانوادگی' }] }).expect(201)).body.id;
    await owner.post('/api/menu/attributes').send({ key: 'caffeine_mg', label: 'کافئین', type: 'number', unit: 'mg' }).expect(201);
    await owner.post('/api/menu/attributes').send({ key: 'organic', label: 'ارگانیک', type: 'boolean' }).expect(201);
    await owner.post('/api/menu/attributes').send({ key: 'note', label: 'یادداشت', type: 'text', customerVisible: false }).expect(201);
    await owner.post('/api/menu/attributes').send({ key: 'team_tags', label: 'دوباره', type: 'text' }).expect(409);                 // key already used
    await owner.post('/api/menu/attributes').send({ key: 'Bad Key', label: 'x', type: 'text' }).expect(400);
    await owner.post('/api/menu/attributes').send({ key: 'pick', label: 'x', type: 'select' }).expect(400);                          // select needs options
    await owner.post('/api/menu/attributes').send({ key: 'plain', label: 'x', type: 'text', options: [{ value: 'a', label: 'a' }] }).expect(400);
    await cashier.post('/api/menu/attributes').send({ key: 'zzz', label: 'x', type: 'text' }).expect(403);
    expect((await owner.get('/api/menu/attributes/presets').expect(200)).body.length).toBeGreaterThan(5);
    expect((await owner.get('/api/menu/attributes').expect(200)).body.map((d: any) => d.key)).toEqual(expect.arrayContaining(['caffeine_mg', 'organic', 'team_tags', 'note', 'spice_level']));   // (+ the demo's own)
    expect((await bOwner.get('/api/menu/attributes').expect(200)).body.map((d: any) => d.key)).not.toContain('caffeine_mg');             // another restaurant has its own
    void tags;
  });

  it('item values are checked against the definitions; the menu returns them; unknown keys and wrong types are refused', async () => {
    const id = item('لاته');
    await owner.patch(`/api/menu/items/${id}`).send({ attributes: { team_tags: ['signature'], caffeine_mg: 120, organic: true, note: 'شیر ۳٪' }, prepMinutes: 6 }).expect(200);
    const m = (await owner.get('/api/menu').set('x-branch-id', A.branches[0].id).expect(200)).body.items.find((i: any) => i.id === id);
    expect(m).toMatchObject({ prepMinutes: 6, attributes: { team_tags: ['signature'], caffeine_mg: 120, organic: true, note: 'شیر ۳٪' } });
    for (const bad of [{ nope: 1 }, { caffeine_mg: 'زیاد' }, { organic: 'yes' }, { team_tags: ['not-an-option'] }, { team_tags: 'signature' }, { note: 'x'.repeat(201) }])
      await owner.patch(`/api/menu/items/${id}`).send({ attributes: bad }).expect(400);
    await owner.patch(`/api/menu/items/${id}`).send({ prepMinutes: 999 }).expect(400);
    await owner.patch(`/api/menu/items/${id}`).send({ attributes: { organic: true, note: 'شیر ۳٪', caffeine_mg: null, team_tags: [] } }).expect(200);   // the editor sends the whole set; empty values are dropped
    expect((await owner.get('/api/menu').set('x-branch-id', A.branches[0].id)).body.items.find((i: any) => i.id === id).attributes).toEqual({ organic: true, note: 'شیر ۳٪' });
    await cashier.patch(`/api/menu/items/${id}`).send({ attributes: { organic: false } }).expect(403);
  });

  it('options can grow, but one that items use cannot be removed; a switched-off attribute stops accepting values but keeps what is stored', async () => {
    const tags = (await owner.get('/api/menu/attributes').expect(200)).body.find((d: any) => d.key === 'team_tags');
    const id = item('چای');
    await owner.patch(`/api/menu/items/${id}`).send({ attributes: { team_tags: ['family'] } }).expect(200);
    await owner.patch(`/api/menu/attributes/${tags.id}`).send({ options: [...tags.options, { value: 'seasonal', label: 'فصلی' }] }).expect(200);
    await owner.patch(`/api/menu/attributes/${tags.id}`).send({ options: [{ value: 'signature', label: 'ویژهٔ ما' }, { value: 'seasonal', label: 'فصلی' }] }).expect(409).then((r: any) => expect(r.body.code).toBe('option_in_use'));
    await owner.patch(`/api/menu/attributes/${tags.id}`).send({ active: false }).expect(200);
    await owner.patch(`/api/menu/items/${id}`).send({ attributes: { team_tags: ['seasonal'] } }).expect(400);
    await owner.patch(`/api/menu/attributes/${tags.id}`).send({ active: true }).expect(200);
  });

  it('customers see only the attributes the restaurant chose to show (and the prep time on the detail page)', async () => {
    const id = item('لاته');
    await owner.patch(`/api/menu/items/${id}`).send({ showDetails: true, details: { long: 'شرح' }, attributes: { team_tags: ['signature'], caffeine_mg: 90, note: 'خصوصی: نباید دیده شود' }, prepMinutes: 7 }).expect(200);
    const pubMenu = (await pub().get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
    const it = pubMenu.categories.flatMap((c: any) => c.items).find((i: any) => i.id === id);
    expect(it.attributes).toEqual({ team_tags: ['signature'], caffeine_mg: 90 });                      // the internal note never reaches customers
    expect(pubMenu.attributeDefs.map((d: any) => d.key)).toEqual(expect.arrayContaining(['team_tags', 'caffeine_mg']));
    expect(pubMenu.attributeDefs.map((d: any) => d.key)).not.toContain('note');
    expect(it.details.prepMin).toBe(7);
    expect(JSON.stringify(pubMenu)).not.toContain('خصوصی');
  });

  it('a sent line carries the estimate it was given and how busy the kitchen was; the order shows when it should be ready', async () => {
    const tea = item('چای');
    await owner.patch(`/api/menu/items/${tea}`).send({ prepMinutes: 4 }).expect(200);
    const oid = (await cashier.post('/api/orders').send({ tableLabel: 'P1' }).expect(201)).body.id;
    const l = (await cashier.post(`/api/orders/${oid}/lines`).send({ menuItemId: tea }).expect(201)).body.line;
    expect(l.estimatedMin).toBeNull();                                                                  // not sent yet: no promise made
    await owner.patch(`/api/menu/items/${tea}`).send({ prepMinutes: 30 }).expect(200);                    // the menu changes later: this line keeps its own number
    await cashier.post(`/api/orders/${oid}/send`).expect(200);
    const o = (await cashier.get(`/api/orders/${oid}`).expect(200)).body;
    expect(o.lines[0].estimatedMin).toBe(4);
    const ready = new Date(o.lines[0].etaAt).getTime() - new Date(o.lines[0].sentAt).getTime();
    expect(ready).toBe(4 * 60_000); expect(o.etaAt).toBe(o.lines[0].etaAt);
    const k = (await kitchen.get('/api/kitchen/lines').expect(200)).body.find((x: any) => x.id === o.lines[0].id);
    expect(k.etaAt).toBe(o.etaAt);                                                                       // the kitchen sees the same promise
    const { Pool: P } = await import('pg'); const op = new P({ connectionString: process.env.MIGRATE_DATABASE_URL });
    const row = (await op.query('SELECT prep_estimate_source, queue_depth_at_send FROM ordering.order_items WHERE id = $1', [o.lines[0].id])).rows[0]; await op.end();
    expect(row.prep_estimate_source).toBe('rule'); expect(row.queue_depth_at_send).toBeGreaterThanOrEqual(0);
    // once cooked, the promise is over
    await kitchen.post(`/api/order-lines/${o.lines[0].id}/transition`).send({ action: 'ready' }).expect(200);
    expect((await cashier.get(`/api/orders/${oid}`)).body.lines[0].etaAt).toBeNull();
  });
});
