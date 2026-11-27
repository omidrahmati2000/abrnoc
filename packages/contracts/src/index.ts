/** Types and Persian labels shared by the API's responses and both Next.js apps. */
export type LineStatus = 'new' | 'sent' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type OrderPhase = 'empty' | 'draft' | 'sent' | 'preparing' | 'ready' | 'served' | 'closed' | 'cancelled';
export type LineAction = 'send' | 'prepare' | 'ready' | 'serve' | 'back' | 'cancel';
export type Unit = 'g' | 'ml' | 'pcs';

export interface Branch { id: string; name: string; qr_token: string }
/** A role held at one branch, or at every branch (branchId null). A person may hold several, in several branches, in several restaurants. */
export interface Assignment { roleKey: string; roleName: string; branchId: string | null; permissions: string[] }
export interface Me {
  user: { id: string; displayName: string; role: string; roleName: string; permissions: string[]; username: string; branchId: string | null;
          mustChangePassword: boolean; assignments: Assignment[]; allBranches: boolean };
  restaurant: string;
  branches: Branch[];
  memberships: { userId: string; tenantId: string; name: string; current: boolean }[];
  invitations: { userId: string; name: string }[];
}
/** Permissions in force at a branch: the union of the roles assigned there or everywhere (mirrors the server). */
export const permissionsAt = (assignments: Assignment[], branchId: string | null): string[] =>
  [...new Set(assignments.filter((a) => a.branchId === null || a.branchId === branchId).flatMap((a) => a.permissions))];
