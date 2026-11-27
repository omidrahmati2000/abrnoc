/* Narenj service worker: makes the app installable and lets it open without a connection.
 * It deliberately NEVER caches /api/* (private, tenant data; the app keeps its own bounded, per-user copy and wipes it on logout).
 * Static build assets are cached (content-hashed). Page navigations are network-first: the newest page when online, the last visited copy of
 * the same page when offline (these are the app's HTML shells, with no restaurant data in them), and the offline page as a last resort. */
const VERSION = 'v2';
const STATIC = `narenj-static-${VERSION}`;
const PAGES = `narenj-pages-${VERSION}`;
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(STATIC).then((c) => c.addAll([OFFLINE_URL, '/icons/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('narenj-') && k !== STATIC && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return; // never touch API traffic
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        // only plain 200 HTML: a redirected or error response must never be replayed as a page
        if (res.ok && !res.redirected && res.type === 'basic' && (res.headers.get('content-type') || '').includes('text/html')) {
          const copy = res.clone(); caches.open(PAGES).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match(OFFLINE_URL))),
    );
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(STATIC).then((c) => c.put(req, copy)); return res; })));
  }
});

// ---- browser push: an alert arrives even when the app is closed (the payload is encrypted for this browser only) ----
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { title: 'اعلان جدید', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'اعلان جدید', {
    body: m.body || '', tag: m.tag || 'narenj', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', lang: 'fa', dir: 'rtl',
    requireInteraction: m.severity === 'critical', data: { url: m.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
