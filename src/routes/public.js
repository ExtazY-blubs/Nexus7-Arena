'use strict';
const perms = require('../permissions');
// Public website API (Blueprint §5, §8, §9, §16, §15, §19). Visitors see facilities, availability, pricing,
// products and events without an account; never anyone's personal or payment details.
const express = require('express');
const db = require('../db');
const time = require('../time');
const settings = require('../settings');
const pricing = require('../pricing');
const R = require('../reservations');
const bookings = require('../bookings');
const payments = require('../payments');
const vouchers = require('../vouchers');
const auth = require('../auth');
const rl = require('../ratelimit');
const shop = require('../shop');
const tournaments = require('../tournaments');
const community = require('../community');
const recurring = require('../recurring');
const media = require('../media');
const brand = require('../brand');
const { fail, str, int, normMobile, normEmail, asyncH } = require('../util');

const idem = require('../idempotency');
const router = express.Router();

function activityList(includeInactive = true) {
  const rows = db.get().prepare(`SELECT * FROM activities ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort`).all();
  return rows.map((a) => ({
    code: a.code, name_en: a.name_en, name_bn: a.name_bn, active: !!a.active, status: a.status || (a.active ? 'available' : 'on_hold'), closed_reason: a.closed_reason, unit_mode: a.unit_mode, unit_kind: a.unit_kind, icon: a.icon,
    players_min: a.players_min, players_max: a.players_max, advance_amount: a.advance_amount ?? null, open_minute: a.open_minute, close_minute: a.close_minute,
    slot_minutes: a.slot_minutes, min_minutes: a.min_minutes, max_minutes: a.max_minutes, booking_mode: a.booking_mode, show_home: a.show_home !== 0, sort: a.sort,
    field_info_en: a.field_info_en, field_info_bn: a.field_info_bn, description_en: a.description_en, description_bn: a.description_bn,
    features_en: a.features_en, features_bn: a.features_bn, rules_en: a.rules_en, rules_bn: a.rules_bn,
    units: R.unitsByKind(a.unit_kind).map((u) => ({ code: u.code, name_en: u.name_en, name_bn: u.name_bn, capacity: u.capacity })),
    rates: pricing.rateCard(a.code),
    advance: pricing.advanceRule(a.code), // v8.20: same rule the quote charges
  }));
}

/** Public settings plus what can really be delivered now: phone codes need a tested SMS provider (or test mode,
 *  where the code is shown on screen); e-mail codes need tested e-mail. Guest booking needs a phone code. */
function deliverySettings() {
  const s = settings.publicSettings();
  // Gmail first (free); SMS only once the SIM SMS module is switched on in Admin and its provider is tested.
  const { sms, email } = require('../otp').channels();
  // Guest booking is always offered (v6.3): with a one-time code when one can be delivered, otherwise with the picture code.
  return { ...s, sms_ready: sms, email_ready: email, otp_channel: email ? 'email' : sms ? 'sms' : 'none', guest_booking_enabled: !!s.guest_booking_enabled, guest_needs_code: sms || email };
}

function activeActivity(code) {
  const a = bookings.getActivity(String(code || ''));
  if (!a) fail(404, 'bad_activity', 'Choose an available facility.');
  if (!a.active) fail(409, 'inactive_activity', a.closed_reason ? `Temporarily closed: ${a.closed_reason}` : 'This facility is closed right now.');
  return a;
}

router.get('/csrf', (req, res) => res.json({ token: auth.issueCsrf(req, res) }));

// Real reviews only. Below the minimum count this returns { enough: false } and no numbers.
router.get('/public/reviews', (req, res) => res.json(require('../reviews').publicSummary()));

router.get('/public/info', (req, res) => {
  res.json({
    settings: deliverySettings(),
    activities: activityList(true),
    payment_methods: payments.publicMethods(),
    images: media.publicList(),
    brand: brand.status(),
    today: time.businessDate(),
    now: db.now(),
    // Signed-in staff with media rights get an "Edit photos" switch on the live site (change any photo in place).
    photo_editor: !!(req.staff && perms.staffHas(req.staff, 'media.manage')),
  });
});

