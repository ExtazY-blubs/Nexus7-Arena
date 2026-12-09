'use strict';
// v6.3 owner list: advance per sport, pool players, Hand Cash, voucher lists + gate scanner, swimming capacity,
// recurring custom days with several slots, guest with picture code (never unlocks other bookings).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db, day, H } = T;
const settings = require('../src/settings');

before(async () => { await T.start(); });
after(() => T.stop());

const cleanLimits = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'booking_create:%' OR bucket LIKE 'guest_%' OR bucket LIKE 'captcha%' OR bucket LIKE 'hand_cash%'`).run();

test('advance per sport: Football ৳500, Cricket ৳500, Mini Bar ৳300; others keep the general rule; admin can change it', async () => {
  const adv = db.get().prepare('UPDATE activities SET advance_amount = ? WHERE code = ?');
  adv.run(500, 'football'); adv.run(500, 'cricket'); adv.run(300, 'mini_bar_football');
  try {
    const c = await T.newCustomer();
    const q = async (a, extra = {}) => (await c.post('/api/public/quote', { activity: a, date: day(6), start_minute: H(16), duration_minutes: a === 'mini_bar_football' || a === 'badminton' ? 60 : 120, ...extra })).data;
    assert.equal((await q('football')).advance, 500);
    assert.equal((await q('cricket')).advance, 500);
    assert.equal((await q('mini_bar_football')).advance, 300);
    const bd = await q('badminton');
    assert.equal(bd.advance, Math.ceil(bd.total * settings.get('advance_value') / 100), 'general rule');
    cleanLimits();
    const r = await c.post('/api/bookings', { activity: 'football', date: day(6), start_minute: H(16), duration_minutes: 120 });
    assert.equal(r.status, 201); assert.equal(r.data.booking.advance, 500);
    const pub = (await new Client().get('/api/public/info')).data.activities.find((a) => a.code === 'football');
    assert.equal(pub.advance_amount, 500);
    const owner = await T.newStaff('super_admin');
    assert.equal((await owner.patch('/api/admin/activities/cricket', { advance_amount: 700 })).status, 200);
    assert.equal((await q('cricket')).advance, 700);
    assert.equal((await owner.patch('/api/admin/activities/cricket', { advance_amount: -5 })).status, 400);
  } finally { db.get().prepare('UPDATE activities SET advance_amount = NULL').run(); }
});

test('8-Ball Pool: 2, 3 or 4 players must be chosen; shown on the booking', async () => {
  const c = await T.newCustomer(); cleanLimits();
  const base = { activity: 'pool_8ball', date: day(7), start_minute: H(15), duration_minutes: 30 };
  assert.equal((await c.post('/api/bookings', base)).status, 400);
  assert.equal((await c.post('/api/bookings', { ...base, players: 5 })).status, 400);
  assert.equal((await c.post('/api/bookings', { ...base, players: 1 })).status, 400);
  const r = await c.post('/api/bookings', { ...base, players: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.booking.players, 3);
  const owner = await T.newStaff('super_admin');
  assert.equal((await owner.get('/api/admin/bookings/' + db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference).id)).data.players, 3);
});

test('Hand Cash: customer chooses it (slot kept longer, staff alerted); staff record it as a verified Hand Cash payment', async () => {
  const c = await T.newCustomer(); cleanLimits();
  const r = await c.post('/api/bookings', { activity: 'badminton', date: day(8), start_minute: H(17), duration_minutes: 60 });
  const ref = r.data.booking.reference;
  const b0 = db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(ref);
  let h = await c.post(`/api/bookings/${ref}/hand-cash`);
  assert.equal(h.status, 200, JSON.stringify(h.data));
  const b1 = db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(ref);
  assert.ok(b1.hand_cash_at); assert.ok(b1.hold_expires_at > b0.hold_expires_at, 'slot kept longer');
  assert.equal((await c.get('/api/bookings/' + ref)).data.booking.hand_cash, true);
  assert.equal((await new Client().post(`/api/bookings/${ref}/hand-cash`)).status, 404); // not your booking
  const staff = await T.newStaff('super_admin');
  const p = await staff.post(`/api/admin/bookings/${b1.id}/payments`, { method: 'cash', amount: b1.advance_amount });
  assert.ok([200, 201].includes(p.status), JSON.stringify(p.data));
  const pay = db.get().prepare(`SELECT * FROM payments WHERE booking_id = ? ORDER BY id DESC LIMIT 1`).get(b1.id);
  assert.equal(pay.method, 'cash'); assert.equal(pay.status, 'verified'); assert.ok(pay.receipt_no); assert.equal(pay.trx_id, null);
  assert.equal(db.get().prepare(`SELECT name_en FROM payment_methods WHERE code = 'cash'`).get().name_en, 'Cash at Counter'); // v8.4 name
});

test('vouchers: admin list ties each voucher to its own booking + customer; gate scan checks everything; one check-in only', async () => {
  const a = await T.newCustomer(), b = await T.newCustomer(); cleanLimits();
  const staff = await T.newStaff('super_admin');
  // v8.26.3 counted on the venue's business day (06:00–06:00), as the app does: after midnight the date is still the day
  // before and minutes run past 24:00 (badminton is open until 03:00). It used the calendar date and failed after midnight.
  const bday = T.time.businessDate();
  const mk = async (c, start) => {
    const r = await c.post('/api/bookings', { activity: 'badminton', date: bday, start_minute: start, duration_minutes: 60 });
    const bk = db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(r.data.booking.reference);
    await staff.post(`/api/admin/bookings/${bk.id}/payments`, { method: 'cash', amount: bk.total_amount });
    const ap = await staff.post(`/api/admin/bookings/${bk.id}/status`, { to: 'approved' });
    assert.ok([200, 201].includes(ap.status), JSON.stringify(ap.data));
    return bk;
  };
  const nowMin = Math.floor((db.now() - T.time.toEpoch(bday, 0)) / 60); // minutes since 00:00 of the business day
  const start = Math.floor(nowMin / 60) * 60 + 60; // next hour on the grid (within 60 minutes): check-in is open
  const hours = db.get().prepare(`SELECT open_minute, close_minute FROM activities WHERE code = 'badminton'`).get();
  if (start < hours.open_minute || start + 60 > hours.close_minute) return; // badminton closed then (03:00–06:00) or closing
  const ba = await mk(a, start);
  const list = (await staff.get('/api/admin/vouchers?q=' + encodeURIComponent(ba.reference))).data.vouchers;
  assert.equal(list.length, 1); assert.equal(list[0].reference, ba.reference);
  const ca = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(ba.customer_id);
  assert.equal(list[0].customer_name, ca.full_name); assert.equal(list[0].customer_code, ca.customer_code);
  const mine = (await a.get('/api/me/vouchers')).data.vouchers;
  assert.ok(mine.some((v) => v.voucher_no === list[0].voucher_no)); assert.ok(!(await b.get('/api/me/vouchers')).data.vouchers.some((v) => v.voucher_no === list[0].voucher_no));
  const tok = db.get().prepare('SELECT qr_token FROM vouchers WHERE booking_id = ?').get(ba.id).qr_token;
  let s = await staff.get('/api/admin/vouchers/scan/' + encodeURIComponent('https://x.example/v/' + tok));
  assert.equal(s.data.found, true); assert.equal(s.data.can_checkin, true, JSON.stringify(s.data.checks));
  assert.deepEqual(s.data.checks.map((c) => c.key), ['staff', 'voucher', 'approved', 'not_cancelled', 'payment', 'facility', 'time', 'first_checkin']);
  assert.equal((await staff.post('/api/admin/vouchers/checkin/' + tok)).status, 200);
  assert.equal((await staff.post('/api/admin/vouchers/checkin/' + tok)).status, 409, 'never twice');
  s = await staff.get('/api/admin/vouchers/scan/' + tok);
  assert.equal(s.data.can_checkin, false); assert.match(s.data.message, /ALREADY CHECKED IN/);
  assert.equal((await staff.get('/api/admin/vouchers/scan/not-a-real-token')).data.found, false);
  const cashier = await T.newStaff('cashier');
  assert.ok([403, 200].includes((await cashier.get('/api/admin/vouchers/scan/' + tok)).status));
});

test('swimming pool: 20 per hour by default; admin can change it; full slots cannot be overbooked', async () => {
  assert.equal(db.get().prepare(`SELECT capacity FROM resources WHERE code = 'swimming_pool'`).get().capacity, 20);
  const owner = await T.newStaff('super_admin');
  assert.equal((await owner.patch('/api/admin/resources/swimming_pool', { capacity: 3 })).status, 200);
  try {
    const c = await T.newCustomer(); cleanLimits();
    const b = { activity: 'swimming', date: day(9), start_minute: H(10), duration_minutes: 60 };
    assert.equal((await c.post('/api/bookings', { ...b, quantity: 2 })).status, 201);
    assert.equal((await c.post('/api/bookings', { ...b, quantity: 2 })).status, 409, 'only 1 place left');
    assert.equal((await c.post('/api/bookings', { ...b, quantity: 1 })).status, 201);
  } finally { await owner.patch('/api/admin/resources/swimming_pool', { capacity: 20 }); }
});

test('recurring custom days: several days a week and several slots a day; overlapping times refused', async () => {
  const c = await T.newCustomer();
  const start = day(14), end = day(27); // two full weeks
  const p = await c.post('/api/recurring/preview', { activity: 'badminton', pattern: 'custom', start_date: start, end_date: end, duration_minutes: 60, week_slots: { 6: [H(17), H(19)], 1: [H(18)], 3: [H(18)], 5: [H(9), H(11)] } });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal(p.data.rows.length, 12, '6 sessions a week × 2 weeks');
  const sat = p.data.rows.filter((r) => T.time.parts(T.time.toEpoch(r.date, 720)).dow === 6);
  assert.deepEqual([...new Set(sat.map((r) => r.start_minute))], [H(17), H(19)]);
  const bad = await c.post('/api/recurring/preview', { activity: 'badminton', pattern: 'custom', start_date: start, end_date: end, duration_minutes: 120, week_slots: { 6: [H(17), H(18)] } });
  assert.equal(bad.status, 400); assert.equal(bad.data.error, 'slots_overlap');
  const mk = await c.post('/api/me/recurring', { activity: 'badminton', pattern: 'custom', start_date: start, end_date: end, duration_minutes: 60, week_slots: { 6: [H(17), H(19)], 1: [H(18)] } });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const series = mk.data.series || mk.data;
  const s = (await c.get('/api/me/recurring/' + series.code)).data.series || (await c.get('/api/me/recurring/' + series.code)).data;
  assert.equal(s.sessions.length, 6);
  assert.match(s.time_label, /each/);
});

test('guest without a code (Gmail/SMS not connected): picture code only; sees only its own bookings', async () => {
  settings.set('go_live', true);
  try {
    cleanLimits();
    // someone else's earlier guest booking with that number stays private
    const other = db.get().prepare(`SELECT id, reference FROM bookings WHERE customer_id IS NULL LIMIT 1`).get();
    const g = new Client();
    const cap = (await g.get('/api/auth/captcha')).data;
    const r = await g.post('/api/auth/guest/quick', { name: 'Quick Guest', mobile: '01733445566', captcha_token: cap.token, captcha_answer: cap._answer });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const me = (await g.get('/api/auth/me')).data;
    assert.equal(me.guest_quick_mobile, '01733445566'); assert.equal(me.guest_verified_mobile, null);
    const bk = await g.post('/api/bookings', { activity: 'badminton', date: day(10), start_minute: H(20), duration_minutes: 60, name: 'Quick Guest' });
    assert.equal(bk.status, 201, JSON.stringify(bk.data));
    assert.equal(db.get().prepare('SELECT guest_verified FROM bookings WHERE reference = ?').get(bk.data.booking.reference).guest_verified, 0);
    assert.equal((await g.get('/api/bookings/' + bk.data.booking.reference)).status, 200);
    if (other) assert.equal((await g.get('/api/bookings/' + other.reference)).status, 404);
    assert.equal((await g.post('/api/guest/track', { reference: bk.data.booking.reference })).status, 401, 'tracking by number still needs a code');
    // when a code CAN be sent, the picture-code shortcut is closed
    settings.set('email_provider', 'http'); settings.set('email_http_url', 'https://mail.example.test/x'); settings.set('email_last_test', { ok: true, at: db.now() });
    const cap2 = (await g.get('/api/auth/captcha')).data;
    assert.equal((await g.post('/api/auth/guest/quick', { name: 'X', mobile: '01733445567', captcha_token: cap2.token, captcha_answer: cap2._answer })).status, 409);
  } finally { settings.set('go_live', false); settings.set('email_provider', 'none'); settings.set('email_http_url', ''); settings.set('email_last_test', null); }
});
