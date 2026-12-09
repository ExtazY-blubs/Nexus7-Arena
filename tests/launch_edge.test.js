'use strict';
// Launch check (v8.26.2): edge cases of the booking → payment → approval → cancellation → refund cycle. Every amount is
// recomputed HERE from the stored pricing rules, discounts and advance setting (an independent model, not the server's
// pricing code) and compared with the quote, the stored booking, the customer view, the admin view and the reports.
// SAMPLE data on a local test server only: no real money, no real customers.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H, time } = T;
const bookings = require('../src/bookings');

let owner, admin;
const D = () => db.get();
const row = (id) => D().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
const idOf = (ref) => D().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id;
const n = (sql, ...a) => D().prepare(sql).get(...a).n;

// ---------------------------------------------------------------- independent model (Asia/Dhaka = UTC+6, no DST)
const OFF = 6 * 3600;
const local = (epoch) => { const x = new Date((epoch + OFF) * 1000); return { date: x.toISOString().slice(0, 10), minute: x.getUTCHours() * 60 + x.getUTCMinutes(), dow: x.getUTCDay() }; };
const epochOf = (date, minute) => Date.parse(date + 'T00:00:00Z') / 1000 + minute * 60 - OFF;
/** The business day runs 06:00–06:00 Dhaka, i.e. 00:00–24:00 UTC. */
const businessDay = (epoch) => new Date(epoch * 1000).toISOString().slice(0, 10);
function model(activity, date, start, dur, { unitId = null, coupon = null } = {}) {
  const rules = D().prepare('SELECT * FROM pricing_rules WHERE activity = ? AND active = 1').all(activity).sort((a, b) => (b.priority - a.priority) || (b.id - a.id));
  const holidays = new Set(D().prepare('SELECT date FROM holidays').all().map((r) => r.date));
  const s = epochOf(date, start), segs = [];
  for (let t = s; t < s + dur * 60; t += 60) {
    const p = local(t);
    const r = rules.find((x) => (!x.unit_id || x.unit_id === unitId) && (!x.valid_from || p.date >= x.valid_from) && (!x.valid_to || p.date <= x.valid_to)
      && (x.days_mask & (1 << p.dow)) && (!x.holiday_only || holidays.has(p.date))
      && (x.start_minute <= x.end_minute ? p.minute >= x.start_minute && p.minute < x.end_minute : p.minute >= x.start_minute || p.minute < x.end_minute));
    if (!r) return null;
    const last = segs[segs.length - 1];
    if (last && last.id === r.id) last.min++; else segs.push({ id: r.id, rate: r.rate_per_hour, min: 1 });
  }
  const subtotal = segs.reduce((a, x) => a + Math.ceil((x.rate * x.min) / 60), 0);
  const off = (d, base) => Math.max(0, Math.min(base, Math.min(d.value_type === 'percent' ? Math.floor((base * Math.min(100, d.value)) / 100) : d.value, d.max_discount || Infinity)));
  let rest = subtotal;
  const autos = D().prepare(`SELECT * FROM discounts WHERE active = 1 AND kind NOT IN ('tournament','loyalty_reward','customer')`).all()
    .filter((x) => (!x.valid_from || date >= x.valid_from) && (!x.valid_to || date <= x.valid_to) && (!x.activity || x.activity === activity) && subtotal >= x.min_amount);
  const best = autos.reduce((m, x) => Math.max(m, off(x, rest)), 0); rest -= best;
  if (coupon) { const c = D().prepare('SELECT * FROM coupons WHERE code = ?').get(coupon); rest -= off(c, rest); }
  const total = rest;
  const act = D().prepare('SELECT advance_amount FROM activities WHERE code = ?').get(activity);
  const st = Object.fromEntries(D().prepare(`SELECT key, value FROM settings WHERE key IN ('advance_type','advance_value')`).all().map((x) => [x.key, JSON.parse(x.value)]));
  const advance = act.advance_amount != null ? Math.min(total, act.advance_amount)
    : (st.advance_type || 'percent') === 'fixed' ? Math.min(total, +st.advance_value) : Math.min(total, Math.ceil((total * (st.advance_value ?? 50)) / 100));
  return { subtotal, discount: subtotal - total, total, advance, due: total - advance, segs: segs.map((x) => `${x.min}m@${x.rate}`).join('+') };
}

// ---------------------------------------------------------------- helpers
const COURT = 'badminton_court_1';
const courtId = () => D().prepare('SELECT id FROM resources WHERE code = ?').get(COURT).id;
const book = (c, date, start, dur = 60, extra = {}) => c.post('/api/bookings', { activity: 'badminton', date, start_minute: start, duration_minutes: dur, unit_code: COURT, ...extra });
async function booked(c, date, start, dur = 60, extra = {}) {
  const r = await book(c, date, start, dur, extra);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ref: r.data.booking.reference, id: idOf(r.data.booking.reference), c };
}
let trxN = 0;
const trx = () => `LQA${String(Date.now()).slice(-5)}${String(++trxN).padStart(2, '0')}`; // 10 characters (bKash length)
async function payOnline(c, ref, amount, extra = {}) {
  const t = extra.trx_id || trx();
  const r = await c.pay(`/api/bookings/${ref}/payments`, { method: 'bkash', amount, trx_id: t, sender_number: '01712345678', ...extra }, undefined, extra.key ? { key: extra.key } : {});
  return { r, trx: t, pay: D().prepare('SELECT * FROM payments WHERE trx_id = ? ORDER BY id DESC').get(t) };
}
const decide = (pid, decision, reason) => owner.post(`/api/admin/payments/${pid}/decide`, { decision, reason });
async function verifiedAdvance(c, ref) {
  const id = idOf(ref);
  const p = await payOnline(c, ref, row(id).advance_amount);
  assert.equal(p.r.status, 201, JSON.stringify(p.r.data));
  assert.equal((await decide(p.pay.id, 'verified')).status, 200);
  return p.pay.id;
}
const approve = (id) => owner.post(`/api/admin/bookings/${id}/status`, { to: 'approved' });
const avail = async (date, start) => {
  const a = (await owner.get(`/api/public/availability?activity=badminton&date=${date}`)).data;
  const s = a.slots.find((x) => x.minute === start);
  return s && s.units.find((u) => u.code === COURT).free;
};
const money = (c, ref) => c.get(`/api/bookings/${ref}`).then((r) => r.data.booking.money);
const evidence = (label, inputs, exp, act) => `${label}\n  inputs:   ${inputs}\n  expected: ${JSON.stringify(exp)}\n  actual:   ${JSON.stringify(act)}`;

