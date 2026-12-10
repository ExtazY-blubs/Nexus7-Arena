'use strict';
// v8.27 full booking calendar: /api/public/days validates one exact date or a bounded month inside the Admin-set booking
// window (business date .. business date + booking_window_days, inclusive). Existing callers get the same first-31 list.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day } = T;
const settings = require('../src/settings');
const time = require('../src/time');

let c, act;
before(async () => {
  await T.start();
  c = new T.Client();
  act = db.get().prepare("SELECT code FROM activities WHERE active = 1 LIMIT 1").get().code;
});
after(() => { settings.set('booking_window_days', 14); T.stop(); });

test('no parameters: same first min(window+1, 31) days as before, plus today/last/window_days', async () => {
  settings.set('booking_window_days', 14);
  const r = await c.get('/api/public/days?activity=' + act);
  assert.equal(r.status, 200);
  assert.equal(r.data.days.length, 15);
  assert.equal(r.data.days[0].date, time.businessDate());
  assert.equal(r.data.today, time.businessDate());
  assert.equal(r.data.last, day(14));
  assert.equal(r.data.window_days, 14);
  assert.equal(r.data.requested, undefined);
  settings.set('booking_window_days', 60);
  assert.equal((await c.get('/api/public/days?activity=' + act)).data.days.length, 31, 'still capped at 31 for old callers');
});

test('?date= says whether that exact date is bookable and why not — the last day is inclusive', async () => {
  settings.set('booking_window_days', 14);
  const q = async (d) => (await c.get(`/api/public/days?activity=${act}&date=${d}`)).data;
  assert.deepEqual((await q(day(14))).requested, { date: day(14), ok: true, reason: null, holiday: null });
  assert.equal((await q(day(15))).requested.reason, 'too_far');
  assert.equal((await q(day(-1))).requested.reason, 'past');
  assert.equal((await q('2026-02-30')).requested.reason, 'invalid');
  assert.equal((await q('nonsense')).requested.reason, 'invalid');
  db.get().prepare("INSERT INTO holidays(date, name_en, name_bn, kind) VALUES (?, 'SAMPLE maintenance', NULL, 'closed') ON CONFLICT(date) DO UPDATE SET kind = 'closed'").run(day(5));
  const cl = await q(day(5));
  assert.equal(cl.requested.ok, false); assert.equal(cl.requested.reason, 'closed'); assert.equal(cl.requested.holiday.name_en, 'SAMPLE maintenance');
  db.get().prepare('DELETE FROM holidays WHERE date = ?').run(day(5));
});

test('a bookable date beyond the first 31 is validated and added, never replaced by another date', async () => {
  settings.set('booking_window_days', 60);
  const r = (await c.get(`/api/public/days?activity=${act}&date=${day(45)}`)).data;
  assert.equal(r.requested.ok, true);
  assert.equal(r.requested.date, day(45));
  assert.ok(r.days.some((x) => x.date === day(45)));
  assert.equal(r.last, day(60));
});

test('?month= returns that month clipped to [today, last]; activity optional; bad month is 400', async () => {
  settings.set('booking_window_days', 14);
  const today = time.businessDate(), last = day(14);
  const m1 = (await c.get('/api/public/days?month=' + today.slice(0, 7))).data;
  assert.equal(m1.days[0].date, today);
  assert.ok(m1.days.every((x) => x.date >= today && x.date <= last && x.date.startsWith(today.slice(0, 7))));
  const far = (await c.get('/api/public/days?month=2099-01')).data;
  assert.deepEqual(far.days, []);
  assert.equal((await c.get('/api/public/days?month=2026-13')).status, 400);
  const withAct = (await c.get(`/api/public/days?activity=${act}&month=${last.slice(0, 7)}`)).data;
  assert.equal(withAct.activity, act);
  assert.ok(withAct.days.some((x) => x.date === last));
});

test('the board always lists the chosen day\'s own notices, even far ahead', async () => {
  settings.set('booking_window_days', 60);
  for (let i = 1; i <= 11; i++) db.get().prepare("INSERT INTO holidays(date, name_en, kind) VALUES (?, 'SAMPLE notice', 'event') ON CONFLICT(date) DO NOTHING").run(day(i));
  db.get().prepare("INSERT INTO holidays(date, name_en, kind) VALUES (?, 'SAMPLE far event', 'event') ON CONFLICT(date) DO NOTHING").run(day(40));
  const b = (await c.get('/api/public/board?date=' + day(40))).data;
  assert.ok(b.events.some((e) => e.date === day(40) && e.name_en === 'SAMPLE far event'));
  db.get().prepare("DELETE FROM holidays WHERE name_en LIKE 'SAMPLE %'").run();
});
