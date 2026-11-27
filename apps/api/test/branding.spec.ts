import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';
import { DbService } from '../src/platform/database/db.service';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
// minimal JPEG header with a real SOF0 segment (w x h) so the server's header-based size check can read it
const jpegBuf = (w: number, h: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), Buffer.alloc(64, 1)]);
const JPEG = jpegBuf(1200, 900).toString('base64');
const pngWithSize = (w: number, h: number) => { const b = Buffer.from(PNG, 'base64'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString('base64'); };

describe('customer menu: branding, photos, detail pages', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, cashier: any, bOwner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); cashier = await login(app, A.prefix + 'cashier'); bOwner = await login(app, B.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const pub = () => request(app.getHttpServer());
  const menu = async () => (await pub().get(`/api/public/menu/${A.branches[0].qr}`).expect(200)).body;
  const upload = (agent: any, data: string, kind = 'item') => agent.post('/api/media').send({ kind, data });

  it('uploads are validated by CONTENT: real images only, size-limited; SVG and fakes are refused', async () => {
    await upload(owner, PNG).expect(201);
    await upload(owner, JPEG).expect(201);
    await upload(owner, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')).expect(400);
    await upload(owner, Buffer.from('this is not an image at all, just text').toString('base64')).expect(400);
    await upload(owner, '!!!not-base64!!!!!!!!!!').expect(400);
    const big = Buffer.concat([jpegBuf(1200, 900), Buffer.alloc(1_600_000, 2)]).toString('base64');
    expect((await upload(owner, big)).status).toBe(413);
    await upload(cashier, PNG).expect(403);                                              // cashiers cannot upload
  });

  it('owner sets template, accent colour, tagline and logo; the public menu reflects it; bad values are rejected', async () => {
    const logo = (await upload(owner, PNG, 'logo').expect(201)).body.id;
    await owner.put('/api/branding').send({ accent: 'red' }).expect(400);
    await owner.put('/api/branding').send({ accent: '#12345' }).expect(400);
    await owner.put('/api/branding').send({ template: 'neon' }).expect(400);
    await owner.put('/api/branding').send({ tagline: 'x'.repeat(81) }).expect(400);
    await owner.put('/api/branding').send({ template: 'ivory', accent: '#8A5A44', tagline: 'قهوه و آرامش', logoId: logo, showImages: true }).expect(200);
    const b = (await menu()).branding;
    expect(b).toMatchObject({ template: 'ivory', accent: '#8A5A44', tagline: 'قهوه و آرامش', logo, showImages: true });
    await cashier.put('/api/branding').send({ template: 'noir' }).expect(403);           // only people with menu.branding
    await cashier.get('/api/branding').expect(403);
  });

  it('the logo is served publicly with safe, cacheable headers; an unreferenced upload is never served', async () => {
    const logo = (await menu()).branding.logo;
    const r = await pub().get(`/api/public/media/${logo}`).expect(200);
    expect(r.headers['content-type']).toBe('image/png'); expect(r.headers['cache-control']).toContain('immutable'); expect(r.headers['x-content-type-options']).toBe('nosniff');
    const orphan = (await upload(owner, JPEG).expect(201)).body.id;
    await pub().get(`/api/public/media/${orphan}`).expect(404);                           // uploaded but not used by the menu
    await pub().get('/api/public/media/not-a-uuid').expect(400);
    // replacing the logo removes the old file (no unbounded storage growth)
    const newLogo = (await upload(owner, JPEG, 'logo').expect(201)).body.id;
    await owner.put('/api/branding').send({ logoId: newLogo }).expect(200);
    await pub().get(`/api/public/media/${logo}`).expect(404);
    await pub().get(`/api/public/media/${newLogo}`).expect(200);
  });

  it('item photo + opt-in detail page: details are public only when the item is switched on; input is strictly validated', async () => {
    const [a, b] = [A.items[0].id, A.items[1].id];
    const img = (await upload(owner, JPEG).expect(201)).body.id;
    await owner.patch(`/api/menu/items/${a}`).send({ imageId: img, showDetails: true, details: { long: 'شرح کامل', ingredients: ['برنج', 'زعفران'], allergens: ['dairy', 'nuts'], calories: 800, portion: 'یک نفر', tags: ['chef'] }, prepMinutes: 15 }).expect(200);
    await owner.patch(`/api/menu/items/${a}`).send({ details: { prepMin: 15 } }).expect(400);            // prep time moved out of the free-form details (one source of truth)
    await owner.patch(`/api/menu/items/${b}`).send({ showDetails: false, details: { long: 'مخفی: نباید عمومی شود' } }).expect(200);
    const items = (await menu()).categories.flatMap((c: any) => c.items);
    const ia = items.find((i: any) => i.id === a), ib = items.find((i: any) => i.id === b);
    expect(ia).toMatchObject({ image: img, showDetails: true }); expect(ia.details.allergens).toEqual(['dairy', 'nuts']);
    expect(ia.details.prepMin).toBe(15);                                                                         // the operational prep time is shown to customers on the detail page
    expect(ib.showDetails).toBe(false); expect(ib.details).toBeNull();                      // private text never leaks
    await pub().get(`/api/public/media/${img}`).expect(200);
    await owner.patch(`/api/menu/items/${a}`).send({ details: { evil: '<script>' } }).expect(400);            // unknown key
    await owner.patch(`/api/menu/items/${a}`).send({ details: { allergens: ['plutonium'] } }).expect(400);
    await owner.patch(`/api/menu/items/${a}`).send({ details: { calories: -5 } }).expect(400);
    await cashier.patch(`/api/menu/items/${a}`).send({ showDetails: false }).expect(403);
  });

  it('tenant isolation: another restaurant cannot use or read your media; public media of an inactive item is not served', async () => {
    const mine = (await upload(owner, PNG).expect(201)).body.id;
    await owner.patch(`/api/menu/items/${A.items[2].id}`).send({ imageId: mine }).expect(200);
    await bOwner.patch(`/api/menu/items/${B.items[0].id}`).send({ imageId: mine }).expect(400);   // composite FK: media belongs to tenant A
    await bOwner.put('/api/branding').send({ logoId: mine }).expect(400);
    await pub().get(`/api/public/media/${mine}`).expect(200);
    await owner.patch(`/api/menu/items/${A.items[2].id}`).send({ active: false }).expect(200);
    await pub().get(`/api/public/media/${mine}`).expect(404);                                  // item hidden => its photo is hidden too
  });

  it('image DIMENSIONS are bounded server-side (a tiny file cannot claim a gigantic bitmap)', async () => {
    await upload(owner, pngWithSize(60000, 60000)).expect(400);
    await upload(owner, pngWithSize(4097, 100)).expect(400);
    await upload(owner, Buffer.concat([jpegBuf(9000, 9000)]).toString('base64')).expect(400);
    await upload(owner, pngWithSize(0, 10)).expect(400);
    const ok = await upload(owner, pngWithSize(1200, 900)).expect(201);
    expect(ok.body).toMatchObject({ width: 1200, height: 900 });
  });

  it('turning "show photos" off hides item photos at the source (menu payload AND media URL); the logo stays', async () => {
    const img = (await upload(owner, JPEG).expect(201)).body.id;
    const logo = (await upload(owner, PNG, 'logo').expect(201)).body.id;
    await owner.patch(`/api/menu/items/${A.items[3].id}`).send({ imageId: img }).expect(200);
    await owner.put('/api/branding').send({ logoId: logo, showImages: true }).expect(200);
    await pub().get(`/api/public/media/${img}`).expect(200);
    await owner.put('/api/branding').send({ showImages: false }).expect(200);
    const items = (await menu()).categories.flatMap((c: any) => c.items);
    expect(items.every((i: any) => i.image === null)).toBe(true);
    await pub().get(`/api/public/media/${img}`).expect(404);
    await pub().get(`/api/public/media/${logo}`).expect(200);
    await owner.put('/api/branding').send({ showImages: true }).expect(200);
    await pub().get(`/api/public/media/${img}`).expect(200);
  });

  it('abandoned uploads are garbage-collected and each tenant has a media quota', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      await c.query("INSERT INTO media (tenant_id, kind, content_type, size_bytes, bytes, created_at) VALUES ($1,'item','image/png',1,'\\x00', now() - interval '3 hours')", [B.tenantId]);
      await c.query('COMMIT');
    } finally { c.release(); }
    const before = async () => { const k = await pool.connect(); try { await k.query('BEGIN'); await k.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]); const n = (await k.query('SELECT count(*)::int AS n FROM media')).rows[0].n; await k.query('ROLLBACK'); return n; } finally { k.release(); } };
    const n0 = await before();
    await upload(bOwner, PNG).expect(201);                     // this upload sweeps B's 3-hour-old orphan
    expect(await before()).toBe(n0);                            // +1 new, -1 swept
    const k = await pool.connect();
    try { await k.query('BEGIN'); await k.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      await k.query("INSERT INTO media (tenant_id, kind, content_type, size_bytes, bytes) SELECT $1,'item','image/png',1,'\\x00' FROM generate_series(1, 320)", [B.tenantId]); await k.query('COMMIT'); } finally { k.release(); }
    expect((await upload(bOwner, PNG)).status).toBe(409);       // quota reached
  });

  it('the large JSON body limit applies ONLY to the upload route', async () => {
    const huge = 'x'.repeat(200_000);
    await owner.post('/api/menu/categories').send({ name: huge }).expect(413);
    await cashier.post('/api/orders').send({ tableLabel: huge }).expect(413);
  });
});

