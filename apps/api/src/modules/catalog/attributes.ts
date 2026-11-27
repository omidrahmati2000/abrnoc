import { z } from 'zod';

/**
 * Restaurant-defined attributes of menu items (see migration 029). A definition says what an attribute IS (key, label, type, unit, options);
 * a value is checked against it every time an item is saved, so the stored JSON is always clean.
 */
export type AttrType = 'text' | 'number' | 'boolean' | 'select' | 'multiselect';
export interface AttrOption { value: string; label: string }
export interface AttrDef { id: string; key: string; label: string; type: AttrType; unit: string; options: AttrOption[]; customerVisible: boolean; active: boolean; sort: number }

const Option = z.object({ value: z.string().regex(/^[a-z0-9_]{1,30}$/, 'گزینه: حرف لاتین کوچک، عدد یا _'), label: z.string().trim().min(1).max(40) });
const options = z.array(Option).max(40).refine((o) => new Set(o.map((x) => x.value)).size === o.length, { message: 'duplicate option' });
export const NewAttr = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'کلید: حرف لاتین کوچک، عدد یا _ (۲ تا ۳۰ نویسه)'),
  label: z.string().trim().min(1).max(40), type: z.enum(['text', 'number', 'boolean', 'select', 'multiselect']),
  unit: z.string().trim().max(12).default(''), options: options.default([]), customerVisible: z.boolean().default(true), sort: z.number().int().min(0).max(1000).default(0),
}).refine((b) => (b.type === 'select' || b.type === 'multiselect') ? b.options.length > 0 : b.options.length === 0, { message: 'options only for select / multiselect (and required there)' });
export const PatchAttr = z.object({
  label: z.string().trim().min(1).max(40).optional(), unit: z.string().trim().max(12).optional(), options: options.optional(),
  customerVisible: z.boolean().optional(), active: z.boolean().optional(), sort: z.number().int().min(0).max(1000).optional(),
});

/** Ready-made definitions an owner can add with one click; they are just ordinary definitions afterwards. */
export const PRESETS: Omit<AttrDef, 'id' | 'active' | 'sort'>[] = [
  { key: 'spice_level', label: 'میزان تندی', type: 'select', unit: '', customerVisible: true, options: [{ value: 'mild', label: 'ملایم' }, { value: 'medium', label: 'متوسط' }, { value: 'hot', label: 'تند' }] },
  { key: 'halal', label: 'حلال', type: 'boolean', unit: '', customerVisible: true, options: [] },
  { key: 'vegan', label: 'گیاهی (وگان)', type: 'boolean', unit: '', customerVisible: true, options: [] },
  { key: 'served', label: 'سرو', type: 'select', unit: '', customerVisible: true, options: [{ value: 'hot', label: 'گرم' }, { value: 'cold', label: 'سرد' }, { value: 'room', label: 'معمولی' }] },
  { key: 'caffeine_mg', label: 'کافئین', type: 'number', unit: 'mg', customerVisible: true, options: [] },
  { key: 'protein_g', label: 'پروتئین', type: 'number', unit: 'g', customerVisible: true, options: [] },
  { key: 'weight_g', label: 'وزن', type: 'number', unit: 'g', customerVisible: true, options: [] },
  { key: 'chef_note', label: 'یادداشت سرآشپز', type: 'text', unit: '', customerVisible: true, options: [] },
  { key: 'kitchen_note', label: 'یادداشت داخلی آشپزخانه', type: 'text', unit: '', customerVisible: false, options: [] },
  { key: 'house_tags', label: 'برچسب‌های ما', type: 'multiselect', unit: '', customerVisible: true, options: [{ value: 'signature', label: 'ویژهٔ ما' }, { value: 'seasonal', label: 'فصلی' }, { value: 'family', label: 'خانوادگی' }] },
];

/** Check item values against the definitions. Unknown or switched-off keys, wrong types and options that do not exist are refused; empty values are dropped. */
export function cleanAttributes(defs: AttrDef[], input: Record<string, unknown>): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const out: Record<string, unknown> = {};
  const by = new Map(defs.filter((d) => d.active).map((d) => [d.key, d]));
  for (const [k, v] of Object.entries(input)) {
    const d = by.get(k);
    if (!d) return { ok: false, error: `ویژگی «${k}» تعریف نشده یا غیرفعال است` };
    if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    const bad = (m: string) => ({ ok: false as const, error: `«${d.label}»: ${m}` });
    if (d.type === 'text') { if (typeof v !== 'string' || v.length > 200) return bad('متن تا ۲۰۰ نویسه'); out[k] = v.trim(); }
    else if (d.type === 'number') { if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e9) return bad('عدد نامعتبر'); out[k] = v; }
    else if (d.type === 'boolean') { if (typeof v !== 'boolean') return bad('بله/خیر'); out[k] = v; }
    else if (d.type === 'select') { if (typeof v !== 'string' || !d.options.some((o) => o.value === v)) return bad('گزینهٔ نامعتبر'); out[k] = v; }
    else { if (!Array.isArray(v) || v.length > 20 || v.some((x) => typeof x !== 'string' || !d.options.some((o) => o.value === x))) return bad('گزینه‌های نامعتبر'); out[k] = [...new Set(v as string[])]; }
  }
  return { ok: true, value: out };
}
