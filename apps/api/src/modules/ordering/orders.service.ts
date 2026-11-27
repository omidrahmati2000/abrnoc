import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { audit } from '../../platform/audit/audit';
import { emit } from '../../platform/outbox/outbox';
import { conflict, fail, forbidden, notFound } from '../../platform/http/errors';
import { TenantSettingsService } from '../../platform/settings/tenant-settings.service';
import { can, need } from '../../platform/security/permissions';
import type { AuthUser, BranchCtx, Ctx } from '../../platform/tenancy/types';
import { CatalogPort } from '../catalog';
import { InventoryPort } from '../inventory';
import { NotifyPort } from '../notifications';

export type LineAction = 'send' | 'prepare' | 'ready' | 'serve' | 'back' | 'cancel';

/** Which permission each line action needs, and from which states. The DB row lock makes the transition race-free. */
const RULES: Record<LineAction, { perm: string; from: string[]; to: (cur: string) => string; noopIf: string[] }> = {
  send:    { perm: 'order.send',  from: ['new'],               to: () => 'sent',      noopIf: ['sent', 'preparing', 'ready'] },
  prepare: { perm: 'kitchen.work', from: ['sent'],             to: () => 'preparing', noopIf: ['preparing'] },
  ready:   { perm: 'kitchen.work', from: ['sent', 'preparing'], to: () => 'ready',    noopIf: ['ready'] },
  // handed to the guest: the kitchen or whoever carries it to the table (anyone who may edit orders) can say so
  serve:   { perm: 'kitchen.work', from: ['ready'],            to: () => 'served',    noopIf: ['served'] },
  back:    { perm: 'kitchen.work', from: ['preparing', 'ready', 'served'], to: (c) => (c === 'served' ? 'ready' : c === 'ready' ? 'preparing' : 'sent'), noopIf: [] },
  cancel:  { perm: 'order.cancel', from: ['new', 'sent', 'preparing', 'ready'], to: () => 'cancelled', noopIf: ['cancelled'] },
};

export function totals(lines: { status: string; price_snapshot: number; qty: number }[], percent: number) {
  const subtotal = lines.filter((l) => l.status !== 'cancelled').reduce((s, l) => s + l.price_snapshot * l.qty, 0);
  const discount = Math.floor((subtotal * percent) / 100);
  return { subtotal, discount, total: subtotal - discount };
}

@Injectable()
export class OrdersService {
  // Ordering talks to other bounded contexts ONLY through their ports (never their tables).
  constructor(private catalog: CatalogPort, private inventory: InventoryPort, private settings: TenantSettingsService, private notify: NotifyPort) {}

  /** Open tables are shared by everyone on the floor; CLOSED history is private to the staff member unless they may see all. */
  private visible(user: AuthUser, o: { status: string; created_by: string; closed_by: string | null }) {
    if (o.status === 'open') return can(user, 'order.view.others') || o.created_by === user.id;
    // history (closed/cancelled, any day): nothing without order.history (waiters), own with it, everyone's with order.view.all
    return can(user, 'order.view.all') || (can(user, 'order.history') && (o.created_by === user.id || o.closed_by === user.id));
  }

  /** Every mutation goes through this: an order the caller may not see does not exist for them (404, not 403). */
  private own(user: AuthUser, o: { status: string; created_by: string; closed_by: string | null }) {
    if (!this.visible(user, o)) notFound('سفارش');
  }

  private scope(user: AuthUser, branchId: string) {
    // fixed-branch staff can only ever touch their own branch, even by guessing ids
    if (user.branchId && user.branchId !== branchId) notFound('سفارش');
  }

