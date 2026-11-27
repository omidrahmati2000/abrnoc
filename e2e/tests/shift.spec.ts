import { expect, test } from '@playwright/test';
import { fa, myBranch, PHONE, signIn, stockOf } from './support';

/**
 * Browser end-to-end: the real UI, real API, real database.
 *  cashier (PHONE) opens a table -> adds items incl. a sized item with an add-on -> sends to the kitchen
 *  kitchen (TABLET/DESKTOP) cooks it -> cashier closes the bill -> stock ledger and the customer menu are checked.
 */

test('a full service: phone cashier -> kitchen -> bill -> stock -> customer menu', async ({ browser }) => {
  const table = `UI${Date.now() % 100000}`;
  const owner = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  // ---------- cashier on a phone ----------
  const { ctx: cashierCtx, page: cashier } = await signIn(browser, 'cashier', PHONE);
  const branch = await myBranch(cashier);
  const coffee0 = await stockOf(owner.page, 'دانه قهوه', branch);                              // espresso beans in the cashier's branch before the shift
  await expect(cashier.getByRole('navigation', { name: 'ناوبری اصلی' })).toBeVisible();        // native-style bottom navigation on phones
  await cashier.getByRole('button', { name: 'سفارش جدید' }).click();
  await cashier.getByLabel('شمارهٔ میز').fill(table);
  await cashier.getByRole('button', { name: 'ایجاد سفارش' }).click();
  await expect(cashier.getByText(`میز ${table}`)).toBeVisible();

  // a plain item (no options) is added with ONE tap from the "add item" sheet
  await cashier.getByRole('button', { name: 'افزودن آیتم' }).click();
  await cashier.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('چای');
  await cashier.getByRole('button', { name: 'افزودن چای', exact: true }).click();
  await expect(cashier.getByText('چای اضافه شد')).toBeVisible();

  // an item with ADD-ONLY options (kebab) opens the option sheet: one extra tomato/pepper
  await cashier.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('کوبیده');
  await cashier.getByRole('button', { name: 'افزودن چلوکباب کوبیده' }).click();
  await cashier.getByRole('button', { name: 'زیاد گوجه و فلفل اضافه' }).click();
  await cashier.getByRole('button', { name: /افزودن به سفارش/ }).click();
  await expect(cashier.getByText('چلوکباب کوبیده اضافه شد')).toBeVisible();

  // an item with SIZES + ADD-ONS opens the option sheet: large latte + one extra shot
  await cashier.getByPlaceholder('جستجوی غذا یا نوشیدنی…').fill('لاته');
  await cashier.getByRole('button', { name: 'افزودن لاته' }).click();
  await expect(cashier.getByText('اندازه', { exact: true })).toBeVisible();
  await cashier.getByText(/بزرگ/).first().click();
  await cashier.getByRole('button', { name: 'زیاد شات اضافه اسپرسو' }).click();
  await cashier.getByRole('button', { name: /افزودن به سفارش/ }).click();
  await expect(cashier.getByText('لاته اضافه شد')).toBeVisible();
  await cashier.getByRole('button', { name: /^تمام/ }).click();

  // the bill is exactly: tea 60,000 + kebab 480,000 + extra veg 25,000 + large latte (170,000 + 30,000) + extra shot 30,000
  const expected = 60000 + 480000 + 25000 + 170000 + 30000 + 30000;
  await expect(cashier.getByText(`${fa(expected)} تومان`).first()).toBeVisible();
  await expect(cashier.getByText('بزرگ').first()).toBeVisible();
  await expect(cashier.getByText(/شات اضافه اسپرسو/).first()).toBeVisible();

  await cashier.getByRole('button', { name: /^ارسال/ }).click();
  await expect(cashier.getByText('به آشپزخانه ارسال شد')).toBeVisible();

  // stock is consumed at send: a large latte uses the SAME 18 g of beans as the base (only milk grows: +120 ml), plus the extra shot's 18 g = 36 g
  const coffee1 = await stockOf(owner.page, 'دانه قهوه', branch);
  expect(coffee0 - coffee1).toBeCloseTo(36, 2);

  // ---------- kitchen on a larger screen ----------
  const kitchen = await signIn(browser, 'kitchen', { viewport: { width: 1280, height: 900 } });
  await kitchen.page.goto('/kitchen');
  const cards = kitchen.page.locator('.mantine-Card-root', { hasText: table });
  await expect(cards).toHaveCount(3);                                                          // three lines of our table
  await expect(cards.filter({ hasText: 'بزرگ' })).toContainText('شات اضافه اسپرسو');            // the kitchen sees size + extra
  // mark every line ready: always click a card that still has a "ready" button (cards move columns as the board refreshes)
  for (let i = 0; i < 3; i++) await cards.getByRole('button', { name: 'آماده' }).first().click();
  await expect(cards).toHaveCount(3);                                                          // cards move to the "ready" column
  await expect(kitchen.page.locator('.mantine-Card-root', { hasText: table }).getByRole('button', { name: 'آماده' })).toHaveCount(0);

  // ---------- back to the cashier: close the bill ----------
  await cashier.getByRole('button', { name: 'بستن حساب' }).click();
  await expect(cashier.getByText(`${fa(expected)} تومان`).last()).toBeVisible();
  await cashier.getByRole('button', { name: 'ثبت پرداخت و بستن' }).click();
  await expect(cashier.getByText('صورتحساب بسته شد')).toBeVisible();

  // the closed bill appears in the cashier's own "my sales"
  const me = await (await cashier.request.get(`/api/reports/me`, { headers: { 'x-branch-id': branch } })).json();
  expect(me.totals.revenue).toBeGreaterThanOrEqual(expected);

  // end of day: the cashier counts the drawer; the count is saved with its difference (a record, not an on-screen sum)
  await cashier.goto('/my-sales');
  await cashier.getByLabel('نقد شمرده‌شده در کشو').fill('1');
  await expect(cashier.getByText(/کمتر از ثبت‌شده|بیشتر از ثبت‌شده|برابر است/).first()).toBeVisible();      // the live difference
  await cashier.getByLabel('توضیح (اختیاری)').fill('آزمون مرورگر');
  await cashier.getByRole('button', { name: 'ثبت شمارش' }).click();
  await expect(cashier.getByText('شمارش ثبت شد')).toBeVisible();
  await expect(cashier.getByRole('region', { name: 'شمارش‌های ثبت‌شده' }).or(cashier.getByLabel('شمارش‌های ثبت‌شده')).getByText(/نقد/)).toBeVisible();
  await cashier.goto('/pos');

  // ---------- the customer menu on a phone ----------
  const diner = await browser.newContext({ ...PHONE, locale: 'fa-IR' });
  const menu = await diner.newPage();
  await menu.goto('/m/narenj-valiasr-demo-menu');
  await expect(menu.getByRole('heading', { level: 1 })).toContainText('نارنج');
  await expect(menu.getByRole('navigation', { name: 'دسته‌بندی منو' })).toBeVisible();
  await menu.getByRole('button', { name: 'جزئیات چلوکباب کوبیده' }).click();
  const sheet = menu.getByRole('dialog', { name: 'چلوکباب کوبیده' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('مواد تشکیل‌دهنده')).toBeVisible();
  await expect(sheet.getByText('آلرژن‌ها')).toBeVisible();
  await expect.poll(() => sheet.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);   // the photo really loaded
  await menu.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await menu.getByRole('button', { name: 'جزئیات لاته' }).click();                                       // a sized item is clickable and lists its sizes
  await expect(menu.getByRole('dialog').getByRole('heading', { name: 'اندازه', exact: true })).toBeVisible();
  await expect(menu.getByRole('dialog').getByText('افزودنی‌ها')).toBeVisible();

  await Promise.all([cashierCtx.close(), kitchen.ctx.close(), owner.ctx.close(), diner.close()]);
});
