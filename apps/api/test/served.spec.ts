import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('a dish handed to the guest ("served")', () => {
  let app: INestApplication; let pool: Pool; let t: Awaited<ReturnType<typeof seedTenant>>; let cashier: any; let kitchen: any; let owner: any; let waiter: any;
  beforeAll(async () => { app = await createApp(); pool = appPool(); t = await seedTenant(pool); cashier = await login(app, t.prefix + 'cashier'); kitchen = await login(app, t.prefix + 'kitchen'); owner = await login(app, t.prefix + 'owner'); waiter = await login(app, t.prefix + 'waiter'); });
  afterAll(async () => { await app.close(); await pool.end(); });
  const b0 = () => ({ 'x-branch-id': t.branches[0].id });
  const sentOrder = async (who: any = cashier) => {
    const id = (await who.post('/api/orders').set(b0()).send({ tableLabel: 'V' + Math.random().toString(36).slice(2, 5) }).expect(201)).body.id;
    const line = (await who.post(`/api/orders/${id}/lines`).set(b0()).send({ menuItemId: t.items.find((i) => i.name === 'چای')!.id }).expect(201)).body.line;
    await who.post(`/api/orders/${id}/send`).set(b0()).expect(200);
    return { id, line };
  };

  it('ready -> served is allowed only from ready; the bill closes without force; served food cannot be cancelled by an ordinary role', async () => {
    const { id, line } = await sentOrder();
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'serve' }).expect(409);        // not ready yet
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'ready' }).expect(200);
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'serve' }).expect(200);
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'serve' }).expect(200);        // again: no-op
    const o = (await cashier.get(`/api/orders/${id}`).set(b0()).expect(200)).body;
    expect(o.phase).toBe('served'); expect(o.lines[0].status).toBe('served');
    const kb = (await kitchen.get('/api/kitchen/lines').set(b0()).expect(200)).body;
    expect(kb.some((l: any) => l.id === line.id)).toBe(false);                                                            // off the board
    await cashier.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'cancel' }).expect(409);       // a dish already handed over cannot be cancelled at all
    await cashier.post(`/api/orders/${id}/cancel`).set(b0()).send({ reason: 'تغییر نظر مشتری' }).expect(403);                           // neither is the whole order
    await cashier.post(`/api/orders/${id}/close`).set(b0()).send({ expectedTotal: o.total, method: 'cash' }).expect(200);  // no force needed
  });

  it('a waiter may hand a ready dish over; a back step returns it to ready', async () => {
    const { id, line } = await sentOrder(waiter);
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'ready' }).expect(200);
    await waiter.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'serve' }).expect(200);
    await kitchen.post(`/api/order-lines/${line.id}/transition`).set(b0()).send({ action: 'back' }).expect(200);
    expect((await owner.get(`/api/orders/${id}`).set(b0()).expect(200)).body.lines[0].status).toBe('ready');
  });
});
