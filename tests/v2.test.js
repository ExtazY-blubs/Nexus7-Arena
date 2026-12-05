'use strict';
// v2 rules: 72-hour refund rule, one live refund, business day after midnight, shared-turf units, recurring series,
// POS shifts & stock, append-only ledgers, coupons & loyalty, editable roles, customer isolation, tournaments, sample reset.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const T = require('./helpers/setup');
const { db, Client, newCustomer, newStaff, day, H } = T;

const bookings = require('../src/bookings');
const payments = require('../src/payments');
const recurring = require('../src/recurring');
const shop = require('../src/shop');
const tournaments = require('../src/tournaments');
const discounts = require('../src/discounts');
const time = require('../src/time');

let owner, manager, desk, sales, viewer, base;
const staffRow = (u) => db.get().prepare('SELECT * FROM staff WHERE username = ?').get(u);
const book = (c, body) => c.post('/api/bookings', body);
const fb = (date, hour, hours = 1) => ({ activity: 'football', date, start_minute: H(hour), duration_minutes: H(hours) });
const idOf = (ref) => db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id;

before(async () => {
  base = await T.start();
  owner = await newStaff('super_admin', 'v2_owner');
  manager = await newStaff('manager', 'v2_manager');
  desk = await newStaff('booking_staff', 'v2_desk');
  sales = await newStaff('sales_staff', 'v2_sales');
  viewer = await newStaff('viewer', 'v2_viewer');
  // Sample rates so every facility can be booked in these tests.
  const t = db.now();
  for (const [a, r] of [['mini_bar_football', 900], ['badminton', 500], ['pool_8ball', 300], ['swimming', 250]]) {
    db.get().prepare(`INSERT INTO pricing_rules(activity, label, rate_per_hour, start_minute, end_minute, days_mask, priority, active, is_sample, created_at, updated_at) VALUES (?, 'normal', ?, 0, 1440, 127, 0, 1, 1, ?, ?)`).run(a, r, t, t);
  }
});
after(() => T.stop());

// ------------------------------------------------------------------ refunds (§13, §32): 72-hour rule, one live refund
test('cancel 72h+ before start requests a refund; less than 72h does not; only one live refund per booking', async () => {
  const c = await newCustomer();
  const far = await book(c, fb(day(6), 7));
  assert.equal(far.status, 201);
  const b1 = bookings.byRef(far.data.booking.reference);
  payments.recordFor('booking', b1.id, { method: 'cash', amount: b1.advance_amount }, { staff: staffRow('v2_desk') });
  const x = await c.post(`/api/bookings/${b1.reference}/cancel`, { reason: 'Sample: team busy' });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  // v8.2: money is owed back, so this is a cancellation REQUEST: the slot stays held until staff confirm.
  assert.equal(x.data.requested, true);
  assert.notEqual(bookings.byId(b1.id).booking_status, 'cancelled');
  const bc = db.get().prepare('SELECT * FROM booking_cancellations WHERE booking_id = ?').get(b1.id);
  assert.equal(bc.status, 'requested');
  assert.equal((await c.post(`/api/bookings/${b1.reference}/cancel`, {})).status, 409, 'one request at a time');
  // Button 1 — Confirm Cancellation (booking staff lack bookings.cancel)
  assert.equal((await desk.post(`/api/admin/cancellations/${bc.id}/confirm`, {})).status, 403);
  assert.equal((await owner.post(`/api/admin/cancellations/${bc.id}/confirm`, {})).status, 200);
  assert.equal(bookings.byId(b1.id).booking_status, 'cancelled');
  const r1 = db.get().prepare('SELECT * FROM refunds WHERE booking_id = ?').get(b1.id);
  assert.equal(r1.status, 'approved'); assert.equal(r1.amount, b1.advance_amount); assert.equal(r1.origin, 'customer_cancellation');
  assert.equal(db.get().prepare('SELECT status FROM booking_cancellations WHERE id = ?').get(bc.id).status, 'refund_pending');
  // A second refund on the same booking is refused while the first is live (DB unique index).
  assert.throws(() => payments.createRefund(bookings.byId(b1.id), { amount: 1, method: 'cash', reason: 'dup' }, { staff: staffRow('v2_owner'), canApprove: true }), (e) => ['refund_exists', 'over_refund'].includes(e.code));
  // Button 2 — Refund Completed (✓): refund paid, the booking's refund shows in its payment status.
  assert.equal((await desk.post(`/api/admin/cancellations/${bc.id}/refunded`, {})).status, 403);
  assert.equal((await owner.post(`/api/admin/cancellations/${bc.id}/refunded`, {})).status, 200);
  assert.equal(db.get().prepare('SELECT status FROM refunds WHERE id = ?').get(r1.id).status, 'paid');
  assert.equal(db.get().prepare('SELECT status FROM booking_cancellations WHERE id = ?').get(bc.id).status, 'refunded');
  assert.equal(bookings.byId(b1.id).payment_status, 'refunded');
  assert.equal((await owner.post(`/api/admin/cancellations/${bc.id}/refunded`, {})).status, 409, 'only once');
  // Inside 72 hours: cancellation is allowed but no refund is requested.
  const near = await book(c, fb(day(1), 23));
  const b2 = bookings.byRef(near.data.booking.reference);
  payments.recordFor('booking', b2.id, { method: 'cash', amount: b2.advance_amount }, { staff: staffRow('v2_desk') });
  const y = await c.post(`/api/bookings/${b2.reference}/cancel`, {});
  assert.equal(y.status, 200);
  assert.equal(db.get().prepare('SELECT COUNT(*) n FROM refunds WHERE booking_id = ?').get(b2.id).n, 0);
  const log = db.get().prepare('SELECT * FROM booking_cancellations WHERE booking_id = ?').get(b2.id);
  assert.equal(log.refund_eligible, 0);
});

test('a customer cannot cancel while a payment is still being verified', async () => {
  const c = await newCustomer();
  const r = await book(c, fb(day(7), 8));
  const ref = r.data.booking.reference;
  db.get().prepare(`UPDATE payment_methods SET enabled = 1, receiving_number = '01700000000' WHERE code = 'bkash'`).run();
  assert.equal((await c.pay(`/api/bookings/${ref}/payments`, { method: 'bkash', amount: 500, trx_id: 'V2PEND0001', sender_number: c.mobile })).status, 201);
  const x = await c.post(`/api/bookings/${ref}/cancel`, {});
  assert.equal(x.status, 409); assert.equal(x.data.error, 'payment_pending');
});

