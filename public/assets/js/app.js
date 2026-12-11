/* Nexus7 front-end core (no framework): i18n, formatting, API client with CSRF, Logo component, site shell
   (header with sliding nav pill, drawer, bottom nav, footer, test-mode banner), icons, pitch-line illustrations,
   responsive pictures from Admin > Media, modals, toasts, loading/empty/error/offline states, charts, motion helpers. */
(function () {
  'use strict';
  const LS = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* */ } } };
  const root = document.documentElement;
  const lang = root.lang === 'bn' ? 'bn' : 'en';

  // ---------------------------------------------------------------- v8.26 page lifecycle (in-place page switching)
  // Everything a page starts (window/document listeners, timers, observers, bus subscriptions, reads from the server)
  // belongs to that page and stops when the visitor opens another one. A read that finishes after its page was left
  // never settles, so a slow answer from an earlier page can never change the current screen.
  const HANG = () => new Promise(() => { /* the page this belonged to is gone */ });
  // one name per page, whether the address ends in .html (local server) or not (Cloudflare Pages): /shop.html = /shop
  const pageKey = (p) => { let k = String(p || '/').replace(/\/index(\.html)?$/, '/').replace(/\.html$/, ''); if (k === '/account') k = '/account/'; return k || '/'; };
  const life = (() => {
    let gen = 0, ac = new AbortController(), done = [];
    return {
      get gen() { return gen; },
      get signal() { return ac.signal; },
      alive: (g) => g === gen,
      onLeave(fn) { if (typeof fn === 'function') done.push(fn); return fn; },
      on(target, type, fn, opts) {
        if (!target || !target.addEventListener) return;
        const o = typeof opts === 'boolean' ? { capture: opts } : { ...(opts || {}) }; o.signal = ac.signal;
        target.addEventListener(type, fn, o);
        if (target.addListener && !target.dispatchEvent) done.push(() => target.removeEventListener(type, fn)); // very old MediaQueryList
      },
      every(fn, ms) { const id = setInterval(fn, ms); done.push(() => clearInterval(id)); return id; },
      later(fn, ms) { const g = gen; return setTimeout(() => { if (g === gen) fn(); }, ms); },
      observe(o) { done.push(() => { try { o.disconnect(); } catch { /* gone */ } }); return o; },
      bus(k, fn) { NX7Bus.on(k, fn); done.push(() => NX7Bus.off(k, fn)); },
      guard(p) { const g = gen; return Promise.resolve(p).then((v) => (g === gen ? v : HANG()), (e) => (g === gen ? Promise.reject(e) : HANG())); },
      // a page script inserted for an earlier switch that only arrived now: it must not draw over the current page
      stale(script) { return !!(script && script.dataset && script.dataset.gen && Number(script.dataset.gen) !== gen); },
      leave() {
        gen++; try { ac.abort(); } catch { /* very old browser */ } ac = new AbortController();
        const fns = done; done = [];
        for (let i = fns.length - 1; i >= 0; i--) { try { fns[i](); } catch { /* a cleanup never blocks the next page */ } }
      },
    };
  })();

  // ---------------------------------------------------------------- i18n & formatting
  const dict = () => (window.NX7_I18N || {})[lang] || {};
  function t(key, vars) {
    let s = dict()[key] ?? window.NX7_I18N?.en?.[key] ?? key;
    if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }
  const BN = '০১২৩৪৫৬৭৮৯';
  const digits = (s) => (lang === 'bn' ? String(s).replace(/[0-9]/g, (d) => BN[d]) : String(s));
  const num = (n) => digits(Number(n || 0).toLocaleString('en-IN'));
  const money = (n) => (n == null ? '—' : '৳' + num(n));
  const pick = (o, base) => (o ? (lang === 'bn' && o[base + '_bn'] ? o[base + '_bn'] : o[base + '_en'] ?? o[base]) : '');
  const OFF = 6 * 3600;
  const dk = (e) => { const d = new Date((e + OFF) * 1000); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() }; };
  const DOW = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], bn: ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'] };
  const MON = { en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], bn: ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'] };
  function fmtTime(e) { const p = dk(e); const h = ((p.h + 11) % 12) + 1; return digits(`${h}:${String(p.min).padStart(2, '0')}`) + ' ' + (lang === 'bn' ? (p.h < 12 ? 'এএম' : 'পিএম') : (p.h < 12 ? 'AM' : 'PM')); }
  const toEpoch = (d, m = 0) => { const [y, mo, da] = d.split('-').map(Number); return Date.UTC(y, mo - 1, da) / 1000 + m * 60 - OFF; };
  // v8.2 the ONE date format everywhere: dd/mm/yy in Asia/Dhaka (03/12/26). Options are accepted but ignored.
  const p2 = (n) => String(n).padStart(2, '0');
  function fmtDate(e) { const p = dk(e); return digits(`${p2(p.d)}/${p2(p.m + 1)}/${p2(p.y % 100)}`); }
  const fmtYmd = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? digits(`${m[3]}/${m[2]}/${m[1].slice(2)}`) : (s || ''); };
  const fmtDay = (d, o) => fmtDate(toEpoch(d, 720), o);
  // v8.20 day labels for choosing a day: 'Today · 09/12/26', 'Thu · 10/12/26' (owner rule: dates are always dd/mm/yy).
  const WD = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], bn: ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'] };
  function dayParts(d, today) {
    const [y, m, dd] = d.split('-').map(Number), wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    const tm = today ? new Date(Date.UTC(...today.split('-').map((x, i) => (i === 1 ? x - 1 : +x))) + 86400000).toISOString().slice(0, 10) : '';
    return { top: d === today ? t('today') : d === tm ? t('tomorrow') : (WD[lang] || WD.en)[wd], sub: fmtDay(d), wd: (WD[lang] || WD.en)[wd] };
  }
  function dayLabel(d, today) { const p = dayParts(d, today); return `${p.top} · ${p.sub}`; }
  const fmtMinute = (m) => fmtTime(toEpoch('2026-01-01', m));
  const fmtDateTime = (e) => (e ? `${fmtDate(e)} · ${fmtTime(e)}` : '—');
  function ago(e) { const s = Math.floor(Date.now() / 1000) - e; if (s < 60) return t('just_now'); if (s < 3600) return t('min_ago', { n: digits(Math.floor(s / 60)) }); if (s < 86400) return t('h_ago', { n: digits(Math.floor(s / 3600)) }); return fmtDate(e); }

  // ---------------------------------------------------------------- DOM
  const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const qs = (k) => new URLSearchParams(location.search).get(k);
  function applyI18n(el = document) {
    $$('[data-i18n]', el).forEach((n) => { n.textContent = t(n.dataset.i18n); });
    $$('[data-i18n-ph]', el).forEach((n) => { n.placeholder = t(n.dataset.i18nPh); });
    $$('[data-i18n-label]', el).forEach((n) => n.setAttribute('aria-label', t(n.dataset.i18nLabel)));
  }
  const reducedMotion = () => root.dataset.motion === 'reduced' || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---------------------------------------------------------------- API (CSRF double-submit)
  const csrf = () => { const m = document.cookie.match(/(?:^|;\s*)nx7_csrf=([^;]+)/); return m ? decodeURIComponent(m[1]) : null; };
  let csrfP = null;
  async function ensureCsrf(force) { if (csrf() && !force) return; if (force) csrfP = null; csrfP ||= fetch('/api/csrf', { credentials: 'same-origin', cache: 'no-store' }); await csrfP; }
  // v8.26 saves on their way (POST / PATCH / PUT / DELETE): the staff panel ignores a second click while one is open.
  const writes = { open: 0, started: 0, waiters: [], idle() { return this.open ? new Promise((ok) => this.waiters.push(ok)) : Promise.resolve(); } };
  async function api(method, url, body, extra = {}, retried = false) {
    if (method !== 'GET' && !retried) {
      writes.open++; writes.started++;
      try { return await api(method, url, body, extra, true); }
      finally { if (--writes.open === 0) writes.waiters.splice(0).forEach((f) => f()); }
    }
    const scoped = method === 'GET' && !extra.keep, g = life.gen; // v8.26 reads of a page that was left never land
    if (method !== 'GET') await ensureCsrf();
    const isBlob = body instanceof Blob, isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    let res;
    try {
      res = await fetch(url, {
        method, credentials: 'same-origin',
        headers: { ...(body !== undefined && !isBlob && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(isBlob ? { 'Content-Type': 'application/octet-stream' } : {}), ...(method !== 'GET' ? { 'X-CSRF-Token': csrf() || '' } : {}), ...(extra.headers || {}) },
        body: body === undefined ? undefined : isBlob || isForm ? body : JSON.stringify(body),
        ...(scoped ? { signal: life.signal } : {}),
      });
    } catch { if (scoped && g !== life.gen) return HANG(); const e = new Error(t('err_network')); e.network = true; throw e; }
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (scoped && g !== life.gen) return HANG();
    // Stale security token (older install, new secret, long-open tab): the server just sent a fresh one — retry once, silently.
    if (res.status === 403 && data && data.error === 'csrf' && !extra.csrfRetried) { await ensureCsrf(true); return api(method, url, body, { ...extra, csrfRetried: true }, true); }
    if (!res.ok) { const e = new Error((data && data.message) || t('err_generic')); e.status = res.status; e.code = data && data.error; e.data = data; throw e; }
    return data;
  }
  api.get = (u, o) => api('GET', u, undefined, o || {}); api.post = (u, b = {}) => api('POST', u, b); api.patch = (u, b = {}) => api('PATCH', u, b); api.put = (u, b = {}) => api('PUT', u, b); api.del = (u, b) => api('DELETE', u, b);
  api.upload = (u, file, headers = {}) => api('POST', u, file, { headers });

  let infoP = null;
  const INFO_KEY = 'nx7_info_v1', INFO_TTL = 60e3;
  const useInfo = (d) => { infoData = d; media = d.images || {}; brand = d.brand; settings = d.settings; return d; };
  const freshInfo = () => api.get('/api/public/info', { keep: true }).then((d) => { try { sessionStorage.setItem(INFO_KEY, JSON.stringify({ at: Date.now(), lang, d })); } catch { /* storage full or blocked */ } return d; });
  // A copy kept for one minute in this tab (never across tabs or days) makes page switches start drawing at once;
  // it is refreshed in the background so the next page has the latest prices and photos.
  const info = () => (infoP ||= (() => {
    try {
      const c = JSON.parse(sessionStorage.getItem(INFO_KEY) || 'null');
      if (c && c.lang === lang && c.d && Date.now() - c.at < INFO_TTL && !document.documentElement.hasAttribute('data-admin')) { freshInfo().catch(() => {}); return Promise.resolve(useInfo(c.d)); }
    } catch { /* bad copy: fetch */ }
    return freshInfo().then(useInfo);
  })());
  const dropInfoCache = () => { try { sessionStorage.removeItem(INFO_KEY); } catch { /* blocked */ } };
  let media = {}, brand = null, settings = {}, infoData = null;

  // ---------------------------------------------------------------- icons (24px stroke set drawn for this project)
  const P = {
    chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
    cart: 'M3 4h2.4l2.2 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2M9.5 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM17.5 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    drop: 'M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11z', snow: 'M12 2v20M4.9 6l14.2 12M4.9 18L19.1 6M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5',
    flame: 'M12 22a7 7 0 0 0 7-7c0-4-3-6.5-4-10-2.5 2-3.5 4-3.5 6-1.5-1-2-2.5-2-4C7 9 5 11.6 5 15a7 7 0 0 0 7 7z',
    bag: 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2', ruler: 'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2',
    heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z',
    camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', pause: 'M8 5v14M16 5v14', play: 'M7 4.5v15l12-7.5z',
    userplus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6',
    usercheck: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 11l2 2 4-4',
    home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z', cal: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
    ticket: 'M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4zM14 6v12', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6',
    users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c1-3.5 3.6-5.5 7-5.5s6 2 7 5.5M16 3.5a4 4 0 0 1 0 7.5M18 15c2 .7 3.4 2.6 4 5', trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4a3 3 0 0 0 4 4M16 6h4a3 3 0 0 1-4 4M12 13v4M8 21h8M9 17h6',
    pin: 'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
    pause: 'M9 5v14M15 5v14', play: 'M8 5l11 7-11 7z', // v8.20 real pause / play icons (the clock read as a clock)
    moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z', menu: 'M4 7h16M4 12h16M4 17h16', x: 'M6 6l12 12M18 6L6 18', check: 'M5 12l5 5 9-10', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
    ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM6 6l12 12', flag: 'M5 21V4h11l-2 4 2 4H5', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', filter: 'M4 5h16l-6 8v6l-4-2v-4z',
    arrow: 'M5 12h14M13 6l6 6-6 6', back: 'M19 12H5M11 6l-6 6 6 6', chev: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6', repeat: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
    star: 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z', gift: 'M4 11h16v10H4zM2 7h20v4H2zM12 7v14M12 7S9 2 6.5 4 9 7 12 7zM12 7s3-5 5.5-3S15 7 12 7z',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14', print: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z', qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z',
    phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z', mail: 'M3 5h18v14H3zM3 7l9 6 9-6', map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5', warn: 'M12 3l10 18H2zM12 10v5M12 18v.5', edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
    image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', upload: 'M12 20V9M7 14l5-5 5 5M5 4h14', key: 'M14 10a5 5 0 1 0-4.6 5H11v2h2v2h3v-3l-2-2', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', refresh: 'M20 11A8 8 0 0 0 6 6L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    eyeoff: 'M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2', card: 'M3 6.5h18v11H3zM3 10.5h18M6.5 14.5h4', wallet: 'M3 7h16a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2zM3 7l13-4v4M16 13h2', tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
    percent: 'M19 5L5 19M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', store: 'M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6', tool: 'M14 6a4 4 0 0 0 5 5L11 19a2.8 2.8 0 0 1-4-4L15 7', chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
    cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v.01M18 15v.01', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.2V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.2-2.7H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.2V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.2 2.7H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z',
    logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11', login: 'M9 4H5v16h4M14 8l4 4-4 4M18 12H7', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
    whistle: 'M3 12a5 5 0 1 0 10 0V9h8V6H9a6 6 0 0 0-6 6zM8 12h.01', coffee: 'M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h2a2 2 0 0 1 0 4h-2M8 2v3M12 2v3', juice: 'M7 7h10l-1.5 14h-7zM9 3l3 4M7 11h10',
    drink: 'M8 3h8l-1 18H9zM8 8h8', snack: 'M4 9h16l-2 11H6zM8 9V6a4 4 0 0 1 8 0v3', food: 'M5 3v8a2 2 0 0 0 2 2v8M9 3v8M7 3v8M17 3c-2 2-2 6 0 8v10', box: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
    football: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7l4 3-1.5 4.5h-5L8 10zM12 7V3M16 10l4.5-1.5M14.5 14.5l2.5 4M9.5 14.5L7 18.5M8 10L3.5 8.5',
    cricket: 'M4 20L15 9l2 2L6 22zM16 8l3-3M18 4l2 2M19 17a2 2 0 1 0 0 .01', minibar: 'M3 7h6v10H3zM15 7h6v10h-6zM12 4v16M12 12a2 2 0 1 0 0 .01',
    badminton: 'M5 19l6-6M11 13a5 5 0 1 0 7-7 5 5 0 0 0-7 7zM16 18l2-2 3 3-2 2z', pool: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM11.5 11h1.2v2.2',
    swim: 'M2 18c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M2 14c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 11l4-4 3 3',
    fb: 'M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v6h4v-6h3l1-4h-4V8z', ig: 'M4 4h16v16H4zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM17 7h.01', yt: 'M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM10 9l5 3-5 3z',
    tiktok: 'M14 3v12a3 3 0 1 1-3-3M14 3c0 3 2 5 5 5', wa: 'M4 20l1.3-4A8 8 0 1 1 8 19zM9 9c0 3 3 6 6 6l1.5-1.5-2-1-1 1c-1-.4-2.1-1.5-2.5-2.5l1-1-1-2z', copy: 'M8 8h12v12H8zM4 16V4h12', share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
    install: 'M12 3v12M7 10l5 5 5-5M5 21h14', log: 'M5 3h10l4 4v14H5zM9 9h6M9 13h6M9 17h4', receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6', crown: 'M3 8l4 4 5-7 5 7 4-4-2 11H5z',
  };
  const svg = (name, cls = '') => P[name] ? `<svg class="${cls}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name]}"/></svg>` : '';
  const ACT_ICON = { football: 'football', cricket: 'cricket', mini_bar_football: 'minibar', badminton: 'badminton', pool_8ball: 'pool', swimming: 'swim' };
  const actIcon = (code) => svg(ACT_ICON[code] || 'grid');

  // ---------------------------------------------------------------- pitch-line illustrations (fallback when a photo slot is empty)
  function art(kind = 'football', { w = 800, ht = 600, cls = '' } = {}) {
    const L = 'stroke="rgba(244,246,242,.55)" stroke-width="3" fill="none"';
    const lines = {
      football: `<rect x="60" y="60" width="680" height="480" rx="6" ${L}/><line x1="400" y1="60" x2="400" y2="540" ${L}/><circle cx="400" cy="300" r="70" ${L}/><rect x="60" y="190" width="90" height="220" ${L}/><rect x="650" y="190" width="90" height="220" ${L}/>`,
      cricket: `<ellipse cx="400" cy="300" rx="330" ry="240" ${L}/><rect x="370" y="170" width="60" height="260" ${L}/><line x1="355" y1="200" x2="445" y2="200" ${L}/><line x1="355" y1="400" x2="445" y2="400" ${L}/>`,
      mini_bar_football: `<rect x="60" y="60" width="680" height="480" rx="6" ${L}/><line x1="400" y1="60" x2="400" y2="540" stroke-dasharray="14 10" ${L}/><rect x="60" y="250" width="40" height="100" ${L}/><rect x="700" y="250" width="40" height="100" ${L}/><rect x="360" y="250" width="40" height="100" ${L}/><rect x="400" y="250" width="40" height="100" ${L}/>`,
      badminton: `<rect x="120" y="80" width="560" height="440" ${L}/><line x1="400" y1="80" x2="400" y2="520" stroke-width="6" stroke="rgba(183,243,74,.7)"/><line x1="160" y1="80" x2="160" y2="520" ${L}/><line x1="640" y1="80" x2="640" y2="520" ${L}/><line x1="120" y1="300" x2="680" y2="300" ${L}/><line x1="320" y1="80" x2="320" y2="520" ${L}/><line x1="480" y1="80" x2="480" y2="520" ${L}/>`,
      pool_8ball: `<rect x="90" y="110" width="620" height="380" rx="40" ${L}/><rect x="130" y="150" width="540" height="300" rx="16" ${L}/>${[[130, 150], [400, 140], [670, 150], [130, 450], [400, 460], [670, 450]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="16" fill="rgba(244,246,242,.35)"/>`).join('')}<circle cx="520" cy="300" r="12" fill="rgba(183,243,74,.8)"/><circle cx="260" cy="300" r="12" fill="rgba(244,246,242,.8)"/>`,
      swimming: `<rect x="60" y="80" width="680" height="440" rx="10" ${L}/>${[160, 240, 320, 400].map((y) => `<line x1="60" y1="${y + 20}" x2="740" y2="${y + 20}" stroke-dasharray="10 12" stroke="rgba(183,243,74,.6)" stroke-width="3"/>`).join('')}`,
    };
    const body = lines[kind] || lines.football;
    return `<svg class="${cls}" viewBox="0 0 800 600" width="${w}" height="${ht}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${h(t('illustration'))}"><defs><linearGradient id="ga${kind}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14382D"/><stop offset=".6" stop-color="#0F2A22"/><stop offset="1" stop-color="#0B1510"/></linearGradient><radialGradient id="gb${kind}" cx=".8" cy=".1" r=".7"><stop offset="0" stop-color="#B7F34A" stop-opacity=".35"/><stop offset="1" stop-color="#B7F34A" stop-opacity="0"/></radialGradient></defs><rect width="800" height="600" fill="url(#ga${kind})"/><rect width="800" height="600" fill="url(#gb${kind})"/>${body}</svg>`;
  }
  /** Product tile when the venue has not uploaded a product photo: themed gradient + category icon. */
  /**
   * Facility card (home + facilities page): large photo with name and rates over it, description, hours/peak line,
   * and a footer with "View rules & details" + "Book Now". size: 'lg' (half width) | 'md' (third) | 'sm' (quarter).
   */
  // ---------------------------------------------------------------- v8.20 ONE rate / advance formatter
  // Used by the home page, facilities, facility details, availability, booking, rules and the game picker, so a price
  // and its billing unit read the same everywhere. The server quote stays authoritative for the amount charged.
  /** Billing unit: a fixed short game (8-Ball: 30 min) is sold per session; swimming per person when set so. */
  function priceUnit(a, st) {
    st = st || settings || {};
    return { session: a && a.max_minutes && a.max_minutes < 60 ? a.max_minutes : null, perPerson: !!a && a.unit_mode === 'capacity' && st.swimming_mode === 'per_person' };
  }
  /** '৳1,500 / hour', '৳250 / person / hour' or '৳150 / 30 min' (the purchasable session leads). */
  function rateText(a, perHour, st) {
    if (perHour == null) return '';
    const u = priceUnit(a, st);
    if (u.session) return `${money(Math.ceil((perHour * u.session) / 60))} / ${t('n_min_short', { n: digits(u.session) })}${u.perPerson ? ' / ' + t('person') : ''}`;
    return `${money(perHour)} / ${t(u.perPerson ? 'per_person_hour' : 'per_hour')}`;
  }
  /** The lowest purchasable price: 'from ৳1,500 / hour'. */
  function fromText(a, st) { const r = (a && a.rates) || {}; return r.price_set ? `${t('from')} ${rateText(a, r.from, st)}` : t('price_not_set'); }
  /** Advance shown to customers, from the server's rule for that sport (fixed ৳ or % of the total). */
  function advanceText(a, st) {
    st = st || settings || {};
    const r = (a && a.advance) || (a && a.advance_amount != null ? { type: 'fixed', value: a.advance_amount } : { type: st.advance_type, value: st.advance_value });
    return r.type === 'fixed' ? money(+r.value || 0) : t('adv_percent', { p: digits(+r.value || 0) });
  }
  /** How an area is booked: whole turf, independent zones / boards, one court, or a shared capacity session. */
  function areaKind(a) {
    const n = (a.units || []).length;
    if (a.unit_mode === 'full_turf') return t('kind_whole_turf');
    if (a.unit_mode === 'capacity') return t('kind_capacity', { n: digits((a.units || []).reduce((x, u) => x + (u.capacity || 0), 0)) });
    return n > 1 ? t('kind_independent', { n: digits(n) }) : t('kind_exclusive');
  }
  /** v8.20 shop item price state (home + shop): sold out, price at the counter (no fixed price, ৳0 in Admin) or priced.
   *  The data has no "free item" state: ৳0 always means the counter sets the price. */
  function productPrice(p) {
    if (p.availability === 'sold_out' || p.availability === 'unavailable') return { state: 'sold_out', text: t('s_sold_out') };
    if (p.price_at_counter || !p.selling_price) return { state: 'counter', text: t('price_at_counter') };
    return { state: 'priced', text: money(p.selling_price) };
  }
  function facCard(a, { settings: st = {}, size = 'md', units = false } = {}) {
    const r = a.rates || {};
    const rate = (v) => rateText(a, v, st);
    const rates = !r.price_set ? h(t('price_not_set'))
      : [r.normal != null ? `<span>${h(t('fac_normal'))} ${h(rate(r.normal))}</span>` : `<span>${h(t('from'))} ${h(rate(r.from))}</span>`, r.peak != null && r.peak !== r.normal ? `<span><i aria-hidden="true">· </i>${h(t('peak'))} ${h(rate(r.peak))}</span>` : ''].filter(Boolean).join(' ');
    const pk = (r.peak_windows || [])[0];
    const href = `/facility.html?code=${a.code}`;
    return `<article class="card fac-card fac-${size} reveal" data-tone="${h(a.code)}">
      <a class="media" href="${href}" tabindex="-1" aria-hidden="true">${picture('activity-' + a.code, { fallback: a.code })}
        <div class="fac-badges">${badge(...facState(a))}${units ? `<span class="badge">${h(a.units.length)} ${h(a.units.length === 1 ? t('area') : t('areas'))}</span>` : ''}</div>
        <div class="fac-over"><span class="fac-icon">${actIcon(a.code)}</span><div><h3>${h(pick(a, 'name'))}</h3><p class="fac-rates">${rates}</p></div></div></a>
      <div class="body"><p class="fac-desc">${h(pick(a, 'description'))}</p>
        <p class="fac-meta">${svg('clock')}<span>${h(t('fac_hours'))} ${h(fmtMinute(a.open_minute))} – ${h(fmtMinute(a.close_minute))}</span>${pk ? `<span>· ${h(t('peak'))} ${h(pk.from)} – ${h(pk.to)}</span>` : ''}</p>
        <div class="fac-foot"><a class="fac-link" href="${href}">${h(t('fac_rules_details'))}</a><span class="fac-next" data-next="${a.code}"></span>${a.active ? `<a class="btn btn-primary btn-sm" href="/book.html?activity=${a.code}">${h(t('book_now'))}</a>` : ''}</div></div></article>`;
  }
  /** Card sizes for n facilities: 6 → 2 large + 4; 3 → three; otherwise halves. */
  /** Facility card sizes for n cards (v8.19: no empty grid holes). Desktop rows hold 2 (lg, 6/12), 3 (md, 4/12) or
   *  4 (sm, 3/12) cards and always add up to 12 columns; on tablets (2 per row) an odd last card spans the full row;
   *  a single card is full width everywhere. Returned strings become the card's `fac-…` classes. */
  const facSizes = (n) => {
    if (n <= 0) return [];
    if (n === 1) return ['lg fac-full'];
    const rows = n <= 4 ? [n] : ((r) => Array.from({ length: r }, (_, i) => Math.floor(n / r) + (i < n % r ? 1 : 0)))(Math.ceil(n / 4));
    const out = rows.flatMap((k) => Array(k).fill(k === 2 ? 'lg' : k === 3 ? 'md' : 'sm'));
    if (n % 2) out[n - 1] += ' fac-odd';
    return out;
  };
  function productArt(p = {}) {
    const c = String(p.category_en || '').toLowerCase();
    const ic = /coffee/.test(c) ? 'coffee' : /juice|drink/.test(c) ? 'drink' : /snack|food/.test(c) ? 'snack' : 'box';
    return `<svg viewBox="0 0 200 200" width="480" height="480" role="img" aria-label="${h(t('illustration'))}"><defs><linearGradient id="pa${ic}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14382D"/><stop offset="1" stop-color="#0B1510"/></linearGradient></defs><rect width="200" height="200" fill="url(#pa${ic})"/><circle cx="160" cy="40" r="60" fill="rgba(183,243,74,.12)"/><circle cx="100" cy="100" r="46" fill="rgba(244,246,242,.06)" stroke="rgba(183,243,74,.35)" stroke-width="2"/><g transform="translate(70 70) scale(2.5)" stroke="#B7F34A" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${P[ic] || P.box}"/></g></svg>`;
  }
  /** Empty-state artwork (drawn, themed). */
  function emptyArt(kind = 'cal') {
    return `<svg class="art" viewBox="0 0 180 130" aria-hidden="true"><defs><linearGradient id="ea" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="rgb(var(--brand-accent-rgb))" stop-opacity=".9"/><stop offset="1" stop-color="rgb(var(--brand-primary-rgb))"/></linearGradient></defs>
      <ellipse cx="90" cy="116" rx="62" ry="8" fill="currentColor" opacity=".08"/><rect x="38" y="18" width="104" height="88" rx="18" fill="url(#ea)" opacity=".18"/><rect x="48" y="28" width="84" height="68" rx="14" fill="none" stroke="url(#ea)" stroke-width="3"/>
      <g transform="translate(68 40) scale(1.8)" stroke="rgb(var(--brand-accent-rgb))" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${P[kind] || P.cal}"/></g>
      <circle cx="150" cy="24" r="5" fill="rgb(var(--brand-accent-rgb))"/><circle cx="28" cy="40" r="3" fill="rgb(var(--brand-accent-rgb))" opacity=".6"/></svg>`;
  }

  // ---------------------------------------------------------------- pictures from Admin > Media
  function picture(slot, { alt, eager = false, cls = '', sizes = '(max-width: 700px) 100vw, 50vw', fallback } = {}) {
    const m = media[slot];
    if (!m) return art(fallback || (slot.split('-')[1] || 'football'), { cls }).replace('<svg ', `<svg data-slot="${slot}" `);
    const a = alt ?? (lang === 'bn' ? m.alt_bn : m.alt_en);
    return `<img class="${cls}" data-slot="${slot}" src="${m.src}?v=${m.v}" srcset="${m.srcset.split(', ').map((x) => x.replace(' ', `?v=${m.v} `)).join(', ')}" sizes="${sizes}" width="${m.width}" height="${m.height}" alt="${h(a)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">${m.placeholder && settings.photos_are_stock === true ? `<span class="photo-tag">${h(t(m.ai ? 'ai_image' : 'stock_photo'))}</span>` : ''}`;
  }
  const hasPhoto = (slot) => !!media[slot];
  const photoInfo = (slot) => media[slot] || null; // v8.20 lets a page say when a real venue photo was taken/updated

  // ---------------------------------------------------------------- liquid-glass pointer light
  // Interactive glass catches a soft light where the cursor is (CSS reads --mx / --my). Hover devices only; one rAF per frame.
  if (window.matchMedia && matchMedia('(hover: hover)').matches) {
    let pending = null;
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest && e.target.closest('.card-hover, .btn');
      if (!el || pending) return;
      pending = requestAnimationFrame(() => {
        pending = null;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    }, { passive: true });
  }

  // ---------------------------------------------------------------- on-site photo editor (staff with media rights only)
  // "Edit photos" -> every photo on the page gets a Change button; pick a file and it is replaced at once (auto-cropped to the
  // slot's shape on the server, saved as WebP in 3 sizes). The server re-checks the permission on every upload.
  function photoEditor() {
    if (!infoData || !infoData.photo_editor || $('#photoEdit')) return;
    if (document.body.dataset.page === 'login') return; // the sign-in screen stays clean (owner's request)
    const fab = document.createElement('button');
    fab.id = 'photoEdit'; fab.type = 'button'; fab.className = 'photo-edit-fab glass';
    fab.innerHTML = `${svg('image')}<span>${h(t('edit_photos'))}</span>`;
    fab.setAttribute('aria-pressed', 'false');
    // v7.8: lives in the header (next to the other header buttons), never as a floating pill over the footer / content
    const ha = $('body:not(.admin) .site-head .head-actions');
    // v8.3: never a floating pill — header actions on the site, the admin top bar on staff pages, or not at all.
    const host = ha || $('.adm-top-actions, .adm-top');
    if (!host) return;
    fab.className = 'icon-btn photo-edit-head'; fab.setAttribute('aria-label', t('edit_photos')); fab.title = t('edit_photos');
    if (ha) ha.prepend(fab); else host.append(fab);
    const panel = document.createElement('div'); panel.className = 'photo-edit-panel glass'; panel.hidden = true; document.body.appendChild(panel);
    const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'image/jpeg,image/png,image/webp,image/avif'; fi.hidden = true; document.body.appendChild(fi);
    let target = null, labels = {};
    const slotsOnPage = () => [...new Set($$('[data-slot]').map((e) => e.dataset.slot))];
    const choose = (slot) => { target = slot; fi.value = ''; fi.click(); };
    const paintPanel = () => {
      const list = slotsOnPage();
      panel.innerHTML = `<div class="row between"><b>${h(t('photos_on_page'))} (${list.length})</b><a class="small" href="/admin/#/media">${h(t('all_photos'))}</a></div>
        <p class="small muted">${h(t('photo_edit_hint'))}</p><div class="pe-list">${list.map((sl) => `<div class="pe-row"><span class="pe-thumb">${media[sl] ? `<img src="${media[sl].src}?v=${media[sl].v}" alt="">` : svg('image')}</span><span class="pe-name">${h(labels[sl] || sl)}${media[sl] && media[sl].placeholder ? `<small class="muted"> · ${h(t('stock_photo'))}</small>` : ''}</span><button class="btn btn-sm btn-primary" type="button" data-pe="${sl}">${svg('upload')} ${h(t('change'))}</button></div>`).join('')}</div>`;
    };
    const addInline = () => $$('[data-slot]').forEach((el) => {
      const host = el.parentElement;
      if (!host || host.querySelector(':scope > .slot-edit') || el.closest('.hero .slides')) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'slot-edit glass'; b.dataset.pe = el.dataset.slot;
      b.innerHTML = `${svg('image')} ${h(t('change_photo'))}`; host.classList.add('has-slot-edit'); host.appendChild(b);
    });
    const on = (v) => {
      document.body.classList.toggle('photo-editing', v); fab.setAttribute('aria-pressed', String(v)); panel.hidden = !v;
      if (v) { addInline(); paintPanel(); api.get('/api/admin/media', { keep: true }).then((d) => { labels = Object.fromEntries(d.slots.map((x) => [x.slot, x.label])); paintPanel(); }).catch(() => {}); }
      else $$('.slot-edit').forEach((b) => b.remove());
    };
    fab.addEventListener('click', () => on(fab.getAttribute('aria-pressed') !== 'true'));
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-pe]'); if (b) { e.preventDefault(); e.stopPropagation(); choose(b.dataset.pe); } }, true);
    fi.addEventListener('change', async () => {
      const f = fi.files[0]; if (!f || !target) return;
      if (f.size > 15 * 1024 * 1024) return toast(t('photo_too_big'), 'err');
      const slot = target;
      $$(`[data-slot="${slot}"]`).forEach((el) => el.closest('.has-slot-edit, .slide, .media, .bg')?.classList.add('pe-busy'));
      try {
        const out = await api.upload('/api/admin/media/' + encodeURIComponent(slot), f, { 'X-Filename': encodeURIComponent(f.name) }); dropInfoCache();
        const im = out.slot.image;
        media[slot] = { ...im, placeholder: false };
        $$(`[data-slot="${slot}"]`).forEach((el) => {
          if (el.tagName === 'IMG') { el.src = `${im.src}?v=${im.v}`; el.srcset = im.srcset.split(', ').map((x) => x.replace(' ', `?v=${im.v} `)).join(', '); el.nextElementSibling?.classList.contains('photo-tag') && el.nextElementSibling.remove(); }
          else el.outerHTML = picture(slot);
        });
        notify.confetti(t('photo_changed'));
        paintPanel();
      } catch (e) { toast(e.message, 'err'); }
      finally { $$('.pe-busy').forEach((x) => x.classList.remove('pe-busy')); }
    });
  }

  // ---------------------------------------------------------------- toasts, modals
  function toast(msg, kind) { return kind === 'err' ? notify.error(String(msg)) : notify.slide(String(msg)); }
  /** modal({ title, body (html), wide, actions: [{label, cls, value}] }) -> Promise(value|null). onOpen(el) for wiring. */
  function modal({ title = '', body = '', wide = false, actions = [{ label: t('close'), cls: 'btn-glass', value: null }], onOpen, dismissable = true, sheet = false } = {}) {
    return new Promise((resolve) => {
      const back = document.createElement('div'); back.className = 'modal-back' + (sheet ? ' sheet' : '');
      back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${h(title)}"><div class="modal-head"><h3>${h(title)}</h3>${dismissable ? `<button class="icon-btn" type="button" data-x aria-label="${h(t('close'))}">${svg('x')}</button>` : ''}</div><div class="modal-body">${body}</div>${actions.length ? `<div class="modal-foot">${actions.map((a, i) => `<button type="button" class="btn ${a.cls || 'btn-glass'}" data-a="${i}">${h(a.label)}</button>`).join('')}</div>` : ''}</div>`;
      const prev = document.activeElement;
      const done = (v) => { openModals.delete(done); back.remove(); document.removeEventListener('keydown', esc); if (prev && prev.focus && prev.isConnected) prev.focus(); resolve(v); };
      openModals.add(done);
      const esc = (e) => { if (e.key === 'Escape' && dismissable) done(null); };
      back.addEventListener('click', async (e) => {
        if (e.target === back && dismissable) return done(null);
        if (e.target.closest('[data-x]')) return done(null);
        const b = e.target.closest('[data-a]');
        if (!b) return;
        const a = actions[+b.dataset.a];
        if (a.handler) {
          b.classList.add('is-loading'); b.disabled = true;
          try { const v = await a.handler(back.querySelector('.modal')); if (v !== false) done(v ?? a.value); }
          catch (err) { showErr(back.querySelector('.modal'), err); }
          finally { b.classList.remove('is-loading'); b.disabled = false; }
        } else done(a.value);
      });
      document.addEventListener('keydown', esc);
      document.body.appendChild(back);
      onOpen && onOpen(back.querySelector('.modal'), done);
      setTimeout(() => (back.querySelector('input,select,textarea,button:not([data-x])') || back.querySelector('.modal')).focus(), 30);
    });
  }
  const confirmBox = (title, text, okLabel = t('confirm'), cls = 'btn-primary') => modal({ title, body: `<p>${h(text)}</p>`, actions: [{ label: t('cancel'), value: false }, { label: okLabel, cls, value: true }] });
  /** Ask for a reason (required). Resolves the trimmed text or null. */
  function askReason(title, { label = t('reason'), okLabel = t('confirm'), cls = 'btn-primary', optional = false, text = '' } = {}) {
    return modal({ title, body: `${text ? `<p class="muted">${h(text)}</p>` : ''}<div class="field"><label for="rsn">${h(label)}</label><textarea id="rsn" class="input" maxlength="300"></textarea><p class="err" hidden></p></div>`,
      actions: [{ label: t('cancel'), value: null }, { label: okLabel, cls, handler: (m) => { const v = $('#rsn', m).value.trim(); if (!v && !optional) { const e = $('.err', m); e.textContent = t('reason_required'); e.hidden = false; return false; } return v || ''; } }] });
  }
  function showErr(scope, err) {
    let box = $('.form-err', scope);
    if (!box) { box = document.createElement('p'); box.className = 'form-err'; box.setAttribute('role', 'alert'); (scope.querySelector('.modal-body') || scope).appendChild(box); }
    box.textContent = err.message; box.hidden = false;
    if (err.inline) return; // the field errors were already placed inline (v8.3 payment form)
    $$('.field.invalid', scope).forEach((f) => { f.classList.remove('invalid'); const e = $('.err', f); if (e) e.hidden = true; });
    const fields = err.data && err.data.fields;
    $$('[aria-invalid]', scope).forEach((x) => x.removeAttribute('aria-invalid'));
    if (fields) for (const [k, msg] of Object.entries(fields)) {
      const inp = scope.querySelector(`[name="${k}"]`); const f = inp && inp.closest('.field');
      if (f) { f.classList.add('invalid'); let e = $('.err', f); if (!e) { e = document.createElement('p'); e.className = 'err'; e.id = `err-${k}-${Math.random().toString(36).slice(2, 7)}`; f.appendChild(e); } e.textContent = msg; e.hidden = false; inp.setAttribute('aria-invalid', 'true'); if (e.id) inp.setAttribute('aria-describedby', e.id); }
    }
    // v8.20: the error sits beside its field and focus moves to the first field to fix (values are kept).
    const first = $('.field.invalid input, .field.invalid select, .field.invalid textarea', scope); if (first) first.focus({ preventScroll: false });
  }
  /** v8.20 one validated return path for every login link: same-site path only (no //host, no backslash, no scheme). */
  // v8.20 every login / register link brings the visitor back to the page they were on
  function loginHref(tab = '') {
    const here = location.pathname + location.search + location.hash;
    const skip = /^\/(login\.html|account\/?|admin)/.test(location.pathname) || location.pathname === '/';
    return '/login.html' + (skip ? '' : '?next=' + encodeURIComponent(here)) + (tab ? '#' + tab : '');
  }
  function safeNext(v, fallback = '/account/') {
    if (typeof v !== 'string' || !/^\/(?![/\\])/.test(v) || /[\\\u0000-\u001f]/.test(v)) return fallback;
    try { const u = new URL(v, location.origin); return u.origin === location.origin ? u.pathname + u.search + u.hash : fallback; } catch { return fallback; }
  }
  function formData(form) {
    const o = {};
    for (const el of form.elements) {
      if (!el.name || el.disabled) continue;
      if (el.type === 'checkbox') o[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value;
    }
    return o;
  }
  /** Wire a form: submit -> handler(data); button spinner; field errors. */
  function bindForm(form, handler) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type="submit"]');
      btn && (btn.classList.add('is-loading'), btn.disabled = true);
      const box = $('.form-err', form); if (box) box.hidden = true;
      try { await handler(formData(form), form); } catch (err) { showErr(form, err); } finally { btn && (btn.classList.remove('is-loading'), btn.disabled = false); }
    });
  }

  /**
   * v7.0 booking agent card: the exact owner message, a Call Agent button to an online agent (fair rotation on the
   * server), or the venue's own numbers when no agent is online.
   */
  function agentCard(ct, { threshold = 3 } = {}) {
    const tel = (n) => 'tel:' + String(n || '').replace(/[^0-9+]/g, '');
    const msg = `<p class="agent-msg">${svg('info')}<span>${h(t('agent_needed', { n: digits(threshold) }))}</span></p>`;
    if (!ct) return `<div class="agent-card">${msg}</div>`;
    if (ct.online) {
      return `<div class="agent-card">${msg}<div class="agent-row"><span class="agent-av" aria-hidden="true">${svg('user')}<i class="dot"></i></span><div class="grow"><b>${h(ct.name)}</b>
        <div class="small muted">${h(t('agent_online'))}${ct.agents_online > 1 ? ' · ' + h(t('agents_online_n', { n: digits(ct.agents_online) })) : ''}</div><div class="num small">${h(ct.phone)}</div></div></div>
        <a class="btn btn-primary btn-block" href="${tel(ct.phone)}" data-call-agent>${svg('phone')} ${h(t('call_agent'))}</a></div>`;
    }
    const alt = ct.alt || {};
    return `<div class="agent-card">${msg}<p class="small muted" style="margin:0">${h(t('agent_none_online'))}</p>
      ${alt.phone ? `<a class="btn btn-primary btn-block" href="${tel(alt.phone)}" data-call-agent>${svg('phone')} ${h(t('call_agent'))} · <span class="num">${h(alt.phone)}</span></a>` : ''}
      ${alt.whatsapp ? `<a class="btn btn-glass btn-block" href="${waLink(alt.whatsapp)}" target="_blank" rel="noopener">${svg('wa')} WhatsApp</a>` : ''}</div>`;
  }
  /**
   * v7.3 live game-session countdown. `serverNow` comes with the data, so the time left is the server's — a refresh
   * or another phone shows the same. Elements: [data-left-until="<epoch>"]. Calls onEnd once when one reaches zero.
   */
  function sessionTicker(root, serverNow, onEnd) {
    const offset = serverNow - Date.now() / 1000;
    const fmt = (s) => { s = Math.max(0, Math.round(s)); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return `${hh ? hh + ':' : ''}${String(mm).padStart(hh ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`; };
    let ended = false;
    const run = () => {
      const els = root.querySelectorAll('[data-left-until]');
      if (!els.length || !document.contains(root)) { clearInterval(id); return; }
      els.forEach((el) => { const left = +el.dataset.leftUntil - (Date.now() / 1000 + offset); el.textContent = fmt(left); if (left <= 0 && !ended) { ended = true; onEnd && setTimeout(onEnd, 1200); } });
    };
    const id = setInterval(run, 1000); run();
    return () => clearInterval(id);
  }
  /**
   * v7.4 camera: opens the real camera inside the page (desktop webcams and phone cameras alike) — never the file
   * picker. Asks for CAMERA permission only (not photos/storage) and only when the camera button is pressed.
   * Resolves with a JPEG File, null when closed, or { fallback: true } when this browser cannot open a camera
   * (the caller may then use the phone's own camera app). Clear messages for denied / missing / busy cameras.
   */
  function cameraCapture({ facing = 'environment' } = {}) {
    return new Promise((resolve) => {
      const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);
      const back = document.createElement('div'); back.className = 'cam-sheet'; back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-label', t('take_photo'));
      back.innerHTML = `<div class="cam-box"><video class="cam-v" playsinline muted autoplay></video><img class="cam-shot" alt="" hidden><div class="cam-msg" role="status"><span class="cam-spin" aria-hidden="true"></span><b>${h(t('cam_starting'))}</b><span>${h(t('cam_allow'))}</span></div></div>
        <div class="cam-bar"><button type="button" class="cam-x" aria-label="${h(t('close'))}">${svg('x')}</button>
          <button type="button" class="cam-shoot" aria-label="${h(t('cam_shoot'))}" disabled><i></i></button>
          <button type="button" class="cam-flip" aria-label="${h(t('cam_switch'))}" hidden>${svg('refresh')}</button>
          <button type="button" class="cam-retake" hidden>${h(t('cam_retake'))}</button><button type="button" class="cam-use" hidden>${svg('check')} ${h(t('cam_use'))}</button></div>`;
      const v = back.querySelector('.cam-v'), shot = back.querySelector('.cam-shot'), msg = back.querySelector('.cam-msg');
      const B = (c) => back.querySelector(c);
      let stream = null, mode = facing, blob = null, done = false;
      const stop = () => { if (stream) stream.getTracks().forEach((tr) => tr.stop()); stream = null; v.srcObject = null; };
      const finish = (val) => { if (done) return; done = true; stop(); document.removeEventListener('keydown', onKey); back.classList.remove('in'); setTimeout(() => back.remove(), 200); if (shot.src) URL.revokeObjectURL(shot.src); resolve(val); };
      const onKey = (e) => { if (e.key === 'Escape') finish(null); };
      const fail = (title, text) => { msg.innerHTML = `${svg('warn')}<b>${h(title)}</b><span>${h(text)}</span>`; msg.hidden = false; msg.classList.add('err'); B('.cam-shoot').disabled = true; };
      const start = async () => {
        stop(); msg.hidden = false; msg.classList.remove('err'); B('.cam-shoot').disabled = true;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
          v.srcObject = stream; await v.play().catch(() => {});
          msg.hidden = true; B('.cam-shoot').disabled = false; B('.cam-shoot').focus({ preventScroll: true });
          const cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
          B('.cam-flip').hidden = cams.length < 2;
          v.classList.toggle('mirror', mode === 'user' || (cams.length < 2 && matchMedia('(pointer: fine)').matches));
        } catch (err) {
          const n = err && err.name;
          let blocked = n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError';
          try { if (!blocked && navigator.permissions) blocked = (await navigator.permissions.query({ name: 'camera' })).state === 'denied'; } catch { /* not supported */ }
          if (blocked) fail(t('cam_denied'), t('cam_denied_d'));
          else if (n === 'NotFoundError' || n === 'OverconstrainedError') fail(t('cam_none'), t('cam_none_d'));
          else if (n === 'NotReadableError' || n === 'AbortError') fail(t('cam_busy'), t('cam_busy_d'));
          else fail(t('cam_failed'), t('cam_none_d'));
        }
      };
      if (!can) { resolve({ fallback: true }); return; }
      document.body.appendChild(back); requestAnimationFrame(() => back.classList.add('in'));
      document.addEventListener('keydown', onKey);
      B('.cam-x').addEventListener('click', () => finish(null));
      B('.cam-flip').addEventListener('click', () => { mode = mode === 'user' ? 'environment' : 'user'; start(); });
      B('.cam-shoot').addEventListener('click', () => {
        if (!v.videoWidth) return;
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
        const g = c.getContext('2d'); g.drawImage(v, 0, 0); // the photo is saved the right way round (only the live preview is mirrored)
        c.toBlob((b) => {
          if (!b) return; blob = b; shot.src = URL.createObjectURL(b); shot.hidden = false; v.hidden = true; stop();
          ['.cam-shoot', '.cam-flip'].forEach((s) => { B(s).hidden = true; }); B('.cam-retake').hidden = false; B('.cam-use').hidden = false; B('.cam-use').focus();
        }, 'image/jpeg', .9);
      });
      B('.cam-retake').addEventListener('click', () => { blob = null; URL.revokeObjectURL(shot.src); shot.removeAttribute('src'); shot.hidden = true; v.hidden = false; B('.cam-retake').hidden = true; B('.cam-use').hidden = true; B('.cam-shoot').hidden = false; start(); });
      B('.cam-use').addEventListener('click', () => finish(blob ? new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' }) : null));
      start();
    });
  }
  /** WhatsApp chat link from any way of writing a Bangladeshi number (01…, 8801…, +880 1…). */
  function waLink(n) {
    const d = String(n || '').replace(/\D/g, '');
    return 'https://wa.me/' + (d.startsWith('880') ? d : d.startsWith('0') ? '88' + d : d);
  }
  // ---------------------------------------------------------------- login fun: the button that won't be caught
  /**
   * dodge(btn, { fields, hint }): until every field in `fields` has a value, the submit button is a small pill that
   * jumps away from the mouse (and from a finger on touch screens). Enter / a click only make it shake and point to the
   * empty field. When everything is filled it springs back into place and grows to full width. Reduced motion: shake only.
   * The server still checks the password: this is only a playful front door.
   */
  function dodge(btn, { fields = [], hint = null } = {}) {
    const form = btn.form; if (!form) return;
    const zone = document.createElement('div'); zone.className = 'dodge-zone';
    btn.replaceWith(zone); zone.appendChild(btn);
    btn.classList.add('dodge-btn');
    const tip = document.createElement('p'); tip.className = 'dodge-tip'; tip.id = 'dt' + Math.random().toString(36).slice(2, 7); tip.setAttribute('aria-live', 'polite');
    zone.after(tip); btn.setAttribute('aria-describedby', tip.id);
    const empty = () => fields.find((f) => !String(f.value || '').trim());
    let x = 0, y = 0, lastJump = 0;
    const place = (nx, ny) => { x = nx; y = ny; btn.style.transform = x || y ? `translate(${x}px, ${y}px)` : ''; };
    function refresh() {
      const e = empty();
      btn.classList.toggle('ready', !e);
      btn.setAttribute('aria-disabled', e ? 'true' : 'false');
      if (!e) { place(0, 0); tip.textContent = ''; zone.classList.remove('chasing'); }
    }
    function jump(px, py) {
      if (reducedMotion() || !empty()) return;
      const now = performance.now(); if (now - lastJump < 90) return; lastJump = now;
      const z = zone.getBoundingClientRect(), b = btn.getBoundingClientRect();
      const maxX = Math.max(0, (z.width - b.width) / 2), maxY = 46;
      // Try a few spots and keep the one farthest from the pointer.
      let best = null, bestD = -1;
      for (let i = 0; i < 14; i++) {
        const cx = (Math.random() * 2 - 1) * maxX, cy = (Math.random() * 2 - 1) * maxY;
        const mx = z.left + z.width / 2 + cx, my = z.top + z.height / 2 + cy;
        const d = Math.hypot(mx - px, my - py);
        if (d > bestD) { bestD = d; best = [cx, cy]; }
      }
      zone.classList.add('chasing');
      btn.classList.remove('boing'); void btn.offsetWidth; btn.classList.add('boing');
      place(Math.round(best[0]), Math.round(best[1]));
      tip.textContent = hint || '';
    }
    function nudge() {
      const e = empty(); if (!e) return false;
      btn.classList.remove('shake'); void btn.offsetWidth; btn.classList.add('shake');
      tip.textContent = hint || ''; e.focus();
      return true;
    }
    // Mouse: run before the pointer arrives.
    form.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !empty()) return;
      const b = btn.getBoundingClientRect();
      const dx = Math.max(b.left - e.clientX, 0, e.clientX - b.right), dy = Math.max(b.top - e.clientY, 0, e.clientY - b.bottom);
      if (Math.hypot(dx, dy) < 34) jump(e.clientX, e.clientY);
    });
    // Touch / pen: the moment a finger lands on it, it is already gone.
    btn.addEventListener('pointerdown', (e) => { if (!empty()) return; e.preventDefault(); if (e.pointerType === 'mouse') jump(e.clientX, e.clientY); else { const b = btn.getBoundingClientRect(); jump(b.left + b.width / 2, b.top + b.height / 2); } });
    // Enter key or any click that still gets through: no login, just a shake and a pointer to the empty field.
    form.addEventListener('submit', (e) => { if (nudge()) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    fields.forEach((f) => f.addEventListener('input', refresh));
    refresh();
    // Browsers that autofill passwords fill the fields without an input event.
    setTimeout(refresh, 600); setTimeout(refresh, 1600);
    return { refresh };
  }
  /** Eye button that shows / hides a password field. */
  function pwToggle(input) {
    if (!input || input.dataset.eye) return; input.dataset.eye = '1';
    const wrap = document.createElement('div'); wrap.className = 'pw-wrap';
    input.replaceWith(wrap); wrap.appendChild(input);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-eye'; b.setAttribute('aria-label', t('show_password')); b.setAttribute('aria-pressed', 'false');
    b.innerHTML = svg('eye'); wrap.appendChild(b);
    b.addEventListener('click', () => { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', t(show ? 'hide_password' : 'show_password')); b.classList.toggle('on', show); input.focus(); });
  }

  // Any password box anywhere (forms, pop-ups, admin screens) gets the eye automatically, including ones added later.
  function attachPwToggles(root = document) {
    if (root.nodeType !== 1 && root !== document) return;
    if (root.matches && root.matches('input[type="password"]')) pwToggle(root);
    root.querySelectorAll && root.querySelectorAll('input[type="password"]:not([data-eye])').forEach(pwToggle);
  }
  if (typeof MutationObserver === 'function') {
    const startPw = () => {
      attachPwToggles();
      new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) attachPwToggles(n); })
        .observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) startPw(); else document.addEventListener('DOMContentLoaded', startPw, { once: true });
  }

  // ---------------------------------------------------------------- states
  const skeleton = (n = 3, cls = 'skel-card') => `<div class="grid g3" aria-busy="true" aria-label="${h(t('loading'))}">${Array.from({ length: n }, () => `<div class="skel ${cls}"></div>`).join('')}</div>`;
  const emptyState = ({ icon = 'cal', title = t('empty_title'), text = '', action = '', level = 3 } = {}) => `<div class="empty">${emptyArt(icon)}<h${level} class="empty-title">${h(title)}</h${level}>${text ? `<p>${h(text)}</p>` : ''}${action}</div>`;
  function errorState(el, err, retry) {
    el.innerHTML = `<div class="state-err" role="alert"><span>${svg(err.network ? 'warn' : 'info')} ${h(err.network ? t('err_offline') : err.message)}</span>${retry ? `<button class="btn btn-sm btn-glass" type="button">${svg('refresh')} ${h(t('retry'))}</button>` : ''}</div>`;
    if (retry) $('button', el).addEventListener('click', retry);
  }
  /** load(el, fn): shows skeleton, runs fn, shows error with retry on failure. */
  // v8.28 Live slots: while a page that shows slots is open and visible, ask the server every 4 s whether ANY slot changed
  // (GET /api/public/slots-rev, a few bytes). Only when it moved does the page re-read its slots — so an admin / walk-in
  // booking, a cancellation, an expired hold or a maintenance block shows on every open screen within seconds.
  const slotSubs = new Set(); let slotRev = null, slotT = 0;
  async function slotTick() {
    slotT = 0;
    if (!slotSubs.size) return;
    if (document.visibilityState === 'visible') {
      try {
        const r = await fetch('/api/public/slots-rev', { cache: 'no-store', credentials: 'same-origin' });
        if (r.ok) { const { rev } = await r.json(); const was = slotRev; slotRev = rev; if (was !== null && rev !== was) [...slotSubs].forEach((f) => { try { f(); } catch { /* one page's refresh never stops the others */ } }); }
      } catch { /* offline: try again on the next tick */ }
    }
    if (slotSubs.size && !slotT) slotT = setTimeout(slotTick, slotGap());
  }
  // every 4 s while someone is using the page; every 15 s once it has been left untouched for 90 s (a screen left open on
  // a counter or a phone on the table), so an idle tab costs a quarter of the requests; nothing while the tab is hidden
  let slotActive = Date.now();
  ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach((ev) => addEventListener(ev, () => { slotActive = Date.now(); }, { passive: true, capture: true }));
  const slotGap = () => (Date.now() - slotActive < 90000 ? 4000 : 15000);
  /** Run fn whenever any slot changes on the server (until the page is left). */
  function onSlots(fn) { slotSubs.add(fn); life.onLeave(() => slotSubs.delete(fn)); slotActive = Date.now(); if (!slotT) slotT = setTimeout(slotTick, slotRev === null ? 300 : 4000); }
  async function load(el, fn, { skel = skeleton(3) } = {}) {
    el.innerHTML = skel;
    try { await fn(); } catch (e) { if (e.status === 401 && e.code !== 'guest_verify') return; errorState(el, e, () => load(el, fn, { skel })); }
  }
  /**
   * swap(el, fn): page change inside a dashboard without gaps. The old page softly dims while the next one loads
   * (no blank flash), a skeleton appears only if loading takes longer than 600 ms, and the new page rises in once,
   * slightly staggered. A newer swap cancels an older one. Reduced motion = plain instant swap.
   * Resolves true when this swap is still the current one.
   */
  async function swap(el, fn, { skel = skeleton(3) } = {}) {
    const rm = reducedMotion();
    const token = (el._swap = (el._swap || 0) + 1);
    const live = () => el._swap === token;
    el.classList.add('swap-host');
    let entered = false;
    el.classList.remove('view-enter', 'view-loading');
    if (el.childElementCount && !rm) el.classList.add('view-leave');
    const mo = new MutationObserver(() => enter());
    let skT = null;
    function enter() {
      if (entered || !live()) return;
      entered = true; clearTimeout(skT); mo.disconnect();
      el.classList.remove('view-leave', 'view-loading');
      if (!rm) { el.classList.add('view-enter'); clearTimeout(el._enterT); el._enterT = setTimeout(() => el.classList.remove('view-enter'), 900); }
    }
    mo.observe(el, { childList: true });
    skT = setTimeout(() => {
      if (entered || !live()) return;
      el.innerHTML = skel; mo.takeRecords(); // the skeleton is not "the new page"
      el.classList.remove('view-leave'); el.classList.add('view-loading');
    }, el.childElementCount ? 600 : 0);
    try { await fn(); }
    catch (e) { if (!live()) return false; enter(); if (e.status === 401 && e.code !== 'guest_verify') return false; errorState(el, e, () => swap(el, fn, { skel })); }
    finally { if (live()) enter(); mo.disconnect(); }
    return live();
  }
  /** Theme change as a soft circular wipe from the button that was pressed (View Transitions; instant fallback). */
  function themeWipe(ev, apply) {
    if (!document.startViewTransition || reducedMotion()) return apply();
    const b = ev && ev.currentTarget && ev.currentTarget.getBoundingClientRect ? ev.currentTarget.getBoundingClientRect() : null;
    const x = b ? b.left + b.width / 2 : innerWidth - 40, y = b ? b.top + b.height / 2 : 40;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('theme-wipe');
    const vt = document.startViewTransition(apply);
    vt.finished.finally(() => root.classList.remove('theme-wipe'));
    vt.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 650, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  }

  // ---------------------------------------------------------------- status badges (text + icon + colour)
  const BADGE = {
    pending: ['b-warn', 'clock'], temporary_hold: ['b-warn', 'clock'], pending_payment: ['b-warn', 'wallet'], pending_verification: ['b-info', 'clock'], pending_approval: ['b-info', 'clock'], on_hold: ['b-warn', 'clock'], coming_soon: ['b-info', 'star'],
    approved: ['b-ok', 'check'], verified: ['b-ok', 'check'], paid: ['b-ok', 'check'], partially_paid: ['b-info', 'wallet'], covered_by_series: ['b-ok', 'repeat'],
    rejected: ['b-bad', 'ban'], cancelled: ['b-bad', 'ban'], expired: ['', 'ban'], no_show: ['b-bad', 'ban'], void: ['b-bad', 'ban'],
    completed: ['b-accent', 'flag'], used: ['b-accent', 'flag'], unpaid: ['b-warn', 'wallet'], refunded: ['b-info', 'refresh'], partially_refunded: ['b-info', 'refresh'],
    requested: ['b-warn', 'clock'], open: ['b-ok', 'check'], full: ['b-info', 'users'], closed: ['', 'ban'], hidden: ['b-bad', 'eye'], draft: ['', 'edit'], registration: ['b-ok', 'users'], upcoming: ['b-info', 'cal'], awaiting_results: ['b-info', 'clock'], ongoing: ['b-accent', 'bolt'],
    withdrawn: ['', 'ban'], available: ['b-ok', 'check'], low_stock: ['b-warn', 'warn'], sold_out: ['b-bad', 'ban'], unavailable: ['', 'ban'], active: ['b-ok', 'check'], blocked: ['b-bad', 'ban'], disabled: ['b-bad', 'ban'],
    generated: ['b-info', 'check'], queued: ['b-info', 'clock'], sent: ['b-ok', 'check'], failed: ['b-bad', 'warn'], not_configured: ['b-warn', 'info'], matched: ['b-ok', 'check'], unmatched: ['b-warn', 'clock'], needs_review: ['b-warn', 'warn'], ignored: ['', 'ban'],
  };
  function badge(status, label) {
    const [cls, icon] = BADGE[status] || ['', 'info'];
    return `<span class="badge ${cls}">${svg(icon)}${h(label || t('s_' + status) || status)}</span>`;
  }
  // Facility state shown to customers: open (bookable), coming soon, or closed (on hold).
  const facState = (a) => (a.active ? ['open', t('open_for_booking')] : a.status === 'coming_soon' ? ['coming_soon', t('coming_soon')] : ['closed', t('temporarily_closed')]);
  // Phones only: Food & Drinks shown among the facilities, opening the shop's food section.
  const foodTile = (cls = '') => `<a class="sport-tile food-tile phone-only ${cls}" href="/shop.html?section=food"><img src="/assets/menu/cold-coffee.webp" alt="" loading="lazy" decoding="async" width="640" height="640">
    <span class="st-name">${h(t('shop_food'))}</span><span class="st-from">${h(t('food_tile_d'))}</span></a>`;
  // "Change password" stays a single button; the fields open below it only when asked, and close again on Cancel / save.
  function pwPanel(btn, form, cancel) {
    if (!btn || !form) return;
    const set = (open) => {
      form.hidden = !open; btn.hidden = open; btn.setAttribute('aria-expanded', String(open));
      if (open) { form.classList.remove('pw-in'); void form.offsetWidth; form.classList.add('pw-in'); form.querySelector('input')?.focus(); }
      else { form.reset(); form.querySelectorAll('.form-err').forEach((e) => (e.hidden = true)); form.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid')); btn.focus(); }
    };
    btn.addEventListener('click', () => set(true));
    cancel?.addEventListener('click', () => set(false));
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  }
  // Pop-up time picker: a round clock face (12 hours), AM / PM and :00 :15 :30 :45. The field always holds a real time
  // ("8:00 PM"), so a grey example can never be mistaken for an answer. Keyboard: Enter/Space opens, arrows move, Esc closes.
  function timePicker(input, { value } = {}) {
    if (!input || input.dataset.tp) return;
    input.dataset.tp = '1';
    const parse = (s) => { const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(String(s || '').trim()); return m ? { h: +m[1] % 12 || 12, m: +m[2], ap: m[3].toUpperCase() } : null; };
    const fmt = (v) => `${v.h}:${String(v.m).padStart(2, '0')} ${v.ap}`;
    let v = parse(value) || parse(input.value);
    if (!v) { const n = new Date(); const hr = (n.getHours() + 1) % 24; v = { h: hr % 12 || 12, m: 0, ap: hr < 12 ? 'AM' : 'PM' }; }
    input.value = fmt(v); input.readOnly = true; input.removeAttribute('placeholder');
    input.setAttribute('aria-haspopup', 'dialog'); input.setAttribute('aria-expanded', 'false'); input.classList.add('tp-input');
    const wrap = document.createElement('div'); wrap.className = 'tp-wrap';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    const icon = document.createElement('span'); icon.className = 'tp-ico'; icon.setAttribute('aria-hidden', 'true'); icon.innerHTML = svg('clock'); wrap.appendChild(icon);
    const pop = document.createElement('div'); pop.className = 'tp-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', t('time'));
    const place = () => {
      const r = input.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
      const left = Math.max(8, Math.min(r.left, innerWidth - pw - 8));
      const below = r.bottom + 6 + ph <= innerHeight - 8 || r.top - 6 - ph < 8;
      pop.style.left = left + 'px'; pop.style.top = Math.max(8, below ? r.bottom + 6 : r.top - 6 - ph) + 'px';
    };
    const paint = () => {
      const hours = Array.from({ length: 12 }, (_, i) => i + 1).map((hr) => {
        const a = (hr % 12) * 30 * Math.PI / 180; const x = 50 + 39 * Math.sin(a), y = 50 - 39 * Math.cos(a);
        return `<button type="button" class="tp-h ${hr === v.h ? 'on' : ''}" data-h="${hr}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%" aria-pressed="${hr === v.h}" aria-label="${hr} ${v.ap}">${digits(hr)}</button>`;
      }).join('');
      const ang = (v.h % 12) * 30;
      pop.innerHTML = `<div class="tp-top"><b class="tp-now num">${h(digits(fmt(v)))}</b><div class="tp-ap" role="group" aria-label="AM / PM">${['AM', 'PM'].map((x) => `<button type="button" data-ap="${x}" class="${x === v.ap ? 'on' : ''}" aria-pressed="${x === v.ap}">${x}</button>`).join('')}</div></div>
        <div class="tp-face"><span class="tp-hand" style="transform:rotate(${ang}deg)"></span><span class="tp-pin"></span>${hours}</div>
        <div class="tp-min" role="group" aria-label="Minutes">${[0, 15, 30, 45].map((m) => `<button type="button" data-m="${m}" class="${m === v.m ? 'on' : ''}" aria-pressed="${m === v.m}">:${digits(String(m).padStart(2, '0'))}</button>`).join('')}</div>
        <div class="tp-foot"><button type="button" class="btn btn-primary btn-sm" data-done>${h(t('done') || 'Done')}</button></div>`;
    };
    const set = (k, x) => { v[k] = x; input.value = fmt(v); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
      input.removeAttribute('aria-invalid'); const err = wrap.closest('.field')?.querySelector('.field-err, .err'); if (err) err.textContent = ''; paint(); pop.querySelector(k === 'h' ? '.tp-h.on' : k === 'm' ? '.tp-min .on' : '.tp-ap .on')?.focus(); };
    // The pop-up sits on the page itself (fixed, next to the field) so a dialog's scroll area can never cut it off.
    const host = () => input.closest('dialog, .modal-back') || document.body;
    const open = () => { if (!pop.hidden) return; paint(); host().appendChild(pop); pop.hidden = false; place(); input.setAttribute('aria-expanded', 'true'); wrap.classList.add('open');
      addEventListener('resize', place); addEventListener('scroll', place, true); pop.querySelector('.tp-h.on')?.focus(); };
    const close = (focus = true) => { if (pop.hidden) return; pop.hidden = true; wrap.classList.remove('open'); input.setAttribute('aria-expanded', 'false');
      removeEventListener('resize', place); removeEventListener('scroll', place, true); if (focus) input.focus(); };
    input.addEventListener('click', () => (pop.hidden ? open() : close()));
    icon.addEventListener('click', () => (pop.hidden ? open() : close()));
    input.addEventListener('keydown', (e) => { if (['Enter', ' ', 'ArrowDown'].includes(e.key)) { e.preventDefault(); open(); } });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.h) set('h', +b.dataset.h); else if (b.dataset.m) set('m', +b.dataset.m); else if (b.dataset.ap) set('ap', b.dataset.ap); else if (b.hasAttribute('data-done')) close();
    });
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.target.classList.contains('tp-h') && ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault(); const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1; set('h', ((+e.target.dataset.h - 1 + d + 12) % 12) + 1);
      }
    });
    document.addEventListener('pointerdown', (e) => { if (!wrap.contains(e.target) && !pop.contains(e.target)) close(false); });
  }
  async function pickGame() {
    const inf = await info().catch(() => null);
    const acts = (inf && inf.activities) || [];
    if (!acts.length) { go('/book.html'); return; }
    const tile = (a) => {
      const [st, lbl] = facState(a);
      const sub = a.active ? fromText(a) : lbl;
      return `<a class="pick-tile${a.active ? '' : ' off'}" ${a.active ? `href="/book.html?activity=${encodeURIComponent(a.code)}"` : 'aria-disabled="true" tabindex="-1"'} data-tone="${h(a.code)}">
        <span class="pick-ph">${picture('activity-' + a.code, { fallback: a.code, sizes: '200px' })}</span><span class="pick-tx"><b>${h(pick(a, 'name'))}</b><small class="${st}">${h(sub)}</small></span></a>`;
    };
    await modal({ title: t('choose_game'), wide: true, body: `<p class="muted" style="margin:0 0 12px">${h(t('choose_game_d'))}</p><div class="pick-grid">${acts.map(tile).join('')}</div>`,
      actions: [], onOpen: (m) => m.querySelector('.pick-tile:not(.off)')?.focus() });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
    let u; try { u = new URL(a.href, location.href); } catch { return; }
    if (u.origin !== location.origin || u.pathname !== '/book.html' || u.search || location.pathname === '/book.html' || document.body.classList.contains('admin')) return;
    e.preventDefault(); pickGame();
  });
  const sampleTag = (on) => (on ? `<span class="sample-tag" title="${h(t('sample_hint'))}">${h(t('sample'))}</span>` : '');
  // v8.25 why tournament registration is closed (server reason code from the shared rule), in the current language
  const regReason = (x) => (x && x.reg_reason ? t('reg_why_' + x.reg_reason, { d: x.deadline ? fmtYmd(x.deadline) : '' }) : '');

  // ---------------------------------------------------------------- motion helpers
  // Reveal-on-scroll. IntersectionObserver alone misses elements that a fast flick moves past within one frame (they would
  // stay invisible), so every pending element whose top has reached the viewport — or already passed it — is shown.
  const pendingReveal = new Set();
  let revealQueued = false;
  function revealCheck() {
    revealQueued = false;
    // At the bottom of the page there is no more scrolling to trigger it, so anything visible is shown.
    const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
    const limit = atEnd ? innerHeight : innerHeight * 0.94;
    let n = 0;
    for (const el of pendingReveal) {
      if (!el.isConnected) { pendingReveal.delete(el); continue; }
      if (el.getBoundingClientRect().top < limit) {
        el.style.transitionDelay = `${Math.min(n++, 5) * 55}ms`;
        el.classList.add('in'); pendingReveal.delete(el);
      }
    }
  }
  const queueReveal = () => { if (!revealQueued && pendingReveal.size) { revealQueued = true; requestAnimationFrame(revealCheck); } };
  addEventListener('scroll', queueReveal, { passive: true });
  addEventListener('resize', queueReveal, { passive: true });
  function reveal(scope = document) {
    const els = $$('.reveal:not(.in)', scope);
    if (window.NX7Motion) setTimeout(() => window.NX7Motion.scan(scope), 30);
    tmScan(scope);
    if (reducedMotion() || (root.classList.contains('tm-sda') && document.body.dataset.page !== 'account')) { els.forEach((e) => e.classList.add('in')); return; }
    els.forEach((e) => pendingReveal.add(e));
    queueReveal();
    // Safety net: nothing may stay hidden (e.g. a tab restored in the background, print, or a missed frame).
    setTimeout(() => { if (document.visibilityState !== 'visible') pendingReveal.forEach((e) => e.classList.add('in')); else queueReveal(); }, 2500);
  }
  function counters(scope = document) {
    for (const el of $$('[data-count]', scope)) {
      const end = Number(el.dataset.count) || 0, isMoney = el.dataset.money === '1';
      const out = (v) => { el.textContent = isMoney ? money(Math.round(v)) : num(Math.round(v)); };
      if (reducedMotion() || end === 0) { out(end); continue; }
      const t0 = performance.now(), dur = 900;
      const step = (now) => { const p = Math.min(1, (now - t0) / dur); out(end * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }
  }
  function confetti() {
    if (reducedMotion()) return;
    const host = document.createElement('div'); host.className = 'confetti'; host.setAttribute('aria-hidden', 'true');
    const colors = ['#B7F34A', '#F4F6F2', '#8BE59A', '#FFD166', '#2E7D5B'];
    for (let i = 0; i < 70; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + 'vw'; p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', (Math.random() * 200 - 100) + 'px'); p.style.setProperty('--rot', (Math.random() * 900 - 450) + 'deg');
      p.style.animationDelay = Math.random() * 400 + 'ms'; p.style.animationDuration = 1300 + Math.random() * 1200 + 'ms';
      host.appendChild(p);
    }
    document.body.appendChild(host); setTimeout(() => host.remove(), 3000);
  }
  // Tap ripple on buttons (transform/opacity only).
  document.addEventListener('pointerdown', (e) => {
    if (reducedMotion()) return;
    const b = e.target.closest('.btn, .chip, .slot, .day, .unit, .icon-btn');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height);
    const span = document.createElement('span'); span.className = 'ripple';
    span.style.width = span.style.height = s + 'px'; span.style.left = e.clientX - r.left - s / 2 + 'px'; span.style.top = e.clientY - r.top - s / 2 + 'px';
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.appendChild(span); setTimeout(() => span.remove(), 600);
  }, { passive: true });
  /** Sliding indicator under tabs / nav: el = container, ind = indicator element. */
  function slideTo(container, active, ind, { vertical = false } = {}) {
    if (!active || !ind) { if (ind) ind.style.opacity = '0'; return; }
    // v7.8: layout units only (offsetLeft / offsetWidth). The phone page zoom (.84 / .9) shrinks getBoundingClientRect()
    // values, which put the underline in the wrong place on Community and My Bookings. Both values are relative to the
    // tab bar (position: relative), and the indicator scrolls with the tabs, so no scroll offset is needed.
    const pos = (el, stop) => { let x = 0, y = 0, n = el; while (n && n !== stop) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; } return [x, y, n]; };
    let [x, y, hit] = pos(active, container);
    if (hit !== container) { const [cx, cy] = pos(container, null); const [ax, ay] = pos(active, null); x = ax - cx - container.clientLeft; y = ay - cy - container.clientTop; }
    ind.style.opacity = '1'; ind.style.width = active.offsetWidth + 'px';
    ind.style.transform = `translateX(${x}px)${vertical ? ` translateY(${y}px)` : ''}`;
  }
  function tabs(el, onChange) {
    const ind = document.createElement('span'); ind.className = 'ind'; el.appendChild(ind);
    const btns = $$('button[role="tab"], a[role="tab"]', el);
    const set = (b, fire = true) => { btns.forEach((x) => x.setAttribute('aria-selected', x === b ? 'true' : 'false')); slideTo(el, b, ind); if (fire) onChange && onChange(b.dataset.tab, b); };
    btns.forEach((b) => b.addEventListener('click', () => set(b)));
    // v8.20 read the selection when the frame runs: a page that picks a tab straight away (#register) must keep it
    requestAnimationFrame(() => set(btns.find((b) => b.getAttribute('aria-selected') === 'true') || btns[0], false));
    const resync = () => slideTo(el, btns.find((b) => b.getAttribute('aria-selected') === 'true'), ind);
    life.on(window, 'resize', resync);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resync); // widths change when the web font arrives
    if (window.ResizeObserver) life.observe(new ResizeObserver(resync)).observe(el);
    return { set: (k) => { const b = btns.find((x) => x.dataset.tab === k); if (b) set(b); } };
  }

  // ---------------------------------------------------------------- charts (v7.7: one engine for the whole site)
  // Bars are drawn at the real pixel width of their box (text stays 11px on phones instead of shrinking or swelling
  // with the picture) and redrawn when the box changes size. The axis numbers get their own column (measured from the
  // longest label), big values are shortened (৳12.5k), bottom labels are spaced so they never overlap, and hovering or
  // tapping a column shows a value pill. Motion: bars grow from the axis (transform only).
  const compact = (v) => { const a = Math.abs(v); return a >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : a >= 1000 ? +(v / 1000).toFixed(a >= 1e4 ? 0 : 1) + 'k' : String(Math.round(v * 10) / 10); };
  const niceStep = (v) => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
  const CHART_COLORS = ['var(--chart-1, var(--accent))', 'var(--chart-3, var(--info))', 'var(--chart-4, var(--warn))', 'var(--ok)', 'var(--bad)', 'var(--neutral)'];
  function barsSvg(W, rows, series, { label = (r) => r.short || r.label, money = false, colorOf = null, aria = '', integer = false } = {}) {
    const H = W < 460 ? 210 : 240;
    const max = Math.max(integer ? 2 : 1, ...rows.flatMap((r) => series.map((x) => r[x.k] || 0)));
    const step = integer ? Math.max(1, Math.ceil(max / 4)) : niceStep(max / 4), top = step * 4;
    const ax = (v) => (money ? '৳' : '') + compact(v);
    const P = { l: Math.max(26, ...[0, 1, 2, 3, 4].map((i) => ax(step * i).length * 6.6 + 12)), r: 8, t: 14, b: 28 };
    const cw = (W - P.l - P.r) / Math.max(1, rows.length);
    const gw = Math.min(cw * 0.72, series.length > 1 ? 14 * series.length + 6 : 44), gap = series.length > 1 ? 3 : 0;
    const bw = Math.max(2, (gw - gap * (series.length - 1)) / series.length);
    const y = (v) => P.t + (H - P.t - P.b) * (1 - v / top);
    const longest = Math.max(1, ...rows.map((r) => String(label(r)).length));
    const every = Math.max(1, Math.ceil((longest * 6.6 + 10) / Math.max(1, cw)));
    let o = `<svg class="chart-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(aria || t('chart'))}">`;
    for (let i = 0; i <= 4; i++) o += `<line class="gl" x1="${P.l}" x2="${W - P.r}" y1="${y(step * i).toFixed(1)}" y2="${y(step * i).toFixed(1)}"/><text class="ya" x="${P.l - 8}" y="${(y(step * i) + 4).toFixed(1)}" text-anchor="end">${h(ax(step * i))}</text>`;
    const last = rows.length - 1, lastTick = Math.floor(last / every) * every;
    rows.forEach((r, i) => {
      const x0 = P.l + i * cw + (cw - gw) / 2;
      series.forEach((x, j) => {
        const v = Math.max(0, r[x.k] || 0), yy = y(v), hh = y(0) - yy;
        if (hh > 0.5) o += `<rect class="bar" x="${(x0 + j * (bw + gap)).toFixed(1)}" y="${yy.toFixed(1)}" width="${bw.toFixed(1)}" height="${hh.toFixed(1)}" rx="${Math.min(5, bw / 2).toFixed(1)}" style="fill:${colorOf ? colorOf(i, j) : x.color || CHART_COLORS[j]}"/>`;
      });
      if (i % every === 0 || (i === last && last - lastTick >= every * 0.8)) o += `<text class="xa" x="${(P.l + i * cw + cw / 2).toFixed(1)}" y="${H - 9}" text-anchor="middle">${h(label(r))}</text>`;
      o += `<rect class="hit" data-i="${i}"${series.every((x) => !((r[x.k] || 0) > 0)) ? ' data-z="1"' : ''} x="${(P.l + i * cw).toFixed(1)}" y="${P.t}" width="${cw.toFixed(1)}" height="${H - P.t - P.b}" fill="transparent"/>`;
    });
    return o + '</svg>';
  }
  /** Live chart in `host`: draw(width) -> SVG; tip(i) -> HTML of the value pill for column i.
   * v8.1 tooltip rules (dashboard-wide): only ONE tooltip is open at a time on the whole page; touch drags that scroll
   * the page never open one (touch opens on a real tap only); columns whose values are all zero (data-z) never pin one;
   * it closes on scroll, on a tap outside, on Escape and when the pointer leaves; the pill wraps instead of being cut off.
   * opts.place = 'top' (pill above the plot, default) | 'point' (pill next to the hovered shape, e.g. donut slices). */
  const chartTip = { cur: null, hide() { const c = chartTip.cur; chartTip.cur = null; if (c) c(); } };
  addEventListener('scroll', () => chartTip.hide(), { passive: true, capture: true });
  document.addEventListener('pointerdown', (e) => { if (chartTip.cur && !(e.target.closest && e.target.closest('.chart-box.tip-on'))) chartTip.hide(); }, { capture: true, passive: true });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') chartTip.hide(); });
  function mountChart(host, draw, tip, { place = 'top' } = {}) {
    host.classList.add('chart-box');
    host.innerHTML = '<div class="chart-plot"></div><div class="chart-tip" role="status" hidden></div>';
    const plot = host.firstChild, pill = host.lastChild;
    let w = 0, onIdx = -1;
    const off = () => { pill.hidden = true; onIdx = -1; host.classList.remove('tip-on'); plot.querySelectorAll('.hit.on').forEach((n) => n.classList.remove('on')); };
    const close = () => { if (chartTip.cur === off) chartTip.cur = null; off(); };
    const paint = () => { const nw = Math.floor(host.clientWidth); if (nw > 40 && nw !== w) { w = nw; plot.innerHTML = draw(w); close(); } };
    if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(paint)).observe(host);
    paint();
    const show = (hit) => {
      if (!tip) return;
      const i = +hit.dataset.i;
      if (hit.dataset.z === '1') { close(); return; }        // nothing to say about an empty column
      const html = tip(i); if (!html) { close(); return; }
      if (chartTip.cur !== off) chartTip.hide();               // another chart's tooltip closes first
      chartTip.cur = off; onIdx = i; host.classList.add('tip-on');
      pill.innerHTML = html; pill.hidden = false;
      pill.style.maxWidth = Math.max(120, w - 8) + 'px';      // never wider than the chart: it wraps instead of clipping
      const bx = hit.getBBox(), pw = pill.offsetWidth, ph = pill.offsetHeight;
      const x = Math.max(4, Math.min(w - pw - 4, bx.x + bx.width / 2 - pw / 2));
      const y = place === 'point' ? Math.max(0, bx.y + bx.height / 2 - ph - 10) : 0;
      pill.style.transform = `translate3d(${x.toFixed(0)}px, ${y.toFixed(0)}px, 0)`;
      plot.querySelectorAll('.hit.on').forEach((n) => n.classList.remove('on')); hit.classList.add('on');
    };
    const hitOf = (e) => e.target.closest && e.target.closest('.hit');
    plot.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; const hit = hitOf(e); if (hit) show(hit); else close(); });
    // Touch / pen: only a real tap (the browser does not send "click" after a scroll drag). Tapping the open column closes it.
    plot.addEventListener('click', (e) => { const hit = hitOf(e); if (!hit) { close(); return; } if (+hit.dataset.i === onIdx && e.pointerType !== 'mouse') close(); else show(hit); });
    plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') close(); });
    return { redraw() { w = 0; paint(); }, close };
  }
  /**
   * Bar chart as HTML (any page). It is drawn as soon as it is on the page.
   * rows: [{label, short?, ...values}] · series: [{k, label, color?}] (or the old keys/labels options).
   */
  const pendingCharts = new Map(); let chartSeq = 0, chartTimer = null;
  const flushCharts = () => {
    chartTimer = null;
    for (const [id, spec] of pendingCharts) {
      const el = document.getElementById(id);
      if (el) { pendingCharts.delete(id); mountChart(el, (w) => barsSvg(w, spec.rows, spec.series, spec.opts), spec.tip); }
      else if (++spec.tries > 30) pendingCharts.delete(id);
    }
    if (pendingCharts.size) chartTimer = requestAnimationFrame(flushCharts);
  };
  function barChart(rows, { keys = null, labels = [], series = null, fmt = (v) => num(v), money: isMoney = null, label = null, aria = '', colorOf = null, integer = false } = {}) {
    const ser = series || (keys || ['v']).map((k, j) => ({ k, label: labels[j] || '', color: CHART_COLORS[j] }));
    const moneyAxis = isMoney != null ? isMoney : String(fmt(1)).includes('৳');
    const id = 'nxc' + (++chartSeq);
    const tip = (i) => { const r = rows[i]; return `<b>${h(r.label)}</b>${ser.map((x) => `<span>${ser.length > 1 || x.label ? `<i style="background:${x.color}"></i>${h(x.label)} ` : ''}${h(fmt(r[x.k] || 0))}</span>`).join('')}`; };
    pendingCharts.set(id, { rows, series: ser, tip, tries: 0, opts: { label: label || ((r) => r.short || r.label), money: moneyAxis, aria, colorOf, integer } });
    queueMicrotask(flushCharts); if (!chartTimer) chartTimer = requestAnimationFrame(flushCharts);
    const legend = ser.some((x) => x.label) && ser.length > 1 ? `<div class="chart-legend">${ser.map((x) => `<span><i style="background:${x.color}"></i>${h(x.label)}</span>`).join('')}</div>` : '';
    return `<div class="chart-box" id="${id}"><div class="chart-plot" style="height:${rows.length ? 240 : 0}px"></div></div>${legend}`;
  }
  function donut(parts, { size = 140, fmt = (v) => num(v), center = null } = {}) {
    const total = parts.reduce((a, p) => a + p.value, 0), r = 52, C = 2 * Math.PI * r;
    let off = 0;
    const segs = parts.map((p, i) => { const len = total ? (p.value / total) * C : 0; const s = `<circle class="seg" cx="70" cy="70" r="${r}" stroke="${CHART_COLORS[i % CHART_COLORS.length]}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)"><title>${h(p.label)}: ${h(fmt(p.value))}</title></circle>`; off += len; return s; }).join('');
    return `<div class="donut-wrap"><svg class="donut" viewBox="0 0 140 140" width="${size}" height="${size}" role="img" aria-label="${h(t('chart'))}"><circle cx="70" cy="70" r="${r}" stroke="var(--surface-2)"/>${segs}
      <text x="70" y="66" text-anchor="middle" class="donut-k">${h(center ? center[0] : t('total'))}</text><text x="70" y="86" text-anchor="middle" class="donut-v">${h(center ? center[1] : compact(total))}</text></svg>
      <ul class="donut-legend">${parts.map((p, i) => `<li><i style="background:${CHART_COLORS[i % CHART_COLORS.length]}"></i><span>${h(p.label)}</span><b>${h(fmt(p.value))}</b><small>${total ? Math.round((p.value / total) * 100) : 0}%</small></li>`).join('')}</ul></div>`;
  }

  // ---------------------------------------------------------------- Logo component (reads /public/brand only)
  function logoHtml({ mark = false, onDark = false } = {}) {
    const v = (brand && brand.version) || (settings && settings.brand_version) || 1;
    const name = (settings && settings.business_name) || 'Nexus7';
    if (mark) return `<img class="mark" src="/brand/logo-mark.svg?v=${v}" width="36" height="36" alt="${h(name)}">`;
    // v8.20 approved artwork: the PNG pixels as supplied; which version (ivory / charcoal) is decided by paintLogos from the
    // real surface behind it, before any image is requested (src is set there, so only one file is ever fetched).
    if (brand && brand.header) return `<img class="brand-art" data-art width="${brand.header.w}" height="${brand.header.h}" alt="${h(name)}" decoding="async">`;
    const theme = onDark || root.dataset.theme !== 'light' ? 'dark' : 'light';
    return `<img src="/brand/logo-lockup-${theme}.svg?v=${v}" data-lockup height="38" width="178" alt="${h(name)}">`;
  }
  // The header floats over photo heroes, where the light-on-dark logo is used in both themes.
  const overPhoto = () => !!document.querySelector('#main > .hero:first-child, #main > .page-hero.has-photo:first-child');
  // v8.20 colour of what is actually painted behind an element: its own and its ancestors' background colours composited
  // over the page colour (translucent glass headers included). Returns true for dark surfaces (ivory logo).
  function surfaceDark(el) {
    const paused = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { paused.push([e, e.style.transition]); e.style.transition = 'none'; }
    try { return surfaceDarkNow(el); } finally { for (const [e, tr] of paused) e.style.transition = tr; }
  }
  function surfaceDarkNow(el) {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const m = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      const a = m.length < 3 ? 0 : m[3] == null ? 1 : m[3];
      if (a > 0.01) { layers.push([m[0], m[1], m[2], a]); if (a >= 0.98) break; }
    }
    let c = root.dataset.theme === 'light' ? [244, 239, 231] : [15, 12, 10];
    for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, a] = layers[i]; c = [r * a + c[0] * (1 - a), g * a + c[1] * (1 - a), b * a + c[2] * (1 - a)]; }
    const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]) < 0.4;
  }
  const ART_SIZES = { head: '(max-width: 560px) 165px, 200px', small: '160px' };
  function paintArt(el, forceDark) {
    const img = el.querySelector('img[data-art]'); if (!img || !brand || !brand.header) return;
    const k = forceDark || surfaceDark(el) ? 'dark' : 'light';
    if (img.dataset.k === k) return;
    const v = brand.version || 1, base = brand.header.base + k + '-';
    img.dataset.k = k;
    img.sizes = el.closest('.site-head') ? ART_SIZES.head : ART_SIZES.small;
    img.srcset = brand.header.widths.map((w) => `${base}${w}.png?v=${v} ${w}w`).join(', ');
    img.src = `${base}360.png?v=${v}`;
  }
  function paintLogos() { $$('[data-logo]').forEach((el) => { if (el.dataset.logo !== 'mark' && brand && brand.header && el.querySelector('img[data-art]')) { paintArt(el, el.hasAttribute('data-on-dark')); return; } /* v8.20 keep the same image: only its file follows the surface */ el.innerHTML = logoHtml({ mark: el.dataset.logo === 'mark', onDark: (!!el.closest('body:not(.admin) .site-head') && overPhoto()) || (!!el.closest('.acc-menu') && root.dataset.theme !== 'light') || el.hasAttribute('data-on-dark') }); paintArt(el, el.hasAttribute('data-on-dark')); if (!el.getAttribute('href') && el.tagName === 'A') el.href = '/'; }); }
  // Header surface can change when the page scrolls: re-check the header logo against the final (not mid-fade) colour.
  function repaintHeadLogo(head) {
    const el = head && head.querySelector('[data-logo]'); if (!el || !el.querySelector('img[data-art]')) return;
    paintArt(el);
  }
  // Page content that arrives after the header (a photo hero) can change the header surface: check once it lands.
  let headMO = null;
  function watchHeadSurface(head) {
    const main = document.getElementById('main'); if (!main || !window.MutationObserver) return;
    if (!headMO) { let q = 0; headMO = new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; repaintHeadLogo(head); }); }); }
    headMO.disconnect(); headMO.observe(main, { childList: true }); // v8.26 re-attached when a page is switched in place
  }

  // ---------------------------------------------------------------- theme / language / motion
  function setTheme(th) { root.dataset.theme = th; LS.set('nx7_theme', th); paintLogos(); $$('[data-theme-ico]').forEach((b) => { b.innerHTML = svg(th === 'dark' ? 'sun' : 'moon'); }); document.dispatchEvent(new CustomEvent('nx7:theme')); }
  const toggleTheme = (ev) => { const next = root.dataset.theme === 'dark' ? 'light' : 'dark'; themeWipe(ev, () => setTheme(next)); };
  function setLang(l) { LS.set('nx7_lang', l); location.reload(); }
  // v8.20 virtual keyboard open (touch): sticky action bars step aside so they never cover the field, its error or Submit.
  if (matchMedia('(pointer: coarse)').matches) {
    const isField = (el) => el && el.matches && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select');
    document.addEventListener('focusin', (e) => { if (isField(e.target)) document.body.classList.add('kb-open'); });
    document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('kb-open'); }, 60));
  }
  function setMotion(reduced) { if (reduced) { root.dataset.motion = 'reduced'; LS.set('nx7_motion', 'reduced'); } else { delete root.dataset.motion; LS.del('nx7_motion'); } document.dispatchEvent(new CustomEvent('nx7:motion')); }

  // ---------------------------------------------------------------- PWA: install sheet, iOS guide, update prompt
  let deferredInstall = null;
  const isApp = () => root.classList.contains('app-mode');
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $$('[data-install]').forEach((b) => (b.hidden = false)); maybeOfferInstall(); });
  addEventListener('appinstalled', () => { deferredInstall = null; LS.set('nx7_installed', '1'); $$('[data-install]').forEach((b) => (b.hidden = true)); $('.install-sheet')?.remove(); toast(t('install_done')); });
  // Offer the app once the visitor has seen a few pages (never on the first page view, never again for 14 days after "Not now").
  function maybeOfferInstall() {
    if (isApp() || LS.get('nx7_installed') || document.documentElement.hasAttribute('data-admin')) return;
    const snooze = +(LS.get('nx7_install_snooze') || 0);
    if (snooze && Date.now() < snooze) return;
    const views = +(LS.get('nx7_views') || 0);
    if (views < 2) return;
    if (!deferredInstall && !(isIOS() && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios/i.test(navigator.userAgent))) return;
    setTimeout(() => installSheet(), 1800);
  }
  function installSheet() {
    if ($('.install-sheet') || isApp()) return;
    const ios = !deferredInstall && isIOS();
    const el = document.createElement('div');
    el.className = 'install-sheet';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', t('install_title'));
    el.innerHTML = `<div class="is-glow" aria-hidden="true"></div><div class="is-head"><img src="/brand/icon-192.png?v=${(brand && brand.version) || 1}" alt="" width="56" height="56"><div><b>${h(t('install_title'))}</b><span>${h(t('install_pitch'))}</span></div>
      <button class="icon-btn" type="button" data-x aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <ul class="is-perks"><li>${svg('bolt')}${h(t('install_perk_fast'))}</li><li>${svg('ticket')}${h(t('install_perk_voucher'))}</li><li>${svg('bell')}${h(t('install_perk_offline'))}</li></ul>
      ${ios ? `<ol class="is-steps"><li>${h(t('ios_step1'))} <span class="ios-share" aria-hidden="true">${svg('share')}</span></li><li>${h(t('ios_step2'))} <b>${h(t('ios_add_home'))}</b></li><li>${h(t('ios_step3'))}</li></ol>`
        : `<div class="row"><button class="btn btn-primary btn-lg" type="button" data-go>${svg('install')} ${h(t('install_now'))}</button><button class="btn btn-ghost" type="button" data-later>${h(t('not_now'))}</button></div>`}`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('on'));
    const close = (snoozeDays) => { if (snoozeDays) LS.set('nx7_install_snooze', String(Date.now() + snoozeDays * 864e5)); el.classList.remove('on'); setTimeout(() => el.remove(), 320); };
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x], [data-later]')) return close(14);
      if (e.target.closest('[data-go]') && deferredInstall) { deferredInstall.prompt(); const r = await deferredInstall.userChoice; deferredInstall = null; close(r.outcome === 'accepted' ? 0 : 14); }
    });
  }
  async function install() {
    if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $$('[data-install]').forEach((b) => (b.hidden = true)); return; }
    if (isIOS()) return installSheet();
    modal({ title: t('install_title'), body: `<div class="install-card"><img src="/brand/icon-192.png" alt=""><p>${h(t('install_other'))}</p></div>` });
  }
  try { LS.set('nx7_views', String(+(LS.get('nx7_views') || 0) + 1)); } catch { /* storage blocked */ }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    let wantUpdate = false; // v8.19.1: a downloaded new version is applied on its own (phones rarely close every tab)
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').then((reg) => {
      // A new version was downloaded in the background: offer a one-tap refresh (like an app update).
      // New version downloaded: switch to it at once. The page reloads by itself unless someone is typing in a form —
      // then a one-tap "Update now" bar is shown instead (the next page opened uses the new version anyway).
      const typing = () => [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea')].some((i) => i.value && i.closest('form, .modal, dialog'));
      const offer = (w) => { if (!w || !navigator.serviceWorker.controller) return;
        if (!typing()) { wantUpdate = true; w.postMessage('skipWaiting'); return; }
        const tb = document.createElement('div'); tb.className = 'update-bar'; tb.setAttribute('role', 'status');
        tb.innerHTML = `${svg('refresh')}<span>${h(t('update_ready'))}</span><button class="btn btn-sm btn-primary" type="button">${h(t('update_now'))}</button>`;
        tb.querySelector('button').addEventListener('click', () => { wantUpdate = true; w.postMessage('skipWaiting'); }); document.body.appendChild(tb); };
      if (reg.waiting) offer(reg.waiting);
      reg.update().catch(() => {}); // check for a new version on every visit, not only every 24 h
      reg.addEventListener('updatefound', () => { const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantUpdate && !reloaded) { reloaded = true; location.reload(); } });
      maybeOfferInstall(); // iPhone has no install event: the sheet shows the Share → Add to Home Screen steps instead
      // App-like: once the page is idle, the service worker quietly keeps every page ready on this device (not on Data Saver).
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 2500));
      navigator.serviceWorker.ready.then((r) => idle(() => { if (!(navigator.connection && navigator.connection.saveData) && r.active) r.active.postMessage('warm'); }, { timeout: 8000 })).catch(() => {});
    }).catch(() => {}));
  }
  function offlineWatch() {
    const show = (e) => { if (e && e.type === 'online') notify.ticker(t('back_online'), { kind: 'info', icon: 'bolt' }); let b = $('.offbar'); if (!navigator.onLine) { if (!b) { b = document.createElement('div'); b.className = 'offbar'; b.setAttribute('role', 'status'); b.textContent = t('offline_bar'); document.body.appendChild(b); } } else if (b) b.remove(); };
    addEventListener('online', show); addEventListener('offline', show); show();
  }

  // ---------------------------------------------------------------- shell
  const NAV = [['/', 'nav_home', 'home'], ['/facilities.html', 'nav_facilities', 'grid'], ['/availability.html', 'nav_availability', 'cal'], ['/tournaments.html', 'nav_tournaments', 'trophy'], ['/shop.html', 'nav_shop', 'coffee'], ['/community.html', 'nav_community', 'users'], ['/about.html', 'nav_contact', 'pin']];
  let me = null;
  // v8.26 offline during an in-place switch: keep the signed-in state we already know instead of "signed out"
  const whoami = () => api.get('/api/auth/me', { keep: true }).then((d) => { me = d; return d; }).catch(() => (me ? { ...me, offline: true } : { customer: null, offline: true }));
  const who = (w) => (w && w.customer ? 'c' + w.customer.id : 'guest');
  // Shell parts kept for in-place page switches (v8.26): built once per document, then only re-marked.
  const SH = { built: false, active: '', who: '', head: null, mn: null, pill: null, curA: null, dr: null, bn: null, tabs: [], items: [], layer: null, fx: null, drawer: null, syncCF: null };
  const isCur = (p, active) => p === active || (p !== '/' && String(active).startsWith(p.replace('.html', '')));
  const cleanActive = (a) => (pageKey(a) === '/' ? '/' : String(a || ''));
  function shell(opts = {}) { return SH.built ? shellUpdate(opts) : shellBuild(opts); }
  async function shellBuild({ active = location.pathname, bnav = true } = {}) {
    active = cleanActive(active);
    const whoP = whoami();
    const inf = await info().catch(() => null);
    const s = inf ? inf.settings : {};
    // test-mode banner. v8.26.5 added as soon as the settings are known, not after the sign-in check: pages draw their
    // content once the settings arrive, so on a slow phone a banner added later pushed what was already on screen down.
    if (s && s.go_live === false) document.body.insertAdjacentHTML('afterbegin', `<div class="testbar" role="region" aria-label="${h(t('test_mode'))}"><div class="wrap">${svg('warn')}<span>${h(t('test_banner'))}</span></div></div>`);
    const whoR = await whoP;
    const cur = (p) => (isCur(p, active) ? ' aria-current="page"' : '');
    const cust = whoR.customer;
    SH.active = active; SH.who = whoR.offline ? (LS.get('nx7_who') || 'guest') : who(whoR); if (!whoR.offline) LS.set('nx7_who', SH.who);
    document.body.insertAdjacentHTML('afterbegin', `<a class="skip" href="#main">${h(t('skip'))}</a>`);
    const head = document.createElement('header'); head.className = 'site-head';
    // v8.26 the clock, Book now and the menu button are always built and only shown or hidden per page (pageBits), so
    // the header never has to be rebuilt when a page is switched in place.
    head.innerHTML = `<div class="wrap bar"><a class="brand" href="/" data-logo aria-label="${h(s.business_name || 'Nexus7')}"></a>
      <nav class="mainnav" aria-label="${h(t('nav_main'))}"><span class="navpill" aria-hidden="true"></span>${NAV.map(([href, k]) => `<a href="${href}"${cur(href)}>${h(t(k))}</a>`).join('')}</nav>
      <div class="head-actions">
        <button class="icon-btn" type="button" data-install hidden aria-label="${h(t('install_title'))}">${svg('install')}</button>
        ${chronoHtml()}
        <button class="icon-btn lang-btn" type="button" id="langBtn" aria-label="${lang === 'bn' ? 'EN' : 'বাং'} – ${h(t('switch_lang'))}">${lang === 'bn' ? 'EN' : 'বাং'}</button>
        <button class="icon-btn" type="button" data-theme-ico id="themeBtn" aria-label="${h(t('switch_theme'))}">${svg(root.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
        ${cust ? `<a class="icon-btn" href="/account/#/notifications" aria-label="${h(t('nav_notifications'))}" id="bellBtn">${svg('bell')}</a>` : ''}
        <a class="btn btn-primary btn-sm btn-book" href="/book.html">${svg('plus')}<span>${h(t('book_now'))}</span></a>
        ${cust ? `<button class="icon-btn head-user" type="button" id="userBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="userMenu" aria-label="${h(t('nav_account'))}">${cust.photo ? `<img class="avatar" src="${h(cust.photo)}" alt="">` : svg('user')}</button>`
          : `<a class="icon-btn head-user" href="${h(loginHref())}" aria-label="${h(t('login'))}">${svg('user')}</a>`}
        <button class="icon-btn" type="button" id="menuBtn" aria-label="${h(t('menu'))}" aria-expanded="false" aria-controls="drawer">${svg('menu')}</button>
      </div></div>`;
    document.body.insertBefore(head, $('main'));
    SH.head = head;
    chronoLoad();
    if (cust) userMenu($('#userBtn'), cust);
    // drawer (the site menu). The account pages hide its button: they have their own account menu and the bottom bar (owner, v7.6)
    {
    const back = document.createElement('div'); back.className = 'drawer-back'; back.hidden = true;
    const dr = document.createElement('nav'); dr.className = 'drawer'; dr.id = 'drawer'; dr.setAttribute('aria-label', t('menu'));
    dr.innerHTML = `<div class="row between"><span data-logo></span><button class="icon-btn" type="button" data-close aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <div class="group">${h(t('explore'))}</div>${NAV.map(([href, k, ic]) => `<a class="navlink" href="${href}"${cur(href)}>${svg(ic)}${h(t(k))}</a>`).join('')}
      <a class="navlink" href="/track.html">${svg('search')}${h(t('nav_track'))}</a>
      <div class="group">${h(t('your_account'))}</div>
      ${cust ? `<a class="navlink" href="/account/">${svg('user')}${h(t('nav_dashboard'))}</a><a class="navlink" href="/account/#/bookings">${svg('cal')}${h(t('nav_my_bookings'))}</a><a class="navlink" href="/account/#/vouchers">${svg('ticket')}${h(t('nav_vouchers'))}</a><a class="navlink" href="#" data-logout>${svg('logout')}${h(t('logout'))}</a>`
        : `<a class="navlink" href="${h(loginHref())}">${svg('login')}${h(t('login'))}</a><a class="navlink" href="${h(loginHref('register'))}">${svg('user')}${h(t('register'))}</a><a class="navlink" href="${h(loginHref('guest'))}">${svg('phone')}${h(t('guest_mode'))}</a>`}
      <div class="group">${h(t('preferences'))}</div>
      <label class="switch" style="padding:0 14px"><input type="checkbox" id="motionSw" ${root.dataset.motion === 'reduced' ? 'checked' : ''}><span class="track"></span>${h(t('reduce_motion'))}</label>
      <div class="ck-pref" style="padding:0 14px"><span class="small">${h(t('clock_color'))}</span>${clockSwatches()}</div>
      <button class="navlink btn-ghost" type="button" data-install hidden style="border:0;background:none;font:inherit;cursor:pointer;text-align:left">${svg('install')}${h(t('install_title'))}</button>`;
    document.body.append(back, dr);
    // Closed = removed from layout (no sideways page width on phones, not reachable by Tab); shown just before sliding in.
    dr.hidden = true; let drT = 0;
    const open = (on) => { if (on === dr.classList.contains('on')) return; back.hidden = !on; clearTimeout(drT); if (on) { dr.hidden = false; void dr.offsetWidth; } else drT = setTimeout(() => { if (!dr.classList.contains('on')) dr.hidden = true; }, 420); requestAnimationFrame(() => { back.classList.toggle('on', on); dr.classList.toggle('on', on); }); $('#menuBtn').setAttribute('aria-expanded', String(on)); if (on) dr.querySelector('a,button').focus(); };
    $('#menuBtn').addEventListener('click', () => open(true));
    back.addEventListener('click', () => open(false)); dr.querySelector('[data-close]').addEventListener('click', () => open(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dr.classList.contains('on')) open(false); });
    $('#motionSw').addEventListener('change', (e) => setMotion(e.target.checked));
    SH.dr = dr; SH.drawer = open;
    }
    $('#langBtn').addEventListener('click', () => setLang(lang === 'bn' ? 'en' : 'bn'));
    lamp($('#themeBtn'));
    $$('[data-install]').forEach((b) => { b.hidden = !deferredInstall; b.addEventListener('click', install); });
    $$('[data-logout]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); logout(); }));
    // Header turns solid once the page scrolls (transparent over photo heroes at the top).
    let ticking = false;
    watchHeadSurface(head);
    const onScroll = () => { if (ticking) return; ticking = true; requestAnimationFrame(() => { const was = head.classList.contains('scrolled'); head.classList.toggle('scrolled', window.scrollY > 8); if (was !== head.classList.contains('scrolled')) repaintHeadLogo(head); ticking = false; }); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
    // nav pill follows hover/current (desktop)
    const mn = $('.mainnav'), pill = $('.navpill', mn);
    SH.mn = mn; SH.pill = pill; SH.curA = $('a[aria-current="page"]', mn);
    requestAnimationFrame(() => slideTo(mn, SH.curA, pill));
    $$('a', mn).forEach((a) => a.addEventListener('mouseenter', () => slideTo(mn, a, pill)));
    mn.addEventListener('mouseleave', () => slideTo(mn, SH.curA, pill));
    // bottom nav
    if (bnav) { // v7.2: the bottom bar stays after login, on the account pages too
      // v5.10 bottom bar: raised round "Book" button with the N7 mark on the left, five tabs, and a curved raised
      // panel with an orange edge that glides to the current tab (transform only).
      const items = [['/', 'nav_home', 'home'], ['/facilities.html', 'nav_facilities', 'grid'], ['/shop.html', 'nav_shop', 'store'], ['/availability.html', 'nav_slots', 'cal'], cust ? ['/account/', 'nav_acct_short', 'user'] : ['/login.html', 'login', 'user']];
      const bn = document.createElement('nav'); bn.className = 'bnav bnav3'; bn.setAttribute('aria-label', t('nav_bottom'));
      const idx = items.findIndex(([href]) => cur(href));
      bn.style.setProperty('--n', String(items.length));
      bn.innerHTML = `<a class="bn-book" href="/book.html" aria-label="${h(t('book_now'))}"><span class="bn-orb"><img class="bn-mark bn-mark-dark" src="/images/brand/n7-mark-dark-64.png" srcset="/images/brand/n7-mark-dark-64.png 2x, /images/brand/n7-mark-dark-96.png 3x" width="28" height="17" alt="" decoding="async"><img class="bn-mark bn-mark-light" src="/images/brand/n7-mark-light-64.png" srcset="/images/brand/n7-mark-light-64.png 2x, /images/brand/n7-mark-light-96.png 3x" width="28" height="18" alt="" decoding="async"><span class="bn-plus" aria-hidden="true">${svg('plus')}</span></span></a>
        <div class="bn-tabs"><span class="bn-court" aria-hidden="true"${idx < 0 ? ' hidden' : ''}></span>
        ${items.map(([href, k, ic], i) => `<a href="${href}" class="bn-tab"${i === idx ? ' aria-current="page"' : ''}>${svg(ic)}<span>${h(t(k))}</span></a>`).join('')}</div>`;
      { const ln = bn.querySelector('a[href="/login.html"]'); if (ln) ln.setAttribute('href', loginHref()); } // v8.20 come back here after login
      document.body.appendChild(bn);
      bn.classList.add('dock');
      SH.bn = bn; SH.items = items; SH.layer = bn.querySelector('.bn-court'); SH.tabs = [...bn.querySelectorAll('a.bn-tab')];
      // v8.23 Court Tab (owner's kit): one motion owner paints the active tab's outline, exterior glow and rear-shoulder
      // strands (court-motion.js). On a full page load the previous tab is handed over through sessionStorage so the
      // outline travels once from where the visitor tapped; v8.26 in-place switches move it directly (courtTo).
      let from = -1; try { from = Number(sessionStorage.getItem('nx7_bn_from') ?? -1); sessionStorage.removeItem('nx7_bn_from'); } catch { /* storage off */ }
      SH.tabs.forEach((a) => a.addEventListener('click', () => { try { sessionStorage.setItem('nx7_bn_from', String(SH.tabs.findIndex((x) => x.getAttribute('aria-current') === 'page'))); } catch { /* storage off */ } }));
      if (idx >= 0) courtTo(idx, { from: Number.isInteger(from) && from >= 0 && from < SH.tabs.length && from !== idx ? from : -1 });
      addEventListener('pageshow', (e) => { if (e.persisted && SH.fx) { const i = SH.tabs.findIndex((x) => x.getAttribute('aria-current') === 'page'); if (i >= 0) SH.fx.select(i, false); } }); // Back/Forward cache: settle on the real route
      let lastY = scrollY, ticking = false;
      addEventListener('scroll', () => {
        if (ticking) return; ticking = true;
        requestAnimationFrame(() => {
          const y = scrollY, dy = y - lastY;
          if (y < 60 || dy < -6) bn.classList.remove('bnav-hide'); else if (dy > 6) bn.classList.add('bnav-hide');
          if (Math.abs(dy) > 6 || y < 60) lastY = y; ticking = false;
        });
      }, { passive: true });
    } else document.body.classList.add('no-bnav');
    // v7.4 floating Chat button (signed-in players): right side, same shape as the Account Options button, opens the
    // Messages screen directly. Hidden on Messages itself and on the sign-in pages; unread count from the server.
    if (cust && !/^\/(login|chat)/.test(location.pathname)) {
      const cf = document.createElement('a'); cf.className = 'chat-float'; cf.href = '/messages.html'; cf.id = 'chatFloat';
      cf.setAttribute('aria-label', t('nav_messages'));
      cf.innerHTML = `${svg('chat')}<b class="chat-float-n" hidden></b>`;
      const cfNav = document.createElement('nav'); cfNav.className = 'chat-float-nav'; cfNav.setAttribute('aria-label', t('nav_messages')); // inside a landmark (a11y)
      cfNav.appendChild(cf); document.body.appendChild(cfNav);
      cf.addEventListener('click', () => { try { sessionStorage.setItem('nx7_msg_from', location.pathname + location.search + location.hash); } catch { /* storage off */ } });
      const syncCF = () => { const on = /^\/messages(\.html)?$/.test(location.pathname); cf.hidden = on; document.body.classList.toggle('on-messages', on); };
      addEventListener('hashchange', syncCF); syncCF(); SH.syncCF = syncCF;
      const countCF = () => api.get('/api/me/friends', { keep: true }).then((d) => {
        const n = (d.friends || []).reduce((a, f) => a + (f.unread || 0), 0), nb = cf.querySelector('b');
        nb.hidden = !n; nb.textContent = digits(n > 99 ? '99+' : n); NX7Bus.emit('chat:unread', n); cf.setAttribute('aria-label', n ? `${t('nav_messages')} · ${digits(n)} ${t('unread')}` : t('nav_messages'));
      }).catch(() => {});
      if (window.requestIdleCallback) requestIdleCallback(countCF, { timeout: 3000 }); else setTimeout(countCF, 1200);
      NX7Bus.on('chat:message', countCF); NX7Bus.on('chat:readlocal', countCF);
    }
    footer(s);
    pageBits();
    // v8.3: the bottom-left desktop corner bar (back / menu / top) is gone; the header menu and the browser cover it.
    paintLogos(); applyI18n(); reveal(); offlineWatch(); photoEditor();
    jellify(document); jellyObs.observe(document.body, { childList: true, subtree: true }); magnetic();
    loadMotion(); touchMotion();
    if (cust) {
      notifBell($('#bellBtn'));
      realtime.start();
      // A friend's message while you are elsewhere on the site: a short note you can tap.
      NX7Bus.on('chat:message', (m) => {
        if (m.mine || window.__nx7ChatWith === m.from) return;
        notify.island(`🔒 ${t('new_message')}`, { title: (m.sender && m.sender.name) || t('nav_messages'), onTap: () => { try { sessionStorage.setItem('nx7_msg_from', location.pathname + location.search + location.hash); } catch { /* private mode */ } location.href = '/messages.html#/' + encodeURIComponent(m.from); } });
      });
    }
    SH.built = true;
    router.start();
    return { info: inf, me: whoR };
  }
  // v8.26 Court Tab: move the outline to tab idx (or hide it for pages that have no bottom-bar tab).
  function courtTo(idx, { from = -1, animate = true } = {}) {
    if (!SH.layer) return;
    if (idx < 0) { SH.layer.hidden = true; return; }
    const wasHidden = SH.layer.hidden; SH.layer.hidden = false;
    if (!window.N7CourtMotion) {
      if (!courtTo.loading) { courtTo.loading = true; const sc = document.createElement('script'); sc.src = '/assets/js/court-motion.js'; sc.async = true; sc.onload = () => { const i = SH.tabs.findIndex((x) => x.getAttribute('aria-current') === 'page'); courtTo(i, { from }); }; document.head.append(sc); }
      return;
    }
    if (!SH.fx) {
      SH.fx = window.N7CourtMotion.mount(SH.layer, SH.tabs, from >= 0 ? from : idx, { reduceMotion: reducedMotion });
      document.addEventListener('nx7:motion', () => SH.fx.refresh());
      if (from >= 0) requestAnimationFrame(() => requestAnimationFrame(() => SH.fx.select(idx)));
      return;
    }
    if (wasHidden) { SH.fx.refresh(); SH.fx.select(idx, false); return; }
    SH.fx.select(idx, animate);
  }
  // v8.26 light the current page in the header menu, the drawer and the bottom bar (at once on tap, before the page arrives)
  function markActive(active) {
    if (!SH.built) return;
    active = cleanActive(active); SH.active = active;
    const mark = (a, on) => { if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); };
    $$('a', SH.mn).forEach((a) => mark(a, isCur(a.getAttribute('href'), active)));
    SH.curA = $('a[aria-current="page"]', SH.mn); slideTo(SH.mn, SH.curA, SH.pill);
    if (SH.dr) $$('a.navlink', SH.dr).forEach((a) => { const href = a.getAttribute('href'); if (NAV.some(([x]) => x === href)) mark(a, isCur(href, active)); });
    if (SH.bn) {
      const idx = SH.items.findIndex(([href]) => isCur(href, active));
      SH.tabs.forEach((a, i) => mark(a, i === idx));
      courtTo(idx);
      SH.bn.classList.remove('bnav-hide');
    }
  }
  // v8.26 header parts that differ per page (they used to be decided once per full page load)
  function pageBits() {
    const k = pageKey(location.pathname), hd = SH.head; if (!hd) return;
    const ck = hd.querySelector('.head-clock'); if (ck) ck.style.display = k === '/book' || k === '/booking' ? 'none' : '';
    const bb = hd.querySelector('.btn-book'); if (bb) bb.style.display = k === '/book' ? 'none' : '';
    const mb = hd.querySelector('#menuBtn'); if (mb) mb.style.display = k.startsWith('/account') ? 'none' : '';
    if (SH.syncCF) SH.syncCF();
  }
  async function shellUpdate({ active = location.pathname } = {}) {
    markActive(active); pageBits();
    const [inf, w] = await Promise.all([info().catch(() => null), whoami()]);
    // signed in or out in another tab meanwhile: start clean (no earlier account's details on screen)
    if (!w.offline && who(w) !== SH.who) { privateWipe(); location.reload(); return HANG(); }
    const main = document.getElementById('main');
    paintLogos(); applyI18n(main); reveal(main); repaintHeadLogo(SH.head);
    return { info: inf, me: w };
  }
  // v8.26 sign-out: drafts, remembered filters and the page copies of this tab are cleared before the next page opens,
  // and the old pages are not kept for Back (location.replace + the identity check on pageshow).
  function privateWipe() {
    try { for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (/^nx7_(v:|draft|msg_from|bn_from)/.test(k)) sessionStorage.removeItem(k); } } catch { /* storage off */ }
    router.forget();
  }
  async function logout() {
    try { await api.post('/api/auth/logout'); } catch { /* signed out already or offline: clear this device anyway */ }
    privateWipe(); LS.set('nx7_who', 'guest');
    const m = document.getElementById('main'); if (m) m.innerHTML = '';
    location.replace('/');
  }

  // ---------------------------------------------------------------- v8.26 in-place page switching (customer site)
  // After the first page, moving between the site's pages swaps only the main area: the header, the drawer, the bottom
  // bar and the footer stay (no new document, no white flash). The page code is the same one a full load runs: the
  // target page's own script runs again against a fresh <main>. Anything unusual (a page outside the list, a failed
  // fetch, a modifier key or middle click, a new tab, a download) is left to the browser's normal navigation.
  const SOFT_PAGES = new Set(['/', '/facilities', '/facility', '/availability', '/book', '/booking', '/shop', '/community', '/tournaments', '/tournament', '/about', '/rules', '/track', '/series', '/account/', '/login']);
  // the tab lit at once on tap (detail pages light their list's tab; the page confirms it when it calls shell())
  const ACTIVE_OF = { '/booking': '/book.html', '/tournament': '/tournaments.html', '/series': '/account/', '/login': '/login.html' };
  const LIB = /\/assets\/js\/(boot|i18n|venue|app|e2ee|chat|live-photos|court-motion|n7-arena-clock|motion)\.js$/;
  const BASE_CSS = /\/(tokens|app)\.css$|\/brand\/theme\.css$/;
  // classes pages add to <body>/<html> while they are open (removed when another page is switched in)
  const PAGE_BODY = ['booking-bar-on', 'acc-home', 'chat-open', 'photo-editing'], PAGE_ROOT = ['sx-lock', 'acc-lock', 'cs-open'];
  const openModals = new Set();
  // v8.26 what a page remembers while the visitor looks at other pages (this browser tab only; cleared on sign-out)
  const view = {
    get(k, maxAge = 30 * 60e3) { try { const v = JSON.parse(sessionStorage.getItem('nx7_v:' + k) || 'null'); return v && Date.now() - v.at < maxAge ? v.d : null; } catch { return null; } },
    set(k, d) { try { sessionStorage.setItem('nx7_v:' + k, JSON.stringify({ at: Date.now(), d })); } catch { /* storage full or off */ } },
    del(k) { try { sessionStorage.removeItem('nx7_v:' + k); } catch { /* storage off */ } },
  };
  /** Re-draw part of a page with fresh server data without losing what the visitor typed, their focus or place. */
  async function keepInputs(el, fn) {
    if (!el) return fn();
    const key = (x) => (x.id ? '#' + CSS.escape(x.id) : x.name ? `[name="${CSS.escape(x.name)}"]${x.type === 'radio' ? `[value="${CSS.escape(x.value)}"]` : ''}` : null);
    const vals = $$('input, textarea, select', el).filter((x) => x.type !== 'file' && x.type !== 'hidden' && key(x)).map((x) => [key(x), x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value, x.type]);
    const act = document.activeElement, actK = act && el.contains(act) && act.matches('input, textarea, select') ? key(act) : null;
    let sel = null; try { if (actK && act.selectionStart != null) sel = [act.selectionStart, act.selectionEnd]; } catch { /* not a text field */ }
    const y = scrollY;
    await fn();
    for (const [q, v, type] of vals) {
      const x = el.querySelector(q); if (!x) continue;
      if (type === 'checkbox' || type === 'radio') { if (x.checked !== v) { x.checked = v; if (v) x.dispatchEvent(new Event('change', { bubbles: true })); } }
      else if (v !== '' && x.value !== v) { x.value = v; x.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    if (actK) { const x = el.querySelector(actK); if (x) { x.focus({ preventScroll: true }); try { if (sel) x.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } } }
    if (Math.abs(scrollY - y) > 2) window.scrollTo(0, y);
  }
  const router = (() => {
    const R = { staged: null, seq: 0, busy: 0, restoring: 0, key: pageKey(location.pathname), path: location.pathname + location.search, docs: new Map(), warm: new Set(), started: false,
      pageCls: (document.body && document.body.className) || '', css: new Set() };
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const soft = (u) => u.origin === location.origin && SOFT_PAGES.has(pageKey(u.pathname));
    function fetchDoc(u, prio = 'auto') {
      const k = pageKey(u.pathname), c = R.docs.get(k);
      if (c && Date.now() - c.at < 10 * 60e3) return c.p;
      const p = fetch(u.pathname, { credentials: 'same-origin', priority: prio, headers: { Accept: 'text/html' } }).then(async (r) => {
        if (!r.ok || !/text\/html/.test(r.headers.get('content-type') || '')) throw new Error('page ' + r.status);
        return { path: new URL(r.url).pathname, html: await r.text() };
      });
      R.docs.set(k, { at: Date.now(), p }); p.catch(() => R.docs.delete(k));
      return p;
    }
    function parse(html) {
      const d = new DOMParser().parseFromString(html, 'text/html');
      // v8.26.2 only the site's own files are replayed. A script the CDN adds to every page (e.g. Cloudflare's analytics
      // beacon from static.cloudflareinsights.com) used to lose its origin here and was fetched and run from our own
      // domain: a 404, a "MIME type text/html" console error on every in-place move and a prefetch that never settled.
      const abs = (x) => { try { const u = new URL(x, location.href); return u.origin === location.origin ? u.pathname + u.search : null; } catch { return null; } };
      const scripts = [...d.querySelectorAll('body script[src]')].map((x) => abs(x.getAttribute('src'))).filter(Boolean);
      const css = [...d.querySelectorAll('head link[rel="stylesheet"]')].map((x) => abs(x.getAttribute('href'))).filter((x) => x && !BASE_CSS.test(x.split('?')[0]));
      const desc = d.querySelector('meta[name="description"]');
      return { ok: !!d.getElementById('main') && scripts.some((x) => /\/assets\/js\/app\.js$/.test(x.split('?')[0])), title: d.title, desc: desc ? desc.getAttribute('content') : null,
        page: d.body.dataset.page || '', cls: d.body.className || '', scripts, css };
    }
    // page stylesheets: loaded without applying (media=print) and switched on together with the new page
    function cssLink(href) { return [...document.querySelectorAll('link[rel="stylesheet"]')].find((l) => { try { const u = new URL(l.href); return u.pathname + u.search === href; } catch { return false; } }); }
    function loadCss(list) {
      return Promise.all(list.map((href) => {
        let l = cssLink(href);
        if (l) return l.sheet || l.disabled || l.dataset.ready ? null : new Promise((ok) => { const f = () => { l.dataset.ready = '1'; ok(); }; l.addEventListener('load', f, { once: true }); l.addEventListener('error', f, { once: true }); }); // a switched-off sheet (an earlier page) is already loaded
        l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.media = 'print'; l.dataset.page = '1';
        const p = new Promise((ok) => { l.onload = l.onerror = () => { l.dataset.ready = '1'; ok(); }; });
        document.head.appendChild(l); return p;
      }));
    }
    function applyCss(list) {
      [...document.querySelectorAll('link[rel="stylesheet"]')].forEach((l) => {
        let p; try { const u = new URL(l.href); p = u.pathname + u.search; } catch { return; }
        if (BASE_CSS.test(p.split('?')[0]) || p.startsWith('/vendor/')) return;
        const on = list.includes(p); l.disabled = !on; if (on) l.media = 'all';
      });
    }
    function warmJs(src) {
      if (R.warm.has(src) || (LIB.test(src.split('?')[0]) && document.querySelector(`script[src="${CSS.escape(src)}"]`))) return Promise.resolve();
      R.warm.add(src);
      return fetch(src, { credentials: 'same-origin', priority: 'low' }).then((r) => r.ok ? r.text() : null).catch(() => { R.warm.delete(src); });
    }
    function skeletonize(m) {
      if (!m || !m.isConnected || m.querySelector('.nx-pageskel')) return;
      const hgt = Math.min(Math.max(m.offsetHeight, innerHeight * 0.6), innerHeight * 1.5);
      // keep the photo-banner shape when the page had one, so the header over it does not change on the way
      const hero = m.querySelector(':scope > .hero:first-child, :scope > .page-hero.has-photo:first-child');
      m.style.minHeight = hgt + 'px'; m.setAttribute('aria-busy', 'true');
      m.innerHTML = `${hero ? '<header class="page-hero has-photo nx-ps-hero"><div class="bg"></div><div class="wrap"><div class="skel" style="height:20px;width:38%"></div><div class="skel" style="height:44px;width:72%;margin-top:16px"></div></div></header>' : ''}<div class="nx-pageskel wrap band" aria-label="${h(t('loading'))}">${skeleton(3)}</div>`;
    }
    function closeOverlays() {
      openModals.forEach((done) => { try { done(null); } catch { /* gone */ } }); openModals.clear();
      if (SH.drawer) SH.drawer(false);
      NX7Bus.emit('menu:open', 'page'); // the notifications panel and the profile menu close
      $$('.tip-on').forEach((x) => x.classList.remove('tip-on'));
    }
    function saveScroll() { try { history.replaceState({ ...(history.state || {}), nx7: { y: Math.round(scrollY) } }, ''); } catch { /* state too big */ } }
    function scrollNow(y) {
      const L = window.NX7Motion && window.NX7Motion.lenis;
      if (L && L.scrollTo) { try { L.scrollTo(y, { immediate: true, force: true }); } catch { /* fallback below */ } }
      window.scrollTo({ top: y, left: 0, behavior: 'instant' });
    }
    // Back/Forward: the page draws its data a moment later, so wait (briefly) until it is tall enough to go back there
    // The visitor's own scrolling, tapping or typing in the meantime always wins over the remembered place.
    function restoreY(y, seq) {
      if (!y) return scrollNow(0);
      const t0 = performance.now(), my = ++R.restoring;
      let off = false; const stop = () => { off = true; };
      const evs = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
      evs.forEach((ev) => addEventListener(ev, stop, { once: true, passive: true, capture: true }));
      const done = () => evs.forEach((ev) => removeEventListener(ev, stop, { capture: true }));
      const step = () => {
        // v8.27 a few pixels of drift while the page settles (layout / scroll anchoring) is not the visitor scrolling — their
        // wheel, touch, keys and pointer stop this above; only a real move (a scrollbar drag) of more than 48 px does here
        if (seq !== R.seq || my !== R.restoring || off || Math.abs(scrollY) > 48) { done(); return; }
        const max = document.documentElement.scrollHeight - innerHeight;
        if (max >= y - 2 || performance.now() - t0 > 2500) { done(); scrollNow(Math.min(y, Math.max(0, max))); return; }
        requestAnimationFrame(step);
      };
      scrollNow(0); requestAnimationFrame(step);
    }
    // The new page is built in a hidden <main> placed before the old one (so #main is the new one for the page script);
    // the old page stays on screen until the new one has drawn its first frame, then both change in one paint: no
    // empty frame, no header flicker between a photo banner and a plain page.
    function stage(pg, oldMain, after) {
      document.title = pg.title || document.title;
      const md = document.querySelector('meta[name="description"]'); if (md && pg.desc != null) md.setAttribute('content', pg.desc);
      document.body.dataset.page = pg.page;
      const fresh = document.createElement('main'); fresh.id = 'main'; fresh.tabIndex = -1; fresh.style.display = 'none';
      oldMain.before(fresh);
      let shown = false, tm = 0;
      const mo = new MutationObserver(() => show());
      const cancel = () => { if (shown) return; shown = true; mo.disconnect(); clearTimeout(tm); fresh.remove(); };
      const show = () => {
        if (shown) return; shown = true; mo.disconnect(); clearTimeout(tm); R.staged = null;
        const b = document.body;
        R.pageCls.split(/\s+/).filter(Boolean).forEach((c) => b.classList.remove(c));
        PAGE_BODY.forEach((c) => b.classList.remove(c)); PAGE_ROOT.forEach((c) => root.classList.remove(c));
        pg.cls.split(/\s+/).filter(Boolean).forEach((c) => b.classList.add(c));
        R.pageCls = pg.cls;
        applyCss(pg.css);
        fresh.style.minHeight = Math.min(oldMain.offsetHeight, innerHeight * 1.5) + 'px'; // no footer jump while the data arrives
        oldMain.remove(); fresh.style.display = '';
        setTimeout(() => { fresh.style.minHeight = ''; }, 900);
        if (!reducedMotion()) { fresh.classList.add('nx-enter'); setTimeout(() => fresh.classList.remove('nx-enter'), 420); }
        if (window.NX7Motion && window.NX7Motion.leave) { try { window.NX7Motion.leave(); } catch { /* optional */ } }
        watchHeadSurface(SH.head); repaintHeadLogo(SH.head);
        $$('script[data-gen]').forEach((x) => { if (x.dataset.gen !== String(life.gen)) x.remove(); }); // earlier pages' tags (their code is stopped)
        after(fresh);
      };
      mo.observe(fresh, { childList: true });
      tm = setTimeout(show, 1500); // a page that draws nothing at once still appears
      R.staged = { oldMain, cancel };
      return fresh;
    }
    function runScripts(list) {
      for (const src of list) {
        const path = src.split('?')[0];
        if (LIB.test(path)) { if (document.querySelector(`script[src="${CSS.escape(src)}"]`)) continue; }
        const sc = document.createElement('script'); sc.src = src; sc.async = false;
        if (!LIB.test(path)) sc.dataset.gen = String(life.gen);
        document.body.appendChild(sc);
      }
    }
    async function go(href, { push = true, y = null } = {}) {
      let u; try { u = new URL(href, location.href); } catch { return; }
      if (!SH.built || !soft(u)) { location.assign(u.href); return; }
      const seq = ++R.seq, k = pageKey(u.pathname);
      R.busy = seq; // until this page is on its way, a tap on the page still showing is a real choice, not "same page"
      if (push) saveScroll();
      closeOverlays();
      markActive(ACTIVE_OF[k] || u.pathname);
      life.leave();
      // a page still being prepared for an earlier tap is dropped; the one on screen is the one being left
      let oldMain = document.getElementById('main');
      if (R.staged) { oldMain = R.staged.oldMain; R.staged.cancel(); R.staged = null; }
      oldMain.classList.add('nx-leave');
      const skT = setTimeout(() => { if (seq === R.seq) skeletonize(oldMain); }, 140);
      let pg;
      try {
        const d = await fetchDoc(u, 'high');
        pg = parse(d.html); pg.path = d.path;
        if (!pg.ok || !SOFT_PAGES.has(pageKey(pg.path))) throw new Error('not a site page');
        await Promise.race([Promise.all([loadCss(pg.css), ...pg.scripts.map(warmJs)]), wait(3000)]);
      } catch { if (seq === R.seq) location.assign(u.href); return; }
      if (seq !== R.seq) return; // a newer tap won: only the last destination is drawn
      R.busy = 0;
      clearTimeout(skT);
      const url = pg.path + u.search + u.hash;
      if (push) history.pushState({ nx7: { y: 0 } }, '', url);
      R.key = pageKey(pg.path); R.path = location.pathname + location.search;
      pageBits();
      stage(pg, oldMain, (fresh) => {
        if (y != null) restoreY(y, seq);
        else if (u.hash && !/^#\//.test(u.hash)) { scrollNow(0); life.later(() => { const el = document.getElementById(decodeURIComponent(u.hash.slice(1))); if (el) el.scrollIntoView({ block: 'start' }); }, 350); }
        else scrollNow(0);
        fresh.focus({ preventScroll: true });
        announce(pg.title);
      });
      runScripts(pg.scripts);
      LS.set('nx7_views', String(+(LS.get('nx7_views') || 0) + 1));
      idlePreload();
    }
    let live = null;
    function announce(text) {
      if (!live) { live = document.createElement('p'); live.className = 'sr-only'; live.setAttribute('aria-live', 'polite'); live.setAttribute('role', 'status'); document.body.appendChild(live); }
      live.textContent = ''; setTimeout(() => { live.textContent = text || ''; }, 60);
    }
    // ------------------------------------------------ preload (read-only: page HTML, its script and stylesheet)
    const lite = () => { const c = navigator.connection || {}; return !!c.saveData || /(^|-)2g$/.test(c.effectiveType || ''); };
    function preload(href, prio = 'low') {
      let u; try { u = new URL(href, location.href); } catch { return; }
      if (!soft(u) || pageKey(u.pathname) === R.key) return;
      fetchDoc(u, prio).then((d) => { const pg = parse(d.html); if (!pg.ok) return; pg.css.forEach((x) => { if (!cssLink(x)) warmJs(x); }); pg.scripts.forEach(warmJs); }).catch(() => {});
    }
    let idleT = 0;
    function idlePreload() {
      if (lite()) return;
      clearTimeout(idleT);
      const run = () => {
        const list = [...new Set([...(SH.tabs || []).map((a) => a.getAttribute('href')), ...NAV.map(([x]) => x), '/book.html'])];
        let i = 0; const next = () => { if (i >= list.length) return; preload(list[i++]); (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(next, { timeout: 2000 }); };
        next();
      };
      idleT = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(run, { timeout: 4000 }) : run()), 1500);
    }
    function start() {
      if (R.started) return; R.started = true;
      // pages that rewrite their own address (Shop ?tab=, booking ?new=) keep the router's idea of the current page right
      const rs = history.replaceState.bind(history);
      history.replaceState = function (st, title, url) {
        const cur = history.state && history.state.nx7; // a page that passes no state keeps the saved scroll place
        rs(st == null && cur ? { nx7: cur } : st, title, url); R.path = location.pathname + location.search;
      };
      try { history.scrollRestoration = 'manual'; } catch { /* old browser */ }
      $$('head link[rel="stylesheet"]').forEach((l) => { try { const u = new URL(l.href); if (!BASE_CSS.test(u.pathname)) R.css.add(u.pathname + u.search); } catch { /* skip */ } });
      // a reload or Back to this document: go back to where the visitor was
      const st = history.state && history.state.nx7;
      const navType = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0] || {}).type;
      if (st && st.y && (navType === 'reload' || navType === 'back_forward')) restoreY(st.y, R.seq);
      document.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-hard') || /\bexternal\b/.test(a.rel || '')) return;
        let u; try { u = new URL(a.href, location.href); } catch { return; }
        if (!soft(u)) return;
        if (!R.busy && pageKey(u.pathname) === R.key && u.search === location.search) {
          if (u.hash && u.hash !== location.hash) return; // anchors and the account's #/ sections: the browser and the page handle them
          e.preventDefault(); scrollNow(0); return; // the current tab again: back to the top, like an app
        }
        e.preventDefault(); go(u.href);
      });
      addEventListener('popstate', (e) => {
        if (location.pathname + location.search === R.path) return; // same page: its own #/ routing
        if (!soft(new URL(location.href))) { location.reload(); return; }
        go(location.href, { push: false, y: e.state && e.state.nx7 ? e.state.nx7.y || 0 : 0 });
      });
      // hover / keyboard focus (desktop) and the first touch (phones) start fetching the destination at once
      let hovT = 0;
      document.addEventListener('pointerover', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (!a || e.pointerType === 'touch') return; clearTimeout(hovT); hovT = setTimeout(() => preload(a.href, 'high'), 65); }, { passive: true });
      document.addEventListener('focusin', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (a) preload(a.href, 'high'); });
      document.addEventListener('pointerdown', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (a) preload(a.href, 'high'); }, { passive: true });
      addEventListener('pagehide', saveScroll);
      // Back/Forward cache: an earlier account's page must never come back after a sign-out or a sign-in as someone else
      addEventListener('pageshow', (e) => { if (e.persisted && LS.get('nx7_who') && LS.get('nx7_who') !== SH.who) { root.style.visibility = 'hidden'; privateWipe(); location.reload(); } });
      // back from another browser tab or app: signed in elsewhere → start clean; otherwise pages refresh their live parts
      let hiddenAt = 0;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { hiddenAt = Date.now(); saveScroll(); return; }
        if (LS.get('nx7_who') && LS.get('nx7_who') !== SH.who) { privateWipe(); location.reload(); return; }
        if (hiddenAt && Date.now() - hiddenAt > 2000) NX7Bus.emit('resume', { away: Date.now() - hiddenAt });
      });
      idlePreload();
    }
    return { go, start, preload, forget: () => R.docs.clear(), scrollNow, restore: (y) => restoreY(y, R.seq), get key() { return R.key; } };
  })();
  const go = (href, o) => router.go(href, o);

  // ---------------------------------------------------------------- notification pop-up (v5.13)
  // The bell opens a small panel (latest 8) instead of leaving the page; the link still works without JavaScript.
  function notifBell(bell) {
    if (!bell) return;
    let items = [], pop = null;
    const icon = (ev) => svg(String(ev).startsWith('payment') ? 'wallet' : String(ev).startsWith('tournament') ? 'trophy' : String(ev).startsWith('loyalty') ? 'gift' : String(ev).startsWith('friend') || String(ev).startsWith('chat') ? 'users' : 'bell');
    const badgeOut = () => {
      const n = items.filter((x) => !x.read_at).length;
      bell.querySelector('.dot')?.remove();
      if (n) bell.insertAdjacentHTML('beforeend', `<span class="dot" aria-hidden="true">${h(digits(n > 99 ? '99+' : n))}</span>`);
      bell.setAttribute('aria-label', n ? `${digits(n > 99 ? '99+' : n)} ${t('nav_notifications')}` : t('nav_notifications'));
    };
    const fetchAll = () => api.get('/api/me/notifications', { keep: true }).then((d) => { items = d.notifications || []; badgeOut(); if (pop && !pop.hidden) paint(); }).catch(() => {});
    const paint = () => {
      const list = items.slice(0, 8);
      pop.innerHTML = `<div class="np-head"><b id="npTitle">${h(t('nav_notifications'))}</b>${items.some((x) => !x.read_at) ? `<button class="linkbtn small" type="button" data-np-all>${h(t('mark_all_read'))}</button>` : ''}</div>
        ${list.length ? `<ul class="np-list">${list.map((n) => `<li><a href="${h(n.link || '/account/#/notifications')}" data-np="${n.id}" class="ntf ${n.read_at ? 'is-read' : 'unread is-unread'}"><span class="np-ico">${icon(n.event)}</span><span class="np-tx"><b>${h(pick(n, 'title'))}</b><small>${h(pick(n, 'body'))}</small><small class="np-ago">${h(ago(n.created_at))}</small></span>${n.read_at ? '' : '<i class="np-dot" aria-hidden="true"></i>'}</a></li>`).join('')}</ul>`
          : `<p class="np-empty">${svg('bell')} ${h(t('no_notifications'))}</p>`}
        <div class="np-push" hidden></div><a class="np-all" href="/account/#/notifications">${h(t('view_all'))} ${svg('arrow')}</a>`;
      const np = pop.querySelector('.np-push');
      pushNotif.state().then((st) => { if (st === 'off' && np) { np.hidden = false; pushNotif.control(np, { compact: true }); } }).catch(() => {});
    };
    const close = (focusBell) => { if (!pop || pop.hidden) return; pop.classList.remove('on'); bell.setAttribute('aria-expanded', 'false'); setTimeout(() => { if (!pop.classList.contains('on')) pop.hidden = true; }, 180); if (focusBell) bell.focus(); };
    const open = () => {
      if (!pop) {
        pop = document.createElement('div'); pop.className = 'notif-pop'; pop.id = 'notifPop'; pop.hidden = true;
        pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-labelledby', 'npTitle');
        document.body.appendChild(pop);
        pop.addEventListener('click', async (e) => {
          if (e.target.closest('[data-np-all]')) { await api.post('/api/me/notifications/read').catch(() => {}); items.forEach((x) => { x.read_at = x.read_at || 1; }); badgeOut(); paint(); return; }
          const a = e.target.closest('[data-np]');
          // v7.8: any link in the panel ("View all", an item) closes it at once, even when it only changes the #route
          if (e.target.closest('a')) close();
          if (a) { const it = items.find((x) => String(x.id) === a.dataset.np); if (it && !it.read_at) { e.preventDefault(); await api.post('/api/me/notifications/read', { id: it.id }).catch(() => {}); go(a.getAttribute('href')); } }
        });
      }
      paint(); pop.style.top = Math.max(12, Math.round(bell.getBoundingClientRect().bottom + 10)) + 'px'; pop.hidden = false; bell.setAttribute('aria-expanded', 'true');
      requestAnimationFrame(() => pop.classList.add('on'));
      (pop.querySelector('a, button') || pop).focus({ preventScroll: true });
      fetchAll();
    };
    bell.setAttribute('aria-haspopup', 'dialog'); bell.setAttribute('aria-expanded', 'false'); bell.setAttribute('aria-controls', 'notifPop');
    bell.addEventListener('click', (e) => { e.preventDefault(); if (pop && !pop.hidden) close(); else open(); });
    document.addEventListener('click', (e) => { if (pop && !pop.hidden && !pop.contains(e.target) && !bell.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop && !pop.hidden) close(true); });
    addEventListener('hashchange', () => close()); addEventListener('popstate', () => close()); addEventListener('pagehide', () => close());
    NX7Bus.on('menu:open', (k) => { if (k !== 'notif') close(); });
    bell.addEventListener('click', () => { if (pop && !pop.hidden) NX7Bus.emit('menu:open', 'notif'); });
    NX7Bus.on('notifications', fetchAll);
    fetchAll();
  }
  // v7.8 profile menu under the avatar: Edit profile, My account, Log out. Closes on an outside tap, Escape, a route
  // change, or when the notifications panel opens (only one header menu at a time).
  function userMenu(btn, cust) {
    if (!btn) return;
    const m = document.createElement('div'); m.className = 'user-menu'; m.id = 'userMenu'; m.setAttribute('role', 'menu'); m.hidden = true;
    m.innerHTML = `<div class="um-me"><span class="avatar">${cust.photo ? `<img src="${h(cust.photo)}" alt="">` : h((cust.full_name || '?')[0])}</span><span><b>${h(cust.full_name || '')}</b><small class="num">${h(cust.customer_code || '')}</small></span></div>
      <a role="menuitem" href="/account/#/profile">${svg('user')}<span>${h(t('edit_profile'))}</span></a>
      <a role="menuitem" href="/account/">${svg('home')}<span>${h(t('nav_account'))}</span></a>
      <button role="menuitem" type="button" class="um-out" data-um-out>${svg('logout')}<span>${h(t('logout'))}</span></button>`;
    document.body.appendChild(m);
    const close = (focus) => { if (m.hidden) return; m.classList.remove('on'); btn.setAttribute('aria-expanded', 'false'); setTimeout(() => { if (!m.classList.contains('on')) m.hidden = true; }, 160); if (focus) btn.focus(); };
    const open = () => {
      NX7Bus.emit('menu:open', 'user');
      const r = btn.getBoundingClientRect(), z = parseFloat(getComputedStyle(root).zoom) || 1; // fixed position is in zoomed px
      m.style.top = Math.round(r.bottom / z + 10) + 'px'; m.style.right = Math.max(8, Math.round((innerWidth - r.right) / z)) + 'px';
      m.hidden = false; btn.setAttribute('aria-expanded', 'true'); requestAnimationFrame(() => m.classList.add('on'));
      m.querySelector('[role="menuitem"]').focus({ preventScroll: true });
    };
    btn.addEventListener('click', (e) => { e.preventDefault(); if (m.hidden) open(); else close(); });
    m.addEventListener('click', async (e) => {
      if (e.target.closest('[data-um-out]')) { logout(); return; }
      if (e.target.closest('a')) close();
    });
    m.addEventListener('keydown', (e) => {
      const items = $$('[role="menuitem"]', m), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    });
    document.addEventListener('click', (e) => { if (!m.hidden && !m.contains(e.target) && !btn.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden) close(true); });
    addEventListener('hashchange', () => close()); addEventListener('popstate', () => close());
    NX7Bus.on('menu:open', (k) => { if (k !== 'user') close(); });
  }

  // ---------------------------------------------------------------- realtime (v6.0)
  // One WebSocket per signed-in tab: live chat, typing, read receipts, friends online and new notifications.
  // Reconnects with back-off; waits while the page is only being prepared in the background (prerender).
  const realtime = (() => {
    let ws = null, tries = 0, want = false, timer = null; const online = new Set();
    const connect = () => {
      if (!want || ws) return;
      if (document.prerendering) { document.addEventListener('prerenderingchange', connect, { once: true }); return; }
      try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`); } catch { ws = null; retry(); return; }
      ws.onopen = () => { tries = 0; NX7Bus.emit('rt:open'); };
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (!m || typeof m.type !== 'string') return;
        if (m.type === 'presence:list') { online.clear(); (m.data.online || []).forEach((x) => online.add(x)); }
        else if (m.type === 'presence:update') { if (m.data.online) online.add(m.data.id); else online.delete(m.data.id); }
        NX7Bus.emit(m.type, m.data);
        if (m.type === 'notification:new') NX7Bus.emit('notifications');
      };
      ws.onclose = (e) => { ws = null; NX7Bus.emit('rt:close'); if (e.code === 4001) { want = false; return; } retry(); };
      ws.onerror = () => {};
    };
    const retry = () => { if (!want) return; clearTimeout(timer); timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** tries++) + Math.random() * 600); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && want && !ws) { tries = 0; connect(); } });
    addEventListener('online', () => { if (want && !ws) { tries = 0; connect(); } });
    return {
      start() { if (want) return; want = true; connect(); },
      send(type, data = {}) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ type, ...data })); return true; } return false; },
      connected: () => !!ws && ws.readyState === 1,
      isOnline: (id) => online.has(Number(id)),
      on: (k, f) => NX7Bus.on(k, f), off: (k, f) => NX7Bus.off(k, f),
    };
  })();

  // ---------------------------------------------------------------- Rules & Conditions (v6.3)
  // Built from the venue's own settings and facility rules (Admin → Settings / Facilities), so it is always current.
  async function rulesHtml() {
    const d = await info(); const s = d.settings || {};
    const adv = (a) => advanceText(a, s);
    const acts = (d.activities || []).filter((a) => a.status !== 'coming_soon');
    return `<div class="rules stack">
      <nav class="rules-toc row" aria-label="${h(t('on_this_page'))}"><a class="chip" href="#booking">${h(t('rules_booking'))}</a><a class="chip" href="#advance">${h(t('rules_advance'))}</a><a class="chip" href="#payment-approval">${h(t('rules_payment_approval'))}</a><a class="chip" href="#cancellation">${h(t('rules_cancel'))}</a>${acts.filter((a) => pick(a, 'rules')).map((a) => `<a class="chip" href="#sport-${h(a.code)}">${h(pick(a, 'name'))}</a>`).join('')}</nav>
      <section id="booking"><h3>${h(t('rules_booking'))}</h3><ul>
        <li>${h(t('rules_hold', { n: digits(s.pending_hold_minutes || 15) }))}</li>
        <li>${h(t('rules_multi', { n: digits(s.agent_slot_threshold || 3) }))}</li></ul></section>
      <section id="payment-approval"><h3>${h(t('rules_payment_approval'))}</h3><ul><li>${h(t('rules_trx'))}</li><li>${h(t('rules_approval'))}</li><li>${h(t('rules_voucher'))}</li></ul></section>
      <section id="advance"><h3>${h(t('rules_advance'))}</h3><ul>${acts.map((a) => `<li><b>${h(pick(a, 'name'))}</b>: ${h(adv(a))}${a.rates && a.rates.price_set ? ` · <span class="muted">${h(fromText(a, s))}</span>` : ''}</li>`).join('')}</ul><p class="small muted">${h(t('rules_hand_cash'))}</p></section>
      <section id="cancellation"><h3>${h(t('rules_cancel'))}</h3><p>${h(pick(s, 'cancellation_policy') || '')}</p></section>
      ${acts.filter((a) => pick(a, 'rules')).map((a) => `<section id="sport-${h(a.code)}"><h3>${actIcon(a.code)} ${h(pick(a, 'name'))}</h3><p style="white-space:pre-line">${h(pick(a, 'rules'))}</p></section>`).join('')}
      <section><h3>${h(t('rules_conduct'))}</h3><ul><li>${h(t('rules_conduct1'))}</li><li>${h(t('rules_conduct2'))}</li><li>${h(t('rules_conduct3'))}</li></ul></section></div>`;
  }
  async function showRules() { return modal({ title: t('rules_title'), wide: true, body: await rulesHtml() }); }

  // ---------------------------------------------------------------- device notifications (v6.1, Web Push)
  // Game reminder 30 minutes before the start, chat and booking updates — on this phone / computer, even when the
  // site is closed. Needs https (or localhost); iPhone needs the site on the Home Screen first (iOS 16.4+).
  const pushNotif = (() => {
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
    const reg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error(t('push_unsupported'))), 8000))]);
    async function state() {
      if (isIOS && !standalone && !supported()) return 'ios_home';
      if (!supported()) return 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      try { const r = await reg(); const s = await r.pushManager.getSubscription(); return s ? 'on' : 'off'; } catch { return 'unsupported'; }
    }
    async function enable() {
      if (!supported()) throw new Error(t(isIOS ? 'push_ios_hint' : 'push_unsupported'));
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error(t('push_denied'));
      const r = await reg();
      const { key } = await api.get('/api/public/push-key', { keep: true });
      let s = await r.pushManager.getSubscription();
      if (!s) s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      await api.post('/api/me/push/subscribe', { subscription: s.toJSON() });
      return 'on';
    }
    async function disable() {
      try { const r = await reg(); const s = await r.pushManager.getSubscription(); if (s) { await api.post('/api/me/push/unsubscribe', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } } catch { /* nothing to undo */ }
      return 'off';
    }
    /** A small control: status text + on/off button (+ test). Paints itself into el. */
    async function control(el, { compact = false } = {}) {
      const paint = async () => {
        const st = await state();
        el.innerHTML = `<div class="push-ctl${compact ? ' compact' : ''}"><span class="push-ico">${svg('bell')}</span><div class="push-tx"><b>${h(t('push_title'))}</b><small>${h(t('push_st_' + st))}</small></div>
          ${st === 'off' ? `<button class="btn btn-sm btn-primary" type="button" data-push="on">${h(t('push_turn_on'))}</button>` : st === 'on' ? `${compact ? '' : `<button class="btn btn-sm btn-glass" type="button" data-push="test">${h(t('push_test'))}</button>`}<button class="btn btn-sm btn-glass" type="button" data-push="off">${h(t('push_turn_off'))}</button>` : ''}</div>`;
        return st;
      };
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-push]'); if (!b || b.disabled) return;
        b.disabled = true;
        try {
          if (b.dataset.push === 'on') { await enable(); toast(t('push_enabled')); }
          else if (b.dataset.push === 'off') { await disable(); toast(t('push_disabled')); }
          else { await api.post('/api/me/push/test'); toast(t('push_test_sent')); }
        } catch (err) { toast(err.message, 'err'); }
        b.disabled = false; paint();
      });
      return paint();
    }
    return { supported, state, enable, disable, control };
  })();

  // Tiny in-page event bus (realtime updates, read state changes from other screens).
  const NX7Bus = (() => { const m = new Map(); return { on: (k, f) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(f); }, off: (k, f) => { m.get(k)?.delete(f); }, emit: (k, v) => (m.get(k) || []).forEach((f) => { try { f(v); } catch { /* listener error */ } }) }; })();

  /** Cinematic motion (GSAP + ScrollTrigger + Lenis): public site only (not the admin or the customer dashboard), skipped only for reduced motion (lite devices keep it, v8.17). */
  // ---------------------------------------------------------------- phone motion (v5.9.4)
  // Built for 90–120 Hz phones: every effect animates only transform / opacity, and scroll effects are driven by the
  // browser's own scroll timeline (CSS scroll-driven animations), so they run on the graphics chip, not in JavaScript.
  // The only JavaScript is a one-time word split for headings and one IntersectionObserver.
  const touchMotionOn = () => !document.body.classList.contains('admin') && !reducedMotion() && (matchMedia('(pointer: coarse)').matches || innerWidth < 900);
  let tmIO = null;
  function splitWords(el) {
    if (!el || el.dataset.tw) return;
    el.dataset.tw = '1';
    let i = 0;
    const walk = (node) => [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((p) => {
          if (!p) return;
          if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(' ')); return; }
          const w = document.createElement('span'); w.className = 'tw';
          const x = document.createElement('span'); x.className = 'twi'; x.style.setProperty('--i', i++); x.textContent = p;
          w.appendChild(x); frag.appendChild(w);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && !n.classList.contains('tw')) { if (n.classList.contains('ht')) i = 0; walk(n); }
    });
    walk(el);
  }
  function tmScan(scope = document) {
    if (!root.classList.contains('tm')) return;
    // Headlines: masked word-by-word rise. Hero / page titles start at once; section titles when they arrive.
    $$('.hero h1, .page-hero h1, .sec-head h2, .co-hello h1', scope).forEach(splitWords);
    $$('.hero, .page-hero', scope).forEach((el) => requestAnimationFrame(() => el.classList.add('tm-in')));
    // v8.19: threshold 0.05 + a 40px bottom margin (a % margin left tall widescreen sections waiting), and anything already
    // on screen (or scrolled past) when the page loads is shown at once instead of waiting for an observer callback.
    if (!tmIO) tmIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('tm-in'); tmIO.unobserve(e.target); } }), { threshold: 0.05, rootMargin: '0px 0px -40px 0px' });
    $$('.sec-head:not(.tm-in)', scope).forEach((el) => { if (el.getBoundingClientRect().top < innerHeight - 40) requestAnimationFrame(() => el.classList.add('tm-in')); else tmIO.observe(el); });
  }
  function touchMotion() {
    if (!touchMotionOn()) return;
    root.classList.add('tm');
    if (window.CSS && CSS.supports && CSS.supports('animation-timeline: view()')) root.classList.add('tm-sda');
    if (!$('.tm-progress')) { const pb = document.createElement('div'); pb.className = 'tm-progress'; pb.setAttribute('aria-hidden', 'true'); document.body.appendChild(pb); }
    tmScan();
  }

  function loadMotion() {
    if (document.body.classList.contains('admin') || document.body.dataset.page === 'account' || reducedMotion() || window.NX7Motion) return; // v8.17: animations run in the lite look too (owner's choice)
    if (matchMedia('(pointer: coarse)').matches || innerWidth < 900) return;
    const add = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    Promise.resolve().then(() => {
      return add('/vendor/gsap/gsap.min.js').then(() => add('/vendor/gsap/ScrollTrigger.min.js')).then(() => add('/vendor/lenis/lenis.min.js')).then(() => add('/assets/js/motion.js?v=13'));
    }).catch(() => { /* motion is optional: the site works fully without it */ });
  }

  /** Venue address + Plus Code (one-tap copy) and the map buttons (Apple Maps on iPhone/iPad, Google Maps elsewhere).
   *  Location values come only from public/assets/js/venue.js. */
  const V = () => (window.NX7Venue && window.NX7Venue.VENUE) || null;
  function venueAddress(s) {
    const v = V(), addr = pick(s, 'business_address');
    return `<span class="venue-addr">${addr ? `<span>${h(addr)}</span>` : ''}${v ? `<button class="plus-code" type="button" data-copy-plus title="${h(t('copy_plus_code'))}" aria-label="${h(t('copy_plus_code'))}: ${h(v.plusCode)}">${svg('pin')} <span class="num">${h(v.plusCode)}</span> ${svg('copy')}</button>` : (addr ? '' : h(t('address_not_set')))}</span>`;
  }
  function mapButtons(cls = 'btn btn-glass') {
    const v = V(); if (!v) return '';
    return `<a class="btn btn-primary" data-map="directions" href="${h(v.google.directions)}" target="_blank" rel="noopener">${svg('map')} <span>${h(t('directions'))}</span></a><a class="${cls}" data-map="place" href="${h(v.google.place)}" target="_blank" rel="noopener">${svg('pin')} <span>${h(t('open_map'))}</span></a>`;
  }
  const mapEmbed = () => { const v = V(); return v ? `<iframe class="map-frame" title="${h(t('map'))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${h(v.google.embed)}"></iframe>` : ''; };

  function footer(s) {
    const f = document.createElement('footer'); f.className = 'site-foot';
    const soc = [['social_facebook', 'fb', 'Facebook'], ['social_instagram', 'ig', 'Instagram'], ['social_youtube', 'yt', 'YouTube'], ['social_tiktok', 'tiktok', 'TikTok']].filter(([k]) => s[k]);
    f.innerHTML = `<div class="wrap"><div class="cols">
      <div class="stack-sm"><span data-logo></span><p class="muted">${h(pick(s, 'tagline'))}</p>
        ${soc.length ? `<div class="socials">${soc.map(([k, ic, n]) => `<a href="${h(s[k])}" target="_blank" rel="noopener" aria-label="${n}">${svg(ic)}</a>`).join('')}</div>` : `<p class="small muted">${h(t('social_not_set'))}</p>`}</div>
      <div><h2 class="foot-title">${h(t('explore'))}</h2><ul>${NAV.map(([href, k]) => `<li><a href="${href}">${h(t(k))}</a></li>`).join('')}<li><a href="/track.html">${h(t('nav_track'))}</a></li><li><a href="/rules.html">${h(t('rules_title'))}</a></li></ul></div>
      <div><h2 class="foot-title">${h(t('contact'))}</h2><ul>
        <li>${s.business_phone ? `<a href="tel:${h(s.business_phone)}">${svg('phone')}&nbsp;${h(s.business_phone)}</a>` : `<span class="muted small">${h(t('phone_not_set'))}</span>`}</li>
        <li>${s.business_email ? `<a href="mailto:${h(s.business_email)}">${svg('mail')}&nbsp;${h(s.business_email)}</a>` : ''}</li>
        <li><span class="muted small">${venueAddress(s)}</span></li>
        <li>${V() ? `<a class="small" data-map="place" href="${h(V().google.place)}" target="_blank" rel="noopener">${svg('pin')} ${h(t('open_map'))}</a>` : ''}</li>
        <li><span class="muted small">${h(t('hours_line'))}</span></li></ul></div>
      <div class="stack-sm"><h2 class="foot-title">${h(t('preferences'))}</h2>
        <label class="switch"><input type="checkbox" id="footMotion" ${root.dataset.motion === 'reduced' ? 'checked' : ''}><span class="track"></span>${h(t('reduce_motion'))}</label>
        <div class="ck-pref"><span class="small">${h(t('clock_color'))}</span>${clockSwatches()}</div>
        <button class="btn btn-glass btn-sm" type="button" data-install hidden>${svg('install')} ${h(t('install_title'))}</button>
        <button class="linkbtn" type="button" id="replayIntro">${h(t('replay_intro'))}</button></div>
    </div><div class="foot-base"><span>© ${digits(new Date().getFullYear())} ${h(s.business_name || 'Nexus7')} · ${h(t('rights'))}</span>${s.show_staff_login !== false ? `<a class="staff-link" href="/staff-login/" rel="nofollow">${svg('lock')} ${h(t('staff_login'))}</a>` : ''}</div></div>`;
    document.body.appendChild(f);
    $('#footMotion', f).addEventListener('change', (e) => { setMotion(e.target.checked); const d = $('#motionSw'); if (d) d.checked = e.target.checked; });
    $('#replayIntro', f).addEventListener('click', () => { LS.del('nx7_onboarded'); location.href = '/?intro=1'; });
    $$('[data-install]', f).forEach((b) => { b.hidden = !deferredInstall; b.addEventListener('click', install); });
  }

  // ---------------------------------------------------------------- onboarding (first visit, remembered on this device)
  function onboarding(force = false) {
    if (!force && LS.get('nx7_onboarded')) return;
    const slides = [['onboard-1', 'ob1_t', 'ob1_d', 'football'], ['onboard-2', 'ob2_t', 'ob2_d', 'mini_bar_football'], ['onboard-3', 'ob3_t', 'ob3_d', 'swimming']];
    let i = 0;
    const el = document.createElement('div'); el.className = 'onboard'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', t('ob_label'));
    const paint = () => {
      const [slot, tt, dd, fb] = slides[i];
      el.innerHTML = `<div class="ob-slide">${picture(slot, { eager: true, fallback: fb, sizes: '100vw' })}</div><div class="ob-body">
        <div class="ob-dots" aria-hidden="true">${slides.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div>
        <div class="ob-text" key="${i}"><p class="eyebrow">${h(t('ob_step', { n: digits(i + 1), of: digits(3) }))}</p><h2>${h(t(tt))}</h2><p class="lead">${h(t(dd))}</p></div>
        <div class="row between"><button class="btn btn-ghost" type="button" data-skip>${h(t('skip_intro'))}</button><button class="btn btn-primary btn-lg" type="button" data-next>${h(i < 2 ? t('next') : t('get_started'))} ${svg('arrow')}</button></div></div>`;
      $('[data-next]', el).focus();
    };
    const close = () => { LS.set('nx7_onboarded', '1'); el.remove(); };
    el.addEventListener('click', (e) => { if (e.target.closest('[data-skip]')) close(); if (e.target.closest('[data-next]')) { if (i < 2) { i++; paint(); } else close(); } });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    let sx = null;
    el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (dx < -50 && i < 2) { i++; paint(); } if (dx > 50 && i > 0) { i--; paint(); } sx = null; });
    document.body.appendChild(el); paint();
  }

  // ---------------------------------------------------------------- human check widget (built-in or Turnstile)
  /** Security question / Turnstile. Returns () => fields; .reload() fetches a new question (v8.20: after a failed try the
   *  server has spent the old one, so every form calls reload() on error instead of leaving a dead question on screen). */
  async function humanCheck(container) {
    let token = '', mode = 'off';
    const load = async () => {
      const d = await api.get('/api/auth/human-check'); mode = d.mode;
      if (d.mode === 'off') { container.innerHTML = ''; return; }
      if (d.mode === 'turnstile' && d.site_key) {
        container.innerHTML = `<div class="cf-turnstile" data-sitekey="${h(d.site_key)}"></div>`;
        if (!window.turnstile) { const sc = document.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; sc.async = true; document.head.appendChild(sc); }
        return;
      }
      const keep = $('#hcAns', container) ? 'new' : '';
      container.innerHTML = `<div class="field"><label for="hcAns">${h(t('human_q', { q: digits(d.question) }))}</label><input id="hcAns" class="input" inputmode="numeric" autocomplete="off" required style="max-width:140px"><span class="hint">${h(t('human_hint'))}</span></div>`;
      token = d.token;
      if (keep) { const i = $('#hcAns', container); if (i) i.value = ''; }
    };
    await load();
    const get = () => (mode === 'off' ? {} : mode === 'turnstile' ? { turnstile: (container.querySelector('[name="cf-turnstile-response"]') || {}).value || '' }
      : { human_token: token, human_answer: ($('#hcAns', container)?.value || '').trim().replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)) });
    get.reload = () => (mode === 'turnstile' ? (window.turnstile && window.turnstile.reset ? Promise.resolve(window.turnstile.reset()) : Promise.resolve()) : mode === 'off' ? Promise.resolve() : load());
    return get;
  }
  /** Picture code for new accounts. Returns () => ({ captcha_token, captcha_answer }) and refreshes itself after a wrong try. */
  async function captcha(container) {
    let token = '';
    container.innerHTML = `<div class="field captcha"><label for="capAns">${h(t('captcha_label'))}</label><div class="cap-row"><img class="cap-img" alt="${h(t('captcha_alt'))}" width="200" height="64"><button class="icon-btn cap-new" type="button" aria-label="${h(t('captcha_new'))}" title="${h(t('captcha_new'))}">${svg('refresh')}</button></div>
      <input id="capAns" name="captcha_answer" class="input cap-in" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" required placeholder="${h(t('captcha_ph'))}"><span class="hint">${h(t('captcha_hint'))}</span></div>`;
    const load = async () => { const d = await api.get('/api/auth/captcha'); token = d.token; $('.cap-img', container).src = d.image; $('#capAns', container).value = ''; };
    $('.cap-new', container).addEventListener('click', load);
    await load();
    const get = () => ({ captcha_token: token, captcha_answer: $('#capAns', container).value.trim() });
    get.reload = load;
    return get;
  }
  function otpInputs(container, onFull) {
    container.innerHTML = `<div class="otp" role="group" aria-label="${h(t('otp_code'))}">${Array.from({ length: 6 }, (_, i) => `<input class="input" inputmode="numeric" maxlength="1" aria-label="${h(t('otp_digit', { n: i + 1 }))}" autocomplete="${i === 0 ? 'one-time-code' : 'off'}">`).join('')}</div>`;
    const ins = $$('input', container);
    ins.forEach((inp, i) => {
      inp.addEventListener('input', () => {
        const v = inp.value.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)).replace(/\D/g, '');
        if (v.length > 1) { v.split('').slice(0, 6 - i).forEach((d, j) => { ins[i + j].value = d; }); ins[Math.min(5, i + v.length - 1)].focus(); } else { inp.value = v; if (v && i < 5) ins[i + 1].focus(); }
        const code = ins.map((x) => x.value).join(''); if (code.length === 6) onFull && onFull(code);
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !inp.value && i > 0) ins[i - 1].focus(); });
    });
    return { value: () => ins.map((x) => x.value).join(''), clear: () => { ins.forEach((x) => (x.value = '')); ins[0].focus(); }, focus: () => ins[0].focus() };
  }

  // ---------------------------------------------------------------- v8.0 notification manager
  /* NX7.notify(msg, { style, kind, title, duration, action: {label, fn}, icon }) — ten styles:
     slide (default) · stack (older notes fan out behind the newest) · progress (countdown bar) · confetti (success burst)
     · island (top pill that grows, for live events) · undo (Undo button, 6 s) · shake (errors) · bubble (tiny pill)
     · ticker (one scrolling line) · achievement (badge card). Max 3 on screen; hover / focus pauses the timer;
     "Reduce animations" = no movement (they simply appear and fade). Errors are announced assertively. */
  const notify = (() => {
    const MAX = 3, ICO = { ok: 'check', err: 'warn', info: 'bell', undo: 'repeat', achievement: 'trophy', island: 'chat' };
    const host = () => {
      let el = $('.nt-host');
      if (!el) {
        el = document.createElement('div'); el.className = 'nt-host'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el);
        el.addEventListener('pointerenter', () => el.classList.add('open')); el.addEventListener('pointerleave', () => el.classList.remove('open'));
        el.addEventListener('focusin', () => el.classList.add('open')); el.addEventListener('focusout', () => el.classList.remove('open'));
      }
      return el;
    };
    const topHost = () => { let el = $('.nt-top'); if (!el) { el = document.createElement('div'); el.className = 'nt-top'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); } return el; };
    const restack = (el) => { const items = $$('.nt:not(.out)', el).reverse(); items.forEach((n, i) => { n.style.setProperty('--i', i); n.classList.toggle('behind', i > 0); }); el.classList.toggle('stacked', items.length > 1); items.slice(MAX).forEach((n) => n._close()); };
    function show(msg, o = {}) {
      const style = o.style || 'slide', kind = o.kind || (style === 'shake' ? 'err' : 'ok');
      const top = style === 'island' || style === 'ticker' || style === 'achievement';
      const box = top ? topHost() : host();
      if (top) $$('.nt', box).forEach((n) => n._close()); // one top note at a time
      const n = document.createElement('div');
      n.className = `nt nt-${style} nt-${kind}`;
      if (kind === 'err') n.setAttribute('role', 'alert');
      const dur = o.duration || ({ undo: 6000, achievement: 5200, ticker: 7000, bubble: 2200, island: 3800 }[style] || (kind === 'err' ? 6000 : 4200));
      n.style.setProperty('--d', dur + 'ms');
      const ico = o.icon || ICO[style] || ICO[kind];
      const txt = style === 'ticker' ? `<span class="nt-tk"><span>${h(msg)}</span></span>` : `<span class="nt-tx">${o.title ? `<b>${h(o.title)}</b>` : ''}<span>${h(msg)}</span></span>`;
      const act = o.action || (style === 'undo' && o.undo ? { label: t('undo'), fn: o.undo } : null);
      n.innerHTML = `${style === 'bubble' ? '' : `<span class="nt-ico" aria-hidden="true">${svg(ico)}</span>`}${txt}${act ? `<button type="button" class="nt-act">${h(act.label)}</button>` : ''}`
        + `${style === 'undo' || style === 'achievement' || kind === 'err' ? `<button type="button" class="nt-x" aria-label="${h(t('close'))}">${svg('x')}</button>` : ''}`
        + `${style === 'progress' || style === 'undo' ? '<i class="nt-bar" aria-hidden="true"></i>' : ''}`;
      let left = dur, started = Date.now(), timer = 0, done = false;
      const close = () => { if (done) return; done = true; clearTimeout(timer); n.classList.add('out'); setTimeout(() => { n.remove(); if (!top) restack(box); }, reducedMotion() ? 0 : 260); };
      n._close = close;
      const run = () => { started = Date.now(); timer = setTimeout(close, left); n.classList.remove('paused'); };
      const pause = () => { clearTimeout(timer); left = Math.max(800, left - (Date.now() - started)); n.classList.add('paused'); };
      n.addEventListener('pointerenter', pause); n.addEventListener('pointerleave', run);
      n.addEventListener('focusin', pause); n.addEventListener('focusout', run);
      n.addEventListener('click', (e) => {
        if (e.target.closest('.nt-act')) { try { act.fn(); } catch { /* the action's own error */ } close(); return; }
        if (e.target.closest('.nt-x')) { close(); return; }
        if (o.onTap) { o.onTap(); close(); }
      });
      if (top) box.appendChild(n); else { box.appendChild(n); restack(box); }
      requestAnimationFrame(() => n.classList.add('in'));
      if (style === 'confetti' || style === 'achievement') confetti();
      if (style === 'ticker') requestAnimationFrame(() => { const s = $('.nt-tk > span', n); if (s && s.scrollWidth > s.parentElement.clientWidth + 4) n.style.setProperty('--tk', `-${s.scrollWidth - s.parentElement.clientWidth + 24}px`); else n.classList.add('nt-tk-fit'); });
      run();
      return { close };
    }
    const api2 = (msg, o) => show(msg, o);
    ['slide', 'stack', 'progress', 'confetti', 'island', 'shake', 'bubble', 'ticker', 'achievement'].forEach((s) => { api2[s] = (msg, o = {}) => show(msg, { ...o, style: s }); });
    api2.undo = (msg, fn, o = {}) => show(msg, { ...o, style: 'undo', kind: 'info', undo: fn });
    api2.error = (msg, o = {}) => show(msg, { ...o, style: 'shake', kind: 'err' });
    return api2;
  })();

  // ---------------------------------------------------------------- v8.0 pull-cord lamp (day / night)
  /* The header theme button is a hanging lamp. Tap it, press Enter / Space, or pull the cord down to switch.
     Light theme = lamp on (warm glow); dark = off. The cord stretches and springs back (no spring under reduced motion). */
  // v8.3 realistic pull-cord lamp: shade + glass bulb with a tungsten filament, a soft downward light cone when lit (day),
  // a dark glass bulb at night; a cord with bead + tassel that stretches when pulled, snaps at a threshold and springs
  // back with damping; the whole lamp sways like a pendulum on hover / sideways pull. Tap, drag and Enter / Space all work.
  // Transform / opacity only; with "Reduce animations" it simply toggles.
  function lampHtml() {
    return `<span class="lamp" aria-hidden="true"><span class="lamp-swing"><span class="lamp-cone"></span><svg viewBox="0 0 32 32" class="lamp-svg"><path class="lamp-wire" d="M16 0v7"/><path class="lamp-shade" d="M8 17c0-5 3.6-9 8-9s8 4 8 9z"/><ellipse class="lamp-bulb" cx="16" cy="18.8" rx="3.4" ry="2.7"/><path class="lamp-fil" d="M14 18.6c.6-1.3 1.3-1.3 2 0s1.4 1.3 2 0"/></svg>
      <span class="lamp-cord"><i class="lamp-line"></i><span class="lamp-pull"><b class="lamp-bead"></b><i class="lamp-tassel"></i></span></span></span></span>`;
  }
  function lamp(btn) {
    if (!btn || btn.dataset.lamp) return;
    btn.dataset.lamp = '1'; btn.classList.add('lamp-btn'); btn.removeAttribute('data-theme-ico');
    btn.innerHTML = lampHtml();
    const sync = () => { const on = root.dataset.theme !== 'dark'; btn.classList.toggle('lit', on); btn.setAttribute('aria-pressed', String(!on)); };
    sync(); document.addEventListener('nx7:theme', sync);
    const cord = $('.lamp-cord', btn), line = $('.lamp-line', btn), pull = $('.lamp-pull', btn), swing = $('.lamp-swing', btn);
    const MAX = 20, SNAP = 12; // v8.19: a full pull stays within the header bar
    let y = 0, vy = 0, a = 0, va = 0, raf = 0, dragging = false, snapped = false;
    const paint = () => {
      line.style.transform = `scaleY(${(1 + y / 14).toFixed(3)})`;
      pull.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      swing.style.transform = `rotate(${a.toFixed(2)}deg)`;
    };
    // damped springs: stretch (k 0.22, damping 0.78) and pendulum angle (k 0.06, damping 0.9)
    const step = () => {
      raf = 0;
      if (!dragging) { vy = (vy - y * 0.22) * 0.78; y += vy; }
      va = (va - a * 0.06) * 0.9; a += va;
      if (!dragging && Math.abs(y) < 0.05 && Math.abs(vy) < 0.05 && Math.abs(a) < 0.05 && Math.abs(va) < 0.05) { y = vy = a = va = 0; paint(); return; }
      paint(); raf = requestAnimationFrame(step);
    };
    const run = () => { if (!raf && btn.isConnected) raf = requestAnimationFrame(step); };
    const kick = (dy, dang) => { if (reducedMotion()) return; vy += dy; va += dang; run(); };
    const toggle = () => { kick(9, 0); toggleTheme({ currentTarget: btn }); };
    btn.addEventListener('click', (e) => { if (btn._dragged) { btn._dragged = false; e.preventDefault(); return; } kick(9, 3.5); toggleTheme(e); });
    btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !dragging) kick(0, 2.2); });
    cord.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const z = parseFloat(getComputedStyle(root).zoom) || 1, x0 = e.clientX, y0 = e.clientY;
      dragging = true; snapped = false; cord.setPointerCapture(e.pointerId); btn.classList.add('pulling');
      const move = (ev) => {
        const dy = Math.max(0, (ev.clientY - y0) / z), dx = (ev.clientX - x0) / z;
        y = MAX * (1 - Math.exp(-dy / MAX));           // rubber-band: stiffer the further it stretches
        if (!reducedMotion()) { a = Math.max(-18, Math.min(18, -dx * 0.9)); va = 0; }
        if (!snapped && y >= SNAP) { snapped = true; btn.classList.add('snap'); if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* ignore */ } }
        if (snapped && y < SNAP - 4) { snapped = false; btn.classList.remove('snap'); }
        paint();
      };
      const up = () => {
        cord.removeEventListener('pointermove', move); dragging = false; btn.classList.remove('pulling', 'snap');
        if (snapped) { btn._dragged = true; toggleTheme({ currentTarget: btn }); }
        if (reducedMotion()) { y = a = 0; paint(); } else run();
      };
      cord.addEventListener('pointermove', move); cord.addEventListener('pointerup', up, { once: true }); cord.addEventListener('pointercancel', up, { once: true });
    });
    btn._lampToggle = toggle;
  }

  // ---------------------------------------------------------------- v8.0 jelly switch
  /* Every `.switch` checkbox becomes a role="switch" (screen readers say "on / off") and its knob wobbles like jelly
     when flipped. NX7.jelly({id, checked, label, hideLabel}) returns the markup for a new one. */
  function jelly({ id, checked = false, label = '', hideLabel = false, name = '' } = {}) {
    return `<label class="switch jelly"><input type="checkbox" role="switch" id="${h(id)}"${name ? ` name="${h(name)}"` : ''} ${checked ? 'checked' : ''}${hideLabel ? ` aria-label="${h(label)}"` : ''}><span class="track"></span>${hideLabel ? '' : h(label)}</label>`;
  }
  const jellify = (scope) => $$('.switch input[type="checkbox"]:not([role])', scope).forEach((i) => { i.setAttribute('role', 'switch'); i.closest('.switch').classList.add('jelly'); });
  // v8.3: symmetrical jelly — turning ON plays `jelly-on` (stretch right + overshoot), turning OFF plays `jelly-off`
  // (stretch left + overshoot). Every switch on the site and in the admin (.switch / .acc-switch), incl. "Reduce animations".
  document.addEventListener('change', (e) => {
    const i = e.target; if (!(i instanceof HTMLInputElement) || i.type !== 'checkbox') return;
    const sw = i.closest('.switch, .acc-switch'); if (!sw) return;
    if (sw.classList.contains('switch') && !i.hasAttribute('role')) jellify(sw.parentElement);
    const tr = sw.querySelector('.track, .acc-sw'); if (!tr) return;
    tr.classList.remove('jelly-on', 'jelly-off', 'wob');
    if (reducedMotion()) return;
    void tr.offsetWidth; const cls = i.checked ? 'jelly-on' : 'jelly-off'; tr.classList.add(cls);
    clearTimeout(tr._jt); tr._jt = setTimeout(() => tr.classList.remove(cls), 700);
  });
  const jellyObs = new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) if (nd.nodeType === 1 && (nd.matches?.('.switch') || nd.querySelector?.('.switch'))) { jellify(nd.parentElement || nd); return; } });

  // ---------------------------------------------------------------- v8.0 magnetic cards
  /* Clickable cards lean a few pixels toward a mouse pointer. Fine pointers with hover only (never touch), not in the
     admin and never in the Food & Stationery shop; off under "Reduce animations". Both the pointer and the card box come
     from the same viewport space (clientX / getBoundingClientRect), then the shift is divided by the page zoom. */
  function magnetic() {
    if (document.body.classList.contains('admin') || document.body.dataset.page === 'shop') return;
    const fine = matchMedia('(hover: hover) and (pointer: fine)');
    let cur = null, raf = 0, last = null;
    const SEL = '.card-link, .card-hover, .fac-card, .card.offer, [data-magnetic]';
    const reset = (c) => { if (!c) return; c.classList.remove('mag-on'); c.style.removeProperty('--mag-x'); c.style.removeProperty('--mag-y'); };
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !fine.matches || reducedMotion()) { if (cur) { reset(cur); cur = null; } return; }
      const c = e.target.closest?.(SEL); if (c && c.closest('.sx, .admin')) return;
      if (c !== cur) { reset(cur); cur = c; }
      if (!c) return;
      last = e;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0; if (!cur || !last) return;
        const r = cur.getBoundingClientRect(), z = parseFloat(getComputedStyle(root).zoom) || 1;
        const dx = (last.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (last.clientY - (r.top + r.height / 2)) / (r.height / 2);
        cur.classList.add('mag-on');
        cur.style.setProperty('--mag-x', (Math.max(-1, Math.min(1, dx)) * 6 / z).toFixed(2) + 'px');
        cur.style.setProperty('--mag-y', (Math.max(-1, Math.min(1, dy)) * 5 / z).toFixed(2) + 'px');
      });
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { reset(cur); cur = null; });
    addEventListener('blur', () => { reset(cur); cur = null; });
  }

  // ---------------------------------------------------------------- v8.1 chart + profile helpers
  /** "1 booking" / "2 bookings" (English) — Bangla has no plural form, so it is the number + the word.
   *  plural(n, 'booking') · plural(n, 'person', 'people') · plural(n, ...) with {num:false} returns just the word. */
  function plural(n, one, many, { num: withNum = true } = {}) {
    const v = Number(n) || 0, w = v === 1 ? one : (many || (/(s|x|z|ch|sh)$/.test(one) ? one + 'es' : /[^aeiou]y$/.test(one) ? one.slice(0, -1) + 'ies' : one + 's'));
    return withNum ? `${num(v)} ${w}` : w;
  }
  /** Tiny trend line for KPI tiles (decorative: the tile shows the number in text). */
  function sparkSvg(vals, { w = 96, hgt = 30, color = 'var(--chart-1)' } = {}) {
    const v = (vals || []).map((x) => Math.max(0, +x || 0)); if (v.length < 2) return '';
    const max = Math.max(1, ...v), stepX = w / (v.length - 1);
    const pts = v.map((x, i) => [i * stepX, hgt - 3 - (x / max) * (hgt - 6)]);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    return `<svg class="spark" viewBox="0 0 ${w} ${hgt}" width="${w}" height="${hgt}" aria-hidden="true" focusable="false"><path d="${line}L${w} ${hgt}L0 ${hgt}Z" style="fill:${color};opacity:.14"/><path d="${line}" style="stroke:${color}" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${pts[pts.length - 1][0].toFixed(1)}" cy="${pts[pts.length - 1][1].toFixed(1)}" r="2.6" style="fill:${color}"/></svg>`;
  }
  /** Area chart (one series) with columns you can hover / tap. rows: [{label, v}] */
  function areaSvg(W, rows, { money = false, aria = '', color = 'var(--chart-1)' } = {}) {
    const H = W < 460 ? 200 : 230, n = rows.length;
    const max = Math.max(money ? 1 : 2, ...rows.map((r) => r.v || 0)), step = money ? niceStep(max / 4) : Math.max(1, Math.ceil(max / 4)), top = step * 4;
    const ax = (v) => (money ? '৳' : '') + compact(v);
    const P = { l: Math.max(26, ...[0, 1, 2, 3, 4].map((i) => ax(step * i).length * 6.6 + 12)), r: 10, t: 14, b: 28 };
    const cw = (W - P.l - P.r) / Math.max(1, n - 1), y = (v) => P.t + (H - P.t - P.b) * (1 - v / top), x = (i) => P.l + i * cw;
    const gid = 'ag' + (++chartSeq);
    let o = `<svg class="chart-svg area" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(aria || t('chart'))}"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:${color};stop-opacity:.32"/><stop offset="1" style="stop-color:${color};stop-opacity:0"/></linearGradient></defs>`;
    for (let i = 0; i <= 4; i++) o += `<line class="gl" x1="${P.l}" x2="${W - P.r}" y1="${y(step * i).toFixed(1)}" y2="${y(step * i).toFixed(1)}"/><text class="ya" x="${P.l - 8}" y="${(y(step * i) + 4).toFixed(1)}" text-anchor="end">${h(ax(step * i))}</text>`;
    const line = rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r.v || 0).toFixed(1)}`).join('');
    o += `<path class="area-fill" d="${line}L${x(n - 1).toFixed(1)} ${y(0).toFixed(1)}L${x(0).toFixed(1)} ${y(0).toFixed(1)}Z" fill="url(#${gid})"/><path class="area-line" d="${line}" style="stroke:${color}" fill="none" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const every = Math.max(1, Math.ceil(56 / Math.max(1, cw)));
    rows.forEach((r, i) => {
      if (i % every === 0 || i === n - 1) o += `<text class="xa" x="${x(i).toFixed(1)}" y="${H - 9}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${h(r.label)}</text>`;
      o += `<circle class="pt" cx="${x(i).toFixed(1)}" cy="${y(r.v || 0).toFixed(1)}" r="3.2" style="stroke:${color}"/>`;
      const hx = Math.max(P.l - 4, x(i) - cw / 2), hw = Math.min(x(i) + cw / 2, W - P.r + 4) - hx;
      o += `<rect class="hit" data-i="${i}"${r.v ? '' : ' data-z="1"'} x="${hx.toFixed(1)}" y="${P.t}" width="${Math.max(2, hw).toFixed(1)}" height="${H - P.t - P.b}" fill="transparent"/>`;
    });
    return o + '</svg>';
  }
  /** v8.3 vertical bar chart (one series, rounded glowing bars, hover / tap columns). rows: [{label, v}] */
  function barSvg(W, rows, { money = false, aria = '', color = 'var(--chart-1)' } = {}) {
    const H = W < 460 ? 200 : 230, n = Math.max(1, rows.length);
    const max = Math.max(money ? 1 : 2, ...rows.map((r) => r.v || 0)), step = money ? niceStep(max / 4) : Math.max(1, Math.ceil(max / 4)), top = step * 4;
    const ax = (v) => (money ? '৳' : '') + compact(v);
    const P = { l: Math.max(26, ...[0, 1, 2, 3, 4].map((i) => ax(step * i).length * 6.6 + 12)), r: 6, t: 14, b: 28 };
    const cw = (W - P.l - P.r) / n, bw = Math.max(3, Math.min(26, cw * 0.62)), y = (v) => P.t + (H - P.t - P.b) * (1 - v / top);
    let o = `<svg class="chart-svg bars" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(aria || t('chart'))}">`;
    for (let i = 0; i <= 4; i++) o += `<line class="gl" x1="${P.l}" x2="${W - P.r}" y1="${y(step * i).toFixed(1)}" y2="${y(step * i).toFixed(1)}"/><text class="ya" x="${P.l - 8}" y="${(y(step * i) + 4).toFixed(1)}" text-anchor="end">${h(ax(step * i))}</text>`;
    const every = Math.max(1, Math.ceil(44 / Math.max(1, cw)));
    rows.forEach((r, i) => {
      const cx = P.l + cw * i + cw / 2, yy = y(r.v || 0), bh = Math.max(r.v ? 2 : 0, y(0) - yy);
      if (bh) o += `<rect class="bar" x="${(cx - bw / 2).toFixed(1)}" y="${(y(0) - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${Math.min(6, bw / 2).toFixed(1)}" style="fill:${color}"/>`;
      if (i % every === 0 || i === n - 1) o += `<text class="xa" x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle">${h(r.label)}</text>`;
      o += `<rect class="hit" data-i="${i}"${r.v ? '' : ' data-z="1"'} x="${(P.l + cw * i).toFixed(1)}" y="${P.t}" width="${cw.toFixed(1)}" height="${H - P.t - P.b}" fill="transparent"/>`;
    });
    return o + '</svg>';
  }
  /** Donut with hover / tap slices (use with mountChart(..., {place: 'point'})). parts: [{label, value, color}] */
  function donutSvg(W, parts, { center = '', sub = '', aria = '' } = {}) {
    const S = Math.min(W, 220), r = S / 2 - 14, cx = W / 2, cy = S / 2, total = parts.reduce((a, p) => a + p.value, 0);
    let a0 = -Math.PI / 2, o = `<svg class="chart-svg donut" width="${W}" height="${S}" viewBox="0 0 ${W} ${S}" role="img" aria-label="${h(aria)}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" class="donut-track" stroke-width="22"/>`;
    parts.forEach((p, i) => {
      if (!total || !p.value) return;
      const sw = (p.value / total) * Math.PI * 2, a1 = a0 + sw - (parts.filter((q) => q.value).length > 1 ? 0.03 : 0), large = sw > Math.PI ? 1 : 0;
      const pt = (a) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
      const d = sw >= Math.PI * 2 - 0.001 ? `M${cx} ${cy - r}A${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r}` : `M${pt(a0)}A${r} ${r} 0 ${large} 1 ${pt(a1)}`;
      o += `<path class="seg hit" data-i="${i}" d="${d}" fill="none" stroke-width="22" style="stroke:${p.color}"/>`;
      a0 += sw;
    });
    return o + `<text class="d-c" x="${cx}" y="${cy + 2}" text-anchor="middle">${h(center)}</text><text class="d-s" x="${cx}" y="${cy + 20}" text-anchor="middle">${h(sub)}</text></svg>`;
  }
  /** Edit one profile field in a bottom sheet (phones) / small dialog (desktop). Resolves the saved value or null.
   *  field: {name, label, type: text|email|tel|date|textarea|select, value, options:[[v,l]], max, min, maxlength, hint}
   *  save(value) -> Promise (throws {fields, message} on validation errors, shown in the sheet). */
  function editSheet({ title, field, save }) {
    const f = field, id = 'es_' + f.name;
    const input = f.type === 'textarea' ? `<textarea class="input" id="${id}" name="${h(f.name)}" rows="4" maxlength="${f.maxlength || 300}">${h(f.value || '')}</textarea>`
      : f.type === 'select' ? `<select class="input" id="${id}" name="${h(f.name)}">${(f.options || []).map(([v, l]) => `<option value="${h(v)}"${String(v) === String(f.value) ? ' selected' : ''}>${h(l)}</option>`).join('')}</select>`
      : `<input class="input" id="${id}" name="${h(f.name)}" type="${f.type || 'text'}" value="${h(f.value || '')}"${f.max ? ` max="${h(f.max)}"` : ''}${f.min ? ` min="${h(f.min)}"` : ''}${f.maxlength ? ` maxlength="${f.maxlength}"` : ''}${f.type === 'email' ? ' autocomplete="email" inputmode="email"' : f.type === 'tel' ? ' autocomplete="tel" inputmode="tel"' : ''}>`;
    return modal({ title, body: `<div class="field"><label for="${id}">${h(f.label)}</label>${input}${f.hint ? `<small class="muted">${h(f.hint)}</small>` : ''}<p class="err" hidden></p></div>`, sheet: true,
      actions: [{ label: t('cancel'), value: null }, { label: t('save'), cls: 'btn-primary', handler: async (m) => {
        const el = $('#' + id, m), v = el.value.trim(), er = $('.err', m);
        try { await save(v); return v; } catch (e) { er.textContent = (e.fields && Object.values(e.fields)[0]) || e.message; er.hidden = false; el.focus(); return false; }
      } }] });
  }
  // ---------------------------------------------------------------- v8.2 live clock (Asia/Dhaka, h:mm:ss AM/PM)
  // One ticker for every .nx-clock on the page, aligned to the second; paused while the tab is hidden.
  // v8.3 payment submission: TrxID + mandatory screenshot + BD contact number, sent together as ONE multipart form.
  // The browser checks everything first (type by magic bytes, decodes the image, size, TrxID, +88 01[3-9]XXXXXXXX) and
  // shows inline errors; the server repeats every check. An Idempotency-Key makes a double tap / retry safe.
  const SHOT_TYPES = ['image/jpeg', 'image/png', 'image/webp'], SHOT_MAX = 10 * 1024 * 1024;
  function trxInput(id, attrs = '') {
    return `<div class="trx-wrap"><input id="${id}" name="trx_id" class="input" autocomplete="off" autocapitalize="characters" spellcheck="false" style="text-transform:uppercase" required aria-required="true" ${attrs}>
      <button class="btn btn-glass shot-add" type="button" aria-describedby="${id}-shotd">${svg('image')}<span>${h(t('add_screenshot'))}</span> <b class="req" aria-hidden="true">*</b></button></div>
      <input type="file" class="shot-file" name="screenshot" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden aria-label="${h(t('add_screenshot'))}">
      <span class="trx-count small" id="${id}-cnt" aria-live="polite" hidden></span>
      <div class="shot-prev" hidden></div><span class="hint" id="${id}-shotd">${h(t('screenshot_hint'))}</span><p class="err shot-err" role="alert" hidden></p>`;
  }
  /** v8.3 customer payment status: badge + rejection reason + resubmission + screenshot state (received / expired). */
  function payStatus(p) {
    const shot = p.screenshot === 'expired' ? `<div class="small pay-shot exp">${svg('clock')} ${h(t('pm_screenshot_expired'))}</div>`
      : p.screenshot === 'stored' || p.screenshot === 'legacy' ? `<div class="small pay-shot">${svg('image')} ${h(t('screenshot_on_file'))}</div>` : '';
    return `${badge(p.status)}${p.resubmission ? ` <span class="badge b-info">${h(t('resubmission'))}</span>` : ''}${p.reason ? `<div class="small muted">${h(p.reason)}</div>` : ''}${shot}`;
  }
  function contactInput(id) {
    return `<div class="bd-tel"><span class="bd-cc" aria-hidden="true">+88</span><input id="${id}" name="contact_number" class="input num" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="11" placeholder="01XXXXXXXXX" required aria-required="true" aria-describedby="${id}-h"></div><span class="hint" id="${id}-h">${h(t('pm_contact_hint'))}</span>`;
  }
  const bnDigits = (v) => String(v || '').replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6));
  function contactCheck(v) {
    let s = bnDigits(v).replace(/[\s-]/g, '');
    if (s.startsWith('+88')) s = s.slice(3); else if (/^880\d{10}$/.test(s)) s = s.slice(2);
    if (!/^01\d{9}$/.test(s)) return 'bad_contact';
    if (!/^01[3-9]/.test(s)) return 'bad_prefix';
    return null;
  }
  async function shotCheck(f) {
    if (!f) return 'screenshot_required';
    if (f.size > SHOT_MAX || f.size < 32) return 'bad_screenshot';
    if (f.type && !SHOT_TYPES.includes(f.type.toLowerCase())) return 'bad_screenshot';
    if (!/\.(jpe?g|png|webp)$/i.test(f.name || 'x.png')) return 'bad_screenshot';
    const b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
    const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
    const webp = String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' && String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP';
    if (!jpg && !png && !webp) return 'bad_screenshot';
    try {
      if (window.createImageBitmap) { const bm = await createImageBitmap(f); const ok = bm.width >= 50 && bm.height >= 50; bm.close && bm.close(); if (!ok) return 'bad_screenshot'; }
    } catch { return 'bad_screenshot'; }
    return null;
  }
  // v8.4 bKash TrxID: exactly 10 letters / digits (spaces ignored). Live "n/10" counter while bKash is the chosen method.
  const trxNorm = (v) => String(v || '').toUpperCase().replace(/\s+/g, '');
  const formMethod = (form) => String((form.querySelector('[name="method"]') || {}).value || '');
  function trxCount(form) {
    const inp = form && form.querySelector('[name="trx_id"]'); const out = inp && document.getElementById(inp.id + '-cnt');
    if (!out) return;
    const on = formMethod(form) === 'bkash', n = trxNorm(inp.value).length;
    out.hidden = !on;
    out.textContent = on ? `${digits(n)}/${digits(10)}` : '';
    out.classList.toggle('ok', on && n === 10); out.classList.toggle('over', on && n > 10);
  }
  const pmText = (code, fallback) => { const k = 'pm_' + code; const v = t(k); return v === k ? (fallback || t('pm_server_error')) : v; };
  function fieldErr(form, name, code) {
    const inp = form.querySelector(`[name="${name}"]`); const f = inp && inp.closest('.field'); if (!f) return;
    let e = name === 'screenshot' ? $('.shot-err', f) : $('.err:not(.shot-err)', f);
    if (!e) { e = document.createElement('p'); e.className = 'err'; e.setAttribute('role', 'alert'); f.appendChild(e); }
    f.classList.toggle('invalid', !!code); e.textContent = code ? pmText(code) : ''; e.hidden = !code;
    if (inp && name !== 'screenshot') inp.setAttribute('aria-invalid', code ? 'true' : 'false');
  }
  function shotWire(root) {
    let file = null, url = null;
    const fi = $('.shot-file', root), prev = $('.shot-prev', root), btn = $('.shot-add', root);
    if (!fi || !btn) return { file: () => null };
    const form = fi.closest('form') || root;
    const ti = form.querySelector('[name="trx_id"]');
    if (ti) { const c = () => trxCount(form); ti.addEventListener('input', c); ti.addEventListener('focus', c); form.addEventListener('nx7:method', c); c(); }
    const paint = () => {
      if (url) URL.revokeObjectURL(url); url = file ? URL.createObjectURL(file) : null;
      prev.hidden = !file; btn.classList.toggle('has', !!file);
      $('span', btn).textContent = t(file ? 'change_screenshot' : 'add_screenshot');
      prev.innerHTML = file ? `<img src="${url}" alt="${h(t('screenshot'))}"><span class="small"><b>${h(t('screenshot'))}</b><br><span class="muted">${h(file.name || '')}</span></span><button class="icon-btn" type="button" aria-label="${h(t('remove'))}">${svg('x')}</button>` : '';
      $('button', prev)?.addEventListener('click', () => { file = null; fi.value = ''; paint(); btn.focus(); });
    };
    btn.addEventListener('click', () => fi.click());
    fi.addEventListener('change', async () => {
      const f = fi.files[0]; if (!f) return;
      const bad = await shotCheck(f);
      fieldErr(form, 'screenshot', bad);
      if (bad) { fi.value = ''; file = null; paint(); return; }
      file = f; paint();
    });
    return { file: () => file, clear: () => { file = null; fi.value = ''; paint(); } };
  }
  /** Validate inline, then POST the multipart form. Throws an Error with .data.fields for showErr(). */
  async function paySubmit(url, form, picker, extra = {}) {
    if (form._paying) { const e = new Error(t('pm_in_progress')); e.data = {}; e.inline = true; throw e; }
    const f = { ...formData(form), ...extra };
    const errs = {};
    if (!String(f.trx_id || '').trim()) errs.trx_id = 'trx_required';
    else if (f.method === 'bkash' && !/^[A-Z0-9]{10}$/.test(trxNorm(f.trx_id))) errs.trx_id = 'bkash_trx_len';
    const cc = contactCheck(f.contact_number); if (cc) errs.contact_number = cc;
    const sc = await shotCheck(picker && picker.file()); if (sc) errs.screenshot = sc;
    for (const n of ['trx_id', 'contact_number', 'screenshot']) fieldErr(form, n, errs[n] || null);
    if (Object.keys(errs).length) {
      const first = Object.values(errs)[0]; const e = new Error(pmText(first));
      e.data = { fields: {} }; e.inline = true; form.querySelector('[aria-invalid="true"]')?.focus(); throw e;
    }
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) if (k !== 'screenshot' && v != null && v !== '') fd.append(k, String(v));
    fd.append('screenshot', picker.file(), picker.file().name || 'screenshot');
    form.dataset.idem ||= (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
    form._paying = true;
    $$('[type="submit"]', form).forEach((b) => { b.disabled = true; });
    if (f.method === 'bkash') toast(t('pm_verifying')); // the in-app agent reads the TrxID from the screenshot (a few seconds)
    try {
      const out = await api('POST', url, fd, { headers: { 'Idempotency-Key': form.dataset.idem } });
      delete form.dataset.idem;
      if (out.payment && out.payment.warning === 'duplicate_screenshot') toast(t('pm_duplicate_screenshot'), 'warn');
      return out;
    } catch (err) {
      if (err.network) err.message = t('pm_server_error');
      else if (err.code) err.message = pmText(err.code, err.status >= 500 ? t('pm_server_error') : err.message);
      const fields = err.data && err.data.fields;
      if (fields) { for (const k of Object.keys(fields)) fieldErr(form, k, err.code); err.inline = true; }
      throw err;
    } finally { form._paying = false; $$('[type="submit"]', form).forEach((b) => { b.disabled = false; }); }
  }
  // v8.4.1 PILL clock (one shared component: public header, customer panel, admin top bar, Gate dashboard): a black
  // capsule with an orange ring that fills over each minute and the time in orange; on the Gate dashboard a large black
  // card whose orange border fills over the minute. Time is always Asia/Dhaka (UTC+6) whatever the device's time zone.
  // One 1-second ticker drives every clock on the page (no per-frame JavaScript): the ring glides to the next second
  // with a 1 s CSS transition, or steps once a second when "Reduce animations" / prefers-reduced-motion is on. Paused
  // while the tab is hidden, stopped when no clock is left. Screen readers get the full text (hh:mm:ss AM · dd/mm/yy),
  // which is also the hover / tap tooltip.
  const CK_C = 45.239; // circumference of the ring (r = 7.2)
  // v8.9 NIXIE tube clock (public header + customer panel, owner's picture): glass tubes with a glowing orange digit,
  // a mesh grid and two-dot colons, 24-hour HH:MM:SS (phones show HH:MM in the header). Tap / hover opens the big
  // "NIXIE TUBE TIME" card. Admin keeps the pill clock ('bar' / 'widget').
  const nxTube = (k) => `<span class="nx-tube" data-k="${k}"><b class="nx-dig">0</b></span>`;
  const nxCol = () => '<span class="nx-col"><i></i><i></i></span>';
  const nxRow = (cls = '') => `<span class="nx-row ${cls}">${nxTube(0)}${nxTube(1)}${nxCol()}${nxTube(2)}${nxTube(3)}<span class="nx-sec">${nxCol()}${nxTube(4)}${nxTube(5)}</span><span class="nx-ap"></span></span>`;
  // v8.19.3 clock colour (owner): green by default, changeable any time from the clock card, the menu or the footer.
  // Saved on this device (nx7_clock) and applied before first paint by boot.js.
  // v8.24 Arena Chrono (owner's kit): the default is the kit's orange; every other colour is saved (nx7_clock).
  function clockColors() { return ['orange', 'green', 'red', 'blue', 'purple', 'white']; } // a function: hoisted, the menu is built earlier
  function clockColor() { const c = root.dataset.clock; return clockColors().includes(c) ? c : 'orange'; }
  function setClockColor(c) {
    if (!clockColors().includes(c)) return;
    if (c === 'orange') { delete root.dataset.clock; LS.del('nx7_clock'); } else { root.dataset.clock = c; LS.set('nx7_clock', c); }
    $$('[data-ckc]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ckc === c)));
    $$('n7-arena-clock').forEach((x) => { if (x.getAttribute('accent') !== c) x.setAttribute('accent', c); });
  }
  // v8.24 Arena Chrono header clock (n7-arena-clock.js, the owner's kit): one custom element with its own single timer,
  // Dhaka time, 12-hour AM / PM, date + colour card on tap (Escape closes). Theme and language follow <html> by
  // themselves; the colour and the Reduce-animations switch are wired here. Admin keeps the pill clock.
  function chronoHtml() { return `<n7-arena-clock class="head-clock" accent="${clockColor()}"${root.dataset.motion === 'reduced' ? ' reduced-motion' : ''}></n7-arena-clock>`; }
  function chronoLoad() {
    if (window.customElements && customElements.get('n7-arena-clock')) return;
    if (document.querySelector('script[data-chrono]')) return;
    const sc = document.createElement('script'); sc.src = '/assets/js/n7-arena-clock.js'; sc.dataset.chrono = ''; document.head.appendChild(sc);
  }
  document.addEventListener('n7-clock-accent', (e) => { if (e.detail) setClockColor(e.detail.accent); });
  function clockSwatches() { return `<span class="ck-sws" role="group" aria-label="${h(t('clock_color'))}">${clockColors().map((c) => `<button type="button" class="ck-sw" data-ckc="${c}" aria-pressed="${c === clockColor()}" aria-label="${h(t('clock_color'))}: ${h(t('color_' + c))}" title="${h(t('color_' + c))}"></button>`).join('')}</span>`; }
  function clockFace(size) {
    if (size === 'nixie') return `<span class="nx-face" aria-hidden="true">${nxRow()}</span>`;
    if (size === 'widget') {
      return `<span class="ck-card" aria-hidden="true"><svg class="ck-frame" viewBox="0 0 320 132" preserveAspectRatio="none" focusable="false"><rect class="ck-track" x="4" y="4" width="312" height="124" rx="40" pathLength="100"/><rect class="ck-prog" x="4" y="4" width="312" height="124" rx="40" pathLength="100"/></svg>
        <span class="ck-sub ck-date"></span><b class="ck-big"><span class="ck-hm">--:--</span><small class="ck-ap"></small></b><span class="ck-sub">${h(t('clock_dhaka'))}</span></span>`;
    }
    return `<span class="ck-pill" aria-hidden="true"><svg class="ck-ring" viewBox="0 0 18 18" focusable="false"><circle class="ck-track" cx="9" cy="9" r="7.2"/><circle class="ck-prog" cx="9" cy="9" r="7.2" transform="rotate(-90 9 9)"/></svg><b class="ck-hm">--:--</b></span>`;
  }
  /** size: 'nixie' (public header + customer panel) | 'nav' (compact pill) | 'bar' (admin top bar) | 'widget' (Gate dashboard). */
  function clockHtml({ cls = '', size = 'nav' } = {}) {
    const tip = size === 'nixie'
      ? `<span class="ck-tip nx-card"><span class="nx-title" aria-hidden="true">NIXIE TUBE TIME</span><span aria-hidden="true">${nxRow('nx-big')}</span><span class="nx-foot" aria-hidden="true"></span>${clockSwatches()}</span>`
      : '<span class="ck-tip" aria-hidden="true"></span>';
    return `<span class="nx-clock ck-${size} ${cls}" role="timer" tabindex="0" aria-live="off" aria-label="${h(t('clock_label'))}">${clockFace(size)}${tip}<span class="sr-only ck-txt"></span></span>`;
  }
  /** The six nixie digits, 12-hour 'hhMMSS' with a leading zero (v8.19.3 owner: 12-hour; AM / PM sits beside the tubes). */
  function clockDigits(p) {
    return `${p2(((p.h + 11) % 12) + 1)}${p2(p.m)}${p2(p.s)}`;
  }
  /** Dhaka wall-clock parts from a millisecond timestamp (device time zone ignored). */
  function dhakaNow(ms = Date.now()) {
    const d = new Date(ms + OFF * 1000);
    return { h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), ms: d.getUTCMilliseconds(), sec: Math.floor(ms / 1000) };
  }
  /** Share of the current minute shown by the ring (0..1). smooth: the target the ring glides to during this second. */
  function clockFrac(p, smooth = true) { return smooth ? (p.s + 1) / 60 : p.s / 60; }
  /** Short face text: 'h:mm' + AM / PM (Bangla digits and এএম / পিএম in Bangla). */
  function clockHM(p) {
    return { hm: digits(`${((p.h + 11) % 12) + 1}:${p2(p.m)}`), ap: lang === 'bn' ? (p.h < 12 ? 'এএম' : 'পিএম') : (p.h < 12 ? 'AM' : 'PM') };
  }
  /** 'HH:MM:SS AM · dd/mm/yy' (Bangla digits in Bangla). */
  function clockText(p) {
    const ap = lang === 'bn' ? (p.h < 12 ? 'এএম' : 'পিএম') : (p.h < 12 ? 'AM' : 'PM');
    return `${digits(`${p2(((p.h + 11) % 12) + 1)}:${p2(p.m)}:${p2(p.s)}`)} ${ap} · ${fmtDate(p.sec)}`;
  }
  let clockTimer = null;
  function clockPaint(smooth) {
    const all = document.querySelectorAll('.nx-clock');
    if (!all.length) return false;
    const p = dhakaNow(), txt = clockText(p), f = clockFrac(p, smooth), hm = clockHM(p);
    const snap = smooth && p.s === 0; // a new minute: the ring restarts from empty without gliding backwards
    for (const c of all) {
      c.classList.toggle('ck-smooth', smooth); c.classList.toggle('ck-snap', snap);
      const ring = c.querySelector('.ck-ring .ck-prog'); if (ring) ring.style.strokeDashoffset = (CK_C * (1 - f)).toFixed(3);
      const frame = c.querySelector('.ck-frame .ck-prog'); if (frame) frame.style.strokeDashoffset = (100 * (1 - f)).toFixed(2);
      if (snap) c.getBoundingClientRect(); // apply the reset before gliding again
      c.querySelectorAll('.ck-hm').forEach((x) => { x.textContent = hm.hm; });
      const ap = c.querySelector('.ck-ap'); if (ap) ap.textContent = hm.ap;
      const dt = c.querySelector('.ck-date'); if (dt) dt.textContent = fmtDate(p.sec);
      const tx = c.querySelector('.ck-txt'); if (tx) tx.textContent = txt;
      const tp = c.querySelector('.ck-tip'); if (tp && !tp.classList.contains('nx-card')) tp.textContent = txt;
      if (c.classList.contains('ck-nixie')) {
        const dg = clockDigits(p);
        for (const tb of c.querySelectorAll('.nx-tube')) {
          const b = tb.firstElementChild, v = dg[tb.dataset.k];
          if (b.textContent === v) continue;
          b.textContent = v;
          if (smooth) { tb.classList.remove('nx-flick'); void tb.offsetWidth; tb.classList.add('nx-flick'); } // the cathode lights up
        }
        c.querySelectorAll('.nx-ap').forEach((x) => { if (x.textContent !== hm.ap) x.textContent = hm.ap; });
        const ft = c.querySelector('.nx-foot'); if (ft) ft.textContent = `DHAKA · ${fmtDate(p.sec)} · 12-HOUR`;
      }
      c.title = txt;
    }
    return true;
  }
  function clockStop() { clearTimeout(clockTimer); clockTimer = null; }
  function clockStart() {
    clockStop();
    if (document.hidden) return;
    const smooth = !reducedMotion(); // smooth: 1 s CSS glide per second; reduced: discrete 1-second step
    const loop = () => { if (!clockPaint(smooth)) return clockStop(); clockTimer = setTimeout(loop, 1000 - (Date.now() % 1000) + 5); };
    loop();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clockStop(); else clockStart(); });
  // tap shows the time tooltip on touch screens (hover / keyboard focus show it via CSS)
  document.addEventListener('click', (e) => {
    const sw = e.target.closest && e.target.closest('[data-ckc]');
    if (sw) { setClockColor(sw.dataset.ckc); return; } // colour swatch: keep the card open
    const c = e.target.closest && e.target.closest('.nx-clock');
    document.querySelectorAll('.nx-clock.tip-on').forEach((x) => { if (x !== c) x.classList.remove('tip-on'); });
    if (c) c.classList.toggle('tip-on');
  });
  // the "Reduce animations" switch changes data-motion on <html>: restart in the right mode
  new MutationObserver(() => {
    clockStart();
    $$('n7-arena-clock').forEach((x) => x.toggleAttribute('reduced-motion', root.dataset.motion === 'reduced'));
  }).observe(root, { attributes: true, attributeFilter: ['data-motion'] });

  window.NX7 = {
    venueAddress, mapButtons, mapEmbed, venue: V,
    onSlots, page: life, go, logout, pageKey, view, keepInputs, writes, scrollTo: (y) => router.scrollNow(y), restoreScroll: (y) => router.restore(y), preload: (href) => router.preload(href, 'high'), stale: (sc) => life.stale(sc), HANG,
    bus: NX7Bus, realtime, pushNotif, rulesHtml, showRules, attachPwToggles, productArt, facCard, facSizes, settingsNow: () => settings || {}, regReason, t, lang, h, $, $$, qs, api, info: () => life.guard(info()), me: () => me, whoami: () => life.guard(whoami()), money, num, digits, pick, fmtTime, fmtDate, fmtYmd, fmtDay, dayParts, dayLabel, fmtMinute, fmtDateTime, ago, toEpoch,
    priceUnit, rateText, fromText, advanceText, areaKind, productPrice, safeNext, loginHref, photoInfo,
    svg, actIcon, art, emptyArt, picture, hasPhoto, toast, modal, confirmBox, askReason, showErr, formData, bindForm, skeleton, emptyState, errorState, load,
    badge, facState, foodTile, pwPanel, timePicker, pickGame, tmScan, sampleTag, reveal, counters, swap, themeWipe, dodge, pwToggle, waLink, agentCard, sessionTicker, cameraCapture, mountChart, barsSvg, confetti, slideTo, tabs, barChart, donut, logoHtml, paintLogos, setTheme, toggleTheme, setLang, setMotion, reducedMotion,
    notify, jelly, lamp, clockHtml, setClockColor, clockColor, clockColors, clockStart, clockStop, clockFrac, clockHM, clockText, clockDigits, dhakaNow, trxInput, trxCount, payStatus, contactInput, contactCheck, shotCheck, shotWire, paySubmit, pmText, plural, sparkSvg, areaSvg, barSvg, donutSvg, editSheet, install, shell: (o) => life.guard(shell(o)), onboarding, humanCheck, captcha, otpInputs, applyI18n, LS, settings: () => settings, media: () => media, ICON: P,
  };
})();
