'use client';
/**
 * Offline queue for the floor: taking an order must keep working when the wifi drops.
 *
 * What is queued (money-free, reversible steps only): create an order, add a line, send to the kitchen.
 * What is NOT (closing a bill, payment, discount, cancelling, editing lines the server already has): those need the real, current state and are refused
 * while offline, on purpose.
 *
 * How it stays correct:
 *  - Every action gets its own idempotency key (the op key) BEFORE the first request and keeps it for every retry, so a lost answer can never
 *    create a second order or a second line: the server returns what it already stored (see apps/api orders.service: client_key unique indexes).
 *  - Ops are stored on the device per user (localStorage) and replayed strictly in order. A transient failure (no network, 5xx, 429, 401) stops the
 *    replay and keeps everything; a permanent one (4xx) marks that op "failed" and holds later ops of the SAME order, so a send never runs while a
 *    line of that order was rejected. Other orders carry on.
 *  - An order created offline has a local id (`local-<key>`) until the server answers; later ops refer to it and are rewritten through `map`.
 * The server prices lines; the price shown for a queued line is a preview and may change when it is finally sent.
 */
import { useSyncExternalStore } from 'react';
import type { Order, OrderLine, OrderSummary } from '@narenj/contracts';
import { api, HttpError, net, newKey } from './api';

export interface AddLineBody { menuItemId: string; qty: number; note: string; variantId?: string; addons: { id: string; qty: number }[] }
export interface LinePreview { name: string; price: number; variantName: string; addons: { id: string; name: string; price: number; qty: number }[] }
export type OpData =
  | { t: 'createOrder'; localId: string; body: { tableLabel: string; service: 'dine_in' | 'takeaway'; customerName: string; customerPhone: string } }
  | { t: 'addLine'; order: string; body: AddLineBody; preview: LinePreview }
  | { t: 'send'; order: string };
export type Op = OpData & { key: string; userId: string; branchId: string; at: string; state: 'queued' | 'failed'; error?: string };

interface Persist { ops: Op[]; map: Record<string, string> }
export interface QueueSnap { ops: Op[]; map: Record<string, string>; online: boolean; flushing: boolean; queued: number; failed: number }

const EMPTY: QueueSnap = { ops: [], map: {}, online: true, flushing: false, queued: 0, failed: 0 };
let user: string | null = null;
let data: Persist = { ops: [], map: {} };
let snap: QueueSnap = EMPTY;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();
const awaited = new Set<string>();                                   // ops a screen is waiting on right now (they report their own errors)
const results = new Map<string, { ok: true; data: unknown } | { ok: false; err: HttpError }>();
let onSynced: () => void = () => undefined;
let onNotice: (message: string, tone: 'info' | 'warn') => void = () => undefined;
export const bridge = (h: { synced?: () => void; notice?: (m: string, tone: 'info' | 'warn') => void }) => { if (h.synced) onSynced = h.synced; if (h.notice) onNotice = h.notice; };