// ------------------------------------------------------------------ business day 06:00 – 03:00
test('late-night slots belong to the same business day; times outside 06:00–03:00 are refused', async () => {
  const c = await newCustomer();
  const r = await book(c, { activity: 'football', date: day(3), start_minute: H(25), duration_minutes: 60 }); // 1 AM after day(3)
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = bookings.byRef(r.data.booking.reference);
  assert.equal(b.booking_date, day(3));
  assert.equal(b.start_at, time.toEpoch(day(4), H(1)));
  assert.equal(time.businessDate(b.start_at), day(3));
  assert.equal((await book(c, { activity: 'football', date: day(4), start_minute: H(1), duration_minutes: 60 })).data.error, 'outside_hours');
  assert.equal((await book(c, { activity: 'football', date: day(3), start_minute: H(26), duration_minutes: 120 })).data.error, 'outside_hours');
  const board = await new Client().get(`/api/public/board?date=${day(3)}`);
  assert.equal(board.status, 200);
});

// ------------------------------------------------------------------ units: badminton, pool boards, mini bar vs full turf
test('single-unit facilities: one badminton court, two pool boards, mini bar halves block football and cricket', async () => {
  const a = await newCustomer(), b = await newCustomer();
  const bd = { activity: 'badminton', date: day(8), start_minute: H(18), duration_minutes: 60 };
  assert.equal((await book(a, bd)).status, 201);
  const r = await book(b, bd);
  assert.equal(r.status, 409); assert.equal(r.data.error, 'slot_taken');
  const pool = { activity: 'pool_8ball', date: day(8), start_minute: H(18), duration_minutes: 30, players: 2 };
  const p1 = await book(a, pool), p2 = await book(b, pool), p3 = await book(a, pool);
  assert.deepEqual([p1.status, p2.status, p3.status], [201, 201, 409]);
  assert.deepEqual([p1.data.booking.unit_labels, p2.data.booking.unit_labels], ['Board 01', 'Board 02']);
  const mb = await book(a, { activity: 'mini_bar_football', date: day(8), start_minute: H(20), duration_minutes: 60, unit_code: 'turf_half_b' });
  assert.equal(mb.status, 201); assert.equal(mb.data.booking.unit_labels, 'Mini Bar 02');
  assert.equal((await book(b, fb(day(8), 20))).status, 409);
  assert.equal((await book(b, { activity: 'cricket', date: day(8), start_minute: H(20), duration_minutes: 60 })).status, 409);
  assert.equal((await book(b, { activity: 'mini_bar_football', date: day(8), start_minute: H(20), duration_minutes: 60 })).data.booking.unit_labels, 'Mini Bar 01');
});

// ------------------------------------------------------------------ recurring (§12)
test('recurring series: per-occurrence bookings, advance = first 3 slots, approval needs a verified advance', async () => {
  const c = await newCustomer();
  const me = db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(c.mobile);
  const wd = new Date(day(10) + 'T00:00:00Z').getUTCDay();
  const input = { activity: 'football', pattern: 'weekly', weekdays_mask: 1 << wd, start_date: day(10), end_date: day(38), start_minute: H(6), duration_minutes: 60 };
  const pv = await c.post('/api/recurring/preview', input);
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.equal(pv.data.occurrences, 5);
  assert.equal(pv.data.min_advance, 3 * 1500);
  const s = recurring.create(input, { customerId: me.id, actor: { type: 'customer', id: me.id } });
  const occ = recurring.occurrences(s.id);
  assert.equal(occ.length, 5);
  assert.ok(occ.every((o) => o.payment_status === 'covered_by_series' && o.recurring_id === s.id));
  // The slots are really held: a normal booking on an occurrence is refused.
  assert.equal((await book(await newCustomer(), fb(day(10), 6))).status, 409);
  assert.throws(() => recurring.decide(s.id, 'approve', { staff: staffRow('v2_manager') }), (e) => e.code === 'advance_not_verified');
  payments.recordFor('recurring', s.id, { method: 'cash', amount: 4500 }, { staff: staffRow('v2_desk') });
  const res = recurring.decide(s.id, 'approve', { staff: staffRow('v2_manager') });
  assert.equal(res.approved, 5);
  assert.ok(recurring.occurrences(s.id).every((o) => o.booking_status === 'approved'));
  // Customer sees the series; another customer does not.
  assert.equal((await c.get('/api/me/recurring')).data.series.some((x) => x.code === s.code), true);
  const other = await newCustomer();
  assert.equal((await other.get('/api/me/recurring')).data.series.some((x) => x.code === s.code), false);
});

// ------------------------------------------------------------------ POS, shifts, stock (§19, §32.5)
test('POS needs an open shift; sales reduce stock; voids restore it; shift close reports the cash difference', async () => {
  const p = (await owner.post('/api/admin/items/products', { name_en: 'Sample Water', selling_price: 20, purchase_price: 12, opening_stock: 10 }));
  assert.equal(p.status, 201, JSON.stringify(p.data));
  const pid = p.data.product.id;
  const sell = () => sales.post('/api/admin/pos/sell', { items: [{ product_id: pid, qty: 3 }], method: 'cash' });
  const s0 = await sell();
  assert.equal(s0.status, 409); assert.equal(s0.data.error, 'no_shift');
  assert.equal((await sales.post('/api/admin/pos/shift/open', { opening_cash: 500 })).status, 201);
  assert.equal((await sales.post('/api/admin/pos/shift/open', { opening_cash: 500 })).status, 409);
  const s1 = await sell();
  assert.equal(s1.status, 201); assert.equal(s1.data.sale.total, 60);
  assert.match(s1.data.sale.invoice_no, /^N7-INV-\d{8}-\d{4}$/);
  assert.equal(db.get().prepare('SELECT stock_qty FROM products WHERE id = ?').get(pid).stock_qty, 7);
  // Sales staff cannot void; a manager can, and stock comes back.
  assert.equal((await sales.post(`/api/admin/items/sales/${s1.data.sale.id}/void`, { reason: 'Sample mistake' })).status, 403);
  assert.equal((await owner.post(`/api/admin/items/sales/${s1.data.sale.id}/void`, { reason: 'Sample mistake' })).status, 200);
  assert.equal(db.get().prepare('SELECT stock_qty FROM products WHERE id = ?').get(pid).stock_qty, 10);
  assert.equal((await sell()).status, 201);
  const close = await sales.post('/api/admin/pos/shift/close', { counted_cash: 550 });
  assert.equal(close.status, 200);
  assert.equal(close.data.shift.expected_cash, 560); assert.equal(close.data.shift.difference, -10);
  // Ledgers are append-only.
  assert.throws(() => db.get().prepare('UPDATE stock_movements SET qty = 99 WHERE product_id = ?').run(pid), /append-only/);
  assert.throws(() => db.get().prepare('DELETE FROM sales').run(), /void them instead/);
  assert.throws(() => db.get().prepare('UPDATE sales SET total = 1').run(), /./);
});

