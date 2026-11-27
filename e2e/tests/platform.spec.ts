import { expect, test } from '@playwright/test';
import { PHONE, myBranch, signIn } from './support';

const DESK = { viewport: { width: 1280, height: 900 } };

/** The multi-role, multi-branch, multi-restaurant person; alerts to the people who must know; the restaurant's own item attributes; prep-time promises. */

test('one person in two restaurants: a different role and different data in each, switched from the account menu', async ({ browser }) => {
  const p = await signIn(browser, 'partner', DESK);
  // the app opens the restaurant used last (a previous run ends in Aram), so start from Narenj whatever the history. The OTHER restaurant is
  // listed in the account menu with a "go there" button: if that row says Narenj, we are in Aram now.
  const go = p.page.getByRole('button', { name: 'رفتن به این مجموعه' });
  await expect(go).toBeVisible();
  if ((await go.locator('xpath=..').innerText()).includes('رستوران نارنج')) await go.click();
  await expect(p.page.getByText('رستوران نارنج').first()).toBeVisible();                              // last used: Narenj, as a branch manager of ONE branch
  await expect(p.page.getByText('شعبه سعادت‌آباد').first()).toBeVisible();
  await expect(p.page.getByText('شعبه ولیعصر')).toHaveCount(0);                                         // the other branch is not theirs
  await expect(p.page.getByText('شما در این مجموعه‌ها هم عضو هستید')).toBeVisible();
  await p.page.getByRole('button', { name: 'رفتن به این مجموعه' }).click();
  await expect(p.page.getByText('کافه آرام').first()).toBeVisible();                                    // owner of the other one
  await expect(p.page.getByText('شعبه ولیعصر')).toHaveCount(0);                                            // no branch of the first restaurant is on screen (its name may be listed as the other membership)
  const first = await (await p.page.request.get('/api/orders?status=open')).json();
  expect(JSON.stringify(first)).not.toContain('ولیعصر');                                                  // and the API holds none of its data
  await p.ctx.close();
});

test('a branch manager runs one branch and sees only its people; a cashier who is also the storekeeper gets both sets of screens', async ({ browser }) => {
  const m = await signIn(browser, 'manager2', DESK);
  await m.page.goto('/staff');
  await expect(m.page.getByText('شما رئیس شعبه‌اید')).toBeVisible();
  await expect(m.page.getByText('سارا رحیمی')).toBeVisible();                                            // the cashier of THIS branch
  await expect(m.page.getByText('رضا کریمی')).toHaveCount(0);                                            // the other branch's cashier is not even listed
  await expect(m.page.getByRole('link', { name: /نقش‌ها و دسترسی/ })).toBeVisible();
  await m.ctx.close();
  const d = await signIn(browser, 'dual', DESK);
  await expect(d.page.getByRole('link', { name: /صندوق و سفارش/ })).toBeVisible();                      // cashier screens...
  await expect(d.page.getByRole('link', { name: /^انبار/ })).toBeVisible();                              // ...and the storekeeper's
  await d.ctx.close();
});

test('a shortage or a count that does not match reaches the owner live, in the bell', async ({ browser }) => {
  const owner = await signIn(browser, 'owner', DESK);
  await expect(owner.page.getByRole('button', { name: /^اعلان‌ها/ })).toBeVisible();
  const keeper = await signIn(browser, 'stock', DESK);
  const branch = (await (await keeper.page.request.get('/api/auth/me')).json()).branches[0].id as string;     // the storekeeper works in every branch: pick the first
  const h = { 'x-branch-id': branch };
  const stock = await (await keeper.page.request.get('/api/stock', { headers: h })).json();
  const rice = stock.find((r: any) => r.name === 'برنج ایرانی') ?? stock[0];
  // the storekeeper counts far less than the system says
  await keeper.page.request.post('/api/stock/movements', { headers: h, data: { ingredientId: rice.id, kind: 'adjustment', qty: Math.max(0, Math.round(rice.balance * 0.4)), reason: 'شمارش پایان روز' } });
  await owner.page.getByRole('button', { name: /^اعلان‌ها/ }).click();
  await expect(owner.page.getByText(/اختلاف شمارش|کم است|تمام شد/).first()).toBeVisible({ timeout: 6000 });
  await owner.page.getByRole('button', { name: 'همه را خوانده کن' }).click();
  await Promise.all([owner.ctx.close(), keeper.ctx.close()]);
});

