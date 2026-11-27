import { z } from 'zod';

/**
 * The kinds of alert a restaurant can switch on. Each has a stable key (stored in alert_rules.key), a severity, whether it is a STATE (one alert
 * per shortage, reminders, closed when fixed) or an EVENT (one alert each time), and the parameters the owner may tune. New kinds are added here
 * and in the evaluator; nothing else in the system changes.
 */
/** `displayScale`: the screen shows the stored number times this (a stored 0.5 is shown as 50 %). `example` is a plain-words case that explains the setting. */
export interface ParamDef { name: string; label: string; unit: string; min: number; max: number; default: number; displayScale?: number; example?: string }
export interface RuleType { key: string; title: string; description: string; severity: 'info' | 'warn' | 'critical'; stateful: boolean; params: ParamDef[] }

export const RULE_TYPES: RuleType[] = [
  { key: 'stock.low', title: 'کمبود موجودی', description: 'موجودی یک ماده از «حد سفارش» پایین‌تر رفت؛ وقت تهیهٔ دستی است.', severity: 'warn', stateful: true,
    params: [{ name: 'parFraction', label: 'هشدار بده وقتی موجودی به این درصدِ «حد سفارش» رسید یا کمتر شد', unit: '٪ از حد سفارش', min: 0.1, max: 3, default: 1, displayScale: 100,
      example: 'مثال: حد سفارش شیر ۱٬۰۰۰ میلی‌لیتر است. با ۱۰۰٪ وقتی موجودی ۱٬۰۰۰ یا کمتر شد هشدار می‌آید؛ با ۵۰٪ فقط وقتی ۵۰۰ یا کمتر شد. «حد سفارش» هر ماده را در بخش انبار تعیین می‌کنید.' }] },
  { key: 'stock.out', title: 'تمام‌شدن موجودی', description: 'موجودی یک ماده به صفر یا کمتر رسید.', severity: 'critical', stateful: true, params: [] },
  { key: 'stock.count', title: 'اختلاف شمارش با سیستم', description: 'شمارش روی قفسه با موجودی سیستم اختلاف قابل‌توجه دارد (احتمال گم‌شدن یا خطای ثبت).', severity: 'warn', stateful: false,
    params: [{ name: 'percent', label: 'هشدار بده وقتی شمارش قفسه با عدد سیستم بیشتر از این درصد فرق داشت', unit: '٪ از موجودی سیستم', min: 1, max: 100, default: 10,
      example: 'مثال: سیستم می‌گوید ۱٬۰۰۰ گرم برنج هست و انباردار ۸۰۰ گرم شمرد (۲۰٪ کمتر). با ۱۰٪ هشدار می‌آید.' }] },
  { key: 'stock.waste', title: 'ضایعات زیاد', description: 'یک ثبت ضایعات بزرگ بود.', severity: 'warn', stateful: false,
    params: [{ name: 'percentOfPar', label: 'هشدار بده وقتی یک ثبت ضایعات از این درصدِ «حد سفارش» بیشتر بود', unit: '٪ از حد سفارش', min: 1, max: 500, default: 25,
      example: 'مثال: حد سفارش شیر ۱٬۰۰۰ میلی‌لیتر است و ۳۰۰ میلی‌لیتر دور ریخته شد (۳۰٪). با ۲۵٪ هشدار می‌آید.' }] },
  { key: 'order.cancel_started', title: 'لغو بعد از شروع پخت', description: 'قلمی که پخته می‌شد یا آماده بود لغو شد (مواد ضایعات می‌شود).', severity: 'warn', stateful: false, params: [] },
  { key: 'order.big_discount', title: 'تخفیف بزرگ', description: 'روی یک صورتحساب تخفیف بالا اعمال شد.', severity: 'info', stateful: false,
    params: [{ name: 'percent', label: 'هشدار بده وقتی تخفیف این درصد یا بیشتر بود', unit: '٪ تخفیف', min: 1, max: 100, default: 10,
      example: 'مثال: با ۱۰٪، هر تخفیف ۱۰٪ یا بالاتر به افرادی که انتخاب کرده‌اید خبر می‌دهد و تخفیف‌های کوچک‌تر ساکت می‌مانند.' }] },
  { key: 'order.force_close', title: 'بستن با اقلام آماده‌نشده', description: 'صورتحسابی بسته شد که همهٔ اقلامش از آشپزخانه خارج نشده بود.', severity: 'warn', stateful: false, params: [] },
  { key: 'cash.mismatch', title: 'اختلاف صندوق', description: 'شمارش نقد یا کارت‌خوان با ثبت سیستم نمی‌خواند.', severity: 'critical', stateful: false,
    params: [{ name: 'tolerance', label: 'هشدار بده وقتی اختلاف شمارش صندوق از این مبلغ بیشتر بود', unit: 'تومان', min: 0, max: 100_000_000, default: 5000,
      example: 'مثال: با ۵٬۰۰۰ تومان، اختلاف‌های کوچک‌تر از آن نادیده گرفته می‌شود.' }] },
];
export const RULE_BY_KEY = new Map(RULE_TYPES.map((r) => [r.key, r]));

/** Validate and complete a rule's parameters: unknown names are dropped, missing ones get the default, numbers are clamped to the allowed range. */
export function cleanParams(type: RuleType, input: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of type.params) {
    const v = Number(input?.[d.name] ?? d.default);
    out[d.name] = Number.isFinite(v) ? Math.min(d.max, Math.max(d.min, v)) : d.default;
  }
  return out;
}

export const RuleBody = z.object({
  branchId: z.uuid().nullable().default(null),
  enabled: z.boolean(),
  params: z.record(z.string(), z.number()).default({}),
  repeatHours: z.number().int().min(0).max(720),
  channels: z.array(z.enum(['inbox', 'webhook'])).min(1).max(2),
  recipients: z.array(z.object({ kind: z.enum(['role', 'user']), id: z.uuid() })).max(40),
});

export type NotifyEvent =
  | { type: 'stock.level'; branchId: string; items: { id: string; name: string; unit: string; balance: number; par: number }[] }
  | { type: 'stock.count'; branchId: string; ingredient: { id: string; name: string; unit: string }; before: number; after: number; by: string }
  | { type: 'stock.waste'; branchId: string; ingredient: { id: string; name: string; unit: string }; qty: number; par: number; by: string; reason: string }
  | { type: 'order.cancel_started'; branchId: string; orderNumber: number; item: string; by: string; reason?: string }
  | { type: 'order.discount'; branchId: string; orderNumber: number; percent: number; by: string }
  | { type: 'order.force_close'; branchId: string; orderNumber: number; by: string }
  | { type: 'cash.count'; branchId: string; day: string; diffCash: number | null; diffCard: number | null; by: string };
