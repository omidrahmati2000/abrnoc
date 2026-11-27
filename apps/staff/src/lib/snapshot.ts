import { api, HttpError } from './api';
/**
 * Last-known server answers, kept in localStorage so a reload while offline still shows something. Only a handful of read endpoints use it
 * (me, menu, open orders, order details). It holds private restaurant data, so it is wiped on logout, bounded in size, and every access is
 * wrapped: storage can be blocked, full or absent (private windows) and the app must work without it.
 */
const P = 'nc:s:', MAX = 80;
const ls = () => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function snapGet<T>(key: string): T | null {
  try { const raw = ls()?.getItem(P + key); return raw ? (JSON.parse(raw).d as T) : null; } catch { return null; }
}
export function snapSet(key: string, data: unknown) {
  const s = ls(); if (!s) return;
  try {
    s.setItem(P + key, JSON.stringify({ t: Date.now(), d: data }));
    const keys: [string, number][] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(P)) { try { keys.push([k, JSON.parse(s.getItem(k) ?? '{}').t ?? 0]); } catch { keys.push([k, 0]); } } }
    if (keys.length > MAX) keys.sort((a, b) => a[1] - b[1]).slice(0, keys.length - MAX).forEach(([k]) => s.removeItem(k));
  } catch { /* quota or blocked: the cache is optional */ }
}
export function snapClear() {
  const s = ls(); if (!s) return;
  try { for (const k of Object.keys(s)) if (k.startsWith(P)) s.removeItem(k); } catch { /* ignore */ }
}

/** Read with a fallback: when the network is down, answer with the last thing the server said (marked stale by the offline bar), not an error. */
export async function cached<T>(key: string, path: string): Promise<T> {
  try { const d = await api<T>(path); snapSet(key, d); return d; }
  catch (e) { if (e instanceof HttpError && e.status === 0) { const s = snapGet<T>(key); if (s !== null) return s; } throw e; }
}