export interface AppNotification { id: string; rule: string; severity: 'info' | 'warn' | 'critical'; title: string; body: string; ref: Record<string, unknown>; at: string; read: boolean; branch: string | null }
export interface AlertParam { name: string; label: string; unit: string; min: number; max: number; default: number; displayScale?: number; example?: string }
export interface AlertRule {
  branchId: string | null; branch: string | null; enabled: boolean; params: Record<string, number>; repeatHours: number; channels: ('inbox' | 'webhook')[];
  recipients: { kind: 'role' | 'user'; id: string }[];
}
export interface AlertType { key: string; title: string; description: string; severity: 'info' | 'warn' | 'critical'; stateful: boolean; params: AlertParam[]; rules: AlertRule[] }
export interface AlertChannel { id: string; kind: 'webhook'; label: string; url: string; enabled: boolean; minSeverity: 'info' | 'warn' | 'critical' }
export type AttrType = 'text' | 'number' | 'boolean' | 'select' | 'multiselect';
export interface AttrOption { value: string; label: string }
export interface AttrDef { id: string; key: string; label: string; type: AttrType; unit: string; options: AttrOption[]; customerVisible: boolean; active: boolean; sort: number }
export type AttrValue = string | number | boolean | string[];
export interface BranchOverview { branchId: string; name: string; orders: number; net: number; discounts: number; avgTicket: number; cancelled: number; stockOut: number; stockLow: number; openAlerts: number; counted: { today: boolean; yesterday: boolean } }
export interface Overview { days: number; branches: BranchOverview[]; totals: { orders: number; net: number; discounts: number; cancelled: number; stockOut: number; stockLow: number; openAlerts: number } }
export interface LineAddon { id: string; name: string; price: number; qty: number }
export interface OrderLine {
  id: string; orderId: string; menuItemId: string; name: string; price: number; qty: number; note: string; variantName: string; addons: LineAddon[];
  status: LineStatus; version: number; createdAt: string; sentAt: string | null; readyAt: string | null;
  /** Only on this device so far (offline queue): not yet accepted by the server. */
  pending?: boolean; pendingState?: 'queued' | 'failed';
  /** Estimated minutes given when it was sent, and the time it should be ready (only while it is being cooked). */
  estimatedMin?: number | null; etaAt?: string | null;
}
export interface Order {
  id: string; number: number; branchId: string; tableLabel: string; service: 'dine_in' | 'takeaway'; customerName: string; customerPhone?: string;
  status: 'open' | 'closed' | 'cancelled'; discountPercent: number; version: number; createdAt: string; closedAt: string | null;
  subtotal: number; discount: number; total: number; phase: OrderPhase; lines: OrderLine[]; createdByName: string | null; closedByName: string | null; payments?: Payment[];
  /** Work for this order still waiting on this device (offline queue). */
  queued?: { lines: number; send: boolean; failed: boolean; error?: string };
  /** When the slowest line still cooking should be ready. */
  etaAt?: string | null;
}
export type PayMethod = 'cash' | 'card' | 'other';
export const PAY_LABEL: Record<PayMethod | 'legacy', string> = { cash: 'نقد', card: 'کارت', other: 'سایر', legacy: 'ثبت‌نشده (قدیمی)' };
export interface Payment { id: string; method: PayMethod | 'legacy'; amount: number; tip: number; at: string }
export type PaidByMethod = Record<PayMethod | 'legacy', number>;
export interface CashCountRow { userId: string; name: string; scope: 'mine' | 'branch'; cash: number | null; card: number | null; note: string; at: string; expected: { cash: number; card: number }; diff: { cash: number | null; card: number | null } }
export interface DayClose {
  day: string; scope: 'branch' | 'mine'; orders: number; gross: number; discounts: number; net: number; paid: PaidByMethod; tips: number; difference: number;
  cashiers: { userId: string; name: string; orders: number; gross: number; discounts: number; net: number; paid: PaidByMethod; tips: number }[];
  counts: CashCountRow[];
}
export type OrderSummary = Omit<Order, 'lines'> & { lineCount: number };
export interface KitchenLine extends OrderLine { orderNumber: number; tableLabel: string; service: string; customerName: string }
export interface MenuItem {
  id: string; categoryId: string; name: string; description: string; basePrice: number; price: number;
  branchPrice: number | null; active: boolean; available: boolean;
  imageId: string | null; showDetails: boolean; details: ItemDetails; prepMinutes: number | null; attributes: Record<string, AttrValue>;
  variants: Variant[]; addons: Addon[];
}
export interface Variant { id: string; name: string; priceDelta: number; recipeFactor: number; isDefault: boolean }
export interface Addon { id: string; name: string; price: number; maxQty: number }
export interface MenuData { categories: { id: string; name: string }[]; items: MenuItem[] }
export interface StockRow { id: string; name: string; unit: Unit; parLevel: number; balance: number; low: boolean; negative: boolean; lastAt: string | null }
export interface StockInsights {
  ingredient: { id: string; name: string; unit: Unit; parLevel: number; active: boolean; balance: number };
  days: number;
  totals: { consumed: number; received: number; wasted: number; adjusted: number; avgDaily: number; daysLeft: number | null; wastePct: number };
  daily: { day: string; consumed: number; received: number; wasted: number; adjusted: number }[];
  byItem: { item: string; variant: string; used: number; units: number; orders: number }[];
  byPart: { base: number; size: number; addon: number };
  orders: { id: string; kind: 'consumption' | 'reversal'; used: number; at: string; by: string; orderNumber: number | null; item: string | null; variant: string; addons: string[]; units: number | null; parts: { base: number; size: number; addon: number } | null; label: string }[];
  other: { id: string; kind: string; delta: number; at: string; by: string; reason: string }[];
}
export interface StockMovement { id: string; kind: string; delta: number; reason: string; at: string; ingredient: string; unit: Unit; by: string }
export interface ApiError { code: string; message: string; [k: string]: unknown }

export const LINE_LABEL: Record<LineStatus, string> = { new: 'ثبت‌شده', sent: 'ارسال‌شده', preparing: 'در حال آماده‌سازی', ready: 'آماده', served: 'تحویل شد', cancelled: 'لغو' };
export const PHASE_LABEL: Record<OrderPhase, string> = {
  empty: 'خالی', draft: 'در حال ثبت', sent: 'ارسال به آشپزخانه', preparing: 'در حال آماده‌سازی', ready: 'آماده تحویل', served: 'تحویل شد؛ آمادهٔ بستن', closed: 'بسته‌شده', cancelled: 'لغوشده',
};
export const UNIT_LABEL: Record<Unit, string> = { g: 'گرم', ml: 'میلی‌لیتر', pcs: 'عدد' };
export const MOVEMENT_LABEL: Record<string, string> = { receipt: 'ورود کالا', consumption: 'مصرف سفارش', waste: 'ضایعات', adjustment: 'اصلاح شمارش', reversal: 'برگشت مصرف' };

