/* Nexus7 service worker — app-like loading (v6.2).
   - Never caches /api (bookings, payments, chats, personal data), /admin or voucher checks (/v/).
   - Static assets (CSS, JS, fonts, icons): cache, refreshed in the background.
   - Pages: every page shell (public pages, the player profile, booking and voucher pages — HTML only, which holds no
     personal data) is fetched in the background after the first visit and then opens instantly from this phone,
     while a fresh copy is fetched behind the scenes for next time. Offline: the cached page or /offline.html. */
'use strict';
const VERSION = 'nx7-shell-v79'; // v8.26 in-place page switching (app.js router), staff panel memory
const SHELL = [
  '/offline.html', '/assets/css/tokens.css', '/assets/css/app.css', '/assets/css/account.css', '/assets/css/chat.css', '/assets/css/messages.css', '/assets/js/boot.js', '/assets/js/i18n.js', '/assets/js/venue.js', '/assets/js/app.js', '/assets/js/n7-arena-clock.js', '/assets/js/court-motion.js', '/assets/js/live-photos.js', '/assets/js/offline.js',
  '/brand/logo-mark.svg', '/brand/icon-192.png', '/brand/favicon.svg', '/brand/logo-lockup-dark.svg', '/brand/logo-lockup-light.svg',
];
// Page shells kept ready on the device (no personal data in them — that always comes live from /api).
const SHELL_PAGES = ['/account/', '/messages.html', '/booking.html', '/voucher.html', '/series.html'];
// Everything a page switch needs, fetched quietly in the background after the first visit.
const WARM = ['/assets/js/home.js', '/assets/js/facilities.js', '/assets/js/facility.js', '/assets/js/availability.js', '/assets/js/book.js', '/assets/js/shop.js', '/assets/css/shop.css', '/assets/js/tournaments.js',
  '/assets/js/tournament.js', '/assets/js/community.js', '/assets/js/about.js', '/assets/js/track.js', '/assets/js/login.js', '/assets/js/account.js', '/assets/js/booking.js', '/assets/js/voucher.js',
  '/assets/js/chat.js', '/assets/js/e2ee.js', '/assets/js/rules.js', '/brand/theme.css', '/manifest.webmanifest'];
const PUBLIC_PAGES = ['/', '/index.html', '/rules.html', '/facilities.html', '/facility.html', '/availability.html', '/book.html', '/shop.html', '/tournaments.html', '/tournament.html', '/community.html', '/about.html', '/track.html', '/login.html'];

self.addEventListener('install', (e) => {
  // First install activates at once; later versions wait until the page says "update now" (no surprise reloads).
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); // v8.19.1: never stay on an old version
});

// Fill the cache in the background, one file at a time (never blocks the page; a failed file is simply skipped).
async function warm() {
  const c = await caches.open(VERSION);
  for (const u of [...PUBLIC_PAGES.filter((x) => x !== '/index.html'), ...SHELL_PAGES, ...WARM]) {
    if (await c.match(u)) continue;
    try { const res = await fetch(u, { credentials: 'same-origin' }); if (res.ok && !res.redirected) await c.put(u, res); } catch { /* offline: next time */ }
  }
}
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); if (e.data === 'warm') e.waitUntil(warm()); });

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const isPrivate = (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/manage-') || url.pathname.startsWith('/v/')
  || url.pathname.startsWith('/account') || url.pathname.startsWith('/booking.html') || url.pathname.startsWith('/voucher.html') || url.pathname.startsWith('/series.html');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Page shells: open instantly from the device, refresh in the background (stale-while-revalidate).
  const shellKey = url.pathname === '/index.html' ? '/' : url.pathname;
  if (req.mode === 'navigate' && (PUBLIC_PAGES.includes(url.pathname) || SHELL_PAGES.includes(url.pathname))) {
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(shellKey);
      const net = fetch(req).then((res) => { if (res.ok && !res.redirected) c.put(shellKey, res.clone()); return res; });
      // Signed-in pages need live data: offline they show the honest offline page instead of an empty shell.
      const needsData = SHELL_PAGES.includes(url.pathname);
      if (hit && !(needsData && self.navigator && self.navigator.onLine === false)) { e.waitUntil(net.catch(() => {})); return hit; }
      return net.catch(() => (needsData ? caches.match('/offline.html') : (hit || caches.match('/offline.html'))));
    }));
    return;
  }
  if (isPrivate(url)) {
    // Personal data is never stored. Offline → the honest offline page.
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
