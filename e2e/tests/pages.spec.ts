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
