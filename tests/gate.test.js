'use strict';
// v7.3 gate check-in + game sessions: server-side decisions only; partly paid = no entry; atomic single check-in;
// facility / time / cancellation / authorisation checks; session timer on server time, extend / end, auto-complete.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day } = T;

before(async () => { await T.start(); });
after(() => T.stop());

let owner, gateStaff;
/** An approved booking happening right now (times moved onto "now" so the test runs at any hour). */
async function liveBooking({ activity = 'football', pay = 'part', mobile } = {}) {
  owner = owner || await T.newStaff('super_admin');
  const r = await owner.post('/api/admin/bookings', { activity, date: day(3), start_minute: 10 * 60, duration_minutes: activity === 'badminton' ? 60 : 120,
    customer_name: 'Gate Tester (SAMPLE)', customer_mobile: mobile || '0181' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0') });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  let b = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(r.data.booking.id);
  // v8.25 approval needs the verified advance: record it (part = just the advance, full = everything), then approve.
  const amount = pay === 'full' ? b.total_amount : b.advance_amount;
  assert.ok(pay === 'full' || amount < b.total_amount, 'part payment must leave a balance');
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount })).status, 201);
  const ap = await owner.post(`/api/admin/bookings/${b.id}/status`, { to: 'approved' });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  b = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(b.id);
  const now = db.now(), start = now - 600, end = start + (b.end_at - b.start_at);
  db.get().prepare('UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?').run(start, end, b.id);
  db.get().prepare(`UPDATE reservations SET start_at = ?, end_at = ? WHERE booking_id = ?`).run(start, end, b.id);
  db.get().prepare(`UPDATE reservation_units SET start_at = ?, end_at = ? WHERE reservation_id IN (SELECT id FROM reservations WHERE booking_id = ?)`).run(start, end, b.id);
  const v = db.get().prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(b.id);
  return { b: db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(b.id), token: v.qr_token, v };
}

test('QR carries only a random code; partly paid = PARTIALLY PAID and NOT PERMITTED; full payment opens entry', async () => {
  gateStaff = await T.newStaff('booking_staff');
  const { b, token } = await liveBooking({ pay: 'part' });
  assert.match(token, /^[A-Za-z0-9_-]{20,}$/); assert.ok(!token.includes(b.reference));
  const counter = await T.newStaff('counter_staff');
  assert.equal((await counter.get('/api/admin/gate/scan?token=' + token)).status, 403, 'unauthorised staff');
  let s = (await gateStaff.get('/api/admin/gate/scan?token=' + token)).data;
  assert.equal(s.payment_status, 'PARTIALLY PAID'); assert.equal(s.entry_permission, 'NOT PERMITTED');
  assert.equal(s.message, 'ENTRY NOT ALLOWED — PAYMENT INCOMPLETE');
  assert.ok(s.paid > 0 && s.due > 0); assert.equal(s.customer.name, 'Gate Tester (SAMPLE)'); assert.ok(s.customer.phone);
  for (const k of ['reference', 'facility', 'date', 'start', 'end', 'duration_label', 'total', 'booking_status', 'checkin_status']) assert.ok(s[k] != null, k);
  assert.equal(s.session.status, 'NOT STARTED');
  const no = await gateStaff.post('/api/admin/gate/checkin', { token });
  assert.equal(no.status, 409); assert.equal(no.data.message, 'ENTRY NOT ALLOWED — PAYMENT INCOMPLETE');
  // the old v6.3 address follows the same rule
  assert.equal((await gateStaff.post('/api/admin/vouchers/checkin/' + token)).status, 409);
  // balance paid and verified -> FULLY PAID, ৳0 due, entry permitted
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: s.due })).status, 201);
  s = (await gateStaff.get('/api/admin/gate/scan?token=' + token)).data;
  assert.equal(s.payment_status, 'FULLY PAID'); assert.equal(s.due, 0); assert.equal(s.entry_permission, 'PERMITTED');
  // wrong gate
  const wrong = (await gateStaff.get(`/api/admin/gate/scan?token=${token}&facility=cricket`)).data;
  assert.equal(wrong.entry_permission, 'NOT PERMITTED'); assert.equal(wrong.failed, 'facility');
  // typed booking reference works as the fallback
  const byRef = (await gateStaff.get('/api/admin/gate/scan?ref=' + b.reference.toLowerCase())).data;
  assert.equal(byRef.reference, b.reference); assert.equal(byRef.entry_permission, 'PERMITTED'); assert.equal(byRef.via, 'reference');
  assert.equal((await gateStaff.get('/api/admin/gate/scan?token=not-a-real-token-123456')).data.found, false);
});