const nf = new Intl.NumberFormat('fa-IR');
/** Money is stored as integer Toman everywhere; this is the only place it is formatted. */
export const formatToman = (n: number) => `${nf.format(n)} تومان`;
export const formatNumber = (n: number, digits = 0) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(n);
export const formatTime = (iso: string) => new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }).format(new Date(iso));
export const formatDate = (iso: string) => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium', timeZone: 'Asia/Tehran' }).format(new Date(iso));
export const formatDateTime = (iso: string) => `${formatDate(iso)}، ${formatTime(iso)}`;
/** Compact LTR-safe day label for chart axes, e.g. ۸/۲۱ (Jalali month/day). */
export const formatDay = (iso: string) => {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Tehran' }).formatToParts(new Date(iso + 'T12:00:00+03:30'));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('month')}/${g('day')}`;
};



export interface StaffUser { id: string; username: string; displayName: string; roleId: string; role: string; roleName: string; branchId: string | null; active: boolean; createdAt: string;
  invited?: boolean; assignments?: { roleId: string; role: string; roleName: string; branchId: string | null }[] }
export interface RoleInfo { id: string; key: string; name: string; description: string; isSystem: boolean; requiresBranch: boolean; locked: boolean; users: number; permissions: string[] }
export interface PermissionInfo { code: string; module: string; description: string }

export interface StaffReportRow { userId: string; name: string; orders: number; revenue: number; avgTicket: number; discounts: number; cancels: number }
export interface MyReport { daily: { day: string; orders: number; revenue: number; discounts: number }[]; totals: { orders: number; revenue: number; avgTicket: number; discounts: number; cancels: number } }

export type Allergen = 'gluten' | 'dairy' | 'nuts' | 'egg' | 'fish' | 'soy' | 'sesame';
export type ItemTag = 'spicy' | 'vegetarian' | 'vegan' | 'chef' | 'new' | 'popular' | 'gluten_free';
export interface ItemDetails { long?: string; ingredients?: string[]; ingredientsMode?: 'manual' | 'recipe'; allergens?: Allergen[]; calories?: number; prepMin?: number; portion?: string; tags?: ItemTag[] }
export const ALLERGEN_LABEL: Record<Allergen, string> = { gluten: 'گلوتن', dairy: 'لبنیات', nuts: 'آجیل و مغزها', egg: 'تخم‌مرغ', fish: 'ماهی', soy: 'سویا', sesame: 'کنجد' };
export const TAG_LABEL: Record<ItemTag, string> = { spicy: 'تند', vegetarian: 'گیاهی', vegan: 'وگان', chef: 'پیشنهاد سرآشپز', new: 'جدید', popular: 'محبوب', gluten_free: 'بدون گلوتن' };

export type MenuTemplate = 'noir' | 'ivory';
export interface Branding { template: MenuTemplate; accent: string; logoId: string | null; tagline: string; showImages: boolean }
export interface PublicMenu {
  restaurant: string; branch: string;
  branding: { template: MenuTemplate; accent: string; logo: string | null; tagline: string; showImages: boolean };
  categories: { id: string; name: string; items: { id: string; name: string; description: string; price: number; available: boolean; image: string | null; showDetails: boolean; details: ItemDetails | null; attributes?: Record<string, AttrValue>; variants: { id: string; name: string; price: number; isDefault: boolean }[]; addons: { id: string; name: string; price: number }[] }[] }[];
  /** The attributes this restaurant chose to show customers (labels, units, options), so the page can print the values. */
  attributeDefs?: { key: string; label: string; type: AttrType; unit: string; options: AttrOption[] }[];
}