test('payment, refund and loyalty records cannot be edited or deleted', () => {
  const p = db.get().prepare(`SELECT id FROM payments WHERE status = 'verified' LIMIT 1`).get();
  assert.ok(p);
  assert.throws(() => db.get().prepare('UPDATE payments SET amount = 1 WHERE id = ?').run(p.id));
  assert.throws(() => db.get().prepare('DELETE FROM payments WHERE id = ?').run(p.id));
  assert.throws(() => db.get().prepare(`UPDATE payments SET status = 'rejected' WHERE id = ?`).run(p.id));
  assert.throws(() => db.get().prepare('DELETE FROM refunds').run());
  assert.throws(() => db.get().prepare('DELETE FROM audit_logs').run());
});

// ------------------------------------------------------------------ coupons & loyalty (§20)
test('coupon is applied by the server, respects the per-customer limit, and loyalty points are earned once', async () => {
  const cr = await owner.post('/api/admin/coupons', { code: 'V2SAMPLE', value_type: 'fixed', value: 200, min_amount: 1000, per_customer_limit: 1, max_uses: 10 });
  assert.equal(cr.status, 201, JSON.stringify(cr.data));
  assert.equal((await viewer.post('/api/admin/coupons', { code: 'NOPE1', value_type: 'fixed', value: 1 })).status, 403);
  const c = await newCustomer();
  const q = await c.post('/api/public/quote', { ...fb(day(12), 7), coupon_code: 'v2sample' });
  assert.equal(q.data.total, 1300);
  const b = await book(c, { ...fb(day(12), 7), coupon_code: 'V2SAMPLE' });
  assert.equal(b.status, 201); assert.equal(b.data.booking.total, 1300);
  const again = await book(c, { ...fb(day(12), 8), coupon_code: 'V2SAMPLE' });
  assert.ok(again.status >= 400, 'second use of a one-per-customer coupon must fail');
  // Complete it and earn points exactly once.
  const bk = bookings.byRef(b.data.booking.reference);
  payments.recordFor('booking', bk.id, { method: 'cash', amount: 1300 }, { staff: staffRow('v2_desk') });
  db.get().prepare(`UPDATE bookings SET booking_status = 'approved' WHERE id = ?`).run(bk.id);
  db.get().prepare(`UPDATE bookings SET booking_status = 'completed' WHERE id = ?`).run(bk.id);
  discounts.earnForBooking(bookings.byId(bk.id));
  discounts.earnForBooking(bookings.byId(bk.id));
  const me = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
  assert.equal(discounts.balance(me), Math.floor(1300 / 100) * 5);
});

// ------------------------------------------------------------------ roles & permissions (§28)
test('roles are editable by Super Admin only and take effect immediately on the server', async () => {
  assert.equal((await manager.post('/api/admin/roles', { code: 'gate_staff', name: 'Gate staff' })).status, 403);
  assert.equal((await owner.post('/api/admin/roles', { code: 'gate_staff', name: 'Gate staff' })).status, 201);
  assert.equal((await owner.put('/api/admin/roles/gate_staff/permissions', { perms: ['overview.view', 'bookings.view'] })).status, 200);
  assert.equal((await owner.put('/api/admin/roles/super_admin/permissions', { perms: [] })).status, 409);
  const gate = await newStaff('gate_staff', 'v2_gate');
  assert.equal((await gate.get('/api/admin/bookings')).status, 200);
  assert.equal((await gate.get('/api/admin/customers')).status, 403);
  assert.equal((await owner.put('/api/admin/roles/gate_staff/permissions', { perms: ['overview.view', 'bookings.view', 'customers.view'] })).status, 200);
  assert.equal((await gate.get('/api/admin/customers')).status, 200);
  // Settings, brand and media need their own permissions.
  assert.equal((await desk.patch('/api/admin/brand/colors', { primary: '#000000' })).status, 403);
  assert.equal((await desk.get('/api/admin/security')).status, 403);
  const m = await owner.get('/api/admin/media');
  assert.equal(m.status, 200); assert.ok(m.data.slots.length >= 30);
  assert.ok(m.data.slots.every((s) => s.placeholder === true || s.image === null), 'stock photos are flagged as placeholders');
});

// ------------------------------------------------------------------ customer data isolation
test('a customer only ever sees their own bookings, payments, vouchers and notifications', async () => {
  const a = await newCustomer(), b = await newCustomer();
  const rb = await book(b, fb(day(13), 9));
  const ref = rb.data.booking.reference;
  const bb = bookings.byRef(ref);
  payments.recordFor('booking', bb.id, { method: 'cash', amount: bb.advance_amount }, { staff: staffRow('v2_desk') });
  bookings.transition(bb.id, 'approved', { actor: { type: 'staff', id: staffRow('v2_manager').id }, staffId: staffRow('v2_manager').id });
  const has = (obj) => JSON.stringify(obj).includes(ref);
  for (const u of ['/api/me/overview', '/api/me/bookings?tab=all', '/api/me/payments', '/api/me/vouchers', '/api/me/notifications']) {
    const r = await a.get(u);
    assert.equal(r.status, 200, u);
    assert.equal(has(r.data), false, `${u} leaked another customer's booking`);
  }
  assert.equal(has((await b.get('/api/me/vouchers')).data), true);
  assert.equal((await a.get(`/api/vouchers/${ref}/pdf`)).status, 404);
  assert.equal((await new Client().get('/api/me')).status, 401);
});

