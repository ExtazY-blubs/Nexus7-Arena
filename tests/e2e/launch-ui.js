// v8.26.2 launch check, browser regressions (SAMPLE data on a local test server only):
//  D1 a script the CDN adds to every page (Cloudflare's analytics beacon) is never fetched or run from our own domain when the
//     app moves between pages in place: no 404, no "MIME type" console error, the page settles (network idle) after each move.
//  D2 the booking, voucher and series pages opened without an id ask the server for nothing and show a titled empty state,
//     for a guest and for a signed-in customer.
//  D7 / D8 (v8.26.3) on a slow phone the Community filter chips and the Shop's loaded products no longer push what is
//     already on screen down (layout jump measured the way Chrome does, limit 0.05 as in test:perf).
//  D9 (v8.26.5) in test mode the banner above the header no longer pushes Home's photo (already drawn) down.
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-launch-ui-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';

(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const d = require(R + 'src/db').get();
  const custMobile = d.prepare(`SELECT mobile FROM customers WHERE is_sample = 1 AND status = 'active' ORDER BY id LIMIT 1`).get().mobile;
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const b = await chromium.launch();
  const open = async (opt, who) => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', 'en'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* off */ } });
    await c.request.get(base + '/api/csrf');
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'cust') await c.request.post(base + '/api/auth/login', { data: { identifier: custMobile, password: sample.password }, headers: { 'x-csrf-token': cc } });
    const p = await c.newPage();
    p.log = []; p.errs = [];
    p.on('request', (q) => p.log.push({ type: q.resourceType(), url: q.url() }));
    p.on('pageerror', (e) => p.errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') p.errs.push(m.text()); });
    return p;
  };

  // ---------------------------------------------------------------- D1: the CDN's own script on every page
  for (const [label, opt] of [['phone', devices['Pixel 7']], ['PC', { viewport: { width: 1440, height: 900 } }]]) {
    const p = await open(opt, 'guest');
    let beaconRuns = 0;
    // what the CDN does in production: one extra cross-origin script at the end of every HTML page
    await p.context().route(base + '/**', async (route) => {
      const resp = await route.fetch();
      if (!String(resp.headers()['content-type'] || '').includes('text/html')) return route.fulfill({ response: resp });
      const body = (await resp.text()).replace('</body>', `<script defer src="${BEACON}" data-cf-beacon='{"token":"SAMPLE"}'></script></body>`);
      return route.fulfill({ response: resp, body });
    });
    await p.context().route(BEACON, (route) => { beaconRuns++; return route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* SAMPLE beacon */' }); });
    await p.goto(base + '/', { waitUntil: 'networkidle' });
    await wait(600);
    const docs0 = p.log.filter((x) => x.type === 'document').length;
    const moves = ['/facilities.html', '/shop.html', '/availability.html', '/'];
    const settled = [];
    for (const u of moves) {
      await p.evaluate((x) => NX7.go(x), u);
      await p.waitForFunction((x) => location.pathname === x && document.body.dataset.page, u, { timeout: 10000 });
      settled.push(await p.waitForLoadState('networkidle', { timeout: 8000 }).then(() => true, () => false));
      await wait(300);
    }
    const ours = p.log.filter((x) => x.url.startsWith(base) && /beacon/.test(x.url)).map((x) => x.url.slice(base.length));
    const mime = p.errs.filter((e) => /MIME type|beacon/i.test(e) && !/Content Security Policy/i.test(e));
    const docs = p.log.filter((x) => x.type === 'document').length - docs0;
    ok(!ours.length, `${label}: the CDN script is never asked from our own domain on in-place moves${ours.length ? ' — ' + ours.join(', ') : ''}`);
    ok(!mime.length, `${label}: no "MIME type" / beacon console error${mime.length ? ' — ' + mime[0] : ''}`);
    ok(settled.every(Boolean), `${label}: every in-place move settles (network idle) — ${settled.map((x) => (x ? 'idle' : 'BUSY')).join(', ')}`);
    ok(docs === 0, `${label}: ${moves.length} moves, ${docs} full page loads (in place)`);
    ok(beaconRuns <= 1, `${label}: the CDN's own copy is fetched at most once from its own origin (${beaconRuns})`);
    await p.context().close();
  }

  // ---------------------------------------------------------------- D2: id pages opened without an id
  const EMPTY_ID = /\/api\/(bookings|vouchers|me\/recurring)\/(?:$|\?|\/|undefined|null)/;
  for (const who of ['guest', 'cust']) for (const u of ['/booking.html', '/voucher.html', '/series.html']) {
    const p = await open(devices['Pixel 7'], who);
    await p.goto(base + u, { waitUntil: 'networkidle' });
    await wait(500);
    const bad = p.log.filter((x) => x.url.startsWith(base) && EMPTY_ID.test(x.url.slice(base.length))).map((x) => x.url.slice(base.length));
    const view = await p.evaluate(() => ({ h1: [...document.querySelectorAll('h1')].filter((x) => x.offsetParent).map((x) => x.textContent.trim()).join(' | '), path: location.pathname,
      action: [...document.querySelectorAll('#box a.btn, main a.btn')].filter((x) => x.offsetParent).map((x) => x.getAttribute('href')).join(' ') }));
    const errs = p.errs.filter((e) => !/Content Security Policy/i.test(e));
    ok(!bad.length && !errs.length && (view.h1 || view.path !== u), `${who} ${u} without an id: ${bad.length ? 'asked ' + bad.join(', ') : 'no request with an empty id'}; ${view.path !== u ? 'sent to ' + view.path : `heading "${view.h1}", action ${view.action || '—'}`}${errs.length ? ' — ' + errs[0] : ''}`);
    await p.context().close();
  }

  // ---------------------------------------------------------------- D5 / D6: what the customer is told about money
  {
    const time = require(R + 'src/time'), bookings = require(R + 'src/bookings');
    const cust = d.prepare(`SELECT id FROM customers WHERE mobile = ?`).get(custMobile);
    const staff = await b.newContext({ serviceWorkers: 'block' });
    await staff.request.get(base + '/api/csrf');
    await staff.request.get(base + require(R + 'src/adminGate').pathFor('super_admin') + '/', { maxRedirects: 0 });
    const sc = decodeURIComponent((await staff.cookies()).find((x) => x.name === 'nx7_csrf').value);
    await staff.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': sc } });
    const sp = async (u, data) => (await staff.request.post(base + u, { data, headers: { 'x-csrf-token': sc } })).status();
    const make = (date, minute) => {
      const x = bookings.create({ activity: 'badminton', date, start_minute: minute, duration_minutes: 60, unit_code: 'badminton_court_1' }, { customerId: cust.id, source: 'online', actor: { type: 'customer', id: cust.id }, isSample: true });
      return d.prepare('SELECT * FROM bookings WHERE reference = ?').get((x.booking || x).reference);
    };
    // the venue's business day, as the app counts it; a weekday (Fri/Sat are one weekend price all day, so the
    // 'cheaper hour' move below needs Sun-Thu — v8.28.3: the test failed whenever +6 days landed on a weekend)
    let date = time.addDays(time.businessDate(), 6);
    while ([5, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())) date = time.addDays(date, 1);
    const full = make(date, 20 * 60), part = make(date, 8 * 60);
    const steps = [await sp(`/api/admin/bookings/${full.id}/payments`, { method: 'cash', amount: full.total_amount }), await sp(`/api/admin/bookings/${full.id}/status`, { to: 'approved' }),
      await sp(`/api/admin/bookings/${part.id}/payments`, { method: 'cash', amount: part.advance_amount }), await sp(`/api/admin/bookings/${part.id}/status`, { to: 'approved' })];
    ok(steps.every((s) => s === 200 || s === 201), `SAMPLE bookings paid and approved by staff (${steps.join(', ')})`);
    const p = await open(devices['Pixel 7'], 'cust');
    const card = async (ref) => { await p.goto(base + '/booking.html?ref=' + encodeURIComponent(ref), { waitUntil: 'networkidle' }); await wait(500); return p.evaluate(() => ({ next: document.querySelector('.next-card')?.innerText || '', say: document.querySelector('.next-card p')?.innerText || '', box: document.querySelector('#box')?.innerText || '' })); };
    const c1 = await card(full.reference), c2 = await card(part.reference);
    ok(/fully paid/i.test(c1.next) && !/pay the balance/i.test(c1.next), `paid in full and approved: "${c1.say}"`);
    ok(/pay the balance at the venue/i.test(c2.next), `advance only and approved: "${c2.say}"`);
    // moved by staff to a cheaper hour after paying in full: the customer sees the money owed back
    ok(await sp(`/api/admin/bookings/${full.id}/reschedule`, { date, start_minute: 10 * 60, duration_minutes: 60, reason: 'SAMPLE moved', reprice: true }) === 200, 'staff move the paid booking to a cheaper hour');
    const after = d.prepare('SELECT total_amount, paid_amount FROM bookings WHERE id = ?').get(full.id);
    const c3 = await card(full.reference);
    const over = after.paid_amount - after.total_amount;
    const line = (c3.box.split('\n').find((x) => /paid over the total/i.test(x)) || '') + ' ' + (c3.box.split('\n')[c3.box.split('\n').findIndex((x) => /paid over the total/i.test(x)) + 1] || '');
    ok(over > 0 && /paid over the total/i.test(c3.box) && line.replace(/[^0-9]/g, '').includes(String(over)), `the customer sees "${line.trim()}" (total ৳${after.total_amount}, paid ৳${after.paid_amount})`);
    ok(!p.errs.length, `no script errors on the booking page${p.errs.length ? ' — ' + p.errs[0] : ''}`);
    await p.context().close(); await staff.close();
  }

  // ---------------------------------------------------------------- D7 / D8: nothing already drawn moves while a page loads
  // A slow phone draws the page before the server answers. That order is forced here by holding one answer for 1.2 s:
  // Community: the sign-in check (the filter chips used to wait for it, then push the drawn list down).
  // Shop: the product list (the loaded products used to push the note and footer, already on screen, down); only what moves
  // after the header is up is counted there (the header arriving late on a slow line is a separate, known item).
  // Live settings (no test banner), as on nexus7arena.com.
  {
    const settings = require(R + 'src/settings');
    settings.set('go_live', true);
    for (const [u, hold, afterHeader] of [['/community.html', /^\/api\/auth\/me$/, false], ['/shop.html', /^\/api\/public\/products$/, true]]) {
      const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'guest');
      await p.addInitScript(() => {
        window.__sh = []; window.__hdrAt = null;
        new MutationObserver(() => { if (window.__hdrAt == null && document.querySelector('.site-head')) window.__hdrAt = performance.now(); }).observe(document, { childList: true, subtree: true });
        new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput && e.value > 0.0005) window.__sh.push({ v: e.value, t: e.startTime,
          n: (e.sources || []).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).join('|').slice(0, 60) }); })).observe({ type: 'layout-shift', buffered: true });
      });
      await p.route((url) => hold.test(url.pathname), async (route) => { await wait(1200); return route.continue(); });
      await p.goto(base + u, { waitUntil: 'load' });
      await p.waitForLoadState('networkidle'); await wait(800);
      const m = await p.evaluate((after) => { const sh = window.__sh.filter((x) => !after || (window.__hdrAt != null && x.t > window.__hdrAt + 100));
        return { cls: +sh.reduce((a, x) => a + x.v, 0).toFixed(3), sh: sh.filter((x) => x.v > 0.005).slice(0, 3).map((x) => x.v.toFixed(3) + ' ' + x.n) }; }, afterHeader);
      ok(m.cls <= 0.05, `${u} on a slow phone: nothing already drawn moves while it loads (layout shift ${m.cls}${afterHeader ? ' once the header is up' : ''}, limit 0.05${m.sh.length ? ' — ' + m.sh.join(', ') : ''})`);
      await p.context().close();
    }
    settings.set('go_live', false);
  }

  // ---------------------------------------------------------------- D9: the test-mode banner does not push the page down
  // In test mode (go live off) a banner sits above the header. It was added only after the sign-in check, so on a slow phone
  // Home's photo, drawn as soon as the settings arrive, moved down by the banner's height (0.058 > 0.05 in the older-phone
  // check). The sign-in check is held for 1.2 s here to force that order.
  for (const u of ['/', '/community.html']) {
    const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'guest');
    await p.addInitScript(() => {
      window.__sh = [];
      new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput && e.value > 0.0005) window.__sh.push({ v: e.value,
        n: (e.sources || []).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).join('|').slice(0, 60) }); })).observe({ type: 'layout-shift', buffered: true });
    });
    await p.route((url) => /^\/api\/auth\/me$/.test(url.pathname), async (route) => { await wait(1200); return route.continue(); });
    await p.goto(base + u, { waitUntil: 'load' });
    await p.waitForLoadState('networkidle'); await wait(800);
    const m = await p.evaluate(() => ({ bar: !!document.querySelector('body > .testbar'), cls: +window.__sh.reduce((a, x) => a + x.v, 0).toFixed(3),
      sh: window.__sh.filter((x) => x.v > 0.005).slice(0, 3).map((x) => x.v.toFixed(3) + ' ' + x.n) }));
    ok(m.bar && m.cls <= 0.05, `${u} in test mode on a slow phone: the test banner is shown and nothing already drawn moves (banner ${m.bar ? 'shown' : 'missing'}, layout shift ${m.cls}, limit 0.05${m.sh.length ? ' — ' + m.sh.join(', ') : ''})`);
    await p.context().close();
  }

  await b.close(); srv.close();
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