/** Home page blocks in one request: featured products, upcoming tournaments, open player requests, events. */
// v8.18 Live Facility Snapshots (home page): active photos, newest first. Dates are dd/mm/yy (Asia/Dhaka).
router.get('/live-photos', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ photos: require('../livePhotos').publicList() }); });

router.get('/public/home', (req, res) => {
  const today = time.businessDate();
  res.json({
    products: shop.homeFeatured(),
    tournaments: tournaments.list().filter((t) => ['upcoming', 'ongoing'].includes(t.event_state)).slice(0, 4), // v8.25 by event state (dates), not the stored status
    requests: community.listRequests({}).slice(0, 4),
    events: db.get().prepare(`SELECT date, name_en, name_bn, kind FROM holidays WHERE date >= ? ORDER BY date LIMIT 6`).all(today),
    // Active promo codes the owner chose to show publicly (Offers section) and the loyalty tiers.
    offers: db.get().prepare(`SELECT code, description, value_type, value, activity, min_amount, valid_to, is_sample FROM coupons
      WHERE active = 1 AND show_public = 1 AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?) ORDER BY id LIMIT 6`).all(today, today),
    loyalty: settings.get('loyalty_enabled') ? { per_100: settings.get('loyalty_points_per_100'), tiers: require('../discounts').tiers() } : null,
  });
});

// Next N days with a flag for special pricing (weekend/holiday/event rules) and closed days.
// v8.27 the booking window is the business date .. business date + booking_window_days (inclusive), set by Admin. Without
// parameters the list is unchanged (first 31 days, existing callers). ?month=YYYY-MM returns that month's days inside the
// window (the full calendar), and ?date=YYYY-MM-DD also returns `requested`: whether that exact date can be booked and,
// if not, why (invalid / past / too_far / closed); a bookable date beyond the first 31 is added to `days`.
router.get('/public/days', (req, res) => {
  const a = req.query.activity || !req.query.month ? activeActivity(req.query.activity) : null;
  const windowDays = settings.get('booking_window_days');
  const today = time.businessDate();
  const last = time.addDays(today, windowDays);
  const dayOf = (d, rules, holidays, hnames) => ({ date: d, dow: time.parts(time.toEpoch(d, 720)).dow, special: a ? pricing.isSpecialDay(a.code, d, rules, holidays) : false, holiday: hnames[d] || null, closed: hnames[d]?.kind === 'closed' });
  const build = (start, end) => {
    const holidays = pricing.loadHolidays(start, end);
    const hnames = Object.fromEntries(db.get().prepare('SELECT date, name_en, name_bn, kind FROM holidays WHERE date BETWEEN ? AND ?').all(start, end).map((h) => [h.date, h]));
    const rules = a ? pricing.loadRules(a.code) : [];
    const out = [];
    for (let d = start; d <= end; d = time.addDays(d, 1)) out.push(dayOf(d, rules, holidays, hnames));
    return out;
  };
  const base = { activity: a ? a.code : null, today, last, window_days: windowDays };
  if (req.query.month !== undefined) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(req.query.month));
    if (!m || !time.isValidDate(`${m[1]}-${m[2]}-01`)) fail(400, 'bad_month', 'Choose a valid month.');
    const first = `${m[1]}-${m[2]}-01`, monthEnd = time.addDays(time.addDays(first, 32).slice(0, 8) + '01', -1);
    const start = first > today ? first : today, end = monthEnd < last ? monthEnd : last;
    return res.json({ ...base, month: `${m[1]}-${m[2]}`, days: start <= end ? build(start, end) : [], rates: a ? pricing.rateCard(a.code) : undefined });
  }
  const n = Math.min(windowDays + 1, 31);
  const days = build(today, time.addDays(today, n - 1));
  let requested;
  if (req.query.date !== undefined) {
    const d = String(req.query.date);
    if (!time.isValidDate(d)) requested = { date: d, ok: false, reason: 'invalid' };
    else if (d < today) requested = { date: d, ok: false, reason: 'past' };
    else if (d > last) requested = { date: d, ok: false, reason: 'too_far' };
    else {
      const day = days.find((x) => x.date === d) || build(d, d)[0];
      if (!days.includes(day)) days.push(day);
      requested = { date: d, ok: !day.closed, reason: day.closed ? 'closed' : null, holiday: day.holiday };
    }
  }
  res.json({ ...base, days, requested, rates: pricing.rateCard(a.code) });
});

