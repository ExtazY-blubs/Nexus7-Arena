#!/usr/bin/env node
'use strict';
/*
 * SAMPLE data so every screen can be tried. Every row created here is flagged is_sample = 1 (or named "SAMPLE")
 * and shows a "Sample" tag in the app. Nothing here is real: names, numbers, payments and prices are invented.
 *
 *   npm run sample:reset   -> backup, wipe the database, load this sample data   (scripts/reset.js --sample)
 *   npm run reset:clean    -> backup, wipe the database, start empty for go-live  (scripts/reset.js)
 *
 * All records go through the same modules the app uses (one reservation mechanism, server pricing, payment rules),
 * so sample data obeys the same rules as real data. Past records are created by moving the clock back.
 */
const migrate = require('./migrate');
const db = require('../src/db');
const time = require('../src/time');
const auth = require('../src/auth');
const settings = require('../src/settings');
const bookings = require('../src/bookings');
const payments = require('../src/payments');
const recurring = require('../src/recurring');
const tournaments = require('../src/tournaments');
const shop = require('../src/shop');
const community = require('../src/community');
const reviews = require('../src/reviews');
const discounts = require('../src/discounts');
const { makeId } = require('../src/util');

const SAMPLE_PASSWORD = 'Sample-Pass-2026';
const realNow = db.now;
let clock = null;
db.now = () => (clock == null ? realNow() : clock);
const at = (date, minute) => time.toEpoch(date, minute);

function staffActor(s) { return { type: 'staff', id: s.id }; }

