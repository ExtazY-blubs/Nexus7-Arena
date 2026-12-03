'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
// v8.2 e2e: "Add screenshot" next to the TrxID — choose, preview, submit, stored privately, staff can open it,
// and the payment still waits for staff verification.
const R = path.join(__dirname, '..', '..') + '/'; const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-sushots-'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-su-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db');
  const img = path.join(dir, 'bkash-sms.png');
  await require('sharp')({ create: { width: 540, height: 1100, channels: 3, background: '#E2136E' } })
    .composite([{ input: Buffer.from('<svg width="540" height="1100"><rect x="40" y="300" width="460" height="420" rx="24" fill="#fff"/><text x="270" y="420" font-size="40" text-anchor="middle" font-family="sans-serif" fill="#E2136E">SAMPLE</text><text x="270" y="500" font-size="30" text-anchor="middle" font-family="sans-serif" fill="#333">Send Money ৳1,000</text><text x="270" y="560" font-size="28" text-anchor="middle" font-family="sans-serif" fill="#333">TrxID SHOTUI0001</text></svg>'), top: 0, left: 0 }]).png().toFile(img);
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const b = await chromium.launch(); const errs = []; let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log((c ? 'ok - ' : 'not ok - ') + m); };
  const mk = async (opt, who, lang = 'en', theme = 'light') => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript(([th, l]) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', l); localStorage.setItem('nx7_theme', th); localStorage.setItem('nx7_admin_theme', th); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch (e) {} }, [theme, lang]);
    await c.request.get(base + '/api/csrf');
    if (who === 'staff') await c.request.get(base + require(R + 'src/adminGate').adminPath() + '/', { maxRedirects: 0 });
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'staff') await c.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': cc } });
    if (who === 'cust') await c.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': cc } });
    const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); return p;
  };
  const cust = db.get().prepare(`SELECT id FROM customers WHERE mobile = '01900000001'`).get().id;
  const time = require(R + 'src/time');
  const cp = await mk({ viewport: { width: 800, height: 600 } }, 'cust');
  const cc = decodeURIComponent((await cp.context().cookies()).find((x) => x.name === 'nx7_csrf').value);
  const nb = await cp.context().request.post(base + '/api/bookings', { data: { activity: 'football', date: time.addDays(time.today(), 9), start_minute: 7 * 60, duration_minutes: 60 }, headers: { 'x-csrf-token': cc } });
  const ref = (await nb.json()).booking?.reference; await cp.context().close();
  ok(!!ref, 'pending booking for the sample customer: ' + ref);
  for (const [dev, lang, theme] of [['lap', 'en', 'light'], ['phone', 'bn', 'dark']]) {
    const p = await mk(dev === 'phone' ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, 'cust', lang, theme);
    await p.goto(`${base}/booking.html?ref=${ref}`); await p.waitForSelector('#payForm .shot-add', { timeout: 8000 });
    const r = await p.evaluate(() => { const i = document.querySelector('#trx').getBoundingClientRect(), bt = document.querySelector('.shot-add').getBoundingClientRect(); return { w: Math.round(i.width), over: document.documentElement.scrollWidth > innerWidth }; });
    ok(r.w > 150, `${dev}: TrxID box keeps its width (${r.w}px)`); ok(!r.over, `${dev}: no sideways scroll`);
    await p.setInputFiles('.shot-file', img); await p.waitForSelector('.shot-prev img');
    ok(true, `${dev}: preview shows after choosing`);
    await p.$eval('#payForm', (e) => e.scrollIntoView({ block: 'center' })); await wait(300);
    await p.screenshot({ path: `${OUT}/trx-screenshot-${dev}-${lang}.png` });
    if (dev === 'lap') {
      await p.fill('#trx', 'SHOTUI0001'); await p.fill('#snd', '01712345678');
      await p.click('#payForm button[type="submit"]');
      await p.waitForFunction(() => /Screenshot attached/.test(document.body.innerText), null, { timeout: 8000 }).then(() => ok(true, 'toast: Screenshot attached'), () => ok(false, 'toast: Screenshot attached'));
      const n = db.get().prepare(`SELECT COUNT(*) n FROM payment_proofs pp JOIN payments p ON p.id = pp.payment_id WHERE p.trx_id = 'SHOTUI0001'`).get().n;
      ok(n === 1, 'stored 1 screenshot'); ok(db.get().prepare(`SELECT status FROM payments WHERE trx_id = 'SHOTUI0001'`).get().status === 'pending_verification', 'payment still waits for staff');
    }
    await p.context().close();
  }
  const a = await mk({ viewport: { width: 1440, height: 900 } }, 'staff');
  await a.goto(`${base}/admin/#/payments/verify`); await a.waitForSelector('[data-shots]', { timeout: 8000 });
  await a.screenshot({ path: `${OUT}/admin-verify-screenshot-btn.png` });
  await a.click('[data-shots]'); await a.waitForSelector('.shots img');
  await a.waitForFunction(() => { const i = document.querySelector('.shots img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => ok(true, 'admin: screenshot opens'), () => ok(false, 'admin: screenshot opens'));
  await wait(400); await a.screenshot({ path: `${OUT}/admin-verify-screenshot-open.png` });
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + JSON.stringify(errs) : '')); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
