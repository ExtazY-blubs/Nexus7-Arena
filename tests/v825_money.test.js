'use strict';
// v8.25 Owner's live case N7-BKG-20261209-0002 (Badminton Court 01: ৳600 − NEXUS10 ৳60 = ৳540, advance ৳270, ৳0 verified)
// was approved with nothing paid, its admin page crashed ("reading '0'"), and after cancelling it still showed Due ৳540.
// These tests use their own SAMPLE bookings with the same numbers; no real money moves (staff "cash" records and
// TrxIDs submitted to the local test server only).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;
const reports = require('../src/reports');

let admin;
const DATE = day(9); // well outside the 72-hour refund window
const UI_STEPS = ['approved', 'rejected', 'on_hold', 'pending', 'cancelled', 'completed', 'no_show']; // admin buttons
const row = (id) => db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
const idOf = (ref) => db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id;
const count = (sql, ...a) => db.get().prepare(sql).get(...a).n;
let hour = 7;
/** Customer booking: Badminton 1 h with NEXUS10 -> ৳540, advance ৳270 (the live booking's numbers). A fresh SAMPLE
 *  customer by default: a 4th slot on one day for one customer becomes a multi-slot agent request (existing rule). */
async function badminton(c, start = H(hour++)) {
  c = c || await T.newCustomer();
  const r = await c.post('/api/bookings', { activity: 'badminton', date: DATE, start_minute: start, duration_minutes: 60, unit_code: 'badminton_court_1', coupon_code: 'NEXUS10' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ref: r.data.booking.reference, id: idOf(r.data.booking.reference), start, c };
}
const cash = (id, amount) => admin.post(`/api/admin/bookings/${id}/payments`, { method: 'cash', amount, note: 'SAMPLE cash at the counter' });
const approve = (id) => admin.post(`/api/admin/bookings/${id}/status`, { to: 'approved' });

before(async () => {
  await T.start();
  admin = await T.newStaff('super_admin', 'v825_owner');
  db.get().prepare(`UPDATE coupons SET per_customer_limit = 1000, max_uses = NULL WHERE code = 'NEXUS10'`).run();
});
after(() => T.stop());

// ------------------------------------------------------------------ Issue 1: approval needs the verified advance
test('issue 1: ৳540 booking (advance ৳270) — blocked at ৳0 and ৳269, approved once at ৳270; no side effects when blocked', async () => {
  const b = await badminton();
  const cust = b.c;
  let x = row(b.id);
  assert.equal(x.total_amount, 540); assert.equal(x.discount_amount, 60); assert.equal(x.advance_amount, 270);
  const before0 = { v: count('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?', b.id), n: count(`SELECT COUNT(*) n FROM notifications WHERE event = 'booking_approved'`) };

  // ৳0 verified
  let r = await approve(b.id);
  assert.equal(r.status, 409); assert.equal(r.data.error, 'advance_not_verified');
  assert.match(r.data.message, /৳0 of ৳270 verified, ৳270 still needed/);
  assert.equal(r.data.approval.required, 270); assert.equal(r.data.approval.verified, 0);
  // a TrxID alone (pending verification) never counts
  const p = await cust.pay(`/api/bookings/${b.ref}/payments`, { method: 'bkash', amount: 270, trx_id: 'V825PEND01', sender_number: '01712345678' });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  r = await approve(b.id);
  assert.equal(r.status, 409); assert.equal(r.data.approval.pending, 270); assert.equal(r.data.approval.verified, 0);
  const pid = db.get().prepare(`SELECT id FROM payments WHERE trx_id = 'V825PEND01'`).get().id;
  assert.equal((await admin.post(`/api/admin/payments/${pid}/decide`, { decision: 'rejected', reason: 'SAMPLE: not received' })).status, 200);
  r = await approve(b.id);
  assert.equal(r.status, 409, 'a rejected payment never counts');
  // ৳269 verified
  assert.equal((await cash(b.id, 269)).status, 201);
  r = await approve(b.id);
  assert.equal(r.status, 409); assert.equal(r.data.approval.verified, 269); assert.equal(r.data.approval.short, 1);
  x = row(b.id);
  assert.equal(x.booking_status, 'pending');
  assert.equal(count('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?', b.id), before0.v, 'no voucher while blocked');
  assert.equal(count(`SELECT COUNT(*) n FROM notifications WHERE event = 'booking_approved'`), before0.n, 'no approval notification while blocked');
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE entity = 'booking' AND entity_id = ? AND action = 'booking.approved'`, String(b.id)), 0);
  // the admin views show the same check
  const det = (await admin.get('/api/admin/bookings/' + b.id)).data;
  assert.equal(det.approval.ok, false); assert.equal(det.approval.verified, 269); assert.equal(det.approval.required, 270);
  const ap = (await admin.get('/api/admin/approvals')).data.items.find((i) => i.id === b.id);
  assert.equal(ap.checks.advance_covered, false); assert.match(ap.approval.reason, /৳269 of ৳270/);
  // ৳270 verified -> approved exactly once. Two clicks at the same time: the second finds it already approved and
  // changes nothing (no second voucher, audit row or notification).
  assert.equal((await cash(b.id, 1)).status, 201);
  const both = await Promise.all([approve(b.id), approve(b.id), approve(b.id)]);
  assert.ok(both.every((y) => y.status === 200 && y.data.booking.booking_status === 'approved'));
  assert.equal(row(b.id).booking_status, 'approved');
  assert.equal(count('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?', b.id), 1, 'one voucher');
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE entity = 'booking' AND entity_id = ? AND action = 'booking.approved'`, String(b.id)), 1, 'one approval');
  assert.equal(count(`SELECT COUNT(*) n FROM notifications WHERE event = 'booking_approved'`), before0.n + 1, 'one approval notification');
});

