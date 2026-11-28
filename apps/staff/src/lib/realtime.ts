'use client';
/**
 * Live updates: the server tells this screen "orders changed", "the kitchen board changed", "stock changed", "the menu changed" over a WebSocket,
 * and the screen re-reads through the normal HTTP endpoints. The message carries no data, so nothing about permissions changes.
 * If the socket is down (offline, a proxy that blocks it, a server restart) the screens fall back to their old short polling automatically,
 * and a reconnect re-reads everything once. A slow safety poll stays on while connected, in case a message is ever missed.
 */
import { useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';

type Status = 'connecting' | 'open' | 'closed';
let ws: WebSocket | null = null;
let status: Status = 'closed';
let qc: QueryClient | null = null;
let branch: string | null = null;
let attempt = 0;
let stopped = true;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let hooked = false;
const pending = new Map<string, { k: string; id?: string }>();
const listeners = new Set<() => void>();
const setStatus = (s: Status) => { if (s !== status) { status = s; listeners.forEach((l) => l()); } };

/**
 * A change tells the screens to re-read. Long histories (closed orders, stock movements) that were scrolled through page by page are only marked stale,
 * never re-read page by page on every event: they refresh when opened again, so a busy shift never re-downloads a long list.
 */
const isHistory = (key: readonly unknown[]) => key[0] === 'movements' || (key[0] === 'orders' && key[2] === 'closed');
function refresh(client: QueryClient, k: string) {
  void client.invalidateQueries({ queryKey: [k], predicate: (q) => !isHistory(q.queryKey) });
  void client.invalidateQueries({ queryKey: [k], predicate: (q) => isHistory(q.queryKey), refetchType: 'none' });
}

export const SAFETY_POLL_MS = 60_000;

function flush() {
  flushTimer = undefined;
  const client = qc; if (!client) return;
  const items = [...pending.values()]; pending.clear();
  for (const m of items) {
    if (m.k === 'resync') { void client.invalidateQueries(); return; }
    if (m.k === 'order') {
      if (m.id) void client.invalidateQueries({ queryKey: ['order', m.id] });
      for (const k of ['orders', 'day-close', 'summary', 'my-report', 'staff-report']) refresh(client, k);   // closing a bill also moves the reports
    }
    else if (m.k === 'kitchen') void client.invalidateQueries({ queryKey: ['kitchen'] });
    else if (m.k === 'stock') for (const k of ['stock', 'movements', 'insights']) refresh(client, k);
    else if (m.k === 'menu') { void client.invalidateQueries({ queryKey: ['menu'] }); void client.invalidateQueries({ queryKey: ['price-history'] }); }
    else if (m.k === 'notify') void client.invalidateQueries({ queryKey: ['notifications'] });          // a message for THIS person
  }
}
// a burst of changes (one order = several rows) becomes one round of re-reads
const queue = (m: { k: string; id?: string }) => { pending.set(`${m.k}:${m.id ?? ''}`, m); flushTimer ??= setTimeout(flush, 120); };

function schedule() {
  if (stopped) return;
  const wait = Math.min(30_000, 1000 * 2 ** attempt++) * (0.5 + Math.random() / 2);   // backoff with jitter: a restarted server is not hit by everyone at once
  retryTimer = setTimeout(connect, wait);
}

function connect() {
  if (stopped || typeof WebSocket === 'undefined' || !branch) return;
  setStatus('connecting');
  let sock: WebSocket;
  try { sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws?branch=${encodeURIComponent(branch)}`); }
  catch { setStatus('closed'); schedule(); return; }
  ws = sock;
  sock.onmessage = (e) => {
    let m: { k?: string; id?: string };
    try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m.k === 'hello') { attempt = 0; setStatus('open'); void qc?.invalidateQueries(); return; }   // (re)connected: read everything once
    if (m.k) queue({ k: m.k, id: m.id });
  };
  sock.onclose = () => { if (ws === sock) { ws = null; setStatus('closed'); schedule(); } };
  sock.onerror = () => { /* onclose follows */ };
}

export function startRealtime(client: QueryClient, branchId: string) {
  if (!stopped && qc === client && branch === branchId) return;
  stopRealtime();
  qc = client; branch = branchId; stopped = false; attempt = 0;
  if (!hooked && typeof document !== 'undefined') {
    hooked = true;
    // a phone that slept comes back with a dead socket: reconnect right away instead of waiting for the backoff
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !stopped && status === 'closed') { clearTimeout(retryTimer); attempt = 0; connect(); } });
    window.addEventListener('online', () => { if (!stopped && status !== 'open') { clearTimeout(retryTimer); attempt = 0; connect(); } });
  }
  connect();
}
export function stopRealtime() {
  stopped = true; clearTimeout(retryTimer); clearTimeout(flushTimer); flushTimer = undefined; pending.clear();
  const s = ws; ws = null; s?.close(); setStatus('closed');
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useRealtime = () => useSyncExternalStore(subscribe, () => status, () => 'closed' as Status);
/** Polling interval for a screen: its own short one when live updates are not available, a slow safety net when they are. */
export const usePoll = (fastMs: number) => (useRealtime() === 'open' ? SAFETY_POLL_MS : fastMs);