const store = () => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const qkey = () => `nc:q:${user}`;
function save() { try { store()?.setItem(qkey(), JSON.stringify(data)); } catch { /* storage full or blocked: the queue still works until reload */ } }
function load() {
  data = { ops: [], map: {} };
  try { const raw = store()?.getItem(qkey()); if (raw) { const p = JSON.parse(raw) as Persist; data = { ops: Array.isArray(p.ops) ? p.ops : [], map: p.map ?? {} }; } } catch { /* corrupt entry: start clean */ }
}
function emit() {
  const mine = [...data.ops];                                    // new array identity on every change, so React notices
  snap = { ops: mine, map: { ...data.map }, online: net.online, flushing: !!running, queued: mine.filter((o) => o.state === 'queued').length, failed: mine.filter((o) => o.state === 'failed').length };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useQueue = (): QueueSnap => useSyncExternalStore(subscribe, () => snap, () => EMPTY);
export const queueSnapshot = () => snap;

/** Call once the signed-in user is known. Loads that user's stored queue and starts replaying it. */
let timer: ReturnType<typeof setInterval> | null = null;
export function startQueue(userId: string) {
  if (user === userId) return;
  user = userId; load(); emit();
  if (typeof window === 'undefined') return;
  if (!timer) {
    net.subscribe(emit);
    window.addEventListener('online', probe);
    window.addEventListener('offline', () => net.set(false));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') probe(); });
    timer = setInterval(() => { if (user && (!net.online || snap.queued > 0)) probe(); }, 5000);
  }
  probe();
}
export function stopQueue() { user = null; data = { ops: [], map: {} }; emit(); }

/** Is the server reachable? Any answer (even an error status) proves it is; then replay whatever is waiting. */
async function probe() {
  try {
    const r = await fetch('/api/public/health', { cache: 'no-store', signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(6000) : undefined });
    if (r.ok) { net.set(true); if (snap.queued > 0) void flush(); }
  } catch { net.set(false); }
}

const transient = (e: HttpError) => e.status === 0 || e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500;
const refOf = (op: Op) => (op.t === 'createOrder' ? op.localId : op.order);
const inQueue = (key: string) => data.ops.some((o) => o.key === key);
const remove = (key: string) => { data.ops = data.ops.filter((o) => o.key !== key); save(); };

async function exec(op: Op, orderId: string): Promise<unknown> {
  const o = { branchId: op.branchId };
  if (op.t === 'createOrder') {
    try {
      const r = await api<{ id: string }>('/orders', { ...o, body: { ...op.body, clientKey: op.key } });
      data.map[op.localId] = r.id; return r;
    } catch (e) {
      // someone already has this table open: when nobody is waiting on this order, join that tab instead of failing
      if (e instanceof HttpError && e.status === 409 && e.body.code === 'table_has_open_order' && typeof e.body.orderId === 'string' && !awaited.has(op.key)) {
        data.map[op.localId] = e.body.orderId;
        onNotice(`میز ${op.body.tableLabel} از قبل باز بود؛ اقلام ثبت‌شده در حالت آفلاین به همان سفارش اضافه شد`, 'info');
        return { id: e.body.orderId, merged: true };
      }
      throw e;
    }
  }
  if (op.t === 'addLine') return api(`/orders/${orderId}/lines`, { ...o, body: { ...op.body, clientKey: op.key } });
  return api(`/orders/${orderId}/send`, { ...o, body: {} });
}

async function run() {
  if (!user) return;
  const held = new Set<string>();
  for (const op of [...data.ops]) {
    const ref = refOf(op);
    if (op.state === 'failed') { held.add(ref); continue; }
    if (held.has(ref)) continue;
    const orderId = op.t === 'createOrder' ? '' : (data.map[op.order] ?? op.order);
    if (op.t !== 'createOrder' && orderId.startsWith('local-')) continue;   // its order is not created yet (offline, or it failed)
    try {
      const res = await exec(op, orderId);
      remove(op.key); results.set(op.key, { ok: true, data: res });
      emit();
    } catch (e) {
      const err = e instanceof HttpError ? e : new HttpError(0, { code: 'network', message: 'اتصال برقرار نیست' });
      if (transient(err)) { if (err.status === 0) net.set(false); return; }
      if (awaited.has(op.key)) results.set(op.key, { ok: false, err });
      else { op.state = 'failed'; op.error = err.message; save(); onNotice(`یک مورد در صف ارسال نشد: ${err.message}`, 'warn'); }
      held.add(ref); emit();
    }
  }
}

export function flush(): Promise<void> {
  if (running) return running;
  running = run().finally(() => {
    running = null;
    // keep the id map small: only recent entries matter (a screen may still hold a local id for a moment after sync)
    const keys = Object.keys(data.map); if (keys.length > 40) for (const k of keys.slice(0, keys.length - 40)) delete data.map[k];
    save(); emit(); onSynced();
  });
  emit();
  return running;
}

/**
 * Do something now if the server is reachable, otherwise keep it for later. The op is written to storage before the first request, so closing the
 * tab or losing the answer never loses it or duplicates it. Resolves `done` with the server's answer, or `queued`. A permanent server error is thrown
 * (and the op dropped) exactly like a normal request would, so screens keep their usual error handling.
 */
export async function submit<T = unknown>(d: OpData, ctx: { userId: string; branchId: string }): Promise<{ status: 'done'; data: T } | { status: 'queued'; orderRef: string }> {
  if (user !== ctx.userId) startQueue(ctx.userId);
  const key = newKey();
  const op = { ...d, key, userId: ctx.userId, branchId: ctx.branchId, at: new Date().toISOString(), state: 'queued' } as Op;
  if (op.t === 'createOrder') op.localId = `local-${key}`;
  data.ops.push(op); save(); emit();
  const orderRef = refOf(op);
  if (!net.online) { void flush(); return { status: 'queued', orderRef }; }       // known offline: do not make the user wait for a timeout
  awaited.add(key);
  try {
    for (let i = 0; i < 3 && !results.has(key) && inQueue(key); i++) await flush();
    const r = results.get(key);
    if (r?.ok) return { status: 'done', data: r.data as T };
    if (r && !r.ok) { remove(key); emit(); throw r.err; }
    return { status: 'queued', orderRef };
  } finally { awaited.delete(key); results.delete(key); }
}

export function dequeue(key: string) { remove(key); emit(); }
export function retry(key: string) {
  const op = data.ops.find((o) => o.key === key); if (!op) return;
  op.state = 'queued'; delete op.error; save(); emit(); void flush();
}
/** Failed ops of one order can only be discarded together with whatever depends on them; dropping a create drops the lines that waited for it. */
export function discard(key: string) {
  const op = data.ops.find((o) => o.key === key); if (!op) return;
  const ref = refOf(op);
  data.ops = data.ops.filter((o) => o.key !== key && !(op.t === 'createOrder' && o.t !== 'createOrder' && o.order === ref));
  save(); emit(); void flush();
}

// ---------------------------------------------------------------- showing queued work on top of what the server last said

const money = (sub: number, pct: number) => { const d = Math.floor((sub * pct) / 100); return { subtotal: sub, discount: d, total: sub - d }; };
const pendingLine = (op: Extract<Op, { t: 'addLine' }>, orderId: string): OrderLine => ({
  id: `pending-${op.key}`, orderId, menuItemId: op.body.menuItemId, name: op.preview.name, price: op.preview.price, qty: op.body.qty, note: op.body.note,
  status: 'new', version: 0, createdAt: op.at, sentAt: null, readyAt: null, variantName: op.preview.variantName, addons: op.preview.addons,
  pending: true, pendingState: op.state,
} as OrderLine);
const forOrder = (ops: Op[], map: Record<string, string>, id: string) => ops.filter((o) => o.t !== 'createOrder' && (map[o.order] ?? o.order) === id);
const queuedInfo = (mine: Op[]) => ({ lines: mine.filter((o) => o.t === 'addLine').length, send: mine.some((o) => o.t === 'send'), failed: mine.some((o) => o.state === 'failed'), error: mine.find((o) => o.state === 'failed')?.error });

/** A server order plus the lines/sends still waiting on this device. */
export function overlayOrder(o: Order, ops: Op[], map: Record<string, string>): Order {
  const mine = forOrder(ops, map, o.id);
  if (!mine.length) return o;
  const add = mine.filter((x): x is Extract<Op, { t: 'addLine' }> => x.t === 'addLine').map((x) => pendingLine(x, o.id));
  const subtotal = o.subtotal + add.reduce((s, l) => s + l.price * l.qty, 0);
  return { ...o, lines: [...o.lines, ...add], ...money(subtotal, o.discountPercent), queued: queuedInfo(mine) };
}

/** An order that exists only on this device so far. */
export function localOrder(create: Extract<Op, { t: 'createOrder' }>, ops: Op[], byName: string): Order {
  const mine = ops.filter((o) => o.t !== 'createOrder' && o.order === create.localId);
  const lines = mine.filter((x): x is Extract<Op, { t: 'addLine' }> => x.t === 'addLine').map((x) => pendingLine(x, create.localId));
  return {
    id: create.localId, number: 0, branchId: create.branchId, tableLabel: create.body.tableLabel, service: create.body.service,
    customerName: create.body.customerName, customerPhone: create.body.customerPhone, status: 'open', discountPercent: 0, version: 0,
    createdAt: create.at, closedAt: null, lines, ...money(lines.reduce((s, l) => s + l.price * l.qty, 0), 0), phase: lines.length ? 'draft' : 'empty',
    createdByName: byName, closedByName: null, payments: [], queued: { ...queuedInfo([create, ...mine]), lines: lines.length },
  } as Order;
}

export function overlayList(list: OrderSummary[], ops: Op[], map: Record<string, string>, byName: string): OrderSummary[] {
  const real = list.map((o) => {
    const mine = forOrder(ops, map, o.id); if (!mine.length) return o;
    const add = mine.filter((x): x is Extract<Op, { t: 'addLine' }> => x.t === 'addLine');
    return { ...o, lineCount: o.lineCount + add.length, ...money(o.subtotal + add.reduce((s, x) => s + x.preview.price * x.body.qty, 0), o.discountPercent), queued: queuedInfo(mine) };
  });
  const locals = ops.filter((o): o is Extract<Op, { t: 'createOrder' }> => o.t === 'createOrder' && !map[o.localId])
    .map((c) => { const { lines, ...rest } = localOrder(c, ops, byName); return { ...rest, lineCount: lines.length } as OrderSummary; });
  return [...locals, ...real];
}

/** Human description of a queued op, for the "waiting to be sent" list. */
export function describe(op: Op, ops: Op[]): string {
  const where = (ref: string) => { const c = ops.find((o) => o.t === 'createOrder' && o.localId === ref) as Extract<Op, { t: 'createOrder' }> | undefined; return c ? (c.body.service === 'takeaway' ? 'بیرون‌بر' : `میز ${c.body.tableLabel}`) : 'سفارش موجود'; };
  if (op.t === 'createOrder') return `سفارش جدید — ${op.body.service === 'takeaway' ? 'بیرون‌بر' : `میز ${op.body.tableLabel}`}`;
  if (op.t === 'addLine') return `«${op.preview.name}» ×${op.body.qty} — ${where(op.order)}`;
  return `ارسال به آشپزخانه — ${where(op.order)}`;
}
