'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PublicMenu } from '@narenj/contracts';

export type Item = PublicMenu['categories'][number]['items'][number];
/** One line of the customer's PERSONAL basket: what they are thinking of ordering. It never leaves their phone and nothing is paid or sent. */
export interface CartLine { itemId: string; variantId: string | null; addonIds: string[]; qty: number }

export const lineKey = (l: Pick<CartLine, 'itemId' | 'variantId' | 'addonIds'>) => [l.itemId, l.variantId ?? '', [...l.addonIds].sort().join(',')].join('|');
export const needsChoice = (i: Item) => i.variants.length > 1 || i.addons.length > 0;
export const defaultVariant = (i: Item) => (i.variants.length > 1 ? (i.variants.find((v) => v.isDefault) ?? i.variants[0]).id : null);
export const unitPrice = (i: Item, l: Pick<CartLine, 'variantId' | 'addonIds'>) =>
  (i.variants.find((v) => v.id === l.variantId)?.price ?? i.price) + l.addonIds.reduce((s, id) => s + (i.addons.find((a) => a.id === id)?.price ?? 0), 0);

const store = () => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** The basket for one menu (one branch), kept on this device only. Lines whose dish is gone or sold out are dropped. */
export function useCart(menuKey: string, byId: Map<string, Item>) {
  const k = `nc:basket:${menuKey}`;
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try { const raw = store()?.getItem(k); if (raw) { const p = JSON.parse(raw); if (Array.isArray(p)) setLines(p.filter((l) => l && typeof l.itemId === 'string' && Number.isInteger(l.qty) && l.qty > 0)); } } catch { /* corrupt entry: start empty */ }
    setReady(true);
  }, [k]);
  const clean = useMemo(() => lines.filter((l) => { const i = byId.get(l.itemId); return i && i.available && (l.variantId === null || i.variants.some((v) => v.id === l.variantId)) && l.addonIds.every((a) => i.addons.some((x) => x.id === a)); }), [lines, byId]);
  useEffect(() => { if (ready) { try { store()?.setItem(k, JSON.stringify(clean)); } catch { /* blocked or full: the basket still works until the page closes */ } } }, [clean, ready, k]);

  const add = useCallback((l: CartLine) => setLines((cur) => {
    const key = lineKey(l), at = cur.findIndex((x) => lineKey(x) === key);
    if (at < 0) return [...cur, { ...l, qty: Math.min(l.qty, 99) }];
    return cur.map((x, i) => (i === at ? { ...x, qty: Math.min(99, x.qty + l.qty) } : x));
  }), []);
  const setQty = useCallback((key: string, qty: number) => setLines((cur) => (qty <= 0 ? cur.filter((x) => lineKey(x) !== key) : cur.map((x) => (lineKey(x) === key ? { ...x, qty: Math.min(99, qty) } : x)))), []);
  const clear = useCallback(() => setLines([]), []);
  const count = clean.reduce((s, l) => s + l.qty, 0);
  const total = clean.reduce((s, l) => { const i = byId.get(l.itemId); return s + (i ? unitPrice(i, l) * l.qty : 0); }, 0);
  const qtyOf = (itemId: string) => clean.filter((l) => l.itemId === itemId).reduce((s, l) => s + l.qty, 0);
  return { lines: clean, add, setQty, clear, count, total, qtyOf };
}
