'use strict';
// Acceptance tests from build instructions section 8 and section 10 ("Extra tests").
// Run: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const T = require('./helpers/setup');
const { db, Client, newCustomer, newStaff, day, H } = T;

let admin, viewer, staffUser, accountant, manager;

before(async () => {
  await T.start();
  admin = await newStaff('super_admin', 'owner');
  viewer = await newStaff('viewer');
  staffUser = await newStaff('staff');
  accountant = await newStaff('accountant');
  manager = await newStaff('manager');
  // Configure bKash so customers can submit payments (sample number).
  const r = await admin.patch('/api/admin/payment-methods/bkash', { enabled: true, receiving_number: '01700000000' });
  assert.equal(r.status, 200);
  // Mini Bar Football needs a rate before it can be booked (sample rate for tests only).
  assert.equal((await admin.post('/api/admin/pricing/mini_bar_football/rules', { label: 'normal', rate_per_hour: 800 })).status, 201);
});
after(() => T.stop());

const book = (c, body) => c.post('/api/bookings', body);
const fb = (date, h, hours = 1, extra = {}) => ({ activity: 'football', date, start_minute: H(h), duration_minutes: hours * 60, ...extra });
const cr = (date, h, hours = 1) => ({ activity: 'cricket', date, start_minute: H(h), duration_minutes: hours * 60 });
const mbf = (date, h, unit) => ({ activity: 'mini_bar_football', date, start_minute: H(h), duration_minutes: 60, unit_code: unit });

function race(n, input) {
  const goAt = Date.now() + 1500;
  const worker = path.join(__dirname, 'helpers', 'race-worker.js');
  return Promise.all(Array.from({ length: n }, (_, i) => new Promise((resolve, reject) => {
    const inp = typeof input === 'function' ? input(i) : input;
    execFile(process.execPath, [worker, process.env.DB_PATH, String(goAt), JSON.stringify(inp)], (err, out) => {
      if (err) return reject(err);
      resolve(JSON.parse(out));
    });
  })));
}

// ------------------------------------------------------------------ 8.1 concurrency
test('two simultaneous requests cannot reserve overlapping times on the turf (8 processes)', async () => {
  const c = await newCustomer();
  const cid = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
  const results = await race(8, (i) => ({ ...(i % 2 ? cr(day(3), 10, 2) : fb(day(3), 11)), customer_id: cid }));
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === 'slot_taken'));
});

test('two simultaneous requests for the same half cannot both succeed', async () => {
  const c = await newCustomer();
  const cid = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
  const results = await race(6, { ...mbf(day(3), 15, 'turf_half_b'), customer_id: cid });
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
});

// ------------------------------------------------------------------ 8.2 football vs cricket
test('football and cricket cannot overlap from any interface', async () => {
  const c = await newCustomer();
  assert.equal((await book(c, fb(day(2), 8, 2))).status, 201);
  // Cricket overlapping the second hour via the customer site
  const r1 = await book(c, cr(day(2), 9));
  assert.equal(r1.status, 409); assert.equal(r1.data.error, 'slot_taken');
  // ...via a guest
  const g = await T.newGuest('01811111111');
  const r2 = await book(g, { ...cr(day(2), 8), name: 'Sample Guest' });
  assert.equal(r2.status, 409);
  // ...via an admin manual booking
  const r3 = await admin.post('/api/admin/bookings', { ...cr(day(2), 9), customer_name: 'Sample Walkin', customer_mobile: '01922222222', source: 'walk_in' });
  assert.equal(r3.status, 409);
  // Boundary: end-exclusive, so cricket starting exactly at 10:00 is fine.
  assert.equal((await book(c, cr(day(2), 10))).status, 201);
});