before(async () => {
  await T.start();
  owner = await T.newStaff('super_admin', 'launch_owner');
  admin = await T.newStaff('admin', 'launch_admin');
  D().prepare(`UPDATE coupons SET per_customer_limit = 1000, max_uses = NULL WHERE code = 'NEXUS10'`).run();
});
after(() => T.stop());

// ================================================================= hours, adjacent slots and Dhaka date boundaries
test('hours: first 6 AM slot, last 2 AM slot (after midnight, same business day), closed hours refused; quotes = model', async () => {
  const c = await T.newCustomer();
  const date = day(10);
  const cases = [
    ['first slot 6:00 AM', H(6), 60],
    ['normal → peak 6–8 PM', H(18), 120],
    ['peak 9–11 PM', H(21), 120],
    ['last slot 2:00–3:00 AM (calendar next day)', H(26), 60],
  ];
  for (const [label, start, dur] of cases) {
    const exp = model('badminton', date, start, dur, { unitId: courtId() });
    const q = (await c.post('/api/public/quote', { activity: 'badminton', date, start_minute: start, duration_minutes: dur, unit_code: COURT })).data;
    const act = { subtotal: q.subtotal, total: q.total, advance: q.advance, due: q.due_after_advance };
    assert.deepEqual(act, { subtotal: exp.subtotal, total: exp.total, advance: exp.advance, due: exp.due }, evidence(label, `badminton ${date} ${time.fmtMinute(start)} ${dur} min`, exp, act));
    const b = await booked(c, date, start, dur);
    const r = row(b.id);
    assert.equal(r.booking_date, date, `${label}: stored on the business date it was booked for`);
    assert.equal(r.start_at, epochOf(date, start)); assert.equal(r.end_at, epochOf(date, start) + dur * 60);
    assert.equal(r.total_amount, exp.total); assert.equal(r.advance_amount, exp.advance); assert.equal(r.due_amount, exp.total);
    if (start >= H(24)) {
      assert.equal(q.after_midnight, true, 'the 2 AM slot is flagged as after midnight');
      assert.equal(local(r.start_at).date, day(11), 'its calendar date is the next day');
    }
  }
  // the slot grid ends at 3 AM and starts at 6 AM; a range may not run past closing
  for (const [start, dur, why] of [[H(27), 60, 'starts at closing (3 AM)'], [H(5), 60, 'before opening (5 AM)'], [H(26), 120, 'runs past closing'], [H(18) + 30, 60, 'off the hourly grid']]) {
    const r = await book(c, date, start, dur);
    assert.ok(r.status >= 400 && r.status < 500, `${why}: refused (HTTP ${r.status} ${r.data.error})`);
  }
});

test('adjacent slots on the same court are allowed; any overlap is refused', async () => {
  const [a, b2] = [await T.newCustomer(), await T.newCustomer()];
  const date = day(11);
  await booked(a, date, H(18), 120); // 6–8 PM
  assert.equal((await book(b2, date, H(20), 60)).status, 201, 'starts when the other ends (8 PM)');
  assert.equal((await book(b2, date, H(17), 60)).status, 201, 'ends when the other starts (6 PM)');
  for (const s of [H(18), H(19)]) assert.equal((await book(b2, date, s, 60)).status, 409, `${time.fmtMinute(s)} overlaps`);
  assert.equal((await book(b2, date, H(16), 180)).status, 409, '4–7 PM overlaps');
});

// ================================================================= payments: failed, pending, retries, races
test('failed payment: rejected TrxID re-opens a 15-minute hold; a new TrxID is accepted; pending money keeps the slot', async () => {
  const c = await T.newCustomer();
  const date = day(12);
  const b = await booked(c, date, H(10));
  const exp = model('badminton', date, H(10), 60, { unitId: courtId() });
  const hold0 = row(b.id).hold_expires_at;
  const holdMin = JSON.parse((D().prepare(`SELECT value FROM settings WHERE key = 'pending_hold_minutes'`).get() || { value: '15' }).value);
  assert.ok(Math.abs(hold0 - (row(b.id).created_at + holdMin * 60)) <= 2, `hold = created + ${holdMin} min`);

  const p1 = await payOnline(c, b.ref, exp.advance);
  assert.equal(p1.r.status, 201);
  assert.equal(row(b.id).hold_expires_at, null, 'a submitted TrxID stops the hold timer');
  bookings.expireStale(row(b.id).start_at - 60); // long after any hold time (sweeps every stale hold)
  assert.equal(row(b.id).booking_status, 'pending', 'a booking with a payment under verification never expires');
  assert.equal((await decide(p1.pay.id, 'rejected', 'SAMPLE: not received')).status, 200);
  let r = row(b.id);
  assert.equal(r.payment_status, 'rejected'); assert.equal(r.paid_amount, 0); assert.equal(r.due_amount, exp.total);
  assert.ok(r.hold_expires_at >= Math.floor(Date.now() / 1000) + holdMin * 60 - 5, 'the customer gets a fresh hold to pay again');
  assert.equal(await avail(date, H(10)), false, 'the court is still held');
  // the rejected TrxID cannot be reused on a new payment by staff either; a new one works
  const p2 = await payOnline(c, b.ref, exp.advance);
  assert.equal(p2.r.status, 201, JSON.stringify(p2.r.data));
  assert.equal(row(b.id).payment_status, 'pending_verification');
  assert.equal((await decide(p2.pay.id, 'verified')).status, 200);
  r = row(b.id);
  const act = { status: r.payment_status, paid: r.paid_amount, due: r.due_amount };
  assert.deepEqual(act, { status: 'partially_paid', paid: exp.advance, due: exp.due }, evidence('after the retry', `advance ${exp.advance}`, { paid: exp.advance, due: exp.due }, act));
  assert.equal(n('SELECT COUNT(*) n FROM payments WHERE booking_id = ? AND status = ?', b.id, 'verified'), 1);
});