async function run({ quiet = false } = {}) {
  migrate({ quiet: true });
  const d = db.get();
  if (d.prepare('SELECT 1 FROM bookings LIMIT 1').get() || d.prepare('SELECT 1 FROM customers LIMIT 1').get()) {
    throw new Error('The database already has bookings or customers. Sample data is only loaded into an empty database: run "npm run sample:reset".');
  }
  const log = (...a) => { if (!quiet) console.log(...a); };
  const today = time.businessDate();
  const day = (n) => time.addDays(today, n);
  const t0 = realNow();
  const hash = await auth.hashPassword(SAMPLE_PASSWORD);

  // ---------------------------------------------------------------- staff (one per role)
  const staffRows = [
    ['SAMPLE Owner', 'sample.owner', 'super_admin'], ['SAMPLE Admin', 'sample.admin', 'admin'], ['SAMPLE Manager', 'sample.manager', 'manager'],
    ['SAMPLE Accountant', 'sample.accounts', 'accountant'], ['SAMPLE Booking Desk', 'sample.desk', 'booking_staff'],
    ['SAMPLE Counter Sales', 'sample.counter', 'sales_staff'], ['SAMPLE Order Counter', 'sample.orders', 'counter_staff'], ['SAMPLE Viewer', 'sample.viewer', 'viewer'],
  ];
  const insStaff = d.prepare(`INSERT INTO staff(full_name, username, email, mobile, password_hash, role, status, joined_at, is_sample, created_at) VALUES (?, ?, NULL, ?, ?, ?, 'active', ?, 1, ?)`);
  const staff = {};
  staffRows.forEach(([name, user, role], i) => {
    const id = Number(insStaff.run(name, user, `0180000000${i}`, hash, role, t0 - 86400 * 120, t0).lastInsertRowid);
    staff[role] = { id, role, full_name: name };
  });
  const S = staff.manager, desk = staff.booking_staff, counter = staff.sales_staff;
  d.prepare(`INSERT INTO staff_salaries(staff_id, amount, effective_from, created_by, created_at) SELECT id, 18000, ?, ?, ? FROM staff WHERE is_sample = 1 AND role IN ('booking_staff','sales_staff')`)
    .run(day(-90), staff.super_admin.id, t0);
  log('  staff: %d sample accounts', staffRows.length);

  // ---------------------------------------------------------------- settings & payment methods
  d.prepare(`UPDATE payment_methods SET enabled = 1, receiving_number = '01700000000', account_name = 'SAMPLE number – replace before go-live', updated_at = ? WHERE code = 'bkash' AND (receiving_number IS NULL OR receiving_number IN ('', '01700777007'))`).run(t0);
  d.prepare(`UPDATE payment_methods SET enabled = 1, receiving_number = '01700000001', account_name = 'SAMPLE number – replace before go-live', updated_at = ? WHERE code = 'nagad'`).run(t0);
  settings.set('community_enabled', true, staff.super_admin.id);

  // ---------------------------------------------------------------- sample prices for facilities without real rates
  const insRule = d.prepare(`INSERT INTO pricing_rules(activity, unit_id, label, name, rate_per_hour, start_minute, end_minute, days_mask, priority, active, is_sample, created_at, updated_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, 127, ?, 1, 1, ?, ?)`);
  const hasRule = (a) => d.prepare('SELECT 1 FROM pricing_rules WHERE activity = ? AND active = 1').get(a);
  for (const [a, normal, peak] of [['mini_bar_football', 900, 1100], ['badminton', 500, 600], ['pool_8ball', 300, 400], ['swimming', 250, 300]]) {
    if (hasRule(a)) continue;
    insRule.run(a, 'normal', 'SAMPLE rate', normal, 0, 1440, 0, t0, t0);
    insRule.run(a, 'peak', 'SAMPLE peak 5–11 PM', peak, 1020, 1380, 10, t0, t0);
  }

  // ---------------------------------------------------------------- customers
  const people = [
    ['Rahim Uddin (SAMPLE)', '01900000001', 'rahim.sample@example.com'], ['Karim Hossain (SAMPLE)', '01900000002', 'karim.sample@example.com'],
    ['Nusrat Jahan (SAMPLE)', '01900000003', 'nusrat.sample@example.com'], ['Tanvir Ahmed (SAMPLE)', '01900000004', null],
    ['Farhana Akter (SAMPLE)', '01900000005', 'farhana.sample@example.com'], ['Sakib Rahman (SAMPLE)', '01900000006', null],
  ];
  const insCust = d.prepare(`INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, language, created_at, mobile_verified_at, email_verified_at, is_sample, last_login_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, 1, ?)`);
  const cust = people.map(([name, mobile, email], i) => {
    const created = t0 - 86400 * (60 - i * 7);
    const id = Number(insCust.run(makeId('CUS', time.businessDate(created)), name, mobile, email, hash, i === 2 ? 'bn' : 'en', created, created, email ? created : null, t0 - 3600 * (i + 1)).lastInsertRowid);
    return d.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });
  d.prepare(`UPDATE customers SET status = 'blocked', block_reason = 'SAMPLE: repeated no-shows' WHERE id = ?`).run(cust[5].id);
  log('  customers: %d', cust.length);

  // ---------------------------------------------------------------- bookings
  const mk = (input, ctx) => bookings.create(input, { source: 'admin', isStaff: true, staffId: desk.id, actor: staffActor(desk), isSample: true, ...ctx });
  const pay = (b, method, amount, trx) => payments.recordFor('booking', b.id, { method, amount, trx_id: trx, note: 'SAMPLE payment' }, { staff: desk });
  // v8.25 approval needs the verified advance, so every SAMPLE booking is paid first and approved after.
  const approve = (b) => bookings.transition(b.id, 'approved', { actor: staffActor(S), staffId: S.id, silent: true });
  const paidThenApproved = (b, method, amount, trxId) => { pay(b, method, amount, trxId); return approve(bookings.byId(b.id)); };
  let trxN = 0;
  const trx = () => `SMPL${String(100000 + ++trxN)}`;

  // Past, completed bookings (clock moved back to just before each one).
  const past = [
    [-20, 'football', 1140, 120, 0], [-18, 'cricket', 900, 120, 1], [-15, 'mini_bar_football', 1080, 60, 2, 'turf_half_a'], [-14, 'pool_8ball', 1200, 30, 3, 'pool_table_1'],
    [-12, 'badminton', 1080, 60, 0, 'badminton_court_1'], [-10, 'football', 1200, 60, 1], [-9, 'swimming', 600, 60, 2, null, 3], [-7, 'football', 1260, 120, 0],
    [-5, 'mini_bar_football', 1140, 60, 4, 'turf_half_b'], [-4, 'cricket', 960, 120, 1], [-3, 'pool_8ball', 1260, 30, 0, 'pool_table_2'], [-2, 'football', 1320, 60, 2],
  ];
  const done = [];
  for (const [n, activity, sm, dur, ci, unit, qty] of past) {
    const date = day(n);
    clock = at(date, sm) - 3 * 86400;
    let b = mk({ activity, date, start_minute: sm, duration_minutes: dur, unit_code: unit || undefined, quantity: qty || 1 }, { customerId: cust[ci].id, source: n % 2 ? 'phone' : 'online' });
    pay(b, n % 3 ? 'bkash' : 'cash', b.advance_amount || b.total_amount, n % 3 ? trx() : null);
    b = approve(bookings.byId(b.id));
    clock = at(date, sm) + dur * 60 + 600;
    const due = bookings.byId(b.id).due_amount;
    if (due > 0) pay(b, 'cash', due, null);
    bookings.transition(b.id, 'completed', { actor: staffActor(desk), staffId: desk.id, silent: true });
    done.push(bookings.byId(b.id));
  }
  // A no-show and a rejected one.
  clock = at(day(-6), 1200) - 86400;
  const nsB = mk({ activity: 'badminton', date: day(-6), start_minute: 1200, duration_minutes: 60, unit_code: 'badminton_court_1' }, { customerId: cust[5].id });
  const ns = paidThenApproved(nsB, 'bkash', nsB.advance_amount, trx());
  clock = at(day(-6), 1300);
  bookings.transition(ns.id, 'no_show', { actor: staffActor(desk), staffId: desk.id, reason: 'SAMPLE: customer did not arrive', silent: true });
  clock = at(day(-8), 700);
  const rj = mk({ activity: 'pool_8ball', date: day(-8), start_minute: 1080, duration_minutes: 30, unit_code: 'pool_table_1', players: 4 }, { customerId: cust[3].id, isStaff: false, source: 'online' });
  bookings.transition(rj.id, 'rejected', { actor: staffActor(S), staffId: S.id, reason: 'SAMPLE: payment never arrived', silent: true });

  // Reviews on completed bookings (customer-written).
  clock = null;
  [[0, 5, 'Great turf and lights. (SAMPLE review)'], [1, 4, 'Good pitch, changing room could be cleaner. (SAMPLE review)'], [2, 5, 'Mini bar was perfect for 5-a-side. (SAMPLE review)'],
    [4, 4, 'Nice court, easy booking. (SAMPLE review)'], [7, 5, 'Booked at night, everything on time. (SAMPLE review)']].forEach(([i, rating, comment]) => {
    const b = done[i];
    const c = cust.find((x) => x.id === b.customer_id);
    const r = reviews.create(c, { reference: b.reference, rating, comment });
    d.prepare('UPDATE reviews SET is_sample = 1 WHERE id = ?').run(r.id);
  });
  for (const b of done) discounts.earnForBooking(b);

  // Upcoming bookings in different states (real clock, as if made earlier today).
  clock = null;
  const now = realNow();
  const futureSlot = (n, sm) => (at(day(n), sm) > now + 3600 ? n : n + 1);
  const up = {};
  let n1 = futureSlot(0, 1200);
  up.approved = mk({ activity: 'football', date: day(n1), start_minute: 1200, duration_minutes: 120 }, { customerId: cust[0].id, source: 'online' });
  up.approved = paidThenApproved(up.approved, 'bkash', up.approved.advance_amount, trx());
  up.paidFull = mk({ activity: 'mini_bar_football', date: day(1), start_minute: 1080, duration_minutes: 60, unit_code: 'turf_half_a' }, { customerId: cust[1].id, source: 'online' });
  pay(up.paidFull, 'nagad', up.paidFull.total_amount, trx());
  up.paidFull = approve(bookings.byId(up.paidFull.id));
  // Customer booking waiting for payment verification (TrxID submitted online, staff must check).
  up.pendingVerify = mk({ activity: 'cricket', date: day(2), start_minute: 900, duration_minutes: 120 }, { customerId: cust[2].id, isStaff: false, source: 'online' });
  payments.submitFor('booking', up.pendingVerify.id, { method: 'bkash', amount: up.pendingVerify.advance_amount, trx_id: 'SMPLPEND01', sender_number: cust[2].mobile },
    { actor: { type: 'customer', id: cust[2].id }, source: 'customer', ip: null });
  // Payment verified but booking still waiting for approval (the two steps are separate).
  up.verifiedNotApproved = mk({ activity: 'badminton', date: day(2), start_minute: 1140, duration_minutes: 60, unit_code: 'badminton_court_1' }, { customerId: cust[4].id, isStaff: false, source: 'online' });
  const pv = payments.submitFor('booking', up.verifiedNotApproved.id, { method: 'bkash', amount: up.verifiedNotApproved.advance_amount, trx_id: 'SMPLVERI02', sender_number: cust[4].mobile },
    { actor: { type: 'customer', id: cust[4].id }, source: 'customer', ip: null });
  payments.decide(pv.id, 'verified', { staff: staff.accountant, reason: 'SAMPLE: matched with bKash statement' });
  // Guest booking on temporary hold (no payment yet).
  up.guestHold = mk({ activity: 'pool_8ball', date: day(1), start_minute: 1260, duration_minutes: 30, unit_code: 'pool_table_2', players: 2, guest_name: 'Guest Player (SAMPLE)', guest_mobile: '01900000099' },
    { isStaff: false, source: 'guest', guestVerified: true, staffId: null });
  // Swimming (capacity) and an approved walk-in later this week.
  up.swim = mk({ activity: 'swimming', date: day(3), start_minute: 600, duration_minutes: 60, quantity: 4 }, { customerId: cust[3].id, source: 'walk_in' });
  up.swim = paidThenApproved(up.swim, 'cash', up.swim.total_amount, null);
  // Cancelled booking with a refund request (within the 72-hour rule).
  up.cancel = mk({ activity: 'football', date: day(5), start_minute: 1080, duration_minutes: 60 }, { customerId: cust[1].id, source: 'online' });
  up.cancel = paidThenApproved(up.cancel, 'bkash', up.cancel.advance_amount, trx());
  bookings.cancelByCustomer(up.cancel.id, { actor: { type: 'customer', id: cust[1].id }, reason: 'SAMPLE: team could not make it', ip: null });
  log('  bookings: %d', d.prepare('SELECT COUNT(*) n FROM bookings').get().n);

  // Maintenance block (same reservation mechanism).
  db.immediate(() => require('../src/reservations').reserve({ kind: 'maintenance', activity: null, startAt: at(day(4), 360), endAt: at(day(4), 540),
    units: [{ unit_id: d.prepare(`SELECT id FROM resources WHERE code = 'pool_table_1'`).get().id, quantity: 1 }], note: 'SAMPLE: cloth replacement', createdBy: S.id }));

  // ---------------------------------------------------------------- recurring series (weekly football)
  const wd = new Date(day(7) + 'T00:00:00Z').getUTCDay();
  const series = recurring.create({ activity: 'football', pattern: 'weekly', weekdays_mask: 1 << wd, start_date: day(7), end_date: day(35), start_minute: 1320, duration_minutes: 60, note: 'SAMPLE office league' },
    { customerId: cust[0].id, actor: { type: 'customer', id: cust[0].id }, isSample: true });
  payments.recordFor('recurring', series.id, { method: 'bkash', amount: series.advance_amount, trx_id: trx(), note: 'SAMPLE advance' }, { staff: desk });
  recurring.decide(series.id, 'approve', { staff: S, reason: null });
  log('  recurring: %s', series.code);

  // ---------------------------------------------------------------- tournament
  const tour = tournaments.create({ name_en: 'SAMPLE Winter Cup', name_bn: 'স্যাম্পল উইন্টার কাপ', sport: 'football', format: 'league', start_date: day(-3), end_date: day(10),
    registration_deadline: day(-4), registration_fee: 3000, prize_money: 20000, prize_note: 'SAMPLE prize', max_teams: 6, team_size_min: 5, team_size_max: 8, groups_count: 1,
    match_minutes: 60, description_en: 'A SAMPLE 4-team league to try fixtures, results and the points table.', description_bn: 'ফিক্সচার, ফলাফল ও পয়েন্ট টেবিল দেখার জন্য একটি স্যাম্পল লিগ।', status: 'registration' }, { staff: S, isSample: true });
  const teamNames = ['Dhanmondi Strikers', 'Mirpur Lions', 'Uttara United', 'Banani Blues'];
  const teamIds = teamNames.map((nm, i) => {
    const players = Array.from({ length: 6 }, (_, k) => ({ name: `Player ${k + 1} ${nm.split(' ')[0]}`, position: k === 0 ? 'GK' : null }));
    const tm = tournaments.registerTeam(tour.id, { team_name: nm + ' (SAMPLE)', captain_name: `Captain ${i + 1} (SAMPLE)`, captain_mobile: `0190000010${i}`, players, is_sample: true }, { customer: i === 0 ? cust[0] : null, staff: S });
    if (i < 3) payments.recordFor('team', tm.id, { method: 'cash', amount: 3000, note: 'SAMPLE fee' }, { staff: desk });
    tournaments.decideTeam(tm.id, 'approved', { staff: S });
    return tm.id;
  });
  tournaments.setStatus(tour.id, 'ongoing', { staff: S, reason: 'SAMPLE' });
  const ms = tournaments.generateFixtures(tour.id, { staff: S, shuffle: false });
  const matchList = Array.isArray(ms) ? ms : tournaments.matches(tour.id);
  [[2, 1], [0, 0], [3, 2]].forEach(([hs, as], i) => { if (matchList[i]) tournaments.recordResult(matchList[i].id, { home_score: hs, away_score: as, note: 'SAMPLE result' }, { staff: S }); });
  const firstPlayers = tournaments.players(teamIds[0]);
  if (firstPlayers[1]) tournaments.setPlayerGoals(firstPlayers[1].id, 3, { staff: S });
  const tour2 = tournaments.create({ name_en: 'SAMPLE Mini Bar Night Cup', sport: 'mini_bar_football', format: 'knockout', start_date: day(14), end_date: day(15), registration_deadline: day(12),
    registration_fee: 1500, prize_money: 8000, max_teams: 8, team_size_min: 5, team_size_max: 7, groups_count: 1, match_minutes: 60,
    description_en: 'SAMPLE knockout open for registration.', status: 'registration' }, { staff: S, isSample: true });
  log('  tournaments: %s, %s', tour.code, tour2.code);

  // ---------------------------------------------------------------- shop: products, supplier, purchase, shift & sales
  const cat = (name) => d.prepare('SELECT id FROM item_categories WHERE name_en = ?').get(name)?.id || null;
  const prodDefs = [
    ['Mineral Water 500ml', 'মিনারেল ওয়াটার ৫০০মি.লি.', 'Drinks', 12, 20, 60, 1], ['Soft Drink Can', 'সফট ড্রিংক ক্যান', 'Drinks', 35, 50, 40, 0], ['Energy Drink', 'এনার্জি ড্রিংক', 'Drinks', 70, 100, 3, 0],
    ['Cold Coffee', 'কোল্ড কফি', 'Coffee Station', 60, 120, 25, 1], ['Hot Coffee', 'হট কফি', 'Coffee Station', 30, 70, 40, 0], ['Fresh Lemon Juice', 'ফ্রেশ লেবুর জুস', 'Juice Bar', 25, 60, 20, 1],
    ['Seasonal Fruit Juice', 'মৌসুমী ফলের জুস', 'Juice Bar', 45, 100, 0, 0], ['Chips', 'চিপস', 'Snacks', 18, 30, 50, 0], ['Chicken Sandwich', 'চিকেন স্যান্ডউইচ', 'Food', 80, 150, 12, 1],
    ['Football Socks (pair)', 'ফুটবল মোজা (জোড়া)', 'Others', 120, 200, 15, 0],
  ];
  const prods = prodDefs.map(([en, bn, c, buy, sell, stock, feat], i) => shop.saveProduct(null, { sku: `SMPL-${String(i + 1).padStart(3, '0')}`, name_en: en, name_bn: bn, category_id: cat(c),
    description_en: 'SAMPLE product – set your real items and prices.', purchase_price: buy, selling_price: sell, opening_stock: stock, low_stock_level: 5, featured: !!feat, is_sample: true }, staff.manager, null));
  const sup = d.prepare(`INSERT INTO suppliers(name, phone, address, note, active, created_at) VALUES ('SAMPLE Beverage Supplier', '01900000200', 'Sample address', 'SAMPLE supplier', 1, ?)`).run(t0).lastInsertRowid;
  shop.createPurchase({ supplier_id: sup, purchase_date: day(-2), paid_amount: 1000, note: 'SAMPLE purchase', is_sample: true,
    items: [{ product_id: prods[0].id, qty: 48, unit_cost: 12 }, { product_id: prods[1].id, qty: 24, unit_cost: 35 }] }, staff.manager, null);
  // A closed shift yesterday and an open shift today for the counter.
  clock = at(day(-1), 900);
  shop.openShift(counter, 2000, null);
  shop.sell({ items: [{ product_id: prods[0].id, qty: 4 }, { product_id: prods[3].id, qty: 2 }], method: 'cash', customer_name: 'Walk-in (SAMPLE)', is_sample: true }, counter, null);
  shop.sell({ items: [{ product_id: prods[8].id, qty: 2 }, { product_id: prods[5].id, qty: 2 }], method: 'bkash', trx_id: trx(), customer_mobile: cust[0].mobile, is_sample: true }, counter, null);
  clock = at(day(-1), 1380);
  const ex = shop.currentShift(counter.id);
  shop.closeShift(counter, { counted_cash: ex.expected, note: 'SAMPLE close', handed_to: 'SAMPLE Manager' }, { canAll: false });
  clock = null;
  shop.openShift(counter, 1500, null);
  shop.sell({ items: [{ product_id: prods[1].id, qty: 3 }, { product_id: prods[7].id, qty: 3 }], method: 'cash', is_sample: true }, counter, null);
  d.prepare('UPDATE sales SET is_sample = 1').run();
  require('../src/menuPhotos').apply(d);
  log('  shop: %d products, sales and shifts', prods.length);

  // ---------------------------------------------------------------- finance
  const insExp = d.prepare(`INSERT INTO expenses(category, amount, business_date, description, paid_to, method, staff_id, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);
  [['electricity', 14500, -25, 'SAMPLE electricity bill', 'DESCO (sample)'], ['maintenance', 6000, -12, 'SAMPLE turf brushing & infill', 'Sample vendor'], ['staff_salary', 36000, -28, 'SAMPLE staff salaries', 'Staff'],
    ['marketing', 3000, -6, 'SAMPLE Facebook boost', 'Meta (sample)'], ['facility', 2500, -2, 'SAMPLE floodlight bulb', 'Sample electric shop']]
    .forEach(([c, a, n, desc, to]) => insExp.run(c, a, day(n), desc, to, 'cash', staff.accountant.id, t0, t0));
  d.prepare(`INSERT INTO other_revenue(category, amount, business_date, description, method, staff_id, is_sample, created_at) VALUES ('membership', 5000, ?, 'SAMPLE monthly membership', 'cash', ?, 1, ?)`).run(day(-10), staff.accountant.id, t0);

  // ---------------------------------------------------------------- discounts, coupon, holiday / event
  d.prepare(`INSERT INTO discounts(name, kind, value_type, value, activity, min_amount, max_discount, valid_from, valid_to, active, is_sample, created_at, updated_at)
    VALUES ('SAMPLE Morning 10% off cricket', 'percentage', 'percent', 10, 'cricket', 0, 500, ?, ?, 1, 1, ?, ?)`).run(day(0), day(60), t0, t0);
  d.prepare(`INSERT INTO coupons(code, description, value_type, value, activity, min_amount, max_discount, max_uses, per_customer_limit, valid_from, valid_to, active, is_sample, created_at, updated_at)
    VALUES ('SAMPLE200', 'SAMPLE coupon: ৳200 off bookings of ৳1,000 or more', 'fixed', 200, NULL, 1000, NULL, 50, 1, ?, ?, 1, 1, ?, ?)`).run(day(0), day(90), t0, t0);
  d.prepare(`INSERT OR IGNORE INTO holidays(date, name_en, name_bn, kind) VALUES (?, 'SAMPLE public holiday (holiday rates)', 'স্যাম্পল সরকারি ছুটি', 'holiday')`).run(day(20));
  d.prepare(`INSERT OR IGNORE INTO holidays(date, name_en, name_bn, kind) VALUES (?, 'SAMPLE corporate event day', 'স্যাম্পল কর্পোরেট ইভেন্ট', 'event')`).run(day(25));

  // ---------------------------------------------------------------- community
  const prof = [[0, 'football', 'Striker', 'intermediate', 'Weekday evenings'], [1, 'cricket', 'All-rounder', 'advanced', 'Friday mornings'], [2, 'badminton', 'Singles', 'beginner', 'Weekends'], [4, 'mini_bar_football', 'Defender', 'intermediate', 'After 8 PM']];
  for (const [i, sport, pos, exp, avail] of prof) community.saveProfile(cust[i], { display_name: cust[i].full_name, preferred_sport: sport, position: pos, experience: exp, available_time: avail, location: 'Dhaka', bio: 'SAMPLE player profile.' });
  const rq = [[0, 'football', 3, 2, '8:00 PM', 'intermediate', 'Need 3 more for a friendly 7-a-side. (SAMPLE)'], [1, 'cricket', 4, 4, '7:00 AM', 'any', 'Short tape-ball match, all welcome. (SAMPLE)'], [2, 'badminton', 1, 3, '6:00 PM', 'beginner', 'Looking for a doubles partner. (SAMPLE)']];
  for (const [i, sport, need, dd, tm, lvl, desc] of rq) {
    const r = community.createRequest(cust[i], { sport, players_needed: need, play_date: day(dd), play_time: tm, level: lvl, description: desc });
    d.prepare(`UPDATE player_requests SET is_sample = 1, status = CASE WHEN status = 'hidden' THEN 'open' ELSE status END, moderation_reason = NULL WHERE id = ?`).run(r.id);
  }
  try { community.join(cust[3], d.prepare('SELECT id FROM player_requests ORDER BY id LIMIT 1').get().id, 'I can play as goalkeeper. (SAMPLE)'); } catch { /* join rules may differ; optional */ }

  // v6.0 social: SAMPLE friendships, a short chat and community posts (every text says SAMPLE).
  const pk = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const fr = d.prepare(`INSERT OR IGNORE INTO friendships(requester_id, addressee_id, pair_key, status, created_at, responded_at) VALUES (?, ?, ?, ?, ?, ?)`);
  fr.run(cust[0].id, cust[1].id, pk(cust[0].id, cust[1].id), 'accepted', t0 - 86400 * 3, t0 - 86400 * 3 + 600);
  fr.run(cust[2].id, cust[0].id, pk(cust[2].id, cust[0].id), 'accepted', t0 - 86400 * 2, t0 - 86400 * 2 + 900);
  fr.run(cust[4].id, cust[0].id, pk(cust[4].id, cust[0].id), 'pending', t0 - 3600, null);
  const msg = d.prepare('INSERT INTO chat_messages(sender_id, recipient_id, body, created_at, read_at) VALUES (?, ?, ?, ?, ?)');
  msg.run(cust[1].id, cust[0].id, 'SAMPLE: Football tonight at 8? We need one more.', t0 - 5400, t0 - 5000);
  msg.run(cust[0].id, cust[1].id, 'SAMPLE: Yes! I will book the turf and add you to the team.', t0 - 4800, t0 - 4500);
  msg.run(cust[1].id, cust[0].id, 'SAMPLE: Great, see you at the arena.', t0 - 1200, null);
  const post = d.prepare(`INSERT INTO community_posts(customer_id, category, sport, rating, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
  post.run(cust[0].id, 'match', 'football', null, 'SAMPLE post: 7-a-side under the floodlights last night — we won 5–3! Thanks to everyone who joined.', t0 - 86400);
  post.run(cust[1].id, 'service', 'cricket', 5, 'SAMPLE post: Booking was quick and the cricket net was in great shape. Staff were helpful.', t0 - 43200);
  post.run(cust[2].id, 'experience', 'badminton', 4, 'SAMPLE post: First time playing indoor badminton here — good lighting, clean court.', t0 - 7200);
  const firstPost = d.prepare('SELECT id FROM community_posts ORDER BY id LIMIT 1').get().id;
  d.prepare('INSERT OR IGNORE INTO community_post_likes(post_id, customer_id, created_at) VALUES (?, ?, ?)').run(firstPost, cust[1].id, t0 - 80000);
  d.prepare('INSERT INTO community_post_comments(post_id, customer_id, body, created_at) VALUES (?, ?, ?, ?)').run(firstPost, cust[2].id, 'SAMPLE comment: Great match, count me in next time!', t0 - 70000);

  // ---------------------------------------------------------------- an unmatched SMS for the SMS inbox
  const crypto = require('crypto');
  const raw = 'SAMPLE SMS: You have received Tk 500.00 from 01900000077. Ref 0. Fee Tk 0.00. Balance Tk 0.00. TrxID SMPLSMS001 at ' + time.fmtDate(t0);
  d.prepare(`INSERT INTO received_payments(provider, sender_id, trx_id, amount, sender_number, received_at, raw_sms, msg_hash, status, status_reason, created_at, updated_at)
    VALUES ('bkash', 'bKash', 'SMPLSMS001', 500, '01900000077', ?, ?, ?, 'unmatched', 'SAMPLE message – no booking has this TrxID', ?, ?)`).run(t0 - 1800, raw, crypto.createHash('sha256').update('bKash' + raw).digest('hex'), t0, t0);

  db.now = realNow;
  const counts = d.prepare(`SELECT (SELECT COUNT(*) FROM bookings) b, (SELECT COUNT(*) FROM payments) p, (SELECT COUNT(*) FROM vouchers) v, (SELECT COUNT(*) FROM refunds) r, (SELECT COUNT(*) FROM sales) s`).get();
  log('  totals: %d bookings, %d payments, %d vouchers, %d refunds, %d sales', counts.b, counts.p, counts.v, counts.r, counts.s);
  return { password: SAMPLE_PASSWORD, staff: staffRows.map((r) => ({ username: r[1], role: r[2] })), customers: people.map((p) => p[1]) };
}

module.exports = { run, SAMPLE_PASSWORD };

if (require.main === module) {
  run().then((r) => {
    console.log('\nSAMPLE data loaded. Every sample sign-in uses the password: %s', r.password);
    console.log('Staff (admin at /admin):', r.staff.map((s) => `${s.username} (${s.role})`).join(', '));
    console.log('Customers (mobile numbers):', r.customers.join(', '));
    db.close();
  }).catch((e) => { console.error('Sample data failed:', e.message); db.close(); process.exit(1); });
}
