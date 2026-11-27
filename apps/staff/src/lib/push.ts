'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/** Browser notifications for THIS device: the alert arrives even when the app is closed. Needs HTTPS (or localhost) and the installed app's service worker. */
export type PushState = 'loading' | 'unsupported' | 'denied' | 'off' | 'on';

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = (b64: string) => { const p = '='.repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };

export function usePush() {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!supported()) return setState('unsupported');
    if (Notification.permission === 'denied') return setState('denied');
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub && Notification.permission === 'granted' ? 'on' : 'off');
    } catch { setState('unsupported'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); return; }
      const k = await api<{ enabled: boolean; publicKey: string }>('/notifications/push/key');
      if (!k.enabled) throw new Error('push is not configured on the server');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) as BufferSource }));
      await api('/notifications/push/subscribe', { body: sub.toJSON() });
      setState('on');
    } finally { setBusy(false); }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) { await api('/notifications/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => undefined); await sub.unsubscribe(); }
      setState('off');
    } finally { setBusy(false); }
  }, []);

  const test = useCallback(() => api('/notifications/push/test', { method: 'POST' }), []);
  return { state, busy, enable, disable, test };
}