test('an unpaid hold expires after the hold time and the court opens for others', async () => {
  const [a, other] = [await T.newCustomer(), await T.newCustomer()];
  const date = day(12);
  const b = await booked(a, date, H(12));
  assert.equal(await avail(date, H(12)), false);
  const hold = row(b.id).hold_expires_at;
  assert.equal(bookings.expireStale(hold - 30), 0, 'not before the hold ends');
  assert.equal(bookings.expireStale(hold + 1), 1);
  assert.equal(row(b.id).booking_status, 'expired');
  assert.equal(await avail(date, H(12)), true, 'court free again');
  assert.equal((await book(other, date, H(12))).status, 201, 'another customer can book it');
  assert.equal((await payOnline(a, b.ref, 300)).r.status, 409, 'paying on the expired booking is refused');
});

test('duplicate submissions: the same Idempotency-Key never creates a second booking or payment', async () => {
  const c = await T.newCustomer();
  const date = day(13);
  const body = { activity: 'badminton', date, start_minute: H(9), duration_minutes: 60, unit_code: COURT };
  const r1 = await c.req('POST', '/api/bookings', body, { 'idempotency-key': 'launch-qa-booking-0001' });
  const r2 = await c.req('POST', '/api/bookings', body, { 'idempotency-key': 'launch-qa-booking-0001' });
  assert.equal(r1.status, 201); assert.equal(r2.data.booking.reference, r1.data.booking.reference, 'the retry returns the same booking');
  assert.equal(n(`SELECT COUNT(*) n FROM bookings WHERE customer_id = (SELECT id FROM customers WHERE mobile = ?) AND booking_date = ?`, c.mobile, date), 1);
  const ref = r1.data.booking.reference;
  // an interrupted payment upload retried with the same key: one payment
  const t = trx();
  const p1 = await payOnline(c, ref, 300, { trx_id: t, key: 'launch-qa-pay-0001' });
  const p2 = await payOnline(c, ref, 300, { trx_id: t, key: 'launch-qa-pay-0001' });
  assert.equal(p1.r.status, 201); assert.ok(p2.r.status < 500, `retry answered (${p2.r.status})`);
  assert.equal(n('SELECT COUNT(*) n FROM payments WHERE booking_id = ?', idOf(ref)), 1, 'one payment row');
  // a double-click without a key: the same TrxID is refused
  assert.equal((await payOnline(c, ref, 300, { trx_id: t })).r.status >= 400, true);
  assert.equal(n('SELECT COUNT(*) n FROM payments WHERE booking_id = ?', idOf(ref)), 1);
});

test('two customers booking the same court at the same moment: exactly one wins', async () => {
  const [a, b2] = [await T.newCustomer(), await T.newCustomer()];
  const date = day(13);
  const res = await Promise.all([book(a, date, H(15)), book(b2, date, H(15))]);
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 409]);
  assert.equal(n(`SELECT COUNT(*) n FROM bookings WHERE booking_date = ? AND start_at = ? AND booking_status <> 'expired'`, date, epochOf(date, H(15))), 1);
});