  async create(x: BranchCtx, b: { tableLabel: string; service: 'dine_in' | 'takeaway'; customerName: string; customerPhone: string; clientKey?: string }) {
    const { c, user, branchId } = x;
    if (b.clientKey) {
      const ex = await c.query('SELECT id FROM orders WHERE client_key = $1', [b.clientKey]);
      if (ex.rows[0]) return { ...(await this.get(x, ex.rows[0].id)), duplicate: true };
    }
    if (b.service === 'dine_in' && b.tableLabel.trim()) {
      // two open tabs on one table is almost always a mistake on a busy floor: send them to the existing one.
      // The advisory lock makes check-then-insert atomic per table (the unique index orders_one_open_per_table is the backstop).
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [branchId + '|' + b.tableLabel.trim()]);
      const dup = (await c.query(`SELECT id, number, created_by FROM orders WHERE branch_id = $1 AND status = 'open' AND service = 'dine_in' AND table_label = $2 LIMIT 1`, [branchId, b.tableLabel.trim()])).rows[0];
      // only someone who may see that tab is pointed at it
      if (dup) {
        if (!this.visible(user, { status: 'open', created_by: dup.created_by, closed_by: null })) return conflict('table_has_open_order', 'برای این میز سفارش باز دیگری وجود دارد');
        return conflict('table_has_open_order', `برای این میز سفارش باز (شمارهٔ ${dup.number}) وجود دارد`, { orderId: dup.id });
      }
    }
    const seq = await c.query('UPDATE branches SET order_seq = order_seq + 1 WHERE id = $1 RETURNING order_seq', [branchId]);
    const ins = await c.query(
      `INSERT INTO orders (tenant_id, branch_id, number, table_label, service, client_key, created_by, customer_name, customer_phone)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (tenant_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
      [user.tenantId, branchId, seq.rows[0].order_seq, b.tableLabel, b.service, b.clientKey ?? null, user.id, b.customerName, b.customerPhone]);
    const id = ins.rows[0]?.id ?? (await c.query('SELECT id FROM orders WHERE client_key = $1', [b.clientKey])).rows[0].id;
    return this.get(x, id);
  }

  async get(x: Pick<Ctx, 'c' | 'user'>, id: string) {
    const o = (await x.c.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];
    if (!o) return notFound('سفارش');
    this.scope(x.user, o.branch_id);
    if (!this.visible(x.user, o)) return notFound('سفارش');
    return this.hydrate(x.c, o, x.user);
  }

  private async hydrate(c: PoolClient, o: any, user: AuthUser) {
    const lines = (await c.query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY created_at, id', [o.id])).rows;
    const names = new Map((await c.query('SELECT id, display_name FROM users WHERE id = ANY($1)', [[o.created_by, o.closed_by].filter(Boolean)])).rows.map((u) => [u.id, u.display_name]));
    o = { ...o, created_by_name: names.get(o.created_by), closed_by_name: o.closed_by ? names.get(o.closed_by) : null };
    const payments = o.status === 'closed' ? (await c.query('SELECT id, method, amount, tip, created_at FROM payments WHERE order_id = $1 ORDER BY created_at, id', [o.id])).rows
      .map((p) => ({ id: p.id, method: p.method, amount: p.amount, tip: p.tip, at: p.created_at })) : [];
    const lm = lines.map(this.shapeLine);
    const etas = lm.map((l) => l.etaAt).filter(Boolean) as string[];
    return { ...this.shape(o, user), lines: lm, ...totals(lines, o.discount_percent), phase: phase(o, lines), payments, etaAt: etas.length ? etas.sort().at(-1) : null };
  }

  private shape = (o: any, user: AuthUser) => ({
    id: o.id, number: o.number, branchId: o.branch_id, tableLabel: o.table_label, service: o.service, status: o.status,
    discountPercent: o.discount_percent, version: o.version, createdAt: o.created_at, closedAt: o.closed_at,
    createdByName: o.created_by_name ?? null, closedByName: o.closed_by_name ?? null,
    customerName: o.customer_name ?? '',
    ...(can(user, 'order.customer.view') ? { customerPhone: o.customer_phone ?? '' } : {}), // the kitchen never receives the phone
  });
  private shapeLine = (l: any) => ({
    id: l.id, orderId: l.order_id, menuItemId: l.menu_item_id, name: l.name_snapshot, price: l.price_snapshot, qty: l.qty,
    note: l.note, status: l.status, version: l.version, createdAt: l.created_at, sentAt: l.sent_at, readyAt: l.ready_at,
    price_snapshot: l.price_snapshot, variantName: l.variant_name ?? '', addons: l.addons ?? [],
    estimatedMin: l.prep_estimate_min ?? null,
    etaAt: l.sent_at && l.prep_estimate_min != null && ['sent', 'preparing'].includes(l.status) ? new Date(new Date(l.sent_at).getTime() + l.prep_estimate_min * 60_000).toISOString() : null,
  });

  async list(x: BranchCtx, status: 'open' | 'closed' | 'all', limit: number, f: { q?: string; from?: string; to?: string; before?: string; beforeId?: string } = {}) {
    const all = can(x.user, 'order.view.all');
    const like = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => '\\' + m)}%` : null;
    const { rows } = await x.c.query(
      `SELECT o.*, cu.display_name AS created_by_name, xu.display_name AS closed_by_name,
              coalesce(json_agg(l ORDER BY l.created_at) FILTER (WHERE l.id IS NOT NULL), '[]') AS lines
       FROM orders o JOIN users cu ON cu.id = o.created_by LEFT JOIN users xu ON xu.id = o.closed_by
       LEFT JOIN order_items l ON l.order_id = o.id
       WHERE o.branch_id = $1 AND ($2 = 'all' OR o.status = $2)
         AND ((o.status = 'open' AND ($6 OR o.created_by = $5)) OR (o.status <> 'open' AND ($4 OR ($7 AND (o.created_by = $5 OR o.closed_by = $5)))))
         AND ($8::timestamptz IS NULL OR (date_trunc('milliseconds', o.created_at), o.id) < ($8::timestamptz, $13::uuid))
         AND ($9::text IS NULL OR o.table_label ILIKE $9 OR o.number::text = $10 OR o.customer_name ILIKE $9)
         AND ($11::date IS NULL OR (o.created_at AT TIME ZONE 'Asia/Tehran')::date >= $11)
         AND ($12::date IS NULL OR (o.created_at AT TIME ZONE 'Asia/Tehran')::date <= $12)
       GROUP BY o.id, cu.display_name, xu.display_name ORDER BY date_trunc('milliseconds', o.created_at) DESC, o.id DESC LIMIT $3`,
      [x.branchId, status, limit, all, x.user.id, can(x.user, 'order.view.others'), can(x.user, 'order.history'), f.before ?? null, like, f.q ?? null, f.from ?? null, f.to ?? null, f.beforeId ?? '00000000-0000-0000-0000-000000000000']);
    return rows.map((o) => ({ ...this.shape(o, x.user), lineCount: o.lines.filter((l: any) => l.status !== 'cancelled').length,
      ...totals(o.lines, o.discount_percent), phase: phase(o, o.lines) }));
  }

