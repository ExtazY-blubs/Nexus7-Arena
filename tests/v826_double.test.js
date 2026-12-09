'use strict';
// v8.26 In-place navigation, Back/Forward, background refresh and double clicks must never perform an action twice.
// The browser also ignores a second click while a save is on its way, but the server is the real guard: each action is
// checked against the booking / payment / refund as it is NOW. Here every action is sent twice at the same moment
// (double click, two open tabs) on SAMPLE data — no real money moves.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;

let owner;
const one = (sql, ...a) => db.get().prepare(sql).get(...a);
const count = (sql, ...a) => one(sql, ...a).n;
const idOf = (ref) => one('SELECT id FROM bookings WHERE reference = ?', ref).id;
const twice = (fn) => Promise.all([fn(), fn()]);
let slot = 7;
async function booking(c) {
  c = c || await T.newCustomer();
  const r = await c.post('/api/bookings', { activity: 'football', date: day(8), start_minute: H(slot++), duration_minutes: H(1) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { c, ref: r.data.booking.reference, id: idOf(r.data.booking.reference), total: r.data.booking.total, advance: r.data.booking.advance };
}

before(async () => { await T.start(); owner = await T.newStaff('super_admin', 'v826_owner'); });
after(() => T.stop());

test('hold: the same request twice at once (one Idempotency-Key) makes one booking', async () => {
  const c = await T.newCustomer();
  const body = { activity: 'football', date: day(8), start_minute: H(slot++), duration_minutes: H(1) };
  const key = 'k_v826_double_000000001';
  const [a, b] = await twice(() => c.req('POST', '/api/bookings', body, { 'Idempotency-Key': key }));
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.data.booking.reference, b.data.booking.reference);
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'booking.create' AND entity_id = ?`, String(idOf(a.data.booking.reference))), 1);
  assert.equal(count(`SELECT COUNT(*) n FROM bookings WHERE customer_id = (SELECT customer_id FROM bookings WHERE reference = ?)`, a.data.booking.reference), 1);
});

test('payment verification sent twice: verified once (the repeat is a no-op), one audit entry, the amount counts once', async () => {
  const b = await booking();
  const p = await b.c.pay(`/api/bookings/${b.ref}/payments`, { method: 'bkash', amount: b.advance, trx_id: 'V826DBL001', sender_number: '01712345678' });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  const pid = one(`SELECT id FROM payments WHERE trx_id = 'V826DBL001'`).id;
  const [r1, r2] = await twice(() => owner.post(`/api/admin/payments/${pid}/decide`, { decision: 'verified' }));
  assert.ok([r1.status, r2.status].every((x) => x === 200 || x === 409), `${r1.status} ${r2.status}`);
  assert.equal(one('SELECT status FROM payments WHERE id = ?', pid).status, 'verified');
  assert.equal(count(`SELECT COUNT(*) n FROM notifications WHERE event = 'payment_verified' AND recipient_type = 'customer' AND recipient_id = (SELECT customer_id FROM bookings WHERE id = ?)`, b.id), 1, 'one message');
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE action LIKE 'payment.%verif%' AND entity_id = ?`, String(pid)), 1);
  const bk = (await b.c.get(`/api/bookings/${b.ref}`)).data.booking;
  assert.equal(bk.paid, b.advance, 'the advance counts once');
});

test('approval sent twice: one approval, one voucher, one "approved" message', async () => {
  const b = await booking();
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: b.advance, note: 'SAMPLE cash' })).status, 201);
  const n0 = count(`SELECT COUNT(*) n FROM notifications WHERE event = 'booking_approved'`);
  const [r1, r2] = await twice(() => owner.post(`/api/admin/bookings/${b.id}/status`, { to: 'approved' }));
  assert.ok([r1.status, r2.status].includes(200), `${r1.status} ${r2.status}`);
  assert.ok([r1.status, r2.status].every((s) => s === 200 || s === 409), `${r1.status} ${r2.status}`);
  assert.equal(one('SELECT booking_status FROM bookings WHERE id = ?', b.id).booking_status, 'approved');
  assert.equal(count('SELECT COUNT(*) n FROM vouchers WHERE booking_id = ?', b.id), 1);
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'booking.approved' AND entity_id = ?`, String(b.id)), 1);
  assert.equal(count(`SELECT COUNT(*) n FROM notifications WHERE event = 'booking_approved'`) - n0, 1);
});

test('customer cancellation sent twice: cancelled once', async () => {
  const b = await booking();
  const [r1, r2] = await twice(() => b.c.post(`/api/bookings/${b.ref}/cancel`, { reason: 'SAMPLE: double click' }));
  assert.ok([r1.status, r2.status].includes(200) && [r1.status, r2.status].every((x) => x === 200 || x === 409), `${r1.status} ${r2.status}`);
  assert.equal(one('SELECT booking_status FROM bookings WHERE id = ?', b.id).booking_status, 'cancelled');
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE action IN ('booking.cancelled', 'booking.cancel_request') AND entity_id = ?`, String(b.id)), 1);
});

test('refund: request, approve and "paid" each sent twice — one refund, paid out once, history kept', async () => {
  const b = await booking();
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: b.advance, note: 'SAMPLE cash' })).status, 201);
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/status`, { to: 'cancelled', reason: 'SAMPLE: pitch closed' })).status, 200);
  const [q1, q2] = await twice(() => b.c.post(`/api/bookings/${b.ref}/refund-request`, { method: 'cash' }));
  assert.deepEqual([q1.status, q2.status].sort(), [201, 409], `${q1.status} ${q2.status}`);
  const rf = one('SELECT id FROM refunds WHERE booking_id = ?', b.id).id;
  assert.equal(count('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?', b.id), 1);
  const [a1, a2] = await twice(() => owner.post(`/api/admin/refunds/${rf}/approve`, {}));
  assert.deepEqual([a1.status, a2.status].sort(), [200, 409], `${a1.status} ${a2.status}`);
  const [p1, p2] = await twice(() => owner.post(`/api/admin/refunds/${rf}/paid`, {}));
  assert.deepEqual([p1.status, p2.status].sort(), [200, 409], `${p1.status} ${p2.status}`);
  assert.equal(one('SELECT status FROM refunds WHERE id = ?', rf).status, 'paid');
  assert.equal(count(`SELECT COUNT(*) n FROM audit_logs WHERE action LIKE 'refund.%paid%' AND entity_id = ?`, String(rf)), 1);
  assert.equal(count('SELECT COUNT(*) n FROM payments WHERE booking_id = ?', b.id) >= 1, true, 'the original payment row stays (append-only)');
});

test('reads never change anything: GET pages and lists twice leave the data as it was', async () => {
  const b = await booking();
  const snap = () => JSON.stringify([one('SELECT booking_status, payment_status, updated_at FROM bookings WHERE id = ?', b.id), count('SELECT COUNT(*) n FROM audit_logs'), count('SELECT COUNT(*) n FROM payments')]);
  const s0 = snap();
  await twice(() => b.c.get(`/api/bookings/${b.ref}`));
  await twice(() => owner.get('/api/admin/bookings?status=pending&page=1'));
  await twice(() => owner.get(`/api/admin/bookings/${b.id}`));
  await twice(() => owner.get('/api/admin/badges'));
  for (const p of ['/', '/shop.html', '/book.html', '/availability.html']) await twice(() => b.c.get(p));
  assert.equal(snap(), s0);
});