function availabilityFor(a, date) {
  const rules = pricing.loadRules(a.code);
  const holidays = pricing.loadHolidays(date, time.addDays(date, 1));
  const perPerson = bookings.chargePerPerson(a);
  const out = R.availability(a, date, { quote: (s, e, unitIds) => pricing.quote({ activity: a.code, startAt: s, endAt: e, unitIds, rules, holidays, chargePerPerson: perPerson }) });
  out.price_set = rules.length > 0;
  out.swimming_mode = a.unit_mode === 'capacity' ? settings.get('swimming_mode') : undefined;
  const closed = db.get().prepare(`SELECT name_en FROM holidays WHERE date = ? AND kind = 'closed'`).get(date);
  if (closed) { out.closed = closed.name_en; for (const s of out.slots) if (s.state === 'open') s.state = 'closed'; }
  return out;
}

router.get('/public/availability', (req, res) => {
  const a = activeActivity(req.query.activity);
  const date = String(req.query.date || '');
  if (!time.isValidDate(date)) fail(400, 'bad_date', 'Choose a valid date.');
  bookings.expireStale();
  res.json(availabilityFor(a, date));
});

/**
 * Public availability board (§5.3): every facility for one date with available / booked / held (pending) states.
 * No names, phone numbers or payment details.
 */
router.get('/public/board', (req, res) => {
  const date = time.isValidDate(req.query.date) ? req.query.date : time.businessDate();
  bookings.expireStale();
  const out = [];
  for (const a of db.get().prepare('SELECT * FROM activities ORDER BY sort').all()) {
    if (!a.active) { out.push({ code: a.code, name_en: a.name_en, name_bn: a.name_bn, active: false, closed_reason: a.closed_reason, slots: [] }); continue; }
    const av = availabilityFor(a, date);
    // Mark slots whose blocking reservation is only a temporary hold / pending booking.
    const units = R.unitsByKind(a.unit_kind).map((u) => u.id);
    const pend = units.length ? db.get().prepare(`SELECT ru.start_at, ru.end_at FROM reservation_units ru JOIN reservations r ON r.id = ru.reservation_id JOIN bookings b ON b.id = r.booking_id
      WHERE ru.active = 1 AND ru.unit_id IN (${units.map(() => '?').join(',')}) AND b.booking_status IN ('pending','on_hold')`).all(...units) : [];
    for (const s of av.slots) {
      // "held" = taken by a temporary hold / booking still pending payment or approval (it may become free again).
      if (s.state === 'booked' && pend.some((p) => p.start_at < s.end_at && p.end_at > s.start_at)) s.state = 'held';
    }
    out.push({ code: a.code, name_en: a.name_en, name_bn: a.name_bn, active: true, unit_mode: a.unit_mode, min_minutes: a.min_minutes, max_minutes: a.max_minutes, price_set: av.price_set, rates: pricing.rateCard(a.code), advance: pricing.advanceRule(a.code),
      slots: av.slots.map((s) => ({ minute: s.minute, start_at: s.start_at, label: s.label, state: s.state, price: s.price, peak: s.peak, free_units: s.free_units, total_units: s.total_units, free_capacity: s.free_capacity, floodlit: s.floodlit })) });
  }
  res.json({ date, date_label: time.fmtDate(time.toEpoch(date, 720)), facilities: out,
    // v8.27 the chosen day's own notices are always included (a date far ahead was missing from "the next 10")
    events: db.get().prepare(`SELECT date, name_en, name_bn, kind FROM holidays WHERE date = ? UNION SELECT * FROM (SELECT date, name_en, name_bn, kind FROM holidays WHERE date >= ? ORDER BY date LIMIT 10) ORDER BY date`).all(date, time.businessDate()) });
});

// v8.28 "Did any slot change?" — a few bytes, asked every few seconds by open availability / booking / admin pages,
// which re-read the slots only when the value moved. Lapsed holds are released here too, so an unpaid hold frees up
// on every open page within seconds instead of waiting for someone to load the board.
router.get('/public/slots-rev', (req, res) => {
  bookings.expireStale();
  res.json({ rev: require('../slotRev').get() });
});

