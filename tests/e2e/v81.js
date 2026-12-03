const fs = require('fs'), os = require('os'), path = require('path');
// v8.1 browser checks (phone): Messages back arrow returns to the page you came from; the notifications panel closes
// after "View all"; Profile rows open a sheet that saves (and shows field errors); dashboard chart tooltips — one at a
// time, none on empty columns, none from a touch drag, closed by scroll / outside tap, never clipped; the staff
// Profile; "Reduce animations" stops notification motion; no CSP violations, no page errors, no sideways scrolling.
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-v81-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const errs = [];
  const init = () => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* storage off */ } };
  const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (/Content Security Policy|Refused to (execute|apply|load)/i.test(m.text())) errs.push('CSP: ' + m.text()); }); };
  const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const b = await chromium.launch();

  // ---------- customer (phone)
  const c = await b.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' }); await c.addInitScript(init);
  await c.request.get(base + '/api/csrf'); const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
  await c.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': cc } });
  const p = await c.newPage(); watch(p);
  await p.goto(base + '/shop.html'); await p.waitForSelector('#chatFloat'); await p.click('#chatFloat'); await p.waitForSelector('.cs-home');
  await p.click('.cs-home'); await p.waitForLoadState('load'); await wait(400);
  ok(new URL(p.url()).pathname === '/shop.html', `Messages back arrow returns to the page you came from (${new URL(p.url()).pathname})`);
  await p.goto(base + '/account/'); await p.waitForSelector('#bellBtn'); await p.click('#bellBtn'); await wait(500);
  const all = await p.$('.np-all'); if (all) { await all.click(); await wait(700); }
  ok(await p.evaluate(() => { const x = document.getElementById('notifPop'); return !x || x.hidden || !x.classList.contains('on'); }), 'notifications panel closes after "View all"');
  await p.click('#bellBtn'); await wait(400); await p.evaluate(() => { location.hash = '#/bookings'; }); await wait(600);
  ok(await p.evaluate(() => { const x = document.getElementById('notifPop'); return !x || x.hidden || !x.classList.contains('on'); }), 'notifications panel closes on a route change');
  // profile
  await p.goto(base + '/account/#/profile'); await p.waitForSelector('.pr-row[data-edit="email"]');
  ok(await p.evaluate(() => !!document.querySelector('.pr-top h1') && !!document.querySelector('.pr-pen') && document.querySelectorAll('.pr-pass').length >= 2), 'profile: top bar, pencil badge and passes strip');
  await p.click('.pr-row[data-edit="address"]'); await p.waitForSelector('.modal-back.sheet #es_address');
  await p.fill('#es_address', 'House 9, Joydebpur (SAMPLE)'); await p.click('.modal-back.sheet .btn-primary'); await wait(900);
  ok(await p.evaluate(() => (document.querySelector('.pr-row[data-edit="address"] b') || {}).textContent === 'House 9, Joydebpur (SAMPLE)'), 'profile: the address sheet saves and the row shows the new value');
  ok(!!(await p.$('.nt')), 'profile: a notification confirms the save');
  await p.click('.pr-row[data-edit="email"]'); await p.waitForSelector('#es_email'); await p.fill('#es_email', 'not-an-email'); await p.click('.modal-back.sheet .btn-primary'); await wait(600);
  ok(await p.evaluate(() => { const e = document.querySelector('.modal-back.sheet .err'); return !!e && !e.hidden && e.textContent.length > 3; }), 'profile: an invalid e-mail shows a message in the sheet');
  await p.keyboard.press('Escape'); await wait(300);
  ok(await noSideways(p), 'profile: no sideways scrolling on a phone');
  // v8.1.1 refund request on a booking the venue cancelled after a verified payment
  {
    const db = require(R + 'src/db'); const bookings = require(R + 'src/bookings'); const payments = require(R + 'src/payments');
    const cid = db.get().prepare(`SELECT id FROM customers WHERE mobile = '01900000001'`).get().id;
    const bk = db.get().prepare(`SELECT b.* FROM bookings b WHERE b.customer_id = ? AND b.booking_status IN ('approved','pending') AND b.recurring_id IS NULL AND b.group_id IS NULL AND b.start_at > ? AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.booking_id = b.id) ORDER BY b.start_at DESC LIMIT 1`).get(cid, db.now());
    const staffId = db.get().prepare(`SELECT id FROM staff WHERE role = 'super_admin' LIMIT 1`).get().id;
    if (!payments.refundableFor(bk)) payments.record(bk, { method: 'cash', amount: 500 }, { staff: { id: staffId }, ip: '127.0.0.1' });
    bookings.transition(bk.id, 'cancelled', { actor: { type: 'staff', id: staffId }, reason: 'Pitch closed (SAMPLE test)', staffId });
    await p.goto(base + '/booking.html?ref=' + encodeURIComponent(bk.reference)); await p.waitForSelector('#rfAsk');
    ok(!(await p.$('.steps')), 'refund: a cancelled booking hides the progress steps');
    await p.click('#rfAsk'); await p.waitForSelector('.modal-back.sheet #rfM');
    ok(await p.evaluate(() => document.getElementById('rfM').value !== ''), 'refund: a method is pre-selected'); await p.selectOption('#rfM', 'cash'); ok(await p.evaluate(() => document.getElementById('rfToF').hidden), 'refund: cash at the counter needs no number');
    await p.click('.modal-back.sheet .btn-primary'); await p.waitForSelector('#refundCard .rf-item'); await wait(300);
    ok(!(await p.$('#rfAsk')) && /staff/i.test(await p.textContent('#refundCard')), 'refund: the request shows "waiting for staff" and cannot be sent twice');
    ok(await noSideways(p), 'refund: no sideways scrolling on a phone');
  }
  // reduce animations: notifications appear without motion
  await p.evaluate(() => { document.documentElement.dataset.motion = 'reduced'; NX7.notify.error('Test'); }); await wait(120);
  ok(await p.evaluate(() => { const n = document.querySelector('.nt-shake'); return !!n && getComputedStyle(n).animationName === 'none'; }), 'Reduce animations: the error note does not shake');

  // ---------- staff (phone): dashboard tooltips + staff profile
  const s = await b.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' }); await s.addInitScript(init);
  await s.request.get(base + '/api/csrf'); await s.request.get(base + require(R + 'src/adminGate').adminPath() + '/', { maxRedirects: 0 });
  const sc = decodeURIComponent((await s.cookies()).find((x) => x.name === 'nx7_csrf').value);
  ok((await s.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': sc } })).ok(), 'owner signs in');
  const q = await s.newPage(); watch(q);
  await q.goto(base + '/admin/#/'); await q.waitForSelector('#areaChart .hit'); await wait(600);
  const visibleTips = () => q.evaluate(() => [...document.querySelectorAll('.chart-tip')].filter((t) => !t.hidden).length);
  const hit = await q.$('#areaChart .hit:not([data-z])');
  if (hit) { await hit.tap(); await wait(250); }
  ok(await visibleTips() === (hit ? 1 : 0), 'tapping a revenue day opens exactly one tooltip');
  ok(await q.evaluate(() => { const t = [...document.querySelectorAll('.chart-tip')].find((x) => !x.hidden); if (!t) return true; const a = t.getBoundingClientRect(), bx = t.closest('.chart-box').getBoundingClientRect(); return a.left >= bx.left - 1 && a.right <= bx.right + 1; }), 'the tooltip stays inside its chart (never clipped)');
  const seg = await q.$('#mixChart .hit');
  if (seg) { const bb = await seg.boundingBox(); await q.touchscreen.tap(bb.x + bb.width / 2, bb.y + 3); await wait(250); ok(await visibleTips() <= 1, 'opening the donut tooltip closes the revenue one (one tooltip on the dashboard)'); }
  await q.evaluate(() => scrollBy(0, 40)); await wait(250);
  ok(await visibleTips() === 0, 'scrolling closes the tooltip');
  const zero = await q.$('#areaChart .hit[data-z="1"]');
  if (zero) { await zero.tap(); await wait(200); ok(await visibleTips() === 0, 'an empty (zero) day never pins a tooltip'); } else console.log('skip - no empty day in the sample chart');
  await q.evaluate(() => { const h = document.querySelector('#areaChart .hit:not([data-z])'); if (!h) return; const r = h.getBoundingClientRect(); h.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: r.left + 2, clientY: r.top + 5 })); }); await wait(150);
  ok(await visibleTips() === 0, 'a touch drag (scrolling) does not open a tooltip');
  if (hit) { await hit.tap(); await wait(200); await q.touchscreen.tap(20, 300); await wait(250); ok(await visibleTips() === 0, 'tapping outside closes the tooltip'); }
  ok(await q.evaluate(() => [...document.querySelectorAll('.kpi2 .kpi')].length >= 4 && !!document.querySelector('.funnel li') && !!document.querySelector('.hbars .hb')), 'dashboard: KPI tiles, funnel and facility bars are shown');
  ok(await q.evaluate(() => !/\b1 bookings\b|\b1 days\b/.test(document.querySelector('#view').textContent)), 'dashboard: no "1 bookings" / "1 days"');
  ok(await noSideways(q), 'dashboard: no sideways scrolling on a phone');
  await q.goto(base + '/admin/#/me'); await q.waitForSelector('.staff-pr .pr-row[data-edit="department"]');
  await q.click('.pr-row[data-edit="department"]'); await q.waitForSelector('#es_department'); await q.fill('#es_department', 'Front desk'); await q.click('.modal-back.sheet .btn-primary'); await wait(800);
  ok(await q.evaluate(() => (document.querySelector('.pr-row[data-edit="department"] b') || {}).textContent === 'Front desk'), 'staff profile: department saves from the sheet');
  ok(await q.evaluate(() => /^N7-STF-\d{4}$/.test((document.querySelector('.pr-pass.dark b') || {}).textContent || '')), 'staff profile: Staff ID pass');
  ok(await noSideways(q), 'staff profile: no sideways scrolling on a phone');
  ok(!errs.length, 'no page errors or CSP violations' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await b.close(); srv.close(); process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
