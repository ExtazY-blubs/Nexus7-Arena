'use strict';
// v8.2 Batch 1: dd/mm/yy formatter, recurring month plans (1–12 months × 1–2 days, up to 104 dates) with ONE grouped
// notification, one-tap Confirm all, per-date customer cancel with the 72-hour rule, the two-button cancellation workflow
// (Confirm Cancellation → Cancelled (Refund Pending) → Refund Completed ✓), the slot-freed broadcast (deduplicated per
// bulk cancel), the Gate Checker dashboard permission and gate lookup by master voucher / mobile.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H, time } = T;
const slotFreed = require('../src/slotFreed');
const push = require('../src/push');

let owner, desk;
const custId = (c) => db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
const notes = (id, ev) => db.get().prepare(`SELECT * FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? AND event = ? ORDER BY id`).all(id, ev);
const dow = (d) => time.parts(time.toEpoch(d, 720)).dow;

before(async () => {
  await T.start();
  owner = await T.newStaff('super_admin', 'v82_owner');
  desk = await T.newStaff('booking_staff', 'v82_desk');
  const t = db.now();
  db.get().prepare(`INSERT INTO pricing_rules(activity, label, rate_per_hour, start_minute, end_minute, days_mask, priority, active, is_sample, created_at, updated_at) VALUES ('badminton', 'normal', 500, 0, 1440, 127, 0, 1, 1, ?, ?)`).run(t, t);
});
after(() => T.stop());

test('one date format: dd/mm/yy from the shared Asia/Dhaka formatter', () => {
  const e = time.toEpoch('2026-12-03', 18 * 60);
  assert.equal(time.fmtDate(e), '03/12/26');
  assert.equal(time.fmtYmd('2027-01-09'), '09/01/27');
  assert.match(time.fmtDateTime(e), /^03\/12\/26 6:00 PM$/);
});

test('recurring month plan: 12 months × 2 days ≈ 104 dates, 1–2 days only, ONE grouped notification, one-tap Confirm all', async () => {
  const c = await T.newCustomer();
  const id = custId(c);
  const start = day(4);
  const mask = (1 << dow(start)) | (1 << dow(day(6)));
  const base = { activity: 'badminton', months: 12, weekdays_mask: mask, start_date: start, start_minute: H(6), duration_minutes: 60 };
  const pv = await c.post('/api/recurring/preview', base);
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.ok(pv.data.rows.length >= 102 && pv.data.rows.length <= 106, `got ${pv.data.rows.length} dates`);
  assert.ok(pv.data.rows.every((r) => !r.ok || /^\d{2}\/\d{2}\/\d{2}$/.test(r.label)), 'dates in dd/mm/yy');
  assert.ok(pv.data.total > 0);
  assert.equal((await c.post('/api/recurring/preview', { ...base, months: 13 })).status, 400);
  assert.equal((await c.post('/api/recurring/preview', { ...base, weekdays_mask: mask | (1 << ((dow(start) + 1) % 7)) })).status, 400, 'at most 2 days a week');
  const one = await c.post('/api/recurring/preview', { ...base, months: 1, weekdays_mask: 1 << dow(start) });
  assert.ok(one.data.rows.length >= 4 && one.data.rows.length <= 5);

  const before = notes(id, 'booking_received').length;
  const mk = await c.post('/api/me/recurring', base);
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const s = mk.data.series;
  assert.ok(s.occurrences >= 100);
  assert.equal(notes(id, 'booking_received').length - before, 1, 'ONE grouped notification for the whole series');
  assert.match(notes(id, 'booking_received').pop().body_en, /\d{2}\/\d{2}\/\d{2} – \d{2}\/\d{2}\/\d{2}/);

  // master voucher (web data + PDF) for the owner only
  const v = await c.get(`/api/me/recurring/${s.code}/voucher`);
  assert.equal(v.status, 200); assert.equal(v.data.dates.length, s.occurrences); assert.match(v.data.qr_svg, /<svg/);
  const pdf = await c.get(`/api/me/recurring/${s.code}/voucher.pdf`);
  assert.equal(pdf.status, 200); assert.match(pdf.headers.get('content-type'), /pdf/);
  const other = await T.newCustomer();
  assert.equal((await other.get(`/api/me/recurring/${s.code}/voucher`)).status, 404);

  // one-tap Confirm all (needs the verified advance first: payment and approval stay separate)
  assert.equal((await owner.post(`/api/admin/recurring/${s.id}/approve`, {})).status, 409);
  assert.equal((await owner.post(`/api/admin/recurring/${s.id}/payments`, { method: 'cash', amount: s.advance })).status, 201);
  const ap = await owner.post(`/api/admin/recurring/${s.id}/approve`, {});
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.approved, s.occurrences);
  assert.equal(notes(id, 'booking_approved').length, 1, 'one approval message, not one per date');
});

