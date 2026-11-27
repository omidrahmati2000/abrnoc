export interface ApiError { code: string; message: string; [k: string]: unknown }
export class HttpError extends Error {
  constructor(public status: number, public body: ApiError) { super(body.message); }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new HttpError(0, { code: 'network', message: 'اتصال به سرور برقرار نیست' });
  }
  if (!res.ok) throw new HttpError(res.status, await res.json().catch(() => ({ code: 'error', message: 'خطای ناشناخته' })));
  return res.json() as Promise<T>;
}