// ================================================================= rejected booking, manual booking, reschedule
test('rejected booking: slot freed, customer asks for the refund, staff approve and pay it; ledger nets to zero', async () => {
  const c = await T.newCustomer();
  const date = day(14);
  const b = await booked(c, date, H(11));
  const exp = model('badminton', date, H(11), 60, { unitId: courtId() });
  await verifiedAdvance(c, b.ref);
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/status`, { to: 'rejected', reason: 'SAMPLE: court closed for repair' })).status, 200);
  assert.equal(await avail(date, H(11)), true, 'rejection frees the court');
  let d = (await c.get(`/api/bookings/${b.ref}`)).data;
  assert.equal(d.refund_request.can, true); assert.equal(d.refund_request.amount, exp.advance);
  const rq = await c.post(`/api/bookings/${b.ref}/refund-request`, { method: 'cash' });
  assert.equal(rq.status, 201); assert.equal(rq.data.refund.amount, exp.advance);
  const rfId = D().prepare(`SELECT id FROM refunds WHERE booking_id = ? AND status = 'requested'`).get(b.id).id;
  assert.equal((await owner.post(`/api/admin/refunds/${rfId}/approve`, {})).status, 200);
  assert.equal((await owner.post(`/api/admin/refunds/${rfId}/paid`, {})).status, 200);
  const m = await money(c, b.ref);
  const act = { verified: m.verified_paid, refunded: m.refunded, net: m.net_paid, due: m.collectible_due, status: row(b.id).payment_status };
  assert.deepEqual(act, { verified: exp.advance, refunded: exp.advance, net: 0, due: 0, status: 'refunded' }, evidence('rejected + refunded', `advance ${exp.advance}`, 'net 0', act));
  d = (await c.get(`/api/bookings/${b.ref}`)).data;
  assert.equal(d.refund_request.can, false, 'nothing left to refund');
});

test('manual walk-in booking: cash in full, approved at once, receipt; a short payment with "approve now" saves nothing', async () => {
  const date = day(15);
  const exp = model('pool_8ball', date, H(14), 30, { unitId: D().prepare(`SELECT id FROM resources WHERE code = 'pool_table_2'`).get().id });
  const short = await admin.post('/api/admin/bookings', { activity: 'pool_8ball', date, start_minute: H(14), duration_minutes: 30, unit_code: 'pool_table_2', source: 'walk_in',
    customer_name: 'SAMPLE Walk In', customer_mobile: '01799000111', payment: { method: 'cash', amount: exp.advance - 1 }, approve: true });
  assert.equal(short.status, 409); assert.equal(short.data.error, 'advance_not_verified');
  assert.equal(n(`SELECT COUNT(*) n FROM customers WHERE mobile = '01799000111'`), 0, 'no customer, booking or payment saved');
  const r = await admin.post('/api/admin/bookings', { activity: 'pool_8ball', date, start_minute: H(14), duration_minutes: 30, unit_code: 'pool_table_2', source: 'walk_in',
    customer_name: 'SAMPLE Walk In', customer_mobile: '01799000111', payment: { method: 'cash', amount: exp.total }, approve: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = row(idOf(r.data.booking.reference));
  const pay = D().prepare('SELECT * FROM payments WHERE booking_id = ?').get(b.id);
  const act = { status: b.booking_status, pay: b.payment_status, total: b.total_amount, paid: b.paid_amount, due: b.due_amount, source: b.source, payStatus: pay.status, receipt: /^N7-PAY-/.test(pay.receipt_no || '') };
  assert.deepEqual(act, { status: 'approved', pay: 'paid', total: exp.total, paid: exp.total, due: 0, source: 'walk_in', payStatus: 'verified', receipt: true },
    evidence('walk-in', `pool_8ball ${date} 2:00 PM 30 min table 2`, exp, act));
  assert.ok(n('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?', b.id) === 1, 'voucher issued');
  // the other table at the same time is still free; this one is not
  const av = (await owner.get(`/api/public/availability?activity=pool_8ball&date=${date}`)).data.slots.find((x) => x.minute === H(14));
  assert.deepEqual(av.units.map((u) => [u.code, u.free]), [['pool_table_1', true], ['pool_table_2', false]]);
});

test('reschedule: repriced from the new time, the coupon discount kept, advance and due recalculated; conflicts refused', async () => {
  const c = await T.newCustomer();
  const date = day(9);
  const b = await booked(c, date, H(10), 60, { coupon_code: 'NEXUS10' });
  const e1 = model('badminton', date, H(10), 60, { unitId: courtId(), coupon: 'NEXUS10' });
  let r = row(b.id);
  assert.deepEqual({ total: r.total_amount, discount: r.discount_amount, advance: r.advance_amount }, { total: e1.total, discount: e1.discount, advance: e1.advance }, evidence('coupon booking', 'NEXUS10 on 1 h normal', e1, r));
  await verifiedAdvance(c, b.ref);
  assert.equal((await approve(b.id)).status, 200);
  // another customer holds 9–10 PM; moving onto it is refused and nothing changes
  const other = await booked(await T.newCustomer(), date, H(21));
  const bad = await owner.post(`/api/admin/bookings/${b.id}/reschedule`, { date, start_minute: H(21), duration_minutes: 60, unit_code: COURT, reason: 'SAMPLE move' });
  assert.equal(bad.status, 409); assert.equal(row(b.id).start_at, epochOf(date, H(10)));
  assert.ok(other.ref);
  // move into the 7–8 PM peak: base price from the new time, the same ৳ discount kept
  const ok = await owner.post(`/api/admin/bookings/${b.id}/reschedule`, { date, start_minute: H(19), duration_minutes: 60, unit_code: COURT, reason: 'SAMPLE customer asked' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const base = model('badminton', date, H(19), 60, { unitId: courtId() });
  const total = base.subtotal - e1.discount, advance = Math.ceil(total / 2);
  r = row(b.id);
  const act = { total: r.total_amount, advance: r.advance_amount, paid: r.paid_amount, due: r.due_amount, status: r.booking_status, pay: r.payment_status };
  assert.deepEqual(act, { total, advance, paid: e1.advance, due: total - e1.advance, status: 'approved', pay: 'partially_paid' }, evidence('rescheduled', `→ 7 PM peak ${base.subtotal} − ${e1.discount}`, { total, advance }, act));
  assert.equal(await avail(date, H(10)), true, 'old slot freed'); assert.equal(await avail(date, H(19)), false, 'new slot held');
  const m = await money(c, b.ref);
  assert.equal(m.original_total, total); assert.equal(m.collectible_due, total - e1.advance);
});

// ================================================================= partial payments and partial refunds
test('partial payments: advance online, balance in cash at the venue; an extra taka is refused', async () => {
  const c = await T.newCustomer();
  const date = day(8);
  const b = await booked(c, date, H(19), 120); // 7–9 PM peak
  const exp = model('badminton', date, H(19), 120, { unitId: courtId() });
  await verifiedAdvance(c, b.ref);
  let r = row(b.id);
  assert.deepEqual([r.payment_status, r.paid_amount, r.due_amount], ['partially_paid', exp.advance, exp.due]);
  assert.equal((await approve(b.id)).status, 200);
  const bal = await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: exp.due, note: 'SAMPLE balance at the counter' });
  assert.equal(bal.status, 201, JSON.stringify(bal.data));
  r = row(b.id);
  const act = { status: r.payment_status, paid: r.paid_amount, due: r.due_amount };
  assert.deepEqual(act, { status: 'paid', paid: exp.total, due: 0 }, evidence('balance paid', `${exp.advance} + ${exp.due}`, exp, act));
  const extra = await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: 1, note: 'SAMPLE extra' });
  assert.equal(extra.status, 400); assert.equal(extra.data.error, 'over_amount');
  const m = await money(c, b.ref);
  assert.deepEqual([m.verified_paid, m.net_paid, m.collectible_due], [exp.total, exp.total, 0]);
});

test('late cancellation (< 72 h): cancelled at once, no refund, court freed; a goodwill partial refund nets correctly', async () => {
  const c = await T.newCustomer();
  const date = day(1);
  const b = await booked(c, date, H(20));
  const exp = model('badminton', date, H(20), 60, { unitId: courtId() });
  await verifiedAdvance(c, b.ref);
  assert.equal((await approve(b.id)).status, 200);
  const cx = await c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE late' });
  assert.equal(cx.status, 200, JSON.stringify(cx.data));
  let r = row(b.id);
  assert.equal(r.booking_status, 'cancelled', 'cancelled at once');
  assert.equal(D().prepare('SELECT refund_eligible FROM booking_cancellations WHERE booking_id = ?').get(b.id).refund_eligible, 0);
  assert.equal(n('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?', b.id), 0, 'no refund created');
  assert.equal(await avail(date, H(20)), true, 'court freed at once');
  let m = await money(c, b.ref);
  assert.deepEqual({ kept: m.kept_under_policy, due: m.collectible_due, net: m.net_paid }, { kept: exp.advance, due: 0, net: exp.advance });
  const d = (await c.get(`/api/bookings/${b.ref}`)).data;
  assert.equal(d.refund_request.can, false); assert.equal(d.refund_request.why, 'late_cancel');
  // the venue gives part of it back as goodwill: partially refunded, the rest kept
  const part = 100;
  const rf = await owner.post(`/api/admin/bookings/${b.id}/refunds`, { amount: part, method: 'cash', reason: 'SAMPLE goodwill' });
  assert.equal(rf.status, 201); assert.equal(rf.data.refundable, exp.advance - part);
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/refunds`, { amount: exp.advance - part + 1, method: 'cash', reason: 'SAMPLE too much' })).status, 409, 'cannot refund more than was kept');
  r = row(b.id); m = await money(c, b.ref);
  const act = { status: r.payment_status, paid: r.paid_amount, kept: m.kept_under_policy, refunded_or_approved: m.refund_approved + m.refunded, due: m.collectible_due };
  assert.deepEqual(act, { status: 'partially_refunded', paid: exp.advance - part, kept: exp.advance - part, refunded_or_approved: part, due: 0 }, evidence('goodwill refund', `${exp.advance} kept, ${part} back`, {}, act));
});