test('issue 1: a cancelled booking cannot be re-approved; "Approve immediately" is refused without the advance and saves nothing', async () => {
  const b = await badminton();
  await b.c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE' });
  assert.equal(row(b.id).booking_status, 'cancelled');
  const r = await approve(b.id);
  assert.equal(r.status, 409); assert.equal(row(b.id).booking_status, 'cancelled');

  const n0 = { b: count('SELECT COUNT(*) n FROM bookings'), p: count('SELECT COUNT(*) n FROM payments'), v: count('SELECT COUNT(*) n FROM vouchers'), c: count('SELECT COUNT(*) n FROM customers') };
  const body = { activity: 'badminton', date: DATE, start_minute: H(20), duration_minutes: 60, unit_code: 'badminton_court_1', customer_name: 'Sample Walk-in', customer_mobile: '01811112222', source: 'walk_in', approve: true, coupon_code: 'NEXUS10' };
  let m = await admin.post('/api/admin/bookings', body);
  assert.equal(m.status, 409, JSON.stringify(m.data)); assert.equal(m.data.error, 'advance_not_verified');
  const need = m.data.approval.required; // evening rate here: the server's own figure, never the form's
  m = await admin.post('/api/admin/bookings', { ...body, payment: { method: 'cash', amount: need - 1 } });
  assert.equal(m.status, 409); assert.equal(m.data.approval.verified, need - 1); assert.equal(m.data.approval.short, 1);
  assert.match(m.data.message, /Not saved: .*৳1 still needed/);
  assert.deepEqual({ b: count('SELECT COUNT(*) n FROM bookings'), p: count('SELECT COUNT(*) n FROM payments'), v: count('SELECT COUNT(*) n FROM vouchers'), c: count('SELECT COUNT(*) n FROM customers') }, n0, 'nothing saved (booking, payment, voucher and new customer rolled back)');
  m = await admin.post('/api/admin/bookings', { ...body, payment: { method: 'cash', amount: need } });
  assert.equal(m.status, 201, JSON.stringify(m.data)); assert.equal(m.data.booking.booking_status, 'approved');
  // saved as pending without approval needs no advance (the explicit staff path stays)
  m = await admin.post('/api/admin/bookings', { ...body, start_minute: H(21), approve: false });
  assert.equal(m.status, 201); assert.equal(m.data.booking.booking_status, 'pending');
});

