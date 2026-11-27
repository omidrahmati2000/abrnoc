import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import request from 'supertest';
import { appPool, createApp, login, seedTenant } from './helpers';

describe('ingredients on the dish page: from the recipe (each line shown or hidden) or the owner\'s own list', () => {
  let app: INestApplication; let pool: Pool; let t: Awaited<ReturnType<typeof seedTenant>>; let owner: any;
  const menu = async () => (await request(app.getHttpServer()).get(`/api/public/menu/${t.branches[0].qr}`).expect(200)).body;
  const dish = async (name: string) => (await menu()).categories.flatMap((c: any) => c.items).find((i: any) => i.name === name);
  beforeAll(async () => { app = await createApp(); pool = appPool(); t = await seedTenant(pool); owner = await login(app, t.prefix + 'owner'); process.env.MENU_CACHE_TTL_MS = '0'; });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('the recipe keeps a visibility flag per line, and the guest sees only the shown ones when the dish is in recipe mode', async () => {
    const id = t.items.find((i) => i.name === 'چای')!.id;
    const lines = (await owner.get(`/api/menu/items/${id}/recipe`).expect(200)).body;
    expect(lines.length).toBeGreaterThan(0); expect(lines.every((l: any) => l.showToCustomer === true)).toBe(true);        // shown unless the owner says otherwise
    // an extra ingredient that is hidden from guests
    const ings = (await owner.get('/api/ingredients').expect(200)).body;
    const extra = ings.find((i: any) => !lines.some((l: any) => l.ingredientId === i.id));
    await owner.put(`/api/menu/items/${id}/recipe`).send({ lines: [...lines.map((l: any) => ({ ingredientId: l.ingredientId, qty: l.qty })), { ingredientId: extra.id, qty: 1, showToCustomer: false }] }).expect(200);
    await owner.patch(`/api/menu/items/${id}`).send({ showDetails: true, details: { ingredients: ['فهرست دلخواه'], ingredientsMode: 'manual' } }).expect(200);
    expect((await dish('چای')).details.ingredients).toEqual(['فهرست دلخواه']);                                         // manual mode: the owner's own list, as before
    await owner.patch(`/api/menu/items/${id}`).send({ showDetails: true, details: { ingredients: ['فهرست دلخواه'], ingredientsMode: 'recipe' } }).expect(200);
    const shown = (await dish('چای')).details.ingredients as string[];
    expect(shown).toEqual(expect.arrayContaining(lines.map((l: any) => l.name)));
    expect(shown).not.toContain(extra.name);                                                                           // the hidden line never reaches the guest
    expect(shown).not.toContain('فهرست دلخواه');                                                                       // and the typed list is ignored in recipe mode
    const hide = lines.map((l: any) => ({ ingredientId: l.ingredientId, qty: l.qty, showToCustomer: false }));
    await owner.put(`/api/menu/items/${id}/recipe`).send({ lines: hide }).expect(200);
    expect((await dish('چای')).details.ingredients).toEqual([]);                                                       // everything hidden: nothing listed
    await owner.patch(`/api/menu/items/${id}`).send({ showDetails: true, details: { ingredientsMode: 'sauce' } }).expect(400);   // only the two known modes
  });
});
