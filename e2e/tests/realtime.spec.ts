import { expect, test } from '@playwright/test';
import { myBranch, signIn } from './support';

/** Live updates: the kitchen screen learns about a new order in well under the old 3-second polling gap, and an idle screen is not polling. */
test('the kitchen sees a new order immediately over a WebSocket, and an idle screen does not poll', async ({ browser }) => {
  const table = `RT${Date.now() % 100000}`;
  const kitchen = await signIn(browser, 'kitchen', { viewport: { width: 1280, height: 900 } });
  const socket = kitchen.page.waitForEvent('websocket', (w) => w.url().includes('/api/ws'), { timeout: 20_000 });
  await kitchen.page.goto('/kitchen');
  await socket;
  await expect(kitchen.page.getByText(/آشپزخانه|سفارش/).first()).toBeVisible();

  // idle: with live updates on, the board is not re-fetched every 3 seconds
  let polls = 0;
  kitchen.page.on('request', (r) => { if (r.url().includes('/api/kitchen/lines')) polls++; });
  await kitchen.page.waitForTimeout(9000);
  expect(polls).toBeLessThanOrEqual(1);                                                   // old behaviour: about 3 in 9 s (60 s safety poll now)

  // a cashier creates an order, adds a line and sends it (through the API, like another device would)
  const cashier = await signIn(browser, 'cashier', { viewport: { width: 1280, height: 900 } });
  const branch = await myBranch(cashier.page);
  const h = { 'x-branch-id': branch };
  const menu = await (await cashier.page.request.get('/api/menu', { headers: h })).json();
  const tea = menu.items.find((i: any) => i.name === 'چای');
  const o = await (await cashier.page.request.post('/api/orders', { headers: h, data: { tableLabel: table } })).json();
  await cashier.page.request.post(`/api/orders/${o.id}/lines`, { headers: h, data: { menuItemId: tea.id, qty: 1, note: '', addons: [] } });
  const sentAt = Date.now();
  await cashier.page.request.post(`/api/orders/${o.id}/send`, { headers: h, data: {} });
  const card = kitchen.page.locator('.mantine-Card-root', { hasText: table });
  await expect(card).toHaveCount(1, { timeout: 2500 });                                     // seen within 2.5 s of sending (no 3 s polling wait)
  const seenAfter = Date.now() - sentAt;
  expect(seenAfter).toBeLessThan(2500);
  await Promise.all([kitchen.ctx.close(), cashier.ctx.close()]);
});
