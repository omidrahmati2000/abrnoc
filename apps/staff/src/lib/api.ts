import type { ApiError } from '@narenj/contracts';

export class HttpError extends Error {
  constructor(public status: number, public body: ApiError) { super(body.message); }
}

let activeBranch: string | null = null;
export const setActiveBranch = (id: string | null) => { activeBranch = id; };

/** Is the server reachable? Set by real requests (a network failure means offline, any HTTP answer means online) and by browser events. */
const netListeners = new Set<() => void>();
let netOnline = true;
export const net = {
  get online() { return netOnline; },
  set(v: boolean) { if (v !== netOnline) { netOnline = v; netListeners.forEach((l) => l()); } },
  subscribe(l: () => void) { netListeners.add(l); return () => { netListeners.delete(l); }; },
};

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; branchId?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      // the branch header never goes with sign-in, sign-out or the account itself: right after another person signed out in the same tab, a leftover branch of THAT person
      // would make the server answer "no access to this branch" to the next person's sign-in
      headers: { 'content-type': 'application/json', ...(!path.startsWith('/auth/') && (opts.branchId ?? activeBranch) ? { 'x-branch-id': (opts.branchId ?? activeBranch)! } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      // a phone on a dead wifi can wait a minute for nothing; after 10 s treat it as offline (writes are idempotent, so retrying is safe)
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
    });
  } catch {
    net.set(false);
    throw new HttpError(0, { code: 'network', message: 'اتصال به سرور برقرار نیست؛ اینترنت را بررسی و دوباره تلاش کنید' });
  }
  net.set(true);
  if (!res.ok) {
    const body = await res.json().catch(() => ({ code: 'error', message: 'خطای ناشناخته' }));
    throw new HttpError(res.status, body);
  }
  return res.json() as Promise<T>;
}

/** Idempotency key: one per user intent, reused if the same request is retried. */
export const newKey = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