// First open slot from now, for the facility cards.
router.get('/public/next-free', (req, res) => {
  const a = activeActivity(req.query.activity);
  bookings.expireStale();
  for (let i = 0; i < 7; i++) {
    const d = time.addDays(time.businessDate(), i);
    const av = R.availability(a, d);
    const s = av.slots.find((x) => x.state === 'open');
    if (s) return res.json({ date: d, start_at: s.start_at, label: s.label, date_label: time.fmtDate(s.start_at), minute: s.minute });
  }
  res.json(null);
});

router.post('/public/quote', (req, res) => {
  req.body = req.body && typeof req.body === 'object' ? req.body : {}; // v8.28.2 no JSON body: "choose a facility", not a crash
  const a = activeActivity(req.body.activity);
  const iv = bookings.resolveInterval(a, req.body, { isStaff: false });
  const quantity = Math.max(1, int(req.body.quantity) || 1);
  const q = bookings.quoteFor(a, iv.startAt, iv.endAt, {
    quantity, unitIds: bookings.quoteUnitIds(a, iv.startAt, iv.endAt, { unitCode: str(req.body.unit_code, 40) || null, quantity }), customerId: req.customer?.id || null,
    guestMobile: req.guestSession?.data?.verified_mobile || null, couponCode: str(req.body.coupon_code, 40) || null, points: req.customer ? int(req.body.points) || 0 : 0,
  });
  if (!q.price_set) return res.json({ price_set: false });
  const loyalty = req.customer ? { balance: require('../discounts').balance(req.customer.id) } : null;
  res.json({ ...q, loyalty, time_label: time.rangeLabel(iv.startAt, iv.endAt), date_label: time.fmtDate(iv.startAt), after_midnight: time.parts(iv.startAt).date !== String(req.body.date || '') });
});

// ---------------------------------------------------------------- booking access
/** Owner check: the logged-in customer who owns it, or a guest session verified (OTP) for that mobile. */
function loadOwnedBooking(req) {
  const b = bookings.byRef(req.params.ref);
  if (!b) fail(404, 'not_found', 'Booking not found.');
  if (b.customer_id) {
    if (!req.customer || req.customer.id !== b.customer_id) fail(404, 'not_found', 'Booking not found.');
  } else {
    const g = req.guestSession?.data || {};
    if (!(g.verified_mobile && g.verified_mobile === b.guest_mobile) && !(g.bookings || []).includes(b.id)) fail(404, 'not_found', 'Booking not found.');
  }
  return b;
}

/** Who is booking (customer or guest session) — shared by single bookings and multi-slot requests. */
function bookerCtx(req, body, input) {
  const ctx = { ip: req.ip, isStaff: false };
  if (req.customer) {
    Object.assign(ctx, { customerId: req.customer.id, source: 'online', actor: { type: 'customer', id: req.customer.id } });
  } else {
    if (!settings.get('guest_booking_enabled')) fail(409, 'guest_off', 'Guest booking is turned off. Please register or log in.');
    const g = req.guestSession?.data || {};
    if (!g.verified_mobile && !g.quick_mobile) fail(401, 'guest_verify', 'Continue as a guest first (name and mobile number).');
    const name = str(body.name || g.verified_name, 80);
    const email = normEmail(body.email);
    if (name.length < 2) fail(400, 'validation', 'Enter your name.', { fields: { name: 'Required.' } });
    if (email === undefined) fail(400, 'validation', 'Enter a valid email or leave it empty.', { fields: { email: 'Invalid.' } });
    Object.assign(input, { guest_name: name, guest_mobile: g.verified_mobile || g.quick_mobile, guest_email: email });
    // A guest who came in with the picture code (no code could be sent) is not number-verified: staff see that.
    Object.assign(ctx, { source: 'guest', guestVerified: !!g.verified_mobile, actor: { type: 'guest', id: null } });
  }
  return ctx;
}
function rememberGuestBookings(req, ids) {
  if (req.customer) return;
  const g = req.guestSession;
  g.data.bookings = [...new Set([...(g.data.bookings || []), ...ids])].slice(-50);
  auth.saveSessionData(g);
}