describe('public menu micro-cache', () => {
  it('serves repeated guest reads from one query per TTL and still reflects a change after it expires', async () => {
    process.env.MENU_CACHE_TTL_MS = '400';
    const app = await createApp(); const pool = appPool(); const t = await seedTenant(pool);
    try {
      const owner = await login(app, t.prefix + 'owner');
      const url = `/api/public/menu/${t.branches[0].qr}`;
      const spy = jest.spyOn((app.get(DbService) as any).pool, 'query');
      const reads = await Promise.all(Array.from({ length: 20 }, () => request(app.getHttpServer()).get(url).expect(200)));
      expect(reads[0].headers['cache-control']).toBe('public, max-age=10');
      expect(spy.mock.calls.filter((c) => String(c[0]).includes('public_menu')).length).toBe(1);        // 20 guests, one query (single-flight)
      const item = t.items[0];
      const before = reads[0].body.categories.flatMap((c: any) => c.items).find((i: any) => i.id === item.id).price;
      await owner.patch(`/api/menu/items/${item.id}`).send({ price: before + 5000 }).expect(200);
      const stale = await request(app.getHttpServer()).get(url).expect(200);
      expect(stale.body.categories.flatMap((c: any) => c.items).find((i: any) => i.id === item.id).price).toBe(before);   // within the TTL: still cached
      await new Promise((r) => setTimeout(r, 450));
      const fresh = await request(app.getHttpServer()).get(url).expect(200);
      expect(fresh.body.categories.flatMap((c: any) => c.items).find((i: any) => i.id === item.id).price).toBe(before + 5000);
      await request(app.getHttpServer()).get('/api/public/menu/does-not-exist-token-123').expect(404);
    } finally { process.env.MENU_CACHE_TTL_MS = '0'; await app.close(); await pool.end(); }
  });
});