  /** Kitchen board: every live line of every open order in this branch, oldest first. */
  async kitchen(x: BranchCtx) {
    const { rows } = await x.c.query(
      `SELECT l.*, o.number, o.table_label, o.service, o.customer_name FROM order_items l JOIN orders o ON o.id = l.order_id
       WHERE o.branch_id = $1 AND o.status = 'open' AND l.status IN ('sent','preparing','ready')
       ORDER BY l.sent_at, l.id`, [x.branchId]);
    return rows.map((l) => ({ ...this.shapeLine(l), orderNumber: l.number, tableLabel: l.table_label, service: l.service, customerName: l.customer_name }));
  }

  async addLine(x: Ctx, orderId: string, b: { menuItemId: string; qty: number; note: string; variantId?: string; addons?: { id: string; qty: number }[]; clientKey?: string }) {
    const { c, user } = x;
    // FOR SHARE: many people may add lines at once, but closing (FOR UPDATE) waits for them and vice versa.
    const o = (await c.query('SELECT * FROM orders WHERE id = $1 FOR SHARE', [orderId])).rows[0];
    if (!o) return notFound('سفارش');
    this.scope(user, o.branch_id);
    this.own(user, o);
    if (o.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    const m = await this.catalog.findSellable(x, b.menuItemId, o.branch_id);
    if (!m) return notFound('آیتم منو');
    if (!m.active || !m.available) return conflict('item_unavailable', `«${m.name}» در حال حاضر موجود نیست`);
    // Options: if the item has sizes one must be chosen (the default is used when none is sent); add-ons must belong to the item.
    // Everything is priced on the server and snapshotted into the line, never taken from the client.
    let variant = null as (typeof m.variants)[number] | null;
    if (m.variants.length) {
      variant = b.variantId ? m.variants.find((v) => v.id === b.variantId) ?? null : m.variants.find((v) => v.isDefault) ?? m.variants[0];
      if (!variant) return fail(400, 'bad_variant', 'اندازهٔ انتخاب‌شده برای این آیتم معتبر نیست');
    } else if (b.variantId) return fail(400, 'bad_variant', 'این آیتم اندازه ندارد');
    const seen = new Set<string>();
    const chosen = (b.addons ?? []).map((a) => {
      const def = m.addons.find((d) => d.id === a.id);
      if (!def || seen.has(a.id)) return fail(400, 'bad_addon', 'افزودنی انتخاب‌شده برای این آیتم معتبر نیست');
      if (a.qty > def.maxQty) return fail(400, 'addon_qty', `حداکثر ${def.maxQty} عدد از «${def.name}» مجاز است`);
      seen.add(a.id);
      return { id: def.id, name: def.name, price: def.price, qty: a.qty };
    });
    const unit = Math.max(0, m.price + (variant?.priceDelta ?? 0)) + chosen.reduce((s, a) => s + a.price * a.qty, 0);
    const ins = await c.query(
      `INSERT INTO order_items (tenant_id, order_id, menu_item_id, name_snapshot, price_snapshot, qty, note, client_key, created_by, variant_id, variant_name, addons, recipe_factor, prep_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (tenant_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING *`,
      [user.tenantId, orderId, m.id, m.name, unit, b.qty, b.note, b.clientKey ?? null, user.id, variant?.id ?? null, variant?.name ?? '', JSON.stringify(chosen), variant?.recipeFactor ?? 1, m.prepMinutes]);
    const row = ins.rows[0] ?? (await c.query('SELECT * FROM order_items WHERE client_key = $1', [b.clientKey])).rows[0];
    if (!ins.rows[0] && row.order_id !== orderId) return conflict('client_key_reused', 'کلید تکرارِ درخواست برای سفارش دیگری استفاده شده است');
    return { line: this.shapeLine(row), duplicate: !ins.rows[0] };
  }

  async updateLine(x: Ctx, lineId: string, b: { qty?: number; note?: string; expectedVersion: number }) {
    const l = await this.lockLine(x, lineId);
    if (l.status !== 'new') return conflict('line_locked', 'این قلم به آشپزخانه ارسال شده؛ برای تغییر، لغو و دوباره ثبت کنید', { status: l.status });
    if (l.version !== b.expectedVersion) return conflict('version_conflict', 'همزمان کس دیگری این قلم را تغییر داده است', { current: this.shapeLine(l) });
    const r = await x.c.query(
      'UPDATE order_items SET qty = coalesce($2, qty), note = coalesce($3, note), version = version + 1 WHERE id = $1 RETURNING *',
      [lineId, b.qty ?? null, b.note ?? null]);
    return { line: this.shapeLine(r.rows[0]) };
  }

  /**
   * Lock hierarchy (always): order first, then its lines. Whole-order operations (close, cancel) take the order FOR UPDATE;
   * line operations take it FOR SHARE, so a close waits for in-flight edits, later edits see 'closed', and no two paths
   * ever acquire these locks in opposite order (no deadlocks).
   */
  private async lockLine(x: Ctx, lineId: string) {
    const ref = (await x.c.query('SELECT order_id FROM order_items WHERE id = $1', [lineId])).rows[0];
    if (!ref) return notFound('قلم سفارش');
    await x.c.query('SELECT 1 FROM orders WHERE id = $1 FOR SHARE', [ref.order_id]);
    const l = (await x.c.query(
      `SELECT l.*, o.status AS order_status, o.branch_id, o.number AS order_number, o.created_by AS order_created_by, o.closed_by AS order_closed_by FROM order_items l JOIN orders o ON o.id = l.order_id
       WHERE l.id = $1 FOR UPDATE OF l`, [lineId])).rows[0];
    if (!l) return notFound('قلم سفارش');
    this.scope(x.user, l.branch_id);
    this.own(x.user, { status: l.order_status, created_by: l.order_created_by, closed_by: l.order_closed_by });
    if (l.order_status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    return l;
  }

  async transition(x: Ctx, lineId: string, action: LineAction, reason?: string) {
    const rule = RULES[action];
    if (action === 'serve' && can(x.user, 'order.edit')) { /* the waiter who carries the dish may say it was served */ } else need(x.user, rule.perm);
    const l = await this.lockLine(x, lineId);
    if (rule.noopIf.includes(l.status)) return { line: this.shapeLine(l), noop: true, warnings: [] };
    if (!rule.from.includes(l.status)) {
      return conflict('invalid_transition', 'وضعیت این قلم همزمان تغییر کرده است', { current: this.shapeLine(l) });
    }
    // Cancelling food that is already being cooked is a loss, not an undo: owner only, with a reason, no stock return.
    const started = l.status === 'preparing' || l.status === 'ready' || l.status === 'served';
    if (action === 'cancel' && started) {
      need(x.user, 'order.cancel.started', 'لغو قلم در حال پخت برای نقش شما مجاز نیست');
      if (!reason?.trim()) return conflict('reason_required', 'دلیل لغو الزامی است');
    }
    const to = rule.to(l.status);
    const r = await x.c.query(
      `UPDATE order_items SET status = $2, version = version + 1,
         sent_at = CASE WHEN $2 = 'sent' AND sent_at IS NULL THEN now() ELSE sent_at END,
         ready_at = CASE WHEN $2 = 'ready' THEN now() WHEN $2 IN ('sent','preparing') THEN NULL ELSE ready_at END,
         served_at = CASE WHEN $2 = 'served' THEN now() WHEN $2 IN ('sent','preparing','ready') THEN NULL ELSE served_at END,
         cancelled_at = CASE WHEN $2 = 'cancelled' THEN now() ELSE cancelled_at END,
         cancel_reason = CASE WHEN $2 = 'cancelled' THEN $3 ELSE cancel_reason END,
         -- what the kitchen and cashier are told at send time, and how busy the kitchen was (data for a better estimator later; today: the item's own number)
         prep_estimate_min = CASE WHEN $2 = 'sent' AND sent_at IS NULL THEN prep_minutes ELSE prep_estimate_min END,
         prep_estimate_source = CASE WHEN $2 = 'sent' AND sent_at IS NULL AND prep_minutes IS NOT NULL THEN 'rule' ELSE prep_estimate_source END,
         queue_depth_at_send = CASE WHEN $2 = 'sent' AND sent_at IS NULL THEN
            (SELECT count(*)::int FROM order_items q JOIN orders qo ON qo.id = q.order_id
              WHERE qo.branch_id = (SELECT o2.branch_id FROM orders o2 WHERE o2.id = order_items.order_id) AND q.status IN ('sent','preparing')) ELSE queue_depth_at_send END
       WHERE id = $1 RETURNING *`, [lineId, to, reason ?? null]);
    let warnings: any[] = [];
    const bx: BranchCtx = { ...x, branchId: l.branch_id };
    const label = `سفارش ${l.order_number}`;
    if (action === 'send') {
      warnings = await this.inventory.consume(bx, { sourceId: lineId, sourceLabel: label, menuItemId: l.menu_item_id, qty: l.qty,
        recipeFactor: Number(l.recipe_factor), variantId: l.variant_id,
        ref: { orderId: l.order_id, orderNumber: l.order_number, itemName: l.name_snapshot, variantName: l.variant_name ?? '', addons: (l.addons as { name: string; qty: number }[]).map((a) => (a.qty > 1 ? `${a.name} ×${a.qty}` : a.name)) }, addons: (l.addons as { id: string; qty: number }[]).map((a) => ({ addonId: a.id, qty: a.qty })) });
      await emit(x, 'order.line_sent', 'order_item', lineId, { orderId: l.order_id, menuItemId: l.menu_item_id, qty: l.qty, branchId: l.branch_id });
    }
    if (action === 'cancel' && l.status === 'sent') await this.inventory.reverse(bx, { sourceId: lineId, sourceLabel: `لغو قلم — ${label}` });
    if (action === 'cancel') {
      await audit(x, started ? 'line.cancel_started' : 'line.cancel', 'order_item', lineId, { from: l.status, reason: reason ?? null });
      if (started) await this.notify.emit(x, { type: 'order.cancel_started', branchId: l.branch_id, orderNumber: l.order_number, item: l.name_snapshot, by: x.user.displayName, reason: reason ?? undefined });
      await emit(x, 'order.line_cancelled', 'order_item', lineId, { orderId: l.order_id, started, branchId: l.branch_id });
    }
    return { line: this.shapeLine(r.rows[0]), noop: false, warnings };
  }

  /**
   * Lock hierarchy for sending many lines at once (same as every other path): order (shared) -> its NEW lines (sorted by id)
   * -> ingredient locks (globally sorted, taken for ALL lines before any consumption). Two double-tapped sends, or two tables
   * that share ingredients, therefore can never deadlock; the loser simply waits and then finds the lines already sent.
   */
  async sendAll(x: Ctx, orderId: string) {
    const head = (await x.c.query('SELECT status, branch_id, created_by, closed_by FROM orders WHERE id = $1', [orderId])).rows[0];
    if (!head) return notFound('سفارش');
    this.scope(x.user, head.branch_id);
    this.own(x.user, head);
    if (head.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    await x.c.query('SELECT 1 FROM orders WHERE id = $1 FOR SHARE', [orderId]);
    const fresh = (await x.c.query(`SELECT id, menu_item_id, variant_id, addons FROM order_items WHERE order_id = $1 AND status = 'new' ORDER BY id FOR UPDATE`, [orderId])).rows;
    await this.inventory.lockIngredients({ ...x, branchId: head.branch_id }, fresh.map((l) => ({ menuItemId: l.menu_item_id, variantId: l.variant_id, addonIds: (l.addons as { id: string }[]).map((a) => a.id) })));
    const out: any[] = [];
    for (const l of fresh) out.push(await this.transition(x, l.id, 'send'));
    return { sent: out.filter((r) => !r.noop).length, warnings: out.flatMap((r) => r.warnings) };
  }

  /** Name/phone can be corrected while the tab is open (a waiter learns the guest's name halfway through the meal). */
  async setCustomer(x: Ctx, orderId: string, b: { customerName?: string; customerPhone?: string }) {
    const o = (await x.c.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
    if (!o) return notFound('سفارش');
    this.scope(x.user, o.branch_id);
    this.own(x.user, o);
    if (o.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    const r = await x.c.query('UPDATE orders SET customer_name = coalesce($2, customer_name), customer_phone = coalesce($3, customer_phone) WHERE id = $1 RETURNING *',
      [orderId, b.customerName ?? null, b.customerPhone ?? null]);
    await audit(x, 'order.customer', 'order', orderId, { name: b.customerName !== undefined, phone: b.customerPhone === undefined ? undefined : maskPhone(b.customerPhone) });
    return this.hydrate(x.c, r.rows[0], x.user);
  }

  async setDiscount(x: Ctx, orderId: string, percent: number, expectedVersion: number) {
    await this.get(x, orderId); // 404 unless the caller may see this order
    const limit = can(x.user, 'order.discount.unlimited') ? 100 : (await this.settings.get(x)).cashierMaxDiscountPercent;
    if (percent > limit) return forbidden(`سقف تخفیف برای نقش شما ${limit}٪ است`);
    const r = await x.c.query(
      `UPDATE orders SET discount_percent = $2, version = version + 1 WHERE id = $1 AND version = $3 AND status = 'open' RETURNING *`,
      [orderId, percent, expectedVersion]);
    if (!r.rows[0]) {
      const cur = await this.get(x, orderId); // 404 if not visible
      if (cur.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
      return conflict('version_conflict', 'سفارش همزمان تغییر کرده؛ مقدار جدید را ببینید و دوباره تلاش کنید', { current: cur });
    }
    this.scope(x.user, r.rows[0].branch_id);
    await audit(x, 'order.discount', 'order', orderId, { percent });
    await this.notify.emit(x, { type: 'order.discount', branchId: r.rows[0].branch_id, orderNumber: r.rows[0].number, percent, by: x.user.displayName });
    return this.hydrate(x.c, r.rows[0], x.user);
  }

  async close(x: Ctx, orderId: string, b: { expectedTotal: number; force: boolean; method?: 'cash' | 'card' | 'other'; tip?: number; payments?: { method: 'cash' | 'card' | 'other'; amount: number; tip?: number }[] }) {
    const o = (await x.c.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
    if (!o) return notFound('سفارش');
    this.scope(x.user, o.branch_id);
    this.own(x.user, o);
    if (o.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    const lines = (await x.c.query('SELECT * FROM order_items WHERE order_id = $1', [orderId])).rows;
    const live = lines.filter((l) => l.status !== 'cancelled');
    if (!live.length) return conflict('empty_order', 'سفارش خالی است؛ آن را لغو کنید');
    const t = totals(lines, o.discount_percent);
    // The cashier must close the amount they actually showed the customer.
    if (t.total !== b.expectedTotal) return conflict('total_changed', 'مبلغ سفارش در این فاصله تغییر کرده است', { total: t.total });
    if (live.some((l) => l.status !== 'ready' && l.status !== 'served')) {
      if (!(b.force && can(x.user, 'order.close.force'))) return conflict('lines_pending', 'هنوز همهٔ اقلام آماده نشده‌اند');
    }
    // How was it paid? The amounts must add up to exactly what the cashier showed; a free bill (100% discount) needs no payment.
    const pays = b.payments ?? (b.method ? [{ method: b.method, amount: t.total, tip: b.tip ?? 0 }] : []);
    if (t.total > 0 && !pays.length) return fail(400, 'payment_required', 'روش پرداخت را انتخاب کنید (نقد، کارت یا تقسیم)');
    if (t.total === 0 && pays.length) return fail(400, 'payment_not_needed', 'این صورتحساب رایگان است و پرداختی ندارد');
    const paid = pays.reduce((s, p) => s + p.amount, 0);
    if (paid !== t.total) return conflict('payment_mismatch', 'جمع پرداخت‌ها با مبلغ صورتحساب برابر نیست', { total: t.total, paid });
    for (const p of pays) {
      await x.c.query('INSERT INTO payments (tenant_id, branch_id, order_id, method, amount, tip, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [x.user.tenantId, o.branch_id, orderId, p.method, p.amount, p.tip ?? 0, x.user.id]);
    }
    const r = await x.c.query(`UPDATE orders SET status = 'closed', closed_at = now(), closed_by = $2, version = version + 1 WHERE id = $1 RETURNING *`, [orderId, x.user.id]);
    if (b.force && live.some((l) => l.status !== 'ready' && l.status !== 'served')) await this.notify.emit(x, { type: 'order.force_close', branchId: o.branch_id, orderNumber: o.number, by: x.user.displayName });
    await audit(x, 'order.close', 'order', orderId, { total: t.total, forced: b.force, payments: pays.map((p) => `${p.method}:${p.amount}${p.tip ? '+' + p.tip : ''}`) });
    await emit(x, 'order.closed', 'order', orderId, { total: t.total, branchId: o.branch_id, lines: live.length, methods: [...new Set(pays.map((p) => p.method))] });
    return this.hydrate(x.c, r.rows[0], x.user);
  }

  /** Record the drawer/terminal count of a day. Only people who can see the day close may count; it can never be in the future or older than a month. */
  async saveCashCount(x: BranchCtx, b: { day: string; cash?: number; card?: number; note: string }) {
    if (!can(x.user, 'report.view') && !can(x.user, 'report.view.own')) return forbidden();
    const { rows } = await x.c.query(`SELECT ($1::date <= (now() AT TIME ZONE 'Asia/Tehran')::date AND $1::date > (now() AT TIME ZONE 'Asia/Tehran')::date - 31) AS ok`, [b.day]);
    if (!rows[0]?.ok) return fail(400, 'bad_day', 'روز باید در یک ماه گذشته باشد و در آینده نباشد');
    const scope = can(x.user, 'report.view') ? 'branch' : 'mine';
    const r = await x.c.query(
      'INSERT INTO cash_counts (tenant_id, branch_id, day, counted_by, scope, cash, card, note) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8) RETURNING id',
      [x.user.tenantId, x.branchId, b.day, x.user.id, scope, b.cash ?? null, b.card ?? null, b.note]);
    await audit(x, 'cash.count', 'cash_count', r.rows[0].id, { day: b.day, scope, cash: b.cash ?? null, card: b.card ?? null });
    // what the system expected, so the difference can be judged (and told to the people who must know)
    const exp = (await x.c.query(
      `SELECT coalesce(sum(p.amount) FILTER (WHERE p.method = 'cash'), 0)::bigint AS cash, coalesce(sum(p.amount) FILTER (WHERE p.method = 'card'), 0)::bigint AS card
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE p.branch_id = $1 AND o.status = 'closed' AND (o.closed_at AT TIME ZONE 'Asia/Tehran')::date = $2::date AND ($3::uuid IS NULL OR o.closed_by = $3)`, [x.branchId, b.day, scope === 'mine' ? x.user.id : null])).rows[0];
    await this.notify.emit(x, { type: 'cash.count', branchId: x.branchId, day: b.day, diffCash: b.cash === undefined ? null : b.cash - Number(exp.cash), diffCard: b.card === undefined ? null : b.card - Number(exp.card), by: x.user.displayName });
    return { id: r.rows[0].id, scope };
  }

  async cancel(x: Ctx, orderId: string, reason: string) {
    const o = (await x.c.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
    if (!o) return notFound('سفارش');
    this.scope(x.user, o.branch_id);
    this.own(x.user, o);
    if (o.status !== 'open') return conflict('order_not_open', 'این سفارش دیگر باز نیست');
    const lines = (await x.c.query('SELECT * FROM order_items WHERE order_id = $1 AND status <> \'cancelled\' FOR UPDATE', [orderId])).rows;
    if (lines.some((l) => l.status === 'preparing' || l.status === 'ready' || l.status === 'served')) need(x.user, 'order.cancel.started', 'بخشی از سفارش پخته یا تحویل شده است؛ لغو برای نقش شما مجاز نیست');
    for (const l of lines) {
      await x.c.query(`UPDATE order_items SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, version = version + 1 WHERE id = $1`, [l.id, reason]);
      if (l.status === 'sent') await this.inventory.reverse({ ...x, branchId: o.branch_id }, { sourceId: l.id, sourceLabel: `لغو سفارش ${o.number}` });
    }
    const r = await x.c.query(`UPDATE orders SET status = 'cancelled', closed_at = now(), closed_by = $2, version = version + 1 WHERE id = $1 RETURNING *`, [orderId, x.user.id]);
    await audit(x, 'order.cancel', 'order', orderId, { reason, lines: lines.length });
    await emit(x, 'order.cancelled', 'order', orderId, { branchId: o.branch_id });
    // a caller who may not see history (waiter) gets an acknowledgement only, not the cancelled order's details
    if (!this.visible(x.user, r.rows[0])) return { id: orderId, status: 'cancelled' };
    return this.hydrate(x.c, r.rows[0], x.user);
  }
}

/** Display state derived from lines (the docs' "open / preparing / ready / closed / cancelled"). */
function phase(o: any, lines: any[]): string {
  if (o.status !== 'open') return o.status;
  const live = lines.filter((l) => l.status !== 'cancelled');
  if (!live.length) return 'empty';
  if (live.every((l) => l.status === 'new')) return 'draft';
  if (live.every((l) => l.status === 'served')) return 'served';
  if (live.every((l) => l.status === 'ready' || l.status === 'served')) return 'ready';
  if (live.some((l) => l.status === 'preparing' || l.status === 'ready' || l.status === 'served')) return 'preparing';
  return 'sent';
}

/** Phone numbers never appear in full in audit/logs. */
export const maskPhone = (p: string) => (p.length === 11 ? `${p.slice(0, 4)}***${p.slice(7)}` : '');
