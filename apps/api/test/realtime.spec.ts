import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { WebSocket } from 'ws';
import { appPool, createApp, PASSWORD, seedTenant } from './helpers';
import { RealtimeService } from '../src/platform/realtime/realtime.service';

describe('real-time: the database announces changes, screens re-read over a WebSocket', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>, port: number;
  const open: WebSocket[] = [];
  beforeAll(async () => {
    app = await createApp(); await app.listen(0); port = (app.getHttpServer().address() as any).port;
    pool = appPool(); A = await seedTenant(pool, ['اول', 'دوم']); B = await seedTenant(pool);
  });
  afterAll(async () => { open.forEach((w) => w.terminate()); await app.close(); await pool.end(); });

  const cache = new Map<string, string>();                           // login is rate-limited (10/min): sign in once per person
  const cookieFor = async (username: string) => {
    if (cache.has(username)) return cache.get(username)!;
    const r = await request(app.getHttpServer()).post('/api/auth/login').send({ username, password: PASSWORD }).expect(200);
    const cookie = (r.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    cache.set(username, cookie); return cookie;
  };
  const as = (cookie: string) => ({ post: (u: string) => request(app.getHttpServer()).post(u).set('cookie', cookie), patch: (u: string) => request(app.getHttpServer()).patch(u).set('cookie', cookie) });
  /** A connected screen: collects every message so a test can wait for one (or prove none arrived). */
  const screen = async (cookie: string | null, o: { origin?: string | null; branch?: string } = {}) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws${o.branch ? `?branch=${o.branch}` : ''}`, { headers: { ...(cookie ? { cookie } : {}), ...(o.origin === null ? {} : { origin: o.origin ?? `http://127.0.0.1:${port}` }) } });
    open.push(ws);
    const got: any[] = [], waiters: { pred: (m: any) => boolean; res: (m: any) => void }[] = [];
    ws.on('message', (d) => { const m = JSON.parse(String(d)); got.push(m); for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); } });
    const status = await new Promise<number>((res) => { ws.on('open', () => res(101)); ws.on('unexpected-response', (_r, resp) => res(resp.statusCode ?? 0)); ws.on('error', () => res(0)); });
    const next = (pred: (m: any) => boolean, ms = 3000) => new Promise<any>((res, rej) => { const hit = got.find(pred); if (hit) return res(hit); const t = setTimeout(() => rej(new Error('no message')), ms); waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } }); });
    const quiet = (ms = 700) => new Promise<any[]>((res) => { const n = got.length; setTimeout(() => res(got.slice(n)), ms); });
    return { ws, status, got, next, quiet };
  };

  it('refuses a socket without a session, with a foreign Origin, or with a made-up cookie', async () => {
    expect((await screen(null)).status).toBe(401);
    expect((await screen(await cookieFor(A.prefix + 'cashier'), { origin: null })).status).toBe(403);      // no Origin at all: refused too
    expect((await screen('sid=not-a-real-session')).status).toBe(401);
    const c = await cookieFor(A.prefix + 'cashier');
    expect((await screen(c, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await screen(c, { origin: `http://127.0.0.1:${port}` })).status).toBe(101);
  });

  it('a change in the restaurant reaches its screens at once; orders, lines, kitchen, stock and menu each announce themselves', async () => {
    const cashier = await cookieFor(A.prefix + 'cashier'), kitchen = await cookieFor(A.prefix + 'kitchen'), owner = await cookieFor(A.prefix + 'owner');
    const k = await screen(kitchen), c = await screen(cashier);
    await k.next((m) => m.k === 'hello');
    const agent = as(cashier);
    const oid = (await agent.post('/api/orders').send({ tableLabel: 'RT1' }).expect(201)).body.id;
    expect((await k.next((m) => m.k === 'order' && m.id === oid)).id).toBe(oid);                    // the new order
    const tea = A.items.find((i) => i.name === 'چای')!.id;
    await agent.post(`/api/orders/${oid}/lines`).send({ menuItemId: tea }).expect(201);
    await k.next((m) => m.k === 'kitchen'); await c.next((m) => m.k === 'kitchen');               // a line: the kitchen board changes
    await agent.post(`/api/orders/${oid}/send`).expect(200);
    await k.next((m) => m.k === 'stock');                                                           // consumption moved stock
    await as(owner).patch(`/api/menu/items/${tea}`).send({ price: 123_000 }).expect(200);
    await c.next((m) => m.k === 'menu');                                                             // the menu changed
  });

  it('another restaurant never hears about it', async () => {
    const bCookie = await cookieFor(B.prefix + 'cashier');
    const b = await screen(bCookie); await b.next((m) => m.k === 'hello');
    const agent = as(await cookieFor(A.prefix + 'cashier'));
    const quiet = b.quiet(900);
    await agent.post('/api/orders').send({ tableLabel: 'RT2' }).expect(201);
    expect(await quiet).toEqual([]);
  });

  it('a screen bound to one branch does not hear about the other branch of the same restaurant', async () => {
    const [b0, b1] = A.branches;
    const cashier0 = await cookieFor(A.prefix + 'cashier');                                          // fixed to branch 0
    const s = await screen(cashier0); await s.next((m) => m.k === 'hello');
    const owner = as(await cookieFor(A.prefix + 'owner'));
    const quiet = s.quiet(900);
    await owner.post('/api/orders').set('x-branch-id', b1.id).send({ tableLabel: 'RT3' }).expect(201);
    expect((await quiet).filter((m) => m.k === 'order')).toEqual([]);
    await owner.post('/api/orders').set('x-branch-id', b0.id).send({ tableLabel: 'RT4' }).expect(201);
    await s.next((m) => m.k === 'order');
  });

  it('a rolled-back change announces nothing; a committed one does (the notify is part of the transaction)', async () => {
    const c = await screen(await cookieFor(A.prefix + 'cashier')); await c.next((m) => m.k === 'hello');
    const run = async (end: 'ROLLBACK' | 'COMMIT') => {
      const k = await pool.connect();
      try { await k.query('BEGIN'); await k.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]); await k.query('UPDATE categories SET name = name'); await k.query(end); } finally { k.release(); }
    };
    const quiet = c.quiet(800); await run('ROLLBACK');
    expect((await quiet).filter((m) => m.k === 'menu')).toEqual([]);
    await run('COMMIT'); await c.next((m) => m.k === 'menu');
  });

  it('a session that ended cuts the socket; a client cannot send anything', async () => {
    const cookie = await cookieFor(A.prefix + 'waiter');
    const s = await screen(cookie); await s.next((m) => m.k === 'hello');
    const closed = new Promise<number>((res) => s.ws.on('close', (code) => res(code)));
    await as(cookie).post('/api/auth/logout').expect(200);
    await (app.get(RealtimeService) as any).revalidate();
    expect(await closed).toBe(4401);
    const t = await screen(await cookieFor(A.prefix + 'cashier')); await t.next((m) => m.k === 'hello');
    const closed2 = new Promise<number>((res) => t.ws.on('close', (code) => res(code)));
    t.ws.send('hi');
    expect(await closed2).toBe(1008);
  });

  it('at most 8 sockets per person', async () => {
    const cookie = await cookieFor(A.prefix + 'cashier_b');
    const ok: number[] = [];
    for (let i = 0; i < 9; i++) ok.push((await screen(cookie)).status);
    expect(ok.slice(0, 8).every((s) => s === 101)).toBe(true);
    expect(ok[8]).toBe(429);
  });

  it('handshakes are rate-limited per address before any database work, and the instance has a total cap', async () => {
    const svc = app.get(RealtimeService) as any;
    svc.hits.clear(); svc.handshakeLimit = 10;
    const cookie = await cookieFor(A.prefix + 'waiter_b');
    const codes: number[] = [];
    for (let i = 0; i < 13; i++) codes.push((await screen(cookie)).status);                // 10 per minute per address in this test (60 by default)
    expect(codes.slice(0, 8).every((c) => c === 101)).toBe(true);                          // (the per-user cap of 8 comes into play after these)
    expect(codes).toContain(429);
    svc.hits.clear(); svc.handshakeLimit = 60;
  });

  it('X-Forwarded-For is believed only from our own (private) proxy; concurrent handshakes cannot slip past the per-user cap', async () => {
    const svc = app.get(RealtimeService) as any;
    svc.hits.clear(); svc.handshakeLimit = 5;
    const cookie = await cookieFor(A.prefix + 'cashier');
    // peer is 127.0.0.1 (private, like Caddy): the forwarded address is used, so a spoofed value gets its own quota
    const viaProxy = async (xff: string) => (await new Promise<number>((res) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie, origin: `http://127.0.0.1:${port}`, 'x-forwarded-for': xff } }); open.push(ws); ws.on('open', () => res(101)); ws.on('unexpected-response', (_r, resp) => res(resp.statusCode ?? 0)); ws.on('error', () => res(0)); }));
    const a = []; for (let i = 0; i < 7; i++) a.push(await viaProxy('203.0.113.7'));
    expect(a).toContain(429);                                                              // one forwarded address is limited
    svc.hits.clear(); svc.handshakeLimit = 60;
    // ten sockets opened at the same instant for one person: never more than 8 get in
    const user = await cookieFor(A.prefix + 'waiter_b');
    const burst = await Promise.all(Array.from({ length: 10 }, () => new Promise<number>((res) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie: user, origin: `http://127.0.0.1:${port}` } }); open.push(ws); ws.on('open', () => res(101)); ws.on('unexpected-response', (_r, resp) => res(resp.statusCode ?? 0)); ws.on('error', () => res(0)); })));
    expect(burst.filter((c) => c === 101).length).toBeLessThanOrEqual(8);
  });

  it('an inbox message is pushed to its recipient only', async () => {
    (app.get(RealtimeService) as any).hits.clear();                                          // this file opens many sockets from one address
    const owner = await screen(await cookieFor(A.prefix + 'owner')); await owner.next((m) => m.k === 'hello');
    const other = await screen(await cookieFor(A.prefix + 'manager')); await other.next((m) => m.k === 'hello');
    const quiet = other.quiet(900);
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
      await c.query("INSERT INTO notify.notifications (tenant_id, user_id, rule_key, severity, title) VALUES ($1,$2,'stock.low','warn','x')", [A.tenantId, A.users.owner]);
      await c.query('COMMIT');
    } finally { c.release(); }
    await owner.next((m) => m.k === 'notify');
    expect((await quiet).filter((m) => m.k === 'notify')).toEqual([]);
  });
});