// ------------------------------------------------------------------ tournaments (§21)
test('tournament: league fixtures, results drive the points table, scheduled matches hold the turf', async () => {
  const st = staffRow('v2_manager');
  const t0 = tournaments.create({ name_en: 'Sample League', sport: 'football', format: 'league', start_date: day(14), end_date: day(20), max_teams: 4, team_size_min: 5, team_size_max: 8, groups_count: 1, match_minutes: 60, status: 'registration' }, { staff: st });
  const ids = [];
  for (let i = 0; i < 4; i++) {
    const tm = tournaments.registerTeam(t0.id, { team_name: `Sample Team ${i}`, captain_name: `Captain ${i}`, captain_mobile: `0171000010${i}`, players: Array.from({ length: 5 }, (_, k) => ({ name: `Player ${i}${k}` })) }, { staff: st });
    tournaments.decideTeam(tm.id, 'approved', { staff: st });
    ids.push(tm.id);
  }
  tournaments.generateFixtures(t0.id, { staff: st, shuffle: false });
  const ms = tournaments.matches(t0.id);
  assert.equal(ms.length, 6);
  tournaments.recordResult(ms[0].id, { home_score: 2, away_score: 0 }, { staff: st });
  const table = tournaments.standings(t0.id).League;
  assert.equal(table[0].pts, 3); assert.equal(table[0].team_id, ms[0].home_team_id);
  tournaments.scheduleMatch(ms[1].id, { date: day(14), start_minute: H(10), unit_code: 'turf' }, { staff: st });
  const clash = await book(await newCustomer(), fb(day(14), 10));
  assert.equal(clash.status, 409, JSON.stringify(clash.data));
  const pub = await new Client().get(`/api/public/tournaments/${t0.code}`);
  assert.equal(pub.status, 200);
  assert.equal(JSON.stringify(pub.data).includes('0171000010'), false, 'captain mobiles are not public');
});

// ------------------------------------------------------------------ sample data reset (one command)
test('sample:reset loads labelled SAMPLE data and reset:clean empties the database (with a backup first)', () => {
  const dir = fs.mkdtempSync(path.join(T.dir, 'reset-'));
  const env = { ...process.env, DB_PATH: path.join(dir, 'r.db'), BACKUP_DIR: path.join(dir, 'b'), NX7_RESET_YES: '1', NODE_ENV: 'test' };
  const root = path.join(__dirname, '..');
  const out = execFileSync(process.execPath, ['scripts/reset.js', '--sample'], { cwd: root, env, encoding: 'utf8' });
  assert.match(out, /SAMPLE data loaded/);
  const Database = require('better-sqlite3');
  let d = new Database(env.DB_PATH, { readonly: true });
  const notSample = d.prepare('SELECT (SELECT COUNT(*) FROM bookings WHERE is_sample = 0) + (SELECT COUNT(*) FROM customers WHERE is_sample = 0) + (SELECT COUNT(*) FROM staff WHERE is_sample = 0) + (SELECT COUNT(*) FROM products WHERE is_sample = 0 AND IFNULL(source, ?) <> ? AND IFNULL(sku, ?) NOT LIKE ?) n').get('', 'ai_studio', '', 'GEAR-%').n;
  const counts = d.prepare('SELECT (SELECT COUNT(*) FROM bookings) b, (SELECT COUNT(*) FROM sales) s, (SELECT COUNT(*) FROM tournaments) t').get();
  d.close();
  assert.equal(notSample, 0, 'every sample row is flagged');
  assert.ok(counts.b > 20 && counts.s > 0 && counts.t > 0);
  execFileSync(process.execPath, ['scripts/reset.js'], { cwd: root, env, encoding: 'utf8' });
  d = new Database(env.DB_PATH, { readonly: true });
  assert.equal(d.prepare('SELECT COUNT(*) n FROM bookings').get().n, 0);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM staff').get().n, 0);
  d.close();
  assert.ok(fs.readdirSync(env.BACKUP_DIR).some((f) => f.endsWith('.db')), 'a backup was written before wiping');
});