test('an unpaid booking cancelled early is closed at once with nothing to refund', async () => {
  const c = await T.newCustomer();
  const date = day(7);
  const b = await booked(c, date, H(8));
  const cx = await c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE changed plans' });
  assert.equal(cx.status, 200);
  assert.equal(row(b.id).booking_status, 'cancelled'); assert.equal(row(b.id).due_amount, 0);
  assert.equal(n('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?', b.id), 0);
  assert.equal(await avail(date, H(8)), true);
});

// ================================================================= reports
test('reports: booking revenue = verified payments − refunds, by business day; dashboard and CSV agree; nothing double counted', async () => {
  const today = time.businessDate();
  const pays = D().prepare(`SELECT amount, decided_at FROM payments WHERE status = 'verified' AND team_id IS NULL`).all().filter((p) => businessDay(p.decided_at) === today);
  const refs = D().prepare(`SELECT amount, decided_at FROM refunds WHERE status IN ('approved','paid') AND booking_id IS NOT NULL`).all().filter((x) => businessDay(x.decided_at) === today);
  const sum = (xs) => xs.reduce((a, x) => a + x.amount, 0);
  const expRevenue = sum(pays) - sum(refs);
  assert.ok(pays.length >= 6 && refs.length >= 2, `the earlier tests left payments (${pays.length}) and refunds (${refs.length}) to reconcile`);
  const fin = (await owner.get(`/api/admin/finance/summary?from=${today}&to=${today}`)).data;
  assert.equal(fin.revenue.booking, expRevenue, evidence('booking revenue today', `${pays.length} verified payments ৳${sum(pays)} − ${refs.length} refunds ৳${sum(refs)}`, expRevenue, fin.revenue.booking));
  assert.equal(fin.refunds, sum(refs), 'refunds line = approved + paid refunds of the day');
  const dash = (await owner.get('/api/admin/overview')).data;
  assert.equal(dash.kpis.today_revenue, fin.revenue.total, 'dashboard today = financial total');
  const rep = (await owner.get(`/api/admin/reports/payments?from=${today}&to=${today}`)).data;
  const all = D().prepare('SELECT status, amount, decided_at, submitted_at FROM payments').all().filter((p) => businessDay(p.decided_at || p.submitted_at) === today);
  assert.equal(rep.rows.length, all.length, 'one report row per payment of the day');
  assert.equal(sum(rep.rows.filter((x) => x.status === 'verified')), sum(all.filter((x) => x.status === 'verified')), 'verified total in the report = ledger');
  const csv = (await owner.req('GET', `/api/admin/reports/payments?from=${today}&to=${today}&format=csv`)).data;
  assert.equal(csv.trim().split(/\r?\n/).length - 1, rep.rows.length, 'CSV has the same rows');
  // a date range with no activity is empty, not an error
  const empty = (await owner.get(`/api/admin/finance/summary?from=${day(200)}&to=${day(200)}`)).data;
  assert.equal(empty.revenue.booking, 0);
});

