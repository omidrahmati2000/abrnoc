import { z } from 'zod';
import { isRealDay } from '../../platform/http/dates';

/** Iranian mobile in any common spelling -> 09xxxxxxxxx ('' clears it). Persian/Arabic digits, spaces, dashes, +98/0098/98 prefixes accepted. */
export const phoneSchema = z.string().trim().max(24).transform((v, ctx) => {
  const d = v.replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[\s\-()]/g, '');
  if (d === '') return '';
  const m = /^(?:\+98|0098|98|0)?(9\d{9})$/.exec(d);
  if (!m) { ctx.addIssue({ code: 'custom', message: 'شمارهٔ موبایل معتبر نیست (مثال: ۰۹۱۲۳۴۵۶۷۸۹)' }); return z.NEVER; }
  return '0' + m[1];
});
const customerName = z.string().trim().max(60);
const clientKey = z.string().min(8).max(64).optional();
export const CreateOrderDto = z.object({
  tableLabel: z.string().trim().max(20).default(''),
  service: z.enum(['dine_in', 'takeaway']).default('dine_in'),
  customerName: customerName.default(''),
  customerPhone: phoneSchema.default(''),
  clientKey,
});
export const CustomerDto = z.object({ customerName: customerName.optional(), customerPhone: phoneSchema.optional() })
  .refine((v) => v.customerName !== undefined || v.customerPhone !== undefined, { message: 'چیزی برای ثبت نیست' });
export const AddLineDto = z.object({
  menuItemId: z.uuid(),
  variantId: z.uuid().optional(),
  addons: z.array(z.object({ id: z.uuid(), qty: z.number().int().min(1).max(10).default(1) })).max(12).default([]),
  qty: z.number().int().min(1).max(99).default(1),
  note: z.string().trim().max(120).default(''),
  clientKey,
});
export const UpdateLineDto = z.object({
  qty: z.number().int().min(1).max(99).optional(),
  note: z.string().trim().max(120).optional(),
  expectedVersion: z.number().int().min(1),
});
export const TransitionDto = z.object({
  action: z.enum(['send', 'prepare', 'ready', 'serve', 'back', 'cancel']),
  reason: z.string().trim().max(200).optional(),
});
export const DiscountDto = z.object({
  percent: z.number().int().min(0).max(100),
  expectedVersion: z.number().int().min(1),
});
const Method = z.enum(['cash', 'card', 'other']);
/** End-of-day count of the drawer and of the card terminal's own total (either one, or both). */
export const CashCountDto = z.object({
  day: z.string().refine(isRealDay, 'not a real day'), cash: z.number().int().min(0).max(1_000_000_000).optional(), card: z.number().int().min(0).max(1_000_000_000).optional(),
  note: z.string().trim().max(200).default(''),
}).refine((b) => b.cash !== undefined || b.card !== undefined, { message: 'cash or card' });
/** One tap: `method` pays the whole bill. Split bill: `payments` (amounts must add up to the total). Tips are extra and never counted as sales. */
export const CloseDto = z.object({
  expectedTotal: z.number().int().min(0), force: z.boolean().default(false),
  method: Method.optional(), tip: z.number().int().min(0).max(1_000_000_000).default(0),
  payments: z.array(z.object({ method: Method, amount: z.number().int().min(1).max(1_000_000_000), tip: z.number().int().min(0).max(1_000_000_000).default(0) })).min(1).max(6).optional(),
}).refine((b) => !(b.method && b.payments), { message: 'method or payments, not both' });
export const CancelOrderDto = z.object({ reason: z.string().trim().min(2).max(200) });
export const ListQueryDto = z.object({
  status: z.enum(['open', 'closed', 'all']).default('open'),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  // history filters (all optional): table / order number / guest name, Tehran calendar days, and a keyset cursor for "load more"
  q: z.string().trim().max(40).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  beforeId: z.uuid().optional(),
});
export const IdParam = z.object({ id: z.uuid() });