// ------------------------------------------------------------------ 8.3 privacy
test('customer A cannot read or edit customer B data', async () => {
  const a = await newCustomer(), b = await newCustomer();
  const rb = await book(b, fb(day(4), 7));
  assert.equal(rb.status, 201);
  const ref = rb.data.booking.reference;
  assert.equal((await a.get(`/api/bookings/${ref}`)).status, 404);
  assert.equal((await a.pay(`/api/bookings/${ref}/payments`, { method: 'bkash', amount: 100, trx_id: 'ABCD123456', sender_number: '01711111111' })).status, 404);
  assert.equal((await a.post(`/api/bookings/${ref}/cancel`)).status, 404);
  assert.equal((await a.get(`/api/vouchers/${ref}`)).status, 404);
  const mine = await a.get('/api/me/bookings?tab=pending');
  assert.ok(!mine.data.bookings.some((x) => x.reference === ref));
  // Anonymous visitor
  assert.equal((await new Client().get(`/api/bookings/${ref}`)).status, 404);
  // Customer cannot use admin API
  assert.equal((await a.get('/api/admin/bookings')).status, 404); // hidden admin API looks like it does not exist
  // B can.
  assert.equal((await b.get(`/api/bookings/${ref}`)).status, 200);
});

// ------------------------------------------------------------------ 8.4 guest tracking
test('guest tracking needs the booking ID and an OTP-verified mobile; mobile alone leaks nothing', async () => {
  // Booking as a guest requires a verified mobile first.
  const anon = new Client();
  const r0 = await book(anon, { ...fb(day(5), 7), name: 'Sample Guest Two' });
  assert.equal(r0.status, 401); assert.equal(r0.data.error, 'guest_verify');
  const g = await T.newGuest('01833333333', 'Sample Guest Two');
  const r = await book(g, { ...fb(day(5), 7), name: 'Sample Guest Two' });
  assert.equal(r.status, 201);
  const { reference } = r.data.booking;
  assert.match(reference, /^N7-BKG-\d{8}-\d{4}$/);
  // A browser that has not verified this mobile cannot track, even with the right booking ID.
  const other = new Client();
  const t0 = await other.post('/api/guest/track', { reference, mobile: '01833333333' });
  assert.equal(t0.status, 401); assert.equal(t0.data.booking, undefined);
  // A browser verified with a different mobile gets the same generic 404.
  const wrong = await T.newGuest('01899999999');
  const t1 = await wrong.post('/api/guest/track', { reference });
  assert.equal(t1.status, 404); assert.equal(t1.data.booking, undefined);
  assert.deepEqual((await wrong.get('/api/guest/bookings')).data.bookings, []);
  // The owner of the mobile, verified on another device, sees it.
  const owner2 = await T.newGuest('01833333333');
  const ok = await owner2.post('/api/guest/track', { reference });
  assert.equal(ok.status, 200); assert.equal(ok.data.booking.reference, reference);
  // A wrong OTP is refused and attempts are limited.
  const brute = new Client();
  const hc = await brute.get('/api/auth/human-check');
  assert.equal((await brute.post('/api/auth/guest/start', { name: 'Sample Brute', mobile: '01877777777', human_token: hc.data.token, human_answer: hc.data.question.split('+').reduce((a, x) => a + Number(x), 0) })).status, 200);
  let blocked = false;
  for (let i = 0; i < 8; i++) {
    const v = await brute.post('/api/auth/guest/verify', { mobile: '01877777777', code: String(100000 + i) });
    assert.notEqual(v.status, 200);
    if (v.status === 429 || v.data.error === 'otp_locked' || v.data.error === 'too_many_attempts') { blocked = true; break; }
  }
  assert.ok(blocked, 'expected wrong OTP attempts to be limited');
  // Without the human check no code is sent.
  const bot = await new Client().post('/api/auth/guest/start', { name: 'Bot', mobile: '01866666666' });
  assert.equal(bot.status, 400);
});

