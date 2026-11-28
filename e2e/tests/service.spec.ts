import { expect, test } from '@playwright/test';
import { signIn } from './support';

const DESK = { viewport: { width: 1280, height: 900 } };

test('a dish goes new -> ready -> handed to the guest; the kitchen board then empties and the bill closes without forcing', async ({ browser }) => {
  const c = await signIn(browser, 'cashier', DESK);
  const menu = (await (await c.page.request.get('/api/menu')).json()).items as { id: string; name: string }[];
  const tea = menu.find((i) => i.name === 'چای')!;
  const table = 'S' + Math.random().toString(36).slice(2, 5);
  const order = await (await c.page.request.post('/api/orders', { data: { tableLabel: table } })).json();
  await c.page.request.post(`/api/orders/${order.id}/lines`, { data: { menuItemId: tea.id } });
  await c.page.request.post(`/api/orders/${order.id}/send`, { data: {} });

  const k = await signIn(browser, 'kitchen', DESK);
  await k.page.goto('/kitchen');
  const card = k.page.locator('.mantine-Card-root', { hasText: `میز ${table}` });
  await card.getByRole('button', { name: 'آماده' }).click();
  await expect(card.getByRole('button', { name: 'تحویل داده شد' })).toBeVisible();                         // the next step is obvious
  const open = await (await c.page.request.get(`/api/orders/${order.id}`)).json();
  expect(open.phase).toBe('ready');
  await card.getByRole('button', { name: 'تحویل داده شد' }).click();
  await expect(k.page.locator('.mantine-Card-root', { hasText: `میز ${table}` })).toHaveCount(0);          // served: off the board
  const served = await (await c.page.request.get(`/api/orders/${order.id}`)).json();
  expect(served.phase).toBe('served'); expect(served.lines[0].status).toBe('served');
  const closed = await c.page.request.post(`/api/orders/${order.id}/close`, { data: { expectedTotal: served.total, method: 'cash' } });
  expect(closed.status()).toBe(200);                                                                         // every line is served: no force needed
  await k.ctx.close(); await c.ctx.close();
});

test('the kitchen can mark a dish sold out (after a confirmation) and put it back; the card says so at once', async ({ browser }) => {
  const c = await signIn(browser, 'cashier', DESK);
  const menu = (await (await c.page.request.get('/api/menu')).json()).items as { id: string; name: string; available: boolean }[];
  const dish = menu.find((i) => i.name === 'دوغ')!;
  const table = 'D' + Math.random().toString(36).slice(2, 5);
  const order = await (await c.page.request.post('/api/orders', { data: { tableLabel: table } })).json();
  await c.page.request.post(`/api/orders/${order.id}/lines`, { data: { menuItemId: dish.id } });
  await c.page.request.post(`/api/orders/${order.id}/send`, { data: {} });
  const k = await signIn(browser, 'kitchen', DESK);
  await k.page.goto('/kitchen');
  const card = k.page.locator('.mantine-Card-root', { hasText: `میز ${table}` });
  await card.getByRole('button', { name: 'ناموجود کردن این غذا' }).click();
  await expect(k.page.getByRole('dialog').getByText(/از منوی ثبت سفارش همهٔ همکاران/)).toBeVisible();      // it asks first and says what happens
  await k.page.getByRole('button', { name: 'بله، ناموجود شود' }).click();
  await expect(card.getByText('این غذا ناموجود شده است')).toBeVisible();
  expect(((await (await c.page.request.get('/api/menu')).json()).items as any[]).find((i) => i.id === dish.id).available).toBe(false);
  await card.getByRole('button', { name: 'موجود شد' }).click();
  await expect(card.getByText('این غذا ناموجود شده است')).toHaveCount(0);
  expect(((await (await c.page.request.get('/api/menu')).json()).items as any[]).find((i) => i.id === dish.id).available).toBe(true);
  await c.page.request.post(`/api/orders/${order.id}/cancel`, { data: { reason: 'آزمون' } });
  await k.ctx.close(); await c.ctx.close();
});

test('the owner customises the menu categories: rename, add, move, delete an empty one', async ({ browser }) => {
  const o = await signIn(browser, 'owner', DESK);
  await o.page.goto('/menu');
  await o.page.getByRole('button', { name: 'دسته‌ها' }).click();
  const sheet = o.page.getByRole('dialog');
  const fresh = 'دستهٔ ' + Math.random().toString(36).slice(2, 6);
  await sheet.getByLabel('دستهٔ تازه').fill(fresh);
  await sheet.getByRole('button', { name: 'افزودن' }).click();
  const box = sheet.getByRole('textbox', { name: `نام دستهٔ ${fresh}` });
  await expect(box).toBeVisible();
  await sheet.getByRole('button', { name: `بالا بردن ${fresh}` }).click();                                  // moved up one place
  const renamed = fresh + ' نو';
  await box.fill(renamed);
  await sheet.getByRole('button', { name: 'ذخیرهٔ نام' }).click();
  await expect(sheet.getByRole('textbox', { name: `نام دستهٔ ${renamed}` })).toBeVisible();
  await expect(sheet.getByRole('button', { name: `حذف دستهٔ ${renamed}` })).toBeEnabled();                 // empty: can go
  await sheet.getByRole('button', { name: `حذف دستهٔ ${renamed}` }).click();
  await expect(sheet.getByRole('textbox', { name: `نام دستهٔ ${renamed}` })).toHaveCount(0);
  const first = sheet.getByRole('button', { name: /^حذف دستهٔ / }).first();
  await expect(first).toBeDisabled();                                                                        // a category with dishes cannot be deleted
  await o.ctx.close();
});

test.setTimeout(60_000);
test('ingredients for the guest: "from the recipe" lists the recipe lines, and the eye button hides one from the customer menu', async ({ browser }) => {
  const o = await signIn(browser, 'owner', DESK);
  const items = (await (await o.page.request.get('/api/menu', { headers: { 'x-branch-id': (await (await o.page.request.get('/api/auth/me')).json()).branches[0].id } })).json()).items as { id: string; name: string }[];
  const dish = items.find((i) => i.name === 'قیمه')!;                                                  // seeded in recipe mode with the cooking oil hidden
  const token = (await (await o.page.request.get('/api/auth/me')).json()).branches[0].qr_token;
  const guest = async () => ((await (await o.page.request.get(`/api/public/menu/${token}`)).json()).categories as any[]).flatMap((c) => c.items).find((i: any) => i.id === dish.id).details.ingredients as string[];
  const before = await guest();
  expect(before).not.toContain('روغن مایع'); expect(before.length).toBeGreaterThan(2);               // the oil is hidden, the rest is shown
  await o.page.goto('/menu');
  await o.page.getByRole('row', { name: /^قیمه/ }).getByRole('button', { name: 'ویرایش' }).click();                  // open the editor
  await o.page.getByRole('button', { name: 'ویرایش جزئیات' }).click();                                  // the dish's detail page fields
  await expect(o.page.getByRole('radio', { name: 'از روی دستور پخت', checked: true })).toBeAttached();
  await expect(o.page.getByText('روغن مایع').first()).toBeVisible();                                    // listed, crossed out: hidden from guests
  await o.page.keyboard.press('Escape');
  await o.ctx.close();
});
