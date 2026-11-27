import { expect, test } from '@playwright/test';
import { PHONE, signIn } from './support';

const MENU = '/m/narenj-valiasr-demo-menu';

test('customer basket: add dishes, choose a size, it survives a reload, it is only a memo (no payment), and the sheet closes smoothly', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, locale: 'fa-IR' });
  const page = await ctx.newPage();
  await page.goto(MENU);
  await page.getByRole('button', { name: 'افزودن چای به سبد' }).click();                                    // a simple dish goes straight in
  await expect(page.getByRole('status')).toHaveText('به سبد اضافه شد');
  await page.getByRole('button', { name: 'افزودن لاته به سبد' }).click();                                    // a dish with sizes opens the chooser
  const sheet = page.getByRole('dialog', { name: 'لاته' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('radio', { name: /بزرگ/ }).click();
  await sheet.getByRole('button', { name: 'بیشتر' }).click();                                              // two large lattes
  await sheet.getByRole('button', { name: /افزودن به سبد/ }).click();
  await expect(sheet).toHaveCount(0);
  const bar = page.getByRole('button', { name: /سبد من، ۳ مورد/ });
  await expect(bar).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /سبد من، ۳ مورد/ })).toBeVisible();                       // kept on this device
  await page.getByRole('button', { name: /سبد من، ۳ مورد/ }).click();
  const basket = page.getByRole('dialog', { name: 'سبد من' });
  await expect(basket.getByText('لاته — بزرگ')).toBeVisible();
  const [x, c] = [await basket.locator('.sheet-head .muted').boundingBox(), await basket.locator('.sheet-close').boundingBox()];
  expect(x!.y).toBeGreaterThanOrEqual(c!.y + c!.height - 1);                                              // the item count is not hidden under the close button
  await expect(basket.getByText(/پرداخت و ثبت سفارش از اینجا انجام نمی‌شود/)).toBeVisible();
  await expect(basket.getByRole('button', { name: /پرداخت|پرداختن/ })).toHaveCount(0);                    // a memo only: nothing to pay
  await basket.getByRole('button', { name: 'خالی کردن سبد' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /سبد من،/ })).toHaveCount(0);
  await ctx.close();
});

test('the dish sheet slides away smoothly when you tap outside or drag it down', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, locale: 'fa-IR' });
  const page = await ctx.newPage();
  await page.goto(MENU);
  await page.getByRole('button', { name: 'افزودن لاته به سبد' }).click();
  const sheet = page.locator('.sheet');
  await expect(sheet).toBeVisible();
  await page.mouse.click(180, 12);                                                                         // outside the sheet
  await expect(page.locator('.scrim.closing')).toHaveCount(1);                                             // animating out, not vanishing
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'افزودن لاته به سبد' }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);                                                      // the opening slide has finished (a moving target cannot be grabbed)
  const img = await page.locator('.sheet-img').boundingBox();
  await page.mouse.move(img!.x + 100, img!.y + 40); await page.mouse.down();
  await page.mouse.move(img!.x + 100, img!.y + 120, { steps: 5 });
  await expect(sheet).toHaveCSS('transform', /matrix/);                                                    // follows the pointer
  await page.mouse.move(img!.x + 100, img!.y + 320, { steps: 8 }); await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  await ctx.close();
});

test('branding preview is live: template, colour and tagline change in the preview before anything is saved', async ({ browser }) => {
  const o = await signIn(browser, 'owner', { viewport: { width: 1400, height: 900 } });
  await o.page.goto('/branding');
  const frame = o.page.frameLocator('iframe[title="پیش‌نمایش منو"]');
  await expect(frame.locator('.hero')).toBeVisible();
  const other = (await frame.locator('.t-noir').count()) ? 'آیوری' : 'نوآر';
  await o.page.getByRole('button', { name: new RegExp(other) }).click();
  await expect(frame.locator(other === 'آیوری' ? '.t-ivory' : '.t-noir')).toBeVisible();
  await o.page.getByLabel('جملهٔ کوتاه زیر نام').fill('جملهٔ آزمایشی زنده');
  await expect(frame.getByText('جملهٔ آزمایشی زنده')).toBeVisible();
  await o.page.reload();                                                                                   // nothing was saved
  await expect(o.page.frameLocator('iframe[title="پیش‌نمایش منو"]').getByText('جملهٔ آزمایشی زنده')).toHaveCount(0);
  await o.ctx.close();
});

test('history filters use the Persian calendar, and the order list does not squash its cards', async ({ browser }) => {
  const o = await signIn(browser, 'owner', { viewport: { width: 1280, height: 900 } });
  await o.page.goto('/pos');
  const col = await o.page.locator('.sticky-col').boundingBox();
  const lab = await o.page.getByRole('radiogroup', { name: 'نوع سفارش‌ها' }).getByText('تاریخچه').boundingBox();
  expect(lab!.x).toBeGreaterThanOrEqual(col!.x); expect(lab!.x + lab!.width).toBeLessThanOrEqual(col!.x + col!.width);   // fully inside the column, not clipped beside the new-order button
  await o.page.getByRole('radiogroup', { name: 'نوع سفارش‌ها' }).getByText('تاریخچه').click();                                           // an obvious tab with an icon, not a label
  const from = o.page.getByRole('group', { name: 'از روز' });
  await from.getByRole('button', { name: /انتخاب نشده/ }).click();                                        // a real month calendar opens
  const cal = o.page.getByRole('dialog').filter({ has: o.page.getByRole('button', { name: 'ماه قبل' }) });
  await expect(cal.getByText(/^(فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند) ۱۴[۰-۹]{2}$/)).toBeVisible();   // Jalali month and year (۱۴۰x), not 2026
  await expect(cal.getByText('ش', { exact: true })).toBeVisible();                                         // the week starts on Saturday
  await cal.getByRole('button', { name: 'ماه قبل' }).click();
  await cal.getByRole('button', { name: /^۱۵ / }).click();                                                 // pick the 15th of that month
  await expect(from.getByRole('button', { name: /^از روز: [۰-۹]{4}\/[۰-۹]{2}\/۱۵$|^[۰-۹]{4}\/[۰-۹]{2}\/۱۵$/ }).first()).toBeVisible();
  await expect(from.getByRole('button', { name: 'پاک کردن تاریخ' })).toBeVisible();                       // a clearable field
  const cards = o.page.locator('.sticky-col button:has(.mantine-Card-root)');
  await expect(cards.first()).toBeVisible();
  const heights = await cards.evaluateAll((els) => els.slice(-6).map((e) => Math.round(e.getBoundingClientRect().height)));
  for (const h of heights) expect(h).toBeGreaterThanOrEqual(60);                                           // every card keeps its full height
  const first = await cards.count();
  expect(first).toBeLessThanOrEqual(25);                                                                   // one page, not the whole history
  await o.page.locator('.sticky-col').evaluate((el) => { el.scrollTop = el.scrollHeight; });                 // scrolling near the end loads the next page by itself
  await expect.poll(async () => cards.count(), { timeout: 8000 }).toBeGreaterThan(first);
  await o.ctx.close();
});
