import { expect, test } from '@playwright/test';
import { signIn } from './support';

/** Every screen the owner can open loads without a script error, a failed API call or an empty page; each other role sees only its own menus. */
const OWNER_PAGES = ['/pos', '/kitchen', '/stock', '/menu', '/branding', '/dashboard', '/notifications', '/attributes', '/staff', '/roles'];

test('the owner can open every screen: no script errors, no failed API calls, something on screen', async ({ browser }) => {
  const p = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  const errors: string[] = [], failed: string[] = [];
  p.page.on('pageerror', (e) => errors.push(e.message));
  p.page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && r.status() !== 401) failed.push(`${r.status()} ${r.url()}`); });
  for (const path of OWNER_PAGES) {
    await p.page.goto(path);
    await p.page.waitForLoadState('networkidle');
    expect((await p.page.locator('body').innerText()).trim().length, path).toBeGreaterThan(30);
  }
  expect(errors).toEqual([]); expect(failed).toEqual([]);
  await p.ctx.close();
});

test('the storekeeper and the waiter see only their own menus', async ({ browser }) => {
  const k = await signIn(browser, 'stock', { viewport: { width: 1280, height: 900 } });
  await expect(k.page.getByRole('link', { name: 'انبار' }).first()).toBeVisible();
  await expect(k.page.getByRole('link', { name: 'کارکنان' })).toHaveCount(0);
  await expect(k.page.getByRole('link', { name: 'گزارش', exact: true })).toHaveCount(0);
  await k.ctx.close();
  const w = await signIn(browser, 'waiter', { viewport: { width: 1280, height: 900 } });
  await expect(w.page.getByRole('link', { name: 'انبار' })).toHaveCount(0);
  await expect(w.page.getByRole('link', { name: 'کارکنان' })).toHaveCount(0);
  await w.ctx.close();
});

test('the bell offers browser notifications for this device (turning them on needs the browser\'s own permission)', async ({ browser }) => {
  const o = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  await o.page.getByRole('button', { name: /اعلان‌ها/ }).first().click();
  const panel = o.page.getByRole('dialog');
  await expect(panel.getByText('اعلان روی همین دستگاه')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'روشن کردن اعلان' }).or(panel.getByText(/پشتیبانی نمی‌کند|مجاز/))).toBeVisible();
  const key = await (await o.page.request.get('/api/notifications/push/key')).json();
  expect(key.enabled).toBe(true); expect(key.publicKey.length).toBeGreaterThan(40);                       // the server has its own VAPID key
  await o.ctx.close();
});

test('the low-stock card says what each number means (stock and reorder level, with the unit), not a bare "a / b"', async ({ browser }) => {
  const o = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  await o.page.goto('/dashboard');
  const card = o.page.locator('div', { has: o.page.getByText('کم‌موجودی‌ها', { exact: true }) }).last();
  await expect(card.getByText(/موجودی:.*(گرم|میلی‌لیتر|عدد).*حد سفارش:/).first()).toBeVisible();
  expect(await card.innerText()).not.toMatch(/\d\s*\/\s*\d/);                                              // no bare "5,000 / 4,500"
  await o.ctx.close();
});

test('the owner adds a branch from the Branches screen and it appears in the branch picker; a branch manager has no such screen', async ({ browser }) => {
  const o = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  await o.page.goto('/branches');
  const name = 'شعبه آزمون ' + Math.random().toString(36).slice(2, 6);
  await o.page.getByRole('button', { name: 'شعبهٔ جدید' }).click();
  await o.page.getByLabel('نام شعبه').fill(name);
  await o.page.getByRole('button', { name: 'ساختن شعبه' }).click();
  await expect(o.page.locator('main p', { hasText: name }).first()).toBeVisible();
  await expect(o.page.getByRole('combobox', { name: 'شعبهٔ فعال' }).first()).toBeVisible();
  const me = await (await o.page.request.get('/api/auth/me')).json();
  expect(me.branches.some((b: any) => b.name === name)).toBe(true);                                       // the owner works in it at once
  await o.ctx.close();
  const m = await signIn(browser, 'manager', { viewport: { width: 1280, height: 900 } });
  await expect(m.page.getByRole('link', { name: 'شعبه‌ها' })).toHaveCount(0);
  expect((await m.page.request.get('/api/branches')).status()).toBe(403);
  await m.ctx.close();
});
