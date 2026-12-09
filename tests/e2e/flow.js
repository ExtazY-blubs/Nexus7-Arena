#!/usr/bin/env node
'use strict';
/*
 * Real-browser journeys (Chromium, like a person clicking): every step goes through the actual pages and buttons.
 *   1. Customer registers → books football → submits a bKash TrxID → sees "pending verification".
 *   2. Hidden admin: /admin is a 404 → the secret link opens the login → the sign-in button dodges until the password is typed
 *      → staff signs in → verifies the payment → approves.
 *   3. Customer sees the approved voucher (screen + PDF + QR check link).
 *   4. Guest: human check → one-time code → books → tracks the booking.
 *   5. Theme, language (Bangla) and "Edit photos" visibility.
 *   npm run test:flow      (needs Playwright + Chromium, like test:ui)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-flow-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'flow.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'flow-secret-'.padEnd(64, 'x'), NODE_ENV: 'test' });

let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright is not installed (see tests/e2e/crawl.js).'); process.exit(2); }

const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try { await fn(); results.push(['PASS', name, Date.now() - t0]); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(['FAIL', name, Date.now() - t0, e.message]); console.log(`  ✖ ${name}\n      ${e.message.split('\n')[0]}`); throw e; }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const sample = await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const secret = require('../../src/adminGate').adminPath();
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (ctx, label) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404|409)/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
    return p;
  };
  const ctxOpts = { viewport: { width: 390, height: 844 }, serviceWorkers: 'block' };
  const humanAnswer = async (p) => { const q = await p.textContent('label[for="hcAns"]'); const m = q.match(/(\d+)\s*\+\s*(\d+)/); await p.fill('#hcAns', String(+m[1] + +m[2])); };
  const typeOtp = async (p, code) => { const ins = p.locator('#otp input'); for (let i = 0; i < 6; i++) await ins.nth(i).fill(code[i]); };
  const pickSlot = async (p, activity) => {
    await p.goto(`${base}/book.html`); await p.waitForLoadState('networkidle');
    await p.click(`[data-a="${activity}"]`); await p.waitForTimeout(400);
    await p.locator('#days [data-d]:not([disabled])').nth(3).click(); await p.waitForTimeout(600);
    await p.locator('#slots [data-m]:not([disabled])').first().click(); await p.waitForTimeout(600);
    const units = p.locator('#units [data-u]:not([disabled]), #units button:not([disabled])');
    if (await units.count()) { await units.first().click(); await p.waitForTimeout(300); }
  };

  let ref;
  try {
    // ---------------------------------------------------------------- 1. customer
    const cctx = await browser.newContext(ctxOpts);
    await cctx.addInitScript(() => localStorage.setItem('nx7_onboarded', '1'));
    const c = await newPage(cctx, 'customer');
    await step('Customer registers through the form', async () => {
      // The picture code: the test server includes the answer in its reply (NODE_ENV=test only), the browser shows only the picture.
      const capResp = c.waitForResponse((r) => r.url().includes('/api/auth/captcha'));
      await c.goto(`${base}/login.html#register`); await c.waitForSelector('#fn');
      const capAnswer = (await (await capResp).json())._answer;
      expect(await c.locator('.cap-img').getAttribute('src').then((x) => x.startsWith('data:image/svg+xml')), 'picture code not shown');
      await c.fill('#capAns', capAnswer.toLowerCase());
      await c.fill('#fn', 'Flow Test Customer'); await c.fill('#mb', '01811112222'); await c.fill('#em', 'flow@example.com');
      await c.fill('#p1', 'flow-pass-1234'); await c.fill('#p2', 'flow-pass-1234'); await c.check('input[name="terms"]');
      await Promise.all([c.waitForURL(/\/account\/|\/$/, { timeout: 8000 }), c.click('#f button[type="submit"]')]);
    });
    await step('Customer books football (facility → date → slot → confirm)', async () => {
      await pickSlot(c, 'football');
      expect(!(await c.isDisabled('#confirm')), 'Confirm button stayed disabled');
      await Promise.all([c.waitForURL(/booking\.html\?ref=/, { timeout: 8000 }), c.click('#confirm')]);
      ref = new URL(c.url()).searchParams.get('ref');
      expect(/^N7-BKG-\d{8}-\d{4}$/.test(ref), 'unexpected reference ' + ref);
    });
    await step('Customer submits a bKash TrxID → "pending verification"', async () => {
      await c.waitForSelector('#payForm');
      const bk = c.locator('#mSeg [data-m="bkash"]'); if (await bk.count()) await bk.click();
      await c.fill('#trx', 'FLOWTRX001'); await c.fill('#snd', '01811112222');
      // v8.3: the payment screenshot is mandatory and goes with the same submit
      const shot = path.join(dir, 'pay.png');
      // v8.4 the in-app agent reads the TrxID from the screenshot (real OCR here), so the SAMPLE screenshot shows it
      fs.writeFileSync(shot, await require('sharp')(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#fff"/><rect width="360" height="90" fill="#E2136E"/><text x="20" y="55" font-family="DejaVu Sans" font-size="26" fill="#fff">SAMPLE bKash</text><text x="20" y="260" font-family="DejaVu Sans" font-size="14" fill="#666">Transaction ID</text><text x="20" y="285" font-family="DejaVu Sans" font-size="18" fill="#222">FLOWTRX001</text></svg>')).png().toBuffer());
      await c.setInputFiles('#payForm .shot-file', shot); await c.waitForSelector('#payForm .shot-prev img');
      await c.click('#payForm button[type="submit"]');
      // v8.20 the submit runs real OCR on the screenshot (can take a few seconds on a busy machine): wait for the row, not a fixed time
      const q = db.get().prepare('SELECT p.status FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = ?');
      let row; for (let i = 0; i < 50 && !(row = q.get(ref)); i++) await c.waitForTimeout(200);
      expect(row && row.status === 'pending_verification', 'payment not pending: ' + JSON.stringify(row));
    });

    // ---------------------------------------------------------------- 2. hidden admin
    const actx = await browser.newContext({ ...ctxOpts, viewport: { width: 1280, height: 900 } });
    const a = await newPage(actx, 'admin');
    await step('Admin panel is hidden: /admin shows "page not found"', async () => {
      const r = await a.goto(`${base}/admin/`); expect(r.status() === 404, '/admin returned ' + r.status());
      const r2 = await a.goto(`${base}/admin/login.html`); expect(r2.status() === 404, '/admin/login.html returned ' + r2.status());
    });
    await step('Secret admin link opens the staff login; staff signs in', async () => {
      await a.goto(`${base}${secret}/`); await a.waitForURL(/\/login\.html/);
      // The sign-in button runs away while the password is empty, and Enter cannot sign in without it.
      await a.waitForSelector('#f .dodge-btn');
      // Let the page-change animation finish (the browser ignores the pointer while it runs).
      await a.waitForFunction(() => !document.getAnimations().some((x) => x.effect && x.effect.pseudoElement)); await a.waitForTimeout(150);
      await a.fill('#u', 'sample.owner');
      const btn = a.locator('#f .dodge-btn');
      expect(await btn.getAttribute('aria-disabled') === 'true', 'button should wait for the password');
      const bb = await btn.boundingBox();
      await a.mouse.move(bb.x + bb.width / 2 - 60, bb.y - 20); await a.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 6 }); await a.waitForTimeout(500);
      expect((await btn.evaluate((e) => e.style.transform)).includes('translate'), 'button did not run away from the cursor');
      let tried = false; a.on('request', (r) => { if (r.url().includes('/api/admin/auth/login')) tried = true; });
      await a.press('#u', 'Enter'); await a.waitForTimeout(500);
      expect(!tried, 'Enter without a password must not try to sign in');
      expect(await a.evaluate(() => document.activeElement.id) === 'p', 'focus should move to the empty password field');
      await a.fill('#p', sample.password); await a.waitForTimeout(500);
      expect(await btn.getAttribute('aria-disabled') === 'false' && !(await btn.evaluate((e) => e.style.transform)), 'button should stand still once the password is in');
      await Promise.all([a.waitForURL((u) => u.pathname === secret + "/", { timeout: 8000 }), a.click('#f button[type="submit"]')]);
      await a.waitForSelector('#aside a[href="#/"]');
    });
    await step('Staff verifies the payment (Payment verification page)', async () => {
      await a.goto(`${base}/admin/#/payments/verify`); await a.waitForTimeout(800);
      const pid = db.get().prepare(`SELECT p.id FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = ?`).get(ref).id;
      // v8.3: Review opens the details panel (screenshot viewer); Approve there, then confirm
      await a.click(`[data-paydet="${pid}"]`); await a.waitForSelector('.modal #pvImg', { timeout: 8000 });
      await a.locator('.modal button', { hasText: /^Approve$/ }).last().click(); await a.waitForTimeout(400);
      const ok = a.locator('.modal button', { hasText: /^Approve$/ }).last(); if (await ok.count()) await ok.click();
      await a.waitForTimeout(1200);
      expect(db.get().prepare('SELECT status FROM payments WHERE id = ?').get(pid).status === 'verified', 'payment not verified');
    });
    await step('Staff approves the booking (Booking approval page) → voucher issued', async () => {
      const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id;
      await a.goto(`${base}/admin/#/approvals`); await a.waitForTimeout(800);
      await a.click(`[data-ap="${id}"]`); await a.waitForTimeout(1200);
      const b = db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(id);
      expect(b.booking_status === 'approved', 'booking is ' + b.booking_status);
      expect(db.get().prepare('SELECT 1 FROM vouchers WHERE booking_id = ?').get(id), 'no voucher');
    });

    // ---------------------------------------------------------------- 3. voucher
    await step('Customer opens the voucher (screen, PDF, QR)', async () => {
      await c.goto(`${base}/voucher.html?ref=${ref}`); await c.waitForLoadState('networkidle');
      const txt = await c.textContent('#main');
      expect(/N7-VCH-\d{8}-\d{4}/.test(txt), 'voucher number not shown');
      expect(await c.locator('#main img[src^="data:image"], #main svg, #main canvas').count() > 0, 'no QR on voucher');
      const pdf = await cctx.request.get(`${base}/api/vouchers/${ref}/pdf`);
      expect(pdf.status() === 200 && (pdf.headers()['content-type'] || '').includes('pdf'), 'PDF not served');
    });

    // ---------------------------------------------------------------- 4. guest
    const gctx = await browser.newContext(ctxOpts);
    await gctx.addInitScript(() => localStorage.setItem('nx7_onboarded', '1'));
    const g = await newPage(gctx, 'guest');
    let gref;
    await step('Guest: human check → one-time code → verified', async () => {
      await g.goto(`${base}/login.html#guest`); await g.waitForSelector('#gn'); await g.waitForSelector('#hcAns');
      await g.fill('#gn', 'Flow Guest'); await g.fill('#gm', '01833334444'); await humanAnswer(g);
      await g.click('#f button[type="submit"]'); await g.waitForSelector('.testcode b');
      const code = (await g.textContent('.testcode b')).trim();
      await Promise.all([g.waitForURL(/book\.html/, { timeout: 8000 }), typeOtp(g, code)]);
    });
    await step('Guest books a pool board and tracks it', async () => {
      await pickSlot(g, 'pool_8ball');
      const name = g.locator('#gname'); if (await name.count()) await name.fill('Flow Guest');
      await Promise.all([g.waitForURL(/booking\.html\?ref=/, { timeout: 8000 }), g.click('#confirm')]);
      gref = new URL(g.url()).searchParams.get('ref');
      await g.goto(`${base}/track.html`); await g.waitForLoadState('networkidle');
      expect((await g.textContent('#main')).includes(gref), 'guest booking not listed on Track');
    });

    // ---------------------------------------------------------------- 5. look & language
    await step('Theme toggle, Bangla language and staff-only "Edit photos"', async () => {
      await g.goto(`${base}/`); await g.waitForLoadState('networkidle');
      const before = await g.getAttribute('html', 'data-theme');
      await g.click('#themeBtn'); expect((await g.getAttribute('html', 'data-theme')) !== before, 'theme did not change');
      await Promise.all([g.waitForLoadState('load'), g.click('#langBtn')]); await g.waitForLoadState('networkidle');
      expect(/[ঀ-৿]/.test(await g.textContent('main')), 'Bangla text not shown');
      expect(!(await g.locator('#photoEdit').count()), 'guest sees Edit photos');
      await a.goto(`${base}/`); await a.waitForLoadState('networkidle');
      expect(await a.locator('#photoEdit').count() === 1, 'staff does not see Edit photos');
    });
    expect(!errors.length, 'browser errors:\n' + errors.join('\n'));
  } catch (e) {
    if (errors.length) console.log('Browser errors:\n' + errors.join('\n'));
  } finally {
    await browser.close(); server.close(); db.close();
  }
  const failed = results.filter((r) => r[0] === 'FAIL');
  console.log(`\n${results.length - failed.length}/${results.length} journey steps passed${errors.length ? `, ${errors.length} browser error(s)` : ', 0 browser errors'}.`);
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
