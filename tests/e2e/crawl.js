#!/usr/bin/env node
'use strict';
/*
 * UI crawler: opens every public page, every customer-panel section and every admin menu item at 360, 768 and 1440 px,
 * clicks the menus, and fails on console errors, page errors, failed requests, broken links or horizontal overflow.
 * Runs against a throw-away database filled with SAMPLE data.   npm run test:ui
 * Needs Playwright with Chromium (pre-installed on the build machine; elsewhere: npm i -D playwright && npx playwright install chromium).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-crawl-'));
process.env.NX7_ENV_FILE = path.join(dir, 'none.env');
process.env.DB_PATH = path.join(dir, 'crawl.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.SESSION_SECRET = 'crawl-secret-'.padEnd(64, 'x');
process.env.NODE_ENV = 'test';

const WIDTHS = (process.env.CRAWL_WIDTHS || '360,768,1440').split(',').map(Number);
const ONLY = process.env.CRAWL_ONLY || ''; // public | account | admin
const SHOTS = process.env.CRAWL_SHOTS || ''; // folder for screenshots (optional)

let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright is not installed. See the comment at the top of this file.'); process.exit(2); }

(async () => {
  const sample = require('../../scripts/sample-data');
  const r = await sample.run({ quiet: true });
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const d = db.get();
  const ref = d.prepare(`SELECT reference FROM bookings WHERE booking_status = 'approved' AND customer_id = (SELECT id FROM customers WHERE mobile = '01900000001') ORDER BY start_at LIMIT 1`).get().reference;
  const tour = d.prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const bookingId = d.prepare('SELECT id FROM bookings ORDER BY id LIMIT 1').get().id;
  const custId = d.prepare('SELECT id FROM customers ORDER BY id LIMIT 1').get().id;
  const tourId = d.prepare('SELECT id FROM tournaments ORDER BY id LIMIT 1').get().id;
  const recId = d.prepare('SELECT id FROM recurring_bookings ORDER BY id LIMIT 1').get().id;
  const saleId = d.prepare('SELECT id FROM sales ORDER BY id LIMIT 1').get().id;
  const acts = d.prepare('SELECT code FROM activities ORDER BY sort').all().map((x) => x.code);

  const browser = await chromium.launch();
  const problems = [];
  const allLinks = new Map(); // every internal link / image / script / stylesheet seen on any page -> first page it was seen on
  let visits = 0;

  async function newCtx(width) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 780 : 900 }, serviceWorkers: 'block' });
    // The first-visit onboarding is checked once separately; skip it for the crawl.
    await ctx.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); } catch { /* ignore */ } });
    return ctx;
  }
  async function login(ctx, kind) {
    await ctx.request.get(base + '/api/csrf');
    if (kind === 'staff') await ctx.request.get(base + require('../../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
    const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
    const res = kind === 'staff'
      ? await ctx.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: r.password }, headers: { 'x-csrf-token': csrf } })
      : await ctx.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: r.password }, headers: { 'x-csrf-token': csrf } });
    if (!res.ok()) throw new Error(`${kind} login failed: ${res.status()} ${await res.text()}`);
  }

  function watch(page, where) {
    const own = (u) => u.startsWith(base);
    page.on('console', (m) => { if (m.type() === 'error' && !(/status of 404/.test(m.text()) && /this-page-does-not-exist|signed-out|code=nope/.test(where()))) problems.push(`[console] ${where()}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`[pageerror] ${where()}: ${e.message}`));
    page.on('requestfailed', (q) => { const f = q.failure()?.errorText || ''; if (own(q.url()) && !/ERR_ABORTED/.test(f)) problems.push(`[requestfailed] ${where()}: ${q.url()} ${f}`); });
    page.on('response', (res) => {
      const u = res.url();
      if (!own(u) || res.status() < 400) return;
      // Expected answers: logged-out "me" probes and deliberate 404 page.
      if (/\/api\/(auth\/me|admin\/auth\/me|guest\/)/.test(u) && res.status() === 401) return;
      if (/\/this-page-does-not-exist/.test(u)) return;
      if (/\/api\/public\/tournaments\/nope$/.test(u) && res.status() === 404) return; // v8.28.1 a made-up tournament code: 404 on purpose
      // A booking/voucher looked up while signed out answers 404 on purpose (no probing other people's records).
      if (/\/api\/(bookings|vouchers)\//.test(u) && res.status() === 404 && /signed-out/.test(where())) return;
      problems.push(`[http ${res.status()}] ${where()}: ${u}`);
    });
  }

  async function check(page, label, width) {
    visits++;
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(150);
    const info = await page.evaluate((secret) => {
      const de = document.documentElement;
      const over = de.scrollWidth - window.innerWidth;
      const offenders = over > 1 ? [...document.querySelectorAll('body *')].filter((el) => { const rc = el.getBoundingClientRect(); return rc.right > window.innerWidth + 1 && rc.width > 0 && getComputedStyle(el).position !== 'fixed'; })
        .slice(0, 3).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')) : [];
      const deadButtons = [...document.querySelectorAll('a[href=""], a:not([href]):not([role]):not([name]):not([id])')].filter((a) => a.offsetParent && a.textContent.trim()).length;
      // "Coming soon" is a real facility status (v5.8): status badges, dropdowns and status notes are not placeholder text.
      const stat = new Set([...document.querySelectorAll('.badge, select, option, [data-status-text]')].map((e) => e.innerText));
      const text = [...stat].reduce((s, x) => (x ? s.split(x).join(' ') : s), document.body.innerText);
      const hrefs = [...document.querySelectorAll('a[href], link[rel="stylesheet"][href], img[src], script[src]')].map((e) => e.getAttribute('href') || e.getAttribute('src'))
        .filter((u) => u && u.startsWith('/') && !u.startsWith('//')).map((u) => u.split('#')[0]).filter(Boolean);
      // Floating chrome (tab bar, header) must be fully on screen and centred.
      const chrome = [...document.querySelectorAll('.bnav, body:not(.admin) .site-head')].filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').filter((e) => getComputedStyle(e).display !== 'none')
        .map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, off: r.left < -1 || r.right > innerWidth + 1, skew: Math.abs((r.left + r.right) / 2 - innerWidth / 2) > 2 }; }).filter((x) => x.off || x.skew).map((x) => x.cls);
      // the admin lives at the staff sign-in address: an admin page is one inside it (or the admin shell). A public page never
      // links to /admin, nor to a private sign-in address (v8.22: the public footer "Staff login" is the one door for every role).
      const inAdmin = location.pathname.startsWith('/admin') || location.pathname.startsWith(secret) || document.body.classList.contains('admin');
      const adminLinks = inAdmin || location.pathname.startsWith('/account') ? 0 : [...document.querySelectorAll('a[href]')].filter((a) => { const u = a.getAttribute('href'); return u.includes('/admin') || (secret !== '/staff-login' && u.includes(secret)); }).length;
      return { chrome, hrefs, adminLinks, over, offenders, deadButtons, lorem: /lorem ipsum|coming soon/i.test(text) || /\bTODO\b/.test(text), main: (document.querySelector('#main, main, #view')?.innerText || '').trim().length };
    }, require('../../src/adminGate').adminPath());
    for (const u of info.hrefs) if (!allLinks.has(u)) allLinks.set(u, label);
    if (info.chrome.length) problems.push(`[chrome off-centre] ${label} @${width}: ${info.chrome.join(', ')}`);
    if (info.adminLinks) problems.push(`[admin link on public page] ${label} @${width}`);
    if (info.over > 1) problems.push(`[overflow ${info.over}px] ${label} @${width}: ${info.offenders.join(', ')}`);
    if (info.deadButtons) problems.push(`[dead link] ${label} @${width}: ${info.deadButtons} anchor(s) without href`);
    if (info.lorem) problems.push(`[placeholder text] ${label} @${width}`);
    if (info.main < 20) problems.push(`[empty page] ${label} @${width}`);
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${label.replace(/[^a-z0-9]+/gi, '_')}-${width}.png`), fullPage: false }); }
  }

  const publicRoutes = ['/', '/facilities.html', ...acts.map((a) => `/facility.html?code=${a}`), '/availability.html', '/book.html', ...acts.map((a) => `/book.html?activity=${a}`),
    `/booking.html?ref=${ref}`, '/track.html', '/login.html', '/login.html#register', '/login.html#forgot', '/login.html#guest', '/shop.html', '/tournaments.html', `/tournament.html?code=${tour}`, '/tournament.html', '/tournament.html?code=nope', '/facility.html', '/voucher.html', '/series.html', // v8.28.1 cut-off links: a clear message, no crash
    '/community.html', '/messages.html', '/about.html', '/offline.html', '/styleguide', '/this-page-does-not-exist', '/sport/football', `/voucher.html?ref=${ref}`];
  const accountRoutes = ['#/', '#/bookings', '#/bookings?tab=pending', '#/bookings?tab=history', '#/recurring', '#/recurring/new', '#/payments', '#/vouchers', '#/notifications', '#/player', '#/community', '#/tournaments', '#/loyalty', '#/settings', '#/profile'];

  for (const width of WIDTHS) {
    // ---------- public
    if (!ONLY || ONLY === 'public') {
      const ctx = await newCtx(width);
      const page = await ctx.newPage();
      let cur = '';
      watch(page, () => cur);
      for (const u of publicRoutes) { cur = `${u}${/booking|voucher/.test(u) ? ' (signed-out)' : ''} @${width}`; await page.goto(base + u); await check(page, u, width); }
      // Menus: header links (desktop) or drawer (mobile), footer links; follow each internal link once.
      cur = `menus @${width}`;
      await page.goto(base + '/');
      await page.waitForLoadState('networkidle');
      const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('header a[href], nav a[href], footer a[href], .bottom-nav a[href], .drawer a[href]')].map((a) => a.getAttribute('href')))]
        .filter((h) => h && h.startsWith('/') && !h.startsWith('//')));
      for (const l of links) {
        cur = `link ${l} @${width}`;
        const res = await page.goto(base + l);
        if ((res && res.status() >= 400) || (!res && !l.includes("#"))) problems.push(`[broken link] ${l} (from home menus) @${width}: ${res && res.status()}`);
      }
      // Drawer / menu button toggles at mobile width.
      if (width < 900) {
        // the last menu link can be "Staff login", whose script redirect may land after the next goto: settle, then confirm Home
        await page.waitForLoadState('networkidle').catch(() => {});
        for (let i = 0; i < 3; i++) { await page.goto(base + '/'); await page.waitForLoadState('networkidle').catch(() => {}); if (new URL(page.url()).pathname === '/') break; }
        await page.waitForSelector('#menuBtn', { timeout: 15000 }).catch(() => {}); // header is built after two API calls; allow for a busy machine
        const btn = page.locator('[data-drawer-open], #menuBtn, .menu-btn, button[aria-controls="drawer"]').first();
        if (await btn.count()) { await btn.click(); await page.waitForTimeout(300); const vis = await page.locator('#drawer, .drawer').first().isVisible().catch(() => false); if (!vis) problems.push(`[menu] drawer did not open @${width}`); }
        else { problems.push(`[menu] no menu button found @${width}`); console.log('[menu] page state:', JSON.stringify(await page.evaluate(() => ({ url: location.href, ready: document.readyState, head: !!document.querySelector('.site-head'), main: (document.querySelector('#main') || {}).innerHTML?.slice(0, 120), body: document.body.innerHTML.slice(0, 300), scripts: [...document.scripts].map((s) => s.src.split('/').pop()) }))).slice(0, 1500)); }
      }
      // Theme and language toggles.
      await page.goto(base + '/');
      for (const sel of ['[data-toggle-theme], #themeBtn', '[data-toggle-lang], #langBtn']) {
        const b = page.locator(sel).first();
        if (await b.count() && await b.isVisible()) { await b.click(); await page.waitForTimeout(200); }
      }
      cur = `home (toggled) @${width}`;
      await check(page, 'home-toggled', width);
      await ctx.close();
    }
    // ---------- customer panel
    if (!ONLY || ONLY === 'account') {
      const ctx = await newCtx(width);
      await login(ctx, 'customer');
      const page = await ctx.newPage();
      let cur = '';
      watch(page, () => cur);
      for (const h of accountRoutes) { cur = `/account/${h} @${width}`; await page.goto(base + '/account/' + h); await check(page, '/account/' + h, width); }
      for (const u of ['/', '/book.html', `/booking.html?ref=${ref}`]) { cur = `${u} (customer) @${width}`; await page.goto(base + u); await check(page, u + ' (customer)', width); }
      await ctx.close();
    }
    // ---------- admin
    if (!ONLY || ONLY === 'admin') {
      const ctx = await newCtx(width);
      // Hidden admin: without the secret link, /admin and its API look like pages that do not exist.
      {
        const anon = await ctx.request.get(base + '/admin/');
        const anonApi = await ctx.request.get(base + '/api/admin/overview');
        if (anon.status() !== 404 || anonApi.status() !== 404) problems.push(`[admin not hidden] /admin -> ${anon.status()}, /api/admin -> ${anonApi.status()} @${width}`);
        await ctx.request.get(base + require('../../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
      }
      const page0 = await ctx.newPage();
      let cur = `/admin/login @${width}`;
      watch(page0, () => cur);
      await page0.goto(base + require('../../src/adminGate').adminPath() + '/login.html');
      await check(page0, '/admin/login', width);
      await page0.close();
      await login(ctx, 'staff');
      const page = await ctx.newPage();
      watch(page, () => cur);
      cur = `/admin/ @${width}`;
      await page.goto(base + '/admin/');
      await page.waitForLoadState('networkidle');
      // Flat sidebar (16 modules) + per-module tabs: every route the shell knows about is visited.
      const navs = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="#/"]')].map((a) => a.getAttribute('href')).concat(window.ADM.routes()))]);
      if (navs.length < 40) problems.push(`[admin nav] only ${navs.length} routes found @${width}`);
      const side = await page.evaluate(() => document.querySelectorAll('#admNav a[href^="#/"]').length);
      if (side < 16) problems.push(`[admin nav] sidebar has ${side} modules, expected 16 @${width}`);
      const extra = [`#/bookings/${bookingId}`, `#/customers/${custId}`, `#/tournaments/${tourId}`, `#/recurring/${recId}`, `#/items/sales/${saleId}`, '#/me', '#/sms', '#/sms/settings', '#/security', '#/audit', '#/backups'];
      for (const hsh of [...navs, ...extra.filter((x) => !navs.includes(x))]) {
        cur = `/admin/${hsh} @${width}`;
        await page.evaluate((x) => { location.hash = x; }, hsh);
        await page.waitForTimeout(80);
        await check(page, '/admin/' + hsh, width);
      }
      // Click through the sidebar menu itself (opens drawer on small screens).
      if (width < 1000) {
        const mb = page.locator('#navBtn, #navToggle, [data-nav-open]').first();
        if (await mb.count()) { await mb.click(); await page.waitForTimeout(250); }
        else problems.push(`[admin menu] no menu toggle @${width}`);
      }
      const firstItems = page.locator('#admNav a[href^="#/"]');
      const n = Math.min(await firstItems.count(), 60);
      for (let i = 0; i < n; i++) {
        const a = firstItems.nth(i);
        if (width < 1024 && !(await page.evaluate(() => document.getElementById('aside').classList.contains('on')))) {
          await page.waitForTimeout(300); // let the closing slide finish before reopening
          await page.locator('#navBtn').click(); await page.waitForTimeout(300);
        }
        if (!(await a.isVisible())) { const g = await a.getAttribute('href'); const grp = a.locator('xpath=ancestor::details[1]/summary'); if (await grp.count()) { await grp.click(); await page.waitForTimeout(100); } if (!(await a.isVisible())) { problems.push(`[admin menu] item not reachable ${g} @${width}`); continue; } }
        cur = `/admin/ click ${await a.getAttribute('href')} @${width}`;
        await a.click();
        await page.waitForTimeout(80);
      }
      await ctx.close();
    }
  }
  // Every link found anywhere (public, customer panel, admin) must answer 200/3xx. Admin links are checked as signed-in staff.
  {
    const ctx = await newCtx(1440);
    await login(ctx, 'staff'); await login(ctx, 'customer');
    for (const [u, from] of allLinks) {
      if (u.startsWith('/api/') && !/\/(pdf|qr|invoice)/.test(u)) continue;
      const res = await ctx.request.get(base + u, { maxRedirects: 5 });
      if (res.status() >= 400) problems.push(`[broken link] ${u} (found on ${from}): ${res.status()}`);
    }
    console.log(`Checked ${allLinks.size} distinct links, images, scripts and stylesheets found on the pages.`);
    await ctx.close();
  }
  await browser.close();
  server.close();
  db.close();
  const uniq = [...new Set(problems)];
  console.log(`Crawled ${visits} page views at widths ${WIDTHS.join(', ')}.`);
  if (uniq.length) { console.log(`${uniq.length} problem(s):\n` + uniq.join('\n')); process.exit(1); }
  console.log('No console errors, failed requests, broken links, dead anchors or horizontal overflow.');
})().catch((e) => { console.error(e); process.exit(1); });
