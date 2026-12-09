#!/usr/bin/env node
'use strict';
/*
 * Launch check: the complete booking → payment → approval → cancellation → refund cycle, driven through the real UI with
 * separate Customer and Staff browser sessions — once with both roles on a phone (Pixel 7, emulated Android Chrome) and
 * once with both on a PC (Chrome, 1440 px). Every amount is recalculated HERE from the configured pricing rules and
 * advance setting (an independent implementation, not the server's code), then reconciled across checkout, the booking
 * page, payment history, notifications, the admin booking page, Payments / Refunds / Financial reports, the CSV export
 * and the dashboard. The released slot must be bookable by another customer only after the cancellation is confirmed.
 * Staff use the ordinary "Admin" role (not the Super Admin).        DEVICES=mobile|pc runs one cycle; SHOT_DIR=… screenshots.
 */
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-launch-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'l'.repeat(64), NODE_ENV: 'test' });
const R = path.join(__dirname, '..', '..') + '/';
const { chromium, devices } = require('playwright');
const SHOTS = process.env.SHOT_DIR || '';
const DEVICES = (process.env.DEVICES || 'mobile,pc').split(',');
let fails = 0;
let onCheck = null; // per-role tally of the running cycle (see cycle())
const ok = (c, m, extra) => { console.log((c ? 'ok - ' : 'FAIL - ') + m + (!c && extra ? `\n      ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : '')); if (!c) fails++; if (onCheck) onCheck(!!c); return !!c; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const money = (n) => '৳' + Math.round(n).toLocaleString('en-US');

(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db'), d = db.get();
  const time = require(R + 'src/time');
  const secret = require(R + 'src/adminGate').pathFor('super_admin');
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const custs = d.prepare(`SELECT id, mobile, full_name FROM customers WHERE is_sample = 1 ORDER BY id`).all();
  const errs = [];

  // ---------------------------------------------------------------- independent price model (from the stored rules)
  const OFF = 6 * 3600; // Asia/Dhaka, UTC+6, no DST
  const local = (epoch) => { const x = new Date((epoch + OFF) * 1000); return { date: x.toISOString().slice(0, 10), minute: x.getUTCHours() * 60 + x.getUTCMinutes(), dow: x.getUTCDay() }; };
  const epochOf = (date, minute) => Date.parse(date + 'T00:00:00Z') / 1000 + minute * 60 - OFF;
  function expected(activity, date, startMinute, dur, unitId) {
    const rules = d.prepare('SELECT * FROM pricing_rules WHERE activity = ? AND active = 1').all(activity)
      .sort((a, b) => (b.priority - a.priority) || (b.id - a.id));
    const holidays = new Set(d.prepare('SELECT date FROM holidays').all().map((r) => r.date));
    const s = epochOf(date, startMinute), e = s + dur * 60;
    const segs = [];
    for (let t = s; t < e; t += 60) {
      const p = local(t);
      const r = rules.find((x) => (!x.unit_id || x.unit_id === unitId) && (!x.valid_from || p.date >= x.valid_from) && (!x.valid_to || p.date <= x.valid_to)
        && (x.days_mask & (1 << p.dow)) && (!x.holiday_only || holidays.has(p.date))
        && (x.start_minute <= x.end_minute ? p.minute >= x.start_minute && p.minute < x.end_minute : p.minute >= x.start_minute || p.minute < x.end_minute));
      if (!r) return null;
      const last = segs[segs.length - 1];
      if (last && last.id === r.id) last.min++; else segs.push({ id: r.id, rate: r.rate_per_hour, min: 1 });
    }
    const total = segs.reduce((a, x) => a + Math.ceil((x.rate * x.min) / 60), 0);
    const act = d.prepare('SELECT advance_amount FROM activities WHERE code = ?').get(activity);
    const st = Object.fromEntries(d.prepare(`SELECT key, value FROM settings WHERE key IN ('advance_type','advance_value')`).all().map((x) => [x.key, JSON.parse(x.value)]));
    const advance = act && act.advance_amount != null ? Math.min(total, act.advance_amount)
      : (st.advance_type || 'percent') === 'fixed' ? Math.min(total, +st.advance_value) : Math.min(total, Math.ceil(total * (st.advance_value ?? 50) / 100));
    return { total, advance, due: total - advance, segs };
  }

  // ---------------------------------------------------------------- browser sessions
  const b = await chromium.launch();
  const PROFILES = { mobile: { label: 'Mobile (Pixel 7, emulated Android Chrome)', opt: devices['Pixel 7'] }, pc: { label: 'PC (Chrome, 1440×900)', opt: { viewport: { width: 1440, height: 900 } } } };
  const session = async (opt, label) => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', 'en'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* */ } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(`${label}: ${e.message} @ ${p.url()}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|422)/.test(m.text())) errs.push(`${label}: ${m.text().slice(0, 200)} @ ${p.url()}`); });
    p.ctx = c;
    return p;
  };
  const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png') }).catch(() => {}); };
  const text = (p, sel = '#main') => p.evaluate((s) => (document.querySelector(s) || document.body).innerText, sel);
  const api = (p, url) => p.evaluate((u) => NX7.api.get(u, { keep: true }), url);
  const settle = (p) => p.waitForFunction(() => !document.querySelector('#main [aria-busy="true"]') && !document.querySelector('#main .nx-pageskel') && !document.querySelector('#view .skel'), null, { timeout: 10000 }).catch(() => {});
  const visible = async (p, sel) => { const el = await p.$(sel); if (el) await el.scrollIntoViewIfNeeded().catch(() => {}); return el; };
  const resume = async (p) => { // the visitor switches away and back to the tab (live refresh, no reload)
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(2300);
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(2600);
  };
  const shotPng = async (trx, brand) => require('sharp')(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#fff"/><rect width="360" height="90" fill="${brand === 'bkash' ? '#E2136E' : '#F7941D'}"/><text x="20" y="55" font-family="DejaVu Sans" font-size="26" fill="#fff">SAMPLE ${brand}</text><text x="20" y="260" font-family="DejaVu Sans" font-size="14" fill="#666">Transaction ID</text><text x="20" y="285" font-family="DejaVu Sans" font-size="18" fill="#222">${trx}</text></svg>`)).png().toBuffer();

  async function customerLogin(p, mobile) {
    await p.goto(base + '/login.html', { waitUntil: 'load' }); await settle(p);
    await p.waitForSelector('#id, input[name="identifier"]', { timeout: 10000 });
    await p.fill('#id, input[name="identifier"]', mobile);
    await p.fill('#pw', sample.password);
    await Promise.all([p.waitForURL((u) => !/login\.html/.test(u.pathname), { timeout: 12000 }), p.click('#f button[type="submit"]')]);
    await settle(p);
  }
  async function staffLogin(p, user) {
    await p.goto(base + secret + '/', { waitUntil: 'load' }); await p.waitForURL(/\/login\.html/);
    await p.waitForFunction(() => !document.getAnimations().some((x) => x.effect && x.effect.pseudoElement)).catch(() => {}); await wait(200);
    await p.fill('#u', user); await p.fill('#p', sample.password); await wait(500);
    await Promise.all([p.waitForURL((u) => u.pathname === secret + '/', { timeout: 12000 }), p.click('#f button[type="submit"]')]);
    await p.waitForSelector('#view', { timeout: 10000 }); await settle(p);
  }
  const adminGo = async (a, hash) => { await a.evaluate((h) => { location.hash = h; }, hash); await wait(900); await settle(a); };

  // ---------------------------------------------------------------- one full cycle
  async function cycle(key, custIdx, otherIdx, method, dayOffset, act, startPref, hours) {
    const DUR = hours * 60;
    const P = PROFILES[key], tag = key === 'mobile' ? 'Mobile' : 'PC';
    console.log(`\n# ${P.label}: Customer and Admin`);
    const result = { device: tag, booking: 'FAIL', cancellation: 'FAIL', refund: 'FAIL', calculation: 'FAIL', evidence: {} };
    let mark = fails, calcFails = 0;
    const section = () => { const clean = fails === mark; mark = fails; return clean ? 'PASS' : 'FAIL'; };
    // Per role (Customer / Admin on this device): each check counts for the session it is seen in and the stage it belongs
    // to (booking, cancellation, refund); amount checks and the report reconciliation also count for "calculation".
    let who = 'customer', col = 'booking', calcNext = false;
    const roles = { customer: {}, admin: {} };
    onCheck = (pass) => { for (const k of new Set(calcNext ? [col, 'calculation'] : [col])) { const r = roles[who][k] || (roles[who][k] = { checks: 0, failed: 0 }); r.checks++; if (!pass) r.failed++; } calcNext = false; };
    const at = (w, c2) => { who = w; if (c2) col = c2; };
    const okm = (cnd, m, extra) => { if (!cnd) calcFails++; calcNext = true; return ok(cnd, m, extra); }; // amount checks (the calculation column)
    const cust = custs[custIdx], other = custs[otherIdx];
    const c = await session(P.opt, `${tag} customer`), a = await session(P.opt, `${tag} admin`), o = await session(P.opt, `${tag} customer B`);
    await customerLogin(c, cust.mobile);
    ok(/account|\/$/.test(c.url()) || !c.url().includes('login'), `${tag}: customer signs in through the form (${new URL(c.url()).pathname})`);

    // -- 1. book an available slot through the booking page
    await c.evaluate(() => NX7.go('/book.html')); await settle(c); await wait(800);
    await (await visible(c, `#acts [data-a="${act}"]`)).click(); await wait(700);
    const days = await c.$$('#days [data-d]:not([disabled])');
    await days[Math.min(dayOffset, days.length - 1)].scrollIntoViewIfNeeded(); await days[Math.min(dayOffset, days.length - 1)].click(); await wait(1000);
    await c.waitForSelector('#slots [data-m]:not([disabled])', { timeout: 15000 });
    // a mid-evening slot if offered (peak/normal boundary area), else the first open one
    const slotMins = await c.$$eval('#slots [data-m]:not([disabled])', (xs) => xs.map((x) => +x.dataset.m));
    const pickM = slotMins.includes(startPref) && slotMins.includes(startPref + 60 * (hours - 1)) ? startPref : (slotMins.find((m) => m >= 16 * 60 && m <= 21 * 60) ?? slotMins[0]);
    await (await visible(c, `#slots [data-m="${pickM}"]:not([disabled])`)).click(); await wait(800);
    for (let i = 1; i < hours; i++) { await (await visible(c, '#dPlus')).click(); await wait(500); }
    const unitBtns = await c.$$eval('#unitBox [data-u]:not([disabled])', (xs) => xs.map((x) => x.dataset.u));
    const wantUnit = unitBtns.filter(Boolean)[1] || '';
    if (wantUnit) { await (await visible(c, `#unitBox [data-u="${wantUnit}"]`)).click(); await wait(900); await settle(c); }
    const picked = await c.evaluate(() => ({ date: document.querySelector('#days [aria-pressed="true"]')?.dataset.d, minute: +document.querySelector('#slots [aria-checked="true"]')?.dataset.m,
      unit: document.querySelector('#unitBox [aria-pressed="true"]')?.dataset.u || null, summary: (document.querySelector('#sumBody') || {}).innerText || '', bar: ((document.querySelector('#bbTotal') || {}).textContent || '') + ' ' + ((document.querySelector('#bbSub') || {}).textContent || '') }));
    ok(picked.minute === pickM && picked.date && (wantUnit ? picked.unit === wantUnit : picked.unit === null), `${tag}: the page keeps the chosen day ${picked.date}, slot ${time.fmtMinute(pickM)} and court (${picked.unit || 'the only court'})`);
    const avPick = await api(c, `/api/public/availability?activity=${act}&date=${picked.date}`);
    const autoUnit = ((avPick.slots.find((s) => s.minute === picked.minute) || { units: [] }).units.find((u) => u.free) || {}).code;
    const unitRow = d.prepare(`SELECT id, code FROM resources WHERE code = ?`).get(picked.unit || autoUnit);
    const exp = expected(act, picked.date, picked.minute, DUR, unitRow.id);
    result.evidence.inputs = `${act}, ${picked.date}, ${time.fmtMinute(picked.minute)}, ${DUR} min, ${unitRow.code}`;
    result.evidence.segments = exp && exp.segs.map((x) => `${x.min} min @ ৳${x.rate}/h`).join(' + ');
    result.evidence.expected = exp && { total: exp.total, advance: exp.advance, due: exp.due };
    okm(exp && picked.summary.includes(money(exp.total)) && picked.summary.includes(money(exp.advance)),
      `${tag}: checkout quote = independent calculation (${result.evidence.inputs} → total ${exp && money(exp.total)}, advance ${exp && money(exp.advance)}, at venue ${exp && money(exp.due)})`, picked.summary.replace(/\s+/g, ' ').slice(0, 300));
    await shot(c, `launch-${key}-1-checkout`);
    // the slot is open for customer B before the booking
    await customerLogin(o, other.mobile);
    const openBefore = await api(o, `/api/public/availability?activity=${act}&date=${picked.date}`);
    const slotState = (av) => (av.slots || []).find((s) => s.minute === picked.minute);
    const courtFree = (av) => { const s = slotState(av); const u = s && s.units.find((x) => x.code === unitRow.code); return u ? u.free : null; };
    const avSay = (av) => { const s = slotState(av); return s ? `${s.state}, ${unitRow.code} ${courtFree(av) ? 'free' : 'taken'}, ${s.free_units}/${s.total_units} courts free` : 'not listed'; };
    ok(slotState(openBefore) && slotState(openBefore).state === 'open' && courtFree(openBefore) === true, `${tag}: before the booking the slot and ${unitRow.code} are open to another customer (${avSay(openBefore)})`);
    await (await visible(c, '#confirm')).click().catch(() => {});
    await c.waitForURL(/booking\.html\?ref=/, { timeout: 15000 }).catch(() => {});
    const ref = new URL(c.url()).searchParams.get('ref');
    ok(/^N7-BKG-\d{8}-\d{4}$/.test(ref || ''), `${tag}: Confirm creates booking ${ref}`);
    await settle(c); await wait(1200);
    const bk = d.prepare('SELECT * FROM bookings WHERE reference = ?').get(ref);
    const heldUnits = () => d.prepare(`SELECT ru.unit_id, ru.active, r.status FROM reservations r JOIN reservation_units ru ON ru.reservation_id = r.id WHERE r.booking_id = ?`).all(bk.id);
    const hu = bk ? heldUnits() : [];
    ok(bk && hu.length === 1 && hu[0].unit_id === unitRow.id && hu[0].active === 1 && bk.booking_date === picked.date && bk.start_at === epochOf(picked.date, picked.minute) && bk.end_at === bk.start_at + DUR * 60,
      `${tag}: booking stored on ${unitRow.code}, ${picked.date} ${time.fmtMinute(picked.minute)}-${time.fmtMinute(picked.minute + DUR)} Dhaka`, hu);
    const view1 = await api(c, `/api/bookings/${ref}`);
    const page1 = await text(c);
    okm(bk && bk.total_amount === exp.total && bk.advance_amount === exp.advance && bk.booking_status === 'pending' && bk.payment_status === 'unpaid',
      `${tag}: stored booking = quote (total ${bk && bk.total_amount}, advance ${bk && bk.advance_amount}, ${bk && bk.booking_status}/${bk && bk.payment_status})`);
    ok(view1.booking.time_label && page1.includes(view1.booking.time_label) && page1.includes(ref) && page1.includes(money(exp.total)) && /Temporary hold|hold/i.test(page1),
      `${tag}: booking page shows reference, time ${view1.booking.time_label}, total ${money(exp.total)} and the temporary hold`, page1.replace(/\s+/g, ' ').slice(0, 400));
    const heldNow = await api(o, `/api/public/availability?activity=${act}&date=${picked.date}`);
    ok(courtFree(heldNow) === false && slotState(heldNow).free_units === slotState(openBefore).free_units - 1, `${tag}: while held, ${unitRow.code} is no longer offered to customer B (${avSay(heldNow)})`);
    // B cannot take the same court at the same time (server conflict check)
    const footAt = async () => { const av = await api(o, `/api/public/availability?activity=football&date=${picked.date}`); const sl = av.slots.find((x) => x.minute === picked.minute); return sl && sl.state; };
    const footBefore = act === 'mini_bar_football' ? await footAt() : null;
    if (act === 'mini_bar_football') ok(footBefore === 'booked', `${tag}: the held turf half also blocks full-turf Football at ${time.fmtMinute(picked.minute)} (${footBefore})`);
    const steal = await o.evaluate(async (x) => { try { await NX7.api('POST', '/api/bookings', { activity: x.act, date: x.date, start_minute: x.minute, duration_minutes: x.dur, unit_code: x.unit }); return 'created'; } catch (e) { return e.status + ' ' + (e.code || ''); } }, { act, date: picked.date, minute: picked.minute, unit: unitRow.code, dur: DUR });
    ok(/^409/.test(steal), `${tag}: customer B trying the same court and time is refused (${steal})`);

    // -- 2. pay the advance online (TrxID + screenshot)
    await c.waitForSelector('#mSeg', { timeout: 10000 });
    await (await visible(c, `#mSeg [data-m="${method}"]`)).click(); await wait(500);
    const amtShown = await c.$eval('#amt', (x) => +x.value).catch(() => null);
    okm(amtShown === exp.advance, `${tag}: payment form suggests the advance (${amtShown} = ${exp.advance})`);
    const trx = (method === 'bkash' ? 'QAB' : 'QAN') + key.toUpperCase().slice(0, 1) + String(Date.now()).slice(-6);
    await c.fill('#trx', trx); await c.fill('#snd', cust.mobile);
    const png = path.join(dir, `pay-${key}.png`); fs.writeFileSync(png, await shotPng(trx, method));
    await c.setInputFiles('#payForm .shot-file', png); await c.waitForSelector('#payForm .shot-prev img');
    await (await visible(c, '#payForm button[type="submit"]')).click();
    let pay; for (let i = 0; i < 60 && !(pay = d.prepare(`SELECT * FROM payments WHERE booking_id = ? ORDER BY id DESC`).get(bk.id)); i++) await wait(250);
    okm(pay && pay.status === 'pending_verification' && pay.amount === exp.advance && pay.normalized_trx_id === trx, `${tag}: ${method} TrxID ${trx} submitted → pending verification (৳${pay && pay.amount})`);
    await wait(1200); await settle(c);
    const page2 = await text(c);
    ok(/verification|pending/i.test(page2), `${tag}: customer sees the payment waiting for verification`);
    // cancelling while a payment is being checked is refused (no money can be lost in between)
    const early = await c.evaluate(async (r) => { try { await NX7.api('POST', `/api/bookings/${r}/cancel`, { reason: 'SAMPLE early' }); return 'cancelled'; } catch (e) { return e.status + ' ' + (e.code || ''); } }, ref);
    ok(/^409 payment_pending/.test(early), `${tag}: cancel while the payment is pending verification is refused (${early})`);
    // a retry of the same TrxID (e.g. after a dropped connection) does not create a second payment
    const again = await c.evaluate(async (x) => { const f = new FormData(); f.append('method', x.method); f.append('amount', x.amount); f.append('trx_id', x.trx); f.append('contact_number', x.mobile); f.append('screenshot', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 's.png');
      const r = await fetch(`/api/bookings/${x.ref}/payments`, { method: 'POST', body: f, headers: { 'x-csrf-token': decodeURIComponent((document.cookie.match(/nx7_csrf=([^;]+)/) || [])[1] || '') } }); return r.status; }, { method, amount: exp.advance, trx, mobile: cust.mobile, ref });
    ok(again >= 400 && d.prepare('SELECT COUNT(*) n FROM payments WHERE booking_id = ?').get(bk.id).n === 1, `${tag}: re-sending the same TrxID is refused (HTTP ${again}); still one payment row`);
    await shot(c, `launch-${key}-2-paid`);

    // -- 3. staff (Admin role) verify the payment, then approve the booking
    at('admin');
    await staffLogin(a, 'sample.admin');
    ok(true, `${tag}: staff signs in through the staff sign-in (Admin role)`);
    await adminGo(a, '#/payments/verify');
    await a.waitForSelector(`[data-paydet="${pay.id}"]`, { timeout: 10000 });
    await (await visible(a, `[data-paydet="${pay.id}"]`)).click(); await a.waitForSelector('.modal #pvImg', { timeout: 10000 });
    const modalTxt = await text(a, '.modal');
    okm(modalTxt.includes(trx) && modalTxt.includes(money(exp.advance)), `${tag}: verification panel shows TrxID ${trx} and ${money(exp.advance)}`);
    await a.locator('.modal button', { hasText: /^Approve$/ }).last().click(); await wait(400);
    const conf = a.locator('.modal button', { hasText: /^Approve$/ }).last(); if (await conf.count()) await conf.click().catch(() => {});
    await wait(1500);
    const payV = d.prepare('SELECT * FROM payments WHERE id = ?').get(pay.id);
    ok(payV.status === 'verified' && /^N7-PAY-\d{8}-\d{4}$/.test(payV.receipt_no || ''), `${tag}: payment verified with receipt ${payV.receipt_no}`);
    const bk2 = d.prepare('SELECT * FROM bookings WHERE id = ?').get(bk.id);
    okm(bk2.booking_status === 'pending' && bk2.paid_amount === exp.advance && bk2.due_amount === exp.due, `${tag}: verifying does not approve by itself (still ${bk2.booking_status}; paid ${bk2.paid_amount}, due ${bk2.due_amount})`);
    await adminGo(a, '#/approvals');
    await a.waitForSelector(`[data-ap="${bk.id}"]`, { timeout: 10000 });
    await (await visible(a, `[data-ap="${bk.id}"]`)).click(); await wait(600);
    const okBtn = await a.$('.modal-back button.btn-primary'); if (okBtn) await okBtn.click().catch(() => {});
    await wait(1600);
    const bk3 = d.prepare('SELECT * FROM bookings WHERE id = ?').get(bk.id);
    const vch = d.prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(bk.id);
    ok(bk3.booking_status === 'approved' && vch, `${tag}: booking approved, voucher ${vch && vch.voucher_no} issued`);
    await adminGo(a, `#/bookings/${bk.id}`); await wait(500);
    const adm = await text(a, '#view');
    okm(adm.includes(ref) && adm.includes(money(exp.total)) && adm.includes(money(exp.advance)) && adm.includes(money(exp.due)) && /approved/i.test(adm) && adm.includes(payV.receipt_no),
      `${tag}: admin booking page: ${ref}, total ${money(exp.total)}, paid ${money(exp.advance)}, due ${money(exp.due)}, Approved, receipt shown`, adm.replace(/\s+/g, ' ').slice(0, 500));
    await shot(a, `launch-${key}-3-admin-approved`);
    result.booking = section();

    // -- 4. the customer's open page follows (no reload), numbers agree with the admin
    at('customer');
    await c.evaluate(() => { window.__kept = 1; });
    await resume(c); await settle(c);
    const view2 = await api(c, `/api/bookings/${ref}`);
    const page3 = await text(c);
    const m2 = view2.booking.money;
    ok(await c.evaluate(() => window.__kept === 1) && /Approved/i.test(page3) && page3.includes(money(exp.advance)) && page3.includes(money(exp.due)),
      `${tag}: customer's open booking tab now shows Approved, paid ${money(exp.advance)}, due ${money(exp.due)} (no reload)`, page3.replace(/\s+/g, ' ').slice(0, 400));
    okm(m2.original_total === exp.total && m2.verified_paid === exp.advance && m2.net_paid === exp.advance && m2.collectible_due === exp.due && view2.booking.voucher && view2.booking.voucher.voucher_no === vch.voucher_no,
      `${tag}: customer and admin records agree (total ${m2.original_total}, verified ${m2.verified_paid}, due ${m2.collectible_due}, voucher ${view2.booking.voucher && view2.booking.voucher.voucher_no})`);
    const mp = await api(c, '/api/me/payments');
    const myPay = mp.payments.find((x) => x.reference === ref);
    okm(myPay && myPay.status === 'verified' && myPay.amount === exp.advance && myPay.receipt_no === payV.receipt_no, `${tag}: My payments lists ${money(exp.advance)} verified, receipt ${myPay && myPay.receipt_no}`);
    const notes1 = (await api(c, '/api/me/notifications')).notifications.filter((n) => (n.body_en || '').includes(ref) || (n.link || '').includes(ref)).map((n) => n.event);
    ok(['booking_received', 'payment_submitted', 'payment_verified', 'booking_approved'].every((e) => notes1.includes(e)), `${tag}: customer notified at each step (${[...new Set(notes1)].join(', ')})`);
    await shot(c, `launch-${key}-4-customer-approved`);
    // reopen both pages after a refresh: the state is persisted
    await c.reload({ waitUntil: 'load' }); await settle(c); await wait(800);
    ok(/Approved/i.test(await text(c)), `${tag}: after a refresh the customer still sees Approved`);

    // money before the refund (for the report deltas)
    const today = time.businessDate();
    const finBefore = await api(a, `/api/admin/finance/summary?from=${today}&to=${today}`);

    // -- 5. the customer cancels (≥ 72 h before: eligible, a request for staff)
    at('customer', 'cancellation');
    const hoursBefore = (bk3.start_at - db.now()) / 3600;
    await c.waitForSelector('#cancelBtn', { timeout: 8000 });
    await (await visible(c, '#cancelBtn')).click(); await wait(600);
    const dlg = await text(c, '.modal');
    ok(/refund/i.test(dlg), `${tag}: the cancel dialog states the refund rule (${hoursBefore.toFixed(0)} h before start)`, dlg.slice(0, 200));
    const reasonBox = await c.$('.modal textarea, .modal input[type="text"]'); if (reasonBox) await reasonBox.fill('SAMPLE plans changed (launch test)');
    await c.locator('.modal button.btn-primary, .modal button.btn-danger').last().click(); await wait(1800); await settle(c);
    const cx = d.prepare('SELECT * FROM booking_cancellations WHERE booking_id = ?').get(bk.id);
    const bk4 = d.prepare('SELECT * FROM bookings WHERE id = ?').get(bk.id);
    okm(cx && cx.status === 'requested' && cx.refund_eligible === 1 && bk4.booking_status === 'approved' && bk4.due_amount === 0,
      `${tag}: cancellation requested (eligible, ${cx && cx.hours_before} h notice); booking stays held until staff confirm; nothing more to collect (due ${bk4.due_amount})`);
    const view3 = await api(c, `/api/bookings/${ref}`);
    okm(view3.booking.money.refund_to_confirm === exp.advance && view3.booking.money.collectible_due === 0, `${tag}: customer sees ${money(exp.advance)} to be refunded once confirmed, due ৳0`);
    const stillHeld = await api(o, `/api/public/availability?activity=${act}&date=${picked.date}`);
    ok(courtFree(stillHeld) === false, `${tag}: until staff confirm, ${unitRow.code} is still not offered to others (${avSay(stillHeld)})`);
    await shot(c, `launch-${key}-5-cancel-requested`);

    // -- 6. staff confirm the cancellation (slot freed, refund approved), then mark the refund completed
    at('admin');
    await adminGo(a, '#/cancellations?status=requested');
    await a.waitForSelector(`[data-cx="confirm"][data-id="${cx.id}"]`, { timeout: 10000 });
    const row = await text(a, '#view');
    okm(row.includes(ref) && row.includes(money(exp.advance)), `${tag}: Cancellations lists ${ref} with refund ${money(exp.advance)}`);
    await (await visible(a, `[data-cx="confirm"][data-id="${cx.id}"]`)).click(); await wait(500);
    await a.locator('.modal-back button.btn-primary, .modal-back button.btn-danger').last().click(); await wait(1600);
    const cx2 = d.prepare('SELECT * FROM booking_cancellations WHERE id = ?').get(cx.id);
    const rf = cx2.refund_id && d.prepare('SELECT * FROM refunds WHERE id = ?').get(cx2.refund_id);
    const bk5 = d.prepare('SELECT * FROM bookings WHERE id = ?').get(bk.id);
    okm(cx2.status === 'refund_pending' && rf && rf.status === 'approved' && rf.amount === exp.advance && bk5.booking_status === 'cancelled' && bk5.payment_status === 'refunded' && bk5.paid_amount === 0 && bk5.due_amount === 0,
      `${tag}: Confirm Cancellation → booking cancelled, refund ${rf && money(rf.amount)} approved (${bk5.payment_status}, paid ${bk5.paid_amount}, due ${bk5.due_amount})`);
    result.cancellation = section();
    at('customer'); // what other customers see once staff confirm
    const freed = await api(o, `/api/public/availability?activity=${act}&date=${picked.date}`);
    ok(slotState(freed) && slotState(freed).state === 'open' && courtFree(freed) === true, `${tag}: ${unitRow.code} is bookable again for others right after the confirmation (${avSay(freed)})`);
    ok(heldUnits().every((x) => x.status === 'released' || x.active === 0), `${tag}: the booking's court hold is released in the database`, heldUnits());
    if (act === 'mini_bar_football') { const f = await footAt(); ok(f === 'open', `${tag}: full-turf Football at ${time.fmtMinute(picked.minute)} reopens with the half (${f})`); }
    at('admin', 'refund');
    await adminGo(a, '#/cancellations?status=refund_pending');
    await a.waitForSelector(`[data-cx="refunded"][data-id="${cx.id}"]:not([disabled])`, { timeout: 10000 });
    await (await visible(a, `[data-cx="refunded"][data-id="${cx.id}"]`)).click(); await wait(500);
    await a.locator('.modal-back button.btn-primary').last().click(); await wait(1600);
    const rf2 = d.prepare('SELECT * FROM refunds WHERE id = ?').get(rf.id);
    const cx3 = d.prepare('SELECT * FROM booking_cancellations WHERE id = ?').get(cx.id);
    okm(rf2.status === 'paid' && rf2.amount === exp.advance && cx3.status === 'refunded', `${tag}: Refund Completed → refund ${money(rf2.amount)} paid, cancellation ✓ Refunded`);
    // pressing the same buttons again changes nothing (no second refund, no double counting)
    const twice = await a.evaluate(async (id) => { const out = []; for (const s of ['confirm', 'refunded']) { try { await NX7.api('POST', `/api/admin/cancellations/${id}/${s}`, {}); out.push('200'); } catch (e) { out.push(String(e.status)); } } return out; }, cx.id);
    okm(twice.every((x) => x === '409') && d.prepare('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?').get(bk.id).n === 1, `${tag}: repeating Confirm / Refund Completed is refused (${twice.join(', ')}); one refund row`);
    await adminGo(a, `#/bookings/${bk.id}`); await wait(500);
    const adm2 = await text(a, '#view');
    ok(/cancel/i.test(adm2) && adm2.includes(money(exp.advance)), `${tag}: admin booking page shows the cancellation and the ${money(exp.advance)} refund`);
    await shot(a, `launch-${key}-6-admin-refunded`);

    // -- 7. customer side after the refund
    at('customer', 'refund');
    await resume(c); await settle(c);
    const view4 = await api(c, `/api/bookings/${ref}`);
    const page4 = await text(c);
    const m4 = view4.booking.money;
    okm(view4.booking.booking_status === 'cancelled' && view4.booking.payment_status === 'refunded' && m4.refunded === exp.advance && m4.net_paid === 0 && m4.collectible_due === 0 && m4.original_total === exp.total,
      `${tag}: customer record: cancelled / refunded, refunded ${money(m4.refunded)}, net paid ৳${m4.net_paid}, due ৳${m4.collectible_due}, original total ${money(m4.original_total)} kept`);
    ok(/Refunded/i.test(page4) && page4.includes(money(exp.advance)), `${tag}: customer's open tab shows ✓ Refunded ${money(exp.advance)}`, page4.replace(/\s+/g, ' ').slice(0, 300));
    const mp2 = await api(c, '/api/me/payments');
    const myRf = mp2.refunds.filter((x) => x.reference === ref);
    okm(myRf.length === 1 && myRf[0].amount === exp.advance && myRf[0].status === 'paid', `${tag}: My payments shows one refund of ${money(exp.advance)} (paid)`);
    const notes2 = (await api(c, '/api/me/notifications')).notifications.filter((n) => (n.link || '').includes(ref)).map((n) => n.title_en);
    ok(notes2.some((x) => /Refund Completed/i.test(x)) && notes2.some((x) => /Cancellation/i.test(x)), `${tag}: customer notified of the cancellation and "Refund Completed"`);
    await c.reload({ waitUntil: 'load' }); await settle(c); await wait(700);
    ok(/Refunded/i.test(await text(c)), `${tag}: after a refresh the customer still sees Refunded`);
    await shot(c, `launch-${key}-7-customer-refunded`);
    result.refund = section();

    // -- 8. reports, CSV export and dashboard reconcile
    at('admin', 'calculation');
    const rep = async (type) => api(a, `/api/admin/reports/${type}?from=${today}&to=${today}`);
    const payRep = await rep('payments'), rfRep = await rep('refunds'), bkRep = await api(a, `/api/admin/reports/bookings?from=${picked.date}&to=${picked.date}`);
    const pr = payRep.rows.filter((x) => x.for === ref), rr = rfRep.rows.filter((x) => x.for === ref), br = bkRep.rows.filter((x) => x.reference === ref);
    okm(pr.length === 1 && pr[0].amount === exp.advance && pr[0].status === 'verified' && pr[0].receipt_no === payV.receipt_no, `${tag}: Payment report: one ${money(exp.advance)} verified row, receipt ${pr[0] && pr[0].receipt_no}`);
    okm(rr.length === 1 && rr[0].amount === exp.advance && rr[0].status === 'paid', `${tag}: Refund report: one ${money(exp.advance)} paid row`);
    okm(br.length === 1 && br[0].total === exp.total && br[0].paid === 0 && br[0].due === 0 && br[0].booking_status === 'cancelled' && br[0].payment_status === 'refunded', `${tag}: Booking report: total ${br[0] && br[0].total}, paid ${br[0] && br[0].paid}, due ${br[0] && br[0].due}, cancelled/refunded`);
    const finAfter = await api(a, `/api/admin/finance/summary?from=${today}&to=${today}`);
    okm(finAfter.revenue.booking === finBefore.revenue.booking - exp.advance && finAfter.refunds === finBefore.refunds + exp.advance,
      `${tag}: Financial: booking revenue ${money(finBefore.revenue.booking)} → ${money(finAfter.revenue.booking)} (−${exp.advance} refund), refunds +${exp.advance}`);
    const csv = await a.evaluate(async (u) => (await fetch(u)).text(), `/api/admin/reports/payments?from=${today}&to=${today}&format=csv`);
    const csvLine = csv.split(/\r\n/).find((l) => l.includes(ref)) || '';
    okm(csvLine.includes(payV.receipt_no) && csvLine.split(',').includes(String(exp.advance)) && csvLine.includes('verified'), `${tag}: CSV export has the same payment line`, csvLine);
    const dash = await api(a, '/api/admin/overview');
    const fin0 = await api(a, `/api/admin/finance/summary?from=${today}&to=${today}`);
    okm(dash.kpis && dash.kpis.today_revenue === fin0.revenue.total, `${tag}: dashboard "today revenue" ${money(dash.kpis && dash.kpis.today_revenue)} = financial total ${money(fin0.revenue.total)}`);
    // no double counting anywhere: one verified payment and one paid refund for this booking
    const led = { pay: d.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE booking_id = ? AND status = 'verified'`).get(bk.id), rf: d.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM refunds WHERE booking_id = ? AND status IN ('approved','paid')`).get(bk.id) };
    okm(led.pay.n === 1 && led.rf.n === 1 && led.pay.s - led.rf.s === 0, `${tag}: ledger nets to ৳0 for this booking (payments ${led.pay.n}×${led.pay.s}, refunds ${led.rf.n}×${led.rf.s})`);
    section();

    // -- 9. another customer books the released slot
    at('customer', 'refund');
    await o.evaluate(() => NX7.go('/book.html')); await settle(o); await wait(800);
    const made = await o.evaluate(async (x) => { try { return (await NX7.api('POST', '/api/bookings', { activity: x.act, date: x.date, start_minute: x.minute, duration_minutes: x.dur, unit_code: x.unit })).booking; } catch (e) { return { error: e.status + ' ' + e.message }; } }, { act, date: picked.date, minute: picked.minute, unit: unitRow.code, dur: DUR });
    okm(made && made.reference && made.total === exp.total, `${tag}: customer B books the released ${unitRow.code} slot (${made.reference || made.error}, total ${money(made.total || 0)})`);
    result.rebook = section();
    result.calculation = calcFails === 0 ? 'PASS' : 'FAIL';
    const verdict = (r) => (!r ? 'N/A' : r.failed ? `FAIL (${r.failed}/${r.checks})` : `PASS (${r.checks})`);
    result.roles = Object.fromEntries(Object.entries(roles).map(([w, v]) => [w, Object.fromEntries(['booking', 'cancellation', 'refund', 'calculation'].map((k) => [k, verdict(v[k])]))]));
    onCheck = null;
    result.evidence.ref = ref; result.evidence.receipt = payV.receipt_no; result.evidence.method = method; result.evidence.rebooked = made && made.reference;
    await c.ctx.close(); await a.ctx.close(); await o.ctx.close();
    return result;
  }

  const results = [];
  // Mobile: 2 h of Badminton from 6 PM, crossing into the 7 PM peak rate (normal + peak segments, the general 50 % advance).
  if (DEVICES.includes('mobile')) results.push(await cycle('mobile', 0, 1, 'bkash', 4, 'badminton', 18 * 60, 2));
  // PC: 1 h of Mini Bar Football at 4 PM on the 2nd turf half (its own fixed ৳300 advance).
  if (DEVICES.includes('pc')) results.push(await cycle('pc', 2, 3, 'nagad', 5, 'mini_bar_football', 16 * 60, 1));
  await b.close(); srv.close();
  if (errs.length) { console.log('\npage errors:\n  ' + [...new Set(errs)].join('\n  ')); fails++; }
  console.log('\nRESULTS ' + JSON.stringify(results));
  for (const r of results) for (const w of ['customer', 'admin']) if (r.roles) console.log(`${w === 'customer' ? 'Customer' : 'Admin'} ${r.device}: ${['booking', 'cancellation', 'refund', 'calculation'].map((k) => `${k} ${r.roles[w][k]}`).join(' · ')}`);
  console.log(fails ? `\n${fails} check(s) failed` : '\nlaunch cycle: every check passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