router.post('/bookings', rl.perIp('booking_create', 20, 3600), idem.wrap('booking', (req, res) => {
  const body = req.body || {};
  const input = {
    activity: str(body.activity, 40), date: str(body.date, 10), start_minute: body.start_minute, duration_minutes: body.duration_minutes,
    unit_code: body.unit_code ? str(body.unit_code, 40) : null, players: body.players, quantity: body.quantity,
    customer_note: str(body.note, 500) || null, coupon_code: str(body.coupon_code, 40) || null, points: int(body.points) || 0,
  };
  const ctx = bookerCtx(req, body, input);
  const groups = require('../groups');
  // More than the threshold of slots on one day (counting what this customer already booked): the slot is still
  // booked and held, but as a request a booking agent approves (v7.0). Never a refusal.
  if (groups.check([input], { customerId: ctx.customerId, guestMobile: input.guest_mobile }).needs_agent) {
    const out = groups.create([input], input, ctx);
    rememberGuestBookings(req, out.bookings.map((b) => b.id));
    return res.status(201).json({ booking: bookings.publicView(out.bookings[0]), group: groups.publicView(out.group), team_members: [] });
  }
  // Friends picked as the match team are checked before anything is booked (friends only).
  const team = req.customer && Array.isArray(body.team_member_ids) ? body.team_member_ids : [];
  const social = require('../social');
  if (team.some((id) => !social.areFriends(req.customer.id, int(id)))) fail(400, 'validation', 'You can only add friends to your team.', { fields: { team_member_ids: 'Friends only.' } });
  const booking = bookings.create(input, ctx);
  const teamMembers = team.length ? social.addBookingTeam(req.customer, booking.id, team) : [];
  rememberGuestBookings(req, [booking.id]);
  res.status(201).json({ booking: bookings.publicView(booking), team_members: teamMembers });
}));

// ---------------------------------------------------------------- v7.0 several slots in one request (any game, any day)
router.post('/booking-groups/check', rl.perIp('group_check', 120, 3600), (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 24).map((i) => ({ date: str(i.date, 10) })) : [];
  const g = req.guestSession?.data || {};
  const who = req.customer ? { customerId: req.customer.id } : { guestMobile: g.verified_mobile || g.quick_mobile || null };
  const out = who.customerId || who.guestMobile ? require('../groups').check(items, who) : require('../groups').check(items, { guestMobile: '-' });
  res.json(out);
});
router.post('/booking-groups', rl.perIp('booking_create', 20, 3600), idem.wrap('booking_group', (req, res) => {
  const body = req.body || {};
  const base = { customer_note: str(body.note, 500) || null };
  const ctx = bookerCtx(req, body, base);
  const groups = require('../groups');
  const items = Array.isArray(body.items) ? body.items : [];
  const out = groups.create(items, base, ctx);
  rememberGuestBookings(req, out.bookings.map((b) => b.id));
  res.status(201).json({ group: groups.publicView(out.group), booking: bookings.publicView(out.bookings[0]) });
}));
router.get('/booking-groups/:code', (req, res) => {
  bookings.expireStale();
  const groups = require('../groups');
  const g = groups.byCode(req.params.code);
  const first = g ? groups.bookingsOf(g.id)[0] : null;
  if (!g || !first) fail(404, 'not_found', 'Request not found.');
  req.params.ref = first.reference;
  loadOwnedBooking(req); // same owner rule as a single booking
  res.json({ group: groups.publicView(g) });
});
router.get('/public/agent', rl.perIp('agent_contact', 120, 3600), (req, res) => {
  res.json(require('../groups').contact());
});