test('the restaurant\'s own attributes appear in the item editor, and a sent order carries a promised ready time into the kitchen', async ({ browser }) => {
  const owner = await signIn(browser, 'owner', DESK);
  await owner.page.goto('/menu');
  await owner.page.getByLabel('جستجوی آیتم').fill('لاته');
  await owner.page.getByRole('button', { name: 'ویرایش' }).first().click();
  await expect(owner.page.getByText('آماده‌سازی', { exact: true }).first()).toBeVisible();
  await expect(owner.page.getByText('ویژگی‌های اختصاصی')).toBeVisible();
  await expect(owner.page.getByText('میزان تندی')).toBeVisible();                                         // a definition made by this restaurant (demo seed)
  await owner.page.getByLabel('آماده‌سازی (دقیقه)').first().fill('6');
  await owner.page.getByRole('button', { name: 'ذخیرهٔ آیتم' }).click();
  await expect(owner.page.getByText('ذخیره شد').first()).toBeVisible();

  const table = `ET${Date.now() % 100000}`;
  const cashier = await signIn(browser, 'cashier', DESK);
  const branch = await myBranch(cashier.page);
  const h = { 'x-branch-id': branch };
  const menu = await (await cashier.page.request.get('/api/menu', { headers: h })).json();
  const item = menu.items.find((i: any) => i.name === 'کاپوچینو');
  const o = await (await cashier.page.request.post('/api/orders', { headers: h, data: { tableLabel: table } })).json();
  await cashier.page.request.post(`/api/orders/${o.id}/lines`, { headers: h, data: { menuItemId: item.id, qty: 1, note: '', addons: [] } });
  await cashier.page.request.post(`/api/orders/${o.id}/send`, { headers: h, data: {} });
  const kitchen = await signIn(browser, 'kitchen', DESK);
  await kitchen.page.goto('/kitchen');
  const card = kitchen.page.locator('.mantine-Card-root', { hasText: table });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('باید آماده شود تا');                                                  // the promise the kitchen is held to
  await Promise.all([owner.ctx.close(), cashier.ctx.close(), kitchen.ctx.close()]);
});

test('signing out and signing in as someone else in the same tab works (no "no access to this branch" from the previous person\'s branch)', async ({ browser }) => {
  const o = await signIn(browser, 'owner', DESK);                                                          // the owner works in a branch the partner does not have
  await o.page.getByRole('button', { name: 'خروج' }).click();
  await o.page.waitForURL(/\/login/);
  for (let attempt = 0; attempt < 4; attempt++) {                                                          // sign-in is rate-limited on purpose: after a busy minute, wait like a person
    await o.page.getByLabel('نام کاربری').fill('partner');
    await o.page.getByLabel('گذرواژه').fill('narenj-demo');
    await o.page.getByRole('button', { name: 'ورود' }).click();
    const left = await Promise.race([o.page.waitForURL((u) => !u.pathname.startsWith('/login')).then(() => true), o.page.getByText('تلاش‌های ناموفق زیاد بود').waitFor({ timeout: 20_000 }).then(() => false)]).catch(() => false);
    if (left) break;
    await o.page.waitForTimeout(20_000);
  }
  await o.page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(o.page.getByText('به این شعبه دسترسی ندارید')).toHaveCount(0);
  await expect(o.page.getByText(/رستوران نارنج|کافه آرام/).first()).toBeVisible();
  await o.ctx.close();
});