test('a refund approved on one business day and paid out on the next stays on the day it was approved', async () => {
  const c = await T.newCustomer();
  const date = day(6);
  const b = await booked(c, date, H(13));
  const exp = model('badminton', date, H(13), 60, { unitId: courtId() });
  await verifiedAdvance(c, b.ref);
  assert.equal((await approve(b.id)).status, 200);
  assert.equal((await c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE' })).status, 200);
  const cxId = D().prepare('SELECT id FROM booking_cancellations WHERE booking_id = ?').get(b.id).id;
  assert.equal((await owner.post(`/api/admin/cancellations/${cxId}/confirm`, {})).status, 200);
  const rf = D().prepare('SELECT * FROM refunds WHERE booking_id = ?').get(b.id);
  assert.equal(rf.status, 'approved'); assert.equal(rf.amount, exp.advance);
  // the approval happened "yesterday" (moved back one day); the payout happens today
  const yday = time.addDays(time.businessDate(), -1), today = time.businessDate();
  D().prepare('UPDATE refunds SET decided_at = decided_at - 86400 WHERE id = ?').run(rf.id);
  const fin = async (x) => (await owner.get(`/api/admin/finance/summary?from=${x}&to=${x}`)).data.refunds;
  const before = { yday: await fin(yday), today: await fin(today) };
  assert.equal((await owner.post(`/api/admin/cancellations/${cxId}/refunded`, {})).status, 200);
  const afterPay = { yday: await fin(yday), today: await fin(today) };
  assert.deepEqual(afterPay, before, evidence('refund day stays put', `৳${exp.advance} approved ${yday}, paid ${today}`, before, afterPay));
  // the payout time is kept separately and shown to the customer and to staff; the approval time is untouched
  const paid = D().prepare('SELECT * FROM refunds WHERE id = ?').get(rf.id);
  assert.equal(paid.status, 'paid'); assert.equal(paid.decided_at, rf.decided_at - 86400);
  assert.ok(paid.paid_at >= paid.decided_at + 86400 - 5, 'paid_at is the payout time');
  const mine = (await c.get(`/api/bookings/${b.ref}`)).data.refunds;
  assert.deepEqual(mine.map((x) => [x.amount, x.status, x.paid_at]), [[exp.advance, 'paid', paid.paid_at]]);
  const listed = (await owner.get('/api/admin/refunds')).data.refunds.find((x) => x.id === rf.id);
  assert.equal(listed.paid_at, paid.paid_at); assert.equal(listed.decided_at, paid.decided_at);
  // migration 049 back-fills refunds paid before v8.26.2 (paid_at was unknown: use the old decided_at) and is idempotent
  D().prepare('UPDATE refunds SET paid_at = NULL WHERE id = ?').run(rf.id);
  const mig = require('../db/migrations/049_refund_paid_at');
  mig(D()); mig(D());
  assert.equal(D().prepare('SELECT paid_at FROM refunds WHERE id = ?').get(rf.id).paid_at, paid.decided_at);
});

test('a court with its own rate: the quote, the slot price, the staff quote and the booking total all use that court', async () => {
  const date = day(3), start = H(10), dur = 60, ACT = 'mini_bar_football';
  const unitId = (code) => D().prepare('SELECT id FROM resources WHERE code = ?').get(code).id;
  const A = unitId('turf_half_a'), B = unitId('turf_half_b');
  const made = await owner.post(`/api/admin/pricing/${ACT}/rules`, { label: 'custom', name: 'SAMPLE half B premium', unit_id: B, rate_per_hour: 1500, start_minute: 0, end_minute: 1440, valid_from: date, valid_to: date });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  try {
    const expA = model(ACT, date, start, dur, { unitId: A }), expB = model(ACT, date, start, dur, { unitId: B });
    assert.ok(expA.total !== expB.total, 'the court rule changes the price');
    const c = await T.newCustomer(), c2 = await T.newCustomer();
    const body = (unit_code) => ({ activity: ACT, date, start_minute: start, duration_minutes: dur, unit_code });
    const pub = async (unit_code) => (await c.post('/api/public/quote', body(unit_code))).data.total;
    const staff = async (unit_code) => (await owner.post('/api/admin/quote', body(unit_code))).data.total;
    const slot = async (who, path) => (await who.get(`${path}?activity=${ACT}&date=${date}`)).data.slots.find((x) => x.minute === start).price;
    const got1 = { pubA: await pub('turf_half_a'), pubB: await pub('turf_half_b'), staffA: await staff('turf_half_a'), staffB: await staff('turf_half_b'),
      slotPublic: await slot(c, '/api/public/availability'), slotStaff: await slot(owner, '/api/admin/availability'), any: await pub(null) };
    const want1 = { pubA: expA.total, pubB: expB.total, staffA: expA.total, staffB: expB.total, slotPublic: expA.total, slotStaff: expA.total, any: expA.total };
    assert.deepEqual(got1, want1, evidence('court-specific rate, both halves free', `${ACT} ${date} 10:00 60 min, half B ৳1500/h`, want1, got1));
    // half A taken: "any free" now means half B, and so does the slot price and the booking charge
    const ra = await c2.post('/api/bookings', body('turf_half_a'));
    assert.equal(ra.status, 201, JSON.stringify(ra.data));
    assert.equal(row(idOf(ra.data.booking.reference)).total_amount, expA.total);
    const got2 = { any: await pub(null), slotPublic: await slot(c, '/api/public/availability'), slotStaff: await slot(owner, '/api/admin/availability') };
    const rb = await c.post('/api/bookings', body(null));
    assert.equal(rb.status, 201, JSON.stringify(rb.data));
    const held = D().prepare(`SELECT ru.unit_id FROM reservations r JOIN reservation_units ru ON ru.reservation_id = r.id WHERE r.booking_id = ? AND r.status = 'active'`).all(idOf(rb.data.booking.reference)).map((x) => x.unit_id);
    got2.charged = row(idOf(rb.data.booking.reference)).total_amount; got2.court = held;
    const want2 = { any: expB.total, slotPublic: expB.total, slotStaff: expB.total, charged: expB.total, court: [B] };
    assert.deepEqual(got2, want2, evidence('court-specific rate, only half B free', `${ACT} ${date} 10:00 60 min`, want2, got2));
  } finally {
    D().prepare('UPDATE pricing_rules SET active = 0 WHERE id = ?').run(made.data.id);
  }
});

test('moved to a cheaper time after paying in full: the excess is owed back, shown on both sides, and its refund reconciles', async () => {
  const c = await T.newCustomer();
  const manager = await T.newStaff('manager', 'launch_manager');
  const date = day(2);
  const b = await booked(c, date, H(20)); // a peak hour
  const exp1 = model('badminton', date, H(20), 60, { unitId: courtId() });
  await verifiedAdvance(c, b.ref);
  assert.equal((await approve(b.id)).status, 200);
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: exp1.total - exp1.advance })).status, 201);
  const rs = await owner.post(`/api/admin/bookings/${b.id}/reschedule`, { date, start_minute: H(10), duration_minutes: 60, reason: 'SAMPLE moved to the morning', reprice: true });
  assert.equal(rs.status, 200, JSON.stringify(rs.data));
  const exp2 = model('badminton', date, H(10), 60, { unitId: courtId() });
  const over = exp1.total - exp2.total;
  assert.ok(over > 0, 'the new time is cheaper');
  const state = async () => { const r = row(b.id), m = await money(c, b.ref), s = (await owner.get(`/api/admin/bookings/${b.id}`)).data.money;
    return { total: r.total_amount, paid: r.paid_amount, due: r.due_amount, status: r.payment_status, customer_overpaid: m.overpaid, staff_overpaid: s.overpaid, refund_requested: s.refund_requested, refunded: s.refunded }; };
  const s1 = await state();
  const w1 = { total: exp2.total, paid: exp1.total, due: 0, status: 'paid', customer_overpaid: over, staff_overpaid: over, refund_requested: 0, refunded: 0 };
  assert.deepEqual(s1, w1, evidence('paid in full, then moved to a cheaper time', `badminton ${date} 20:00 → 10:00, paid ৳${exp1.total}`, w1, s1));
  assert.equal(rs.data.booking.money.overpaid, over, 'the reschedule answer tells staff at once');
  // a manager asks to refund the excess (needs approval): no longer shown as owed, not yet counted as returned
  const rq = await manager.post(`/api/admin/bookings/${b.id}/refunds`, { amount: over, method: 'cash', reason: 'SAMPLE paid over the new total' });
  assert.equal(rq.status, 201, JSON.stringify(rq.data)); assert.equal(rq.data.refund.status, 'requested');
  const s2 = await state();
  const w2 = { ...w1, customer_overpaid: 0, staff_overpaid: 0, refund_requested: over };
  assert.deepEqual(s2, w2, evidence('excess refund requested', `৳${over}`, w2, s2));
  // approved and paid out: the booking nets exactly to its new total; nothing owed either way
  assert.equal((await owner.post(`/api/admin/refunds/${rq.data.refund.id}/approve`, {})).status, 200);
  assert.equal((await owner.post(`/api/admin/refunds/${rq.data.refund.id}/paid`, {})).status, 200);
  const s3 = await state();
  const w3 = { total: exp2.total, paid: exp2.total, due: 0, status: 'partially_refunded', customer_overpaid: 0, staff_overpaid: 0, refund_requested: 0, refunded: over };
  assert.deepEqual(s3, w3, evidence('excess refunded', `৳${over}`, w3, s3));
  // and it cannot be refunded twice
  const again = await owner.post(`/api/admin/bookings/${b.id}/refunds`, { amount: exp2.total + 1, method: 'cash', reason: 'SAMPLE too much' });
  assert.equal(again.status, 409);
});