// ------------------------------------------------------------------ Issue 2: the admin page loads for every state
test('issue 2: admin detail of unpaid, paid and cancelled bookings — only real staff steps, approval box, totals', async () => {
  const unpaid = await badminton();
  const paid = await badminton(); await cash(paid.id, 540); assert.equal((await approve(paid.id)).status, 200);
  const gone = await badminton(); await gone.c.post(`/api/bookings/${gone.ref}/cancel`, { reason: 'SAMPLE' });
  for (const [b, st, total, pd, due] of [[unpaid, 'pending', 540, 0, 540], [paid, 'approved', 540, 540, 0], [gone, 'cancelled', 540, 0, 0]]) {
    const r = await admin.get('/api/admin/bookings/' + b.id);
    assert.equal(r.status, 200);
    const d = r.data;
    assert.equal(d.booking_status, st); assert.equal(d.total, total); assert.equal(d.paid, pd); assert.equal(d.due, due, `${st} due`);
    assert.ok(d.allowed_transitions.every((t) => UI_STEPS.includes(t)), `${st}: no system-only step (was 'expired' -> btn.expired[0] crash): ${d.allowed_transitions}`);
    assert.ok(Array.isArray(d.history) && Array.isArray(d.segments));
    if (st === 'pending') { assert.ok(d.allowed_transitions.includes('approved')); assert.equal(d.approval.ok, false); }
    if (st === 'cancelled') { assert.deepEqual(d.allowed_transitions, []); assert.equal(d.approval, null); assert.equal(d.money.original_total, 540); }
  }
  assert.equal((await admin.get('/api/admin/bookings/999999')).status, 404, 'a real load failure is an error, not an empty page');
});

// ------------------------------------------------------------------ Issue 3: money after cancelling
test('issue 3: unpaid cancellation keeps ৳540 as history, due ৳0, refund ৳0 — same everywhere; the slot can be booked again', async () => {
  const c = await T.newCustomer();
  const due0 = reports.outstandingDue();
  const fin0 = reports.financial(DATE, DATE);
  const b = await badminton(c);
  assert.equal(reports.outstandingDue().bookings - due0.bookings, 540, 'counted as due while open');
  const r = await c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE: plans changed' });
  assert.equal(r.status, 200); assert.equal(r.data.requested, false);
  const x = row(b.id);
  assert.equal(x.booking_status, 'cancelled'); assert.equal(x.total_amount, 540, 'original total kept'); assert.equal(x.due_amount, 0);
  const cv = (await c.get('/api/bookings/' + b.ref)).data.booking;
  assert.equal(cv.due, 0); assert.equal(cv.total, 540);
  assert.deepEqual({ t: cv.money.original_total, d: cv.money.collectible_due, rf: cv.money.refunded + cv.money.refund_approved + cv.money.refund_requested + cv.money.refund_to_confirm, k: cv.money.kept_under_policy },
    { t: 540, d: 0, rf: 0, k: 0 });
  const av = (await admin.get('/api/admin/bookings/' + b.id)).data;
  assert.equal(av.due, 0); assert.equal(av.money.collectible_due, 0);
  assert.ok(!(await c.get('/api/me/payments')).data.due.some((y) => y.reference === b.ref), 'not in My Payments dues');
  assert.equal((await c.get('/api/me/overview')).data.due_total ?? 0, 0);
  assert.ok(!(await admin.get('/api/admin/dues')).data.bookings.some((y) => y.id === b.id), 'not in outstanding dues');
  assert.deepEqual(reports.outstandingDue(), due0, 'finance outstanding due back to where it was');
  assert.equal(reports.financial(DATE, DATE).revenue.booking, fin0.revenue.booking, 'no revenue, no refund');
  // the slot is free again
  const other = await T.newCustomer();
  assert.equal((await badminton(other, b.start)).id > 0, true);
});