test('check-in is atomic (two phones at once: one wins), records staff + time, starts the server-side session', async () => {
  const { b, token } = await liveBooking({ pay: 'full' });
  const other = await T.newStaff('booking_staff');
  const [r1, r2] = await Promise.all([gateStaff.post('/api/admin/gate/checkin', { token, facility: 'football' }), other.post('/api/admin/gate/checkin', { ref: b.reference })]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const row = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(b.id);
  assert.ok(row.checked_in_at && row.checked_in_by); assert.equal(row.session_status, 'running'); assert.equal(row.session_ends_at, row.end_at);
  const again = (await gateStaff.get('/api/admin/gate/scan?token=' + token)).data;
  assert.equal(again.checkin_status, 'CHECKED IN'); assert.equal(again.entry_permission, 'NOT PERMITTED'); assert.equal(again.failed, 'first_checkin');
  const audit = db.get().prepare(`SELECT new_values FROM audit_logs WHERE action = 'booking.checkin' AND entity_id = ?`).all(String(b.id));
  assert.equal(audit.length, 1); const nv = JSON.parse(audit[0].new_values);
  assert.equal(nv.reference, b.reference); assert.equal(nv.facility, 'football'); assert.ok(nv.staff_id && nv.at);
});

test('session: customer sees the live countdown from server time; extend / end need permission; auto-complete; history append-only', async () => {
  const c = await T.newCustomer();
  const { b, token } = await liveBooking({ pay: 'full', mobile: c.mobile });
  assert.equal((await gateStaff.post('/api/admin/gate/checkin', { token })).status, 200);
  const ov = (await c.get('/api/me/overview')).data;
  assert.equal(ov.sessions.length, 1); assert.ok(ov.sessions[0].remaining_seconds > 0); assert.ok(ov.server_now);
  assert.equal((await c.get('/api/bookings/' + b.reference)).data.booking.session.status, 'running');
  const viewer = await T.newStaff('viewer');
  assert.equal((await viewer.post(`/api/admin/gate/sessions/${b.id}/extend`, { minutes: 15 })).status, 403);
  const ex = await gateStaff.post(`/api/admin/gate/sessions/${b.id}/extend`, { minutes: 15, reason: 'Paid for 15 more minutes' });
  assert.equal(ex.status, 200, JSON.stringify(ex.data));
  const r1 = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(b.id);
  assert.equal(r1.session_ends_at, r1.end_at + 900);
  // the end time passes on the server -> COMPLETED (no client involved)
  db.get().prepare('UPDATE bookings SET session_ends_at = ? WHERE id = ?').run(db.now() - 1, b.id);
  const board = (await gateStaff.get('/api/admin/gate/sessions')).data;
  assert.equal(board.sessions.find((x) => x.booking_id === b.id).status, 'COMPLETED');
  assert.deepEqual(db.get().prepare('SELECT kind FROM session_events WHERE booking_id = ? ORDER BY id').all(b.id).map((e) => e.kind), ['start', 'extend', 'complete']);
  assert.throws(() => db.get().prepare('UPDATE session_events SET reason = ? WHERE booking_id = ?').run('x', b.id), /append-only/);
  assert.throws(() => db.get().prepare('DELETE FROM session_events WHERE booking_id = ?').run(b.id), /append-only/);
  // ending a running session early needs a reason
  const t2 = await liveBooking({ pay: 'full', activity: 'badminton' });
  assert.equal((await gateStaff.post('/api/admin/gate/checkin', { token: t2.token })).status, 200);
  assert.equal((await gateStaff.post(`/api/admin/gate/sessions/${t2.b.id}/end`, {})).status, 400);
  assert.equal((await gateStaff.post(`/api/admin/gate/sessions/${t2.b.id}/end`, { reason: 'Injury — players left' })).status, 200);
  assert.equal(db.get().prepare('SELECT session_status FROM bookings WHERE id = ?').get(t2.b.id).session_status, 'terminated');
});

test('cancelled or refunded bookings are never let in', async () => {
  const { b, token } = await liveBooking({ pay: 'full', activity: 'cricket' });
  assert.equal((await owner.post(`/api/admin/bookings/${b.id}/status`, { to: 'cancelled', reason: 'Customer called to cancel' })).status, 200);
  const s = (await gateStaff.get('/api/admin/gate/scan?token=' + token)).data;
  assert.equal(s.entry_permission, 'NOT PERMITTED'); assert.match(s.message, /CANCELLED|NO VALID VOUCHER/);
  assert.equal((await gateStaff.post('/api/admin/gate/checkin', { token })).status, 409);
});
