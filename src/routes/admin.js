'use strict';
// Admin & staff API (/api/admin). Every route checks a permission on the server.
const express = require('express');
const db = require('../db');
const time = require('../time');
const auth = require('../auth');
const settings = require('../settings');
const pricing = require('../pricing');
const R = require('../reservations');
const bookings = require('../bookings');
const payments = require('../payments');
const vouchers = require('../vouchers');
const voucherView = require('../voucherView');
const audit = require('../audit');
const perms = require('../permissions');
const { fail, str, int, normMobile, normEmail, makeId, asyncH } = require('../util');
const { activityList } = require('./public');

const router = express.Router();
const P = auth.requirePerm;
router.use(auth.requireStaff);

const actor = (req) => ({ type: 'staff', id: req.staff.id });
router.use('/', require('./adminSms'));
router.use('/', require('./adminOps'));
router.use('/', require('./adminShop'));
router.use('/', require('./adminSystem'));
router.use('/', require('./adminGroups'));

function staffBookingView(b, req) {
  const v = bookings.publicView(b);
  let customer;
  if (b.customer_id) {
    const c = db.get().prepare('SELECT id, customer_code, full_name, mobile, email, status FROM customers WHERE id = ?').get(b.customer_id);
    customer = { ...c, type: 'registered' };
  } else customer = { type: 'guest', full_name: b.guest_name, mobile: b.guest_mobile, email: b.guest_email };
  return {
    ...v, id: b.id, customer, internal_note: b.internal_note, customer_note: b.customer_note, source: b.source,
    created_by: b.created_by_staff ? db.get().prepare('SELECT full_name FROM staff WHERE id = ?').get(b.created_by_staff)?.full_name : null,
    approved_by: b.approved_by ? db.get().prepare('SELECT full_name FROM staff WHERE id = ?').get(b.approved_by)?.full_name : null,
    approved_at: b.approved_at, updated_at: b.updated_at, allowed_transitions: bookings.staffTransitions(b.booking_status), recurring_id: b.recurring_id, group_id: b.group_id || null,
    // v8.25 why Approve is (not) possible: verified vs required advance, from the same check the server enforces
    approval: ['pending', 'on_hold'].includes(b.booking_status) ? bookings.approvalCheck(b) : null,
  };
}

// ---------------------------------------------------------------- overview
router.get('/overview', P('overview.view'), (req, res) => {
  bookings.expireStale();
  const d = db.get();
  const t = db.now();
  const dash = require('../reports').dashboard();
  const out = { today: dash.today, kpis: dash.kpis, sample_data: dash.sample_data, chart_facilities: dash.chart_facilities, trend: dash.trend.map(({ date, total, approved, new_customers }) => ({ date, total, approved, new_customers })) };
  // Money figures only for roles that may see payments / finance.
  if (!auth.can(req, 'payments.view') && !auth.can(req, 'finance.view')) for (const k of ['today_revenue', 'monthly_revenue', 'outstanding_due', 'today_expenses', 'items_sales_today']) delete out.kpis[k];
  else { out.chart_revenue = dash.chart_revenue; out.trend = dash.trend; out.month = dash.month; }
  if (auth.can(req, 'sms.view')) {
    out.sms_to_check = d.prepare(`SELECT COUNT(*) c FROM received_payments WHERE status IN ('unmatched','needs_review')`).get().c;
    out.payments_needs_review = d.prepare(`SELECT COUNT(*) c FROM payments WHERE status = 'pending_verification' AND review_status = 'needs_review'`).get().c;
  }
  out.upcoming = d.prepare(`SELECT * FROM bookings WHERE booking_status IN ('approved','pending') AND end_at > ? ORDER BY start_at LIMIT 6`).all(t).map((b) => staffBookingView(b, req));
  // v8.1 dashboard extras; money columns only for roles that may see money.
  const money = out.kpis.today_revenue !== undefined, ex = dash.extra;
  out.extra = { from: ex.from, status_mix: ex.status_mix, funnel: ex.funnel, top_facilities: ex.top_facilities.map((r) => (money ? r : { ...r, revenue: undefined })), top_items: money ? ex.top_items : [] };
  out.recent = ex.recent.map((id) => staffBookingView(bookings.byId(id), req));
  // v8.3 Floodlight dashboard: utilisation goals per facility (month to date) and recent transactions (money roles only).
  const today = dash.today || require('../time').today();
  out.utilization = require('../reports').run('facilities', `${today.slice(0, 7)}-01`, today).rows.map((r) => ({ facility: r.facility, pct: r.utilisation_pct, hours: r.hours_booked, open: r.open_hours }));
  if (money && auth.can(req, 'payments.view')) {
    out.recent_payments = d.prepare(`SELECT p.id, p.amount, p.method, p.status, p.submitted_at, COALESCE(b.reference, r.code, 'Team: ' || tt.name) AS reference, COALESCE(c.full_name, b.guest_name, tt.captain_name) AS customer_name
      FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id LEFT JOIN tournament_teams tt ON tt.id = p.team_id
      LEFT JOIN customers c ON c.id = COALESCE(b.customer_id, r.customer_id, tt.captain_customer_id) ORDER BY p.submitted_at DESC, p.id DESC LIMIT 6`).all();
  }
  // Live status per unit right now.
  const units = d.prepare(`SELECT * FROM resources WHERE bookable = 1 AND active = 1 ORDER BY sort`).all();
  out.live = units.map((u) => {
    const r = d.prepare(`SELECT r.kind, r.booking_id, r.end_at, r.activity FROM reservation_units ru JOIN reservations r ON r.id = ru.reservation_id
      WHERE ru.unit_id = ? AND ru.active = 1 AND ru.start_at <= ? AND ru.end_at > ? LIMIT 1`).get(u.id, t, t);
    const b = r?.booking_id ? bookings.byId(r.booking_id) : null;
    return { code: u.code, name_en: u.name_en, name_bn: u.name_bn, kind: u.kind,
      state: !r ? 'free' : r.kind === 'maintenance' || r.kind === 'closure' ? 'maintenance' : 'in_use',
      activity: r?.activity || null, until: r ? time.fmtTime(r.end_at) : null, reference: b?.reference || null };
  });
  res.json(out);
});

// Quick rates (AI Studio admin "Facility & Pricing" modal): normal, peak window, weekend (Fri+Sat) and capacity in one form.
// Stored as ordinary pricing rules, so the detailed Pricing editor still shows and edits them.
router.get('/facilities/:code/quick-rates', P('pricing.view'), (req, res) => {
  const a = db.get().prepare('SELECT * FROM activities WHERE code = ?').get(String(req.params.code));
  if (!a) fail(404, 'not_found', 'Facility not found.');
  const rules = db.get().prepare('SELECT * FROM pricing_rules WHERE activity = ? AND active = 1 AND unit_id IS NULL AND holiday_only = 0 AND valid_from IS NULL AND valid_to IS NULL ORDER BY priority DESC, id DESC').all(a.code);
  const normal = rules.find((r) => r.label === 'normal' && r.start_minute === 0 && r.end_minute === 1440);
  const peak = rules.find((r) => r.label === 'peak');
  const weekend = rules.find((r) => r.label === 'weekend');
  const unit = db.get().prepare('SELECT * FROM resources WHERE kind = ? AND bookable = 1 ORDER BY sort LIMIT 1').get(a.unit_kind);
  res.json({ code: a.code, name: a.name_en, active: !!a.active, normal: normal?.rate_per_hour ?? null, peak: peak?.rate_per_hour ?? null,
    peak_start: peak ? peak.start_minute / 60 : 19, peak_end: peak ? peak.end_minute / 60 : 23, weekend: weekend?.rate_per_hour ?? null,
    capacity: a.unit_mode === 'capacity' && unit ? unit.capacity : null, capacity_editable: a.unit_mode === 'capacity' });
});
router.post('/facilities/:code/quick-rates', P('pricing.edit'), (req, res) => {
  const a = db.get().prepare('SELECT * FROM activities WHERE code = ?').get(String(req.params.code));
  if (!a) fail(404, 'not_found', 'Facility not found.');
  const b = req.body || {};
  const n = int(b.normal), pk = b.peak === '' || b.peak == null ? null : int(b.peak), wk = b.weekend === '' || b.weekend == null ? null : int(b.weekend);
  const ps = int(b.peak_start), pe = int(b.peak_end);
  const e = {};
  if (n == null || n < 0) e.normal = 'Enter the normal hourly rate.';
  if (pk != null && (pk < 0 || ps == null || pe == null || ps < 0 || pe > 27 || pe <= ps)) e.peak_end = 'Peak hours must be between 0 and 27, end after start.';
  if (wk != null && wk < 0) e.weekend = 'Cannot be negative.';
  if (Object.keys(e).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: e });
  const t = db.now();
  db.immediate(() => {
    db.get().prepare(`UPDATE pricing_rules SET active = 0, updated_at = ? WHERE activity = ? AND active = 1 AND unit_id IS NULL AND holiday_only = 0 AND valid_from IS NULL AND valid_to IS NULL AND label IN ('normal','peak','weekend')`).run(t, a.code);
    const ins = db.get().prepare(`INSERT INTO pricing_rules(activity, unit_id, label, name, rate_per_hour, start_minute, end_minute, days_mask, holiday_only, priority, active, is_sample, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 0, ?, 1, 0, ?, ?)`);
    ins.run(a.code, 'normal', 'Normal rate', n, 0, 1440, 127, 0, t, t);
    if (wk != null) { ins.run(a.code, 'weekend', 'Weekend rate (Fri & Sat)', wk, 360, 1440, (1 << 5) | (1 << 6), 5, t, t); ins.run(a.code, 'weekend', 'Weekend rate (after midnight)', wk, 0, 180, (1 << 6) | 1, 5, t, t); }
    if (pk != null) {
      // Peak windows may pass midnight (e.g. 19–26 = 7 PM – 2 AM): split at 24:00 into two rules.
      if (pe <= 24) ins.run(a.code, 'peak', `Peak ${ps}:00–${pe % 24}:00`, pk, ps * 60, pe * 60, 127, 10, t, t);
      else { ins.run(a.code, 'peak', `Peak ${ps}:00–24:00`, pk, ps * 60, 1440, 127, 10, t, t); ins.run(a.code, 'peak', `Peak 00:00–${pe - 24}:00`, pk, 0, (pe - 24) * 60, 127, 10, t, t); }
    }
    if (a.unit_mode === 'capacity' && int(b.capacity) > 0) db.get().prepare('UPDATE resources SET capacity = ? WHERE kind = ? AND bookable = 1').run(Math.min(500, int(b.capacity)), a.unit_kind);
    if (b.active !== undefined) db.get().prepare(`UPDATE activities SET active = ?, status = CASE WHEN ? = 1 THEN 'available' WHEN status = 'coming_soon' THEN status ELSE 'on_hold' END WHERE code = ?`).run(b.active ? 1 : 0, b.active ? 1 : 0, a.code);
  });
  audit.log(actor(req), 'pricing.quick_rates', 'activity', a.code, null, { normal: n, peak: pk, peak_start: ps, peak_end: pe, weekend: wk, capacity: int(b.capacity) || null, active: b.active }, null, req.ip);
  res.json({ ok: true });
});

