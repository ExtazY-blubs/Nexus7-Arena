/* Nexus7 Arena venue location — the ONE source of truth for the address, Plus Code, coordinates and map links
 * (v8.18). Used by the browser (window.NX7Venue) and by the server (require: vouchers, PDF, notifications, SEO).
 * Map choice: iPhone / iPad (incl. iPadOS desktop-mode Safari) -> Apple Maps; Android and every laptop / desktop
 * (Windows, macOS with no touch screen, Linux, ChromeOS) -> Google Maps. Links default to Google Maps without JS. */
(function (root, factory) {
  const v = factory();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.NX7Venue = v;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LAT = 23.9890879, LNG = 90.4316026;
  const VENUE = Object.freeze({
    name: 'Nexus7 Arena',
    plusCode: 'XCQJ+JJQ Gazipur',
    lat: LAT,
    lng: LNG,
    zoom: 16,
    google: Object.freeze({
      place: 'https://maps.app.goo.gl/uCRPNjwc67SQvssPA?g_st=ac',
      directions: `https://www.google.com/maps/dir/?api=1&destination=${LAT},${LNG}`,
      embed: `https://www.google.com/maps?q=${LAT},${LNG}&z=16&output=embed`,
    }),
    apple: Object.freeze({
      place: `https://maps.apple.com/?q=Nexus7+Arena&ll=${LAT},${LNG}&z=16`,
      directions: `https://maps.apple.com/?daddr=${LAT},${LNG}&q=Nexus7+Arena&dirflg=d`,
    }),
  });

  /** 'apple' only for iOS / iPadOS; 'google' for Android and all laptops / desktops. */
  function getPreferredMapProvider(userAgent, platform, maxTouchPoints) {
    const ua = String(userAgent || ''), pf = String(platform || ''), touch = Number(maxTouchPoints) || 0;
    if (/iPhone|iPad|iPod/i.test(ua)) return 'apple';
    if ((pf === 'MacIntel' || /Macintosh/i.test(ua)) && touch > 1) return 'apple'; // iPadOS Safari asks for the desktop site
    return 'google';
  }

  /** The link for a provider: kind 'place' (open the pin) or 'directions'. */
  const mapUrl = (provider, kind) => (provider === 'apple' ? VENUE.apple : VENUE.google)[kind === 'directions' ? 'directions' : 'place'];

  const LABELS = {
    google: { place: ['Open in Google Maps', 'গুগল ম্যাপে দেখুন'], directions: ['Directions (Google Maps)', 'দিকনির্দেশনা (গুগল ম্যাপ)'] },
    apple: { place: ['Open in Apple Maps', 'অ্যাপল ম্যাপে দেখুন'], directions: ['Directions (Apple Maps)', 'দিকনির্দেশনা (অ্যাপল ম্যাপ)'] },
  };
  const label = (provider, kind, lang) => LABELS[provider === 'apple' ? 'apple' : 'google'][kind === 'directions' ? 'directions' : 'place'][lang === 'bn' ? 1 : 0];

  const ICON = {
    google: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    apple: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z M9 4v14 M15 6v14"/></svg>',
  };

  /** Browser: set every [data-map="place|directions"] link (href, icon, label) for this device's map app. */
  function apply(scope) {
    if (typeof document === 'undefined') return;
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const provider = getPreferredMapProvider(nav.userAgent, nav.platform, nav.maxTouchPoints);
    const lang = document.documentElement.lang === 'bn' ? 'bn' : 'en';
    (scope || document).querySelectorAll('a[data-map]').forEach((a) => {
      const kind = a.dataset.map;
      if (a.dataset.mapDone === provider + lang) return;
      a.href = mapUrl(provider, kind);
      a.target = '_blank'; a.rel = 'noopener';
      a.dataset.provider = provider; a.dataset.mapDone = provider + lang;
      if (a.hasAttribute('data-map-keep-label')) return; // custom label (e.g. the short "Open Map" button): only the link changes
      a.innerHTML = `${ICON[provider]} <span>${label(provider, kind, lang)}</span>`;
    });
  }

  if (typeof document !== 'undefined') {
    const start = () => {
      apply(document);
      new MutationObserver(() => apply(document)).observe(document.body, { childList: true, subtree: true });
      // one-tap copy of the Plus Code
      document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-copy-plus]');
        if (!b) return;
        e.preventDefault();
        try { await navigator.clipboard.writeText(VENUE.plusCode); }
        catch (err) { const i = document.createElement('textarea'); i.value = VENUE.plusCode; document.body.appendChild(i); i.select(); try { document.execCommand('copy'); } catch (x) { /* nothing more to try */ } i.remove(); }
        const t = window.NX7 && window.NX7.t;
        if (window.NX7 && window.NX7.toast) window.NX7.toast(t ? t('plus_code_copied') : 'Plus Code copied');
      });
    };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }

  return { VENUE, getPreferredMapProvider, mapUrl, label, apply };
}));
