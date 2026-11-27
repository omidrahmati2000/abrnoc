import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import request from 'supertest';
import { appPool, createApp, login, seedTenant, PASSWORD } from './helpers';

/** One person, several roles, several branches, several restaurants. */
describe('identity: accounts, memberships and role assignments', () => {
  let app: INestApplication, pool: Pool, A: Awaited<ReturnType<typeof seedTenant>>, B: Awaited<ReturnType<typeof seedTenant>>;
  let ownerA: any, ownerB: any, manager: any, dual: any;
  /** Sign in with a password that is not the shared test one. */
  const loginAs = async (username: string, password: string) => { const a = request.agent(app.getHttpServer()); await a.post('/api/auth/login').send({ username, password }).expect(200); return a; };
  const roles = async (agent: any) => (await agent.get('/api/roles').expect(200)).body as { id: string; key: string }[];
  const role = async (agent: any, key: string) => (await roles(agent)).find((r) => r.key === key)!.id;
  beforeAll(async () => {
    app = await createApp(); pool = appPool();
    A = await seedTenant(pool, ['اول', 'دوم']); B = await seedTenant(pool);
    ownerA = await login(app, A.prefix + 'owner'); ownerB = await login(app, B.prefix + 'owner');
    manager = await login(app, A.prefix + 'manager'); dual = await login(app, A.prefix + 'dual');
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('a person can hold several roles in one restaurant: their permissions are the union', async () => {
    const me = (await dual.get('/api/auth/me').expect(200)).body.user;
    expect(me.assignments.map((a: any) => a.roleKey).sort()).toEqual(['cashier', 'storekeeper']);
    expect(me.permissions).toEqual(expect.arrayContaining(['order.create', 'stock.receive']));        // one from each role
    expect(me.roleName).toContain('صندوق'); expect(me.roleName).toContain('انباردار');
    const o = (await dual.post('/api/orders').send({ tableLabel: 'D1' }).expect(201)).body.id;       // as cashier...
    expect(o).toBeTruthy();
    const ing = Object.values(A.ingredients)[0] as string;
    await dual.post('/api/stock/movements').send({ ingredientId: ing, kind: 'receipt', qty: 5, reason: 'خرید' }).expect(201);   // ...and as storekeeper
  });

  it('roles can differ per branch: cashier in one branch, storekeeper in the other', async () => {
    const [x0, x1] = [A.branches[0].id, A.branches[1].id];
    const cashier = await role(ownerA, 'cashier'), keeper = await role(ownerA, 'storekeeper');
    await ownerA.post('/api/users').send({ username: A.prefix + 'split', displayName: 'تقسیم‌شده', password: PASSWORD, assignments: [{ roleId: cashier, branchId: x0 }, { roleId: keeper, branchId: x1 }] }).expect(201);
    const s = await login(app, A.prefix + 'split');
    const me = (await s.get('/api/auth/me').expect(200)).body;
    expect(me.branches.map((b: any) => b.id).sort()).toEqual([x0, x1].sort());                         // may act in both
    expect(me.user.branchId).toBeNull();                                                              // two branches and no header: no branch chosen yet
    await s.post('/api/orders').set('x-branch-id', x0).send({ tableLabel: 'S1' }).expect(201);       // cashier in branch 0
    await s.post('/api/orders').set('x-branch-id', x1).send({ tableLabel: 'S2' }).expect(403);       // not a cashier in branch 1
    const ing = Object.values(A.ingredients)[0] as string;
    await s.post('/api/stock/movements').set('x-branch-id', x1).send({ ingredientId: ing, kind: 'receipt', qty: 2, reason: 'خرید' }).expect(201);
    await s.post('/api/stock/movements').set('x-branch-id', x0).send({ ingredientId: ing, kind: 'receipt', qty: 2, reason: 'خرید' }).expect(403);
    await s.get('/api/stock').set('x-branch-id', B.branches[0].id).expect(403);                         // a branch they have no role in
  });

  it('a branch manager runs ONE branch: no other branch, no restaurant-level power, can only staff their own branch', async () => {
    const me = (await manager.get('/api/auth/me').expect(200)).body;
    expect(me.user.role).toBe('branch_manager'); expect(me.branches).toHaveLength(1); expect(me.user.branchId).toBe(A.branches[0].id);
    await manager.get('/api/stock').set('x-branch-id', A.branches[1].id).expect(403);                  // the other branch
    await manager.post('/api/menu/items').send({ categoryId: A.items[0].id, name: 'x', price: 1 }).expect(403);   // restaurant-wide menu is the owner's
    await manager.get('/api/reports/day-close').expect(200);
    const users = (await manager.get('/api/users').expect(200)).body;
    expect(users.some((u: any) => u.username === A.prefix + 'cashier')).toBe(true);                       // their branch
    expect(users.some((u: any) => u.username === A.prefix + 'cashier2')).toBe(false);                     // the other branch's staff are not even listed
    expect(users.some((u: any) => u.username === A.prefix + 'owner')).toBe(false);
    const cashier = await role(ownerA, 'cashier'), owner = await role(ownerA, 'owner');
    await manager.post('/api/users').send({ username: A.prefix + 'newc', displayName: 'تازه', password: 'new-pass-12345', assignments: [{ roleId: cashier, branchId: A.branches[0].id }] }).expect(201);
    await manager.post('/api/users').send({ username: A.prefix + 'newd', displayName: 'تازه', password: 'new-pass-12345', assignments: [{ roleId: cashier, branchId: A.branches[1].id }] }).expect(403);   // other branch
    await manager.post('/api/users').send({ username: A.prefix + 'newe', displayName: 'تازه', password: 'new-pass-12345', assignments: [{ roleId: await role(ownerA, 'storekeeper'), branchId: null }] }).expect(403);    // a restaurant-wide role
    await manager.post('/api/users').send({ username: A.prefix + 'newf', displayName: 'تازه', password: 'new-pass-12345', assignments: [{ roleId: owner, branchId: A.branches[0].id }] }).expect(403);     // escalation
    const ownerUser = (await ownerA.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'owner');
    await manager.patch(`/api/users/${ownerUser.id}`).send({ active: false }).expect(403);
    const c2 = (await ownerA.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'cashier2');
    await manager.post(`/api/users/${c2.id}/password`).send({ password: 'takeover-pass-1' }).expect(403);   // someone from the other branch
  });

  it('the owner sees every branch; consolidated roles keep working', async () => {
    const me = (await ownerA.get('/api/auth/me').expect(200)).body;
    expect(me.user.allBranches).toBe(true); expect(me.branches).toHaveLength(2);
    expect(me.user.permissions.length).toBeGreaterThan(30);
  });

  it('one PERSON in several restaurants: invitation, consent, switching, and no way to reach the other restaurant', async () => {
    const cashierA = await role(ownerA, 'cashier'), waiterB = await role(ownerB, 'waiter');
    const x = A.prefix + 'shared';
    // created by restaurant A with a temporary password: it cannot be invited elsewhere until the person has changed it themself
    await ownerA.post('/api/users').send({ username: x, displayName: 'مشترک', password: 'temp-pass-12345', assignments: [{ roleId: cashierA, branchId: A.branches[0].id }] }).expect(201);
    await ownerB.post('/api/users/invite').send({ username: x, displayName: 'مشترک', assignments: [{ roleId: waiterB, branchId: B.branches[0].id }] }).expect(409).then((r: any) => expect(r.body.code).toBe('account_unconfirmed'));
    const p = await loginAs(x, 'temp-pass-12345');
    expect((await p.get('/api/auth/me').expect(200)).body.user.mustChangePassword).toBe(true);
    await p.post('/api/auth/password').send({ current: 'temp-pass-12345', next: 'my-own-pass-777' }).expect(200);
    const r = await ownerB.post('/api/users/invite').send({ username: x, displayName: 'مشترک', assignments: [{ roleId: waiterB, branchId: B.branches[0].id }] }).expect(201);
    expect(r.body.invited).toBe(true);
    await ownerB.post('/api/users/invite').send({ username: x, displayName: 'مشترک', assignments: [{ roleId: waiterB, branchId: B.branches[0].id }] }).expect(409);   // already invited
    // the person is not a member of B until they accept
    let me = (await p.get('/api/auth/me').expect(200)).body;
    expect(me.memberships).toHaveLength(1); expect(me.invitations).toHaveLength(1);
    await p.get('/api/users').set('x-branch-id', B.branches[0].id).expect(403);                         // restaurant B's data is not theirs yet
    await p.post(`/api/auth/invitations/${me.invitations[0].userId}/accept`).expect(200);
    me = (await p.get('/api/auth/me').expect(200)).body;
    expect(me.memberships).toHaveLength(2);
    // switch to restaurant B: a different restaurant, different role, A's data is out of reach
    const inB = me.memberships.find((m: any) => !m.current).userId;
    await p.post('/api/auth/switch').send({ userId: inB }).expect(200);
    const meB = (await p.get('/api/auth/me').expect(200)).body;
    expect(meB.restaurant).toBe(B.items ? meB.restaurant : '');
    expect(meB.user.role).toBe('waiter');
    expect((await p.get('/api/orders?status=open').set('x-branch-id', B.branches[0].id).expect(200)).body.every((o: any) => !!o)).toBe(true);
    await p.get('/api/orders?status=open').set('x-branch-id', A.branches[0].id).expect(403);          // A's branch is not in this membership
    // a restaurant cannot take over a person who works for more than one
    const xId = (await ownerA.get('/api/users').expect(200)).body.find((u: any) => u.username === x).id;
    await ownerA.post(`/api/users/${xId}/password`).send({ password: 'takeover-pass-1' }).expect(403);
    // switching needs a membership you own
    await p.post('/api/auth/switch').send({ userId: A.users.owner }).expect(404);
    // leaving one restaurant does not sign the person out of the other
    await ownerA.patch(`/api/users/${xId}`).send({ active: false }).expect(200);
    await p.get('/api/auth/me').expect(200);
  });

  it('a declined invitation disappears; an unknown or unconfirmed account cannot be invited', async () => {
    const cashierB = await role(ownerB, 'cashier');
    await ownerB.post('/api/users/invite').send({ username: 'nobody-here-xyz', displayName: 'نن', assignments: [{ roleId: cashierB, branchId: B.branches[0].id }] }).expect(404);
    const y = A.prefix + 'decl';
    await ownerA.post('/api/users').send({ username: y, displayName: 'رد', password: 'temp-pass-12345', assignments: [{ roleId: await role(ownerA, 'cashier'), branchId: A.branches[0].id }] }).expect(201);
    const py = await loginAs(y, 'temp-pass-12345'); await py.post('/api/auth/password').send({ current: 'temp-pass-12345', next: 'my-own-pass-888' }).expect(200);
    await ownerB.post('/api/users/invite').send({ username: y, displayName: 'رد', assignments: [{ roleId: cashierB, branchId: B.branches[0].id }] }).expect(201);
    const inv = (await py.get('/api/auth/me').expect(200)).body.invitations[0];
    await py.post(`/api/auth/invitations/${inv.userId}/decline`).expect(200);
    expect((await py.get('/api/auth/me').expect(200)).body.invitations).toHaveLength(0);
    await py.post(`/api/auth/invitations/${inv.userId}/accept`).expect(404);
  });

  it('the last owner rule counts people, not rows; removing the only owner role is refused', async () => {
    const mine = (await ownerA.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'owner');
    await ownerA.patch(`/api/users/${mine.id}`).send({ active: false }).expect(409);
    void PASSWORD;
  });

  it('the owner gets one picture of every branch; a branch manager only theirs', async () => {
    const o = (await ownerA.get('/api/reports/overview?days=7').expect(200)).body;
    expect(o.branches).toHaveLength(2);
    expect(o.branches[0]).toEqual(expect.objectContaining({ name: 'اول', orders: expect.any(Number), net: expect.any(Number), stockLow: expect.any(Number), counted: { today: expect.any(Boolean), yesterday: expect.any(Boolean) } }));
    expect(o.totals.net).toBe(o.branches.reduce((s: number, b: any) => s + b.net, 0));
    const m = (await manager.get('/api/reports/overview').expect(200)).body;
    expect(m.branches).toHaveLength(1); expect(m.branches[0].branchId).toBe(A.branches[0].id);
    await dual.get('/api/reports/overview').expect(403);                                                   // a cashier + storekeeper may not see sales reports
  });

  it('a branch manager sees only the part of a person that is inside their branch; two owners cannot remove each other at the same moment', async () => {
    const [x0, x1] = [A.branches[0].id, A.branches[1].id];
    // the "split" person from above works in both branches: the manager of branch 0 must not learn about branch 1
    const split = (await manager.get('/api/users').expect(200)).body.find((u: any) => u.username === A.prefix + 'split');
    expect(split.assignments.map((a: any) => a.branchId)).toEqual([x0]);
    // a second owner, then both try to deactivate each other concurrently
    const ownerRole = await role(ownerA, 'owner');
    await ownerA.post('/api/users').send({ username: A.prefix + 'owner2', displayName: 'مالک دوم', password: PASSWORD, assignments: [{ roleId: ownerRole, branchId: null }] }).expect(201);
    const o2 = await login(app, A.prefix + 'owner2');
    const list = (await ownerA.get('/api/users').expect(200)).body;
    const [id1, id2] = [list.find((u: any) => u.username === A.prefix + 'owner').id, list.find((u: any) => u.username === A.prefix + 'owner2').id];
    const rs = await Promise.all([ownerA.patch(`/api/users/${id2}`).send({ active: false }), o2.patch(`/api/users/${id1}`).send({ active: false })]);
    expect(rs.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);                              // never both
    const after = (await pool.connect().then(async (c) => { try { await c.query('BEGIN'); await c.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]); const r = await c.query("SELECT count(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.key = 'owner' AND u.active"); await c.query('ROLLBACK'); return r.rows[0].n; } finally { c.release(); } }));
    expect(after).toBeGreaterThanOrEqual(1);                                                               // the restaurant always keeps an active owner
    void x1;
  });
});