// ================================================================= Match feature: results, scores and standings
const tournaments = require('../src/tournaments');
const staffRow = (u) => D().prepare('SELECT * FROM staff WHERE username = ?').get(u);
function makeTournament(format, name, groups = 1) {
  const st = staffRow('launch_owner');
  const t0 = tournaments.create({ name_en: name, sport: 'football', format, start_date: day(12), end_date: day(13), max_teams: 4, team_size_min: 5, team_size_max: 8, groups_count: groups, match_minutes: 60, status: 'registration' }, { staff: st });
  const ids = [];
  for (let i = 0; i < 4; i++) {
    const tm = tournaments.registerTeam(t0.id, { team_name: `SAMPLE ${name} ${'ABCD'[i]}`, captain_name: `Captain ${i}`, captain_mobile: `01712${format === 'league' ? 1 : 2}0000${i}`, players: Array.from({ length: 5 }, (_, k) => ({ name: `Player ${i}${k}` })) }, { staff: st });
    tournaments.decideTeam(tm.id, 'approved', { staff: st });
    ids.push(tm.id);
  }
  tournaments.generateFixtures(t0.id, { staff: st, shuffle: false });
  return t0;
}
const result = (mid, body) => owner.post(`/api/admin/tournaments/matches/${mid}/result`, body);
const pub = async (code) => (await new T.Client().get(`/api/public/tournaments/${code}`)).data.tournament;
/** Independent points table: win 3, draw 1, loss 0; order by points, goal difference, goals for, then name. */
function table(names, games) {
  const t = Object.fromEntries(names.map((nm) => [nm, { team: nm, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts: 0 }]));
  for (const [h, a, hs, as] of games) {
    const H_ = t[h], A_ = t[a];
    H_.p++; A_.p++; H_.gf += hs; H_.ga += as; A_.gf += as; A_.ga += hs;
    if (hs > as) { H_.w++; A_.l++; H_.pts += 3; } else if (hs < as) { A_.w++; H_.l++; A_.pts += 3; } else { H_.d++; A_.d++; H_.pts++; A_.pts++; }
  }
  return Object.values(t).map((r) => ({ ...r, gd: r.gf - r.ga })).sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.team.localeCompare(y.team));
}

