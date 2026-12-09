'use strict';
// v8.20 booking/hold creation is safe against double taps, retries and races (server state, not just the UI).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, newStaff, newGuest, day } = T;

let admin;
const D = () => day(3);
before(async () => {
  await T.start();
  admin = await newStaff('super_admin', 'owner_idem');
  for (const [code, normal, peak] of [['football', 1500, 1800], ['mini_bar_football', 800, 1000]]) {
    assert.equal((await admin.post(`/api/admin/facilities/${code}/quick-rates`, { normal, peak, peak_start: 19, peak_end: 23, weekend: null, active: true })).status, 200);
  }
});
after(() => T.stop());

const post = (c, url, body, key) => c.req('POST', url, body, key ? { 'Idempotency-Key': key } : {});
const n = (where, ...a) => db.get().prepare(`SELECT COUNT(*) n FROM bookings WHERE ${where}`).get(...a).n;

test('same Idempotency-Key twice (double tap / retry after a dropped connection) = one hold, same reference', async () => {
  const g = await newGuest('01712000001');
  const body = { activity: 'football', date: D(), start_minute: 17 * 60, duration_minutes: 60, name: 'Sample Guest' };
  const a = await post(g, '/api/bookings', body, 'k_retry_0000000000001');
  const b = await post(g, '/api/bookings', body, 'k_retry_0000000000001');
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.data.booking.reference, b.data.booking.reference);
  assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal(n("guest_mobile = '01712000001' AND booking_status = 'pending'"), 1);
});

test('a key used by someone else is refused (cannot read another person\'s booking)', async () => {
  const g1 = await newGuest('01712000002'), g2 = await newGuest('01712000003');
  const body = { activity: 'football', date: D(), start_minute: 15 * 60, duration_minutes: 60, name: 'Sample Guest' };
  assert.equal((await post(g1, '/api/bookings', body, 'k_shared_00000000000001')).status, 201);
  const r = await post(g2, '/api/bookings', { ...body, start_minute: 14 * 60 }, 'k_shared_00000000000001');
  assert.equal(r.status, 409); assert.equal(r.data.error, 'idempotency_conflict');
  assert.equal((await post(g1, '/api/bookings', body, 'bad key!')).status, 400, 'malformed keys are rejected');
});

test('two people race for the last free resource: exactly one hold, the other gets slot_taken', async () => {
  const g1 = await newGuest('01712000004'), g2 = await newGuest('01712000005');
  const body = { activity: 'football', date: D(), start_minute: 20 * 60, duration_minutes: 60, name: 'Sample Guest' };
  const [a, b] = await Promise.all([post(g1, '/api/bookings', body, 'k_race_a_000000000001'), post(g2, '/api/bookings', body, 'k_race_b_000000000001')]);
  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [201, 409], JSON.stringify([a.data, b.data]));
  const lose = a.status === 409 ? a : b;
  assert.equal(lose.data.error, 'slot_taken');
  const s = T.time.toEpoch(D(), 20 * 60);
  assert.equal(n("activity = 'football' AND start_at = ? AND booking_status IN ('pending','approved','on_hold')", s), 1);
});

test('Mini Bar: the two zones book independently; full-turf football conflicts with both', async () => {
  const g = await newGuest('01712000006');
  const at = 11 * 60;
  const z1 = await post(g, '/api/bookings', { activity: 'mini_bar_football', date: D(), start_minute: at, duration_minutes: 60, name: 'Sample Guest' }, 'k_zone_a_00000000001');
  const z2 = await post(g, '/api/bookings', { activity: 'mini_bar_football', date: D(), start_minute: at, duration_minutes: 60, name: 'Sample Guest' }, 'k_zone_b_00000000001');
  assert.equal(z1.status, 201); assert.equal(z2.status, 201, 'second zone is independent: ' + JSON.stringify(z2.data));
  assert.notEqual(z1.data.booking.unit_labels, z2.data.booking.unit_labels);
  const ft = await post(g, '/api/bookings', { activity: 'football', date: D(), start_minute: at, duration_minutes: 60, name: 'Sample Guest' }, 'k_turf_000000000001');
  assert.equal(ft.status, 409, 'full turf needs both zones');
  const avail = (await g.get(`/api/public/availability?activity=football&date=${D()}`)).data;
  assert.notEqual(avail.slots.find((x) => x.minute === at).state, 'open');
});

test('coupon removed → the quote returns to the full price', async () => {
  const g = await newGuest('01712000007');
  const q = { activity: 'football', date: D(), start_minute: 9 * 60, duration_minutes: 60 };
  const full = (await g.post('/api/public/quote', q)).data;
  const bad = (await g.post('/api/public/quote', { ...q, coupon_code: 'NOPE-SAMPLE' })).data;
  const back = (await g.post('/api/public/quote', q)).data;
  assert.ok(bad.coupon_error, 'unknown coupon is explained, not silently applied');
  assert.equal(back.total, full.total); assert.equal(back.advance, full.advance);
});