test('issue 3: paid cancellations follow the policy; requested / approved / refunded stay separate; repeats change nothing', async () => {
  const c = await T.newCustomer();
  // partly paid (advance ৳270), outside the 72-hour window -> request -> staff confirm -> Refund Completed
  const b = await badminton(c);
  await cash(b.id, 270); assert.equal((await approve(b.id)).status, 200);
  const fin0 = reports.financial(time().today, DATE);
  let r = await c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE: team away' });
  assert.equal(r.data.requested, true);
  let cv = (await c.get('/api/bookings/' + b.ref)).data.booking;
  assert.equal(cv.due, 0, 'nothing more to pay once cancelling'); assert.equal(cv.money.refund_to_confirm, 270); assert.equal(cv.money.refunded, 0);
  assert.equal((await c.post(`/api/bookings/${b.ref}/cancel`, {})).status, 409, 'second cancel request refused');
  const cx = db.get().prepare('SELECT id FROM booking_cancellations WHERE booking_id = ?').get(b.id).id;
  assert.equal((await admin.post(`/api/admin/cancellations/${cx}/confirm`, {})).status, 200);
  assert.equal((await admin.post(`/api/admin/cancellations/${cx}/confirm`, {})).status, 409, 'confirm twice refused');
  cv = (await c.get('/api/bookings/' + b.ref)).data.booking;
  assert.equal(cv.booking_status, 'cancelled'); assert.equal(cv.money.refund_approved, 270); assert.equal(cv.money.refunded, 0, 'approved is not yet refunded'); assert.equal(cv.due, 0);
  assert.equal((await admin.post(`/api/admin/cancellations/${cx}/refunded`, {})).status, 200);
  assert.equal((await admin.post(`/api/admin/cancellations/${cx}/refunded`, {})).status, 409, 'refund completed twice refused');
  cv = (await c.get('/api/bookings/' + b.ref)).data.booking;
  assert.equal(cv.money.refunded, 270); assert.equal(cv.money.refund_approved, 0); assert.equal(cv.money.net_paid, 0); assert.equal(cv.due, 0); assert.equal(cv.money.original_total, 540);
  assert.equal(count('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?', b.id), 1, 'one refund, never duplicated');
  assert.equal(count('SELECT COUNT(*) n FROM payments WHERE booking_id = ?', b.id), 1, 'payment history untouched (append-only)');
  assert.equal(reports.financial(time().today, DATE).revenue.booking - fin0.revenue.booking, -270 + 0, 'refund leaves the revenue');

  // fully paid, inside the 72-hour window -> cancelled at once, no refund, kept under the policy, due ৳0
  const tomorrow = await c.post('/api/bookings', { activity: 'badminton', date: day(1), start_minute: H(22), duration_minutes: 60, unit_code: 'badminton_court_1' });
  assert.equal(tomorrow.status, 201, JSON.stringify(tomorrow.data));
  const tb = idOf(tomorrow.data.booking.reference);
  const tot = row(tb).total_amount;
  await cash(tb, tot); assert.equal((await approve(tb)).status, 200);
  r = await c.post(`/api/bookings/${tomorrow.data.booking.reference}/cancel`, { reason: 'SAMPLE' });
  assert.equal(r.status, 200); assert.equal(r.data.requested, false); assert.equal(r.data.refund_eligible, false);
  cv = (await c.get('/api/bookings/' + tomorrow.data.booking.reference)).data.booking;
  assert.equal(cv.booking_status, 'cancelled'); assert.equal(cv.due, 0); assert.equal(cv.money.kept_under_policy, tot); assert.equal(cv.money.refunded + cv.money.refund_approved, 0);
  assert.equal(count('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?', tb), 0);
});

// v8.26.3 reports count by the venue's business day (06:00–06:00), so "today" here is that day too (the calendar date made
// the refund check fail between midnight and 06:00).
const time = () => ({ today: require('../src/time').businessDate() });
