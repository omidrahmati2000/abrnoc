import { expect, test } from '@playwright/test';
import { fa, PHONE, signIn } from './support';

/**
 * Floor service in a real browser: a waiter on a phone takes a table order with the guest's name and mobile number,
 * the kitchen sees the name (never the phone), a colleague waiter can follow the open tab but has no history, and the main cashier closes the bill.
 */
test('waiter takes a table order -> kitchen -> main cashier closes the bill', async ({ browser }) => {
  const table = `WA${Date.now() % 100000}`;
  const { ctx: wCtx, page: waiter } = await signIn(browser, 'waiter', PHONE);
  // a waiter's app is the floor only: titled "orders" (not "register"), no one-item tab bar, no stock/reports/staff
  await expect(waiter.getByRole('navigation', { name: 'ناوبری اصلی' })).toHaveCount(0);
  await expect(waiter.getByText('صندوق و سفارش')).toHaveCount(0);
  await expect(waiter.getByText('سفارش‌ها').first()).toBeVisible();
  await expect(waiter.getByText('ثبت: پریسا مرادی')).toBeVisible();                              // a colleague's open tab shows who owns it
  for (const hidden of ['انبار', 'گزارش', 'کارکنان']) await expect(waiter.getByText(hidden, { exact: true })).toHaveCount(0);

  await waiter.getByRole('button', { name: 'سفارش جدید' }).click();
  await waiter.getByLabel('شمارهٔ میز').fill(table);
  await waiter.getByRole('button', { name: /افزودن نام و موبایل مشتری/ }).click();
  await waiter.getByLabel('نام مشتری').fill('خانم کیانی');
  await waiter.getByLabel('موبایل').fill('۰۹۱۲۳۴۵۶۷۸۹');
  await waiter.getByRole('button', { name: 'ایجاد سفارش' }).click();
  await expect(waiter.getByText(`میز ${table}`)).toBeVisible();
  await expect(waiter.getByText('خانم کیانی')).toBeVisible();
  await expect(waiter.getByText('09123456789')).toBeVisible();                                   // Persian digits normalised by the server

  await waiter.getByRole('button', { name: 'افزودن آیتم' }).click();
  await waiter.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('چای');
  await waiter.getByRole('button', { name: 'افزودن چای', exact: true }).click();
  await expect(waiter.getByText('چای اضافه شد')).toBeVisible();
  await expect(waiter.getByLabel('۱ عدد در سفارش')).toBeVisible();                              // the picker shows what the order already holds
  await waiter.getByRole('button', { name: /^تمام/ }).click();
  await expect(waiter.getByRole('button', { name: /بستن/ })).toHaveCount(0);                      // no payment for waiters
  await expect(waiter.getByText('تخفیف')).toHaveCount(0);
  await waiter.getByRole('button', { name: /^ارسال/ }).click();
  await expect(waiter.getByText('به آشپزخانه ارسال شد')).toBeVisible();

  // kitchen: sees the table and the guest name, but the phone number never reaches it
  const kitchen = await signIn(browser, 'kitchen', { viewport: { width: 1280, height: 900 } });
  await kitchen.page.goto('/kitchen');
  const card = kitchen.page.locator('.mantine-Card-root', { hasText: table });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('خانم کیانی');
  await expect(kitchen.page.getByText('09123456789')).toHaveCount(0);
  await card.getByRole('button', { name: 'آماده' }).click();

  // a colleague waiter sees the open tab (follow-up) but has no history at all
  const other = await signIn(browser, 'waiter_b', PHONE);
  await expect(other.page.getByText(`میز ${table}`)).toBeVisible();
  await expect(other.page.getByText('سفارش‌های باز')).toBeVisible();
  await expect(other.page.getByText('تاریخچه')).toHaveCount(0);

  // the main cashier sees everything and closes the bill
  const cashier = await signIn(browser, 'cashier', { viewport: { width: 1280, height: 900 } });
  await cashier.page.getByText(`میز ${table}`).click();
  await expect(cashier.page.getByText('09123456789')).toBeVisible();
  await cashier.page.getByRole('button', { name: 'بستن صورتحساب' }).click();
  await expect(cashier.page.getByText(`${fa(60000)} تومان`).last()).toBeVisible();
  // split bill: 25,000 cash + the rest by card; the button stays disabled until the parts add up exactly
  await cashier.page.getByText('تقسیم', { exact: true }).click();
  const pay = cashier.page.getByRole('button', { name: 'ثبت پرداخت و بستن' });
  await expect(pay).toBeDisabled();
  await cashier.page.getByLabel('مبلغ 1').fill('25000');
  await expect(cashier.page.getByText(/باقی مانده/)).toBeVisible();
  await cashier.page.getByRole('button', { name: 'پر کردن باقی‌مانده' }).click();
  await expect(cashier.page.getByText('جمع پرداخت‌ها برابر است')).toBeVisible();
  await pay.click();
  await expect(cashier.page.getByText('صورتحساب بسته شد')).toBeVisible();
  const branchId = (await (await cashier.page.request.get('/api/auth/me')).json()).user?.branchId;
  const closedList = await (await cashier.page.request.get('/api/orders?status=closed&limit=5', { headers: { 'x-branch-id': branchId } })).json();
  const last = await (await cashier.page.request.get(`/api/orders/${closedList[0].id}`, { headers: { 'x-branch-id': branchId } })).json();
  expect(last.payments.map((p: any) => [p.method, p.amount]).sort()).toEqual([['card', 35000], ['cash', 25000]]);

  await Promise.all([wCtx.close(), kitchen.ctx.close(), other.ctx.close(), cashier.ctx.close()]);
});
