'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
// v8.3 e2e: one payment form = TrxID + mandatory screenshot + "+88" contact number. Inline errors (EN + বাংলা) before
// anything is sent, then a single multipart submit; the screenshot is stored privately, the payment stays Pending, and
// staff open it in the verification dashboard's details panel (zoom). No visual snapshots are taken.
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
  const nb = await cp.context().request.post(base + '/api/bookings', { data: { activity: 'football', date: time.addDays(time.businessDate(), 9), start_minute: 7 * 60, duration_minutes: 60 }, headers: { 'x-csrf-token': cc } });
  const ref = (await nb.json()).booking?.reference; await cp.context().close();
  ok(!!ref, 'pending booking for the sample customer: ' + ref);
  for (const [dev, lang, theme] of [['lap', 'en', 'light'], ['phone', 'bn', 'dark']]) {
    const p = await mk(dev === 'phone' ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, 'cust', lang, theme);
    await p.goto(`${base}/booking.html?ref=${ref}`); await p.waitForSelector('#payForm .shot-add', { timeout: 8000 });
    const r = await p.evaluate(() => { const i = document.querySelector('#trx').getBoundingClientRect(); return { w: Math.round(i.width), over: document.documentElement.scrollWidth > innerWidth + 1, cc: document.querySelector('.bd-cc')?.textContent }; });
    ok(r.w > 150, `${dev}: TrxID box keeps its width (${r.w}px)`); ok(!r.over, `${dev}: no sideways scroll`); ok(r.cc === '+88', `${dev}: fixed +88 prefix`);
    // nothing filled: inline errors, nothing sent
    await p.click('#payForm button[type="submit"]');
    const want = lang === 'bn' ? ['ট্রানজেকশন আইডি দিতে হবে।', 'অনুগ্রহ করে একটি সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন।', 'অনুগ্রহ করে আপনার পেমেন্টের স্ক্রিনশট আপলোড করুন।']
      : ['Transaction ID is required.', 'Please enter a valid 11-digit Bangladesh mobile number.', 'Please upload your payment screenshot.'];
    await p.waitForFunction((w) => w.every((x) => document.querySelector('#payForm').innerText.includes(x)), want, { timeout: 5000 })
      .then(() => ok(true, `${dev}: inline errors (${lang})`), async () => ok(false, `${dev}: inline errors (${lang}): ` + (await p.$eval('#payForm', (f) => f.innerText))));
    await p.fill('#snd', '01212345678'); await p.fill('#trx', dev === 'lap' ? 'shot ui 0001' : 'SHOTUI0002');
    await p.click('#payForm button[type="submit"]');
    await p.waitForFunction((x) => document.querySelector('#payForm').innerText.includes(x), lang === 'bn' ? 'এই মোবাইল নম্বরের প্রিফিক্স সমর্থিত নয়।' : 'This mobile number prefix is not supported.', { timeout: 5000 })
      .then(() => ok(true, `${dev}: unsupported prefix message`), () => ok(false, `${dev}: unsupported prefix message`));
    // a spoofed "image" is refused in the browser
    const fake = path.join(dir, 'fake.png'); fs.writeFileSync(fake, 'not really a png');
    await p.setInputFiles('.shot-file', fake);
    await p.waitForFunction((x) => document.querySelector('.shot-err:not([hidden])')?.textContent === x, lang === 'bn' ? 'স্ক্রিনশট আপলোড ব্যর্থ হয়েছে। আবার চেষ্টা করুন।' : 'Screenshot upload failed. Please try again.', { timeout: 5000 })
      .then(() => ok(true, `${dev}: spoofed file refused`), () => ok(false, `${dev}: spoofed file refused`));
    await p.setInputFiles('.shot-file', img); await p.waitForSelector('.shot-prev img');
    ok(true, `${dev}: preview shows after choosing`);
    if (dev === 'lap') {
      await p.fill('#snd', '01712345678');
      const sent = []; p.on('request', (q) => { if (q.method() === 'POST' && /\/payments$/.test(q.url())) sent.push(q.headers()['idempotency-key']); });
      await p.click('#payForm button[type="submit"]');
      await p.waitForFunction(() => /Payment submitted|submitted/i.test(document.body.innerText) && !document.querySelector('#payForm .shot-prev img'), null, { timeout: 10000 })
        .then(() => ok(true, 'submitted in one request'), () => ok(false, 'submitted in one request'));
      const row = db.get().prepare(`SELECT * FROM payments WHERE normalized_trx_id = 'SHOTUI0001'`).get();
      ok(!!row && !!row.screenshot_path && row.raw_trx_id === 'shot ui 0001', 'stored: raw + normalised TrxID and a private screenshot file');
      ok(row && row.contact_number === '+8801712345678', 'contact stored as +8801712345678');
      ok(row && row.status === 'pending_verification', 'payment waits for staff');
      ok(sent.length === 1 && !!sent[0], 'one POST with an Idempotency-Key');
      await p.waitForSelector('.pay-shot', { timeout: 8000 }).then(() => ok(true, 'customer sees "Screenshot received"'), () => ok(false, 'customer sees "Screenshot received"'));
    }
    await p.context().close();
  }
  const a = await mk({ viewport: { width: 1440, height: 900 } }, 'staff');
  await a.goto(`${base}/admin/#/payments/verify`); await a.waitForSelector('[data-paydet]', { timeout: 8000 });
  ok((await a.$$('.pv-kpis .kpi')).length === 6, 'dashboard: 6 KPI cards');
  ok((await a.$$('tr.pv-pending')).length > 0, 'dashboard: pending rows highlighted');
  const pid = db.get().prepare(`SELECT id FROM payments WHERE normalized_trx_id = 'SHOTUI0001'`).get().id;
  await a.click(`[data-paydet="${pid}"]`); await a.waitForSelector('#pvImg');
  await a.waitForFunction(() => { const i = document.querySelector('#pvImg'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => ok(true, 'admin: screenshot opens in the details panel'), () => ok(false, 'admin: screenshot opens in the details panel'));
  await a.click('[data-z="1"]');
  ok((await a.$eval('#pvZ', (e) => e.textContent)) === '150%', 'admin: zoom in');
  ok(await a.$eval('.modal', (m) => /Approve/.test(m.innerText) && /Reject/.test(m.innerText)), 'admin: approve and reject offered');
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + JSON.stringify(errs) : '')); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
