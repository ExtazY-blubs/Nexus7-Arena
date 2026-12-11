'use strict';
// v8.28 Manual (offline) bookings and slot availability stay in step with the website, and every change is announced
// through /api/public/slots-rev so open pages refresh within seconds:
//  - staff pick a date, facility and time and reserve it for an offline customer -> that slot (only) is taken online
//  - no double booking from any side; other dates, times and courts are untouched
//  - cancelling (staff or customer) or releasing a block frees exactly that slot again
//  - an unpaid online hold that runs out frees the slot on the next check
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, Client, newCustomer, newStaff, day, H } = T;

let admin, guest;
before(async () => { await T.start(); admin = await newStaff('super_admin', 'sync_owner'); guest = new Client(); });
after(() => T.stop());

const rev = async () => (await guest.get('/api/public/slots-rev')).data.rev;
const slotOf = async (activity, date, h) => {
  const b = (await guest.get('/api/public/board?date=' + date)).data;
  return b.facilities.find((f) => f.code === activity).slots.find((s) => s.minute === H(h));
};
const fb = (date, h) => ({ activity: 'football', date, start_minute: H(h), duration_minutes: 60 });
const walkIn = (date, h, extra = {}) => admin.post('/api/admin/bookings', { ...fb(date, h), customer_name: 'Sample Walk-in', customer_mobile: '01933333333', source: 'walk_in', approve: false, ...extra });

test('slots-rev is tiny, never cached, and answers for guests', async () => {
  const r = await guest.get('/api/public/slots-rev');
  assert.equal(r.status, 200);
  assert.match(r.data.rev, /^[0-9a-z]+\.\d+$/);
  assert.equal(await rev(), r.data.rev, 'nothing changed -> same value');
});

test('a manual booking takes exactly that slot online; cancelling frees it again', async () => {
  const d = day(5), r0 = await rev();
  const w = await walkIn(d, 10);
  assert.equal(w.status, 201, JSON.stringify(w.data));
  assert.notEqual(await rev(), r0, 'open pages are told at once');
  assert.notEqual((await slotOf('football', d, 10)).state, 'open', '10:00 on that date is no longer free online');
  assert.equal((await slotOf('football', d, 11)).state, 'open', '11:00 the same day is untouched');
  assert.equal((await slotOf('football', day(6), 10)).state, 'open', '10:00 the next day is untouched');
  // no double booking: an online customer, a guest-style second walk-in, and the overlapping cricket (same turf)
  const c = await newCustomer();
  const on = await c.post('/api/bookings', fb(d, 10));
  assert.equal(on.status, 409); assert.equal(on.data.error, 'slot_taken');
  assert.equal((await walkIn(d, 10)).status, 409, 'a second staff booking of the same slot is refused too');
  assert.equal((await c.post('/api/bookings', { activity: 'cricket', date: d, start_minute: H(10), duration_minutes: 60 })).status, 409);
  // staff cancel -> free again for everyone, announced
  const r1 = await rev();
  const x = await admin.post(`/api/admin/bookings/${w.data.booking.id}/status`, { to: 'cancelled', reason: 'SAMPLE: customer phoned to cancel' });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  assert.notEqual(await rev(), r1);
  assert.equal((await slotOf('football', d, 10)).state, 'open', 'the cancelled slot is free online again');
  assert.equal((await c.post('/api/bookings', fb(d, 10))).status, 201, 'and can be booked online');
});

test('a customer cancelling online frees the slot for staff and announces it', async () => {
  const d = day(7), c = await newCustomer();
  const b = await c.post('/api/bookings', fb(d, 15));
  assert.equal(b.status, 201);
  assert.equal((await walkIn(d, 15)).status, 409, 'staff cannot double-book a slot held online');
  const r0 = await rev();
  const x = await c.post(`/api/bookings/${b.data.booking.reference}/cancel`, { reason: 'SAMPLE' });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  assert.notEqual(await rev(), r0);
  assert.equal((await slotOf('football', d, 15)).state, 'open');
  assert.equal((await walkIn(d, 15)).status, 201, 'staff can now take it for an offline customer');
});

test('one court of several: the others stay bookable; a block shows as unavailable and its release frees it', async () => {
  const d = day(8);
  const p = (u) => ({ activity: 'pool_8ball', date: d, start_minute: H(16), duration_minutes: 30, unit_code: u, players: 2 });
  const w = await admin.post('/api/admin/bookings', { ...p('pool_table_1'), customer_name: 'Sample Walk-in', customer_mobile: '01944444441', source: 'walk_in' });
  assert.equal(w.status, 201, JSON.stringify(w.data));
  const s = await slotOf('pool_8ball', d, 16);
  assert.equal(s.state, 'open'); assert.equal(s.free_units, s.total_units - 1, 'one table fewer');
  const c = await newCustomer();
  assert.equal((await c.post('/api/bookings', p('pool_table_1'))).status, 409, 'that table is taken');
  assert.equal((await c.post('/api/bookings', p('pool_table_2'))).status, 201, 'another table is fine');
  // maintenance block on the turf: unavailable online, then released
  const r0 = await rev();
  const m = await admin.post('/api/admin/maintenance', { unit_code: 'turf', date: d, start_minute: H(7), end_minute: H(8), note: 'SAMPLE: line marking' });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  assert.notEqual(await rev(), r0);
  assert.equal((await slotOf('football', d, 7)).state, 'maintenance');
  assert.equal((await c.post('/api/bookings', fb(d, 7))).status, 409);
  assert.equal((await slotOf('football', d, 8)).state, 'open', 'the hour after is untouched');
  const r1 = await rev();
  assert.equal((await admin.req('DELETE', '/api/admin/maintenance/' + m.data.id, { reason: 'SAMPLE: done' })).status, 200);
  assert.notEqual(await rev(), r1);
  assert.equal((await slotOf('football', d, 7)).state, 'open');
});

test('an unpaid online hold that ran out is freed by the next slots check', async () => {
  const d = day(9), c = await newCustomer();
  const b = await c.post('/api/bookings', fb(d, 18));
  assert.equal(b.status, 201);
  assert.notEqual((await slotOf('football', d, 18)).state, 'open');
  const ref = b.data.booking.reference;
  db.get().prepare('UPDATE bookings SET hold_expires_at = ? WHERE reference = ?').run(db.now() - 5, ref);
  const r0 = (await guest.get('/api/public/slots-rev')).data.rev; // this check releases the lapsed hold ...
  assert.equal(db.get().prepare('SELECT booking_status FROM bookings WHERE reference = ?').get(ref).booking_status, 'expired');
  assert.equal(await rev(), r0, '... and its value already includes that change');
  assert.equal((await slotOf('football', d, 18)).state, 'open');
});

test('a closed day set by staff is announced too', async () => {
  const r0 = await rev();
  assert.equal((await admin.post('/api/admin/holidays', { date: day(11), name_en: 'SAMPLE closed', kind: 'closed' })).status, 200);
  assert.notEqual(await rev(), r0);
});