test('customer cancels single dates: ≥72 h only; owed dates become ONE request; staff confirm the batch once; ONE slot-freed alert', async () => {
  const c = await T.newCustomer(); const id = custId(c);
  const watcher = await T.newCustomer(); const wid = custId(watcher);
  db.get().prepare(`INSERT INTO push_subscriptions(customer_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)`).run(wid, 'https://push.example.invalid/v82-' + wid, 'p'.repeat(60), 'a'.repeat(20), db.now());
  const start = day(1);
  const mask = (1 << dow(start)) | (1 << dow(day(5)));
  const mk = await c.post('/api/me/recurring', { activity: 'badminton', months: 2, weekdays_mask: mask, start_date: start, start_minute: H(8), duration_minutes: 60 });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const s = mk.data.series;
  assert.equal((await owner.post(`/api/admin/recurring/${s.id}/payments`, { method: 'cash', amount: s.total })).status, 201);
  assert.equal((await owner.post(`/api/admin/recurring/${s.id}/approve`, {})).status, 200);
  let view = (await c.get('/api/me/recurring/' + s.code)).data.series;
  const near = view.sessions.find((x) => x.date_cancel.why === 'within_window');
  assert.ok(near, 'a date inside 72 hours is shown as not cancellable, with the reason');
  assert.equal((await c.post(`/api/me/recurring/${s.code}/cancel-dates`, { refs: [near.reference] })).status, 409);
  const far = view.sessions.filter((x) => x.date_cancel.can).slice(-2);
  assert.equal(far.length, 2);

  const sentBefore = slotFreed.sent.length;
  const reqBefore = notes(id, 'booking_cancelled').length;
  const r = await c.post(`/api/me/recurring/${s.code}/cancel-dates`, { refs: far.map((x) => x.reference), reason: 'Exams' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.results.every((x) => x.requested), 'paid dates → cancellation request; the slots stay held');
  assert.equal(slotFreed.sent.length, sentBefore, 'nothing freed yet');
  assert.equal(notes(id, 'booking_cancelled').length - reqBefore, 1, 'one grouped message for the request');
  assert.match(notes(id, 'booking_cancelled').pop().body_bn, /সর্বোচ্চ ১ ঘণ্টার মধ্যে/);

  const list = (await owner.get('/api/admin/cancellations?status=requested')).data.cancellations.filter((x) => x.series_code === s.code);
  assert.equal(list.length, 2); assert.equal(list[0].batch_size, 2); assert.equal(list[0].label, 'Cancellation requested');
  const pushBefore = push.sent.length;
  const cf = await owner.post(`/api/admin/cancellations/${list[0].id}/confirm`, {});
  assert.equal(cf.status, 200, JSON.stringify(cf.data)); assert.equal(cf.data.confirmed, 2, 'one tap confirms the whole bulk request');
  assert.equal(slotFreed.sent.length - sentBefore, 1, 'ONE slot-freed broadcast for both dates (deduplicated)');
  const msg = slotFreed.sent[slotFreed.sent.length - 1];
  assert.equal(msg.bookings.length, 2); assert.match(msg.bodyEn, /2 slots free again/); assert.match(msg.link, /^\/book\.html\?activity=badminton&date=/);
  assert.match(msg.bodyEn, /\d{2}\/\d{2}\/\d{2}/);
  assert.equal(notes(wid, 'slot_freed').length, 1, 'every other player gets the in-app alert once');
  assert.equal(notes(id, 'slot_freed').length, 0, 'not the player who cancelled');
  assert.ok(push.sent.slice(pushBefore).some((p) => p.customerId === wid && p.payload.url.startsWith('/book.html')), 'web push to subscribed devices');
  const after1 = (await owner.get('/api/admin/cancellations')).data.cancellations.filter((x) => x.series_code === s.code);
  assert.ok(after1.every((x) => x.status === 'refund_pending' && x.label === 'Cancelled (Refund Pending)'));
  for (const x of far) assert.equal(db.get().prepare('SELECT booking_status FROM bookings WHERE reference = ?').get(x.reference).booking_status, 'cancelled');

  const rf = await owner.post(`/api/admin/cancellations/${after1[0].id}/refunded`, {});
  assert.equal(rf.status, 200); assert.equal(rf.data.refunded, 2);
  const done = notes(id, 'refund_update').pop();
  assert.equal(done.title_en, 'Refund Completed'); assert.equal(done.title_bn, 'রিফান্ড সম্পন্ন হয়েছে');
  assert.ok((await owner.get('/api/admin/cancellations')).data.cancellations.filter((x) => x.series_code === s.code).every((x) => x.label === '✓ Refunded'));
});

test('an unpaid booking cancelled by its owner frees the slot at once and tells everyone else once', async () => {
  const c = await T.newCustomer(); const id = custId(c);
  const w = await T.newCustomer(); const wid = custId(w);
  const b = await c.post('/api/bookings', { activity: 'badminton', date: day(9), start_minute: H(10), duration_minutes: 60 });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  const n0 = slotFreed.sent.length;
  const x = await c.post(`/api/bookings/${b.data.booking.reference}/cancel`, {});
  assert.equal(x.status, 200); assert.equal(x.data.requested, false);
  assert.equal(x.data.booking.booking_status, 'cancelled');
  assert.equal(slotFreed.sent.length - n0, 1);
  assert.equal(notes(wid, 'slot_freed').length >= 1, true); assert.equal(notes(id, 'slot_freed').length, 0);
  // the customer view of a paid booking shows the request state
  const d = await c.post('/api/bookings', { activity: 'badminton', date: day(10), start_minute: H(10), duration_minutes: 60 });
  const bid = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(d.data.booking.reference).id;
  await owner.post(`/api/admin/bookings/${bid}/payments`, { method: 'cash', amount: 300 });
  assert.equal((await c.post(`/api/bookings/${d.data.booking.reference}/cancel`, {})).data.requested, true);
  const g = (await c.get(`/api/bookings/${d.data.booking.reference}`)).data.booking;
  assert.equal(g.cancellation.status, 'requested'); assert.equal(g.can_cancel, false);
});

test('Gate Checker dashboard: gate role lands there; others need gate_checker_access (Super Admin toggle); lookup by mobile', async () => {
  const gateC = await T.newStaff('gate_checker', 'v82_gate');
  const d = await gateC.get('/api/admin/gate/dashboard');
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.match(d.data.business_date, /^\d{2}\/\d{2}\/\d{2}$/);
  assert.deepEqual(Object.keys(d.data.kpi).sort(), ['checked_in', 'due_now', 'remaining', 'total', 'with_due']);
  assert.equal((await desk.get('/api/admin/gate/dashboard')).status, 403, 'booking staff without the switch');
  assert.equal((await gateC.get('/api/admin/bookings')).status, 403, 'gate checkers see only the gate');

  // Super Admin switches it on for the desk member
  const deskId = db.get().prepare(`SELECT id FROM staff WHERE username = 'v82_desk'`).get().id;
  const acc = (await owner.get(`/api/admin/staff/${deskId}/access`)).data;
  assert.ok(acc.groups.some(([g, ps]) => g === 'Gate' && ps.includes('gate_checker_access')), 'the toggle is listed');
  assert.equal((await desk.put(`/api/admin/staff/${deskId}/access`, { perms: [...acc.effective, 'gate_checker_access'] })).status, 403, 'only the Super Admin can switch it');
  assert.equal((await owner.put(`/api/admin/staff/${deskId}/access`, { perms: [...acc.effective, 'gate_checker_access'] })).status, 200);
  assert.equal((await desk.get('/api/admin/gate/dashboard')).status, 200);

  // manual lookup: booking ID and mobile number (today's booking)
  const c = await T.newCustomer();
  const b = await c.post('/api/bookings', { activity: 'badminton', date: day(8), start_minute: H(15), duration_minutes: 60 });
  const ref = b.data.booking.reference;
  const byRef = await gateC.get('/api/admin/gate/scan?ref=' + ref);
  assert.equal(byRef.status, 200); assert.equal(byRef.data.reference, ref); assert.equal(byRef.data.ok, false, 'not approved → RED');
  // move it to today so the mobile lookup (today's arrivals) finds it
  const bid = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id;
  db.get().prepare('UPDATE bookings SET booking_date = ? WHERE id = ?').run(time.businessDate(db.now()), bid);
  const byMobile = await gateC.get('/api/admin/gate/scan?ref=' + c.mobile);
  assert.equal(byMobile.status, 200, JSON.stringify(byMobile.data)); assert.equal(byMobile.data.reference, ref);
});
