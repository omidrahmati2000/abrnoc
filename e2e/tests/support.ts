import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export const PASSWORD = process.env.E2E_PASSWORD ?? 'narenj-demo';
export const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

/** Real sign-in through the UI. Login is rate-limited (10/min/IP) on purpose, so back-to-back runs may be throttled: wait and retry like a person would. */
export async function signIn(browser: Browser, username: string, opts: object): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...opts, locale: 'fa-IR' });
  const page = await ctx.newPage();
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto('/login');
    await page.getByLabel('نام کاربری').fill(username);
    await page.getByLabel('گذرواژه').fill(PASSWORD);
    await page.getByRole('button', { name: 'ورود' }).click();
    const throttled = page.getByText('تلاش‌های ناموفق زیاد بود');
    const left = await Promise.race([page.waitForURL((u) => !u.pathname.startsWith('/login')).then(() => true), throttled.waitFor({ timeout: 20_000 }).then(() => false)]).catch(() => false);
    if (left) return { ctx, page };
    await page.waitForTimeout(20_000);                                                     // throttled: the window is one minute
  }
  throw new Error(`could not sign in as ${username}`);
}
export const stockOf = async (page: Page, name: string, branch: string) => (await (await page.request.get('/api/stock', { headers: { 'x-branch-id': branch } })).json()).find((r: any) => r.name === name).balance as number;
export const myBranch = async (page: Page) => (await (await page.request.get('/api/auth/me')).json()).user.branchId as string;   // the cashier works in ONE branch; check stock there

