'use strict';
// Section 11: real ratings and reviews. All names and comments here are SAMPLE test data.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, Client, newCustomer, newStaff, day, H } = T;

let admin, manager, staffUser;
before(async () => {
  await T.start();
  admin = await newStaff('super_admin', 'rv_owner');
  manager = await newStaff('manager');
  staffUser = await newStaff('staff');
  await admin.patch('/api/admin/settings', { reviews_min_count: 3 });
});
after(() => T.stop());

let n = 0;
/** Booking by customer c, moved into the past and marked completed by staff (test-only time shift). */
async function completedBooking(c) {
  const k = n++;
  const r = await c.post('/api/bookings', { activity: 'football', date: day(1 + (k % 12)), start_minute: H(6 + Math.floor(k / 12)), duration_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference);
  const adv = db.get().prepare('SELECT advance_amount FROM bookings WHERE id = ?').get(b.id).advance_amount;
  assert.equal((await admin.post(`/api/admin/bookings/${b.id}/payments`, { method: 'cash', amount: adv })).status, 201); // v8.25 advance before approval
  assert.equal((await admin.post(`/api/admin/bookings/${b.id}/status`, { to: 'approved' })).status, 200);
  const past = Math.floor(Date.now() / 1000) - 7200;
  db.get().prepare('UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?').run(past, past + 3600, b.id); // SAMPLE: pretend it was played
  assert.equal((await admin.post(`/api/admin/bookings/${b.id}/status`, { to: 'completed' })).status, 200);
  return r.data.booking.reference;
}

test('only the customer of a completed booking can review it, once', async () => {
  const a = await newCustomer(), b = await newCustomer();
  // Not completed yet → refused
  const pending = await a.post('/api/bookings', { activity: 'cricket', date: day(13), start_minute: H(8), duration_minutes: 60 });
  assert.equal((await a.post('/api/me/reviews', { reference: pending.data.booking.reference, rating: 5 })).status, 409);
  const ref = await completedBooking(a);
  assert.equal((await b.post('/api/me/reviews', { reference: ref, rating: 1 })).status, 404, 'another customer cannot review it');
  assert.equal((await new Client().post('/api/me/reviews', { reference: ref, rating: 5 })).status, 401, 'guests cannot post reviews');
  assert.equal((await a.post('/api/me/reviews', { reference: ref, rating: 6 })).status, 400);
  const ok = await a.post('/api/me/reviews', { reference: ref, rating: 5, comment: 'SAMPLE: great lights' });
  assert.equal(ok.status, 201);
  assert.equal((await a.post('/api/me/reviews', { reference: ref, rating: 4 })).status, 409, 'one review per booking');
  const list = await a.get('/api/me/bookings?tab=history');
  const row = list.data.bookings.find((x) => x.reference === ref);
  assert.equal(row.review.rating, 5); assert.equal(row.can_review, false);
  assert.throws(() => db.get().prepare('UPDATE reviews SET rating = 1').run(), /cannot be edited/);
  assert.throws(() => db.get().prepare('DELETE FROM reviews').run(), /kept/);
});

test('rating is hidden until enough real reviews exist ("New" before that)', async () => {
  const before = await new Client().get('/api/public/reviews');
  assert.equal(before.data.enough, false); assert.equal(before.data.average, null); assert.equal(before.data.count, null);
  assert.deepEqual(before.data.items, []);
  for (const rating of [4, 3]) { const c = await newCustomer(); await c.post('/api/me/reviews', { reference: await completedBooking(c), rating }); }
  const after = await new Client().get('/api/public/reviews');
  assert.equal(after.data.enough, true); assert.equal(after.data.count, 3); assert.equal(after.data.average, 4);
  assert.ok(after.data.items.every((x) => !/01\d{9}/.test(`${x.name} ${x.comment}`) && !('mobile' in x) && !('customer_id' in x)), 'no mobile numbers or ids in public reviews');
  assert.match(after.data.items[0].name, /^Sample( \w\.)?$/);
});

test('admin can hide abusive reviews with a reason; it is audited and leaves the public numbers', async () => {
  const id = db.get().prepare(`SELECT id FROM reviews WHERE rating = 3`).get().id;
  assert.equal((await staffUser.post(`/api/admin/reviews/${id}/status`, { status: 'hidden', reason: 'x' })).status, 403);
  assert.equal((await manager.post(`/api/admin/reviews/${id}/status`, { status: 'hidden' })).status, 400, 'reason required');
  assert.equal((await manager.post(`/api/admin/reviews/${id}/status`, { status: 'hidden', reason: 'SAMPLE: abusive language' })).status, 200);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'review.hide' AND entity_id = ?`).get(String(id)));
  const pub = await new Client().get('/api/public/reviews');
  assert.equal(pub.data.enough, false, 'only 2 visible reviews left, below the minimum of 3');
  assert.equal((await admin.post(`/api/admin/reviews/${id}/status`, { status: 'visible' })).status, 200);
  assert.equal((await new Client().get('/api/public/reviews')).data.average, 4);
});

test('venue location is fixed by the shared config; other contact settings stay editable and public', async () => {
  for (const b of [{ venue_lat: 'abc' }, { venue_lat: '23.5' }, { venue_lng: '90.1' }, { map_url: 'https://example.com' }]) assert.equal((await admin.patch('/api/admin/settings', b)).status, 400, JSON.stringify(b));
  assert.equal((await admin.patch('/api/admin/settings', { business_city_en: 'Gazipur' })).status, 200);
  const info = await new Client().get('/api/public/info');
  assert.equal(info.data.settings.venue_lat, '23.9890879'); assert.equal(info.data.settings.venue_lng, '90.4316026');
  assert.equal(info.data.settings.business_city_en, 'Gazipur');
});
