import { expect, test, type Page } from '@playwright/test';
import { PHONE, myBranch, signIn } from './support';

/**
 * The wifi drops in the middle of service. A waiter on a phone keeps taking orders; everything waits on the device and is sent when the
 * connection returns, exactly once. Also: an answer that is lost on the way back must not duplicate a line.
 */
const openOrders = async (page: Page, branch: string) => (await (await page.request.get('/api/orders?status=open&limit=100', { headers: { 'x-branch-id': branch } })).json()) as any[];
const detail = async (page: Page, id: string, branch: string) => (await (await page.request.get(`/api/orders/${id}`, { headers: { 'x-branch-id': branch } })).json());

test('offline: orders and lines are kept on the phone, survive a reload, and are sent once when the network is back', async ({ browser }) => {
  const stamp = Date.now() % 100000, tableA = `OA${stamp}`, tableB = `OB${stamp}`;
  const { ctx, page } = await signIn(browser, 'waiter', PHONE);
  const branch = await myBranch(page);

  // ---------- online first: a normal order (also warms the menu and order caches, as a real shift would) ----------
  await page.getByRole('button', { name: 'سفارش جدید' }).click();
  await page.getByLabel('شمارهٔ میز').fill(tableA);
  await page.getByRole('button', { name: 'ایجاد سفارش' }).click();
  await expect(page.getByText(`میز ${tableA}`)).toBeVisible();
  await page.getByRole('button', { name: 'افزودن آیتم' }).click();
  await page.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('چای');
  await page.getByRole('button', { name: 'افزودن چای', exact: true }).click();
  await expect(page.getByText('چای اضافه شد')).toBeVisible();
  await page.getByRole('button', { name: /^تمام/ }).click();

  // let the service worker cache this page, then lose the network
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 20_000 });
  await page.reload();
  await expect(page.getByText(`میز ${tableA}`)).toBeVisible();
  await ctx.setOffline(true);
  await expect(page.getByText(/آفلاین هستید/)).toBeVisible({ timeout: 30_000 });

  // ---------- offline: a new table, two lines, and a send, all accepted on the phone ----------
  await page.getByRole('button', { name: 'سفارش جدید' }).click();
  await page.getByLabel('شمارهٔ میز').fill(tableB);
  await page.getByRole('button', { name: 'ایجاد سفارش' }).click();
  await expect(page.getByText(/ذخیره شد و با وصل شدن اینترنت ثبت می‌شود|ذخیره شد؛ بعد|در گوشی ذخیره شد/).first()).toBeVisible();
  await expect(page.getByText(`میز ${tableB}`)).toBeVisible();
  for (const name of ['چای', 'دوغ']) {
    await page.getByRole('button', { name: 'افزودن آیتم' }).click();
    await page.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill(name);
    await page.getByRole('button', { name: `افزودن ${name}`, exact: true }).click();
    const sheet = page.getByRole('button', { name: /افزودن به سفارش/ });                         // items with sizes ask for the size first
    const toast = page.getByText(`${name} در صف ثبت شد`);
    await Promise.race([sheet.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined), toast.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)]);
    if (await sheet.isVisible()) await sheet.click();
    await expect(toast).toBeVisible();
    await page.getByRole('button', { name: /^تمام/ }).click();
  }
  await expect(page.getByText('در صف', { exact: true })).toHaveCount(2);                          // both lines are marked as waiting
  await page.getByRole('button', { name: /^ارسال/ }).click();
  await expect(page.getByText('ارسال در صف است')).toBeVisible();
  await expect(page.getByRole('button', { name: 'ارسال در صف' })).toBeDisabled();

  // the queue survives a reload while still offline
  await page.reload();
  await expect(page.getByText(/آفلاین هستید/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`میز ${tableB}`)).toBeVisible();

  // a line on an order the server already has (cached list), added offline: shown as waiting on top of what the server last said
  await page.getByText(`میز ${tableA}`).click();                                                  // after the reload we are on the list again
  await page.getByRole('button', { name: 'افزودن آیتم' }).click();
  await page.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('چای');
  await page.getByRole('button', { name: 'افزودن چای', exact: true }).click();
  await expect(page.getByText('چای در صف ثبت شد')).toBeVisible();
  await page.getByRole('button', { name: /^تمام/ }).click();
  await expect(page.getByText('در صف', { exact: true })).toHaveCount(1);

  // ---------- network back: everything is sent, once ----------
  await ctx.setOffline(false);
  await expect(page.getByText(/آفلاین هستید|در صف ارسال است|در حال ارسال/)).toHaveCount(0, { timeout: 45_000 });
  const orders = (await openOrders(page, branch)).filter((o) => o.tableLabel === tableB);
  expect(orders).toHaveLength(1);                                                                // one order, not a duplicate per retry
  const b = await detail(page, orders[0].id, branch);
  expect(b.lines.filter((l: any) => l.status !== 'cancelled').map((l: any) => l.name).sort()).toEqual(['چای', 'دوغ'].sort());
  const a = (await openOrders(page, branch)).find((o) => o.tableLabel === tableA)!;
  expect((await detail(page, a.id, branch)).lines.filter((l: any) => l.name === 'چای' && l.status !== 'cancelled')).toHaveLength(2);   // the original tea + the one added offline, once
  expect(b.lines.every((l: any) => l.status === 'sent' || l.status === 'preparing' || l.status === 'ready')).toBe(true);   // the queued send happened
  await ctx.close();
});

test('a lost answer never duplicates a line: the retry reuses the same idempotency key', async ({ browser }) => {
  const table = `OL${Date.now() % 100000}`;
  const { ctx, page } = await signIn(browser, 'waiter', PHONE);
  const branch = await myBranch(page);
  await page.getByRole('button', { name: 'سفارش جدید' }).click();
  await page.getByLabel('شمارهٔ میز').fill(table);
  await page.getByRole('button', { name: 'ایجاد سفارش' }).click();
  await expect(page.getByText(`میز ${table}`)).toBeVisible();

  // the server stores the line, but the answer never reaches the phone (once)
  let dropped = 0;
  await page.route('**/api/orders/*/lines', async (route) => {
    if (dropped++ === 0) { await route.fetch(); await route.abort('connectionreset'); } else await route.continue();
  });
  await page.getByRole('button', { name: 'افزودن آیتم' }).click();
  await page.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('چای');
  await page.getByRole('button', { name: 'افزودن چای', exact: true }).click();
  await expect(page.getByText(/چای (در صف ثبت شد|اضافه شد)/)).toBeVisible();
  await page.getByRole('button', { name: /^تمام/ }).click();
  await expect(page.getByText(/در صف/)).toHaveCount(0, { timeout: 45_000 });                    // the retry went through
  const o = (await openOrders(page, branch)).find((x) => x.tableLabel === table)!;
  const d = await detail(page, o.id, branch);
  expect(d.lines.filter((l: any) => l.status !== 'cancelled')).toHaveLength(1);                  // one line, not two
  await ctx.close();
});
