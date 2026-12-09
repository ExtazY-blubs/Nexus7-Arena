const fs = require('fs'), os = require('os'), path = require('path');
// v8.26 in-place navigation (customer site + staff panel), all on SAMPLE data, no real money:
//  - switching tabs/modules inside a section loads no new document; header, bottom bar, sidebar stay put
//  - five rapid taps end on the last one (address, heading, active tab and content agree)
//  - Back / Forward, deep links, refresh, keyboard (Enter) and Ctrl+click (new tab) keep working
//  - Shop: tab / category / search / scroll come back after other pages; Book: the unfinished form comes back
//  - preloading only reads page files (no /api call, nothing changed)
//  - admin: filtered Booking Management → booking → Back gives the same filters, page and scroll
//  - customer booking → admin approval → the customer's open booking page shows Approved after coming back to the tab
// Set SHOT_DIR=<folder> to save screenshots. ONLY=cust|admin|flow runs one part.
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-v826-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOT_DIR || '';
const ONLY = process.env.ONLY || '';
const shot = async (p, name, full = false) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: full }); };
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db');
  const d = db.get();
  const custs = d.prepare(`SELECT id, mobile FROM customers WHERE is_sample = 1 ORDER BY id`).all();
  // more SAMPLE bookings, so Booking Management has a second page to come back to
  { const time = require(R + 'src/time'), bookings = require(R + 'src/bookings'); let i = 0;
    for (let dd = 1; dd < 9; dd++) for (const hr of [6, 7, 11, 12, 13]) {
      const c = custs[i++ % custs.length];
      try { bookings.create({ activity: 'badminton', date: time.addDays(time.businessDate(), dd), start_minute: hr * 60, duration_minutes: 60, unit_code: 'badminton_court_1' }, { customerId: c.id, source: 'online', actor: { type: 'customer', id: c.id }, isSample: true }); } catch { /* slot rule: skip */ }
    } }
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const errs = [];
  const b = await chromium.launch();
  const ctx = async (opt, who, custMobile, theme = 'dark') => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript((th) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', 'en'); localStorage.setItem('nx7_theme', th); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* off */ } }, theme);
    await c.request.get(base + '/api/csrf');
    if (who === 'staff') await c.request.get(base + require(R + 'src/adminGate').pathFor('super_admin') + '/', { maxRedirects: 0 });
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'staff') await c.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': cc } });
    if (who === 'cust') await c.request.post(base + '/api/auth/login', { data: { identifier: custMobile, password: sample.password }, headers: { 'x-csrf-token': cc } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(e.message + ' @ ' + p.url()));
    p.csrf = cc; p.ctx = c;
    return p;
  };
  // every request the page makes, to tell documents (full loads) from data and files
  const watch = (p) => { const log = []; p.on('request', (q) => log.push({ type: q.resourceType(), method: q.method(), url: q.url() })); return log; };
  const docs = (log) => log.filter((x) => x.type === 'document');
  const settle = (p) => p.waitForFunction(() => !document.querySelector('main[style*="display: none"]') && !document.querySelector('#main [aria-busy="true"]') && !document.querySelector('#main .nx-pageskel'), null, { timeout: 8000 }).catch(() => {});
  // a real pointer press where the link is on screen (Playwright's click() first scrolls the page to the element)
  const press = async (p, sel) => { const bx = await (await p.$(sel)).boundingBox(); await p.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2); };
  const state = (p) => p.evaluate(() => ({
    path: location.pathname + location.search,
    h1: (document.querySelector('#main h1') || {}).textContent || '',
    page: document.body.dataset.page || '',
    active: [...document.querySelectorAll('.bnav3 a[aria-current="page"], .mainnav a[aria-current="page"]')].map((a) => a.getAttribute('href')),
    mains: document.querySelectorAll('main#main').length,
    headId: (document.querySelector('header.site-head') || {}).dataset?.nxid || '',
  }));

  // ------------------------------------------------------------------ customer site, desktop and phone
  if (!ONLY || ONLY === 'cust') for (const [label, opt] of [['PC', { viewport: { width: 1440, height: 900 } }], ['phone', devices['Pixel 7']]]) {
    const p = await ctx(opt, null);
    const log = watch(p);
    await p.goto(base + '/', { waitUntil: 'load' }); await settle(p); await wait(600);
    // mark the shell, so a full reload would be visible (the mark would be gone)
    await p.evaluate(() => { const hd = document.querySelector('header.site-head'); if (hd) hd.dataset.nxid = 'kept'; window.__kept = 1; });
    const nav = label === 'PC' ? '.mainnav' : '.bnav3';
    log.length = 0;
    const visits = label === 'PC' ? ['/facilities.html', '/availability.html', '/shop.html', '/tournaments.html', '/community.html'] : ['/availability.html', '/shop.html', '/facilities.html', '/'];
    for (const href of visits) {
      const a = await p.$(`${nav} a[href="${href}"]`);
      if (!a) { ok(false, `${label}: nav link ${href} present`); continue; }
      await a.click(); await settle(p); await wait(300);
    }
    const s1 = await state(p);
    ok(docs(log).length === 0, `${label}: ${visits.length} tab changes loaded no new document (${docs(log).map((x) => x.url).join(', ') || 'none'})`);
    ok(await p.evaluate(() => window.__kept === 1), `${label}: the page was never reloaded (window state kept)`);
    ok(s1.headId === 'kept' && s1.mains === 1, `${label}: the same header element stayed, one <main> on screen`);
    // five rapid taps: the last one wins
    const rapid = label === 'PC' ? ['/shop.html', '/facilities.html', '/tournaments.html', '/availability.html', '/community.html'] : ['/shop.html', '/availability.html', '/facilities.html', '/shop.html', '/availability.html'];
    for (const href of rapid) { await p.click(`${nav} a[href="${href}"]`, { noWaitAfter: true }); await wait(40); }
    await settle(p); await wait(1500);
    const s2 = await state(p);
    const last = rapid[rapid.length - 1];
    ok(s2.path === last && s2.active.includes(last) && s2.mains === 1 && s2.page === last.replace(/^\/|\.html$/g, ''), `${label}: five rapid taps end on ${last} (address ${s2.path}, page ${s2.page}, active ${s2.active.join(' ')}, heading "${s2.h1.trim().slice(0, 30)}")`);
    // Back / Forward
    await p.goBack(); await settle(p); await wait(600);
    const s3 = await state(p);
    await p.goForward(); await settle(p); await wait(600);
    const s4 = await state(p);
    ok(s3.path !== last && s4.path === last && s4.active.includes(last), `${label}: Back (${s3.path}) and Forward (${s4.path}) move between pages`);
    ok(docs(log).length === 0, `${label}: rapid taps and Back/Forward loaded no new document`);
    // preloading reads page files only
    const pre = log.filter((x) => x.method !== 'GET');
    ok(!pre.some((x) => /\/api\/(booking|admin|payment)/.test(x.url)), `${label}: nothing but reads while moving around (${pre.map((x) => x.method + ' ' + new URL(x.url).pathname).join(', ') || 'no writes'})`);
    // keyboard: focus a nav link and press Enter
    if (label === 'PC') {
      await p.focus(`${nav} a[href="/facilities.html"]`); await p.keyboard.press('Enter'); await settle(p); await wait(400);
      ok((await state(p)).path === '/facilities.html', 'PC: Enter on a focused nav link opens the page in place');
      const [np] = await Promise.all([p.ctx.waitForEvent('page'), p.click(`${nav} a[href="/shop.html"]`, { modifiers: ['Control'] })]);
      await np.waitForLoadState('domcontentloaded');
      ok(/\/shop/.test(np.url()) && (await state(p)).path === '/facilities.html', 'PC: Ctrl+click opens a new tab and leaves this one where it was');
      await np.close();
    }
    // deep link + refresh
    await p.goto(base + '/shop.html?tab=gear', { waitUntil: 'load' }); await settle(p); await wait(500);
    ok(await p.evaluate(() => document.querySelector('.sx-tabs [data-tab="gear"]')?.getAttribute('aria-selected') === 'true'), `${label}: deep link /shop?tab=gear opens Gear`);
    await p.reload({ waitUntil: 'load' }); await settle(p); await wait(500);
    ok(await p.evaluate(() => document.querySelector('.sx-tabs [data-tab="gear"]')?.getAttribute('aria-selected') === 'true'), `${label}: refresh keeps the tab`);

    // Shop memory: Food tab, scroll, another page, back via the nav → same tab and place
    await p.click('.sx-tabs [data-tab="food"]'); await wait(500);
    // scroll the way the site does (through its smooth-scroll layer), down and then a little up so the phone's bottom bar shows
    await p.evaluate(() => { const y = Math.min(700, document.documentElement.scrollHeight - innerHeight - 10); NX7.scrollTo(y + 60); });
    await wait(200);
    await p.evaluate(() => NX7.scrollTo(Math.round(scrollY) - 60));
    await wait(500);
    const yBefore = await p.evaluate(() => Math.round(scrollY));
    await shot(p, `v826-${label}-shop-before`);
    await p.evaluate(() => { document.querySelector('header.site-head').dataset.nxid = 'kept'; });
    log.length = 0;
    const other = label === 'PC' ? '/facilities.html' : '/availability.html';
    await press(p, `${nav} a[href="${other}"]`); await settle(p); await wait(500);
    await press(p, `${nav} a[href="/shop.html"]`); await settle(p); await wait(1800);
    const back = await p.evaluate(() => ({ tab: document.querySelector('.sx-tabs [aria-selected="true"]')?.dataset.tab, y: Math.round(scrollY), path: location.pathname + location.search }));
    ok(back.tab === 'food' && Math.abs(back.y - yBefore) < 40, `${label}: Shop → ${other} → Shop keeps Food & Drinks and the place (y ${yBefore} → ${back.y}, ${back.path})`);
    ok(docs(log).length === 0, `${label}: that round trip loaded no new document`);
    await shot(p, `v826-${label}-shop-after`);
    await p.ctx.close();
  }

  // frame probe: every frame of a switch has a drawn page, the page background never changes, the header keeps its size
  const probe = (p, ms = 1400) => p.evaluate((ms) => new Promise((done) => {
    const out = [], t0 = performance.now(), hd = document.querySelector('header.site-head, .adm-top, header');
    const bgOf = (el) => (el ? getComputedStyle(el).backgroundColor : '');
    const step = () => {
      const mains = [...document.querySelectorAll('main')].filter((m) => m.offsetParent !== null || getComputedStyle(m).display !== 'none');
      out.push({ drawn: mains.some((m) => m.childElementCount > 0 && m.offsetHeight > 50), bg: bgOf(document.documentElement) + '|' + bgOf(document.body), hh: hd ? Math.round(hd.getBoundingClientRect().height) : 0, hb: bgOf(hd) });
      if (performance.now() - t0 < ms) requestAnimationFrame(step); else done(out);
    };
    requestAnimationFrame(step);
  }), ms);
  // a flash / blink is a value that changes and then changes again during one switch (A → B → A); the destination
  // page having its own background or header style is one change
  const turns = (frames, k) => frames.reduce((n, f, i) => n + (i && f[k] !== frames[i - 1][k] ? 1 : 0), 0);
  const flat = (frames) => ({ empty: frames.filter((f) => !f.drawn).length, bgs: turns(frames, 'bg'), hh: turns(frames, 'hh'), hb: turns(frames, 'hb'), n: frames.length });

  // ------------------------------------------------------------------ no flash, light and dark, PC and phone (+ resize)
  if (!ONLY || ONLY === 'cust') for (const theme of ['light', 'dark']) for (const [label, opt] of [['PC', { viewport: { width: 1440, height: 900 } }], ['phone', devices['Pixel 7']]]) {
    const p = await ctx(opt, null, null, theme);
    await p.goto(base + '/', { waitUntil: 'load' }); await settle(p); await wait(2500); // idle preload done
    const nav = label === 'PC' ? '.mainnav' : '.bnav3';
    const seen = [];
    for (const href of ['/shop.html', '/availability.html', '/facilities.html', '/']) {
      const pr = probe(p); await wait(30); await press(p, `${nav} a[href="${href}"]`); const f = flat(await pr); seen.push(f);
      await settle(p); await wait(300);
    }
    const worst = seen.reduce((a, f) => ({ empty: a.empty + f.empty, bgs: Math.max(a.bgs, f.bgs), hh: Math.max(a.hh, f.hh), hb: Math.max(a.hb, f.hb) }), { empty: 0, bgs: 0, hh: 0, hb: 0 });
    ok(worst.empty === 0 && worst.bgs <= 1 && worst.hh <= 1 && worst.hb <= 1, `${label} ${theme}: 4 switches — no empty frame (${worst.empty}); page background, header size and header colour each change at most once per switch, never back and forth (${worst.bgs}/${worst.hh}/${worst.hb})`);
    if (label === 'PC') {
      await p.setViewportSize({ width: 900, height: 900 }); await wait(400);
      await press(p, '.bnav3 a[href="/shop.html"]').catch(async () => { await p.evaluate(() => NX7.go('/shop.html')); }); await settle(p); await wait(400);
      await p.setViewportSize({ width: 1440, height: 900 }); await wait(400);
      const s = await state(p);
      ok(s.path.startsWith('/shop.html') && s.active.includes('/shop.html') && s.mains === 1, `PC ${theme}: resize to tablet width, switch, resize back — address, active tab and page agree (${JSON.stringify(s)})`);
    }
    await shot(p, `v826-${label}-${theme}-after-switches`);
    await p.ctx.close();
  }

  // ------------------------------------------------------------------ booking form: the unfinished form comes back
  if (!ONLY || ONLY === 'cust') {
    const p = await ctx({ viewport: { width: 1440, height: 900 } }, 'cust', custs[0].mobile);
    const log = watch(p);
    await p.goto(base + '/book.html', { waitUntil: 'load' }); await settle(p); await wait(800);
    await p.click('#acts [data-a="badminton"]'); await p.waitForSelector('#slots .slot:not([disabled])', { timeout: 15000 });
    const slotBtn = await p.$$('#slots .slot:not([disabled])'); await slotBtn[Math.min(2, slotBtn.length - 1)].click();
    await p.waitForSelector('#detailCard:not([hidden])', { timeout: 10000 }); await wait(400);
    await p.fill('#note', 'SAMPLE: bring a spare racket');
    const before = await p.evaluate(() => ({ act: document.querySelector('#acts [aria-pressed="true"]')?.dataset.a, date: document.querySelector('#days [aria-pressed="true"]')?.dataset.d, minute: document.querySelector('#slots .slot.sel')?.dataset.m }));
    log.length = 0;
    await press(p, '.mainnav a[href="/shop.html"]'); await settle(p); await wait(600);
    await p.evaluate(() => NX7.go('/book.html')); await settle(p); await wait(2500);
    const after = await p.evaluate(() => ({ act: document.querySelector('#acts [aria-pressed="true"]')?.dataset.a, date: document.querySelector('#days [aria-pressed="true"]')?.dataset.d, minute: document.querySelector('#slots .slot.sel')?.dataset.m, note: document.querySelector('#note')?.value }));
    ok(after.act === before.act && after.date === before.date && after.minute === before.minute && after.note === 'SAMPLE: bring a spare racket', `Book → Shop → Book keeps the game, date, time and typed note (${JSON.stringify(after)})`);
    ok(docs(log).length === 0 && !log.some((x) => x.method === 'POST' && /\/api\/bookings$/.test(x.url)), 'that round trip loaded no document and made no hold');
    await shot(p, 'v826-book-draft-back');
    await p.ctx.close();
  }

  // ------------------------------------------------------------------ staff panel
  if (!ONLY || ONLY === 'admin') {
    const a = await ctx({ viewport: { width: 1440, height: 700 } }, 'staff');
    const log = watch(a);
    await a.goto(base + '/admin/#/bookings', { waitUntil: 'load' }); await a.waitForSelector('#flt'); await wait(500);
    await a.evaluate(() => { window.__kept = 1; });
    log.length = 0;
    // filter by status through the form (like a staff member), then page 2 when there is one
    await a.selectOption('#flt select[name="status"]', 'active'); await a.click('#flt button[type="submit"]'); await a.waitForFunction(() => /status=active/.test(location.hash)); await wait(700);
    const next = await a.$('a.btn[href*="page=2"]'); if (next) { await next.click(); await a.waitForFunction(() => /page=2/.test(location.hash)); await wait(700); }
    // a row lower on the list, brought to the middle of the screen (clear of the sticky top bar)
    const open = await a.$$('#view a.btn[href^="#/bookings/"]');
    const tgt = open[Math.min(open.length - 1, Math.floor(open.length * 0.6))];
    await tgt.evaluate((el) => el.scrollIntoView({ block: 'center' })); await wait(500);
    const listBefore = await a.evaluate(() => ({ hash: location.hash, y: Math.round(scrollY), status: document.querySelector('#flt select[name="status"]').value, pageTxt: (document.querySelector('#view').innerText.match(/Page \d+ of \d+/) || [''])[0] }));
    const bxx = await tgt.boundingBox(); await a.mouse.click(bxx.x + bxx.width / 2, bxx.y + bxx.height / 2);
    await a.waitForFunction(() => /^#\/bookings\/\d+$/.test(location.hash), null, { timeout: 5000 }).catch(async () => { console.log('DEBUG hash', await a.evaluate(() => location.hash), JSON.stringify(bxx)); if (process.env.DBG_SHOT) await a.screenshot({ path: process.env.DBG_SHOT }); });
    await a.waitForSelector('.sum-row.total', { timeout: 10000 }).catch(async () => { console.log('DEBUG no total', await a.evaluate(() => location.hash + ' ' + document.querySelector('#view').innerText.slice(0, 300))); if (process.env.DBG_SHOT) await a.screenshot({ path: process.env.DBG_SHOT }); });
    await wait(500);
    ok(/^#\/bookings\/\d+$/.test(await a.evaluate(() => location.hash)), 'admin: Open goes to the booking detail');
    await a.goBack(); await a.waitForSelector('#flt'); await wait(1200);
    const listAfter = await a.evaluate(() => ({ hash: location.hash, y: Math.round(scrollY), status: document.querySelector('#flt select[name="status"]').value, pageTxt: (document.querySelector('#view').innerText.match(/Page \d+ of \d+/) || [''])[0] }));
    ok(listAfter.hash === listBefore.hash && listAfter.status === 'active' && listAfter.pageTxt === listBefore.pageTxt && Math.abs(listAfter.y - listBefore.y) < 30,
      `admin: filtered list → booking → Back gives the same filter, page and place (${listBefore.hash} y${listBefore.y} → ${listAfter.hash} y${listAfter.y}, ${listAfter.pageTxt})`);
    await shot(a, 'v826-admin-list-after-back');
    // the menu: Payments (with a filter) → Bookings → Payments again: each list comes back as it was left
    await a.goto(base + '/admin/#/payments?status=verified', { waitUntil: 'load' }); await a.waitForSelector('#view .view-head'); await wait(600);
    await a.evaluate(() => { window.__kept = 1; }); log.length = 0;
    await press(a, '#admNav a[data-mod="bookings"]'); await wait(900);
    const bh = await a.evaluate(() => location.hash);
    await press(a, '#admNav a[data-mod="payments"]'); await wait(1200);
    const ph = await a.evaluate(() => location.hash);
    ok(/status=active/.test(bh) && /status=verified/.test(ph), `admin: from the menu, Bookings and Payments come back with their filters (${bh}, ${ph})`);
    // sidebar keeps its scroll place
    const sc = await a.evaluate(() => { const n = document.querySelector('#admNav'), s = document.querySelector('#aside'); const el = n.scrollHeight > n.clientHeight ? n : s; el.scrollTop = 120; return { which: el.id, top: el.scrollTop, can: el.scrollHeight > el.clientHeight }; });
    const low = await a.evaluate(() => { const l = [...document.querySelectorAll('#admNav a[data-mod]')]; const r = l.filter((x) => { const b = x.getBoundingClientRect(); return b.top > 100 && b.bottom < innerHeight - 20; }); return r.length ? r[r.length - 1].dataset.mod : null; });
    if (low) { await press(a, `#admNav a[data-mod="${low}"]`); await wait(900); }
    const top2 = await a.evaluate((w) => document.getElementById(w).scrollTop, sc.which);
    ok(!sc.can || Math.abs(top2 - sc.top) < 2, `admin: the sidebar stays where it was scrolled (${sc.which} ${sc.top} → ${top2}, opened ${low})`);
    // five quick module changes: the last one wins
    const mods = await a.evaluate(() => [...document.querySelectorAll('#admNav a[data-mod]')].map((x) => x.dataset.mod).slice(0, 6));
    for (const m of mods.slice(0, 5)) { await a.click(`#admNav a[data-mod="${m}"]`, { noWaitAfter: true }).catch(() => {}); await wait(40); }
    await wait(2500);
    const lastMod = mods[4];
    const fin = await a.evaluate(() => ({ hash: location.hash, on: document.querySelector('#admNav a.on')?.dataset.mod, title: document.querySelector('#admTitle')?.textContent, h1: document.querySelector('#view h1')?.textContent || '' }));
    const want = await a.evaluate((m) => document.querySelector(`#admNav a[data-mod="${m}"] span`).textContent, lastMod);
    ok(fin.on === lastMod && fin.title === want && fin.h1.trim().length > 0, `admin: five quick module changes end on "${lastMod}" (address ${fin.hash}, menu ${fin.on}, title ${fin.title}, heading "${fin.h1.trim().slice(0, 30)}")`);
    ok(docs(log).length === 0 && await a.evaluate(() => window.__kept === 1), 'admin: module switches loaded no new document');
    await a.ctx.close();
    // phone: a module chosen from the drawer closes the drawer and opens the module
    const m = await ctx(devices['Pixel 7'], 'staff');
    await m.goto(base + '/admin/#/', { waitUntil: 'load' }); await m.waitForSelector('#view .view-head, #view h1', { timeout: 15000 }); await wait(600);
    await m.click('#navBtn'); await wait(500);
    await m.click('#admNav a[data-mod="payments"]'); await wait(1000);
    const md = await m.evaluate(() => ({ open: document.querySelector('#aside').classList.contains('on'), hash: location.hash }));
    ok(!md.open && /payments/.test(md.hash), `admin phone: choosing a module closes the drawer and opens it (${md.hash})`);
    await shot(m, 'v826-admin-phone-module');
    await m.ctx.close();
  }

  // ------------------------------------------------------------------ booking → approval → the customer's open page updates
  if (!ONLY || ONLY === 'flow') {
    const cust = await ctx({ viewport: { width: 1440, height: 900 } }, 'cust', custs[1].mobile);
    await cust.goto(base + '/', { waitUntil: 'load' }); await settle(cust); await wait(500);
    const date = await cust.evaluate(async () => (await NX7.api.get('/api/public/days?activity=badminton')).days.filter((x) => !x.closed)[5].date);
    const made = await cust.evaluate(async (date) => {
      const av = await NX7.api.get(`/api/public/availability?activity=badminton&date=${date}`);
      const s = av.slots.find((x) => x.state === 'open');
      return (await NX7.api('POST', '/api/bookings', { activity: 'badminton', date, start_minute: s.minute, duration_minutes: 60, note: 'SAMPLE v8.26 flow' }, { headers: { 'Idempotency-Key': 'k_v826_flow_' + Date.now() } })).booking;
    }, date);
    const bid = d.prepare('SELECT id FROM bookings WHERE reference = ?').get(made.reference).id;
    await cust.evaluate((ref) => NX7.go('/booking.html?ref=' + encodeURIComponent(ref)), made.reference); await settle(cust); await wait(1500);
    await cust.evaluate(() => { window.__kept = 1; });
    const badges = () => cust.evaluate(() => [...document.querySelectorAll('#main .row .badge')].slice(0, 2).map((x) => x.textContent.trim()).join(' / '));
    const st0 = await badges();
    const a = await ctx({ viewport: { width: 1440, height: 900 } }, 'staff');
    // the advance is recorded as SAMPLE cash (approval needs a verified advance — v8.25 rule)
    const adv = d.prepare('SELECT advance_amount FROM bookings WHERE id = ?').get(bid).advance_amount;
    const rec = await a.request.post(base + `/api/admin/bookings/${bid}/payments`, { data: { method: 'cash', amount: adv, note: 'SAMPLE cash (v8.26 test)' }, headers: { 'x-csrf-token': a.csrf } });
    ok(rec.status() === 201, `SAMPLE advance ৳${adv} recorded as cash`);
    await a.goto(base + '/admin/#/', { waitUntil: 'load' }); await a.waitForSelector('#admNav a[data-mod]'); await wait(1200);
    const badge0 = await a.evaluate(() => +(document.querySelector('#admNav a[data-mod="bookings"] .adm-badge')?.textContent || 0));
    await a.evaluate((id) => { location.hash = '#/bookings/' + id; }, bid); await a.waitForSelector('[data-to="approved"]:not([disabled])', { timeout: 10000 }); await wait(400);
    await a.click('[data-to="approved"]'); await a.waitForSelector('.modal-back button.btn-primary'); await wait(200);
    const okBtn = await a.$('.modal-back button.btn-primary');
    await Promise.all([okBtn.click(), okBtn.click().catch(() => {})]); // a double click
    await wait(1800);
    const badge1 = await a.evaluate(() => +(document.querySelector('#admNav a[data-mod="bookings"] .adm-badge')?.textContent || 0));
    const appr = d.prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'booking.approved' AND entity_id = ?`).get(String(bid)).n;
    ok(d.prepare('SELECT booking_status FROM bookings WHERE id = ?').get(bid).booking_status === 'approved' && appr === 1, `admin approval (double click) → approved once (${appr} approval record)`);
    ok(badge1 === badge0 - 1, `admin: the sidebar count follows at once (${badge0} → ${badge1})`);
    await a.evaluate(() => { location.hash = '#/'; }); await wait(1500);
    const dash = await a.evaluate(() => document.querySelector('#view').innerText);
    const pend = d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status IN ('pending','on_hold')`).get().n;
    ok(dash.length > 0, `admin dashboard opens after the approval (pending now ${pend})`);
    await shot(a, 'v826-admin-after-approve');
    // the customer comes back to their open tab: the latest status shows without a reload
    await cust.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(2300);
    await cust.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(2500);
    const st1 = { txt: await badges(), kept: await cust.evaluate(() => window.__kept === 1) };
    ok(!/approved/i.test(st0) && /approved/i.test(st1.txt) && st1.kept, `customer: back on the open booking tab, the status changes from "${st0}" to "${st1.txt}" without a reload`);
    await shot(cust, 'v826-customer-approved-on-return');
    // sign-out: Back must not bring the earlier account's pages (or its remembered lists / drafts) back
    const who = d.prepare('SELECT full_name FROM customers WHERE id = ?').get(custs[1].id).full_name;
    await press(cust, '.mainnav a[href="/shop.html"]'); await settle(cust); await wait(600);
    await cust.evaluate(() => NX7.go('/account/')); await settle(cust); await wait(1800);
    const sawName = await cust.evaluate((n) => document.body.innerText.includes(n), who);
    await cust.evaluate(() => NX7.logout()); await cust.waitForURL((u) => new URL(u).pathname === '/', { timeout: 10000 }); await settle(cust); await wait(1200);
    await cust.goBack().catch(() => {}); await wait(2500);
    const after = await cust.evaluate((n) => ({ name: document.body.innerText.includes(n), path: location.pathname, mem: Object.keys(sessionStorage).filter((k) => /^nx7_(v:|draft)/.test(k)) }), who);
    ok(sawName && !after.name && after.mem.length === 0, `customer sign-out: Back shows no earlier account data (on ${after.path}; remembered lists/drafts left: ${after.mem.length})`);
    // staff sign-out: Back does not show the staff panel either
    await a.goto(base + '/admin/#/bookings', { waitUntil: 'load' }); await a.waitForSelector('#flt'); await wait(500);
    await a.click('#userBtn'); await a.click('.adm-user-menu [data-logout]'); await a.waitForURL(/login/, { timeout: 10000 }); await wait(800);
    await a.goBack().catch(() => {}); await wait(2500);
    const adm = await a.evaluate(() => ({ list: !!document.querySelector('#flt'), url: location.pathname + location.hash, mem: Object.keys(sessionStorage).filter((k) => k.startsWith('nx7_adm:')).length }));
    ok(!adm.list && adm.mem === 0, `staff sign-out: Back shows no staff list (${adm.url}; remembered staff filters left: ${adm.mem})`);
    await cust.ctx.close(); await a.ctx.close();
  }

  await b.close(); srv.close();
  if (errs.length) { console.log('page errors:\n  ' + [...new Set(errs)].join('\n  ')); process.exitCode = 1; }
  console.log(process.exitCode ? '\nSOME CHECKS FAILED' : '\nall v8.26 checks passed');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
