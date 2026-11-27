import { expect, test, type Browser } from '@playwright/test';
import { PASSWORD } from './support';

/**
 * Platform admin panel in a real browser: the operator creates a restaurant, hands over the one-time password,
 * the new owner signs in to the staff app, then the operator suspends the tenant and the owner is locked out.
 * A "support" operator gets a read-only panel.
 */
async function adminSignIn(browser: Browser, username: string) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fa-IR' });
  const page = await ctx.newPage();
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto('/admin/login');
    await page.getByLabel('نام کاربری').fill(username);
    await page.getByLabel('گذرواژه').fill(PASSWORD);
    await page.getByRole('button', { name: 'ورود' }).click();
    const throttled = page.getByText('تلاش‌های ناموفق زیاد بود');
    const ok = await Promise.race([page.waitForURL(/\/admin\/tenants/).then(() => true), throttled.waitFor({ timeout: 20_000 }).then(() => false)]).catch(() => false);
    if (ok) return { ctx, page };
    await page.waitForTimeout(20_000);
  }
  throw new Error('admin sign-in failed');
}

test('operator creates a tenant, owner signs in, operator suspends it', async ({ browser }) => {
  const id = Date.now().toString(36);
  const slug = `e2e-${id}`, ownerUser = `own_${id}`;
  const { ctx, page } = await adminSignIn(browser, 'admin');
  await expect(page.getByRole('heading', { name: 'مجموعه‌ها' })).toBeVisible();
  await page.getByLabel('جستجوی مجموعه').fill('narenj');                                         // search happens in the database
  await expect(page.getByTestId('tenant-narenj')).toBeVisible();                                // the demo tenants are listed (metadata only)
  await page.getByLabel('جستجوی مجموعه').fill('');

  await page.getByRole('button', { name: 'مجموعهٔ جدید' }).click();
  await page.getByLabel('نام مجموعه').fill(`کافه آزمون ${id}`);
  await page.getByLabel(/شناسه/).fill(slug);
  await page.getByLabel('نام مدیر').fill('مدیر آزمون');
  await page.getByLabel('نام کاربری مدیر').fill(ownerUser);
  await page.getByRole('button', { name: 'ساخت مجموعه' }).click();
  const temp = (await page.getByTestId('temp-password').textContent())!.trim();
  expect(temp).toHaveLength(12);
  await expect(page.getByTestId(`tenant-${slug}`)).toContainText('فعال');

  // the new owner signs in to the STAFF app with the one-time password
  const staff = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fa-IR' });
  const sp = await staff.newPage();
  const loginAs = async (user: string, pass: string) => {
    await sp.goto('/login');
    await sp.getByLabel('نام کاربری').fill(user); await sp.getByLabel('گذرواژه').fill(pass);
    await sp.getByRole('button', { name: 'ورود' }).click();
  };
  // sign-in is rate-limited per address on purpose, so after a busy minute of earlier tests wait like a person would and try again
  for (let attempt = 0; attempt < 4; attempt++) {
    await loginAs(ownerUser, temp);
    const left = await Promise.race([sp.waitForURL((u) => !u.pathname.startsWith('/login')).then(() => true), sp.getByText('تلاش‌های ناموفق زیاد بود').waitFor({ timeout: 20_000 }).then(() => false)]).catch(() => false);
    if (left) break;
    await sp.waitForTimeout(20_000);
  }
  await sp.waitForURL((u) => !u.pathname.startsWith('/login'));
  expect((await (await sp.request.get('/api/auth/me')).json()).restaurant).toContain('کافه آزمون');

  // suspend: the owner is signed out at once and cannot sign in again
  await page.getByTestId(`tenant-${slug}`).getByRole('button', { name: 'تعلیق' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'تعلیق', exact: true }).click();
  await expect(page.getByTestId(`tenant-${slug}`)).toContainText('تعلیق‌شده');
  expect((await sp.request.get('/api/auth/me')).status()).toBe(401);
  await loginAs(ownerUser, temp);
  await expect(sp.getByText('نام کاربری یا گذرواژه نادرست است')).toBeVisible();

  // reactivate
  await page.getByTestId(`tenant-${slug}`).getByRole('button', { name: 'فعال‌سازی' }).click();
  await expect(page.getByTestId(`tenant-${slug}`)).toContainText('فعال');
  await Promise.all([ctx.close(), staff.close()]);
});

test('support operator has a read-only panel and a tenant login is not an admin login', async ({ browser }) => {
  const { ctx, page } = await adminSignIn(browser, 'support');
  await expect(page.getByRole('heading', { name: 'مجموعه‌ها' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'مجموعهٔ جدید' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'تعلیق' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'ادمین‌ها' })).toHaveCount(0);
  await page.goto('/admin/admins');
  await expect(page).toHaveURL(/\/admin\/tenants/);                                              // no permission: bounced back
  await ctx.close();
});

test('owner lands on the dashboard; the login helper is a demo-only feature', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fa-IR' });
  const page = await ctx.newPage();
  await page.goto('/login');
  await expect(page.getByText('حساب‌های نمایشی')).toBeVisible();                                  // this compose stack is a demo (DEMO_HINTS=true)
  await expect(page.getByText('waiter_b')).toBeVisible();
  const cfg = await (await page.request.get('/api/public/config')).json();
  expect(cfg).toEqual({ demoHints: true });
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.getByLabel('نام کاربری').fill('owner'); await page.getByLabel('گذرواژه').fill(PASSWORD);
    await page.getByRole('button', { name: 'ورود' }).click();
    if (await page.waitForURL(/\/dashboard/, { timeout: 20_000 }).then(() => true).catch(() => false)) break;
    await page.waitForTimeout(20_000);
  }
  await expect(page).toHaveURL(/\/dashboard/);                                                    // manager -> report, not the register
  await ctx.close();
});

test('operator changes their own password in the panel', async ({ browser }) => {
  const id = Date.now().toString(36);
  const { ctx, page } = await adminSignIn(browser, 'admin');
  await page.getByRole('button', { name: 'ادمین جدید' }).count();                                  // (admins page is separate)
  await page.goto('/admin/admins');
  await page.getByRole('button', { name: 'ادمین جدید' }).click();
  await page.getByLabel('نام نمایشی').fill('اپراتور ' + id); await page.getByLabel('نام کاربری').fill('op_' + id);
  await page.getByRole('button', { name: 'ساخت حساب' }).click();
  const temp = (await page.getByTestId('temp-password').textContent())!.trim();
  await ctx.close();
  const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fa-IR' });
  const p2 = await c2.newPage();
  for (let attempt = 0; attempt < 4; attempt++) {
    await p2.goto('/admin/login');
    await p2.getByLabel('نام کاربری').fill('op_' + id); await p2.getByLabel('گذرواژه').fill(temp);
    await p2.getByRole('button', { name: 'ورود' }).click();
    if (await p2.waitForURL(/\/admin\/tenants/, { timeout: 20_000 }).then(() => true).catch(() => false)) break;
    await p2.waitForTimeout(20_000);
  }
  await p2.getByRole('button', { name: 'تغییر گذرواژه' }).click();
  await p2.getByLabel('گذرواژهٔ فعلی').fill(temp);
  await p2.getByLabel(/گذرواژهٔ جدید/).fill('my-new-secret-1');
  await p2.getByRole('button', { name: 'ذخیره' }).click();
  await expect(p2.getByText('گذرواژه عوض شد')).toBeVisible();
  expect((await p2.request.get('/api/admin/auth/me')).status()).toBe(200);                         // this session survives
  await c2.close();
});
