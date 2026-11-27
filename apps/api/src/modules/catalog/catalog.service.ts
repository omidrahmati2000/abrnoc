import { Injectable } from '@nestjs/common';
import { audit } from '../../platform/audit/audit';
import { emit } from '../../platform/outbox/outbox';
import { conflict, fail, notFound } from '../../platform/http/errors';
import { need } from '../../platform/security/permissions';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { CatalogPort, type SellableItem } from './catalog.port';
import { MediaService } from './media.service';
import { type AttrDef, type AttrOption, NewAttr, PatchAttr, PRESETS, cleanAttributes } from './attributes';
import type { z } from 'zod';

@Injectable()
export class CatalogService implements CatalogPort {
  constructor(private media: MediaService) {}

  // ---- port (used by ordering, inventory) ----
  async findSellable(x: Pick<Ctx, 'c'>, menuItemId: string, branchId: string): Promise<SellableItem | null> {
    const r = (await x.c.query(
      `SELECT m.id, m.name, m.active, m.prep_minutes, coalesce(bi.price_toman, m.price_toman) AS price, coalesce(bi.available, true) AS available
       FROM menu_items m LEFT JOIN branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = $2 WHERE m.id = $1`, [menuItemId, branchId])).rows[0];
    if (!r) return null;
    const variants = (await x.c.query('SELECT id, name, price_delta, recipe_factor, is_default FROM item_variants WHERE menu_item_id = $1 AND active ORDER BY sort, name', [menuItemId])).rows
      .map((v) => ({ id: v.id, name: v.name, priceDelta: v.price_delta, recipeFactor: Number(v.recipe_factor), isDefault: v.is_default }));
    const addons = (await x.c.query('SELECT id, name, price_toman, max_qty FROM item_addons WHERE menu_item_id = $1 AND active ORDER BY sort, name', [menuItemId])).rows
      .map((a) => ({ id: a.id, name: a.name, price: a.price_toman, maxQty: a.max_qty }));
    return { id: r.id, name: r.name, price: r.price, active: r.active, available: r.available, prepMinutes: r.prep_minutes, variants, addons };
  }
  async variantExists(x: Pick<Ctx, 'c'>, variantId: string) {
    return !!(await x.c.query('SELECT 1 FROM item_variants WHERE id = $1 AND active', [variantId])).rowCount;
  }
  async addonExists(x: Pick<Ctx, 'c'>, addonId: string) {
    return !!(await x.c.query('SELECT 1 FROM item_addons WHERE id = $1', [addonId])).rowCount;
  }
  async listSellable(x: Pick<Ctx, 'c'>, branchId: string) {
    return (await x.c.query(
      `SELECT m.id, m.name FROM menu_items m LEFT JOIN branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = $1
       WHERE m.active AND coalesce(bi.available, true) ORDER BY m.sort, m.name`, [branchId])).rows;
  }
  async exists(x: Pick<Ctx, 'c'>, menuItemId: string) {
    return !!(await x.c.query('SELECT 1 FROM menu_items WHERE id = $1', [menuItemId])).rowCount;
  }

  // ---- use cases ----
  async list(x: BranchCtx) {
    const cats = (await x.c.query('SELECT id, name, sort FROM categories ORDER BY sort, name')).rows;
    const items = (await x.c.query(
      `SELECT m.id, m.category_id, m.name, m.description, m.price_toman AS base_price, m.active, m.image_id, m.show_details, m.details, m.attributes, m.prep_minutes,
              coalesce(bi.price_toman, m.price_toman) AS price, bi.price_toman AS branch_price, coalesce(bi.available, true) AS available
       FROM menu_items m LEFT JOIN branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = $1
       ORDER BY m.sort, m.name`, [x.branchId])).rows;
    const vs = (await x.c.query('SELECT id, menu_item_id, name, price_delta, recipe_factor, is_default FROM item_variants WHERE active ORDER BY sort, name')).rows;
    const as = (await x.c.query('SELECT id, menu_item_id, name, price_toman, max_qty FROM item_addons WHERE active ORDER BY sort, name')).rows;
    return {
      categories: cats,
      items: items.map((i) => ({
        variants: vs.filter((v) => v.menu_item_id === i.id).map((v) => ({ id: v.id, name: v.name, priceDelta: v.price_delta, recipeFactor: Number(v.recipe_factor), isDefault: v.is_default })),
        addons: as.filter((a) => a.menu_item_id === i.id).map((a) => ({ id: a.id, name: a.name, price: a.price_toman, maxQty: a.max_qty })), id: i.id, categoryId: i.category_id, name: i.name, description: i.description, basePrice: i.base_price,
        price: i.price, branchPrice: i.branch_price, active: i.active, available: i.available,
        imageId: i.image_id, showDetails: i.show_details, details: i.details, attributes: i.attributes, prepMinutes: i.prep_minutes })),
    };
  }

