import { expect, test } from '@playwright/test';
import { PHONE, signIn } from './support';

/**
 * A crawl of the whole staff app: every demo role opens every screen it is allowed to see, on a desktop and on a phone. Nothing may throw a script error,
 * call the API and get an error, scroll sideways, or show a leftover English word. This catches the "a screen I did not look at is broken" class of bug.
 */
const ROLES: [string, string[]][] = [
  ['owner', ['/dashboard', '/pos', '/kitchen', '/stock', '/menu', '/branding', '/notifications', '/attributes', '/branches', '/staff', '/roles']],
  ['manager', ['/dashboard', '/pos', '/kitchen', '/stock', '/staff', '/roles']],
  ['cashier', ['/pos', '/my-sales']],
  ['waiter', ['/pos']],
  ['kitchen', ['/kitchen']],
  ['stock', ['/stock']],
];
// lower-case words are user names and slugs (data); a Capitalised or UPPER-CASE English word in the interface is a leftover
const LATIN = /(?<![A-Za-z0-9_./#@-])[A-Z][A-Za-z]{3,}(?![A-Za-z0-9_./-])/;
const ALLOWED = /^[SDV][a-z0-9]{3}$|WebP|PNG|JPG|JPEG|narenj|Narenj|Vazirmatn|PWA|QR|HTTPS|API|VAPID|WebSocket|Enter|Telegram|Slack|Mattermost|SMS|https?|iOS|Android|iPhone|Google|Apple|Mozilla|OTP|ERP|CRM|ML|mg|kg/;

for (const [user, pages] of ROLES) {
  for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', PHONE]] as const) {
    test(`crawl: ${user} on ${label} opens every allowed screen without errors, overflow or English leftovers`, async ({ browser }) => {
      const s = await signIn(browser, user, opts);
      const errors: string[] = [];
      s.page.on('pageerror', (e) => errors.push('script: ' + e.message));
      s.page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && ![401, 429].includes(r.status())) errors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
      for (const path of pages) {
        await s.page.goto(path);
        await s.page.waitForLoadState('networkidle');
        const text = (await s.page.locator('body').innerText()).trim();
        expect(text.length, `${path} is empty`).toBeGreaterThan(20);
        const over = await s.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${path} scrolls sideways by ${over}px`).toBeLessThanOrEqual(1);
        const english = text.split(/\s+/).filter((w) => LATIN.test(w) && !ALLOWED.test(w));
        expect(english, `${path} shows English text`).toEqual([]);
      }
      expect(errors).toEqual([]);
      await s.ctx.close();
    });
  }
}
