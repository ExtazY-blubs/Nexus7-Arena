'use strict';
// v8.4 Payment methods side by side + Admin gateway toggles: Cash at Counter works without TrxID / screenshot, bKash needs
// both, Rocket / Nagad / Card are locked until the Admin switches them on (RBAC + audit), and the server refuses any
// payment with a switched-off method (400 "Selected payment method is currently unavailable.").
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;

const UNAVAILABLE = 'Selected payment method is currently unavailable.';
let owner, manager, cust, slot = 0;
const clear = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'payment_submit%' OR bucket LIKE 'hand_cash%' OR bucket LIKE 'booking_create%'`).run();
async function book() {
  clear(); slot++;
  const r = await cust.post('/api/bookings', { activity: 'football', date: day(3 + Math.floor(slot / 8)), start_minute: H(8 + (slot % 8)), duration_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.booking;
}
const methods = async () => Object.fromEntries((await cust.get('/api/public/info')).data.payment_methods.map((m) => [m.code, m]));
const fields = (b, method, trx) => ({ method, amount: b.advance, trx_id: trx, contact_number: '01712345678' });
let trxN = 0;
const trx = () => 'PM' + String(++trxN).padStart(8, '0'); // exactly 10 characters

before(async () => {
  await T.start();
  owner = await T.newStaff('super_admin', 'pm_owner');
  manager = await T.newStaff('manager', 'pm_manager');
  cust = await T.newCustomer();
  db.get().prepare(`UPDATE payment_methods SET receiving_number = '01712000000' WHERE code IN ('nagad','rocket') AND receiving_number IS NULL`).run();
});
after(() => T.stop());

test('defaults: Cash at Counter + bKash usable; Rocket, Nagad and Card listed but locked', async () => {
  const m = await methods();
  assert.equal(m.cash.usable, true); assert.equal(m.cash.kind, 'counter'); assert.equal(m.cash.name_bn, 'কাউন্টারে ক্যাশ পেমেন্ট');
  assert.equal(m.bkash.usable, true); assert.equal(m.bkash.kind, 'wallet');
  for (const c of ['rocket', 'nagad', 'card']) assert.equal(m[c].usable, false, c);
  assert.equal(m.card.kind, 'counter');
  assert.match(m.card.name_bn, /কার্ড/);
});

test('Cash at Counter: proceeds without TrxID or screenshot', async () => {
  const b = await book();
  const r = await cust.post(`/api/bookings/${b.reference}/hand-cash`, { method: 'cash' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(db.get().prepare('SELECT hand_cash_at FROM bookings WHERE reference = ?').get(b.reference).hand_cash_at);
  assert.equal(db.get().prepare('SELECT COUNT(*) n FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = ?').get(b.reference).n, 0, 'nothing to verify yet');
});

test('bKash requires TrxID and screenshot', async () => {
  const b = await book();
  const noShot = await cust.pay(`/api/bookings/${b.reference}/payments`, fields(b, 'bkash', trx()), null);
  assert.equal(noShot.status, 400); assert.equal(noShot.data.error, 'screenshot_required');
  const noTrx = await cust.pay(`/api/bookings/${b.reference}/payments`, fields(b, 'bkash', ''));
  assert.equal(noTrx.status, 400);
});

test('switched-off Rocket / Nagad / Card are refused by the server with 400 and the exact message', async () => {
  for (const c of ['rocket', 'nagad']) {
    const b = await book();
    const r = await cust.pay(`/api/bookings/${b.reference}/payments`, fields(b, c, trx()));
    assert.equal(r.status, 400, c); assert.equal(r.data.message, UNAVAILABLE, c);
  }
  const b = await book();
  const r = await cust.post(`/api/bookings/${b.reference}/hand-cash`, { method: 'card' });
  assert.equal(r.status, 400); assert.equal(r.data.message, UNAVAILABLE);
  assert.equal(db.get().prepare('SELECT hand_cash_at FROM bookings WHERE reference = ?').get(b.reference).hand_cash_at, null);
});

test('Admin toggles (RBAC + audit): switching Nagad and Card on unlocks them at checkout at once; off locks again', async () => {
  assert.equal((await manager.patch('/api/admin/payment-methods/nagad', { enabled: true })).status, 403, 'manager has no payment_methods.edit');
  for (const c of ['nagad', 'card']) assert.equal((await owner.patch('/api/admin/payment-methods/' + c, { enabled: true })).status, 200, c);
  let m = await methods();
  assert.equal(m.nagad.usable, true); assert.equal(m.card.usable, true);
  const b = await book();
  assert.equal((await cust.post(`/api/bookings/${b.reference}/hand-cash`, { method: 'card' })).status, 200);
  const audits = db.get().prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'payment_method.update' AND entity_id IN ('nagad','card')`).get().n;
  assert.ok(audits >= 2);
  // bKash switched off: refused at once
  assert.equal((await owner.patch('/api/admin/payment-methods/bkash', { enabled: false })).status, 200);
  const b2 = await book();
  const r = await cust.pay(`/api/bookings/${b2.reference}/payments`, fields(b2, 'bkash', trx()));
  assert.equal(r.status, 400); assert.equal(r.data.message, UNAVAILABLE);
  m = await methods();
  assert.equal(m.bkash.usable, false);
  for (const c of ['bkash']) await owner.patch('/api/admin/payment-methods/' + c, { enabled: true });
  for (const c of ['nagad', 'card']) await owner.patch('/api/admin/payment-methods/' + c, { enabled: false });
});