  // ---- restaurant-defined attributes (see attributes.ts, migration 029) ----
  private defRow = (r: any): AttrDef => ({ id: r.id, key: r.key, label: r.label, type: r.type, unit: r.unit, options: r.options, customerVisible: r.customer_visible, active: r.active, sort: r.sort });
  async attributeDefs(x: Ctx) { return (await x.c.query('SELECT * FROM attribute_defs ORDER BY sort, label')).rows.map(this.defRow); }
  attributePresets() { return PRESETS; }
  private async checkAttributes(x: Ctx, input: Record<string, unknown>) {
    const r = cleanAttributes(await this.attributeDefs(x), input);
    if (!r.ok) return fail(400, 'bad_attribute', r.error);
    return r.value;
  }
  async createAttribute(x: Ctx, b: z.infer<typeof NewAttr>) {
    try {
      const r = await x.c.query('INSERT INTO attribute_defs (tenant_id, key, label, type, unit, options, customer_visible, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [x.user.tenantId, b.key, b.label, b.type, b.unit, JSON.stringify(b.options), b.customerVisible, b.sort]);
      await audit(x, 'attribute.create', 'attribute', r.rows[0].id, { key: b.key, type: b.type });
      return { id: r.rows[0].id };
    } catch (e: any) { if (e.code === '23505') return conflict('attribute_exists', 'ویژگی‌ای با این کلید از قبل هست'); throw e; }
  }
  /** The type and key never change (values already stored depend on them); label, unit, options, visibility and on/off do. Options can be added; removing one that items use is refused. */
  async patchAttribute(x: Ctx, id: string, b: z.infer<typeof PatchAttr>) {
    const cur = (await x.c.query('SELECT * FROM attribute_defs WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur) return notFound('ویژگی');
    if (b.options !== undefined) {
      if (cur.type !== 'select' && cur.type !== 'multiselect') return fail(400, 'no_options', 'این نوع ویژگی گزینه ندارد');
      if (!b.options.length) return fail(400, 'options_required', 'دست‌کم یک گزینه لازم است');
      const keep = new Set(b.options.map((o) => o.value));
      const gone = (cur.options as AttrOption[]).filter((o) => !keep.has(o.value)).map((o) => o.value);
      if (gone.length) {
        const used = (await x.c.query('SELECT 1 FROM menu_items WHERE attributes -> $1 ?| $2::text[] OR (jsonb_typeof(attributes -> $1) = \'array\' AND attributes -> $1 ?| $2::text[]) LIMIT 1', [cur.key, gone])).rowCount;
        if (used) return conflict('option_in_use', 'گزینه‌ای را که آیتم‌ها دارند نمی‌شود برداشت؛ ابتدا از آیتم‌ها بردارید');
      }
    }
    await x.c.query('UPDATE attribute_defs SET label = coalesce($2,label), unit = coalesce($3,unit), options = coalesce($4::jsonb,options), customer_visible = coalesce($5,customer_visible), active = coalesce($6,active), sort = coalesce($7,sort) WHERE id = $1',
      [id, b.label ?? null, b.unit ?? null, b.options ? JSON.stringify(b.options) : null, b.customerVisible ?? null, b.active ?? null, b.sort ?? null]);
    await audit(x, 'attribute.update', 'attribute', id, b);
    return { ok: true };
  }

  async createCategory(x: Ctx, b: { name: string }) {
    try {
      const r = await x.c.query('INSERT INTO categories (tenant_id, name, sort) VALUES ($1,$2,(SELECT coalesce(max(sort),0)+1 FROM categories)) RETURNING id, name', [x.user.tenantId, b.name]);
      await audit(x, 'category.create', 'category', r.rows[0].id, b);
      return r.rows[0];
    } catch (e: any) { if (e.code === '23505') return conflict('duplicate_category', 'دسته‌ای با این نام قبلاً هست'); throw e; }
  }

  async renameCategory(x: Ctx, id: string, b: { name: string }) {
    try {
      const r = await x.c.query('UPDATE categories SET name = $2 WHERE id = $1 RETURNING id', [id, b.name]);
      if (!r.rowCount) return notFound('دسته');
    } catch (e: any) { if (e.code === '23505') return conflict('duplicate_category', 'دسته‌ای با این نام قبلاً هست'); throw e; }
    await audit(x, 'category.rename', 'category', id, b);
    return { ok: true };
  }

  /** The new order of ALL categories (every id exactly once), so two people reordering at once cannot lose or duplicate one. */
  async reorderCategories(x: Ctx, ids: string[]) {
    await x.c.query('SELECT 1 FROM categories FOR UPDATE');
    const have = (await x.c.query('SELECT id FROM categories')).rows.map((r) => r.id as string);
    if (have.length !== ids.length || have.some((h) => !ids.includes(h))) return conflict('categories_changed', 'فهرست دسته‌ها در این فاصله تغییر کرده است؛ صفحه را تازه کنید');
    for (let i = 0; i < ids.length; i++) await x.c.query('UPDATE categories SET sort = $2 WHERE id = $1', [ids[i], i + 1]);
    await audit(x, 'category.reorder', 'category', null, { ids });
    return { ok: true };
  }

  /** Only an empty category can go: dishes are never left without one, and nothing is deleted behind the owner's back. */
  async deleteCategory(x: Ctx, id: string) {
    const used = (await x.c.query('SELECT count(*)::int AS n FROM menu_items WHERE category_id = $1', [id])).rows[0].n;
    if (used > 0) return conflict('category_in_use', `${used} غذا در این دسته هست؛ اول آن‌ها را به دستهٔ دیگری ببرید`);
    const r = await x.c.query('DELETE FROM categories WHERE id = $1 RETURNING name', [id]);
    if (!r.rowCount) return notFound('دسته');
    await audit(x, 'category.delete', 'category', id, { name: r.rows[0].name });
    return { ok: true };
  }

  /** Tells the price-history trigger who is changing prices (transaction-local, so it never leaks to another request). */
  private async actor(x: Ctx) { await x.c.query("SELECT set_config('app.user_id', $1, true)", [x.user.id]); }

  /** Newest first. Every base, branch, size and add-on price ever set for the item, with who changed it and when. */
  async priceHistory(x: Ctx, itemId: string, limit = 100) {
    if (!(await this.exists(x, itemId))) return notFound('آیتم منو');
    const { rows } = await x.c.query(
      `SELECT h.id, h.scope, h.label, h.old_price, h.new_price, h.changed_at, u.display_name AS by, b.name AS branch
         FROM price_history h LEFT JOIN users u ON u.id = h.changed_by LEFT JOIN branches b ON h.scope = 'branch' AND b.id = h.ref_id
        WHERE h.menu_item_id = $1 ORDER BY h.changed_at DESC, h.id DESC LIMIT $2`, [itemId, Math.min(Math.max(limit, 1), 200)]);
    return rows.map((r) => ({ id: r.id, scope: r.scope, label: r.label, branch: r.branch ?? null, oldPrice: r.old_price, newPrice: r.new_price, changedAt: r.changed_at, by: r.by ?? null }));
  }

  async createItem(x: Ctx, b: { categoryId: string; name: string; description: string; price: number; prepMinutes?: number | null }) {
    await this.actor(x);
    const r = await x.c.query(
      `INSERT INTO menu_items (tenant_id, category_id, name, description, price_toman, sort, prep_minutes)
       VALUES ($1,$2,$3,$4,$5,(SELECT coalesce(max(sort),0)+1 FROM menu_items),$6) RETURNING id`, [x.user.tenantId, b.categoryId, b.name, b.description, b.price, b.prepMinutes ?? null]);
    await audit(x, 'item.create', 'menu_item', r.rows[0].id, b);
    return { id: r.rows[0].id };
  }

  async updateItem(x: Ctx, id: string, b: { name?: string; description?: string; price?: number; active?: boolean; categoryId?: string; imageId?: string | null; showDetails?: boolean; prepMinutes?: number | null; attributes?: Record<string, unknown>; details?: object | null }) {
    const old = (await x.c.query('SELECT price_toman, image_id FROM menu_items WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!old) return notFound('آیتم منو');
    await this.actor(x);
    const attrs = b.attributes !== undefined ? await this.checkAttributes(x, b.attributes) : undefined;
    await x.c.query(
      `UPDATE menu_items SET name = coalesce($2,name), description = coalesce($3,description), price_toman = coalesce($4,price_toman),
         active = coalesce($5,active), category_id = coalesce($6,category_id),
         image_id = CASE WHEN $7 THEN $8 ELSE image_id END, show_details = coalesce($9, show_details),
         details = CASE WHEN $10 THEN coalesce($11::jsonb, '{}'::jsonb) ELSE details END,
         prep_minutes = CASE WHEN $12 THEN $13 ELSE prep_minutes END, attributes = CASE WHEN $14 THEN $15::jsonb ELSE attributes END
       WHERE id = $1`,
      [id, b.name ?? null, b.description ?? null, b.price ?? null, b.active ?? null, b.categoryId ?? null,
       b.imageId !== undefined, b.imageId ?? null, b.showDetails ?? null, b.details !== undefined, b.details ? JSON.stringify(b.details) : null,
       b.prepMinutes !== undefined, b.prepMinutes ?? null, attrs !== undefined, attrs ? JSON.stringify(attrs) : null]);
    if (b.imageId !== undefined && old.image_id && old.image_id !== b.imageId) await this.media.dropIfUnused(x, old.image_id);
    const priceChanged = b.price !== undefined && b.price !== old.price_toman;
    // Past orders keep their own price/name snapshots, so editing the menu never rewrites history.
    await audit(x, priceChanged ? 'item.price_change' : 'item.update', 'menu_item', id, { ...b, oldPrice: old.price_toman });
    if (priceChanged) await emit(x, 'catalog.price_changed', 'menu_item', id, { from: old.price_toman, to: b.price });
    return { ok: true };
  }

  async getOptions(x: Ctx, itemId: string) {
    if (!(await this.exists(x, itemId))) return notFound('آیتم منو');
    const sellable = await this.findSellable(x, itemId, (await x.c.query('SELECT id FROM branches ORDER BY created_at LIMIT 1')).rows[0]?.id ?? itemId);
    return { variants: sellable?.variants ?? [], addons: sellable?.addons ?? [] };
  }

  /**
   * Replace an item's sizes and add-ons (rows with an id are updated in place so ids stay stable; missing rows are removed).
   * Past orders keep their own snapshots, so editing/removing options never rewrites history.
   */
  async setOptions(x: Ctx, itemId: string, b: { variants: { id?: string; name: string; priceDelta: number; recipeFactor: number; isDefault: boolean }[]; addons: { id?: string; name: string; price: number; maxQty: number }[] }) {
    if (!(await this.exists(x, itemId))) return notFound('آیتم منو');
    const dup = (names: string[]) => new Set(names.map((n) => n.trim().toLowerCase())).size !== names.length;
    if (dup(b.variants.map((v) => v.name)) || dup(b.addons.map((a) => a.name))) return fail(400, 'duplicate_option', 'نام اندازه‌ها یا افزودنی‌ها نباید تکراری باشد');
    if (b.variants.filter((v) => v.isDefault).length > 1) return fail(400, 'one_default', 'فقط یک اندازه می‌تواند پیش‌فرض باشد');
    const variants = b.variants.map((v, i) => ({ ...v, isDefault: v.isDefault || (!b.variants.some((w) => w.isDefault) && i === 0) }));
    await x.c.query('SELECT 1 FROM menu_items WHERE id = $1 FOR UPDATE', [itemId]); // serialise concurrent option edits of one item
    await this.actor(x);
    const keepV = variants.filter((v) => v.id).map((v) => v.id), keepA = b.addons.filter((a) => a.id).map((a) => a.id);
    await x.c.query('DELETE FROM item_variants WHERE menu_item_id = $1 AND NOT (id = ANY($2::uuid[]))', [itemId, keepV]);
    await x.c.query('DELETE FROM item_addons WHERE menu_item_id = $1 AND NOT (id = ANY($2::uuid[]))', [itemId, keepA]);
    await x.c.query('UPDATE item_variants SET is_default = false WHERE menu_item_id = $1', [itemId]);   // avoid transient two-defaults conflicts
    let sort = 0;
    for (const v of variants) {
      sort++;
      if (v.id) {
        const r = await x.c.query('UPDATE item_variants SET name=$3, price_delta=$4, recipe_factor=$5, is_default=$6, sort=$7 WHERE id=$1 AND menu_item_id=$2', [v.id, itemId, v.name, v.priceDelta, v.recipeFactor, v.isDefault, sort]);
        if (!r.rowCount) return notFound('اندازه');
      } else await x.c.query('INSERT INTO item_variants (tenant_id, menu_item_id, name, price_delta, recipe_factor, is_default, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)', [x.user.tenantId, itemId, v.name, v.priceDelta, v.recipeFactor, v.isDefault, sort]);
    }
    sort = 0;
    for (const a of b.addons) {
      sort++;
      if (a.id) {
        const r = await x.c.query('UPDATE item_addons SET name=$3, price_toman=$4, max_qty=$5, sort=$6 WHERE id=$1 AND menu_item_id=$2', [a.id, itemId, a.name, a.price, a.maxQty, sort]);
        if (!r.rowCount) return notFound('افزودنی');
      } else await x.c.query('INSERT INTO item_addons (tenant_id, menu_item_id, name, price_toman, max_qty, sort) VALUES ($1,$2,$3,$4,$5,$6)', [x.user.tenantId, itemId, a.name, a.price, a.maxQty, sort]);
    }
    await audit(x, 'item.options', 'menu_item', itemId, { variants: variants.length, addons: b.addons.length });
    return this.getOptions(x, itemId);
  }

  async setBranchItem(x: BranchCtx, itemId: string, b: { available?: boolean; price?: number | null }) {
    if (b.price !== undefined) need(x.user, 'menu.price', 'تغییر قیمت شعبه برای نقش شما مجاز نیست');
    if (!(await this.exists(x, itemId))) return notFound('آیتم منو');
    await this.actor(x);
    await x.c.query(
      `INSERT INTO branch_items (tenant_id, branch_id, menu_item_id, available, price_toman)
       VALUES ($1,$2,$3,coalesce($4,true),$5)
       ON CONFLICT (branch_id, menu_item_id) DO UPDATE SET
         available = coalesce($4, branch_items.available),
         price_toman = CASE WHEN $6 THEN $5 ELSE branch_items.price_toman END`,
      [x.user.tenantId, x.branchId, itemId, b.available ?? null, b.price ?? null, b.price !== undefined]);
    await audit(x, b.price !== undefined ? 'branch_item.price' : 'branch_item.availability', 'menu_item', itemId, { branchId: x.branchId, ...b });
    return { ok: true };
  }
}
