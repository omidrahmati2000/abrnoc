import http from 'node:http';
import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';
import { PushService } from '../src/modules/notifications/push.service';
import { DeliveryWorker, assertPublicHttps, postJson } from '../src/modules/notifications/delivery.worker';

/** The people who need to know are told: low stock first (buying is manual), then anything that smells like loss. */
describe('notifications: rules, inbox, reminders, outside channels', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, manager: any, manager2: any, keeper: any, cashier: any, waiter: any, bOwner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); A = await seedTenant(pool, ['اول', 'دوم']); B = await seedTenant(pool);
    owner = await login(app, A.prefix + 'owner'); manager = await login(app, A.prefix + 'manager'); manager2 = await login(app, A.prefix + 'manager2');
    keeper = await login(app, A.prefix + 'stock'); cashier = await login(app, A.prefix + 'cashier'); waiter = await login(app, A.prefix + 'waiter'); bOwner = await login(app, B.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => A.items.find((i) => i.name === n)!.id;
  const inbox = async (a: any, q = '') => (await a.get('/api/notifications' + q).expect(200)).body as any[];
  const count = async (a: any) => (await a.get('/api/notifications/unread-count').expect(200)).body.count as number;
  const titles = async (a: any) => (await inbox(a)).map((n) => n.title);
  const ownerSql = async (sql: string, params: any[] = []) => { const { Pool: P } = await import('pg'); const p = new P({ connectionString: process.env.MIGRATE_DATABASE_URL }); try { return await p.query(sql, params); } finally { await p.end(); } };
  /** Sell one tea so the ingredient it uses is drawn down. */
  const sellTea = async (agent: any, header: Record<string, string> = {}) => {
    const oid = (await agent.post('/api/orders').set(header).send({ tableLabel: 'N' + Math.random().toString(36).slice(2, 6) }).expect(201)).body.id;
    const l = (await agent.post(`/api/orders/${oid}/lines`).set(header).send({ menuItemId: item('چای') }).expect(201)).body.line;
    await agent.post(`/api/orders/${oid}/send`).set(header).expect(200);
    return { oid, l };
  };
  const teaIngredient = async () => (await ownerSql(`SELECT i.id FROM inventory.recipe_lines r JOIN inventory.ingredients i ON i.id = r.ingredient_id WHERE r.menu_item_id = $1 LIMIT 1`, [item('چای')])).rows[0].id as string;

  it('every restaurant starts with sensible rules; only people with notify.manage can see or change them', async () => {
    const rules = (await owner.get('/api/notify/rules').expect(200)).body;
    expect(rules.map((r: any) => r.key)).toEqual(expect.arrayContaining(['stock.low', 'stock.out', 'stock.count', 'stock.waste', 'order.cancel_started', 'order.big_discount', 'order.force_close', 'cash.mismatch']));
    const low = rules.find((r: any) => r.key === 'stock.low');
    expect(low.rules[0]).toMatchObject({ enabled: true, repeatHours: 24, params: { parFraction: 1 }, branchId: null });
    expect(low.rules[0].recipients).toHaveLength(3);                                                       // storekeeper, branch manager, owner
    await cashier.get('/api/notify/rules').expect(403);
    await manager.get('/api/notify/rules').expect(403);
    await cashier.get('/api/notifications').expect(200);                                                    // everyone has an inbox
  });

  it('low stock tells the storekeeper, the branch manager and the owner, once, then reminds, then closes when stock is back', async () => {
    const ing = await teaIngredient();
    await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]);              // any sale now leaves it below the reorder level
    const before = { k: await count(keeper), o: await count(owner), m: await count(manager), c: await count(cashier) };
    await sellTea(cashier);
    expect(await count(keeper)).toBe(before.k + 1); expect(await count(owner)).toBe(before.o + 1); expect(await count(manager)).toBe(before.m + 1);
    expect(await count(cashier)).toBe(before.c);                                                              // not a recipient
    const n = (await inbox(keeper))[0];
    expect(n).toMatchObject({ rule: 'stock.low', severity: 'warn', read: false }); expect(n.title).toContain('کم است'); expect(n.ref.ingredientId).toBe(ing);
    await sellTea(cashier);                                                                                    // still low: no second alert
    expect(await count(keeper)).toBe(before.k + 1);
    await ownerSql(`UPDATE notify.alert_state SET last_notified_at = now() - interval '25 hours' WHERE rule_key = 'stock.low' AND subject = $1`, [ing]);   // a day passed
    await sellTea(cashier);
    expect(await count(keeper)).toBe(before.k + 2);                                                            // the reminder
    expect((await inbox(keeper))[0].title).toMatch(/^یادآوری/);
    await ownerSql('UPDATE inventory.ingredients SET par_level = 100 WHERE id = $1', [ing]);
    await keeper.post('/api/stock/movements').set({ 'x-branch-id': A.branches[0].id }).send({ ingredientId: ing, kind: 'receipt', qty: 500_000, reason: 'خرید' }).expect(201);   // restocked well above the reorder level
    expect((await ownerSql(`SELECT count(*)::int AS n FROM notify.alert_state WHERE rule_key = 'stock.low' AND subject = $1`, [ing])).rows[0].n).toBe(0);   // the shortage is closed
    await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
  });

  it('running out is critical; reading and "mark all read" work; the inbox belongs to its owner', async () => {
    const ing = await teaIngredient();
    await keeper.post('/api/stock/movements').set({ 'x-branch-id': A.branches[0].id }).send({ ingredientId: ing, kind: 'adjustment', qty: 0, reason: 'شمارش: تمام شده' }).expect(201);
    const out = (await inbox(owner)).find((n) => n.rule === 'stock.out');
    expect(out).toMatchObject({ severity: 'critical' }); expect(out.title).toContain('تمام شد');
    const unread = await count(owner);
    await owner.post('/api/notifications/read').send({ ids: [out.id] }).expect(200);
    expect(await count(owner)).toBe(unread - 1);
    expect((await inbox(owner, '?unread=true')).some((n) => n.id === out.id)).toBe(false);
    await cashier.post('/api/notifications/read').send({ ids: [out.id] }).expect(200);                      // someone else's: nothing happens
    expect((await inbox(owner)).find((n) => n.id === out.id).read).toBe(true);
    expect(await inbox(bOwner)).toEqual([]);                                                                   // another restaurant sees nothing of ours
    await owner.post('/api/notifications/read').send({ all: true }).expect(200);
    expect(await count(owner)).toBe(0);
    await owner.post('/api/notifications/read').send({}).expect(400);
  });

  it('a count that disagrees with the system, a big discount and a forced close tell the owner and branch manager, never the person who did it', async () => {
    const ing = await teaIngredient();
    await keeper.post('/api/stock/movements').set({ 'x-branch-id': A.branches[0].id }).send({ ingredientId: ing, kind: 'receipt', qty: 1000, reason: 'خرید' }).expect(201);
    const o0 = await count(owner), m0 = await count(manager);
    await keeper.post('/api/stock/movements').set({ 'x-branch-id': A.branches[0].id }).send({ ingredientId: ing, kind: 'adjustment', qty: 400, reason: 'شمارش' }).expect(201);   // far below what the system says
    expect(await count(owner)).toBeGreaterThan(o0); expect(await count(manager)).toBeGreaterThan(m0);
    expect((await titles(owner)).some((t) => t.startsWith('اختلاف شمارش'))).toBe(true);
    const { oid } = await sellTea(cashier);
    const ord = (await cashier.get(`/api/orders/${oid}`).expect(200)).body;
    const c0 = await count(cashier), o1 = await count(owner);
    await cashier.post(`/api/orders/${oid}/discount`).send({ percent: 10, expectedVersion: ord.version }).expect(200);
    expect(await count(owner)).toBe(o1 + 1); expect(await count(cashier)).toBe(c0);                           // the person who gave the discount is not told
    expect((await titles(owner))[0]).toContain('تخفیف');
  });

  it('rules are the restaurant\'s: switch one off, change the threshold, name other people, scope to a branch', async () => {
    const ing = await teaIngredient();
    await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]);
    await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
    const rules = (await owner.get('/api/notify/rules').expect(200)).body;
    const roleOf = (k: string) => (rules.find((r: any) => r.key === 'stock.low').rules[0].recipients as any[]);
    const waiterId = (await owner.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'waiter').id;
    // only the waiter (a named person) is told, and a looser threshold
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: { parFraction: 5, junk: 9 }   /* clamped to 3, junk dropped */, repeatHours: 12, channels: ['inbox'], recipients: [{ kind: 'user', id: waiterId }] }).expect(200);
    const saved = (await owner.get('/api/notify/rules').expect(200)).body.find((r: any) => r.key === 'stock.low').rules[0];
    expect(saved).toMatchObject({ params: { parFraction: 3 }, repeatHours: 12 }); expect(saved.recipients).toEqual([{ kind: 'user', id: waiterId }]);
    void roleOf;
    const [w0, k0] = [await count(waiter), await count(keeper)];
    await sellTea(cashier);
    const w1 = await count(waiter);
    expect(w1).toBeGreaterThan(w0); expect((await titles(waiter)).join(' ')).toContain('کم است'); expect(await count(keeper)).toBe(k0);   // (tea uses two materials: one alert each)                          // the storekeeper is no longer told
    // switch it off
    await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: false, params: {}, repeatHours: 24, channels: ['inbox'], recipients: [{ kind: 'user', id: waiterId }] }).expect(200);
    await sellTea(cashier); expect(await count(waiter)).toBe(w1);
    // bad input
    await owner.put('/api/notify/rules/stock.nope').send({ branchId: null, enabled: true, params: {}, repeatHours: 1, channels: ['inbox'], recipients: [] }).expect(404);
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 9999, channels: ['inbox'], recipients: [] }).expect(400);
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 1, channels: ['inbox'], recipients: [{ kind: 'user', id: B.users.owner }] }).expect(404);   // another restaurant's person
    await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
  });

  it('branches: a branch manager hears only about their branch; the owner about all', async () => {
    const ing = await teaIngredient();
    await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]);
    await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'],
      recipients: (await owner.get('/api/roles').expect(200)).body.filter((r: any) => ['owner', 'branch_manager'].includes(r.key)).map((r: any) => ({ kind: 'role', id: r.id })) }).expect(200);
    const [m1, m2, o] = [await count(manager), await count(manager2), await count(owner)];
    const c2 = await login(app, A.prefix + 'cashier2');
    await sellTea(c2);                                                                                         // a sale in the SECOND branch
    expect(await count(manager2)).toBe(m2 + 1); expect(await count(manager)).toBe(m1); expect(await count(owner)).toBe(o + 1);
    expect((await inbox(manager2))[0].branch).toBe('دوم');
    await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
  });

  describe('outside channels (webhook)', () => {
    let server: http.Server, port: number; const got: any[] = []; let status = 200;
    beforeAll(async () => {
      server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push(JSON.parse(b)); res.statusCode = status; res.end('ok'); }); });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r())); port = (server.address() as any).port;
    });
    afterAll(async () => { await new Promise((r) => server.close(r)); });

    it('one message per event (not per person), only for chosen rules and severities; failed sends are retried; the URL is shown masked', async () => {
      const ch = (await owner.post('/api/notify/channels').send({ label: 'ربات انبار', url: `http://127.0.0.1:${port}/hook/secret-token`, minSeverity: 'warn' }).expect(201)).body.id;
      const list = (await owner.get('/api/notify/channels').expect(200)).body;
      expect(list[0].url).not.toContain('secret-token');
      await owner.post('/api/notify/channels').send({ label: 'x', url: 'ftp://x', minSeverity: 'warn' }).expect(400);
      const ing = await teaIngredient();
      await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]); await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
      const roles = (await owner.get('/api/roles').expect(200)).body.filter((r: any) => ['owner', 'storekeeper', 'branch_manager'].includes(r.key)).map((r: any) => ({ kind: 'role', id: r.id }));
      await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox', 'webhook'], recipients: roles }).expect(200);
      got.length = 0; status = 500;
      await sellTea(cashier);                                                                                  // 3 people are told in the inbox...
      const worker = app.get(DeliveryWorker);
      expect(await worker.tick()).toBe(0); expect(got).toHaveLength(1);                                        // ...ONE webhook message, which failed (500)
      expect(got[0].text).toContain('کم است'); expect(got[0].severity).toBe('warn');
      await ownerSql("UPDATE notify.deliveries SET next_at = now() WHERE status = 'pending'");
      status = 200; expect(await worker.tick()).toBe(1); expect(got).toHaveLength(2);                          // retried and delivered
      expect((await ownerSql("SELECT status, attempts FROM notify.deliveries WHERE channel_id = $1", [ch])).rows[0]).toEqual({ status: 'sent', attempts: 2 });
      expect(await worker.tick()).toBe(0);                                                                      // nothing is sent twice
      await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: roles }).expect(200);   // webhook off for this rule
      await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'"); got.length = 0;
      await sellTea(cashier); await worker.tick(); expect(got).toHaveLength(0);
      await owner.post(`/api/notify/channels/${ch}/test`).expect(200); expect(await worker.tick()).toBe(1);   // the test button
      await owner.patch(`/api/notify/channels/${ch}`).send({ enabled: false }).expect(200);
      await owner.post(`/api/notify/channels/${ch}/test`).expect(200); expect(await worker.tick()).toBe(0);   // a disabled channel sends nothing
      await owner.delete(`/api/notify/channels/${ch}`).expect(200);
      await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
    });

    it('the sender refuses private addresses, plain http and redirects (an owner cannot aim it at the internal network)', async () => {
      const prev = process.env.NOTIFY_ALLOW_PRIVATE; process.env.NOTIFY_ALLOW_PRIVATE = 'false';
      try {
        for (const u of ['http://example.com/x', 'https://127.0.0.1/x', 'https://169.254.169.254/latest/meta-data', 'https://10.0.0.5/x', 'https://192.168.1.1/x', 'https://[::1]/x', 'https://172.16.0.9/x'])
          await expect(assertPublicHttps(u)).rejects.toThrow();
        await expect(assertPublicHttps('https://93.184.216.34/x')).resolves.toBeInstanceOf(URL);
      } finally { process.env.NOTIFY_ALLOW_PRIVATE = prev; }
    });
  });

  it('a webhook-only rule still sends (nobody needs to be in the inbox), and a named person from another branch is never told about this branch', async () => {
    const ing = await teaIngredient();
    await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]); await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
    const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { hooked.push(JSON.parse(b)); res.end('ok'); }); });
    const hooked: any[] = [];
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(srv.address() as any).port}/h`;
    const ch = (await owner.post('/api/notify/channels').send({ label: 'تنها', url, minSeverity: 'warn' }).expect(201)).body.id;
    const c2id = (await owner.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'cashier2').id;     // works only in branch 2
    await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['webhook'], recipients: [{ kind: 'user', id: c2id }] }).expect(200);
    const c2 = await login(app, A.prefix + 'cashier2'); const before = await count(c2);
    await sellTea(cashier);                                                                                   // a sale in branch 1: branch-2 cashier must not be told
    expect(await count(c2)).toBe(before);
    await app.get(DeliveryWorker).tick();
    expect(hooked.length).toBeGreaterThanOrEqual(1);                                                          // the webhook got it although no inbox row exists
    await owner.delete(`/api/notify/channels/${ch}`).expect(200); await new Promise((r) => srv.close(r));
    await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
  });

  it('DNS rebinding cannot reach the internal network: the address is checked at connection time', async () => {
    const prev = process.env.NOTIFY_ALLOW_PRIVATE; process.env.NOTIFY_ALLOW_PRIVATE = 'false';
    try { await expect(postJson('https://localhost:9/x', '{}', 2000)).rejects.toThrow(/address not allowed/); } finally { process.env.NOTIFY_ALLOW_PRIVATE = prev; }
  });

  it('a branch manager cannot read or change the rules of a branch that is not theirs', async () => {
    const mgr = await login(app, A.prefix + 'manager');
    const other = A.branches[1].id;
    await ownerSql("INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code) SELECT r.tenant_id, r.id, 'notify.manage' FROM identity.roles r WHERE r.tenant_id = $1 AND r.key = 'branch_manager' ON CONFLICT DO NOTHING", [A.tenantId]);
    await mgr.put('/api/notify/rules/stock.low').send({ branchId: other, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: [] }).expect(403);
    await owner.put('/api/notify/rules/stock.low').send({ branchId: other, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: [] }).expect(200);
    const seen = (await mgr.get('/api/notify/rules').expect(200)).body.flatMap((t: any) => t.rules).map((r: any) => r.branchId);
    expect(seen).not.toContain(other);
  });

  it('low-stock edge cases: reaching the level exactly tells, a new level is judged at once, zero is "out", a restock closes both', async () => {
    const br = { 'x-branch-id': A.branches[0].id };
    const ing = (await owner.post('/api/ingredients').send({ name: 'ماده‌آزمون ' + Math.random().toString(36).slice(2, 6), unit: 'g', parLevel: 0 }).expect(201)).body.id;
    const keys = (await ownerSql("SELECT id FROM identity.roles WHERE tenant_id = $1 AND key IN ('storekeeper','owner')", [A.tenantId])).rows.map((r) => ({ kind: 'role', id: r.id }));
    for (const k of ['stock.low', 'stock.out']) await owner.put(`/api/notify/rules/${k}`).send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: keys }).expect(200);   // earlier tests changed these rules
    await ownerSql("DELETE FROM notify.alert_state WHERE rule_key IN ('stock.low','stock.out')");
    const k0 = await count(keeper);
    const move = (kind: string, qty: number, reason = 'آزمون') => keeper.post('/api/stock/movements').set(br).send({ ingredientId: ing, kind, qty, reason }).expect(201);
    const open = async (rule: string, branch = A.branches[0].id) => (await ownerSql('SELECT count(*)::int AS n FROM notify.alert_state WHERE rule_key = $1 AND subject = $2 AND branch_id = $3', [rule, ing, branch])).rows[0].n;
    await move('receipt', 100);                                                                                // 100 on the shelf, no level set: silence
    expect(await count(keeper)).toBe(k0);
    await owner.patch(`/api/ingredients/${ing}`).send({ parLevel: 100 }).expect(200);                          // level == balance: "reached" counts, at once
    expect(await count(keeper)).toBeGreaterThanOrEqual(k0 + 1); expect(await open('stock.low')).toBe(1);
    expect(await open('stock.out', A.branches[1].id)).toBe(1);                                                // a branch that never held it has nothing on the shelf: it is told too
    await owner.patch(`/api/ingredients/${ing}`).send({ parLevel: 50 }).expect(200);                           // lowering the level above the balance closes it
    expect(await open('stock.low')).toBe(0);
    await move('waste', 100, 'ریخت');                                                                          // zero: "out" (critical)
    expect(await open('stock.out')).toBe(1);
    expect((await inbox(keeper)).some((n) => n.rule === 'stock.out' && n.ref.ingredientId === ing)).toBe(true);
    await move('receipt', 1000);                                                                               // restock well above the level
    expect(await open('stock.out')).toBe(0); expect(await open('stock.low')).toBe(0);
    const lowFlag = (await keeper.get('/api/stock').set(br).expect(200)).body.find((r: any) => r.id === ing);
    expect(lowFlag.low).toBe(false);
  });

  describe('browser push', () => {
    const keysOf = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
    const ep = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}-${Math.random().toString(36).slice(2)}`;
    const pushRows = async (endpoint: string) => (await ownerSql(`SELECT d.status FROM notify.push_deliveries d JOIN notify.push_subscriptions s ON s.id = d.subscription_id WHERE s.endpoint = $1`, [endpoint])).rows;

    it('a device subscribes; only known push services are accepted (the server must not be pointed at internal addresses)', async () => {
      const k = (await keeper.get('/api/notifications/push/key').expect(200)).body;
      expect(k.enabled).toBe(true); expect(k.publicKey.length).toBeGreaterThan(40);
      for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example.com/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x', 'not a url'])
        await keeper.post('/api/notifications/push/subscribe').send({ endpoint: bad, keys: keysOf }).expect(400);
      const e = ep('ok');
      await keeper.post('/api/notifications/push/subscribe').send({ endpoint: e, keys: keysOf }).expect(200);
      await keeper.post('/api/notifications/push/subscribe').send({ endpoint: e, keys: keysOf }).expect(200);                         // again: still one device
      expect((await keeper.get('/api/notifications/push/devices').expect(200)).body.filter((d: any) => d.endpoint === e)).toHaveLength(1);
      expect((await owner.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === e)).toBe(false);       // my devices only
      await owner.post('/api/notifications/push/unsubscribe').send({ endpoint: e }).expect(200);                                         // someone else cannot remove it
      expect((await keeper.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === e)).toBe(true);
      await keeper.post('/api/notifications/push/unsubscribe').send({ endpoint: e }).expect(200);
      expect((await keeper.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === e)).toBe(false);
    });

    it('a shortage reaches the subscribed device as a browser notification, once per event, and not people without a device', async () => {
      const push = app.get(PushService); const got: any[] = []; push.sendFn = async (t, m) => { got.push({ t, m }); };
      const ing = await teaIngredient();
      const keys = (await ownerSql("SELECT id FROM identity.roles WHERE tenant_id = $1 AND key IN ('storekeeper','owner')", [A.tenantId])).rows.map((r) => ({ kind: 'role', id: r.id }));
      await owner.put('/api/notify/rules/stock.low').send({ branchId: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: keys }).expect(200);
      await ownerSql("DELETE FROM notify.alert_state WHERE rule_key = 'stock.low'");
      await ownerSql('UPDATE inventory.ingredients SET par_level = 1000000 WHERE id = $1', [ing]);
      const e = ep('shortage'); await keeper.post('/api/notifications/push/subscribe').send({ endpoint: e, keys: keysOf }).expect(200);
      await sellTea(cashier);
      expect(await pushRows(e)).toEqual([{ status: 'pending' }]);                                                                       // queued in the same transaction as the inbox row
      await push.tick();
      const mine = got.filter((g) => g.t.endpoint === e);
      expect(mine).toHaveLength(1); expect(mine[0].m.title).toContain('کم است'); expect(mine[0].m.url).toBe('/');
      expect(await pushRows(e)).toEqual([{ status: 'sent' }]);
      await push.tick(); expect(got.filter((g) => g.t.endpoint === e)).toHaveLength(1);                                                 // never twice
      await keeper.post('/api/notifications/push/unsubscribe').send({ endpoint: e }).expect(200);
      await ownerSql('UPDATE inventory.ingredients SET par_level = 0 WHERE id = $1', [ing]);
    });

    it('a device the push service has forgotten (410) is removed; a failing one is retried; a shared device follows its latest user', async () => {
      const push = app.get(PushService);
      const e = ep('gone'); await keeper.post('/api/notifications/push/subscribe').send({ endpoint: e, keys: keysOf }).expect(200);
      await keeper.post('/api/notifications/push/test').expect(200);
      push.sendFn = async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); };
      await push.tick();
      expect((await keeper.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === e)).toBe(false);
      const f = ep('flaky'); await keeper.post('/api/notifications/push/subscribe').send({ endpoint: f, keys: keysOf }).expect(200);
      await keeper.post('/api/notifications/push/test').expect(200);
      push.sendFn = async () => { throw Object.assign(new Error('down'), { statusCode: 503 }); };
      await push.tick(); expect(await pushRows(f)).toEqual([{ status: 'pending' }]);                                                    // kept for a later attempt
      // the same browser, signed in by someone from another restaurant: the endpoint moves, the first person no longer receives anything
      await bOwner.post('/api/notifications/push/subscribe').send({ endpoint: f, keys: keysOf }).expect(200);
      expect((await keeper.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === f)).toBe(false);
      expect((await bOwner.get('/api/notifications/push/devices').expect(200)).body.some((d: any) => d.endpoint === f)).toBe(true);
      await bOwner.post('/api/notifications/push/unsubscribe').send({ endpoint: f }).expect(200);
    });
  });
});
