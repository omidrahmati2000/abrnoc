import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { audit } from '../../platform/audit/audit';
import { emit } from '../../platform/outbox/outbox';
import { conflict, notFound } from '../../platform/http/errors';
import { need } from '../../platform/security/permissions';
import { beforeCommit } from '../../platform/tenancy/hooks';
import { TenantSettingsService } from '../../platform/settings/tenant-settings.service';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { CatalogPort } from '../catalog';
import { NotifyPort } from '../notifications';
import { InventoryPort, type ConsumeRef, type StockWarning } from './inventory.port';

export interface MovementInput {
  ingredientId: string;
  kind: 'receipt' | 'waste' | 'adjustment';
  qty: number; // receipt/waste: positive amount; adjustment: the counted quantity on the shelf
  reason: string;
  clientKey?: string;
}

@Injectable()
export class InventoryService implements InventoryPort {
  constructor(private catalog: CatalogPort, private settings: TenantSettingsService, private notify: NotifyPort) {}

  /**
   * Stock levels changed for these materials: when the request is about to commit, check each one against its reorder level ONCE (however many
   * lines were sent) and tell the notification engine. A failure in there never fails the sale (see platform/tenancy/hooks).
   */
  private touched = new WeakMap<PoolClient, Set<string>>();
  private touch(x: BranchCtx, ids: string[]) {
    if (!ids.length) return;
    const set = this.touched.get(x.c) ?? new Set<string>(); this.touched.set(x.c, set);
    ids.forEach((i) => set.add(i));
    beforeCommit(x.c, 'stock-levels:' + x.branchId, async () => {
      const mine = [...(this.touched.get(x.c) ?? [])]; this.touched.delete(x.c);
      if (!mine.length) return;
      const { rows } = await x.c.query(
        `SELECT i.id, i.name, i.unit, i.par_level, coalesce(b.balance, 0) AS bal FROM ingredients i
         LEFT JOIN stock_balances b ON b.ingredient_id = i.id AND b.branch_id = $1 WHERE i.id = ANY($2::uuid[]) AND i.active`, [x.branchId, mine]);
      await this.notify.emit(x, { type: 'stock.level', branchId: x.branchId, items: rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, balance: Number(r.bal), par: Number(r.par_level) })) });
    });
  }

  /**
   * Recipe consistency lock (per tenant). Anything that CONSUMES stock holds it shared; editing a recipe takes it exclusive,
   * so a recipe edit can never land between "choose ingredients to lock" and "insert the consumption" of a send in flight.
   * It is always the first lock taken by the inventory side and recipe edits take no other lock (no cycle possible).
   */
  private recipeLockShared(x: Pick<BranchCtx, 'c' | 'user'>) { return x.c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 1))', [x.user.tenantId + '|recipes']); }
  private recipeLockExclusive(x: Pick<BranchCtx, 'c' | 'user'>) { return x.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [x.user.tenantId + '|recipes']); }

  // ---- port: driven by ordering ----
  async lockIngredients(x: BranchCtx, lines: { menuItemId: string; variantId?: string | null; addonIds: string[] }[]) {
    if (!lines.length) return;
    await this.recipeLockShared(x);
    const ids = (await x.c.query(
      `SELECT DISTINCT ingredient_id FROM (
         SELECT ingredient_id FROM recipe_lines WHERE menu_item_id = ANY($1::uuid[])
         UNION SELECT ingredient_id FROM addon_recipe_lines WHERE addon_id = ANY($2::uuid[])
         UNION SELECT ingredient_id FROM variant_recipe_lines WHERE variant_id = ANY($3::uuid[])) s ORDER BY ingredient_id`,
      [lines.map((l) => l.menuItemId), lines.flatMap((l) => l.addonIds), lines.flatMap((l) => (l.variantId ? [l.variantId] : []))])).rows;
    for (const r of ids) await x.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [x.branchId + r.ingredient_id]);
  }

  async consume(x: BranchCtx, a: { sourceId: string; sourceLabel: string; menuItemId: string; qty: number; recipeFactor?: number; variantId?: string | null; addons?: { addonId: string; qty: number }[]; ref?: ConsumeRef }): Promise<StockWarning[]> {
    await this.recipeLockShared(x);
    const factor = a.recipeFactor ?? 1, addons = a.addons ?? [];
    const addonIds = addons.map((p) => p.addonId), addonQty = addons.map((p) => p.qty);
    // Serialise per (branch, ingredient), in a fixed order so concurrent sends can't deadlock: the balance check below
    // then sees every committed consumption, which is what makes "block negative stock" hold under concurrency.
    const ids = (await x.c.query(
      `SELECT DISTINCT ingredient_id FROM (
         SELECT ingredient_id FROM recipe_lines WHERE menu_item_id = $1
         UNION SELECT ingredient_id FROM addon_recipe_lines WHERE addon_id = ANY($2::uuid[])
         UNION SELECT ingredient_id FROM variant_recipe_lines WHERE variant_id = $3::uuid) s ORDER BY ingredient_id`, [a.menuItemId, addonIds, a.variantId ?? null])).rows;
    for (const r of ids) await x.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [x.branchId + r.ingredient_id]);
    // base recipe x size factor + the size's own per-ingredient adjustment + each add-on's recipe x its quantity, summed PER INGREDIENT
    // (one ledger row per ingredient and line). A size can use MORE of one material and the same of the rest; a negative total is clamped away.
    await x.c.query(
      `WITH parts AS (
         SELECT ingredient_id, qty * $4::numeric AS q, 'base' AS part FROM recipe_lines WHERE menu_item_id = $5
         UNION ALL
         SELECT r.ingredient_id, r.qty * p.n AS q, 'addon' AS part FROM addon_recipe_lines r JOIN unnest($6::uuid[], $7::int[]) AS p(id, n) ON p.id = r.addon_id
         UNION ALL
         SELECT ingredient_id, qty_delta AS q, 'size' AS part FROM variant_recipe_lines WHERE variant_id = $11::uuid)
       INSERT INTO stock_movements (tenant_id, branch_id, ingredient_id, qty_delta, kind, source_type, source_id, reason, user_id, ref)
       SELECT $1, $2, ingredient_id, -(sum(q) * $8::numeric), 'consumption', 'order_item', $3, $9, $10,
              $12::jsonb || jsonb_build_object('units', $8::int, 'parts', jsonb_build_object(
                'base',  round(coalesce(sum(q) FILTER (WHERE part = 'base'), 0) * $8::numeric, 3),
                'size',  round(coalesce(sum(q) FILTER (WHERE part = 'size'), 0) * $8::numeric, 3),
                'addon', round(coalesce(sum(q) FILTER (WHERE part = 'addon'), 0) * $8::numeric, 3)))
       FROM parts GROUP BY ingredient_id HAVING sum(q) > 0
       ON CONFLICT DO NOTHING`,
      [x.user.tenantId, x.branchId, a.sourceId, factor, a.menuItemId, addonIds, addonQty, a.qty, a.sourceLabel, x.user.id, a.variantId ?? null, JSON.stringify(a.ref ?? {})]);
    // running totals (stock_balances, trigger-maintained) instead of summing the ledger: constant cost however old the tenant is
    const { rows } = await x.c.query(
      `SELECT i.name, i.unit, b.balance AS bal FROM stock_balances b JOIN ingredients i ON i.id = b.ingredient_id
       WHERE b.branch_id = $1 AND b.ingredient_id = ANY($2::uuid[]) AND b.balance < 0`, [x.branchId, ids.map((r) => r.ingredient_id)]);
    this.touch(x, ids.map((r) => r.ingredient_id));
    const warnings = rows.map((r) => ({ ingredient: r.name, unit: r.unit, balance: Number(r.bal) }));
    if (warnings.length && !(await this.settings.get(x)).allowNegativeStock) {
      // owner chose "block when stock would go negative": throwing rolls back the whole request (status change included)
      return conflict('insufficient_stock', `موجودی کافی نیست: ${warnings.map((w) => w.ingredient).join('، ')}`, { warnings });
    }
    return warnings;
  }

  async reverse(x: BranchCtx, a: { sourceId: string; sourceLabel: string }) {
    await x.c.query(
      `INSERT INTO stock_movements (tenant_id, branch_id, ingredient_id, qty_delta, kind, source_type, source_id, reason, user_id, ref)
       SELECT tenant_id, branch_id, ingredient_id, -qty_delta, 'reversal', source_type, source_id, $2, $3, ref
       FROM stock_movements WHERE source_id = $1 AND kind = 'consumption' ON CONFLICT DO NOTHING RETURNING ingredient_id`, [a.sourceId, a.sourceLabel, x.user.id])
      .then((r) => this.touch(x, r.rows.map((q) => q.ingredient_id)));
  }

  // ---- ledger use cases ----
  async balances(x: BranchCtx) {
    const { rows } = await x.c.query(
      `SELECT i.id, i.name, i.unit, i.par_level, coalesce(s.balance, 0) AS balance, s.last_at
       FROM ingredients i LEFT JOIN stock_balances s ON s.ingredient_id = i.id AND s.branch_id = $1 WHERE i.active ORDER BY i.name`, [x.branchId]);
    return rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, parLevel: Number(r.par_level), balance: Number(r.balance),
      low: Number(r.par_level) > 0 && Number(r.balance) <= Number(r.par_level), negative: Number(r.balance) < 0, lastAt: r.last_at }));
  }

  async record(x: BranchCtx, b: MovementInput) {
    need(x.user, b.kind === 'receipt' ? 'stock.receive' : b.kind === 'waste' ? 'stock.waste' : 'stock.adjust', 'شما اجازهٔ ثبت این حرکت را ندارید');
    if (b.kind !== 'receipt' && !b.reason.trim()) return conflict('reason_required', 'ثبت دلیل برای ضایعات و اصلاح الزامی است');
    if (!(await x.c.query('SELECT 1 FROM ingredients WHERE id = $1', [b.ingredientId])).rowCount) return notFound('ماده اولیه');

    // Serialize writers per (branch, ingredient) so two simultaneous stock counts can't both compute from the same balance.
    await x.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [x.branchId + b.ingredientId]);
    let delta = b.qty;
    if (b.kind === 'waste') delta = -b.qty;
    if (b.kind === 'adjustment') {
      const bal = (await x.c.query('SELECT coalesce(max(balance),0) AS b FROM stock_balances WHERE branch_id = $1 AND ingredient_id = $2', [x.branchId, b.ingredientId])).rows[0].b;
      delta = Math.round((b.qty - Number(bal)) * 1000) / 1000;
      if (delta === 0) return { movement: null, noop: true };
    }
    const r = await x.c.query(
      `INSERT INTO stock_movements (tenant_id, branch_id, ingredient_id, qty_delta, kind, reason, client_key, user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (tenant_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id, qty_delta`,
      [x.user.tenantId, x.branchId, b.ingredientId, delta, b.kind, b.reason, b.clientKey ?? null, x.user.id]);
    if (r.rows[0]) {
      this.touch(x, [b.ingredientId]);
      const ing = (await x.c.query('SELECT name, unit, par_level FROM ingredients WHERE id = $1', [b.ingredientId])).rows[0];
      if (b.kind === 'adjustment') await this.notify.emit(x, { type: 'stock.count', branchId: x.branchId, ingredient: { id: b.ingredientId, name: ing.name, unit: ing.unit }, before: b.qty - delta, after: b.qty, by: x.user.displayName });
      if (b.kind === 'waste') await this.notify.emit(x, { type: 'stock.waste', branchId: x.branchId, ingredient: { id: b.ingredientId, name: ing.name, unit: ing.unit }, qty: b.qty, par: Number(ing.par_level), by: x.user.displayName, reason: b.reason });
    }
    if (r.rows[0]) await emit(x, 'inventory.movement_recorded', 'stock_movement', r.rows[0].id, { kind: b.kind, delta, ingredientId: b.ingredientId, branchId: x.branchId });
    return { movement: r.rows[0] ? { id: r.rows[0].id, delta: Number(r.rows[0].qty_delta) } : null, duplicate: !r.rows[0], noop: false };
  }

  async history(x: BranchCtx, ingredientId: string | undefined, limit: number, f: { kind?: string; from?: string; to?: string; before?: string; beforeId?: string } = {}) {
    const { rows } = await x.c.query(
      `SELECT m.id, m.kind, m.qty_delta, m.reason, m.created_at, i.name AS ingredient, i.unit, u.display_name AS by
       FROM stock_movements m JOIN ingredients i ON i.id = m.ingredient_id JOIN users u ON u.id = m.user_id
       WHERE m.branch_id = $1 AND ($2::uuid IS NULL OR m.ingredient_id = $2)
         AND ($4::text IS NULL OR m.kind = $4) AND ($5::timestamptz IS NULL OR (date_trunc('milliseconds', m.created_at), m.id) < ($5::timestamptz, $8::uuid))
         AND ($6::date IS NULL OR (m.created_at AT TIME ZONE 'Asia/Tehran')::date >= $6) AND ($7::date IS NULL OR (m.created_at AT TIME ZONE 'Asia/Tehran')::date <= $7)
       ORDER BY date_trunc('milliseconds', m.created_at) DESC, m.id DESC LIMIT $3`,
      [x.branchId, ingredientId ?? null, limit, f.kind ?? null, f.before ?? null, f.from ?? null, f.to ?? null, f.beforeId ?? '00000000-0000-0000-0000-000000000000']);
    return rows.map((r) => ({ id: r.id, kind: r.kind, delta: Number(r.qty_delta), reason: r.reason, at: r.created_at,
      ingredient: r.ingredient, unit: r.unit, by: r.by }));
  }

  // ---- ingredients ----
  async ingredients(x: Ctx) {
    const { rows } = await x.c.query('SELECT id, name, unit, par_level FROM ingredients WHERE active ORDER BY name');
    return rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, parLevel: Number(r.par_level) }));
  }
  async createIngredient(x: Ctx, b: { name: string; unit: string; parLevel: number }) {
    const r = await x.c.query('INSERT INTO ingredients (tenant_id, name, unit, par_level) VALUES ($1,$2,$3,$4) RETURNING id', [x.user.tenantId, b.name, b.unit, b.parLevel]);
    await audit(x, 'ingredient.create', 'ingredient', r.rows[0].id, b);
    return { id: r.rows[0].id };
  }

  async updateIngredient(x: Ctx, id: string, b: { name?: string; parLevel?: number; unit?: 'g' | 'ml' | 'pcs'; active?: boolean }) {
    const cur = (await x.c.query('SELECT name, unit, par_level, active FROM ingredients WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur) return notFound('ماده اولیه');
    if (b.unit && b.unit !== cur.unit) {
      const used = (await x.c.query(`SELECT (SELECT count(*) FROM stock_movements WHERE ingredient_id = $1) + (SELECT count(*) FROM recipe_lines WHERE ingredient_id = $1) AS n`, [id])).rows[0].n;
      if (Number(used) > 0) return conflict('unit_locked', 'واحد این ماده بعد از اولین حرکت یا دستور پخت قابل تغییر نیست؛ ماده جدیدی با واحد درست بسازید');
    }
    if (b.active === false && cur.active) {
      const n = (await x.c.query(`SELECT (SELECT count(*) FROM recipe_lines WHERE ingredient_id = $1) + (SELECT count(*) FROM addon_recipe_lines WHERE ingredient_id = $1) + (SELECT count(*) FROM variant_recipe_lines WHERE ingredient_id = $1) AS n`, [id])).rows[0].n;
      if (Number(n) > 0) return conflict('ingredient_in_use', `این ماده در ${n} دستور پخت استفاده می‌شود؛ اول از آن‌ها حذفش کنید`);
    }
    try {
      await x.c.query('UPDATE ingredients SET name = $2, unit = $3, par_level = $4, active = $5 WHERE id = $1', [id, b.name ?? cur.name, b.unit ?? cur.unit, b.parLevel ?? cur.par_level, b.active ?? cur.active]);
    } catch (e: any) { if (e.code === '23505') return conflict('duplicate_name', 'ماده‌ای با این نام قبلاً تعریف شده است'); throw e; }
    await audit(x, 'ingredient.update', 'ingredient', id, b);
    // a new reorder level (or switching the material back on) is judged against what is on the shelf NOW, in every branch that holds it,
    // instead of waiting for the next movement
    if ((b.parLevel !== undefined && Number(b.parLevel) !== Number(cur.par_level)) || (b.active === true && !cur.active)) {
      beforeCommit(x.c, 'par-recheck:' + id, async () => {
        const { rows } = await x.c.query(
          `SELECT b.id AS branch_id, i.id, i.name, i.unit, i.par_level, coalesce(s.balance, 0) AS balance FROM ingredients i CROSS JOIN branches b
           LEFT JOIN stock_balances s ON s.ingredient_id = i.id AND s.branch_id = b.id WHERE i.id = $1 AND i.active`, [id]);
        for (const r of rows) await this.notify.emit(x, { type: 'stock.level', branchId: r.branch_id, items: [{ id: r.id, name: r.name, unit: r.unit, balance: Number(r.balance), par: Number(r.par_level) }] });
      });
    }
    return { ok: true };
  }

  /** Everything the owner needs to understand ONE material: how much moved, by which method, and which orders caused it. */
  async insights(x: BranchCtx, id: string, days: number) {
    const ing = (await x.c.query('SELECT i.id, i.name, i.unit, i.par_level, i.active, coalesce(b.balance, 0) AS balance FROM ingredients i LEFT JOIN stock_balances b ON b.ingredient_id = i.id AND b.branch_id = $2 WHERE i.id = $1', [id, x.branchId])).rows[0];
    if (!ing) return notFound('ماده اولیه');
    const since = `now() - make_interval(days => $3)`;
    const base = [x.branchId, id, days];
    const num = (v: unknown) => Number(v ?? 0);
    const totals = (await x.c.query(`SELECT kind, sum(qty_delta) AS s, count(*)::int AS n FROM stock_movements WHERE branch_id = $1 AND ingredient_id = $2 AND created_at >= ${since} GROUP BY kind`, base)).rows;
    const by = (k: string) => totals.find((r) => r.kind === k);
    const consumed = -(num(by('consumption')?.s) + num(by('reversal')?.s)), received = num(by('receipt')?.s), wasted = -num(by('waste')?.s), adjusted = num(by('adjustment')?.s);
    const first = (await x.c.query('SELECT min(created_at) AS t FROM stock_movements WHERE branch_id = $1 AND ingredient_id = $2 AND kind = $3', [x.branchId, id, 'consumption'])).rows[0].t;
    const spanDays = first ? Math.max(1, Math.min(days, Math.ceil((Date.now() - new Date(first).getTime()) / 86400000))) : days;
    const avgDaily = consumed / spanDays;
    const daily = (await x.c.query(
      `SELECT to_char((created_at AT TIME ZONE 'Asia/Tehran')::date, 'YYYY-MM-DD') AS day, kind, sum(qty_delta) AS s FROM stock_movements
       WHERE branch_id = $1 AND ingredient_id = $2 AND created_at >= ${since} GROUP BY 1, 2 ORDER BY 1`, base)).rows;
    const dayMap = new Map<string, { day: string; consumed: number; received: number; wasted: number; adjusted: number }>();
    for (const r of daily) {
      const d = dayMap.get(r.day) ?? { day: r.day, consumed: 0, received: 0, wasted: 0, adjusted: 0 }; const v = num(r.s);
      if (r.kind === 'consumption' || r.kind === 'reversal') d.consumed -= v; else if (r.kind === 'receipt') d.received += v; else if (r.kind === 'waste') d.wasted -= v; else d.adjusted += v;
      dayMap.set(r.day, d);
    }
    const sign = `CASE kind WHEN 'consumption' THEN 1 ELSE -1 END`;
    const byItem = (await x.c.query(
      `SELECT coalesce(nullif(ref->>'itemName', ''), 'نامشخص (سابقه بدون ثبت جزئیات)') AS item, coalesce(ref->>'variantName', '') AS variant,
              -sum(qty_delta) AS used, sum(${sign} * coalesce((ref->>'units')::numeric, 0)) AS units, count(DISTINCT ref->>'orderId')::int AS orders
       FROM stock_movements WHERE branch_id = $1 AND ingredient_id = $2 AND kind IN ('consumption','reversal') AND created_at >= ${since}
       GROUP BY 1, 2 HAVING -sum(qty_delta) <> 0 ORDER BY used DESC LIMIT 30`, base)).rows;
    const parts = (await x.c.query(
      `SELECT sum(${sign} * coalesce((ref#>>'{parts,base}')::numeric, 0)) AS base, sum(${sign} * coalesce((ref#>>'{parts,size}')::numeric, 0)) AS size, sum(${sign} * coalesce((ref#>>'{parts,addon}')::numeric, 0)) AS addon
       FROM stock_movements WHERE branch_id = $1 AND ingredient_id = $2 AND kind IN ('consumption','reversal') AND created_at >= ${since}`, base)).rows[0];
    const orders = (await x.c.query(
      `SELECT m.id, m.kind, m.qty_delta, m.created_at, m.ref, m.reason, u.display_name AS by FROM stock_movements m JOIN users u ON u.id = m.user_id
       WHERE m.branch_id = $1 AND m.ingredient_id = $2 AND m.kind IN ('consumption','reversal') AND m.created_at >= ${since} ORDER BY m.created_at DESC, m.id LIMIT 60`, base)).rows;
    const other = (await x.c.query(
      `SELECT m.id, m.kind, m.qty_delta, m.created_at, m.reason, u.display_name AS by FROM stock_movements m JOIN users u ON u.id = m.user_id
       WHERE m.branch_id = $1 AND m.ingredient_id = $2 AND m.kind IN ('receipt','waste','adjustment') AND m.created_at >= ${since} ORDER BY m.created_at DESC, m.id LIMIT 60`, base)).rows;
    return {
      ingredient: { id: ing.id, name: ing.name, unit: ing.unit, parLevel: num(ing.par_level), active: ing.active, balance: num(ing.balance) },
      days,
      totals: { consumed, received, wasted, adjusted, avgDaily, daysLeft: avgDaily > 0 ? num(ing.balance) / avgDaily : null, wastePct: consumed + wasted > 0 ? (wasted / (consumed + wasted)) * 100 : 0 },
      daily: [...dayMap.values()],
      byItem: byItem.map((r) => ({ item: r.item, variant: r.variant, used: num(r.used), units: num(r.units), orders: r.orders })),
      byPart: { base: num(parts?.base), size: num(parts?.size), addon: num(parts?.addon) },
      orders: orders.map((r) => ({ id: r.id, kind: r.kind, used: -num(r.qty_delta), at: r.created_at, by: r.by, orderNumber: r.ref?.orderNumber ?? null, item: r.ref?.itemName ?? null, variant: r.ref?.variantName ?? '', addons: r.ref?.addons ?? [], units: r.ref?.units ?? null, parts: r.ref?.parts ?? null, label: r.reason })),
      other: other.map((r) => ({ id: r.id, kind: r.kind, delta: num(r.qty_delta), at: r.created_at, by: r.by, reason: r.reason })),
    };
  }

  // ---- recipes (inventory owns them; the menu item itself is validated through the catalog port) ----
  async getRecipe(x: Ctx, menuItemId: string) {
    const { rows } = await x.c.query(
      `SELECT r.ingredient_id, i.name, i.unit, r.qty, r.show_to_customer FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.menu_item_id = $1 ORDER BY i.name`, [menuItemId]);
    return rows.map((r) => ({ ingredientId: r.ingredient_id, name: r.name, unit: r.unit, qty: Number(r.qty), showToCustomer: r.show_to_customer }));
  }
  async setRecipe(x: Ctx, menuItemId: string, lines: { ingredientId: string; qty: number; showToCustomer?: boolean }[]) {
    if (!(await this.catalog.exists(x, menuItemId))) return notFound('آیتم منو');
    await this.recipeLockExclusive(x);
    await x.c.query('DELETE FROM recipe_lines WHERE menu_item_id = $1', [menuItemId]);
    for (const l of lines) {
      await x.c.query('INSERT INTO recipe_lines (tenant_id, menu_item_id, ingredient_id, qty, show_to_customer) VALUES ($1,$2,$3,$4,$5)', [x.user.tenantId, menuItemId, l.ingredientId, l.qty, l.showToCustomer ?? true]);
    }
    // Already-consumed stock is untouched: the ledger holds its own snapshot of what each order used.
    await audit(x, 'recipe.update', 'menu_item', menuItemId, { lines });
    return { ok: true };
  }
  async recipeSummary(x: Ctx) {
    const { rows } = await x.c.query('SELECT menu_item_id AS id, count(*)::int AS lines FROM recipe_lines GROUP BY menu_item_id UNION ALL SELECT addon_id, count(*)::int FROM addon_recipe_lines GROUP BY addon_id');
    return rows.map((r) => ({ menuItemId: r.id, lines: r.lines })); // ids of items AND add-ons that have a stock recipe (ids never collide: uuids)
  }

  // ---- size adjustments: what THIS size uses more (or less) of than the base recipe, per ingredient ----
  async getVariantRecipe(x: Ctx, variantId: string) {
    const { rows } = await x.c.query(`SELECT r.ingredient_id, i.name, i.unit, r.qty_delta FROM variant_recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.variant_id = $1 ORDER BY i.name`, [variantId]);
    return rows.map((r) => ({ ingredientId: r.ingredient_id, name: r.name, unit: r.unit, qty: Number(r.qty_delta) }));
  }
  async setVariantRecipe(x: Ctx, variantId: string, lines: { ingredientId: string; qty: number }[]) {
    if (!(await this.catalog.variantExists(x, variantId))) return notFound('اندازه');
    await this.recipeLockExclusive(x);
    await x.c.query('DELETE FROM variant_recipe_lines WHERE variant_id = $1', [variantId]);
    for (const l of lines) await x.c.query('INSERT INTO variant_recipe_lines (tenant_id, variant_id, ingredient_id, qty_delta) VALUES ($1,$2,$3,$4)', [x.user.tenantId, variantId, l.ingredientId, l.qty]);
    await audit(x, 'variant_recipe.update', 'variant', variantId, { lines });
    return { ok: true };
  }

  // ---- add-on recipes: optional stock tracking for an extra (e.g. 30 ml of special sauce) ----
  async getAddonRecipe(x: Ctx, addonId: string) {
    const { rows } = await x.c.query(`SELECT r.ingredient_id, i.name, i.unit, r.qty FROM addon_recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.addon_id = $1 ORDER BY i.name`, [addonId]);
    return rows.map((r) => ({ ingredientId: r.ingredient_id, name: r.name, unit: r.unit, qty: Number(r.qty) }));
  }
  async setAddonRecipe(x: Ctx, addonId: string, lines: { ingredientId: string; qty: number }[]) {
    if (!(await this.catalog.addonExists(x, addonId))) return notFound('افزودنی');
    await this.recipeLockExclusive(x);
    await x.c.query('DELETE FROM addon_recipe_lines WHERE addon_id = $1', [addonId]);
    for (const l of lines) await x.c.query('INSERT INTO addon_recipe_lines (tenant_id, addon_id, ingredient_id, qty) VALUES ($1,$2,$3,$4)', [x.user.tenantId, addonId, l.ingredientId, l.qty]);
    await audit(x, 'addon_recipe.update', 'addon', addonId, { lines });
    return { ok: true };
  }
}
