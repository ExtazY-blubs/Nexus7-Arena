const fs = require('fs'), os = require('os'), path = require('path');
// v8.25 browser checks for the owner's four reports (all on SAMPLE data, no real money):
//  1. Approve is blocked until the advance is VERIFIED, and the admin pages say how much is verified / required and why.
//  2. Admin → Booking Management → Open (and Approvals → Open) loads unpaid, paid and cancelled bookings without the
//     "Cannot read properties of undefined (reading '0')" crash, with status, total, paid, due and the right actions.
//  3. After cancelling, the original total stays as history while Due is ৳0, and refunds show in their own states.
//  4. A future tournament that staff "started" early shows Upcoming everywhere with the real reason registration is closed.
// Plus the end-to-end run: customer booking → payment verification → admin approval → customer cancellation → refund.
// Set SHOT_DIR=<folder> to save screenshots.
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-v825-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOT_DIR || '';
const shot = async (p, name, full = false) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: full }); };
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db'), time = require(R + 'src/time'), bookings = require(R + 'src/bookings'), payments = require(R + 'src/payments'), tournaments = require(R + 'src/tournaments');
  const d = db.get();
  d.prepare(`UPDATE coupons SET per_customer_limit = 100 WHERE code = 'NEXUS10'`).run();
  const owner = d.prepare(`SELECT * FROM staff WHERE username = 'sample.owner'`).get();
  const staffActor = { type: 'staff', id: owner.id };
  const custs = d.prepare(`SELECT id, mobile FROM customers WHERE is_sample = 1 ORDER BY id`).all();
  // a weekday 9+ days ahead (weekend Fri/Sat has its own rate; the live booking was the ৳600 weekday rate)
  let date = time.addDays(time.businessDate(), 9);
  while ([5, 6].includes(time.parts(time.toEpoch(date, 720)).dow)) date = time.addDays(date, 1);
  const mk = (c, h) => bookings.create({ activity: 'badminton', date, start_minute: h * 60, duration_minutes: 60, unit_code: 'badminton_court_1', coupon_code: 'NEXUS10' },
    { customerId: c.id, source: 'online', actor: { type: 'customer', id: c.id }, isSample: true });
  // Fixtures: unpaid (pending, ৳0 of ৳270), paid-pending (৳270 verified, waiting for approval), paid (approved, ৳540), cancelled (unpaid)
  const unpaid = mk(custs[0], 8), paidPending = mk(custs[1], 9), paid = mk(custs[2], 10), gone = mk(custs[3], 11);
  ok(unpaid.total_amount === 540 && unpaid.advance_amount === 270 && unpaid.discount_amount === 60, `fixture matches the live case: ৳600 − ৳60 = ৳${unpaid.total_amount}, advance ৳${unpaid.advance_amount}`);
  payments.recordFor('booking', paidPending.id, { method: 'cash', amount: 270, note: 'SAMPLE cash' }, { staff: owner });
  payments.recordFor('booking', paid.id, { method: 'cash', amount: 540, note: 'SAMPLE cash' }, { staff: owner });
  bookings.transition(paid.id, 'approved', { actor: staffActor, staffId: owner.id });
  bookings.cancelByCustomer(gone.id, { actor: { type: 'customer', id: custs[3].id }, reason: 'SAMPLE: plans changed' });
  // Tournament like the owner's: 16–24 Dec style (starts in 7 days), deadline the day before, "started" early by an older version
  const t0 = tournaments.create({ name_en: 'Sample Test Tournament 01', sport: 'football', format: 'knockout', start_date: time.addDays(time.businessDate(), 7), end_date: time.addDays(time.businessDate(), 15), registration_deadline: time.addDays(time.businessDate(), 6), max_teams: 8, team_size_min: 5, team_size_max: 8, groups_count: 1, match_minutes: 60, status: 'registration' }, { staff: owner, isSample: true });
  d.prepare(`UPDATE tournaments SET status = 'ongoing' WHERE id = ?`).run(t0.id);
  const t1 = tournaments.create({ name_en: 'Sample Cup Open', sport: 'football', format: 'knockout', start_date: time.addDays(time.businessDate(), 20), end_date: time.addDays(time.businessDate(), 22), registration_deadline: time.addDays(time.businessDate(), 18), max_teams: 8, team_size_min: 5, team_size_max: 8, groups_count: 1, match_minutes: 60, status: 'registration' }, { staff: owner, isSample: true });

  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const errs = [];
  const b = await chromium.launch();
  const ctx = async (opt, who, custMobile, lang = 'en') => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript((l) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', l); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* off */ } }, lang);
    await c.request.get(base + '/api/csrf');
    if (who === 'staff') await c.request.get(base + require(R + 'src/adminGate').pathFor('super_admin') + '/', { maxRedirects: 0 });
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'staff') await c.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': cc } });
    if (who === 'cust') await c.request.post(base + '/api/auth/login', { data: { identifier: custMobile, password: sample.password }, headers: { 'x-csrf-token': cc } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(e.message + ' @ ' + p.url()));
    p.csrf = cc;
    return p;
  };
  const viewText = (p) => p.evaluate(() => (document.querySelector('#view') || document.body).innerText.replace(/\s+/g, ' '));
  const steps = (p) => p.$$eval('[data-to]', (xs) => xs.map((x) => x.dataset.to + (x.disabled ? '(disabled)' : '')));

  // ================================================================ admin: Booking Management → Open
  const a = await ctx({ viewport: { width: 1366, height: 900 } }, 'staff');
  const openFromList = async (bk) => {
    await a.goto(base + `/admin/#/bookings?q=${encodeURIComponent(bk.reference)}`);
    await a.waitForSelector(`a.btn[href="#/bookings/${bk.id}"]`);
    await a.click(`a.btn[href="#/bookings/${bk.id}"]`);
    await a.waitForSelector('.sum-row.total'); await wait(300);
    return viewText(a);
  };
  const e0 = errs.length;
  let tx = await openFromList(unpaid);
  let st = await steps(a);
  ok(/Temporary hold|Pending/i.test(tx) && /Unpaid/.test(tx) && /Total ৳540/.test(tx) && /Paid \(verified, net of refunds\) ৳0/.test(tx) && /Due ৳540/.test(tx), 'Open (unpaid): status Temporary hold / Unpaid, Total ৳540, Paid ৳0, Due ৳540');
  ok(st.includes('approved(disabled)') && st.includes('rejected') && !st.some((s) => s.startsWith('expired')), `Open (unpaid): Approve disabled, Reject available, no system-only step [${st}]`);
  ok(/Approval blocked\. Verified ৳0 · Required ৳270 · Still needed ৳270/.test(tx), 'Open (unpaid): shows verified ৳0 / required ৳270 and why approval is blocked');
  await shot(a, '01-admin-unpaid-blocked');
  tx = await openFromList(paid);
  st = await steps(a);
  ok(/Approved/i.test(tx) && /Total ৳540/.test(tx) && /Paid \(verified, net of refunds\) ৳540/.test(tx) && /Due ৳0/.test(tx) && !st.some((s) => s.startsWith('approved')) && st.includes('cancelled'), `Open (paid): Approved, ৳540 paid, Due ৳0, actions [${st}]`);
  tx = await openFromList(gone);
  st = await steps(a);
  ok(/Cancelled/i.test(tx) && /Original total \(kept as history\) ৳540/.test(tx) && /Collectible due \(Cancelled — nothing to collect\) ৳0/.test(tx) && st.length === 0, 'Open (cancelled): Original total ৳540 kept, Collectible due ৳0, no actions');
  ok(/Released — the slot is free to book again/.test(tx) && /History/.test(tx), 'Open (cancelled): empty reservation shows a clear note, history listed');
  await shot(a, '02-admin-cancelled-detail');
  ok(errs.length === e0, `Booking Management → Open: no page errors (${errs.slice(e0).join(' | ') || 'none'})`);

  // ================================================================ admin: Approvals → Open
  const e1 = errs.length;
  await a.goto(base + '/admin/#/approvals'); await a.waitForSelector(`[data-ap="${unpaid.id}"]`); await wait(300);
  const apv = await a.evaluate(([u, pp]) => ({ uDis: document.querySelector(`[data-ap="${u}"]`).disabled, ppDis: document.querySelector(`[data-ap="${pp}"]`).disabled,
    why: (document.querySelector(`#apw${u}`) || {}).textContent || '' }), [unpaid.id, paidPending.id]);
  ok(apv.uDis && /৳0 of ৳270 verified, ৳270 still needed/.test(apv.why), `Approvals: unpaid Approve disabled with the reason ("${apv.why.slice(0, 60)}…")`);
  ok(!apv.ppDis, 'Approvals: ৳270 verified → Approve enabled');
  await shot(a, '03-admin-approvals');
  for (const bk of [unpaid, paidPending]) {
    await a.goto(base + '/admin/#/approvals'); await a.waitForSelector(`a.btn[href="#/bookings/${bk.id}"]`);
    await a.click(`a.btn[href="#/bookings/${bk.id}"]`); await a.waitForSelector('.sum-row.total'); await wait(300);
    tx = await viewText(a);
    ok(tx.includes(bk.reference) && /Total ৳540/.test(tx), `Approvals → Open ${bk === unpaid ? 'unpaid' : 'paid (waiting)'} loads (${bk.reference})`);
  }
  ok(/Advance verified: ৳270 of ৳270/.test(tx) && (await steps(a)).includes('approved'), 'Open (paid, waiting): "Advance verified ৳270 of ৳270" and Approve enabled');
  ok(errs.length === e1, `Approvals → Open: no page errors (${errs.slice(e1).join(' | ') || 'none'})`);

  // ================================================================ end-to-end on SAMPLE data (no real money)
  const E = custs[4];
  const c = await ctx(devices['Pixel 7'], 'cust', E.mobile);
  const mkR = await c.request.post(base + '/api/bookings', { data: { activity: 'badminton', date, start_minute: 12 * 60, duration_minutes: 60, unit_code: 'badminton_court_1', coupon_code: 'NEXUS10' }, headers: { 'x-csrf-token': c.csrf } });
  const ref = (await mkR.json()).booking.reference;
  const eb = bookings.byRef(ref);
  ok(mkR.status() === 201 && eb.total_amount === 540 && eb.advance_amount === 270, `E2E 1 customer booking ${ref}: ৳540, advance ৳270, ${eb.booking_status}`);
  // the customer sends a bKash TrxID (pending — it never counts until staff verify it)
  const sub = payments.submitFor('booking', eb.id, { method: 'bkash', amount: 270, trx_id: 'SMPLE2E825', sender_number: E.mobile }, { actor: { type: 'customer', id: E.id }, source: 'customer', ip: null });
  let r = await a.request.post(base + `/api/admin/bookings/${eb.id}/status`, { data: { to: 'approved' }, headers: { 'x-csrf-token': a.csrf } });
  ok(r.status() === 409, `E2E 2 approval refused while the TrxID is only submitted: "${(await r.json()).message}"`);
  // staff verify the payment on the booking page, then approve the booking (two separate steps)
  await a.goto(base + `/admin/#/bookings/${eb.id}`); await a.waitForSelector(`[data-pv="${sub.id}"][data-d="verified"]`);
  ok(await a.$eval('[data-to="approved"]', (x) => x.disabled), 'E2E 2 Approve stays disabled before verification');
  await a.click(`[data-pv="${sub.id}"][data-d="verified"]`); await a.waitForSelector('.modal-back .btn-ok'); await a.click('.modal-back .btn-ok'); await wait(1200);
  ok(d.prepare('SELECT status FROM payments WHERE id = ?').get(sub.id).status === 'verified', 'E2E 3 staff checked the TrxID and verified the payment');
  ok(bookings.byId(eb.id).paid_amount === 270 && bookings.byId(eb.id).booking_status === 'pending', 'E2E 3 verified ৳270; the booking is still pending (verification ≠ approval)');
  await a.waitForSelector('[data-to="approved"]:not([disabled])'); await shot(a, '04-admin-ready-to-approve');
  await a.click('[data-to="approved"]'); await a.waitForSelector('.modal-back .btn-primary'); await a.click('.modal-back .btn-primary'); await wait(1200);
  ok(bookings.byId(eb.id).booking_status === 'approved' && d.prepare('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?').get(eb.id).n === 1, 'E2E 4 admin approval → Approved, one voucher');
  // customer cancels (9 days ahead: outside the 72-hour window → refund request)
  await c.goto(base + `/booking.html?ref=${encodeURIComponent(ref)}`); await c.waitForSelector('#cancelBtn');
  await c.click('#cancelBtn'); await c.waitForSelector('.modal-back .btn-danger'); await c.click('.modal-back .btn-danger'); await wait(1500);
  await c.reload(); await c.waitForSelector('.cx-state'); await wait(400);
  tx = await c.evaluate(() => document.querySelector('#box').innerText.replace(/\s+/g, ' '));
  ok(/Original total \(kept as history\) ৳540/.test(tx) && /Due now ৳0/.test(tx) && /Refund after the venue confirms ৳270/.test(tx), 'E2E 5 customer cancellation: original ৳540 kept, Due now ৳0, refund ৳270 waits for the venue');
  await shot(c, '05-customer-cancel-requested', true);
  const cx = d.prepare('SELECT id FROM booking_cancellations WHERE booking_id = ?').get(eb.id).id;
  for (const step of ['confirm', 'refunded']) {
    r = await a.request.post(base + `/api/admin/cancellations/${cx}/${step}`, { data: {}, headers: { 'x-csrf-token': a.csrf } });
    ok(r.status() === 200, `E2E 6 staff ${step === 'confirm' ? 'Confirm Cancellation (refund approved)' : 'Refund Completed (refund paid)'}`);
  }
  r = await a.request.post(base + `/api/admin/cancellations/${cx}/refunded`, { data: {}, headers: { 'x-csrf-token': a.csrf } });
  ok(r.status() === 409 && d.prepare('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?').get(eb.id).n === 1, 'E2E 6 a second Refund Completed is refused; one refund row');
  await c.reload(); await c.waitForSelector('.cx-state'); await wait(400);
  tx = await c.evaluate(() => document.querySelector('#box').innerText.replace(/\s+/g, ' '));
  ok(/Refunded \(money returned\) ৳270/.test(tx) && /Due now ৳0/.test(tx) && /Original total \(kept as history\) ৳540/.test(tx), 'E2E 7 customer sees Refunded ৳270, Due now ৳0, original ৳540');
  await shot(c, '06-customer-refunded', true);
  const cb = await ctx(devices['Pixel 7'], 'cust', E.mobile, 'bn');
  await cb.goto(base + `/booking.html?ref=${encodeURIComponent(ref)}`); await cb.waitForSelector('.cx-state'); await wait(400);
  tx = await cb.evaluate(() => document.querySelector('#box').innerText.replace(/\s+/g, ' '));
  ok(/মূল মোট \(রেকর্ড হিসেবে রাখা\)/.test(tx) && /এখন বাকি/.test(tx) && /ফেরত দেওয়া হয়েছে/.test(tx), 'E2E 7 the same in বাংলা');
  await shot(cb, '07-customer-refunded-bn', true); await cb.context().close();
  const rb = await c.request.post(base + '/api/bookings', { data: { activity: 'badminton', date, start_minute: 11 * 60, duration_minutes: 60, unit_code: 'badminton_court_1' }, headers: { 'x-csrf-token': c.csrf } });
  ok(rb.status() === 201, 'the cancelled unpaid slot (11:00) can be booked again');
  await c.context().close();

  // ================================================================ tournaments
  const e2 = errs.length;
  const v = await ctx({ viewport: { width: 1366, height: 900 } }, '');
  await v.goto(base + '/'); await v.waitForSelector('#tourList a'); await wait(600);
  const home = await v.evaluate((code) => { const x = document.querySelector(`#tourList a[href*="${code}"]`); return x ? x.innerText : ''; }, t0.code);
  ok(/Upcoming/.test(home) && !/Ongoing/.test(home), `homepage: started-early tournament shows Upcoming (not Ongoing)`);
  await v.goto(base + '/tournaments.html'); await v.waitForSelector('#list a'); await wait(600);
  const card = await v.evaluate((code) => { const x = document.querySelector(`#list a[href*="${code}"]`); return x ? x.innerText.replace(/\s+/g, ' ') : ''; }, t0.code);
  ok(/Upcoming/.test(card) && /Registration (is )?closed/i.test(card) && /The venue has closed registration\./.test(card), `list (Open & running tab): Upcoming, registration closed with the reason`);
  const card1 = await v.evaluate((code) => { const x = document.querySelector(`#list a[href*="${code}"]`); return x ? x.innerText.replace(/\s+/g, ' ') : ''; }, t1.code);
  ok(/Upcoming/.test(card1) && /Register/i.test(card1), 'list: an open future tournament shows Upcoming with Register Now');
  await shot(v, '08-tournaments-list');
  await v.goto(base + `/tournament.html?code=${t0.code}&tab=register`); await v.waitForSelector('.tr-reg'); await wait(800);
  const det = await v.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  ok(/Upcoming/.test(det) && /The venue has closed registration\./.test(det) && !/Ongoing/.test(det.split('Registration')[0]), 'detail + Register tab: Upcoming, reason "The venue has closed registration."');
  await shot(v, '09-tournament-register-tab');
  const vb = await ctx({ viewport: { width: 1366, height: 900 } }, '', null, 'bn');
  await vb.goto(base + `/tournament.html?code=${t0.code}&tab=register`); await vb.waitForSelector('.tr-reg'); await wait(800);
  const bnTx = await vb.evaluate(() => document.body.innerText);
  ok(/আসন্ন/.test(bnTx) && /ভেন্যু নিবন্ধন বন্ধ করেছে/.test(bnTx) && !/চলমান/.test(bnTx.split('ভেন্যু')[0]), 'detail in বাংলা: আসন্ন + reason (not চলমান)');
  await shot(vb, '09b-tournament-register-tab-bn'); await vb.context().close();
  await v.context().close();
  await a.goto(base + `/admin/#/tournaments/${t1.id}`); await a.waitForSelector('#regClose'); await wait(300);
  ok(!(await a.$('[data-st="ongoing"]')), 'admin: no "Start tournament" before the first day; "Close registration" offered instead');
  await a.goto(base + `/admin/#/tournaments/${t0.id}`); await a.waitForSelector('.note.warn'); await wait(300);
  ok(/Started before its first day/.test(await viewText(a)), 'admin: an early-started tournament explains players see Upcoming with registration closed');
  await shot(a, '10-admin-tournament');
  ok(errs.length === e2, `tournament pages: no page errors (${errs.slice(e2).join(' | ') || 'none'})`);

  ok(errs.length === 0, `no page errors overall (${errs.join(' | ') || 'none'})`);
  await b.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
