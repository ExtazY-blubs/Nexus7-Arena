/* Nexus7 service worker: offline SHELL only.
   - Never caches /api (bookings, payments, personal data), /admin or voucher checks (/v/).
   - Static assets (CSS, JS, fonts, icons): cache, refreshed in the background.
   - Pages: network first; if offline, the cached copy of public pages or /offline.html. */
'use strict';
const VERSION = 'nx7-shell-v51';
const SHELL = [
  '/offline.html', '/assets/css/tokens.css', '/assets/css/app.css', '/assets/js/boot.js', '/assets/js/i18n.js', '/assets/js/app.js', '/assets/js/offline.js',
  '/brand/logo-mark.svg', '/brand/icon-192.png', '/brand/favicon.svg', '/brand/logo-lockup-dark.svg', '/brand/logo-lockup-light.svg',
];
const PUBLIC_PAGES = ['/', '/index.html', '/facilities.html', '/facility.html', '/availability.html', '/book.html', '/shop.html', '/tournaments.html', '/tournament.html', '/community.html', '/about.html', '/track.html', '/login.html'];

self.addEventListener('install', (e) => {
  // First install activates at once; later versions wait until the page says "update now" (no surprise reloads).
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => (self.registration.active ? null : self.skipWaiting())));
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const isPrivate = (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/v/')
  || url.pathname.startsWith('/account') || url.pathname.startsWith('/booking.html') || url.pathname.startsWith('/voucher.html');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivate(url)) {
    // Personal pages are never stored. Offline → the honest offline page.
    if (req.mode === 'navigate') e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  // Brand files and the generated theme/manifest change from Admin > Brand: network first, cache fallback.
  if (url.pathname.startsWith('/brand/') || url.pathname === '/manifest.webmanifest') {
    e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; }).catch(() => caches.match(req)));
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok && PUBLIC_PAGES.includes(url.pathname)) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(url.pathname, copy)); }
      return res;
    }).catch(() => caches.match(url.pathname).then((r) => r || caches.match('/offline.html'))));
    return;
  }
  if (/^\/(assets|fonts|images)\//.test(url.pathname)) {
    e.respondWith(caches.open(VERSION).then((c) => c.match(req).then((hit) => {
      const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});

// v6.1 device notifications (game reminder 30 minutes before, chat, booking updates).
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Nexus7 Arena', {
    body: d.body || '', icon: '/brand/icon-192.png', badge: '/brand/icon-192.png', tag: d.tag || undefined, renotify: !!d.tag,
    data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/account/' }, vibrate: [80, 40, 80],
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/account/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.location.origin) && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