router.get('/bookings/:ref', (req, res) => {
  bookings.expireStale();
  const social = require('../social');
  // Friends added to the match team may view the booking (read-only: no payments, refunds or cancelling).
  const tb = req.customer ? bookings.byRef(req.params.ref) : null;
  if (tb && tb.customer_id !== req.customer.id && social.isBookingTeamMember(tb.id, req.customer.id)) {
    return res.json({ booking: { ...bookings.publicView(tb), money: undefined }, is_owner: false, owner: social.card(social.playerRow(tb.customer_id))?.name || null, team_members: social.bookingTeam(tb.id),
      payments: [], refunds: [], payment_methods: [], cancellation_policy: null });
  }
  const b = loadOwnedBooking(req);
  res.json({
    server_now: db.now(), // v8.20 the hold countdown runs on server time, not the phone's clock
    booking: bookings.publicView(b), is_owner: true, team_members: social.bookingTeam(b.id),
    payments: b.recurring_id ? [] : payments.forBooking(b.id).map(payments.customerView),
    refunds: db.get().prepare('SELECT amount, status, reason, created_at, decided_at, paid_at FROM refunds WHERE booking_id = ? ORDER BY id').all(b.id),
    payment_methods: payments.publicMethods(),
    refund_request: payments.customerRefundState(b), // v8.1.1
    cancellation_policy: { hours: settings.get('refund_window_hours'), en: settings.get('cancellation_policy_en'), bn: settings.get('cancellation_policy_bn') },
  });
});

// v8.3: TrxID + contact number + ONE mandatory screenshot in a single multipart form. Always lands as Pending verification;
// a screenshot never verifies a payment. Idempotency-Key header: a retried submit returns the first result.
const { multipart } = require('../multipart');
router.post('/bookings/:ref/payments', rl.perIp('payment_submit', 30, 3600), multipart, asyncH(async (req, res) => {
  const b = loadOwnedBooking(req);
  if (b.recurring_id) fail(409, 'series_payment', 'This session is part of a recurring booking. Pay on the recurring booking page.');
  const actor = req.customer ? { type: 'customer', id: req.customer.id } : { type: 'guest', id: null };
  const p = await payments.submitOnline('booking', b.id, req.body || {}, req.files && req.files.screenshot,
    { actor, source: req.customer ? 'customer' : 'guest', ip: req.ip, idemKey: req.get('Idempotency-Key') });
  res.status(p._replay ? 200 : 201).json({ payment: payments.customerView(p), booking: bookings.publicView(bookings.byId(b.id)) });
}));

// bKash checkout (merchant API). Only works when Admin > Payment accounts shows "bKash checkout: Ready".
router.post('/bookings/:ref/bkash', rl.perIp('payment_submit', 30, 3600), asyncH(async (req, res) => {
  const b = loadOwnedBooking(req);
  if (b.recurring_id) fail(409, 'series_payment', 'This session is part of a recurring booking. Pay on the recurring booking page.');
  const actor = req.customer ? { type: 'customer', id: req.customer.id } : { type: 'guest', id: null };
  res.status(201).json(await require('../bkash').createCheckout(b, req.body || {}, { actor, ip: req.ip }));
}));

// bKash sends the customer back here. The result in the address is checked with bKash's server before anything is recorded.
router.get('/pay/bkash/callback', rl.perIp('bkash_callback', 60, 600), asyncH(async (req, res) => {
  const out = await require('../bkash').handleCallback(req.query || {}, { ip: req.ip });
  res.redirect(303, out.booking_ref ? `/booking.html?ref=${encodeURIComponent(out.booking_ref)}&pay=${out.result}` : '/track.html?pay=failed');
}));

router.post('/bookings/:ref/hand-cash', rl.perIp('hand_cash', 20, 3600), (req, res) => {
  const b = loadOwnedBooking(req);
  res.json(payments.chooseHandCash(b, { actor: req.customer ? { type: 'customer', id: req.customer.id } : { type: 'guest', id: null }, ip: req.ip, methodCode: String((req.body || {}).method || 'cash') }));
});
// v8.1.1 Ask for your money back on a cancelled / rejected booking (staff approve and pay it out; nothing is automatic).
router.post('/bookings/:ref/refund-request', rl.perIp('refund_request', 10, 3600), (req, res) => {
  const b = loadOwnedBooking(req);
  const actor = req.customer ? { type: 'customer', id: req.customer.id } : { type: 'guest', id: null };
  const refund = payments.customerRefundRequest(b, req.body || {}, { actor, ip: req.ip });
  res.status(201).json({ refund, refund_request: payments.customerRefundState(bookings.byId(b.id)) });
});
router.post('/bookings/:ref/cancel', (req, res) => {
  const b = loadOwnedBooking(req);
  const actor = req.customer ? { type: 'customer', id: req.customer.id } : { type: 'guest', id: null };
  const out = bookings.cancelByCustomer(b.id, { actor, reason: str(req.body?.reason, 200) || null, ip: req.ip });
  res.json({ ...out, booking: bookings.publicView(out.booking) });
});

