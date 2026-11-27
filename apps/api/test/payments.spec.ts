import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('payments: closing a bill records how it was paid', () => {
  let app: INestApplication, pool: Pool, t: Awaited<ReturnType<typeof seedTenant>>, tB: Awaited<ReturnType<typeof seedTenant>>;
  let owner: any, cashier: any, cashierB: any, kitchen: any, bOwner: any;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); t = await seedTenant(pool); tB = await seedTenant(pool);
    owner = await login(app, t.prefix + 'owner'); cashier = await login(app, t.prefix + 'cashier'); cashierB = await login(app, t.prefix + 'cashier_b'); kitchen = await login(app, t.prefix + 'kitchen');
    bOwner = await login(app, tB.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); });
  const item = (n: string) => t.items.find((i) => i.name === n)!.id;
  let k = 0;
  /** An order whose lines are all ready, so it can be closed the normal way. */
  const ready = async (agent = cashier, names = ['چای', 'دوغ'], hdr: Record<string, string> = {}) => {
    const oid = (await agent.post('/api/orders').set(hdr).send({ tableLabel: `P${++k}` }).expect(201)).body.id as string;
    const ids: string[] = [];
    for (const n of names) ids.push((await agent.post(`/api/orders/${oid}/lines`).set(hdr).send({ menuItemId: item(n) }).expect(201)).body.line.id);
    await agent.post(`/api/orders/${oid}/send`).set(hdr).expect(200);
    for (const id of ids) {
      await kitchen.post(`/api/order-lines/${id}/transition`).send({ action: 'prepare' }).expect(200);
      await kitchen.post(`/api/order-lines/${id}/transition`).send({ action: 'ready' }).expect(200);
    }
    return { oid, total: (await agent.get(`/api/orders/${oid}`).set(hdr)).body.total as number };
  };
  const rows = async (oid: string) => (await pool.connect().then(async (c) => { try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]); const r = await c.query('SELECT method, amount, tip FROM payments WHERE order_id = $1 ORDER BY amount DESC', [oid]); await c.query('ROLLBACK'); return r.rows; } finally { c.release(); } }));

  it('a bill cannot be closed without saying how it was paid', async () => {
    const { oid, total } = await ready();
    const r = await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total }).expect(400);
    expect(r.body.code).toBe('payment_required');
    expect((await cashier.get(`/api/orders/${oid}`)).body.status).toBe('open');
  });

  it('one tap pays the whole bill; the closed order carries its payments; a tip is kept apart from the sale', async () => {
    const { oid, total } = await ready();
    const closed = (await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, method: 'card', tip: 20_000 }).expect(200)).body;
    expect(closed.payments).toHaveLength(1);
    expect(closed.payments[0]).toMatchObject({ method: 'card', amount: total, tip: 20_000 });
    expect(closed.total).toBe(total);                                           // the tip never changes the bill
    expect(await rows(oid)).toEqual([{ method: 'card', amount: total, tip: 20_000 }]);
  });

  it('a split bill: the parts must add up to the total exactly (too little or too much is refused and nothing is saved)', async () => {
    const { oid, total } = await ready();
    const a = Math.floor(total / 2);
    for (const bad of [[{ method: 'cash', amount: a }, { method: 'card', amount: total - a - 1000 }], [{ method: 'cash', amount: a }, { method: 'card', amount: total - a + 1000 }]]) {
      const r = await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, payments: bad }).expect(409);
      expect(r.body.code).toBe('payment_mismatch'); expect(r.body.total).toBe(total);
    }
    expect(await rows(oid)).toEqual([]); expect((await cashier.get(`/api/orders/${oid}`)).body.status).toBe('open');
    await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, payments: [{ method: 'cash', amount: a }, { method: 'card', amount: total - a, tip: 5000 }] }).expect(200);
    const byMethod = (r: any[]) => [...r].sort((x, y) => x.method.localeCompare(y.method));
    expect(byMethod(await rows(oid))).toEqual([{ method: 'card', amount: total - a, tip: 5000 }, { method: 'cash', amount: a, tip: 0 }]);
  });

  it('bad input is rejected: legacy method, zero or negative amounts, both shapes at once; a second close does not pay twice', async () => {
    const { oid, total } = await ready();
    for (const body of [{ method: 'legacy' }, { payments: [{ method: 'cash', amount: 0 }] }, { payments: [{ method: 'cash', amount: -5 }] }, { method: 'cash', payments: [{ method: 'cash', amount: total }] }, { method: 'cash', tip: -1 }]) {
      await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, ...body }).expect(400);
    }
    await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, method: 'cash' }).expect(200);
    await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, method: 'cash' }).expect(409);       // already closed
    expect(await rows(oid)).toHaveLength(1);
  });

  it('a free bill (100% discount) needs no payment and takes none', async () => {
    const { oid } = await ready(owner, ['چای'], { 'x-branch-id': t.branches[0].id });
    const cur = (await owner.get(`/api/orders/${oid}`).set('x-branch-id', t.branches[0].id)).body;
    await owner.post(`/api/orders/${oid}/discount`).set('x-branch-id', t.branches[0].id).send({ percent: 100, expectedVersion: cur.version }).expect(200);
    await owner.post(`/api/orders/${oid}/close`).set('x-branch-id', t.branches[0].id).send({ expectedTotal: 0, method: 'cash' }).expect(400);
    const r = await owner.post(`/api/orders/${oid}/close`).set('x-branch-id', t.branches[0].id).send({ expectedTotal: 0 }).expect(200);
    expect(r.body.payments).toEqual([]);
  });

  it('day close: totals by method per cashier, tips apart, difference zero; a cashier sees only their own bills; the owner sees everyone', async () => {
    const day = async (agent: any) => (await agent.get('/api/reports/day-close').set('x-branch-id', t.branches[0].id).expect(200)).body;
    const before = await day(owner);
    const a = await ready(cashier), b = await ready(cashierB, ['چای']);
    await cashier.post(`/api/orders/${a.oid}/close`).send({ expectedTotal: a.total, method: 'cash' }).expect(200);
    await cashierB.post(`/api/orders/${b.oid}/close`).send({ expectedTotal: b.total, payments: [{ method: 'card', amount: b.total, tip: 3000 }] }).expect(200);
    const after = await day(owner);
    expect(after.orders - before.orders).toBe(2);
    expect(after.net - before.net).toBe(a.total + b.total);
    expect(after.paid.cash - before.paid.cash).toBe(a.total);
    expect(after.paid.card - before.paid.card).toBe(b.total);
    expect(after.tips - before.tips).toBe(3000);
    expect(after.difference).toBe(0);                                           // sold = collected
    expect(after.scope).toBe('branch');
    const mine = await day(cashier);
    expect(mine.scope).toBe('mine'); expect(mine.cashiers).toHaveLength(1);
    expect(mine.cashiers[0].paid.cash).toBeGreaterThanOrEqual(a.total);
    expect(mine.net).toBeLessThan(after.net);                                    // the other cashier's bills are not in this view
    const theirs = await day(cashierB);
    expect(theirs.cashiers).toHaveLength(1); expect(theirs.paid.cash).toBe(0); expect(theirs.paid.card).toBe(b.total);
    await owner.get('/api/reports/day-close?day=not-a-date').set('x-branch-id', t.branches[0].id).expect(400);
    await kitchen.get('/api/reports/day-close').expect(403);
  });

  it('payments are append-only for the app role and invisible to another restaurant', async () => {
    const { oid, total } = await ready();
    await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, method: 'cash' }).expect(200);
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]);
      await expect(c.query('UPDATE payments SET amount = 1')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK'); await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]);
      await expect(c.query('DELETE FROM payments')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK'); await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [tB.tenantId]);
      expect((await c.query('SELECT count(*)::int AS n FROM payments WHERE order_id = $1', [oid])).rows[0].n).toBe(0);
      await c.query('ROLLBACK');
    } finally { c.release(); }
    await bOwner.get(`/api/orders/${oid}`).expect(404);
  });

  it('the end-of-day count is a record: cashier counts their drawer, the manager the branch; the difference is stored with it; the latest count wins', async () => {
    const day = (await owner.get('/api/reports/day-close').set('x-branch-id', t.branches[0].id)).body.day as string;
    const before = (await owner.get('/api/reports/day-close').set('x-branch-id', t.branches[0].id)).body;
    const { oid, total } = await ready(cashier, ['چای']);
    await cashier.post(`/api/orders/${oid}/close`).send({ expectedTotal: total, payments: [{ method: 'cash', amount: total }] }).expect(200);
    const mineBefore = (await cashier.get('/api/reports/day-close')).body.paid.cash as number;
    await cashier.post('/api/cash-counts').send({ day, cash: mineBefore - 5000, card: 0, note: 'کشو ۵ هزار کم' }).expect(201);
    await cashier.post('/api/cash-counts').send({ day, cash: mineBefore, note: 'شمارش دوباره' }).expect(201);       // a correction: the latest wins
    const own = (await cashier.get('/api/reports/day-close')).body;
    expect(own.counts).toHaveLength(1);
    expect(own.counts[0]).toMatchObject({ scope: 'mine', cash: mineBefore, card: null, note: 'شمارش دوباره', expected: { cash: mineBefore }, diff: { cash: 0, card: null } });
    await owner.post('/api/cash-counts').set('x-branch-id', t.branches[0].id).send({ day, cash: before.paid.cash + total + 1000 }).expect(201);
    const all = (await owner.get('/api/reports/day-close').set('x-branch-id', t.branches[0].id)).body;
    expect(all.counts.map((c: any) => c.scope).sort()).toEqual(['branch', 'mine']);                                   // the manager sees both
    expect(all.counts.find((c: any) => c.scope === 'branch').diff.cash).toBe(1000);                                    // 1,000 over the system total
    expect((await cashierB.get('/api/reports/day-close')).body.counts).toEqual([]);                                    // another cashier does not see it
    // history stays: two rows for the cashier, never edited
    const rowsN = await pool.connect().then(async (c) => { try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]); const r = await c.query('SELECT count(*)::int AS n FROM cash_counts WHERE counted_by IS NOT NULL'); await c.query('ROLLBACK'); return r.rows[0].n; } finally { c.release(); } });
    expect(rowsN).toBeGreaterThanOrEqual(3);
  });

  it('a count is validated: a day, at least one figure, not in the future, not older than a month, and only for people who see the day close', async () => {
    const day = (await owner.get('/api/reports/day-close').set('x-branch-id', t.branches[0].id)).body.day as string;
    const dayPlus = (n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
    await cashier.post('/api/cash-counts').send({ day, note: 'x' }).expect(400);                                       // neither cash nor card
    await cashier.post('/api/cash-counts').send({ day: 'nope', cash: 1 }).expect(400);
    await cashier.post('/api/cash-counts').send({ day: '2026-02-31', cash: 1 }).expect(400);                         // not a real calendar day (was a 500 risk)
    await cashier.get('/api/reports/day-close?day=2026-02-31').expect(400);
    await cashier.post('/api/cash-counts').set('x-branch-id', tB.branches[0].id).send({ day, cash: 1 }).expect(403);   // a branch that is not theirs
    await bOwner.post('/api/cash-counts').set('x-branch-id', t.branches[0].id).send({ day, cash: 1 }).expect(404);    // another restaurant's branch does not exist for them
    await cashier.post('/api/cash-counts').send({ day: dayPlus(2), cash: 1 }).expect(400);                             // the future
    await cashier.post('/api/cash-counts').send({ day: dayPlus(-40), cash: 1 }).expect(400);                           // too old
    await cashier.post('/api/cash-counts').send({ day, cash: -1 }).expect(400);
    await kitchen.post('/api/cash-counts').send({ day, cash: 1 }).expect(403);
    const c = await pool.connect();
    try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId]); await expect(c.query('UPDATE cash_counts SET cash = 1')).rejects.toThrow(/permission denied/); await c.query('ROLLBACK'); } finally { c.release(); }
  });
});
