const fs = require('fs'), os = require('os'), path = require('path');
// v8.2 browser checks: rules auto-scroll moves on a 125 % laptop, hover / wheel only hold it and leaving resumes, Pause
// stops it, language toggle; notifications show read vs unread; tournament Register Now CTA; recurring month plan with
// per-date cancel (inside 72 h locked); master voucher page; admin cancellations with the two buttons; Gate Checker lands
// on its dashboard with KPIs, arrivals and a big RED verdict; no CSP violations or page errors; no sideways scrolling.
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-v82-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db'), time = require(R + 'src/time'), recurring = require(R + 'src/recurring'), payments = require(R + 'src/payments'), auth = require(R + 'src/auth');
  const cust = db.get().prepare(`SELECT id FROM customers WHERE mobile = '01900000001'`).get().id;
  const owner = db.get().prepare(`SELECT * FROM staff WHERE username = 'sample.owner'`).get();
  const start = time.addDays(time.businessDate(), 1);
  const dow = (d) => time.parts(time.toEpoch(d, 720)).dow;
  const s = recurring.create({ activity: 'badminton', months: 2, weekdays_mask: (1 << dow(start)) | (1 << dow(time.addDays(start, 3))), start_date: start, start_minute: 19 * 60, duration_minutes: 60 }, { customerId: cust, actor: { type: 'customer', id: cust }, isSample: true });
  payments.recordFor('recurring', s.id, { method: 'cash', amount: recurring.byId(s.id).total_amount }, { staff: owner });
  recurring.decide(s.id, 'approve', { staff: owner });
  db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES ('Sample Gate', 'sample.gate', ?, 'gate_checker', 'active', ?)`).run(await auth.hashPassword(sample.password), db.now());
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const errs = [];
  const b = await chromium.launch();
  const ctx = async (opt, who, user = 'sample.owner', lang = 'en') => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript((l) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', l); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* off */ } }, lang);
    await c.request.get(base + '/api/csrf');
    if (who === 'staff') { const g = require(R + 'src/adminGate'); const role = require(R + 'src/db').get().prepare('SELECT role FROM staff WHERE username = ?').get(user)?.role; await c.request.get(base + g.pathFor(role) + '/', { maxRedirects: 0 }); }
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'staff') await c.request.post(base + '/api/admin/auth/login', { data: { username: user, password: sample.password }, headers: { 'x-csrf-token': cc } });
    if (who === 'cust') await c.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': cc } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(e.message + ' @ ' + p.url() + ' ' + String(e.stack).split('\n').slice(1, 3).join(' '))); p.on('console', (m) => { if (/Content Security Policy|Refused to (execute|apply|load)/i.test(m.text())) errs.push('CSP: ' + m.text()); });
    return p;
  };
  const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

  // ---------- rules auto-scroll on a 125 % laptop
  const r = await ctx({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.25 }, '');
  await r.goto(base + '/rules.html'); await r.waitForFunction(() => window.NX7 && NX7.rulesAuto); await wait(3200);
  const t1 = (await r.evaluate(() => NX7.rulesAuto.state())).top;
  ok(t1 > 5, `rules auto-scroll moves at 125 % scaling (top ${t1.toFixed(1)})`);
  const bb = await r.$eval('#rulesBox', (e) => { const x = e.getBoundingClientRect(); return { x: x.x + x.width / 2, y: x.y + x.height / 2 }; });
  await r.mouse.move(bb.x, bb.y); await wait(300); await r.mouse.wheel(0, 120); await wait(600);
  const h1 = await r.evaluate(() => NX7.rulesAuto.state()); await wait(800);
  const h2 = await r.evaluate(() => NX7.rulesAuto.state());
  ok(h1.held && h1.on && Math.abs(h2.top - h1.top) < 2, 'hover + wheel hold it (still on, not moving, wheel not fought)');
  await r.mouse.move(5, 5); await wait(1500);
  const h3 = await r.evaluate(() => NX7.rulesAuto.state());
  ok(!h3.held && h3.top > h2.top + 3, 'leaving the box resumes from where you are');
  await r.click('#rulesPlay'); await wait(300); const p1 = (await r.evaluate(() => NX7.rulesAuto.state())); await wait(900);
  ok(!p1.on && Math.abs((await r.evaluate(() => NX7.rulesAuto.state())).top - p1.top) < 1, 'Pause stops it');
  await r.goto(base + '/rules.html'); await r.evaluate(() => localStorage.setItem('nx7_lang', 'bn')); await r.reload(); await wait(1200);
  ok(await r.evaluate(() => /[ঀ-৿]/.test(document.querySelector('#rulesBox').textContent)), 'rules follow the বাংলা language switch');
  await r.context().close();

  // ---------- customer (phone): notifications, tournament CTA, recurring, master voucher
  const c = await ctx(devices['Pixel 7'], 'cust');
  db.get().prepare(`UPDATE notifications SET read_at = ? WHERE id IN (SELECT id FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? ORDER BY id LIMIT 2)`).run(db.now(), cust);
  await c.goto(base + '/account/#/notifications'); await c.waitForSelector('.ntf'); await wait(400);
  const nt = await c.evaluate(() => ({ un: document.querySelectorAll('.ntf.is-unread').length, rd: document.querySelectorAll('.ntf.is-read').length,
    unBg: (() => { const x = document.querySelector('.ntf.is-unread'); return x ? getComputedStyle(x).backgroundColor : ''; })(), rdBg: (() => { const x = document.querySelector('.ntf.is-read'); return x ? getComputedStyle(x).backgroundColor : ''; })(),
    unW: +getComputedStyle(document.querySelector('.ntf.is-unread .ntf-title') || document.body).fontWeight, rdW: +getComputedStyle(document.querySelector('.ntf.is-read .ntf-title') || document.body).fontWeight }));
  ok(nt.un > 0 && nt.rd > 0 && nt.unBg !== nt.rdBg && nt.unW > nt.rdW, `notifications: unread tinted + bold, read muted (${nt.un} unread / ${nt.rd} read)`);
  await c.goto(base + '/tournaments.html'); await wait(1500);
  ok(await c.evaluate(() => !!document.querySelector('.tr-cta, .tr-reg')), 'tournament cards show Register Now or a state badge');
  const code = recurring.byId(s.id).code;
  await c.goto(base + `/account/#/recurring/${code}`); await c.waitForSelector('.rc-dates'); await wait(300);
  const rc = await c.evaluate(() => ({ locked: document.querySelectorAll('.rc-date.is-locked input[disabled]').length, why: document.querySelectorAll('.rc-why').length, open: document.querySelectorAll('.rc-dates input:not([disabled])').length,
    dd: [...document.querySelectorAll('.rc-d b')].every((x) => /^[0-9০-৯]{2}\/[0-9০-৯]{2}\/[0-9০-৯]{2}$/.test(x.textContent.trim())) }));
  ok(rc.locked >= 1 && rc.why >= 1 && rc.open > 2 && rc.dd, `recurring dates in dd/mm/yy; inside 72 h locked with the reason (${rc.locked} locked, ${rc.open} open)`);
  const boxes = await c.$$('.rc-dates input:not([disabled])'); await boxes[boxes.length - 1].check(); await boxes[boxes.length - 2].check();
  ok(await c.$eval('#cxSel', (x) => !x.disabled), 'ticking dates enables "Cancel selected dates"');
  await c.click('#cxSel'); await c.waitForSelector('.modal-back .btn-danger'); await c.click('.modal-back .btn-danger'); await wait(1500);
  ok(db.get().prepare(`SELECT COUNT(*) n FROM booking_cancellations bc JOIN bookings b ON b.id = bc.booking_id WHERE b.recurring_id = ? AND bc.status = 'requested'`).get(s.id).n === 2, 'two dates sent as one cancellation request');
  ok(await noSideways(c), 'recurring page: no sideways scrolling on a phone');
  await c.goto(base + `/series.html?code=${code}`); await c.waitForSelector('.mv-dates tbody tr'); await wait(300);
  ok(await c.evaluate(() => !!document.querySelector('.qr svg') && document.querySelectorAll('.mv-dates tbody tr').length > 10 && /\/api\/me\/recurring\/.+\/voucher\.pdf/.test(document.querySelector('a[href$="voucher.pdf"]').getAttribute('href'))), 'master voucher: one QR, every date, PDF link');
  ok(await noSideways(c), 'master voucher: no sideways scrolling');
  await c.context().close();

  // ---------- admin: cancellations two buttons, gate checker
  const a = await ctx({ viewport: { width: 1366, height: 860 } }, 'staff');
  await a.goto(base + '/admin/#/cancellations'); await a.waitForSelector('[data-cx="confirm"]'); await wait(300);
  ok(await a.evaluate(() => [...document.querySelectorAll('[data-cx="refunded"]')].some((x) => x.disabled)), 'Refund Completed waits until the cancellation is confirmed');
  const bt = await a.$('[data-cx="confirm"][data-n="2"]'); await bt.click(); await a.waitForSelector('.modal-back .btn-primary, .modal-back .btn-danger');
  await a.click('.modal-back .btn-primary, .modal-back .btn-danger'); await wait(1500);
  ok(db.get().prepare(`SELECT COUNT(*) n FROM booking_cancellations bc JOIN bookings b ON b.id = bc.booking_id WHERE b.recurring_id = ? AND bc.status = 'refund_pending'`).get(s.id).n === 2, 'one tap confirms both dates → Cancelled (Refund Pending)');
  const rf = await a.$('[data-cx="refunded"]:not([disabled])'); await rf.click(); await a.waitForSelector('.modal-back .btn-primary'); await a.click('.modal-back .btn-primary'); await wait(1500);
  ok(await a.evaluate(() => !!document.querySelector('.cx-done, .cx-ok')), 'Refund Completed shows a green ✓ Refunded');
  await a.context().close();

  const g = await ctx(devices['Pixel 7'], 'staff', 'sample.gate');
  await g.goto(base + '/admin/#/'); await g.waitForSelector('.gd-kpi'); await wait(1200);
  ok(new URL(g.url()).hash === '#/gate', `Gate Checker lands on the Gate dashboard (${new URL(g.url()).hash})`);
  ok(await g.evaluate(() => document.querySelectorAll('.gd-kpi').length === 5 && /\d{1,2}:\d{2}:\d{2}/.test(document.querySelector('.gd-clock').textContent) && /^\d{2}\/\d{2}\/\d{2}$/.test(document.querySelector('#gdDate').textContent)), 'KPIs, seconds clock and dd/mm/yy date');
  ok(await g.evaluate(() => document.querySelectorAll('.scan-frame .br').length === 4), 'scanner frame has four brackets');
  const pend = db.get().prepare(`SELECT reference FROM bookings WHERE booking_status = 'pending' LIMIT 1`).get().reference;
  await g.fill('#refIn', pend); await g.press('#refIn', 'Enter'); await g.waitForSelector('.gate-verdict'); await wait(300);
  ok(await g.evaluate(() => document.querySelector('.gate-verdict').classList.contains('bad') && /INVALID|DUE BALANCE/.test(document.querySelector('.gate-verdict b').textContent)), 'a pending booking shows the big RED verdict');
  ok(await noSideways(g), 'gate dashboard: no sideways scrolling on a phone');
  await g.goto(base + '/admin/#/bookings'); await wait(1200);
  ok(await g.evaluate(() => /No access/.test(document.querySelector('#view').textContent)), 'Gate Checker cannot open other admin pages');
  await g.context().close();

  ok(!errs.length, 'no page errors or CSP violations' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await b.close(); srv.close(); process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