// ---------------------------------------------------------------- guest tracking (Booking ID + OTP-verified mobile, §8)
router.post('/guest/track', rl.perIp('guest_track', 20, 900), (req, res) => {
  const ref = str(req.body?.reference, 60).toUpperCase();
  const g = req.guestSession?.data || {};
  const generic = () => fail(404, 'not_found', 'We could not find a booking with those details for your verified number.');
  if (!g.verified_mobile) fail(401, 'guest_verify', 'Verify your mobile number first.');
  const b = bookings.byRef(ref);
  if (!b || b.customer_id || b.guest_mobile !== g.verified_mobile) generic();
  res.json({ booking: bookings.publicView(b) });
});

router.get('/guest/bookings', (req, res) => {
  const g = req.guestSession?.data || {};
  if (!g.verified_mobile) return res.json({ verified: false, bookings: [] });
  const list = db.get().prepare('SELECT * FROM bookings WHERE customer_id IS NULL AND guest_mobile = ? ORDER BY start_at DESC LIMIT 50').all(g.verified_mobile).map((b) => bookings.publicView(b));
  res.json({ verified: true, mobile: g.verified_mobile, bookings: list });
});

// ---------------------------------------------------------------- vouchers (owner)
router.get('/vouchers/:ref', asyncH(async (req, res) => {
  const b = loadOwnedBooking(req);
  const v = vouchers.byBooking(b.id);
  if (!v) fail(404, 'no_voucher', 'The voucher is issued once the booking is approved.');
  res.json(await require('../voucherView').dataWithQr(b, v));
}));

router.get('/vouchers/:ref/pdf', asyncH(async (req, res) => {
  const b = loadOwnedBooking(req);
  const v = vouchers.byBooking(b.id);
  if (!v) fail(404, 'no_voucher', 'The voucher is issued once the booking is approved.');
  await require('../voucherView').pdf(res, b, v);
}));

// ---------------------------------------------------------------- shop & refreshments (§19)
router.get('/public/products', (req, res) => res.json({ products: shop.publicProducts(), categories: shop.categories(), online_ordering: !!settings.get('online_ordering_enabled') }));

// ---------------------------------------------------------------- tournaments (§16)
router.get('/public/tournaments', (req, res) => res.json({ tournaments: tournaments.list({ customerId: req.customer ? req.customer.id : null }) }));
router.get('/public/tournaments/:code', (req, res) => {
  const t = tournaments.byCode(req.params.code);
  if (!t || t.status === 'draft' || t.hide_public) fail(404, 'not_found', 'Tournament not found.');
  const v = tournaments.publicView(t);
  v.event_state = tournaments.eventState(t); // v8.20 event state shown apart from registration
  Object.assign(v, tournaments.regState(t, req.customer ? req.customer.id : null)); // v8.2 reg / registered / spots_left
  if (req.customer) v.my_teams = db.get().prepare('SELECT id, name, status, payment_status, fee_amount, paid_amount FROM tournament_teams WHERE tournament_id = ? AND captain_customer_id = ?').all(t.id, req.customer.id);
  res.json({ tournament: v });
});

// ---------------------------------------------------------------- player community (§15) — public read
router.get('/public/community', (req, res) => res.json({
  posts: require('../social').listPosts({ viewer: req.customer?.id || null, category: str(req.query.category, 20), sport: str(req.query.sport, 40), before: req.query.before }),
  requests: community.listRequests({ viewerId: req.customer?.id || null, sport: str(req.query.sport, 40) }),
  players: community.publicProfiles(), ratings_enabled: !!settings.get('player_ratings_enabled'),
}));

router.get('/public/push-key', (req, res) => res.json({ key: require('../push').keys().publicKey }));
router.get('/public/community/posts/:id/comments', (req, res) => res.json({ comments: require('../social').listComments(req.params.id, req.customer?.id || null) }));

// ---------------------------------------------------------------- recurring preview (open to logged-in customers)
router.post('/recurring/preview', auth.requireCustomer, (req, res) => res.json(recurring.preview(req.body || {})));

module.exports = { router, activityList, loadOwnedBooking, deliverySettings };