// Sidebar badges (polled every 30 s): only counts the staff member is allowed to see.
router.get('/badges', (req, res) => {
  const d = db.get(); const out = {};
  if (auth.can(req, 'bookings.view')) out.bookings = d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status IN ('pending','on_hold') AND recurring_id IS NULL`).get().n + d.prepare(`SELECT COUNT(*) n FROM recurring_bookings WHERE status = 'pending'`).get().n;
  if (auth.can(req, 'payments.view')) out.payments = d.prepare(`SELECT COUNT(*) n FROM payments WHERE status = 'pending_verification'`).get().n + d.prepare(`SELECT COUNT(*) n FROM refunds WHERE status = 'requested'`).get().n;
  if (auth.can(req, 'notifications.view')) out.notifications = d.prepare(`SELECT COUNT(*) n FROM notifications n WHERE (n.recipient_type = 'staff_all' OR (n.recipient_type = 'staff' AND n.recipient_id = ?)) AND n.id > (SELECT COALESCE(MAX(id), 0) - 100 FROM notifications)
    AND NOT EXISTS (SELECT 1 FROM staff_notification_reads r WHERE r.notification_id = n.id AND r.staff_id = ?)`).get(req.staff.id, req.staff.id).n;
  if (auth.can(req, 'products.view')) out.pos = d.prepare(`SELECT COUNT(*) n FROM products WHERE deleted_at IS NULL AND track_stock = 1 AND status <> 'hidden' AND stock_qty <= low_stock_level`).get().n;
  res.json(out);
});

// ---------------------------------------------------------------- bookings
router.get('/bookings', P('bookings.view'), (req, res) => {
  bookings.expireStale();
  const q = req.query;
  const where = [], args = [];
  if (q.status === 'active') where.push(`b.booking_status IN ('pending','on_hold','approved') AND b.end_at > ${db.now()}`);
  else if (q.status === 'history') where.push(`(b.booking_status IN ('completed','cancelled','rejected','expired','no_show') OR b.end_at <= ${db.now()})`);
  else if (q.status) { where.push('b.booking_status = ?'); args.push(String(q.status)); }
  if (q.recurring === '1') where.push('b.recurring_id IS NOT NULL');
  if (q.payment_status) { where.push('b.payment_status = ?'); args.push(String(q.payment_status)); }
  if (q.activity) { where.push('b.activity = ?'); args.push(String(q.activity)); }
  if (q.source) { where.push('b.source = ?'); args.push(String(q.source)); }
  if (q.from && time.isValidDate(q.from)) { where.push('b.booking_date >= ?'); args.push(q.from); }
  if (q.to && time.isValidDate(q.to)) { where.push('b.booking_date <= ?'); args.push(q.to); }
  if (q.q) {
    const s = `%${String(q.q).trim().slice(0, 60)}%`;
    where.push('(b.reference LIKE ? OR b.guest_name LIKE ? OR b.guest_mobile LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ?)');
    args.push(s, s, s, s, s, s);
  }
  const page = Math.max(1, int(q.page) || 1), size = Math.min(100, Math.max(5, int(q.size) || 25));
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const sort = q.sort === 'created' ? 'b.created_at DESC' : 'b.start_at DESC';
  const total = db.get().prepare(`SELECT COUNT(*) c FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id ${w}`).get(...args).c;
  const rows = db.get().prepare(`SELECT b.* FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id ${w} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  res.json({ total, page, size, bookings: rows.map((b) => staffBookingView(b, req)) });
});

router.get('/bookings/:id', P('bookings.view'), (req, res) => {
  const b = bookings.byId(int(req.params.id));
  if (!b) fail(404, 'not_found', 'Booking not found.');
  const out = staffBookingView(b, req);
  out.payments = auth.can(req, 'payments.view') ? payments.forBooking(b.id) : null;
  out.history = db.get().prepare(`SELECT a.action, a.old_values, a.new_values, a.reason, a.created_at, a.actor_type, s.full_name AS actor_name
    FROM audit_logs a LEFT JOIN staff s ON a.actor_type = 'staff' AND s.id = a.actor_id
    WHERE a.entity = 'booking' AND a.entity_id = ? ORDER BY a.id`).all(String(b.id));
  const v = vouchers.byBooking(b.id);
  out.voucher = v ? { voucher_no: v.voucher_no, status: vouchers.effectiveStatus(v, b), qr_url: voucherView.qrUrl(v) } : null;
  const held = R.activeReservationForBooking(b.id);
  out.reservation = held ? { id: held.id, units: R.unitsOfReservation(held.id) } : null;
  res.json(out);
});

function findOrCreateCustomer(body, req) {
  if (body.customer_id) {
    const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(body.customer_id));
    if (!c) fail(400, 'bad_customer', 'Customer not found.');
    if (c.status !== 'active') fail(409, 'blocked', 'This customer is blocked.');
    return c;
  }
  const name = str(body.customer_name, 80);
  const mobile = normMobile(body.customer_mobile);
  if (name.length < 2 || !mobile) fail(400, 'validation', 'Enter the customer name and a valid mobile number.');
  const existing = db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
  if (existing) return existing;
  const email = normEmail(body.customer_email);
  if (email === undefined) fail(400, 'validation', 'Invalid email.');
  return db.immediate(() => {
    const code = makeId('CUS', time.businessDate());
    const id = db.get().prepare(`INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, created_at, created_by_staff)
      VALUES (?, ?, ?, ?, NULL, 'active', ?, ?)`).run(code, name, mobile, email, db.now(), req.staff.id).lastInsertRowid;
    audit.log(actor(req), 'customer.create', 'customer', id, null, { customer_code: code, full_name: name, mobile }, 'Created with manual booking', req.ip);
    return db.get().prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });
}

// Manual booking (walk-in / phone). Same engine, same conflict check.
router.post('/bookings', P('bookings.create'), (req, res) => {
  const b = req.body || {};
  const source = ['admin', 'phone', 'walk_in'].includes(b.source) ? b.source : 'admin';
  const approve = b.approve === true;
  if (approve && !auth.can(req, 'bookings.approve')) fail(403, 'forbidden', 'You cannot approve bookings.');
  const withPay = b.payment && int(b.payment.amount) > 0;
  if (withPay && !auth.can(req, 'payments.record')) fail(403, 'forbidden', 'You cannot record payments.');
  // v8.25 "Approve immediately" uses the same approval rule as everywhere else: the booking is created pending, the
  // payment (if any) is recorded, then it is approved — all in ONE transaction. If the verified advance is short, the
  // whole request is refused and nothing is saved (no booking, no payment, no voucher, no notification).
  const out = db.immediate(() => {
    const c = findOrCreateCustomer(b, req); // inside: a refused approval leaves no new customer record either
    const booking = bookings.create({
      activity: str(b.activity, 40), date: str(b.date, 10), start_minute: b.start_minute, duration_minutes: b.duration_minutes,
      unit_code: b.unit_code ? str(b.unit_code, 40) : null, players: b.players, quantity: b.quantity, coupon_code: str(b.coupon_code, 40) || null,
      internal_note: str(b.internal_note, 1000) || null,
    }, { customerId: c.id, priceOverride: b.price_override != null && b.price_override !== '' && auth.can(req, 'pricing.edit') ? int(b.price_override) : null, source, isStaff: true, staffId: req.staff.id, actor: actor(req), ip: req.ip, quiet: approve });
    if (withPay) payments.record(booking, b.payment, { staff: req.staff, ip: req.ip, quiet: approve });
    if (!approve) return bookings.byId(booking.id);
    const chk = bookings.approvalCheck(bookings.byId(booking.id));
    if (!chk.ok) fail(409, 'advance_not_verified', `Not saved: approving now needs the advance. ${chk.reason.replace(' Record or verify the payment first.', '')} Record at least ৳${chk.short} under "Record a payment now", or switch off "Approve immediately" to save it as pending.`, { approval: chk });
    return bookings.transition(booking.id, 'approved', { actor: actor(req), ip: req.ip, staffId: req.staff.id, reason: 'Approved when created' });
  });
  res.status(201).json({ booking: staffBookingView(out, req) });
});

router.post('/bookings/:id/status', (req, res, next) => {
  const to = String(req.body?.to || '');
  const need = { approved: 'bookings.approve', rejected: 'bookings.approve', on_hold: 'bookings.approve', pending: 'bookings.approve', cancelled: 'bookings.cancel', completed: 'bookings.edit', no_show: 'bookings.edit' }[to];
  if (!need) return next(new (require('../util').HttpError)(400, 'bad_status', 'Unknown status.'));
  P(need)(req, res, (err) => {
    if (err) return next(err);
    try {
      const nb = bookings.transition(int(req.params.id), to, { actor: actor(req), reason: str(req.body?.reason, 300) || null, ip: req.ip, staffId: req.staff.id });
      res.json({ booking: staffBookingView(nb, req) });
    } catch (e) { next(e); }
  });
});

router.post('/bookings/:id/reschedule', P('bookings.reschedule'), (req, res) => {
  const b = req.body || {};
  const nb = bookings.reschedule(int(req.params.id), { date: str(b.date, 10), start_minute: b.start_minute, duration_minutes: b.duration_minutes, unit_code: b.unit_code || null },
    { actor: actor(req), reason: str(b.reason, 300), ip: req.ip, staffId: req.staff.id, reprice: b.reprice !== false });
  res.json({ booking: staffBookingView(nb, req) });
});