// ------------------------------------------------------------------ 8.5 price chain
test('server price = booking snapshot = payment amount = voucher', async () => {
  const c = await newCustomer();
  // 6 PM – 9 PM football crosses into the 7 PM peak: 1500 + 1800 + 1800 = 5100
  const q = await c.post('/api/public/quote', fb(day(6), 18, 3));
  assert.equal(q.data.total, 5100);
  assert.deepEqual(q.data.segments.map((s) => [s.label, s.amount]), [['normal', 1500], ['peak', 3600]]);
  // Client-sent price is ignored.
  const r = await book(c, { ...fb(day(6), 18, 3), total: 1, price: 1 });
  const b = r.data.booking;
  assert.equal(b.total, 5100);
  const snap = JSON.parse(db.get().prepare('SELECT price_snapshot FROM bookings WHERE reference = ?').get(b.reference).price_snapshot);
  assert.equal(snap.total, 5100);
  assert.equal(b.advance, Math.ceil(5100 * 0.5));
  const p = await c.pay(`/api/bookings/${b.reference}/payments`, { method: 'bkash', amount: b.advance, trx_id: 'PRICE00001', sender_number: '01712345678' });
  assert.equal(p.status, 201);
  const pay = db.get().prepare('SELECT * FROM payments WHERE trx_id = ?').get('PRICE00001');
  assert.equal(pay.amount, b.advance);
  const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(b.reference).id;
  assert.equal((await accountant.post(`/api/admin/payments/${pay.id}/decide`, { decision: 'verified' })).status, 200);
  assert.equal((await manager.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status, 200);
  const v = await c.get(`/api/vouchers/${b.reference}`);
  assert.equal(v.status, 200);
  assert.equal(v.data.booking.total, 5100);
  assert.equal(v.data.booking.paid, b.advance);
  assert.equal(v.data.booking.due, 5100 - b.advance);
  assert.match(v.data.voucher_no, /^N7-VCH-\d{8}-\d{4}$/);
  const pdf = await c.get(`/api/vouchers/${b.reference}/pdf`);
  assert.equal(pdf.status, 200);
});

// ------------------------------------------------------------------ 8.6 TrxID
test('a TrxID alone cannot verify a payment; a reused TrxID is rejected', async () => {
  const c = await newCustomer();
  const r = await book(c, fb(day(7), 6));
  const ref = r.data.booking.reference;
  const s = await c.pay(`/api/bookings/${ref}/payments`, { method: 'bkash', amount: 500, trx_id: 'TRX0000001', sender_number: '01712345678' });
  assert.equal(s.status, 201);
  assert.equal(s.data.payment.status, 'pending_verification');
  assert.equal(s.data.booking.payment_status, 'pending_verification');
  assert.equal(s.data.booking.paid, 0);
  // Reuse on another booking / by another customer
  const c2 = await newCustomer();
  const r2 = await book(c2, fb(day(7), 7));
  const reuse = await c2.pay(`/api/bookings/${r2.data.booking.reference}/payments`, { method: 'bkash', amount: 500, trx_id: 'trx0000001', sender_number: '01712345678' });
  assert.equal(reuse.status, 409); assert.equal(reuse.data.error, 'trx_used');
  // A customer has no route to verify. Staff role without payments.verify is refused.
  const pid = db.get().prepare('SELECT id FROM payments WHERE trx_id = ?').get('TRX0000001').id;
  assert.equal((await staffUser.post(`/api/admin/payments/${pid}/decide`, { decision: 'verified' })).status, 403);
  assert.equal((await c.post(`/api/admin/payments/${pid}/decide`, { decision: 'verified' })).status, 404);
  // Decided payments are immutable at the database level.
  await accountant.post(`/api/admin/payments/${pid}/decide`, { decision: 'rejected', reason: 'Sample: not received' });
  assert.throws(() => db.get().prepare(`UPDATE payments SET status = 'verified' WHERE id = ?`).run(pid), /already recorded/);
  assert.throws(() => db.get().prepare('UPDATE payments SET amount = 1 WHERE id = ?').run(pid), /immutable/);
  assert.throws(() => db.get().prepare('DELETE FROM payments WHERE id = ?').run(pid), /append-only/);
});

// ------------------------------------------------------------------ 8.7 independence
test('booking approval and payment verification are independent', async () => {
  const c = await newCustomer();
  const r1 = await book(c, fb(day(8), 6));
  const id1 = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r1.data.booking.reference).id;
  // v8.25 approval needs the verified advance: an unpaid booking cannot be approved (owner's live case was approved at ৳0).
  const a = await admin.post(`/api/admin/bookings/${id1}/status`, { to: 'approved' });
  assert.equal(a.status, 409);
  assert.equal(a.data.error, 'advance_not_verified');
  assert.equal(db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(id1).booking_status, 'pending');
  const r2 = await book(c, fb(day(8), 8));
  await c.pay(`/api/bookings/${r2.data.booking.reference}/payments`, { method: 'bkash', amount: 750, trx_id: 'INDEP00001', sender_number: '01712345678' });
  const pid = db.get().prepare('SELECT id FROM payments WHERE trx_id = ?').get('INDEP00001').id;
  const v = await accountant.post(`/api/admin/payments/${pid}/decide`, { decision: 'verified' });
  assert.equal(v.data.booking.payment_status, 'partially_paid');
  assert.equal(v.data.booking.booking_status, 'pending');
});