// ------------------------------------------------------------------ v2.1: logo styles and one-click photo replacement
test('logo style switch: Super Admin only; changes the brand files and bumps the version', async () => {
  const fsx = require('fs');
  const brandDir = path.join(__dirname, '..', 'public', 'brand');
  assert.equal((await desk.post('/api/admin/brand/variant/hex')).status, 403);
  assert.equal((await owner.post('/api/admin/brand/variant/nope')).status, 400);
  const before = (await owner.get('/api/admin/brand')).data.brand;
  assert.ok(before.variants.length === 4);
  try {
    const r = await owner.post('/api/admin/brand/variant/hex');
    assert.equal(r.status, 200); assert.equal(r.data.brand.variant, 'hex');
    assert.ok(r.data.brand.version > before.version);
    // The chosen style is written recoloured to the brand accent (lime parts → accent), same shapes as the original file.
    const mark = fsx.readFileSync(path.join(brandDir, 'logo-mark.svg'), 'utf8'), orig = fsx.readFileSync(path.join(brandDir, 'variants', 'hex-mark.svg'), 'utf8');
    const accent = (await owner.get('/api/admin/brand')).data.brand.colors.accent;
    assert.equal(mark.replace(/#[0-9A-Fa-f]{6}/g, ''), orig.replace(/#[0-9A-Fa-f]{6}/g, ''));
    assert.ok(!/#B9F13E/i.test(mark) && mark.toUpperCase().includes(accent.toUpperCase()));
    // Owner can keep the original colours.
    assert.equal((await owner.patch('/api/admin/brand/colors', { logo_tint: 'original' })).status, 200);
    assert.equal(fsx.readFileSync(path.join(brandDir, 'logo-mark.svg'), 'utf8'), orig);
    assert.equal((await owner.patch('/api/admin/brand/colors', { logo_tint: 'accent' })).status, 200);
    assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'brand.variant'`).get());
  } finally {
    await owner.post('/api/admin/brand/variant/' + (before.variant || 'shield'));
  }
});

test('photo editor: only staff with media rights see it; an upload without cropping replaces the slot at once', async () => {
  const fsx = require('fs');
  const sharp = require('sharp');
  assert.equal((await new Client().get('/api/public/info')).data.photo_editor, false);
  assert.equal((await (await newCustomer()).get('/api/public/info')).data.photo_editor, false);
  assert.equal((await desk.get('/api/public/info')).data.photo_editor, false);
  assert.equal((await owner.get('/api/public/info')).data.photo_editor, true);
  const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#2a6b3c' } }).png().toBuffer();
  const send = (c) => fetch(`${base}/api/admin/media/hero-1`, { method: 'POST', headers: { cookie: c.cookieHeader(), 'x-csrf-token': decodeURIComponent(c.jar.nx7_csrf), 'content-type': 'image/png', 'x-filename': 'venue.png' }, body: png });
  await desk.get('/api/csrf');
  assert.equal((await send(desk)).status, 403);
  const r = await send(owner);
  assert.equal(r.status, 200);
  const slot = (await r.json()).slot;
  assert.equal(slot.placeholder, false);
  assert.match(slot.image.src, /^\/images\/uploads\/hero-1-/);
  assert.equal(slot.image.width / slot.image.height, 16 / 9, 'auto-cropped to the slot shape');
  const pub = (await new Client().get('/api/public/info')).data.images['hero-1'];
  assert.equal(pub.src, slot.image.src);
  // Put the stock photo back, then clean up the files this test wrote into public/images/uploads.
  assert.equal((await owner.post('/api/admin/media/hero-1/restore')).status, 200);
  const dir = path.join(__dirname, '..', 'public', 'images', 'uploads');
  for (const f of fsx.readdirSync(dir).filter((x) => x.startsWith(path.basename(slot.image.src).replace(/-\d+\.webp$/, '')))) fsx.unlinkSync(path.join(dir, f));
});

// ------------------------------------------------------------------ hidden admin panel
test('admin panel is hidden: /admin and the admin API look non-existent until the secret link is used', async () => {
  const gate = require('../src/adminGate');
  const secret = gate.adminPath();
  assert.match(secret, /^\/manage-[a-z0-9]{12}$/);
  const anon = new Client();
  for (const u of ['/admin/', '/admin/login.html', '/admin/admin-core.js', '/admin/admin.css']) assert.equal((await anon.get(u)).status, 404, u);
  for (const u of ['/api/admin/overview', '/api/admin/auth/me']) assert.equal((await anon.get(u)).status, 404, u);
  assert.equal((await anon.post('/api/admin/auth/login', { username: 'v2_owner', password: 'staff-password-123' })).status, 404, 'cannot even try to log in');
  // Public pages never mention it.
  for (const u of ['/', '/robots.txt', '/manifest.webmanifest', '/api/public/info']) assert.equal(JSON.stringify((await anon.get(u)).data).includes(secret), false, u);
  // The secret link opens the door (and keeps a #fragment such as an invite token, because the redirect has none).
  // v8.13: the panel is served AT the secret address; /admin stays "not found" even with the cookie.
  const bare = await anon.get(secret);
  assert.equal(bare.status, 302); assert.equal(bare.headers.get('location'), secret + '/');
  const r = await anon.get(secret + '/login.html');
  assert.equal(r.status, 200); assert.match(String(r.data), /admin-login\.js/);
  assert.equal((await anon.get(secret + '/admin.css')).status, 200);
  assert.equal((await anon.get(secret + '/')).status, 200);
  assert.equal((await anon.get('/admin/login.html')).status, 404, 'typing /admin shows nothing');
  assert.equal((await anon.post('/api/admin/auth/login', { username: 'v2_owner', password: 'staff-password-123' })).status, 200);
  // Only Super Admin can generate a new address; afterwards the old link does nothing and old gate cookies are void.
  assert.equal((await manager.post('/api/admin/security/admin-path/rotate')).status, 403);
  const other = new Client(); await other.get(secret + '/');
  assert.equal((await other.get('/api/admin/auth/me')).status, 200);
  const rot = await owner.post('/api/admin/security/admin-path/rotate');
  assert.equal(rot.status, 200);
  const fresh = gate.adminPath();
  assert.notEqual(fresh, secret); assert.ok(rot.data.admin_url.endsWith(fresh + '/'));
  assert.equal((await other.get('/api/admin/auth/me')).status, 404, 'old gate cookie no longer works');
  assert.equal((await new Client().get(fresh + '/login.html')).status, 200);
  // signed-in staff following an old /admin/#/... link land at their own address
  const old = await owner.get('/admin/');
  assert.equal(old.status, 302); assert.equal(old.headers.get('location'), fresh + '/');
  assert.equal((await new Client().get(secret + '/')).status, 404, 'old secret link is now an ordinary unknown page');
  assert.equal((await owner.get('/api/admin/overview')).status, 200, 'signed-in staff stay in');
  // Invite links use the hidden address.
  const inv = await owner.post('/api/admin/staff/invites', { full_name: 'Sample Invitee', role: 'viewer' });
  assert.equal(inv.status, 201); assert.ok(inv.data.link.startsWith(gate.staffPath() + '/login.html#invite='), 'staff invites use the staff address');
});

test('nightly self-check: integrity, verified backup, tidy-up and file self-test; staff-only; never touches bookings', async () => {
  const nightly = require('../src/nightly');
  const before = db.get().prepare('SELECT COUNT(*) n, SUM(total_amount) t FROM bookings').get();
  const r = nightly.run({ reason: 'test' });
  assert.deepEqual(r.results.map((x) => x.name), ['Database integrity', 'Backup', 'Tidy up', 'Payment screenshots (30-day deletion)', 'Brand files', 'Photos', 'Pages', 'Disk space']);
  for (const x of r.results.filter((y) => y.name !== 'Disk space')) assert.ok(x.ok, `${x.name}: ${x.detail}`);
  assert.deepEqual(db.get().prepare('SELECT COUNT(*) n, SUM(total_amount) t FROM bookings').get(), before);
  assert.equal((await desk.post('/api/admin/system/nightly-check')).status, 403);
  const m = await owner.post('/api/admin/system/nightly-check');
  assert.equal(m.status, 200); assert.equal(m.data.nightly.reason, 'manual');
  const b = await owner.get('/api/admin/backups');
  assert.equal(b.data.nightly.reason, 'manual'); assert.equal(b.data.nightly_at, '02:05');
  assert.equal((await owner.get('/api/admin/settings')).data.settings?.nightly_last, undefined, 'not exposed through the generic settings API');
});

// ------------------------------------------------------------------ merged from the owner's AI Studio site
test('AI Studio merge: venue rates incl. Fri/Sat weekend pricing, swimming capacity 20, menu, public offers, loyalty tiers', async () => {
  // Use only the owner's rates here (this file's setup added SAMPLE rates for other tests).
  const sampleIds = db.get().prepare(`SELECT id FROM pricing_rules WHERE is_sample = 1 AND active = 1`).all().map((r) => r.id);
  db.get().prepare(`UPDATE pricing_rules SET active = 0 WHERE is_sample = 1`).run();
  db.get().prepare(`UPDATE pricing_rules SET active = 1 WHERE label = 'weekend'`).run();
  try {
    const pricing = require('../src/pricing');
    const q = (date, hour, act = 'football') => { const s = time.toEpoch(date, H(hour)); return pricing.quote({ activity: act, startAt: s, endAt: s + 3600 }).total; };
    // 2026-12-03 is a Thursday, 2026-12-04 a Friday (Bangladesh weekend Fri + Sat).
    assert.equal(q('2026-12-03', 10), 1500); assert.equal(q('2026-12-04', 10), 1800); assert.equal(q('2026-12-04', 20), 1800);
    assert.equal(q('2026-12-03', 25), 1500, 'after midnight belongs to the Thursday business day');
    assert.equal(q('2026-12-04', 25), 1800, 'after midnight on a Friday business day is still weekend');
    assert.equal(q('2026-12-03', 10, 'mini_bar_football'), 800); assert.equal(q('2026-12-03', 20, 'badminton'), 800); assert.equal(q('2026-12-03', 21, 'pool_8ball'), 600);
  } finally {
    db.get().prepare(`UPDATE pricing_rules SET active = 0 WHERE label = 'weekend'`).run();
    for (const id of sampleIds) db.get().prepare('UPDATE pricing_rules SET active = 1 WHERE id = ?').run(id);
  }
  assert.equal(db.get().prepare(`SELECT capacity FROM resources WHERE code = 'swimming_pool'`).get().capacity, 20); // v6.3: owner set 20 swimmers per hour
  assert.equal(db.get().prepare(`SELECT name_en FROM activities WHERE code = 'cricket'`).get().name_en, 'Box Cricket Turf');
  assert.ok(db.get().prepare(`SELECT COUNT(*) n FROM products WHERE source = 'ai_studio'`).get().n >= 8);
  const home = (await new Client().get('/api/public/home')).data;
  assert.deepEqual(home.offers.map((o) => o.code).sort(), ['NEXUS10', 'NIGHT200', 'TOURNEY15']);
  assert.deepEqual(home.loyalty.tiers.map((t) => [t.code, t.min]), [['bronze', 0], ['silver', 250], ['gold', 500]]);
  const discounts = require('../src/discounts');
  assert.equal(discounts.tierOf(0).code, 'bronze'); assert.equal(discounts.tierOf(260).code, 'silver'); assert.equal(discounts.tierOf(260).next.needed, 240); assert.equal(discounts.tierOf(900).code, 'gold');
  const c = await newCustomer();
  assert.equal((await c.get('/api/me/loyalty')).data.tier.code, 'bronze');
  const adm = await owner.get('/api/admin/customers/all?tier=bronze');
  assert.ok(adm.data.customers.every((x) => x.tier === 'bronze')); assert.ok('gold' in adm.data.tier_counts);
});

test('Continue with Google: hidden until configured; verified token signs in, first time asks for a mobile', async () => {
  const g = require('../src/googleAuth');
  const settings = require('../src/settings');
  assert.equal((await new Client().post('/api/auth/google', { credential: 'a.b.c' })).status, 409);
  settings.set('google_client_id', 'test-client.apps.googleusercontent.com');
  const fake = (claims) => async () => ({ ok: true, json: async () => ({ iss: 'https://accounts.google.com', aud: 'test-client.apps.googleusercontent.com', exp: String(Math.floor(Date.now() / 1000) + 600), email_verified: 'true', sub: '1', email: 'player@example.com', name: 'Google Player', ...claims }) });
  await assert.rejects(g.verify('x.y.z', { fetchImpl: fake({ aud: 'other.apps.googleusercontent.com' }) }), /Google sign-in failed/);
  await assert.rejects(g.verify('x.y.z', { fetchImpl: fake({ email_verified: 'false' }) }), /Google sign-in failed/);
  await assert.rejects(g.verify('x.y.z', { fetchImpl: fake({ exp: '1' }) }), /Google sign-in failed/);
  const ok = await g.verify('x.y.z', { fetchImpl: fake({}) });
  assert.equal(ok.email, 'player@example.com');
  // Route with the verifier stubbed: first sign-in needs a mobile, then creates the account and a session.
  const real = g.verify; g.verify = async () => ok;
  try {
    const c = new Client();
    const r1 = await c.post('/api/auth/google', { credential: 'x.y.z' });
    assert.equal(r1.status, 200); assert.equal(r1.data.need_mobile, true);
    const r2 = await c.post('/api/auth/google', { credential: 'x.y.z', mobile: '01855556666' });
    assert.equal(r2.status, 200); assert.equal(r2.data.customer.email, 'player@example.com');
    assert.equal((await c.get('/api/me/overview')).status, 200);
    const again = await new Client().post('/api/auth/google', { credential: 'x.y.z' });
    assert.ok(again.data.customer, 'second sign-in goes straight in');
  } finally { g.verify = real; settings.set('google_client_id', ''); }
});

test('exports: Super Admin gets the database (secrets removed) and the codebase as Markdown; others cannot', async () => {
  assert.equal((await manager.get('/api/admin/export/database')).status, 403);
  assert.equal((await manager.get('/api/admin/export/codebase')).status, 403);
  const adminRole = await T.newStaff('admin');
  assert.equal((await adminRole.get('/api/admin/export/codebase')).status, 403, 'only the Super Admin can download the code');
  const r = await owner.get('/api/admin/export/database');
  assert.equal(r.status, 200);
  const txt = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
  const j = JSON.parse(txt);
  assert.ok(j.totalTables > 20 && j.tables.bookings);
  assert.ok(!('sessions' in j.tables) && !('otp_codes' in j.tables));
  assert.ok(j.tables.staff.every((s) => s.password_hash === '[removed]' && (s.totp_secret == null || s.totp_secret === '[removed]')));
  assert.ok(!j.tables.settings.some((s) => s.key === 'admin_path'));
  const md = await owner.get('/api/admin/export/codebase');
  assert.equal(md.status, 200);
  assert.match(md.data, /^# NEXUS 7 Arena — Complete Source Codebase/);
  assert.ok(md.data.includes('## `server.js`') && md.data.includes('## `src/bookings.js`'));
  assert.ok(!md.data.includes('SESSION_SECRET=' + process.env.SESSION_SECRET), 'never includes the real secret');
});

// ------------------------------------------------------------------ owner's AI Studio admin features merged into the admin
test('merged admin: quick facility rates, POS member points + cash change, void reverses points, loyalty & JSON reports', async () => {
  // Quick rates: one form writes normal / peak (past midnight, split at 24:00) / weekend rules; desk staff cannot.
  assert.equal((await desk.post('/api/admin/facilities/badminton/quick-rates', { normal: 1 })).status, 403);
  const bad = await owner.post('/api/admin/facilities/badminton/quick-rates', { normal: 600, peak: 800, peak_start: 22, peak_end: 20 });
  assert.equal(bad.status, 400);
  const ok = await owner.post('/api/admin/facilities/badminton/quick-rates', { normal: 600, peak: 800, peak_start: 19, peak_end: 26, active: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const q = (await owner.get('/api/admin/facilities/badminton/quick-rates')).data;
  assert.equal(q.normal, 600); assert.equal(q.peak, 800); assert.equal(q.weekend, null);
  const peaks = db.get().prepare("SELECT start_minute, end_minute FROM pricing_rules WHERE activity = 'badminton' AND label = 'peak' AND active = 1 ORDER BY start_minute").all();
  assert.deepEqual(peaks, [{ start_minute: 0, end_minute: 120 }, { start_minute: 1140, end_minute: 1440 }]);

  // POS member: lookup, earn on a sale, redeem on the next, cash tendered must cover the total.
  const c = await newCustomer();
  const cust = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile);
  discounts.addPoints(cust.id, 50, 'adjust', { note: 'Sample opening points' });
  const p = (await owner.post('/api/admin/items/products', { name_en: 'Sample Juice', selling_price: 200, purchase_price: 100, opening_stock: 20 })).data.product;
  await sales.post('/api/admin/pos/shift/open', { opening_cash: 0 });
  const m = (await sales.get('/api/admin/pos/member?mobile=' + c.mobile)).data.member;
  assert.equal(m.points, 50);
  assert.equal((await sales.get('/api/admin/pos/member?mobile=01999999999')).data.member, null);
  const short = await sales.post('/api/admin/pos/sell', { items: [{ product_id: p.id, qty: 1 }], method: 'cash', cash_tendered: 100 });
  assert.equal(short.status, 400);
  const tooMany = await sales.post('/api/admin/pos/sell', { items: [{ product_id: p.id, qty: 1 }], method: 'cash', customer_mobile: c.mobile, redeem_points: 51 });
  assert.equal(tooMany.status, 409);
  const s = await sales.post('/api/admin/pos/sell', { items: [{ product_id: p.id, qty: 2 }], method: 'cash', customer_mobile: c.mobile, redeem_points: 30, cash_tendered: 500 });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const sale = db.get().prepare('SELECT * FROM sales WHERE id = ?').get(s.data.sale.id);
  assert.equal(sale.total, 370); assert.equal(sale.cash_tendered, 500); assert.equal(sale.loyalty_points_used, 30);
  assert.equal(sale.loyalty_points_earned, 3 * 5);
  assert.equal(discounts.balance(cust.id), 50 - 30 + 15);
  // Void gives redeemed points back and takes earned points away.
  assert.equal((await owner.post(`/api/admin/items/sales/${sale.id}/void`, { reason: 'Sample mistake' })).status, 200);
  assert.equal(discounts.balance(cust.id), 50);
  await sales.post('/api/admin/pos/shift/close', { counted_cash: 0 });

  // Reports: loyalty list and JSON download need the right permissions.
  const lj = await owner.get('/api/admin/reports/loyalty?format=json');
  assert.equal(lj.status, 200);
  const row = lj.data.rows.find((r) => r.mobile === c.mobile);
  assert.equal(row.balance, 50);
  assert.equal((await viewer.get('/api/admin/reports/loyalty?format=json')).status === 200 ? 'leak' : 'ok', 'ok');
});

test('page backgrounds: blurred venue photo per slot, only for known slots', async () => {
  const r = await fetch(base + '/bg/hero-1.webp');
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/webp');
  assert.ok((await r.arrayBuffer()).byteLength > 1000);
  assert.equal((await fetch(base + '/bg/not-a-slot.webp')).status, 404);
  assert.equal((await fetch(base + '/bg/..%2F..%2Fserver.webp')).status, 404);
});

test('stale security token: refused once with a fresh token, page retries without a reload', async () => {
  const c = await newCustomer();
  // Simulate a token from an older install (different secret): browser still holds it.
  const stale = 'abcdefghijklmnopqrstuvwx.' + 'A'.repeat(43);
  const r = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': stale, cookie: 'nx7_csrf=' + stale } });
  assert.equal(r.status, 403);
  const set = r.headers.get('set-cookie') || '';
  const m = set.match(/nx7_csrf=([^;]+)/);
  assert.ok(m, 'refusal carries a fresh token');
  const fresh = decodeURIComponent(m[1]);
  assert.notEqual(fresh, stale);
  // Retrying with the fresh token works.
  const r2 = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': fresh, cookie: 'nx7_csrf=' + encodeURIComponent(fresh) } });
  assert.notEqual(r2.status, 403);
  // A normal GET also replaces a stale token.
  const g = await fetch(base + '/api/public/info', { headers: { cookie: 'nx7_csrf=' + stale } });
  assert.match(g.headers.get('set-cookie') || '', /nx7_csrf=/);
  void c;
});

test('floodlight colours: old default brand colours move to the new palette, owner-chosen colours are kept', () => {
  const Database = require('better-sqlite3');
  const d = new Database(':memory:');
  d.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by INTEGER)');
  const put = d.prepare('INSERT INTO settings(key, value, updated_at) VALUES (?, ?, 0)');
  put.run('brand_accent', JSON.stringify('#b7f34a')); put.run('brand_dark', JSON.stringify('#101713'));
  put.run('brand_primary', JSON.stringify('#123456')); put.run('brand_version', JSON.stringify(3));
  require('../db/migrations/010_floodlight')(d);
  const v = (k) => JSON.parse(d.prepare('SELECT value FROM settings WHERE key = ?').get(k).value);
  assert.equal(v('brand_accent'), '#FF6A2B'); assert.equal(v('brand_dark'), '#0F0C0A');
  assert.equal(v('brand_primary'), '#123456'); // owner's own colour untouched
  assert.equal(v('brand_version'), 4);
});

test('staff login link: /staff-login looks like the staff login but nobody can sign in there (not even the Super Admin)', async () => {
  const r = await fetch(base + '/staff-login', { redirect: 'manual' });
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/staff-login/');
  const page = await fetch(base + '/staff-login/', { redirect: 'manual' });
  assert.equal(page.status, 200); assert.equal(page.headers.get('set-cookie'), null, 'the decoy opens no door');
  assert.match(await page.text(), /admin-login\.js/);
  for (const f of ['admin.css', 'admin-login.js']) assert.equal((await fetch(base + '/staff-login/' + f)).status, 200, f);
  for (const f of ['admin-core.js', 'index.html', '../admin/admin-core.js']) assert.notEqual((await fetch(base + '/staff-login/' + f)).status, 200, f);
  // the real Super Admin with the real password is refused on the decoy, exactly like a wrong password
  const auth = require('../src/auth');
  db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES ('Sample decoy owner', 'decoy_owner', ?, 'super_admin', 'active', ?)`).run(await auth.hashPassword('staff-password-123'), db.now());
  const c = new Client(); await c.get('/staff-login/');
  const no = await c.post('/api/staff-login/login', { username: 'decoy_owner', password: 'staff-password-123' });
  assert.equal(no.status, 401); assert.equal(no.data.message, 'Username or password is incorrect.');
  assert.equal((await c.get('/api/admin/auth/me')).status, 404, 'still no door');
  assert.equal((await c.post('/api/admin/auth/login', { username: 'decoy_owner', password: 'staff-password-123' })).status, 404);
  const log = db.get().prepare(`SELECT new_values FROM audit_logs WHERE action = 'staff.decoy_login' ORDER BY id DESC LIMIT 1`).get();
  assert.match(log.new_values, /decoy_owner/); assert.doesNotMatch(log.new_values, /staff-password/, 'passwords are never recorded');
  assert.equal((await fetch(base + '/admin/', { redirect: 'manual' })).status, 404);
  const settings = require('../src/settings');
  settings.set('show_staff_login', false);
  try { assert.equal((await fetch(base + '/staff-login/', { redirect: 'manual' })).status, 404); }
  finally { settings.set('show_staff_login', true); }
});

test('separate doors: Super Admin signs in only through the admin address, every other role only through the staff address', async () => {
  const gate = require('../src/adminGate');
  const auth = require('../src/auth');
  const hash = await auth.hashPassword('staff-password-123');
  for (const [u, role] of [['door_super', 'super_admin'], ['door_admin', 'admin'], ['door_desk', 'booking_staff']]) {
    db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)`).run('Sample ' + role, u, hash, role, db.now());
  }
  assert.notEqual(gate.staffPath(), gate.adminPath());
  assert.match(gate.staffPath(), /^\/manage-[a-z0-9]{12}$/);
  const via = async (door, username) => { db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'admin_login%'`).run(); const c = new Client(); const g = await c.get(door + '/'); assert.equal(g.status, 200); return (await c.post('/api/admin/auth/login', { username, password: 'staff-password-123' })); };
  assert.equal((await via(gate.adminPath(), 'door_super')).status, 200);
  for (const u of ['door_admin', 'door_desk']) {
    const wrong = await via(gate.adminPath(), u);
    assert.equal(wrong.status, 401, u); assert.equal(wrong.data.message, 'Username or password is incorrect.', 'same answer as a wrong password');
    assert.equal((await via(gate.staffPath(), u)).status, 200, u);
  }
  const su = await via(gate.staffPath(), 'door_super');
  assert.equal(su.status, 401); assert.equal(su.data.message, 'Username or password is incorrect.');
  // the staff door serves the panel too (the login page lives there)
  const c = new Client();
  assert.equal((await c.get(gate.staffPath() + '/login.html')).status, 200);
  assert.equal((await c.get('/admin/login.html')).status, 404);
  // STAFF_PATH from the environment wins; it can never equal the Super Admin address
  process.env.STAFF_PATH = '/manage-door-test-staff';
  try {
    assert.equal(gate.staffPath(), '/manage-door-test-staff'); assert.equal(gate.staffFromEnv(), true);
    assert.equal((await via('/manage-door-test-staff', 'door_desk')).status, 200);
    process.env.STAFF_PATH = gate.adminPath();
    assert.notEqual(gate.staffPath(), gate.adminPath()); assert.equal(gate.staffFromEnv(), false);
  } finally { delete process.env.STAFF_PATH; }
  // only the Super Admin sees the Super Admin address in Security
  const owner2 = await T.newStaff('super_admin'); const adm = await T.newStaff('admin');
  const so = (await owner2.get('/api/admin/security')).data, sa = await adm.get('/api/admin/security');
  assert.ok(so.admin_url.endsWith(gate.adminPath() + '/')); assert.ok(so.staff_url.endsWith(gate.staffPath() + '/'));
  if (sa.status === 200) { assert.equal(sa.data.admin_url, null); assert.equal(JSON.stringify(sa.data).includes(gate.adminPath()), false); }
});
