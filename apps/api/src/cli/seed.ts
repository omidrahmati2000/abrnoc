import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { Pool as PgPool } from 'pg';
import { loadConfig } from '../platform/config/config';
import { hashPassword } from '../platform/security/password';
import { createMediaStore, mediaKey } from '../platform/storage/media-store';
import { EXTRA, INGREDIENTS, MENU, OPTIONS, TABLES } from './seed-data';

const store = createMediaStore(loadConfig().MEDIA_DIR);
const asset = (f: string) => readFileSync(join(__dirname, 'seed-assets', f));

function rng(seed: number) { // deterministic so every environment gets the same "history"
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

async function inTenant<T>(pool: Pool, tenantId: string, fn: (c: PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    await c.query("SELECT set_config('narenj.quiet', 'on', true)");         // bulk load: no real-time hints (nobody is listening to a seed)
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

export interface SeedOptions { password: string; days?: number }

/** Creates one fully-populated restaurant. Returns ids so tests can address it. */
export async function seedRestaurant(pool: Pool, o: {
  name: string; prefix: string; branches: string[]; password: string; days: number; seed: number; menu?: boolean;
  qrTokens?: string[]; branding?: { template: 'noir' | 'ivory'; accent: string; logo: string; tagline: string };
}) {
  const tenantId = (await pool.query('SELECT gen_random_uuid() AS id')).rows[0].id as string;
  const pw = hashPassword(o.password);
  const rand = rng(o.seed);
  return inTenant(pool, tenantId, async (c) => {
    await c.query('INSERT INTO tenants (id, slug, name) VALUES ($1,$2,$3)', [tenantId, (o.prefix.replace(/_+$/, '') || 'narenj').toLowerCase(), o.name]);
    await c.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);
    const branches: { id: string; name: string; qr: string }[] = [];
    for (const b of o.branches) {
      const qr = o.qrTokens?.[branches.length] ?? randomBytes(18).toString('base64url'); // fixed tokens only for the public demo (README links)
      const r = await c.query('INSERT INTO branches (tenant_id, name, qr_token) VALUES ($1,$2,$3) RETURNING id', [tenantId, b, qr]);
      branches.push({ id: r.rows[0].id, name: b, qr });
    }
    await c.query('SELECT provision_system_roles($1)', [tenantId]); // owner / cashier / waiter / kitchen / storekeeper with their permissions
    await c.query('SELECT notify.provision_rules($1)', [tenantId]);                    // default alerts (low stock, big discounts, ...) with their recipients
    const roleIds = Object.fromEntries((await c.query('SELECT key, id FROM roles')).rows.map((r) => [r.key, r.id]));
    // a person = one account + one membership here + role assignments (a role at one branch, or at all: branchId null)
    const mkPerson = async (username: string, display: string, roles: [string, string | null][]) => {
      const accountId = (await c.query('SELECT identity.account_create($1, $2, false) AS id', [username, pw])).rows[0].id as string;
      const uid = (await c.query('INSERT INTO users (tenant_id, account_id, display_name) VALUES ($1,$2,$3) RETURNING id', [tenantId, accountId, display])).rows[0].id as string;
      for (const [role, branchId] of roles) await c.query('INSERT INTO user_roles (tenant_id, user_id, role_id, branch_id) VALUES ($1,$2,$3,$4)', [tenantId, uid, roleIds[role], branchId]);
      return uid;
    };
    const mkUser = (username: string, display: string, role: string, branchId: string | null) => mkPerson(username, display, [[role, branchId]]);
    const users = {
      owner: await mkUser(`${o.prefix}owner`, 'مریم احمدی (مدیر)', 'owner', null),
      cashier: await mkUser(`${o.prefix}cashier`, 'رضا کریمی (صندوق)', 'cashier', branches[0].id),
      kitchen: await mkUser(`${o.prefix}kitchen`, 'حمید صادقی (آشپزخانه)', 'kitchen', branches[0].id),
      waiter: await mkUser(`${o.prefix}waiter`, 'علی رضایی (گارسون)', 'waiter', branches[0].id),
      waiterB: await mkUser(`${o.prefix}waiter_b`, 'پریسا مرادی (گارسون)', 'waiter', branches[0].id),
      storekeeper: await mkUser(`${o.prefix}stock`, 'نسرین موسوی (انباردار)', 'storekeeper', null),
      cashierB: await mkUser(`${o.prefix}cashier_b`, 'مهدی نوری (صندوق، شیفت عصر)', 'cashier', branches[0].id),
      manager: await mkUser(`${o.prefix}manager`, 'فرهاد توکلی (رئیس شعبه ۱)', 'branch_manager', branches[0].id),
      dual: await mkPerson(`${o.prefix}dual`, 'پریا سلیمی (صندوق و انباردار)', [['cashier', branches[0].id], ['storekeeper', branches[0].id]]),
      manager2: branches[1] ? await mkUser(`${o.prefix}manager2`, 'لیلا حسینی (رئیس شعبه ۲)', 'branch_manager', branches[1].id) : null,
      cashier2: branches[1] ? await mkUser(`${o.prefix}cashier2`, 'سارا رحیمی (صندوق شعبه ۲)', 'cashier', branches[1].id) : null,
      kitchen2: branches[1] ? await mkUser(`${o.prefix}kitchen2`, 'کاوه نظری (آشپزخانه شعبه ۲)', 'kitchen', branches[1].id) : null,
    };

    // catalogue
    const ing = new Map<string, string>();
    for (const [name, unit, par] of INGREDIENTS) {
      ing.set(name, (await c.query('INSERT INTO ingredients (tenant_id, name, unit, par_level) VALUES ($1,$2,$3,$4) RETURNING id', [tenantId, name, unit, par])).rows[0].id);
    }
    const FROM_RECIPE = ['کشک بادمجان', 'قیمه'];
    const items: { id: string; name: string; price: number; weight: number; recipe: [string, number][] }[] = [];
    let cs = 0, ms = 0;
    await c.query('DELETE FROM categories');                      // the ready-made default categories are replaced by this demo's own
    for (const [cat, list] of Object.entries(MENU)) {
      const cid = (await c.query('INSERT INTO categories (tenant_id, name, sort) VALUES ($1,$2,$3) RETURNING id', [tenantId, cat, ++cs])).rows[0].id;
      for (const [name, desc, price, recipe, weight] of list) {
        const id = (await c.query('INSERT INTO menu_items (tenant_id, category_id, name, description, price_toman, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
          [tenantId, cid, name, desc, price, ++ms])).rows[0].id;
        // two dishes list their ingredients straight from the recipe (see below), with the cooking oil hidden from guests
        for (const [iname, qty] of recipe) await c.query('INSERT INTO recipe_lines (tenant_id, menu_item_id, ingredient_id, qty, show_to_customer) VALUES ($1,$2,$3,$4,$5)', [tenantId, id, ing.get(iname), qty, !(FROM_RECIPE.includes(name) && iname === 'روغن مایع')]);
        items.push({ id, name, price, weight, recipe });
      }
    }
    // photos, detail pages and branding (placeholders generated by scripts/gen-demo-assets.py; owners upload their own)
    const addMedia = async (kind: 'item' | 'logo', file: string, type: string) => {
      const bytes = asset(file), id = randomUUID(), key = mediaKey(tenantId, id);
      await store.put(key, bytes);
      await c.query('INSERT INTO media (id, tenant_id, kind, content_type, size_bytes, storage_key) VALUES ($1,$2,$3,$4,$5,$6)', [id, tenantId, kind, type, bytes.length, key]);
      return id;
    };
    for (const it of items) {
      const ex = EXTRA[it.name]; if (!ex) continue;
      const imageId = await addMedia('item', ex.img + '.jpg', 'image/jpeg');
      const { prepMin, ...details } = (ex.details ?? {}) as Record<string, unknown> & { prepMin?: number };
      // two dishes show their ingredients straight from the recipe, with the cooking oil hidden from guests (the others keep the owner's own typed list)
      const fromRecipe = FROM_RECIPE.includes(it.name) && !!ex.details;
      if (fromRecipe) Object.assign(details, { ingredientsMode: 'recipe' });
      await c.query('UPDATE menu_items SET image_id = $2, show_details = $3, details = $4, prep_minutes = $5 WHERE id = $1', [it.id, imageId, !!ex.details, JSON.stringify(details), prepMin ?? null]);
    }
    // the restaurant's own attributes: two ready-made ones (spice, house tags) and a few values, so the feature is visible in the demo
    const defs: [string, string, string, object[], number][] = [
      ['spice_level', 'میزان تندی', 'select', [{ value: 'mild', label: 'ملایم' }, { value: 'medium', label: 'متوسط' }, { value: 'hot', label: 'تند' }], 1],
      ['house_tags', 'برچسب‌های ما', 'multiselect', [{ value: 'signature', label: 'ویژهٔ ما' }, { value: 'seasonal', label: 'فصلی' }, { value: 'family', label: 'خانوادگی' }], 2]];
    for (const [key, label, type, options, sort] of defs) await c.query('INSERT INTO attribute_defs (tenant_id, key, label, type, options, sort) VALUES ($1,$2,$3,$4,$5,$6)', [tenantId, key, label, type, JSON.stringify(options), sort]);
    const ATTRS: Record<string, Record<string, unknown>> = {
      'چلوکباب کوبیده': { house_tags: ['signature'] }, 'جوجه‌کباب': { spice_level: 'mild' }, 'قورمه‌سبزی': { house_tags: ['family'] },
      'برگر مخصوص نارنج': { spice_level: 'medium', house_tags: ['signature'] }, 'کیک شکلاتی': { house_tags: ['seasonal'] }, 'لاته': { house_tags: ['signature'] } };
    const PREP: Record<string, number> = { 'اسپرسو': 3, 'لاته': 5, 'کاپوچینو': 5, 'چای': 4, 'دمنوش به‌لیمو': 5, 'لیموناد': 4, 'دوغ': 2, 'نوشابه': 1, 'آب معدنی': 1 };
    for (const it of items) {
      if (ATTRS[it.name]) await c.query('UPDATE menu_items SET attributes = $2 WHERE id = $1', [it.id, JSON.stringify(ATTRS[it.name])]);
      if (PREP[it.name]) await c.query('UPDATE menu_items SET prep_minutes = $2 WHERE id = $1 AND prep_minutes IS NULL', [it.id, PREP[it.name]]);
    }
    // sizes + add-ons (add-ons carry their own stock recipe so extras are tracked automatically)
    for (const it of items) {
      const op = OPTIONS[it.name]; if (!op) continue;
      let s = 0;
      for (const v of op.variants ?? []) {
        const vid = (await c.query('INSERT INTO item_variants (tenant_id, menu_item_id, name, price_delta, recipe_factor, is_default, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [tenantId, it.id, v.name, v.priceDelta, v.recipeFactor, !!v.isDefault, ++s])).rows[0].id;
        // a size rarely scales everything: only the materials it really uses more/less of
        for (const [iname, q] of v.recipe ?? []) await c.query('INSERT INTO variant_recipe_lines (tenant_id, variant_id, ingredient_id, qty_delta) VALUES ($1,$2,$3,$4)', [tenantId, vid, ing.get(iname), q]);
      }
      s = 0;
      for (const a of op.addons ?? []) {
        const aid = (await c.query('INSERT INTO item_addons (tenant_id, menu_item_id, name, price_toman, max_qty, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [tenantId, it.id, a.name, a.price, a.maxQty, ++s])).rows[0].id;
        for (const [iname, q] of a.recipe ?? []) await c.query('INSERT INTO addon_recipe_lines (tenant_id, addon_id, ingredient_id, qty) VALUES ($1,$2,$3,$4)', [tenantId, aid, ing.get(iname), q]);
      }
    }
    const br = o.branding ?? { template: 'noir' as const, accent: '#d4af69', logo: 'logo-narenj.png', tagline: '' };
    const logoId = await addMedia('logo', br.logo, 'image/png');
    await c.query('INSERT INTO menu_branding (tenant_id, template, accent_color, logo_id, tagline) VALUES ($1,$2,$3,$4,$5)', [tenantId, br.template, br.accent, logoId, br.tagline]);

    // second branch charges 8% more (rent differs) and is out of tiramisu
    if (branches[1]) {
      for (const it of items) await c.query('INSERT INTO branch_items (tenant_id, branch_id, menu_item_id, price_toman, available) VALUES ($1,$2,$3,$4,$5)',
        [tenantId, branches[1].id, it.id, Math.round((it.price * 1.08) / 5000) * 5000, it.name !== 'تیرامیسو']);
    }

    // history: opening stock, weekly receipts, closed orders with consumption
    const bal = new Map<string, number>(); // running balance per branch+ingredient, so the seeded ledger is realistic (never wildly negative)
    const mv = async (branchId: string, ingredientId: string, delta: number, kind: string, userId: string, at: Date, reason = '', orderItemId: string | null = null, ref: object = {}) => {
      bal.set(branchId + ingredientId, (bal.get(branchId + ingredientId) ?? 0) + delta);
      return c.query('INSERT INTO stock_movements (tenant_id, branch_id, ingredient_id, qty_delta, kind, source_type, source_id, reason, user_id, created_at, ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [tenantId, branchId, ingredientId, delta, kind, orderItemId ? 'order_item' : null, orderItemId, reason, userId, at, JSON.stringify(ref)]);
    };
    const now = Date.now(), DAY = 86400000;
    const total = new Map<string, number>(); // consumption per ingredient per branch over the window -> sizes receipts
    const weights = items.flatMap((it) => Array(it.weight).fill(it));
    const pick = () => weights[Math.floor(rand() * weights.length)];

    // storekeeper buys as the kitchen runs low: anything under 90% of par is refilled to ~2x par each morning
    const topUp = async (branchId: string, at: Date, skip: string[]) => {
      for (const [name, , par] of INGREDIENTS) {
        if (skip.includes(name)) continue;
        const cur = bal.get(branchId + ing.get(name)!) ?? 0;
        if (cur < par * 0.9) await mv(branchId, ing.get(name)!, par * 2 - cur, 'receipt', users.storekeeper, at, 'خرید و ورود به انبار');
      }
    };
    for (let bi = 0; bi < branches.length; bi++) {
      const b = branches[bi];
      const cashier = bi === 0 ? users.cashier : users.cashier2!;
      const kitchen = bi === 0 ? users.kitchen : users.kitchen2!;
      const start = now - (o.days + 1) * DAY;
      // opening stock = 1.6 x par
      for (const [name, , par] of INGREDIENTS) await mv(b.id, ing.get(name)!, par * 1.6, 'receipt', users.storekeeper, new Date(start), 'موجودی اولیه');
      let seq = 0;
      for (let d = o.days; d >= 1; d--) {
        const day = new Date(now - d * DAY);
        const dow = day.getDay(); // Thursday/Friday are the Iranian weekend
        await topUp(b.id, new Date(new Date(day).setHours(8, 15)), []);
        const base = bi === 0 ? 26 : 15;
        const n = Math.round(base * (dow === 4 || dow === 5 ? 1.5 : 1) * (0.8 + rand() * 0.4));
        for (let k = 0; k < n; k++) {
          const hour = rand() < 0.45 ? 13 + rand() * 2 : 19.5 + rand() * 2.5; // lunch / dinner
          const created = new Date(new Date(day).setHours(0, 0, 0, 0) + hour * 3600000);
          const lines = 1 + Math.floor(rand() * 4);
          const who = bi === 0 && hour >= 17 ? users.cashierB : cashier; // evening shift is a different person (the cashier closes every bill)
          // in the main branch most dine-in orders are taken on the floor by a waiter; some guests leave a name and a mobile number
          const dineIn = rand() >= 0.15;
          const taker = bi === 0 && dineIn && rand() < 0.6 ? (hour >= 17 ? users.waiterB : users.waiter) : who;
          const guestName = taker !== who && rand() < 0.35 ? GUESTS[Math.floor(rand() * GUESTS.length)] : '';
          const guestPhone = guestName ? '09' + String(100000000 + Math.floor(rand() * 899999999)) : '';
          const pct = rand() < 0.07 ? 10 : 0;
          const orow = (await c.query(
            `INSERT INTO orders (tenant_id, branch_id, number, table_label, service, status, discount_percent, created_by, closed_by, created_at, closed_at, version, customer_name, customer_phone)
             VALUES ($1,$2,$3,$4,$5,'closed',$6,$7,$8,$9,$10,3,$11,$12) RETURNING id, closed_at`,
            [tenantId, b.id, ++seq, dineIn ? TABLES[Math.floor(rand() * TABLES.length)] : '', dineIn ? 'dine_in' : 'takeaway', pct, taker, who, created, new Date(created.getTime() + (35 + rand() * 30) * 60000), guestName, guestPhone])).rows[0];
          const oid = orow.id as string; let sub = 0;
          const seen = new Set<string>();
          for (let l = 0; l < lines; l++) {
            const it = pick(); if (seen.has(it.id)) continue; seen.add(it.id);
            const qty = rand() < 0.75 ? 1 : 2;
            const price = bi === 1 ? Math.round((it.price * 1.08) / 5000) * 5000 : it.price;
            const sentAt = new Date(created.getTime() + 60000);
            const lid = (await c.query(
              `INSERT INTO order_items (tenant_id, order_id, menu_item_id, name_snapshot, price_snapshot, qty, status, created_by, created_at, sent_at, ready_at)
               VALUES ($1,$2,$3,$4,$5,$6,'ready',$7,$8,$9,$10) RETURNING id`,
              [tenantId, oid, it.id, it.name, price, qty, taker, created, sentAt, new Date(sentAt.getTime() + (8 + rand() * 12) * 60000)])).rows[0].id;
            sub += price * qty;
            for (const [iname, q] of it.recipe) {
              await mv(b.id, ing.get(iname)!, -q * qty, 'consumption', taker, sentAt, `سفارش ${seq}`, lid, { orderId: oid, orderNumber: seq, itemName: it.name, variantName: '', addons: [], units: qty, parts: { base: q * qty, size: 0, addon: 0 } });
              total.set(b.id + iname, (total.get(b.id + iname) ?? 0) + q * qty);
            }
          }
          // how the guest paid: mostly card, a third cash, a few split or other; some leave a tip (kept apart from sales)
          const net = sub - Math.floor((sub * pct) / 100);
          if (net > 0) {
            // a separate hash instead of rand(): the demo's orders, stock and waste stay exactly what they were before payments existed
            const h = (n: number) => ((Math.imul(seq * 7919 + n * 104729, 2654435761) >>> 0) % 10000) / 10000;
            const r = h(1), tip = h(2) < 0.12 ? Math.round((net * (0.05 + h(3) * 0.05)) / 1000) * 1000 : 0;
            const parts: [string, number][] = r < 0.55 ? [['card', net]] : r < 0.9 ? [['cash', net]] : r < 0.97 ? [['cash', Math.floor(net / 2)], ['card', net - Math.floor(net / 2)]] : [['other', net]];
            for (const [m, a] of parts) if (a > 0) await c.query('INSERT INTO payments (tenant_id, branch_id, order_id, method, amount, tip, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [tenantId, b.id, oid, m, a, m === 'card' ? tip : 0, who, orow.closed_at]);
          }
          void kitchen;
        }
        if (rand() < 0.35) { // some waste / count corrections for realism
          const [wn] = INGREDIENTS[Math.floor(rand() * INGREDIENTS.length)];
          await mv(b.id, ing.get(wn)!, -(wn.includes('تخم') ? 2 : 150), 'waste', kitchen, new Date(day.setHours(23, 10)), rand() < 0.5 ? 'خراب‌شدن' : 'ریخته‌شدن');
        }
      }
      await c.query('UPDATE branches SET order_seq = $2 WHERE id = $1', [b.id, seq]);
    }

    // this morning's delivery (branch 1 skipped saffron & milk: they will show as low stock)
    await topUp(branches[0].id, new Date(new Date().setHours(8, 10)), ['زعفران', 'شیر']);
    if (branches[1]) await topUp(branches[1].id, new Date(new Date().setHours(8, 20)), []);
    // End-of-week stock count at branch 1: system says plenty, the shelf says otherwise (this is what the ledger is for).
    const countAt = new Date(now - 3600000 * 2);
    for (const [name, frac, why] of [['زعفران', 0.3, 'شمارش: کمتر از سیستم'], ['شیر', 0.45, 'شمارش آخر هفته'], ['برنج ایرانی', 0.92, 'شمارش آخر هفته']] as [string, number, string][]) {
      const ingId = ing.get(name)!, par = INGREDIENTS.find((i) => i[0] === name)![2];
      const cur = bal.get(branches[0].id + ingId) ?? 0;
      await mv(branches[0].id, ingId, par * frac - cur, 'adjustment', users.storekeeper, countAt, why);
    }
    // live service right now at branch 1: a few open tables in different states
    const b0 = branches[0];
    const live = async (table: string, specs: [string, number, string][], by: string, guest = '', note = '') => {
      const num = (await c.query('UPDATE branches SET order_seq = order_seq + 1 WHERE id = $1 RETURNING order_seq', [b0.id])).rows[0].order_seq;
      const oid = (await c.query(`INSERT INTO orders (tenant_id, branch_id, number, table_label, status, created_by, created_at, customer_name, customer_phone) VALUES ($1,$2,$3,$4,'open',$5,now() - interval '14 minutes',$6,$7) RETURNING id`,
        [tenantId, b0.id, num, table, by, guest, guest ? '09121234567' : ''])).rows[0].id;
      for (const [iname, qty, status] of specs) {
        const it = items.find((i) => i.name === iname)!;
        const lid = (await c.query(
          `INSERT INTO order_items (tenant_id, order_id, menu_item_id, name_snapshot, price_snapshot, qty, note, status, created_by, sent_at, ready_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $8 <> 'new' THEN now() - interval '10 minutes' END, CASE WHEN $8 = 'ready' THEN now() - interval '2 minutes' END) RETURNING id`,
          [tenantId, oid, it.id, it.name, it.price, qty, iname === 'چلوکباب کوبیده' ? 'بدون پیاز' : note, status, by])).rows[0].id;
        if (status !== 'new') for (const [ing_, q] of it.recipe) await mv(b0.id, ing.get(ing_)!, -q * qty, 'consumption', by, new Date(), `سفارش ${num}`, lid, { orderId: oid, orderNumber: num, itemName: it.name, variantName: '', addons: [], units: qty, parts: { base: q * qty, size: 0, addon: 0 } });
      }
    };
    await live('۴', [['چلوکباب کوبیده', 2, 'preparing'], ['دوغ', 2, 'ready'], ['سالاد شیرازی', 1, 'ready']], users.waiter, 'خانم کیانی');
    await live('۷', [['جوجه‌کباب', 1, 'sent'], ['زرشک‌پلو با مرغ', 1, 'sent'], ['نوشابه', 2, 'new']], users.waiterB);
    await live('۱۲', [['لاته', 2, 'ready'], ['کیک شکلاتی', 1, 'new']], users.cashier);

    return { tenantId, branches, users, items: items.map((i) => ({ id: i.id, name: i.name })), ingredients: Object.fromEntries(ing) };
  });
}

const GUESTS = ['آقای رضایی', 'خانم کیانی', 'دکتر موسوی', 'مهندس احمدی', 'خانم صالحی', 'آقای نوری', 'خانم رحیمی', 'آقای فرهادی', 'خانم عباسی', 'آقای کاظمی'];

export async function seedPlatformAdmins(ownerUrl: string, password: string) {
  const owner = new PgPool({ connectionString: ownerUrl });
  try {
    const hash = hashPassword(password);
    for (const [u, name, role] of [['admin', 'مدیر پلتفرم', 'platform_owner'], ['support', 'پشتیبان پلتفرم', 'support']]) {
      await owner.query(`INSERT INTO platform.admins (username, display_name, password_hash, role_id)
        SELECT $1, $2, $3, id FROM platform.admin_roles WHERE key = $4 ON CONFLICT DO NOTHING`, [u, name, hash, role]);
    }
  } finally { await owner.end(); }
}

async function main() {
  const cfg = loadConfig();
  const pool = new PgPool({ connectionString: cfg.DATABASE_URL });
  const known = (await pool.query("SELECT 1 FROM auth_lookup_account('owner')")).rowCount;
  // platform operators are seeded independently of the demo restaurants (idempotent). PLATFORM_ADMIN_PASSWORD should be set on any
  // real deployment; it falls back to the demo password only so the public demo works out of the box.
  await seedPlatformAdmins(cfg.MIGRATE_DATABASE_URL ?? cfg.DATABASE_URL, process.env.PLATFORM_ADMIN_PASSWORD || process.env.DEMO_PASSWORD || 'narenj-demo');
  if (known) { console.log('demo data already present, skipping'); await pool.end(); return; }
  const password = process.env.DEMO_PASSWORD ?? 'narenj-demo';
  const rNarenj = await seedRestaurant(pool, { name: 'رستوران نارنج', prefix: '', branches: ['ولیعصر', 'سعادت‌آباد'], password, days: 21, seed: 1405,
    qrTokens: ['narenj-valiasr-demo-menu', 'narenj-saadatabad-demo-menu'], branding: { template: 'noir', accent: '#d4af69', logo: 'logo-narenj.png', tagline: 'طعم اصیل ایرانی در دل شهر' } });
  const rAram = await seedRestaurant(pool, { name: 'کافه آرام', prefix: 'aram_', branches: ['مرکزی'], password, days: 10, seed: 77,
    qrTokens: ['aram-markazi-demo-menu-01'], branding: { template: 'ivory', accent: '#8a5a44', logo: 'logo-aram.png', tagline: 'قهوه، شیرینی و آرامش' } });
  // one PERSON in two restaurants with different roles (the multi-restaurant model, visible in the demo): branch manager of Narenj's second branch, owner of Aram
  const [narenj, aram] = [rNarenj.tenantId, rAram.tenantId];
  const accountId = (await pool.query('SELECT identity.account_create($1, $2, false) AS id', ['partner', hashPassword(password)])).rows[0].id as string;
  for (const [tid, role, branchName] of [[narenj, 'branch_manager', 'سعادت‌آباد'], [aram, 'owner', null]] as [string, string, string | null][]) {
    await inTenant(pool, tid, async (c) => {
      const uid = (await c.query('INSERT INTO users (tenant_id, account_id, display_name) VALUES ($1,$2,$3) RETURNING id', [tid, accountId, 'سامان شریفی (شریک)'])).rows[0].id;
      const branch = branchName ? (await c.query('SELECT id FROM branches WHERE name = $1', [branchName])).rows[0].id : null;
      await c.query('INSERT INTO user_roles (tenant_id, user_id, role_id, branch_id) SELECT $1, $2, id, $3 FROM roles WHERE key = $4', [tid, uid, branch, role]);
    });
  }
  console.log('seeded demo restaurants');

  await pool.end();
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