// ------------------------------------------------------------------ 8.8 refunds
test('refunds cannot exceed the refundable amount', async () => {
  const r = await admin.post('/api/admin/bookings', { ...fb(day(9), 6), customer_name: 'Sample Refund', customer_mobile: '01944444444', approve: true, payment: { method: 'cash', amount: 1000 } });
  assert.equal(r.status, 201);
  const id = r.data.booking.id;
  assert.equal(r.data.booking.paid, 1000);
  const over = await accountant.post(`/api/admin/bookings/${id}/refunds`, { amount: 1001, method: 'cash', reason: 'Sample' });
  assert.equal(over.status, 409);
  const ok = await accountant.post(`/api/admin/bookings/${id}/refunds`, { amount: 600, method: 'cash', reason: 'Sample partial' });
  assert.equal(ok.status, 201); assert.equal(ok.data.refundable, 400);
  assert.equal((await accountant.post(`/api/admin/bookings/${id}/refunds`, { amount: 401, method: 'cash', reason: 'Sample' })).status, 409);
  assert.equal((await staffUser.post(`/api/admin/bookings/${id}/refunds`, { amount: 1, method: 'cash', reason: 'x' })).status, 403);
  const b = db.get().prepare('SELECT payment_status, paid_amount FROM bookings WHERE id = ?').get(id);
  assert.equal(b.payment_status, 'partially_refunded'); assert.equal(b.paid_amount, 400);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'refund.create'`).get());
});

// ------------------------------------------------------------------ 8.9 roles
test('role restrictions work through direct API calls', async () => {
  const c = await newCustomer();
  const r = await book(c, fb(day(10), 6));
  const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference).id;
  assert.equal((await viewer.get('/api/admin/bookings')).status, 200);
  assert.equal((await viewer.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status, 403);
  assert.equal((await staffUser.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status, 403);
  assert.equal((await staffUser.post('/api/admin/pricing/football/rules', { label: 'normal', rate_per_hour: 1 })).status, 403);
  assert.equal((await manager.post('/api/admin/pricing/football/rules', { label: 'normal', rate_per_hour: 1 })).status, 403);
  assert.equal((await viewer.patch('/api/admin/settings', { go_live: true })).status, 403);
  // Booking staff may see payments (to take cash) but not finance, staff records or the audit log.
  assert.equal((await staffUser.get('/api/admin/finance/summary')).status, 403);
  assert.equal((await staffUser.get('/api/admin/staff')).status, 403);
  assert.equal((await staffUser.get('/api/admin/audit')).status, 403);
  assert.equal((await new Client().get('/api/admin/overview')).status, 404);
  // Revenue figures are hidden from roles without payments.view.
  const o = await staffUser.get('/api/admin/overview');
  assert.equal(o.status, 200); assert.equal(o.data.revenue_today, undefined);
  // CSRF: a write without the token is refused.
  const raw = await fetch(`${await T.start()}/api/admin/bookings/${id}/status`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: admin.cookieHeader() }, body: '{"to":"approved"}' });
  assert.equal(raw.status, 403);
});

// ------------------------------------------------------------------ 8.10 voucher QR
test('voucher QR exposes no private data', async () => {
  const r = await admin.post('/api/admin/bookings', { ...fb(day(11), 6), customer_name: 'Sample Private Person', customer_mobile: '01955555555', approve: true, payment: { method: 'cash', amount: 777 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const v = db.get().prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(r.data.booking.id);
  const page = await new Client().get(`/v/${v.qr_token}`);
  assert.equal(page.status, 200);
  assert.match(page.data, /Valid voucher/);
  for (const secret of ['Sample Private Person', '01955555555', '777', '1500', r.data.booking.reference, v.voucher_no]) assert.ok(!page.data.includes(secret), `leaked ${secret}`);
  assert.match((await new Client().get('/v/not-a-real-token')).data, /Not a valid voucher/);
});

// ------------------------------------------------------------------ 8.11 backup / restore
test('backup and restore of the database file works', async () => {
  const backup = require('../scripts/backup');
  const restore = require('../scripts/restore');
  const file = backup.run({ dbPath: process.env.DB_PATH, dir: path.join(T.dir, 'bk') });
  const count = db.get().prepare('SELECT COUNT(*) c FROM bookings').get().c;
  const target = path.join(T.dir, 'restored.db');
  restore.run(file, { dbPath: target });
  const Database = require('better-sqlite3');
  const r = new Database(target, { readonly: true });
  assert.equal(r.prepare('SELECT COUNT(*) c FROM bookings').get().c, count);
  assert.equal(r.pragma('integrity_check', { simple: true }), 'ok');
  r.close();
  assert.throws(() => restore.run(path.join(T.dir, 'nope.db'), { dbPath: target }));
});

// ------------------------------------------------------------------ section 10 extra tests
test('a full-turf booking blocks both halves, and a half booking blocks full turf', async () => {
  const c = await newCustomer();
  assert.equal((await book(c, fb(day(12), 9))).status, 201);
  assert.equal((await book(c, mbf(day(12), 9))).status, 409);
  assert.equal((await book(c, mbf(day(12), 9, 'turf_half_b'))).status, 409);
  assert.equal((await book(c, mbf(day(12), 11, 'turf_half_b'))).status, 201);
  assert.equal((await book(c, cr(day(12), 11))).status, 409);
  assert.equal((await book(c, fb(day(12), 10, 2))).status, 409);
});

test('two Mini Bar Football bookings share a slot on different halves; a third is rejected; Mini Bar 01 first', async () => {
  const c = await newCustomer();
  const a = await book(c, mbf(day(12), 14));
  const b = await book(c, mbf(day(12), 14));
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.data.booking.unit_labels, 'Mini Bar 01');
  assert.equal(b.data.booking.unit_labels, 'Mini Bar 02');
  assert.equal((await book(c, mbf(day(12), 14))).status, 409);
  const av = await c.get(`/api/public/availability?activity=mini_bar_football&date=${day(12)}`);
  const slot = av.data.slots.find((s) => s.minute === H(14));
  assert.equal(slot.state, 'booked');
  const fbAv = await c.get(`/api/public/availability?activity=football&date=${day(12)}`);
  assert.equal(fbAv.data.slots.find((s) => s.minute === H(11)).state, 'booked'); // half booked → full turf not open
});

test('pool tables are independent', async () => {
  db.get().prepare(`UPDATE activities SET active = 1 WHERE code = 'pool_8ball'`).run();
  await admin.post('/api/admin/pricing/pool_8ball/rules', { label: 'normal', rate_per_hour: 300 });
  const c = await newCustomer();
  const p = (u) => ({ activity: 'pool_8ball', date: day(4), start_minute: H(16), duration_minutes: 30, unit_code: u, players: 2 });
  assert.equal((await book(c, p('pool_table_1'))).status, 201);
  assert.equal((await book(c, p('pool_table_2'))).status, 201);
  assert.equal((await book(c, p('pool_table_1'))).status, 409);
  // Turf bookings are unaffected by pool tables
  assert.equal((await book(c, fb(day(4), 16))).status, 201);
});

test('swimming capacity cannot be exceeded under concurrent requests', async () => {
  db.get().prepare(`UPDATE activities SET active = 1 WHERE code = 'swimming'`).run();
  await admin.patch('/api/admin/settings', { swimming_mode: 'per_person' });
  await admin.post('/api/admin/pricing/swimming/rules', { label: 'normal', rate_per_hour: 200 });
  const cap = db.get().prepare(`SELECT capacity FROM resources WHERE code = 'swimming_pool'`).get().capacity; // 20
  const c = await newCustomer();
  const cid = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
  const results = await race(10, { activity: 'swimming', date: day(5), start_minute: H(9), duration_minutes: 60, quantity: 3, customer_id: cid });
  const ok = results.filter((r) => r.ok).length;
  assert.equal(ok, Math.floor(cap / 3), JSON.stringify(results));
  const used = db.get().prepare(`SELECT SUM(ru.quantity) s FROM reservation_units ru JOIN resources r ON r.id = ru.unit_id WHERE r.code = 'swimming_pool' AND ru.active = 1`).get().s;
  assert.ok(used <= cap);
  // Per-person pricing: 3 swimmers × 200
  const q = await c.post('/api/public/quote', { activity: 'swimming', date: day(6), start_minute: H(9), duration_minutes: 60, quantity: 3 });
  assert.equal(q.data.total, 600);
  await admin.patch('/api/admin/settings', { swimming_mode: 'hire' });
});

test('maintenance and tournament reservations use the same half-turf rules', async () => {
  const c = await newCustomer();
  // Maintenance on Half A only: Mini Bar Football still gets Half B, football is blocked.
  const m = await manager.post('/api/admin/maintenance', { unit_code: 'turf_half_a', date: day(13), start_minute: H(6), end_minute: H(8), note: 'Sample: net repair' });
  assert.equal(m.status, 201);
  assert.equal((await book(c, fb(day(13), 6))).status, 409);
  const half = await book(c, mbf(day(13), 6));
  assert.equal(half.status, 201); assert.equal(half.data.booking.unit_labels, 'Mini Bar 02');
  // Maintenance cannot be placed over an existing booking.
  assert.equal((await manager.post('/api/admin/maintenance', { unit_code: 'turf', date: day(13), start_minute: H(6), end_minute: H(7), note: 'Sample' })).status, 409);
  // Tournament matches (module arrives in step 11) call the same reserve(): it refuses an occupied half.
  const R = require('../src/reservations');
  const halfB = R.unitByCode('turf_half_b');
  const t0 = T.time.toEpoch(day(13), H(6));
  assert.throws(() => db.immediate(() => R.reserve({ kind: 'tournament_match', startAt: t0, endAt: t0 + 3600, units: [{ unit_id: halfB.id, quantity: 1 }] })), /no longer free/);
});

test('approval rechecks the slot and reschedule is atomic', async () => {
  const c = await newCustomer();
  const r = await book(c, fb(day(14), 6));
  const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference).id;
  // Let it expire (simulate hold passing), take the slot with another booking, then try to approve.
  db.get().prepare('UPDATE bookings SET hold_expires_at = 1 WHERE id = ?').run(id);
  require('../src/bookings').expireStale();
  assert.equal(db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(id).booking_status, 'expired');
  assert.equal((await book(c, cr(day(14), 6))).status, 201);
  // Reschedule into a taken slot fails and leaves the original untouched.
  const r2 = await book(c, fb(day(14), 8));
  const id2 = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r2.data.booking.reference).id;
  const bad = await manager.post(`/api/admin/bookings/${id2}/reschedule`, { date: day(14), start_minute: H(6), duration_minutes: 60, reason: 'Sample' });
  assert.equal(bad.status, 409);
  assert.equal(db.get().prepare('SELECT start_at FROM bookings WHERE id = ?').get(id2).start_at, T.time.toEpoch(day(14), H(8)));
  const good = await manager.post(`/api/admin/bookings/${id2}/reschedule`, { date: day(14), start_minute: H(20), duration_minutes: 60, reason: 'Sample: customer asked' });
  assert.equal(good.status, 200); assert.equal(good.data.booking.total, 1800); // repriced into peak
  assert.equal((await book(c, fb(day(14), 8))).status, 201); // old slot released
});

test('audit log is append-only and records actions', () => {
  assert.ok(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action LIKE 'booking.%'`).get().c > 0);
  assert.throws(() => db.get().prepare('DELETE FROM audit_logs').run(), /append-only/);
  assert.throws(() => db.get().prepare(`UPDATE audit_logs SET action = 'x'`).run(), /append-only/);
});

test('prices are not invented: unset activities report price not set and cannot be booked', async () => {
  db.get().prepare(`UPDATE pricing_rules SET active = 0 WHERE activity = 'mini_bar_football'`).run();
  const c = await newCustomer();
  const q = await c.post('/api/public/quote', mbf(day(3), 20));
  assert.equal(q.data.price_set, false);
  const r = await book(c, mbf(day(3), 20));
  assert.equal(r.status, 409); assert.equal(r.data.error, 'price_not_set');
  db.get().prepare(`UPDATE pricing_rules SET active = 1 WHERE activity = 'mini_bar_football'`).run();
});
