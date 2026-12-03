'use strict';
// v8.1.1 A customer whose paid booking was cancelled by the venue can ask for their money back. The request is only a
// request: staff approve it, then pay it out (a TrxID or a request never moves money by itself). Late customer
// cancellations follow the policy (no request), nobody else can ask on your booking, and one live refund per booking.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;

before(async () => { await T.start(); });
after(() => T.stop());

let slot = 8;
async function paidBooking(c, owner, daysAhead = 6) {
  const r = await c.post('/api/bookings', { activity: 'football', date: day(daysAhead), start_minute: H(slot++), duration_minutes: H(1) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = r.data.booking;
  const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(b.reference).id;
  const p = await owner.post(`/api/admin/bookings/${id}/payments`, { method: 'cash', amount: 500 });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  return { ref: b.reference, id };
}

test('venue cancels a paid booking: the customer can ask for a refund, staff approve and pay it', async () => {
  const owner = await T.newStaff('super_admin');
  const c = await T.newCustomer();
  const { ref, id } = await paidBooking(c, owner);
  let d = (await c.get(`/api/bookings/${ref}`)).data;
  assert.equal(d.refund_request.can, false, 'no refund while the booking is still live');
  assert.equal((await c.post(`/api/bookings/${ref}/refund-request`, { method: 'cash' })).status, 409);

  assert.equal((await owner.post(`/api/admin/bookings/${id}/status`, { to: 'cancelled', reason: 'Pitch closed for repairs' })).status, 200);
  d = (await c.get(`/api/bookings/${ref}`)).data;
  assert.equal(d.refund_request.can, true); assert.equal(d.refund_request.amount, 500);

  // validation: a phone-wallet refund needs a number
  let r = await c.post(`/api/bookings/${ref}/refund-request`, { method: 'bkash', to_number: '123' });
  assert.equal(r.status, 400); assert.ok(r.data.fields.to_number);
  r = await c.post(`/api/bookings/${ref}/refund-request`, { method: 'bank' });
  assert.equal(r.status, 400); assert.ok(r.data.fields.method);

  // somebody else cannot ask on my booking
  const other = await T.newCustomer();
  assert.equal((await other.post(`/api/bookings/${ref}/refund-request`, { method: 'cash' })).status, 404);

  r = await c.post(`/api/bookings/${ref}/refund-request`, { method: 'bkash', to_number: '01712345678', note: 'Please send to my bKash' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.refund.status, 'requested'); assert.equal(r.data.refund.amount, 500);
  assert.match(r.data.refund.reason, /bKash 01712345678/);
  assert.equal(r.data.refund_request.can, false, 'only one live refund');
  assert.equal((await c.post(`/api/bookings/${ref}/refund-request`, { method: 'cash' })).status, 409);

  // a request alone never changes the money: still paid until staff approve
  assert.equal(db.get().prepare('SELECT payment_status FROM bookings WHERE id = ?').get(id).payment_status !== 'refunded', true);
  const list = (await owner.get('/api/admin/refunds?status=requested')).data.refunds;
  const rf = list.find((x) => x.booking_id === id);
  assert.ok(rf, 'staff see it in Refund requests'); assert.equal(rf.origin, 'customer_request');
  assert.equal((await owner.post(`/api/admin/refunds/${rf.id}/approve`, {})).status, 200);
  assert.equal((await owner.post(`/api/admin/refunds/${rf.id}/paid`, {})).status, 200);
  d = (await c.get(`/api/bookings/${ref}`)).data;
  assert.equal(d.refunds[0].status, 'paid');
  assert.equal(d.booking.payment_status, 'refunded');
  const aud = db.get().prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'refund.request' AND entity_id = ?`).get(String(rf.id)).n;
  assert.equal(aud, 1, 'the request is audit-logged');
});

test('a late customer cancellation follows the policy: no refund request', async () => {
  const owner = await T.newStaff('super_admin');
  const c = await T.newCustomer();
  const { ref } = await paidBooking(c, owner, 1); // starts within the 72-hour window
  const x = await c.post(`/api/bookings/${ref}/cancel`, { reason: 'Cannot come' });
  assert.equal(x.status, 200, JSON.stringify(x.data)); assert.equal(x.data.refund_requested, false);
  const d = (await c.get(`/api/bookings/${ref}`)).data;
  assert.equal(d.refund_request.can, false); assert.equal(d.refund_request.why, 'late_cancel');
  assert.equal((await c.post(`/api/bookings/${ref}/refund-request`, { method: 'cash' })).status, 409);
});

test('a rejected refund can be asked for again; an unpaid cancelled booking has nothing to refund', async () => {
  const owner = await T.newStaff('super_admin');
  const c = await T.newCustomer();
  const { ref, id } = await paidBooking(c, owner);
  await owner.post(`/api/admin/bookings/${id}/status`, { to: 'rejected', reason: 'Double booked' });
  assert.equal((await c.post(`/api/bookings/${ref}/refund-request`, { method: 'cash' })).status, 201);
  const rf = db.get().prepare('SELECT id FROM refunds WHERE booking_id = ?').get(id).id;
  assert.equal((await owner.post(`/api/admin/refunds/${rf}/reject`, { note: 'Paid back in cash already (SAMPLE test)' })).status, 200);
  assert.equal((await c.get(`/api/bookings/${ref}`)).data.refund_request.can, true);
  assert.equal(db.get().prepare('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?').get(id).n, 1, 'history kept (append-only)');

  const r = await c.post('/api/bookings', { activity: 'football', date: day(7), start_minute: H(9), duration_minutes: H(1) });
  const id2 = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference).id;
  await owner.post(`/api/admin/bookings/${id2}/status`, { to: 'cancelled', reason: 'test' });
  const st = (await c.get(`/api/bookings/${r.data.booking.reference}`)).data.refund_request;
  assert.equal(st.can, false); assert.equal(st.why, 'nothing');
});