router.post('/bookings/:id/note', P('bookings.edit'), (req, res) => {
  const bk = bookings.byId(int(req.params.id));
  if (!bk) fail(404, 'not_found', 'Booking not found.');
  const note = str(req.body?.internal_note, 1000);
  db.get().prepare('UPDATE bookings SET internal_note = ?, updated_at = ? WHERE id = ?').run(note || null, db.now(), bk.id);
  audit.log(actor(req), 'booking.note', 'booking', bk.id, { internal_note: bk.internal_note }, { internal_note: note }, null, req.ip);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- approval center
router.get('/approvals', P('bookings.view'), (req, res) => {
  bookings.expireStale();
  const rows = db.get().prepare(`SELECT * FROM bookings WHERE booking_status IN ('pending','on_hold') AND recurring_id IS NULL ORDER BY start_at LIMIT 200`).all();
  const series = db.get().prepare(`SELECT * FROM recurring_bookings WHERE status = 'pending' ORDER BY id`).all().map((x) => require('../recurring').view(x, { staff: true }));
  const teams = db.get().prepare(`SELECT tt.*, t.name_en AS tournament, t.code AS tournament_code FROM tournament_teams tt JOIN tournaments t ON t.id = tt.tournament_id WHERE tt.status = 'pending' ORDER BY tt.id`).all();
  const refunds = auth.can(req, 'refunds.approve') ? db.get().prepare(`SELECT rf.*, b.reference FROM refunds rf LEFT JOIN bookings b ON b.id = rf.booking_id WHERE rf.status = 'requested' ORDER BY rf.id`).all() : [];
  res.json({ series, teams, refunds,
    items: rows.map((b) => {
      const v = staffBookingView(b, req);
      const held = R.activeReservationForBooking(b.id);
      let conflict = !held;
      if (held) for (const u of R.unitsOfReservation(held.id)) if (R.freeCapacity(R.unitById(u.unit_id), b.start_at, b.end_at, held.id) < u.quantity) conflict = true;
      v.checks = {
        slot_held: !!held,
        conflict_free: !conflict,
        customer_ok: v.customer.type === 'guest' || v.customer.status === 'active',
        payment: b.payment_status,
        advance_covered: !!v.approval?.ok, // v8.25 same check the server enforces (verified only)
        in_future: b.end_at > db.now(),
      };
      return v;
    }),
  });
});

// ---------------------------------------------------------------- calendar
router.get('/calendar', P('calendar.view'), (req, res) => {
  const from = time.isValidDate(req.query.from) ? req.query.from : time.businessDate();
  const days = Math.min(42, Math.max(1, int(req.query.days) || 1));
  // Business days: 06:00 to 06:00 next morning.
  const s = time.toEpoch(from, time.BUSINESS_DAY_START_MIN), e = time.toEpoch(time.addDays(from, days), time.BUSINESS_DAY_START_MIN);
  const units = db.get().prepare('SELECT id, code, name_en, name_bn, kind, capacity FROM resources WHERE bookable = 1 AND active = 1 ORDER BY sort').all();
  const rows = db.get().prepare(`SELECT ru.unit_id, ru.start_at, ru.end_at, ru.quantity, r.id AS reservation_id, r.kind, r.note, r.activity, r.booking_id,
      b.reference, b.booking_status, b.payment_status, b.unit_labels, COALESCE(c.full_name, b.guest_name) AS customer_name
    FROM reservation_units ru JOIN reservations r ON r.id = ru.reservation_id
    LEFT JOIN bookings b ON b.id = r.booking_id LEFT JOIN customers c ON c.id = b.customer_id
    WHERE ru.active = 1 AND ru.start_at < ? AND ru.end_at > ? ORDER BY ru.start_at`).all(e, s);
  const acts = Object.fromEntries(db.get().prepare('SELECT code, open_minute, close_minute, name_en, name_bn FROM activities').all().map((a) => [a.code, a]));
  res.json({
    from, days, units, activities: acts,
    blocks: rows.map((r) => ({ ...r, label: `${time.fmtTime(r.start_at)} – ${time.fmtTime(r.end_at)}`, date: time.businessDate(r.start_at) })),
  });
});

router.get('/availability', P('calendar.view'), (req, res) => {
  const a = bookings.getActivity(String(req.query.activity || ''));
  if (!a) fail(404, 'bad_activity', 'Unknown activity.');
  const date = String(req.query.date || '');
  if (!time.isValidDate(date)) fail(400, 'bad_date', 'Invalid date.');
  const rules = pricing.loadRules(a.code);
  const holidays = pricing.loadHolidays(date, time.addDays(date, 1));
  res.json(R.availability(a, date, { quote: (s, e, unitIds) => pricing.quote({ activity: a.code, startAt: s, endAt: e, unitIds, rules, holidays, chargePerPerson: bookings.chargePerPerson(a) }) }));
});

router.post('/quote', P('bookings.create'), (req, res) => {
  const a = bookings.getActivity(String(req.body?.activity || ''));
  if (!a) fail(404, 'bad_activity', 'Unknown activity.');
  const iv = bookings.resolveInterval(a, req.body, { isStaff: true });
  const cust = req.body.customer_id ? int(req.body.customer_id) : null;
  const quantity = Math.max(1, int(req.body.quantity) || 1);
  const unitIds = bookings.quoteUnitIds(a, iv.startAt, iv.endAt, { unitCode: req.body.unit_code ? str(req.body.unit_code, 40) : null, quantity }); // v8.26.2 the chosen court's own rate
  res.json(bookings.quoteFor(a, iv.startAt, iv.endAt, { quantity, unitIds, customerId: cust, couponCode: str(req.body.coupon_code, 40) || null }));
});

// ---------------------------------------------------------------- payments
// v8.3 (2.5) payment verification dashboard: KPIs, search / filters / sort / pagination, details with screenshot viewer,
// duplicate TrxID / screenshot warnings, resubmission chain, full history. RBAC: payments.view (see), payments.verify
// (approve), payments.reject (reject, reason required). Every decision and every screenshot view is audit-logged.
const PAY_FROM = `FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id LEFT JOIN tournament_teams tt ON tt.id = p.team_id
    LEFT JOIN customers c ON c.id = COALESCE(b.customer_id, r.customer_id, tt.captain_customer_id) LEFT JOIN staff s ON s.id = p.decided_by`;
const PAY_SELECT = `SELECT p.id, p.booking_id, p.recurring_id, p.team_id, p.method, p.amount, p.trx_id, p.raw_trx_id, p.normalized_trx_id, p.sender_number, p.contact_number,
      p.status, p.source, p.submitted_by_type, p.submitted_at, p.decided_at, p.decision_reason, p.receipt_no, p.verified_via, p.matched_sms_id, p.review_status, p.review_reason,
      p.previous_payment_id, p.duplicate_screenshot_of, p.screenshot_mime, p.screenshot_bytes, p.original_bytes, p.screenshot_width, p.screenshot_height,
      p.original_sha256, p.optimized_sha256, p.screenshot_expires_at, p.screenshot_deleted_at, (p.screenshot_path IS NOT NULL) AS has_file,
      p.agent_verified, p.agent_extracted_trx_id, p.agent_verified_at,
      COALESCE(b.reference, r.code, 'Team: ' || tt.name) AS reference,
      COALESCE(b.total_amount, r.total_amount, tt.fee_amount) AS total_amount, COALESCE(b.advance_amount, r.advance_amount, tt.fee_amount) AS advance_amount,
      COALESCE(b.paid_amount, r.paid_amount, tt.paid_amount) AS paid_amount, COALESCE(b.booking_status, r.status, tt.status) AS booking_status,
      CASE WHEN p.booking_id IS NOT NULL THEN 'booking' WHEN p.recurring_id IS NOT NULL THEN 'recurring' ELSE 'tournament' END AS payable,
      COALESCE(c.full_name, b.guest_name, tt.captain_name) AS customer_name, COALESCE(c.mobile, b.guest_mobile, tt.captain_mobile) AS customer_mobile, s.full_name AS decided_by_name,
      (SELECT COUNT(*) FROM payments x WHERE x.normalized_trx_id = p.normalized_trx_id AND x.id <> p.id) AS trx_other_uses`;
function payFilters(q) {
  const conds = [], args = [];
  const status = String(q.status || 'all');
  if (status === 'needs_review') conds.push(`p.status = 'pending_verification' AND p.review_status = 'needs_review'`);
  else if (status === 'expired') conds.push('p.screenshot_deleted_at IS NOT NULL');
  else if (status === 'approved') conds.push(`p.status = 'verified'`);
  else if (status === 'pending') conds.push(`p.status = 'pending_verification'`);
  else if (['pending_verification', 'verified', 'rejected'].includes(status)) { conds.push('p.status = ?'); args.push(status); }
  if (q.method) { conds.push('p.method = ?'); args.push(String(q.method)); }
  if (q.payable && ['booking', 'recurring', 'tournament'].includes(String(q.payable))) conds.push({ booking: 'p.booking_id IS NOT NULL', recurring: 'p.recurring_id IS NOT NULL', tournament: 'p.team_id IS NOT NULL' }[String(q.payable)]);
  if (q.flag === 'duplicate') conds.push(`(p.duplicate_screenshot_of IS NOT NULL OR EXISTS (SELECT 1 FROM payments x WHERE x.normalized_trx_id = p.normalized_trx_id AND x.id <> p.id))`);
  if (q.flag === 'resubmission') conds.push('p.previous_payment_id IS NOT NULL');
  const ymd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null;
  if (ymd(q.from)) { conds.push('p.submitted_at >= ?'); args.push(time.toEpoch(ymd(q.from), 0)); }
  if (ymd(q.to)) { conds.push('p.submitted_at < ?'); args.push(time.toEpoch(ymd(q.to), 0) + 86400); }
  if (q.q) {
    const raw = str(q.q, 60), like = `%${raw}%`, ntrx = `%${raw.toUpperCase().replace(/\s+/g, '')}%`, digits = raw.replace(/\D/g, '');
    conds.push(`(p.normalized_trx_id LIKE ? OR p.trx_id LIKE ? OR p.receipt_no LIKE ? OR b.reference LIKE ? OR r.code LIKE ? OR COALESCE(c.full_name, b.guest_name, tt.captain_name) LIKE ?${digits.length >= 4 ? ' OR p.contact_number LIKE ? OR p.sender_number LIKE ?' : ''})`);
    args.push(ntrx, ntrx, like, like, like, like, ...(digits.length >= 4 ? [`%${digits.slice(-10)}%`, `%${digits.slice(-10)}%`] : []));
  }
  return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', args, status };
}
const PAY_SORT = { submitted_at: 'p.submitted_at', amount: 'p.amount', status: 'p.status', method: 'p.method', decided_at: 'p.decided_at' };
const paySafe = (p) => { const { original_sha256, optimized_sha256, ...rest } = p; return { ...rest, screenshot: p.screenshot_deleted_at ? 'expired' : p.has_file ? 'stored' : 'none', hash: original_sha256 ? original_sha256.slice(0, 12) : null }; };
router.get('/payments/stats', P('payments.view'), (req, res) => {
  const d = db.get();
  const k = d.prepare(`SELECT COUNT(*) total, SUM(status = 'pending_verification') pending, SUM(status = 'verified') approved, SUM(status = 'rejected') rejected,
      SUM(screenshot_deleted_at IS NOT NULL) expired_screenshots, COALESCE(SUM(amount), 0) total_amount, COALESCE(SUM(CASE WHEN status = 'verified' THEN amount END), 0) approved_amount,
      COALESCE(SUM(CASE WHEN status = 'pending_verification' THEN amount END), 0) pending_amount,
      SUM(status = 'pending_verification' AND review_status = 'needs_review') needs_review FROM payments`).get();
  for (const key of Object.keys(k)) k[key] = k[key] || 0;
  const last = d.prepare('SELECT started_at, finished_at, deleted, failed, detail FROM payment_cleanup_runs ORDER BY id DESC LIMIT 1').get() || null;
  res.json({ stats: k, cleanup: last });
});
router.get('/payments', P('payments.view'), (req, res) => {
  const page = Math.max(1, int(req.query.page) || 1);
  const size = Math.min(100, Math.max(10, int(req.query.size) || 25));
  const f = payFilters(req.query);
  const col = PAY_SORT[String(req.query.sort || '')] || 'p.submitted_at';
  const dir = String(req.query.dir || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const total = db.get().prepare(`SELECT COUNT(*) n, COALESCE(SUM(p.amount),0) amt ${PAY_FROM} ${f.where}`).get(...f.args);
  // pending first in the default view so staff see what needs action
  const order = req.query.sort ? `${col} ${dir}, p.id ${dir}` : `(p.status = 'pending_verification') DESC, p.submitted_at DESC, p.id DESC`;
  const rows = db.get().prepare(`${PAY_SELECT} ${PAY_FROM} ${f.where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...f.args, size, (page - 1) * size);
  const rp = db.get().prepare('SELECT id, provider, amount, status FROM received_payments WHERE trx_id = ? ORDER BY id LIMIT 1');
  const reviewCount = db.get().prepare(`SELECT COUNT(*) c FROM payments WHERE status = 'pending_verification' AND review_status = 'needs_review'`).get().c;
  const legacy = require('../paymentProofs').counts(rows.map((p) => p.id));
  res.json({ page, size, total: total.n, total_amount: total.amt, pages: Math.max(1, Math.ceil(total.n / size)), has_more: page * size < total.n, needs_review: reviewCount,
    payments: rows.map((p) => ({ ...paySafe(p), screenshots: p.has_file && !p.screenshot_deleted_at ? 1 : 0, legacy_screenshots: legacy[p.id] || 0, sms_match: p.trx_id ? rp.get(p.trx_id) || null : null })) });
});
router.get('/payments/:id', P('payments.view'), (req, res) => {
  const d = db.get();
  const p = d.prepare(`${PAY_SELECT} ${PAY_FROM} WHERE p.id = ?`).get(int(req.params.id));
  if (!p) fail(404, 'not_found', 'Payment not found.');
  // every attempt that used the same TrxID (resubmission chain + any other use), oldest first
  const attempts = p.normalized_trx_id ? d.prepare(`${PAY_SELECT} ${PAY_FROM} WHERE p.normalized_trx_id = ? ORDER BY p.id`).all(p.normalized_trx_id).map(paySafe) : [paySafe(p)];
  const sameShot = p.original_sha256 ? d.prepare(`SELECT p.id, p.status, p.submitted_at, COALESCE(b.reference, r.code, 'Team: ' || tt.name) AS reference ${PAY_FROM}
    WHERE p.id <> ? AND (p.original_sha256 IN (?, ?) OR p.optimized_sha256 IN (?, ?)) ORDER BY p.id LIMIT 20`).all(p.id, p.original_sha256, p.optimized_sha256, p.original_sha256, p.optimized_sha256) : [];
  const col = p.booking_id ? 'booking_id' : p.recurring_id ? 'recurring_id' : 'team_id';
  const others = d.prepare(`SELECT id, method, amount, status, submitted_at, receipt_no FROM payments WHERE ${col} = ? AND id <> ? ORDER BY id`).all(p.booking_id || p.recurring_id || p.team_id, p.id);
  const history = d.prepare(`SELECT a.action, a.actor_type, a.reason, a.new_values, a.created_at, s.full_name AS staff_name FROM audit_logs a LEFT JOIN staff s ON a.actor_type = 'staff' AND s.id = a.actor_id
    WHERE a.entity = 'payment' AND a.entity_id = ? ORDER BY a.id`).all(String(p.id)).map((x) => ({ ...x, new_values: x.new_values ? JSON.parse(x.new_values) : null }));
  res.json({ payment: paySafe(p), attempts, same_screenshot: sameShot, payable_payments: others, history,
    legacy_screenshots: require('../paymentProofs').listFor(p.id).filter((x) => !x.purged_at),
    can: { approve: auth.can(req, 'payments.verify'), reject: auth.can(req, 'payments.reject') } });
});
// The screenshot itself: private, never cached, only for payments.view. Expired = 410 with the customer-facing text.
router.get('/payments/:id/screenshot', P('payments.view'), (req, res) => {
  const p = db.get().prepare('SELECT id, screenshot_path, screenshot_mime, screenshot_deleted_at FROM payments WHERE id = ?').get(int(req.params.id));
  if (!p) fail(404, 'not_found', 'Payment not found.');
  if (p.screenshot_deleted_at) fail(410, 'screenshot_expired', payments.MSG.screenshot_expired);
  if (!p.screenshot_path) fail(404, 'no_screenshot', 'No screenshot for this payment.');
  let buf;
  try { buf = require('fs').readFileSync(require('../paymentShots').resolve(p.screenshot_path)); } catch { fail(404, 'no_screenshot', 'Screenshot file not found.'); }
  audit.log({ type: 'staff', id: req.staff.id }, 'payment.screenshot_view', 'payment', p.id, null, null, null, req.ip);
  res.set({ 'Content-Type': p.screenshot_mime || 'application/octet-stream', 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cross-Origin-Resource-Policy': 'same-origin' });
  res.send(buf);
});
// Legacy v8.2 screenshots stored in the database (purged after 30 days).
router.get('/payments/:id/screenshots', P('payments.view'), (req, res) => res.json({ screenshots: require('../paymentProofs').listFor(int(req.params.id)).filter((x) => !x.purged_at) }));
router.get('/payments/:id/screenshots/:sid', P('payments.view'), (req, res) => {
  const img = require('../paymentProofs').image(int(req.params.id), int(req.params.sid));
  if (!img || !img.data || !img.data.length) fail(404, 'not_found', 'Screenshot not found.');
  res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
  res.send(img.data);
});

// Approve (payments.verify) / reject (payments.reject, reason required). Atomic and idempotent: repeating the same
// decision returns the payment unchanged with no second notification; the opposite decision on a decided payment is 409.
router.post('/payments/:id/decide', P('payments.view'), (req, res) => {
  const decision = String(req.body?.decision || '');
  if (decision === 'verified' && !auth.can(req, 'payments.verify')) fail(403, 'forbidden', 'You do not have permission to approve payments.');
  if (decision === 'rejected' && !auth.can(req, 'payments.reject')) fail(403, 'forbidden', 'You do not have permission to reject payments.');
  const reason = str(req.body?.reason, 300) || null;
  if (decision === 'rejected' && (!reason || reason.trim().length < 3)) fail(400, 'reason_required', 'Please give a reason for rejecting.', { fields: { reason: 'Please give a reason for rejecting.' } });
  const p = payments.decide(int(req.params.id), decision, { staff: req.staff, reason, ip: req.ip });
  res.json({ payment: p, unchanged: !!p._unchanged, booking: p.booking_id ? staffBookingView(bookings.byId(p.booking_id), req) : null });
});

router.post('/bookings/:id/payments', P('payments.record'), (req, res) => {
  const b = bookings.byId(int(req.params.id));
  if (!b) fail(404, 'not_found', 'Booking not found.');
  const p = payments.record(b, req.body || {}, { staff: req.staff, ip: req.ip });
  res.status(201).json({ payment: p, booking: staffBookingView(bookings.byId(b.id), req) });
});

router.post('/bookings/:id/refunds', P('refunds.request'), (req, res) => {
  const b = bookings.byId(int(req.params.id));
  if (!b) fail(404, 'not_found', 'Booking not found.');
  const r = payments.createRefund(b, req.body || {}, { staff: req.staff, canApprove: auth.can(req, 'refunds.approve'), ip: req.ip });
  res.status(201).json({ refund: r, refundable: payments.refundableFor(bookings.byId(b.id)) });
});

router.get('/payment-methods', P('payments.view'), (req, res) => res.json({ methods: payments.methods(), allow_pay_at_venue: settings.get('allow_pay_at_venue'), bkash_api: require('../bkash').status() }));

// bKash checkout API: status, live key test, on/off, recent checkouts and a manual re-check.
router.get('/bkash', P('payments.view'), (req, res) => res.json({ status: require('../bkash').status(), checkouts: require('../bkash').recent(50) }));
router.post('/bkash/test', P('payment_methods.edit'), asyncH(async (req, res) => res.json({ status: await require('../bkash').testConnection(req.staff, req.ip) })));
router.post('/bkash/enabled', P('payment_methods.edit'), (req, res) => res.json({ status: require('../bkash').setEnabled(!!(req.body || {}).enabled, req.staff, req.ip) }));
router.post('/bkash/checkouts/:id/recheck', P('payments.verify'), asyncH(async (req, res) => res.json(await require('../bkash').recheck(int(req.params.id), req.ip))));

router.patch('/payment-methods/:code', P('payment_methods.edit'), (req, res) => {
  const m = payments.method(String(req.params.code));
  if (!m) fail(404, 'not_found', 'Unknown method.');
  const b = req.body || {};
  const next = {
    enabled: b.enabled === undefined ? m.enabled : (b.enabled ? 1 : 0),
    receiving_number: b.receiving_number === undefined ? m.receiving_number : (str(b.receiving_number, 60) || null),
    account_name: b.account_name === undefined ? m.account_name : (str(b.account_name, 100) || null),
    min_amount: b.min_amount === undefined ? m.min_amount : Math.max(1, int(b.min_amount) || 1),
    max_amount: b.max_amount === undefined ? m.max_amount : (int(b.max_amount) || null),
    recommended: b.recommended === undefined ? m.recommended : (b.recommended ? 1 : 0),
    account_type: b.account_type === undefined ? m.account_type : String(b.account_type),
    accept_send_money: b.accept_send_money === undefined ? m.accept_send_money : (b.accept_send_money ? 1 : 0),
    instructions_en: b.instructions_en === undefined ? m.instructions_en : (str(b.instructions_en, 600) || m.instructions_en),
    instructions_bn: b.instructions_bn === undefined ? m.instructions_bn : (str(b.instructions_bn, 600) || m.instructions_bn),
  };
  if (!['personal', 'merchant', 'agent'].includes(next.account_type)) fail(400, 'validation', 'Account type must be personal, merchant or agent.');
  if (['bkash', 'rocket', 'nagad'].includes(m.code) && next.receiving_number && !normMobile(next.receiving_number)) fail(400, 'validation', 'Enter a valid mobile wallet number.');
  db.get().prepare(`UPDATE payment_methods SET enabled = ?, receiving_number = ?, account_name = ?, min_amount = ?, max_amount = ?, recommended = ?,
      account_type = ?, accept_send_money = ?, instructions_en = ?, instructions_bn = ?, updated_at = ? WHERE code = ?`)
    .run(next.enabled, next.receiving_number, next.account_name, next.min_amount, next.max_amount, next.recommended,
      next.account_type, next.accept_send_money, next.instructions_en, next.instructions_bn, db.now(), m.code);
  audit.log(actor(req), 'payment_method.update', 'payment_method', m.code,
    { enabled: m.enabled, receiving_number: m.receiving_number, min_amount: m.min_amount, max_amount: m.max_amount, account_type: m.account_type, accept_send_money: m.accept_send_money }, next, null, req.ip);
  res.json({ method: payments.method(m.code) });
});

// ---------------------------------------------------------------- customers (lookup for manual bookings)
router.get('/customers', P('customers.view'), (req, res) => {
  const s = `%${str(req.query.q, 60)}%`;
  const rows = db.get().prepare(`SELECT id, customer_code, full_name, mobile, email, status, created_at FROM customers
    WHERE full_name LIKE ? OR mobile LIKE ? OR customer_code LIKE ? OR email LIKE ? ORDER BY id DESC LIMIT 20`).all(s, s, s, s);
  res.json({ customers: rows });
});

// ---------------------------------------------------------------- pricing (activity rate pages)
router.get('/pricing/:activity', P('pricing.view'), (req, res) => {
  const a = bookings.getActivity(String(req.params.activity));
  if (!a) fail(404, 'not_found', 'Unknown activity.');
  res.json({
    activity: a,
    rules: db.get().prepare('SELECT * FROM pricing_rules WHERE activity = ? ORDER BY active DESC, priority DESC, id').all(a.code),
    holidays: db.get().prepare('SELECT * FROM holidays WHERE date >= ? ORDER BY date').all(time.businessDate()),
    units: R.unitsByKind(a.unit_kind),
  });
});

function ruleInput(b, old = {}) {
  const r = {
    label: b.label ?? old.label,
    name: b.name !== undefined ? (str(b.name, 60) || null) : (old.name ?? null),
    unit_id: b.unit_id !== undefined ? (int(b.unit_id) || null) : (old.unit_id ?? null),
    rate_per_hour: b.rate_per_hour !== undefined ? int(b.rate_per_hour) : old.rate_per_hour,
    start_minute: b.start_minute !== undefined ? int(b.start_minute) : (old.start_minute ?? 0),
    end_minute: b.end_minute !== undefined ? int(b.end_minute) : (old.end_minute ?? 1440),
    days_mask: b.days_mask !== undefined ? int(b.days_mask) : (old.days_mask ?? 127),
    holiday_only: b.holiday_only !== undefined ? (b.holiday_only ? 1 : 0) : (old.holiday_only ?? 0),
    valid_from: b.valid_from !== undefined ? (b.valid_from || null) : (old.valid_from ?? null),
    valid_to: b.valid_to !== undefined ? (b.valid_to || null) : (old.valid_to ?? null),
    active: b.active !== undefined ? (b.active ? 1 : 0) : (old.active ?? 1),
  };
  if (!['normal', 'peak', 'weekend', 'holiday', 'event', 'custom', 'offer'].includes(r.label)) fail(400, 'validation', 'Choose a pricing type.');
  if (r.rate_per_hour == null || r.rate_per_hour < 0 || r.rate_per_hour > 1000000) fail(400, 'validation', 'Enter the hourly rate in whole taka.');
  if (r.start_minute == null || r.end_minute == null || r.start_minute < 0 || r.start_minute > 1439 || r.end_minute < 1 || r.end_minute > 1440 || r.start_minute === r.end_minute) fail(400, 'validation', 'Invalid time window.');
  if (r.days_mask == null || r.days_mask < 1 || r.days_mask > 127) fail(400, 'validation', 'Choose at least one day.');
  for (const k of ['valid_from', 'valid_to']) if (r[k] && !time.isValidDate(r[k])) fail(400, 'validation', 'Invalid date.');
  r.priority = { normal: 0, weekend: 6, peak: 10, offer: 15, custom: 16, holiday: 20, event: 25 }[r.label] + (r.days_mask !== 127 ? 3 : 0) + (r.unit_id ? 1 : 0) + (r.valid_from || r.valid_to ? 2 : 0);
  return r;
}

router.post('/pricing/:activity/rules', P('pricing.edit'), (req, res) => {
  const a = bookings.getActivity(String(req.params.activity));
  if (!a) fail(404, 'not_found', 'Unknown activity.');
  const r = ruleInput(req.body || {});
  const t = db.now();
  const id = db.get().prepare(`INSERT INTO pricing_rules(activity, unit_id, label, name, rate_per_hour, start_minute, end_minute, days_mask, holiday_only, valid_from, valid_to, priority, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.code, r.unit_id, r.label, r.name, r.rate_per_hour, r.start_minute, r.end_minute, r.days_mask, r.holiday_only, r.valid_from, r.valid_to, r.priority, r.active, t, t).lastInsertRowid;
  audit.log(actor(req), 'pricing.create', 'pricing_rule', id, null, { activity: a.code, ...r }, str(req.body?.reason, 300) || null, req.ip);
  res.status(201).json({ id });
});

router.patch('/pricing/rules/:id', P('pricing.edit'), (req, res) => {
  const old = db.get().prepare('SELECT * FROM pricing_rules WHERE id = ?').get(int(req.params.id));
  if (!old) fail(404, 'not_found', 'Rule not found.');
  const r = ruleInput(req.body || {}, old);
  db.get().prepare(`UPDATE pricing_rules SET unit_id = ?, label = ?, name = ?, rate_per_hour = ?, start_minute = ?, end_minute = ?, days_mask = ?, holiday_only = ?, valid_from = ?, valid_to = ?, priority = ?, active = ?, is_sample = 0, updated_at = ? WHERE id = ?`)
    .run(r.unit_id, r.label, r.name, r.rate_per_hour, r.start_minute, r.end_minute, r.days_mask, r.holiday_only, r.valid_from, r.valid_to, r.priority, r.active, db.now(), old.id);
  audit.log(actor(req), 'pricing.update', 'pricing_rule', old.id, old, r, str(req.body?.reason, 300) || null, req.ip);
  res.json({ ok: true });
});

router.get('/holidays', P('facilities.view'), (req, res) => res.json({ holidays: db.get().prepare('SELECT * FROM holidays WHERE date >= ? ORDER BY date').all(time.addDays(time.businessDate(), -30)) }));
router.delete('/pricing/rules/:id', P('pricing.edit'), (req, res) => {
  const old = db.get().prepare('SELECT * FROM pricing_rules WHERE id = ?').get(int(req.params.id));
  if (!old) fail(404, 'not_found', 'Rule not found.');
  db.get().prepare('UPDATE pricing_rules SET active = 0, updated_at = ? WHERE id = ?').run(db.now(), old.id);
  audit.log(actor(req), 'pricing.disable', 'pricing_rule', old.id, { active: old.active }, { active: 0 }, null, req.ip);
  res.json({ ok: true });
});

router.post('/holidays', P('pricing.edit'), (req, res) => {
  const date = str(req.body?.date, 10), name = str(req.body?.name_en, 80);
  const kind = ['holiday', 'event', 'closed'].includes(req.body?.kind) ? req.body.kind : 'holiday';
  if (!time.isValidDate(date) || !name) fail(400, 'validation', 'Enter a date and a name.');
  db.get().prepare('INSERT INTO holidays(date, name_en, name_bn, kind) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET name_en = excluded.name_en, name_bn = excluded.name_bn, kind = excluded.kind').run(date, name, str(req.body?.name_bn, 80) || null, kind);
  audit.log(actor(req), 'holiday.set', 'holiday', date, null, { name }, null, req.ip);
  require('../slotRev').bump(); // v8.28 a closed day shows on every open page within seconds
  res.json({ ok: true });
});

router.delete('/holidays/:date', P('pricing.edit'), (req, res) => {
  const h = db.get().prepare('SELECT * FROM holidays WHERE date = ?').get(String(req.params.date));
  if (!h) fail(404, 'not_found', 'Holiday not found.');
  db.get().prepare('DELETE FROM holidays WHERE date = ?').run(h.date);
  audit.log(actor(req), 'holiday.delete', 'holiday', h.date, h, null, null, req.ip);
  require('../slotRev').bump();
  res.json({ ok: true });
});

// ---------------------------------------------------------------- facilities & maintenance
router.get('/facilities', P('facilities.view'), (req, res) => {
  const t = db.now();
  res.json({
    resources: db.get().prepare('SELECT * FROM resources ORDER BY sort').all(),
    activities: activityList(true),
    maintenance: db.get().prepare(`SELECT r.id, r.start_at, r.end_at, r.note, r.kind, GROUP_CONCAT(res.name_en, ', ') AS units, s.full_name AS created_by_name
      FROM reservations r JOIN reservation_units ru ON ru.reservation_id = r.id JOIN resources res ON res.id = ru.unit_id LEFT JOIN staff s ON s.id = r.created_by
      WHERE r.kind IN ('maintenance','closure') AND r.status = 'active' AND r.end_at > ? GROUP BY r.id ORDER BY r.start_at`).all(t)
      .map((m) => ({ ...m, label: `${time.fmtDate(m.start_at)} ${time.fmtTime(m.start_at)} – ${time.fmtTime(m.end_at)}` })),
  });
});

// Maintenance uses the same reserve() as bookings: it cannot be placed over an existing booking.
router.post('/maintenance', P('maintenance.manage'), (req, res) => {
  const b = req.body || {};
  const units = R.expandUnit(str(b.unit_code, 40));
  const kind = b.kind === 'closure' ? 'closure' : 'maintenance';
  if (!units.length) fail(400, 'validation', 'Choose an area.');
  if (!time.isValidDate(b.date)) fail(400, 'validation', 'Choose a date.');
  const sm = int(b.start_minute), em = int(b.end_minute);
  if (sm == null || em == null || sm < 0 || em > 48 * 60 || em <= sm) fail(400, 'validation', 'Choose a valid time range.');
  const note = str(b.note, 300);
  if (!note) fail(400, 'validation', 'Add a short note (what maintenance).');
  const startAt = time.toEpoch(b.date, sm), endAt = time.toEpoch(b.date, em);
  const id = db.immediate(() => {
    const rid = R.reserve({ kind, startAt, endAt, units: units.map((u) => ({ unit_id: u.id, quantity: u.capacity })), note, createdBy: req.staff.id });
    audit.log(actor(req), 'maintenance.create', 'reservation', rid, null, { units: units.map((u) => u.code), start_at: startAt, end_at: endAt, note }, null, req.ip);
    return rid;
  });
  res.status(201).json({ id });
});

router.delete('/maintenance/:id', P('maintenance.manage'), (req, res) => {
  const r = db.get().prepare(`SELECT * FROM reservations WHERE id = ? AND kind IN ('maintenance','closure') AND status = 'active'`).get(int(req.params.id));
  if (!r) fail(404, 'not_found', 'Maintenance block not found.');
  db.immediate(() => { R.release(r.id); audit.log(actor(req), 'maintenance.release', 'reservation', r.id, { status: 'active' }, { status: 'released' }, str(req.body?.reason, 300) || null, req.ip); });
  res.json({ ok: true });
});

router.patch('/resources/:code', P('facilities.edit'), (req, res) => {
  const r = db.get().prepare('SELECT * FROM resources WHERE code = ?').get(String(req.params.code));
  if (!r) fail(404, 'not_found', 'Unknown resource.');
  const b = req.body || {};
  const n = { name_en: b.name_en !== undefined ? str(b.name_en, 60) : r.name_en, name_bn: b.name_bn !== undefined ? str(b.name_bn, 60) : r.name_bn,
    capacity: b.capacity !== undefined ? int(b.capacity) : r.capacity, active: b.active !== undefined ? (b.active ? 1 : 0) : r.active };
  if (n.name_en.length < 2) fail(400, 'validation', 'Enter a name.');
  if (!n.capacity || n.capacity < 1 || n.capacity > 1000 || (r.kind !== 'swimming_pool' && n.capacity !== 1)) fail(400, 'validation', r.kind === 'swimming_pool' ? 'Capacity must be 1–1000 swimmers.' : 'Exclusive resources have capacity 1.');
  db.get().prepare('UPDATE resources SET name_en = ?, name_bn = ?, capacity = ?, active = ? WHERE id = ?').run(n.name_en, n.name_bn, n.capacity, n.active, r.id);
  audit.log(actor(req), 'resource.update', 'resource', r.code, r, n, null, req.ip);
  res.json({ ok: true });
});

const STATUSES = ['available', 'on_hold', 'coming_soon'];
const ICONS = ['football', 'cricket', 'minibar', 'badminton', 'pool', 'swim'];

// Add a new facility. It starts as "Coming soon" (visible, not bookable) so the owner can add photos and rates first,
// then switch it to Available. Areas: N separate courts/tables/boards (one booking each) or one shared space with a capacity.
router.post('/activities', P('facilities.edit'), (req, res) => {
  const b = req.body || {};
  const name_en = str(b.name_en, 60), name_bn = str(b.name_bn, 60) || name_en;
  if (name_en.length < 2) fail(400, 'validation', 'Enter the facility name.', { fields: { name_en: 'Required.' } });
  const code = name_en.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  if (!/^[a-z][a-z0-9_]{1,29}$/.test(code)) fail(400, 'validation', 'Use English letters in the name (e.g. "Table Tennis").', { fields: { name_en: 'English letters, please.' } });
  if (bookings.getActivity(code) || db.get().prepare('SELECT 1 FROM resources WHERE kind = ?').get(code)) fail(409, 'validation', 'A facility with that name already exists.', { fields: { name_en: 'Already exists.' } });
  const mode = b.unit_mode === 'capacity' ? 'capacity' : 'one_unit';
  const units = mode === 'one_unit' ? int(b.units) || 1 : 1;
  const capacity = mode === 'capacity' ? int(b.capacity) || 0 : 1;
  if (mode === 'one_unit' && (units < 1 || units > 20)) fail(400, 'validation', 'Areas must be 1–20.', { fields: { units: '1–20' } });
  if (mode === 'capacity' && (capacity < 1 || capacity > 1000)) fail(400, 'validation', 'Capacity must be 1–1000 people.', { fields: { capacity: '1–1000' } });
  const unitLabel = str(b.unit_label, 30) || (mode === 'capacity' ? name_en : 'Court');
  const icon = ICONS.includes(b.icon) ? b.icon : 'badminton';
  const ref = db.get().prepare('SELECT open_minute, close_minute FROM activities ORDER BY sort LIMIT 1').get() || { open_minute: 360, close_minute: 1620 };
  const t = db.now();
  db.immediate(() => {
    const sort = (db.get().prepare('SELECT MAX(sort) m FROM activities').get().m || 0) + 1;
    db.get().prepare(`INSERT INTO activities(code, name_en, name_bn, unit_mode, unit_kind, open_minute, close_minute, slot_minutes, min_minutes, max_minutes,
        description_en, description_bn, active, sort, icon, closed_reason, booking_mode, status) VALUES (?, ?, ?, ?, ?, ?, ?, 60, 60, 180, ?, ?, 0, ?, ?, 'Coming soon', ?, 'coming_soon')`)
      .run(code, name_en, name_bn, mode, code, ref.open_minute, ref.close_minute, str(b.description_en, 600) || null, str(b.description_bn, 600) || null, sort, icon, 'both');
    const insR = db.get().prepare('INSERT INTO resources(code, name_en, name_bn, kind, capacity, bookable, active, sort) VALUES (?, ?, ?, ?, ?, 1, 1, ?)');
    for (let i = 1; i <= units; i++) {
      const nm = mode === 'capacity' ? unitLabel : `${unitLabel} ${String(i).padStart(2, '0')}`;
      insR.run(mode === 'capacity' ? code : `${code}_${i}`, nm, nm, code, capacity, i);
    }
    db.get().prepare(`INSERT OR IGNORE INTO media_slots(slot, group_name, label, usage, aspect, is_placeholder, updated_at) VALUES (?, 'Facility cards', ?, 'Facility card, facility page, booking', '4:3', 1, ?)`)
      .run(`activity-${code}`, name_en, t);
    audit.log(actor(req), 'activity.create', 'activity', code, null, { name_en, unit_mode: mode, units, capacity, status: 'coming_soon' }, null, req.ip);
  });
  require('../media').invalidate();
  res.status(201).json({ ok: true, code });
});

router.patch('/activities/:code', P('facilities.edit'), (req, res) => {
  const a = bookings.getActivity(String(req.params.code));
  if (!a) fail(404, 'not_found', 'Unknown activity.');
  const b = req.body || {};
  const n = { ...a };
  for (const k of ['open_minute', 'close_minute', 'min_minutes', 'max_minutes', 'players_min', 'players_max', 'advance_amount']) if (b[k] !== undefined) n[k] = b[k] === null || b[k] === '' ? null : int(b[k]);
  if (n.advance_amount != null && (n.advance_amount < 0 || n.advance_amount > 100000)) fail(400, 'validation', 'Advance must be between ৳0 and ৳100,000 (empty = use the general rule).');
  for (const k of ['field_info_en', 'field_info_bn', 'description_en', 'description_bn', 'features_en', 'features_bn', 'rules_en', 'rules_bn', 'closed_reason']) if (b[k] !== undefined) n[k] = str(b[k], 600) || null;
  if (b.name_en !== undefined) { n.name_en = str(b.name_en, 60); if (n.name_en.length < 2) fail(400, 'validation', 'Enter a name.'); }
  if (b.name_bn !== undefined) n.name_bn = str(b.name_bn, 60) || n.name_bn;
  if (b.booking_mode !== undefined && ['both', 'individual', 'group'].includes(b.booking_mode)) n.booking_mode = b.booking_mode;
  if (b.show_home !== undefined) n.show_home = b.show_home === true || b.show_home === 1 || b.show_home === 'on' ? 1 : 0;
  if (b.active !== undefined) { n.active = b.active ? 1 : 0; n.status = n.active ? 'available' : (a.status === 'coming_soon' ? 'coming_soon' : 'on_hold'); }
  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status)) fail(400, 'validation', 'Status must be Available, On hold or Coming soon.');
    n.status = b.status; n.active = b.status === 'available' ? 1 : 0;
    if (b.status === 'coming_soon' && b.closed_reason === undefined) n.closed_reason = 'Coming soon';
    if (b.status === 'on_hold' && a.status === 'coming_soon' && b.closed_reason === undefined) n.closed_reason = null;
  }
  if (n.open_minute == null || n.close_minute == null || n.open_minute < 0 || n.close_minute > 30 * 60 || n.close_minute <= n.open_minute) fail(400, 'validation', 'Invalid opening hours.');
  if (!n.min_minutes || !n.max_minutes || n.min_minutes % a.slot_minutes || n.max_minutes % a.slot_minutes || n.max_minutes < n.min_minutes) fail(400, 'validation', 'Durations must be whole slots.');
  if (!n.active && !n.closed_reason) n.closed_reason = n.status === 'coming_soon' ? 'Coming soon' : 'Temporarily closed';
  if (n.active) n.closed_reason = null;
  db.get().prepare(`UPDATE activities SET name_en=?, name_bn=?, open_minute=?, close_minute=?, min_minutes=?, max_minutes=?, players_min=?, players_max=?, field_info_en=?, field_info_bn=?, description_en=?, description_bn=?,
      features_en=?, features_bn=?, rules_en=?, rules_bn=?, closed_reason=?, booking_mode=?, active=?, status=?, advance_amount=?, show_home=? WHERE code=?`)
    .run(n.name_en, n.name_bn, n.open_minute, n.close_minute, n.min_minutes, n.max_minutes, n.players_min, n.players_max, n.field_info_en, n.field_info_bn, n.description_en, n.description_bn,
      n.features_en, n.features_bn, n.rules_en, n.rules_bn, n.closed_reason, n.booking_mode, n.active, n.status, n.advance_amount ?? null, n.show_home ?? 1, a.code);
  audit.log(actor(req), 'activity.update', 'activity', a.code, a, n, null, req.ip);
  res.json({ ok: true });
});

// v8.19 Facility order (Home, Facilities, Booking and Live-snapshot filters follow it) and cover photo upload.
router.post('/activities/:code/move', P('facilities.edit'), (req, res) => {
  const a = bookings.getActivity(String(req.params.code));
  if (!a) fail(404, 'not_found', 'Unknown activity.');
  const list = db.get().prepare('SELECT code FROM activities ORDER BY sort, code').all().map((x) => x.code);
  const i = list.indexOf(a.code), j = req.body?.dir === 'up' ? i - 1 : i + 1;
  if (j >= 0 && j < list.length) {
    [list[i], list[j]] = [list[j], list[i]];
    const set = db.get().prepare('UPDATE activities SET sort = ? WHERE code = ?');
    db.immediate(() => list.forEach((c, k) => set.run(k + 1, c)));
    audit.log(actor(req), 'activity.move', 'activity', a.code, null, { dir: req.body?.dir === 'up' ? 'up' : 'down' }, null, req.ip);
  }
  res.json({ ok: true, order: list });
});
router.post('/activities/:code/cover', P('facilities.edit'), express.raw({ type: () => true, limit: '16mb' }), asyncH(async (req, res) => {
  const a = bookings.getActivity(String(req.params.code));
  if (!a) fail(404, 'not_found', 'Unknown activity.');
  if (!require('../paymentShots').sniff(req.body)) fail(400, 'bad_type', 'Only JPG, JPEG, PNG or WEBP photos can be uploaded.');
  const media = require('../media');
  const slot = await media.replaceSlot(`activity-${a.code}`, req.body, { alt_en: a.name_en, alt_bn: a.name_bn, staffId: req.staff.id });
  audit.log(actor(req), 'activity.cover', 'activity', a.code, null, { src: slot.image?.src }, null, req.ip);
  res.json({ slot });
}));

// ---------------------------------------------------------------- vouchers
router.get('/vouchers', P('vouchers.view'), (req, res) => {
  // Each voucher with exactly its own booking and that booking's customer (explicit columns: nothing can be mixed up),
  // newest game first; filters run in SQL so a filter never hides vouchers behind the list limit.
  const q = str(req.query.q, 60), s = `%${q}%`;
  const st = String(req.query.status || '');
  const when = String(req.query.when || '');
  const t = db.now(), today0 = time.toEpoch(time.businessDate(), 0);
  const rows = db.get().prepare(`SELECT v.id AS voucher_id, v.voucher_no, v.status AS voucher_status, v.issued_at, v.used_at, v.booking_id,
      b.reference, b.activity, b.start_at, b.end_at, b.unit_labels, b.booking_status, b.payment_status, b.total_amount, b.paid_amount, b.due_amount, b.is_sample, b.customer_id,
      COALESCE(c.full_name, b.guest_name) AS customer_name, COALESCE(c.mobile, b.guest_mobile) AS customer_mobile, c.customer_code,
      s.full_name AS issued_by_name, u.full_name AS used_by_name
    FROM vouchers v JOIN bookings b ON b.id = v.booking_id LEFT JOIN customers c ON c.id = b.customer_id
      LEFT JOIN staff s ON s.id = v.issued_by LEFT JOIN staff u ON u.id = v.used_by
    WHERE (? = '' OR v.voucher_no LIKE ? OR b.reference LIKE ? OR COALESCE(c.full_name, b.guest_name) LIKE ? OR COALESCE(c.mobile, b.guest_mobile) LIKE ? OR c.customer_code LIKE ?)
      AND (? = '' OR (? = 'today' AND b.start_at >= ? AND b.start_at < ?) OR (? = 'upcoming' AND b.end_at > ?) OR (? = 'past' AND b.end_at <= ?))
    ORDER BY b.start_at DESC, v.id DESC LIMIT 500`).all(q, s, s, s, s, s, when, when, today0, today0 + 86400, when, t, when, t);
  const out = rows.map((r) => {
    const status = vouchers.effectiveStatus({ status: r.voucher_status }, { end_at: r.end_at });
    return { voucher_no: r.voucher_no, booking_id: r.booking_id, reference: r.reference, activity: r.activity, unit_labels: r.unit_labels, start_at: r.start_at, end_at: r.end_at,
      when: `${time.fmtDate(r.start_at)} ${time.fmtTime(r.start_at)} – ${time.fmtTime(r.end_at)}`, valid_until: r.end_at,
      customer_name: r.customer_name, customer_mobile: r.customer_mobile, customer_code: r.customer_code || null, guest: !r.customer_id,
      status, booking_status: r.booking_status, payment_status: r.payment_status, total_amount: r.total_amount, paid_amount: r.paid_amount, due_amount: r.due_amount,
      issued_at: r.issued_at, issued_by_name: r.issued_by_name, used_at: r.used_at, used_by_name: r.used_by_name, is_sample: r.is_sample };
  });
  res.json({ vouchers: st ? out.filter((v) => v.status === st) : out });
});

router.get('/vouchers/:bookingId', P('vouchers.view'), asyncH(async (req, res) => {
  const b = bookings.byId(int(req.params.bookingId));
  const v = b && vouchers.byBooking(b.id);
  if (!v) fail(404, 'not_found', 'No voucher for this booking.');
  res.json(await voucherView.dataWithQr(b, v));
}));

router.get('/vouchers/:bookingId/pdf', P('vouchers.view'), asyncH(async (req, res) => {
  const b = bookings.byId(int(req.params.bookingId));
  const v = b && vouchers.byBooking(b.id);
  if (!v) fail(404, 'not_found', 'No voucher for this booking.');
  await voucherView.pdf(res, b, v);
}));

/**
 * Gate scanner (v6.3): everything staff need at the entrance from one QR scan — authenticity, booking, date & time,
 * payment, validity and earlier check-in. Check-in is allowed from 60 minutes before the start until the end.
 */
// v7.3: gate decisions live in src/gate.js (server-side only). These two older addresses stay for the v6.3 scanner.
const gate = require('../gate');
function scanResult(token) {
  const found = gate.resolve({ token });
  if (!found) return { found: false, ok: false, message: 'Not a valid voucher — this QR code does not belong to any booking.' };
  return gate.evaluate(found);
}
router.get('/vouchers/scan/:token', P('vouchers.checkin'), (req, res) => res.json(scanResult(req.params.token)));
router.post('/vouchers/checkin/:token', P('vouchers.checkin'), (req, res) => {
  res.json({ ok: true, scan: gate.checkin({ token: req.params.token }, { staff: req.staff, ip: req.ip }) });
});

// ---------------------------------------------------------------- v7.3 gate check-in & game sessions
// v8.2 Gate Checker Dashboard: only staff with gate_checker_access (Gate Checker role, Admin, Super Admin, or switched on per person).
const anyP = (...ps) => (req, res, next) => (ps.some((p) => auth.can(req, p)) ? P()(req, res, next) : P(ps[0])(req, res, next));
router.get('/gate/dashboard', P('gate_checker_access'), (req, res) => res.json(gate.dashboard({ q: str(req.query.q, 60), facility: str(req.query.facility, 40) })));
const gateIn = (q) => ({ token: q.token ? String(q.token).slice(0, 300) : '', ref: q.ref ? String(q.ref).slice(0, 60) : '', facility: q.facility ? String(q.facility).slice(0, 40) : '' });
router.get('/gate/scan', anyP('vouchers.checkin', 'gate_checker_access'), (req, res) => {
  const input = gateIn(req.query);
  if (!input.token && !input.ref) fail(400, 'validation', 'Scan a QR code or type a booking reference.');
  const found = gate.resolve(input);
  if (!found) return res.json({ found: false, ok: false, entry_permission: 'NOT PERMITTED', message: input.token ? 'NOT A VALID VOUCHER — this QR code does not belong to any booking.' : 'No booking with that reference.' });
  res.json(gate.evaluate(found, { facility: input.facility, staff: req.staff }));
});
router.post('/gate/checkin', anyP('vouchers.checkin', 'gate_checker_access'), (req, res) => {
  const input = gateIn(req.body || {});
  if (!input.token && !input.ref) fail(400, 'validation', 'Scan a QR code or type a booking reference.');
  res.json({ ok: true, scan: gate.checkin(input, { staff: req.staff, ip: req.ip }) });
});
router.get('/gate/sessions', P('vouchers.checkin'), (req, res) => res.json({ ...gate.board(), can_manage: auth.can(req, 'bookings.edit') }));
router.post('/gate/sessions/:id/extend', P('bookings.edit'), (req, res) => {
  gate.extend(req.params.id, req.body?.minutes, { staff: req.staff, ip: req.ip, reason: req.body?.reason });
  res.json(gate.board());
});
router.post('/gate/sessions/:id/end', P('bookings.edit'), (req, res) => {
  gate.terminate(req.params.id, { staff: req.staff, ip: req.ip, reason: req.body?.reason });
  res.json(gate.board());
});

// ---------------------------------------------------------------- notifications (staff)
router.get('/notifications', P('notifications.view'), (req, res) => {
  const rows = db.get().prepare(`SELECT n.*, r.read_at AS my_read_at FROM notifications n
    LEFT JOIN staff_notification_reads r ON r.notification_id = n.id AND r.staff_id = ?
    WHERE n.recipient_type = 'staff_all' OR (n.recipient_type = 'staff' AND n.recipient_id = ?) ORDER BY n.id DESC LIMIT 100`).all(req.staff.id, req.staff.id);
  res.json({ notifications: rows, unread: rows.filter((r) => !r.my_read_at).length });
});

router.post('/notifications/read', P('notifications.view'), (req, res) => {
  db.get().prepare(`INSERT OR IGNORE INTO staff_notification_reads(notification_id, staff_id, read_at)
    SELECT id, ?, ? FROM notifications WHERE recipient_type = 'staff_all' OR (recipient_type = 'staff' AND recipient_id = ?)`).run(req.staff.id, db.now(), req.staff.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- audit (read-only)
router.get('/audit', P('audit.view'), (req, res) => {
  const where = [], args = [];
  if (req.query.entity) { where.push('a.entity = ?'); args.push(String(req.query.entity)); }
  if (req.query.action) { where.push('a.action LIKE ?'); args.push(`%${str(req.query.action, 40)}%`); }
  const page = Math.max(1, int(req.query.page) || 1);
  const rows = db.get().prepare(`SELECT a.*, s.full_name AS actor_name FROM audit_logs a LEFT JOIN staff s ON a.actor_type = 'staff' AND s.id = a.actor_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 51 OFFSET ?`).all(...args, (page - 1) * 50);
  res.json({ page, has_more: rows.length > 50, logs: rows.slice(0, 50) });
});

// ---------------------------------------------------------------- settings
router.get('/settings', P('settings.view'), (req, res) => res.json({ settings: settings.adminSettings(), editable: auth.can(req, 'settings.edit') }));

router.patch('/settings', P('settings.edit'), (req, res) => {
  const b = req.body || {};
  const cur = settings.getAll();
  const changed = {};
  for (const k of Object.keys(b)) {
    if (!(k in settings.DEFAULTS) || settings.SMS_KEYS.includes(k) || settings.SECRET_KEYS.includes(k)) continue; // SMS keys: /sms-settings only
    if (settings.RESTRICTED_KEYS.includes(k) && !auth.can(req, 'security.manage')) fail(403, 'forbidden', `Only the Super Admin can change ${k.replace(/_/g, ' ')}.`);
    let v = b[k];
    const def = settings.DEFAULTS[k];
    if (def !== null && typeof def === 'object') { if (typeof v !== 'object' || v === null) fail(400, 'validation', `Invalid value for ${k}.`); v = JSON.parse(JSON.stringify(v).slice(0, 4000)); }
    else if (typeof def === 'boolean') v = !!v;
    else if (typeof def === 'number') { v = int(v); if (v == null || v < 0) fail(400, 'validation', `Invalid value for ${k}.`); }
    else if (def === null) v = v;
    else v = str(v, 1000);
    if (k.startsWith('social_') && v && !/^https:\/\/[^\s]+$/.test(v)) fail(400, 'validation', 'Social links must start with https://');
    if (k === 'map_url' && v && !/^https:\/\/[^\s]+$/.test(v)) fail(400, 'validation', 'The map link must start with https://');
    if (['sms_http_url', 'email_http_url'].includes(k) && v && !/^https:\/\/[^\s]+$/.test(v)) fail(400, 'validation', 'Provider URLs must start with https://');
    if (k === 'pending_hold_minutes' && (v < 5 || v > 120)) fail(400, 'validation', 'Hold time must be 5–120 minutes.');
    if (k === 'refund_window_hours' && (v < 0 || v > 720)) fail(400, 'validation', 'Refund window must be 0–720 hours.');
    if (k === 'recurring_min_advance_slots' && (v < 1 || v > 20)) fail(400, 'validation', 'Minimum advance slots must be 1–20.');
    if (k === 'advance_type' && !['percent', 'fixed'].includes(v)) fail(400, 'validation', 'Advance type must be percent or fixed.');
    if (k === 'advance_value' && cur.advance_type === 'percent' && v > 100 && b.advance_type !== 'fixed') fail(400, 'validation', 'Percent must be 0–100.');
    if (k === 'swimming_mode' && !['hire', 'per_person'].includes(v)) fail(400, 'validation', 'Invalid swimming mode.');
    if (k === 'whatsapp_number' && v && !normMobile(v)) fail(400, 'validation', 'Enter a valid WhatsApp number.');
    if (['venue_lat', 'venue_lng', 'map_url'].includes(k)) fail(400, 'validation', 'The venue location is fixed in the shared venue config (public/assets/js/venue.js).');
    if (k === 'reviews_min_count' && (v < 1 || v > 1000)) fail(400, 'validation', 'Minimum reviews must be 1 to 1000.');
    if (JSON.stringify(cur[k]) !== JSON.stringify(v)) { changed[k] = v; settings.set(k, v, req.staff.id); }
  }
  if (Object.keys(changed).length) audit.log(actor(req), 'settings.update', 'settings', null, Object.fromEntries(Object.keys(changed).map((k) => [k, cur[k]])), changed, null, req.ip);
  res.json({ settings: settings.adminSettings() });
});

router.get('/refunds', P('payments.view'), (req, res) => {
  const st = String(req.query.status || '');
  const rows = db.get().prepare(`SELECT rf.*, b.reference, b.recurring_id, tt.name AS team_name, COALESCE(c.full_name, b.guest_name, tt.captain_name) AS customer_name,
      rq.full_name AS requested_by_name, ap.full_name AS approved_by_name, bc.hours_before
    FROM refunds rf LEFT JOIN bookings b ON b.id = rf.booking_id LEFT JOIN tournament_teams tt ON tt.id = rf.team_id LEFT JOIN customers c ON c.id = b.customer_id
    LEFT JOIN staff rq ON rq.id = rf.requested_by LEFT JOIN staff ap ON ap.id = rf.approved_by LEFT JOIN booking_cancellations bc ON bc.refund_id = rf.id
    ${st ? 'WHERE rf.status = ?' : ''} ORDER BY rf.id DESC LIMIT 300`).all(...(st ? [st] : []));
  res.json({ refunds: rows, can_approve: auth.can(req, 'refunds.approve') });
});
router.post('/refunds/:id/:action', P('refunds.approve'), (req, res) => {
  res.json({ refund: payments.decideRefund(int(req.params.id), String(req.params.action), { staff: req.staff, note: str(req.body?.note, 300) || null, ip: req.ip }) });
});
router.get('/cancellations', P('bookings.view'), (req, res) => {
  res.json({ cancellations: require('../cancellations').list({ status: ['requested', 'refund_pending', 'refunded', 'cancelled'].includes(req.query.status) ? req.query.status : null }),
    can_confirm: auth.can(req, 'bookings.cancel'), can_refund: auth.can(req, 'refunds.approve') });
});
// v8.2 two-button workflow (both act on the whole bulk request when the dates were cancelled together)
router.post('/cancellations/:id/confirm', P('bookings.cancel'), (req, res) => res.json(require('../cancellations').confirm(req.params.id, { staff: req.staff, ip: req.ip })));
router.post('/cancellations/:id/refunded', P('refunds.approve'), (req, res) => res.json(require('../cancellations').refunded(req.params.id, { staff: req.staff, ip: req.ip, note: str(req.body?.note, 200) || null })));
router.get('/dues', P('payments.view'), (req, res) => {
  const t = db.now();
  res.json({
    bookings: db.get().prepare(`SELECT b.*, COALESCE(c.full_name, b.guest_name) AS customer_name, COALESCE(c.mobile, b.guest_mobile) AS customer_mobile FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
      WHERE b.booking_status IN ('pending','on_hold','approved') AND b.due_amount > 0 AND b.recurring_id IS NULL ORDER BY b.start_at LIMIT 300`).all().map((b) => ({ ...staffBookingView(b, req), overdue: b.end_at < t })),
    series: db.get().prepare(`SELECT r.*, c.full_name AS customer_name FROM recurring_bookings r JOIN customers c ON c.id = r.customer_id WHERE r.status IN ('pending','approved') AND r.total_amount > r.paid_amount ORDER BY r.id`).all(),
    totals: require('../reports').outstandingDue(),
  });
});

// ---------------------------------------------------------------- reviews (moderation)
router.get('/reviews', P('customers.view'), (req, res) => {
  const status = ['visible', 'hidden'].includes(req.query.status) ? req.query.status : null;
  const page = Math.max(1, int(req.query.page) || 1);
  const rows = db.get().prepare(`SELECT r.*, b.reference, c.full_name, c.customer_code, s.full_name AS moderated_by_name FROM reviews r
    JOIN bookings b ON b.id = r.booking_id JOIN customers c ON c.id = r.customer_id LEFT JOIN staff s ON s.id = r.moderated_by
    ${status ? 'WHERE r.status = ?' : ''} ORDER BY r.id DESC LIMIT 51 OFFSET ?`).all(...(status ? [status] : []), (page - 1) * 50);
  const sum = db.get().prepare(`SELECT COUNT(*) c, AVG(rating) a FROM reviews WHERE status = 'visible'`).get();
  res.json({ page, has_more: rows.length > 50, reviews: rows.slice(0, 50), visible_count: sum.c, average: sum.a ? Math.round(sum.a * 10) / 10 : null,
    min_count: settings.get('reviews_min_count'), can_manage: auth.can(req, 'reviews.manage') });
});

router.post('/reviews/:id/status', P('reviews.manage'), (req, res) => {
  const r = require('../reviews').setStatus(req.params.id, String(req.body?.status || ''), { staff: req.staff, reason: str(req.body?.reason, 300), ip: req.ip });
  res.json({ review: r });
});

router.get('/meta', (req, res) => {
  res.json({
    activities: activityList(true),
    units: db.get().prepare('SELECT code, name_en, name_bn, kind, bookable, capacity FROM resources WHERE active = 1 ORDER BY sort').all(),
    roles: Object.fromEntries(perms.roles().map((r) => [r.code, r.name])),
    payment_methods: payments.methods().map((m) => ({ code: m.code, name_en: m.name_en, enabled: !!m.enabled })),
    settings: { business_name: settings.get('business_name'), go_live: settings.get('go_live'), brand_version: settings.get('brand_version'), loyalty_enabled: settings.get('loyalty_enabled'), player_ratings_enabled: settings.get('player_ratings_enabled'), sms_module_enabled: settings.get('sms_module_enabled') === true },
    today: time.businessDate(),
    now: db.now(),
  });
});

module.exports = router;