test('Match: league results drive the points table exactly (recomputed from the recorded scores)', async () => {
  const t0 = makeTournament('league', 'League');
  let v = await pub(t0.code);
  assert.equal(v.matches.length, 6, 'round robin of 4 teams = 6 matches');
  const scores = [[2, 0], [1, 1], [3, 2], [0, 0], [1, 2], [4, 1]];
  const games = [];
  for (const [i, m] of v.matches.entries()) {
    const [hs, as] = scores[i];
    assert.equal((await result(m.id, { home_score: hs, away_score: as })).status, 200);
    games.push([m.home, m.away, hs, as]);
  }
  v = await pub(t0.code);
  const exp = table(v.teams.map((x) => x.name), games).map((r) => [r.team, r.p, r.w, r.d, r.l, r.gf, r.ga, r.gd, r.pts]);
  const act = v.standings.League.map((r) => [r.team, r.p, r.w, r.d, r.l, r.gf, r.ga, r.gd, r.pts]);
  assert.deepEqual(act, exp, evidence('league table', JSON.stringify(games), exp, act));
  for (const [i, m] of v.matches.entries()) assert.deepEqual([m.home_score, m.away_score, m.status], [...scores[i], 'completed'], 'saved score shown as entered');
  // a recorded result can be corrected; the table follows
  const first = v.matches[0];
  assert.equal((await result(first.id, { home_score: 0, away_score: 2 })).status, 200);
  games[0] = [first.home, first.away, 0, 2];
  v = await pub(t0.code);
  assert.deepEqual(v.standings.League.map((r) => [r.team, r.pts, r.gd]), table(v.teams.map((x) => x.name), games).map((r) => [r.team, r.pts, r.gd]));
  assert.equal((await result(first.id, { home_score: -1, away_score: 2 })).status, 400, 'negative score refused');
});

test('Match: group stage seeds the knockout, a drawn knockout needs a winner, the final winner is recorded', async () => {
  const t0 = makeTournament('group_knockout', 'Cup', 2);
  let v = await pub(t0.code);
  const groupMs = v.matches.filter((m) => m.stage === 'group');
  assert.equal(groupMs.length, 2, 'two groups of two');
  assert.ok(v.matches.filter((m) => m.stage !== 'group').every((m) => !m.home_team_id && !m.away_team_id), 'knockout teams unknown before the groups finish');
  // group A: home wins 1–0; group B: 2–2 (tie on points, goal difference and goals → name order)
  const [gA, gB] = groupMs[0].stage_label.endsWith('A') ? groupMs : [groupMs[1], groupMs[0]];
  assert.equal((await result(gA.id, { home_score: 1, away_score: 0 })).status, 200);
  assert.equal((await result(gB.id, { home_score: 2, away_score: 2 })).status, 200);
  const seed = { 'Group A #1': gA.home, 'Group A #2': gA.away, 'Group B #1': [gB.home, gB.away].sort((x, y) => x.localeCompare(y))[0], 'Group B #2': [gB.home, gB.away].sort((x, y) => x.localeCompare(y))[1] };
  v = await pub(t0.code);
  const ko = v.matches.filter((m) => m.stage !== 'group').sort((x, y) => x.match_no - y.match_no);
  const semis = ko.slice(0, 2), final = ko[2];
  const srcs = D().prepare(`SELECT id, home_source, away_source FROM tournament_matches WHERE tournament_id = ? AND stage <> 'group' ORDER BY match_no`).all(t0.id);
  for (const [i, m] of semis.entries()) assert.deepEqual([m.home, m.away], [seed[srcs[i].home_source], seed[srcs[i].away_source]], `semi ${i + 1}: ${srcs[i].home_source} v ${srcs[i].away_source}`);
  // semi 1 drawn: a winner (penalties) is required
  assert.equal((await result(semis[0].id, { home_score: 1, away_score: 1 })).status, 400);
  assert.equal((await result(semis[0].id, { home_score: 1, away_score: 1, winner_team_id: semis[0].away_team_id, note: 'SAMPLE penalties 4–3' })).status, 200);
  assert.equal((await result(semis[1].id, { home_score: 3, away_score: 0 })).status, 200);
  v = await pub(t0.code);
  const fin = v.matches.find((m) => m.id === final.id);
  assert.deepEqual([fin.home, fin.away], [semis[0].away, semis[1].home], 'final = the two semi winners');
  assert.equal((await result(final.id, { home_score: 2, away_score: 1 })).status, 200);
  v = await pub(t0.code);
  assert.equal(v.matches.find((m) => m.id === final.id).winner, semis[0].away);
});
