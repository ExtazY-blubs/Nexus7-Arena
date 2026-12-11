'use strict';
const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const pricing = require('./pricing');
const discounts = require('./discounts');
const R = require('./reservations');
const audit = require('./audit');
const notify = require('./notify');
const vouchers = require('./vouchers');
const { HttpError, fail, makeId, int } = require('./util');

const getActivity = (code) => db.get().prepare('SELECT * FROM activities WHERE code = ?').get(code);
const byId = (id) => db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
const byRef = (ref) => db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(String(ref || '').trim().toUpperCase());

// Allowed booking status transitions (Blueprint §9.2). Payment status is separate and never set here.
const TRANSITIONS = {
  pending: ['approved', 'rejected', 'on_hold', 'cancelled', 'expired'],
  on_hold: ['approved', 'rejected', 'cancelled', 'pending'],
  approved: ['completed', 'cancelled', 'on_hold', 'no_show'],
  rejected: [], cancelled: [], completed: [], expired: [], no_show: [],
};
const RELEASING = new Set(['rejected', 'cancelled', 'expired']);
/** v8.25 Moves staff can make by hand. 'expired' is only ever done by the system (hold timer), so it is never offered
 *  as a button (it had no button definition and crashed the admin booking page: "reading '0'"). */
const SYSTEM_ONLY = new Set(['expired']);
const staffTransitions = (status) => (TRANSITIONS[status] || []).filter((t) => !SYSTEM_ONLY.has(t));
/** Booking states in which nothing more can be collected from the customer. */
const CLOSED = new Set(['rejected', 'cancelled', 'expired']);

/**
 * Validate the requested interval and return epochs. start_minute counts from local midnight of the business
 * date and may pass 24:00 (operating day 06:00 – 03:00 next morning, Blueprint §4 and §32.2).
 */
function resolveInterval(activity, { date, start_minute, duration_minutes }, { isStaff = false, nowSec = db.now() } = {}) {
  if (!time.isValidDate(date)) fail(400, 'bad_date', 'Choose a valid date.');
  const sm = int(start_minute), dur = int(duration_minutes);
  if (sm == null || dur == null) fail(400, 'bad_time', 'Choose a start time and duration.');
  if (sm < activity.open_minute || sm + dur > activity.close_minute) fail(400, 'outside_hours', 'That time is outside opening hours.');
  if ((sm - activity.open_minute) % activity.slot_minutes !== 0 || dur % activity.slot_minutes !== 0) fail(400, 'bad_slot', 'Times must follow the slot grid.');
  if (dur < activity.min_minutes) fail(400, 'too_short', `Minimum booking is ${activity.min_minutes / 60} hour(s).`);
  if (dur > activity.max_minutes) fail(400, 'too_long', `Maximum booking is ${activity.max_minutes / 60} hour(s).`);
  const closed = db.get().prepare(`SELECT name_en FROM holidays WHERE date = ? AND kind = 'closed'`).get(date);
  if (closed) fail(409, 'closed_day', `The venue is closed on that day (${closed.name_en}).`);
  const startAt = time.toEpoch(date, sm);
  const endAt = startAt + dur * 60;
  if (isStaff) {
    if (endAt <= nowSec) fail(400, 'in_past', 'That time has already passed.');
  } else {
    if (startAt < nowSec) fail(400, 'in_past', 'That time has already passed.');
    const windowDays = settings.get('booking_window_days');
    if (date > time.addDays(time.businessDate(nowSec), windowDays)) fail(400, 'too_far', `Bookings open ${windowDays} days ahead.`);
  }
  return { startAt, endAt, date, startMinute: sm, duration: dur };
}

function chargePerPerson(activity) {
  return activity.unit_mode === 'capacity' && settings.get('swimming_mode') === 'per_person';
}

/** Server quote: base price from pricing rules, then discounts / coupon / loyalty. */
function quoteFor(activity, startAt, endAt, { quantity = 1, unitIds = [], customerId = null, guestMobile = null, couponCode = null, points = 0, strict = false } = {}) {
  const q = pricing.quote({ activity: activity.code, startAt, endAt, unitIds, quantity, chargePerPerson: chargePerPerson(activity) });
  if (!q.price_set) return q;
  const adj = discounts.apply({ activity: activity.code, subtotal: q.subtotal, date: time.businessDate(startAt), customerId, guestMobile, couponCode, points, strict });
  q.discount_lines = adj.lines;
  q.discount = adj.discount;
  q.total = adj.total;
  q.coupon = adj.coupon ? adj.coupon.code : null;
  q.coupon_id = adj.coupon ? adj.coupon.id : null;
  q.coupon_error = adj.coupon_error;
  q.points_used = adj.points;
  q.points_amount = adj.points_amount;
  q.advance = pricing.advanceFor(q.total, undefined, activity.code);
  q.due_after_advance = q.total - q.advance;
  return q;
}

/**
 * v8.26.2 The court(s) a price shown BEFORE booking is for: exactly the ones create() would take for these choices right
 * now — the named court, the first free one for "any free", both halves for full turf, the pool for swimming. Staff can
 * give one court its own rate (Pricing → Resource); the checkout quote and the slot prices used to ignore it, so the
 * customer was shown the general price and charged the court's. Nothing free / unknown court: the general price.
 */
function quoteUnitIds(activity, startAt, endAt, { unitCode = null, quantity = 1 } = {}) {
  const code = activity.unit_mode === 'one_unit' && unitCode ? String(unitCode) : null;
  try { return R.chooseUnits(activity, startAt, endAt, { unitCode: code, quantity: activity.unit_mode === 'capacity' ? Math.max(1, quantity) : 1 }).map((u) => u.unit_id); } catch { return []; }
}

const unitLabelOf = (activity, units) => (activity.unit_mode === 'full_turf' ? 'Full turf' : units.map((u) => u.unit.name_en).join(', '));

/**
 * Create a booking. Every entry point (online, guest, admin, phone, walk-in, recurring, tournament)
 * calls this, so the same validation, pricing and conflict check apply everywhere. Must not be nested in a
 * caller's transaction unless that caller wants all-or-nothing behaviour (recurring does).
 */
function create(input, ctx) {
  const activity = getActivity(input.activity);
  if (!activity) fail(400, 'bad_activity', 'Choose an available activity.');
  if (!activity.active) fail(400, 'inactive_activity', activity.closed_reason ? `This facility is temporarily closed: ${activity.closed_reason}` : 'This facility is not open for booking right now.');
  const iv = resolveInterval(activity, input, { isStaff: ctx.isStaff });

  const players = input.players == null || input.players === '' ? null : int(input.players);
  if (players == null && activity.players_min && !ctx.isStaff) fail(400, 'bad_players', `Choose the number of players (${activity.players_min}–${activity.players_max || activity.players_min}).`, { fields: { players: 'Required.' } });
  if (players != null) {
    if (players < 1 || players > 100) fail(400, 'bad_players', 'Enter a valid number of players.');
    if (activity.players_min && players < activity.players_min) fail(400, 'bad_players', `At least ${activity.players_min} players.`);
    if (activity.players_max && players > activity.players_max) fail(400, 'bad_players', `At most ${activity.players_max} players.`);
  }
  const quantity = activity.unit_mode === 'capacity' ? Math.max(1, Math.min(200, int(input.quantity) || 1)) : 1;
  const unitCode = activity.unit_mode === 'one_unit' && input.unit_code ? String(input.unit_code) : null;

  return db.immediate(() => {
    const units = R.chooseUnits(activity, iv.startAt, iv.endAt, { unitCode, quantity });
    const q = quoteFor(activity, iv.startAt, iv.endAt, {
      quantity, unitIds: units.map((u) => u.unit_id), customerId: ctx.customerId || null, guestMobile: input.guest_mobile || null,
      couponCode: input.coupon_code || null, points: ctx.customerId ? input.points : 0, strict: true,
    });
    if (!q.price_set) fail(409, 'price_not_set', 'The price for this facility has not been set yet.');
    if (ctx.priceOverride != null) { q.total = Math.max(0, ctx.priceOverride); q.advance = pricing.advanceFor(q.total, undefined, activity.code); q.override = true; }
    const t = db.now();
    // v8.25 a booking is always created pending; approving it is a separate step through transition(), so the
    // advance check below applies to every entry point (the admin "Approve immediately" calls it in the same transaction).
    const status = 'pending';
    const ref = makeId('BKG', iv.date);
    const holdMin = settings.get('pending_hold_minutes');
    const unitLabels = unitLabelOf(activity, units);
    const snapshot = { ...q, units: units.map((u) => ({ code: u.unit.code, name_en: u.unit.name_en, name_bn: u.unit.name_bn, quantity: u.quantity })) };
    const advance = ctx.advanceOverride != null ? ctx.advanceOverride : q.advance;
    const res = db.get().prepare(`INSERT INTO bookings(reference, customer_id, guest_name, guest_mobile, guest_email, guest_verified, activity, booking_date,
        start_at, end_at, players, quantity, unit_labels, price_snapshot, total_amount, discount_amount, coupon_code, loyalty_points_used,
        advance_amount, paid_amount, due_amount, booking_status, payment_status, source, recurring_id, hold_expires_at, customer_note, internal_note,
        created_by_staff, approved_by, approved_at, is_sample, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      ref, ctx.customerId || null,
      ctx.customerId ? null : input.guest_name, ctx.customerId ? null : input.guest_mobile, ctx.customerId ? null : (input.guest_email || null),
      ctx.guestVerified ? 1 : 0, activity.code, iv.date, iv.startAt, iv.endAt, players, quantity, unitLabels,
      JSON.stringify(snapshot), q.total, q.discount || 0, q.coupon || null, q.points_used || 0, advance, q.total,
      status, ctx.recurringId ? 'covered_by_series' : 'unpaid', ctx.source, ctx.recurringId || null,
      ctx.isStaff || ctx.recurringId ? null : (ctx.holdUntil || t + holdMin * 60),
      input.customer_note ? String(input.customer_note).slice(0, 500) : null,
      ctx.isStaff && input.internal_note ? String(input.internal_note).slice(0, 1000) : null,
      ctx.staffId || null,
      status === 'approved' ? ctx.staffId : null, status === 'approved' ? t : null, ctx.isSample ? 1 : 0, t, t,
    );
    const bookingId = Number(res.lastInsertRowid);
    if (ctx.groupId) db.get().prepare('UPDATE bookings SET group_id = ? WHERE id = ?').run(ctx.groupId, bookingId);
    R.reserve({ kind: 'booking', bookingId, activity: activity.code, startAt: iv.startAt, endAt: iv.endAt, units: units.map(({ unit_id, quantity: qn }) => ({ unit_id, quantity: qn })), createdBy: ctx.staffId || null });
    if (q.coupon_id) {
      const couponAmt = (q.discount_lines || []).find((l) => l.kind === 'coupon')?.amount || 0;
      db.get().prepare('INSERT INTO coupon_redemptions(coupon_id, booking_id, customer_id, guest_mobile, amount, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(q.coupon_id, bookingId, ctx.customerId || null, ctx.customerId ? null : input.guest_mobile, couponAmt, t);
    }
    if (q.points_used > 0) discounts.addPoints(ctx.customerId, -q.points_used, 'redeem', { bookingId, note: `Used on ${ref}` });
    const b = byId(bookingId);
    audit.log(ctx.actor, 'booking.create', 'booking', bookingId, null,
      { reference: ref, activity: activity.code, start_at: iv.startAt, end_at: iv.endAt, units: unitLabels, total: q.total, discount: q.discount, source: ctx.source, status }, null, ctx.ip);
    if (status === 'approved') vouchers.issueForBooking(b, ctx.actor);
    if (!ctx.recurringId && !ctx.quiet) {
      notify.customer(status === 'approved' ? 'booking_approved' : 'booking_received', b);
      if (status === 'pending') notify.staff(ctx.source === 'guest' ? 'guest_booking_received' : 'booking_received', b);
    }
    return b;
  });
}

/** Change booking status through the transition table. Releases or re-checks reservations as needed. */
function transition(bookingId, to, { actor, reason = null, ip = null, staffId = null, silent = false, viaGroup = false } = {}) {
  return db.immediate(() => {
    const b = byId(bookingId);
    if (!b) fail(404, 'not_found', 'Booking not found.');
    if (b.booking_status === to) return b;
    if (!TRANSITIONS[b.booking_status]?.includes(to)) fail(409, 'bad_transition', `A ${b.booking_status.replace('_', ' ')} booking cannot become ${to.replace('_', ' ')}.`);
    if (['rejected', 'on_hold', 'cancelled', 'no_show'].includes(to) && actor.type === 'staff' && !reason) fail(400, 'reason_required', 'Please give a reason.');
    if (['completed', 'no_show'].includes(to) && b.start_at > db.now()) fail(409, 'not_started', 'Only possible after the booking has started.');

    if (to === 'approved' && b.group_id && !viaGroup && require('./groups').blocksApproval(b)) {
      fail(409, 'agent_approval_needed', 'This slot is part of a multi-slot request: record the advance and approve it under Agent requests.');
    }
    if (to === 'approved') {
      // v8.25 the advance must be VERIFIED before approval (checked here, inside the same IMMEDIATE transaction as the
      // status update, so a payment, cancellation or second approval arriving at the same moment cannot interleave).
      const chk = approvalCheck(b, { viaGroup });
      if (!chk.ok) fail(409, chk.code, chk.reason, { approval: chk });
      // Recheck at approval: the slot must still be held (or be re-acquired) without conflicts.
      if (b.end_at <= db.now()) fail(409, 'in_past', 'This slot has already passed.');
      const activity = getActivity(b.activity);
      const held = R.activeReservationForBooking(b.id);
      if (held) {
        for (const u of R.unitsOfReservation(held.id)) {
          const unit = R.unitById(u.unit_id);
          if (R.freeCapacity(unit, b.start_at, b.end_at, held.id) < u.quantity) fail(409, 'slot_taken', `${unit.name_en} now conflicts with another reservation.`);
        }
      } else {
        const snap = JSON.parse(b.price_snapshot);
        const pref = activity.unit_mode === 'one_unit' && snap.units?.[0] ? snap.units[0].code : null;
        const units = R.chooseUnits(activity, b.start_at, b.end_at, { unitCode: pref, quantity: b.quantity });
        R.reserve({ kind: 'booking', bookingId: b.id, activity: b.activity, startAt: b.start_at, endAt: b.end_at, units, createdBy: staffId });
      }
    }
    if (RELEASING.has(to)) { R.releaseForBooking(b.id); discounts.reverseForBooking(b); }

    const t = db.now();
    db.get().prepare(`UPDATE bookings SET booking_status = ?, status_reason = ?, updated_at = ?,
        approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
        approved_at = CASE WHEN ? = 'approved' THEN ? ELSE approved_at END,
        hold_expires_at = CASE WHEN ? IN ('approved','on_hold') THEN NULL ELSE hold_expires_at END
      WHERE id = ?`).run(to, reason, t, to, staffId, to, t, to, b.id);
    let nb = byId(b.id);
    require('./slotRev').bump(); // v8.28 held / booked / free changed for this slot
    audit.log(actor, `booking.${to}`, 'booking', b.id, { booking_status: b.booking_status }, { booking_status: to }, reason, ip);
    if (to === 'approved') vouchers.issueForBooking(nb, actor);
    if (RELEASING.has(to)) { vouchers.cancelForBooking(b.id, actor); nb = recalcPayment(b.id); } // v8.25 closed: collectible due 0
    if (to === 'completed') { vouchers.markUsedIfApproved(b.id); discounts.earnForBooking(nb); nb = byId(b.id); }
    const ev = { approved: 'booking_approved', rejected: 'booking_rejected', on_hold: 'booking_on_hold', cancelled: 'booking_cancelled', expired: 'booking_expired', no_show: 'booking_no_show' }[to];
    if (ev && !silent) notify.customer(ev, nb);
    if (b.group_id) require('./groups').refresh(b.group_id);
    if (to === 'cancelled') require('./slotFreed').freed(nb, b.booking_status); // v8.2 tell every player the slot is free
    return nb;
  });
}

/** Move a booking to a new time atomically: the old units are only released if the new ones can be taken. */
function reschedule(bookingId, input, { actor, reason, ip, staffId, reprice = true }) {
  if (!reason) fail(400, 'reason_required', 'Please give a reason.');
  return db.immediate(() => {
    const b = byId(bookingId);
    if (!b) fail(404, 'not_found', 'Booking not found.');
    if (!['pending', 'on_hold', 'approved'].includes(b.booking_status)) fail(409, 'bad_state', 'Only active bookings can be rescheduled.');
    const activity = getActivity(b.activity);
    const iv = resolveInterval(activity, input, { isStaff: true });
    const held = R.activeReservationForBooking(b.id);
    const unitCode = activity.unit_mode === 'one_unit' ? (input.unit_code || null) : null;
    const units = R.chooseUnits(activity, iv.startAt, iv.endAt, { unitCode, quantity: b.quantity, excludeReservationId: held ? held.id : 0 });
    R.reserve({ kind: 'booking', bookingId: b.id, activity: b.activity, startAt: iv.startAt, endAt: iv.endAt, units, createdBy: staffId, excludeReservationId: held ? held.id : 0 });
    if (held) R.release(held.id);
    let snapshot = JSON.parse(b.price_snapshot), total = b.total_amount, advance = b.advance_amount;
    const unitsSnap = units.map((u) => ({ code: u.unit.code, name_en: u.unit.name_en, name_bn: u.unit.name_bn, quantity: u.quantity }));
    if (reprice && !b.recurring_id) {
      const q = pricing.quote({ activity: activity.code, startAt: iv.startAt, endAt: iv.endAt, unitIds: units.map((u) => u.unit_id), quantity: b.quantity, chargePerPerson: chargePerPerson(activity) });
      if (!q.price_set) fail(409, 'price_not_set', 'The price for this facility has not been set.');
      // Keep the discount that was already granted; only the base price changes.
      total = Math.max(0, q.subtotal - (b.discount_amount || 0));
      advance = pricing.advanceFor(total, undefined, activity.code);
      snapshot = { ...snapshot, ...q, discount: b.discount_amount, total, advance, units: unitsSnap, repriced_from: b.total_amount };
    } else snapshot.units = unitsSnap;
    const unitLabels = unitLabelOf(activity, units);
    db.get().prepare(`UPDATE bookings SET booking_date = ?, start_at = ?, end_at = ?, unit_labels = ?, price_snapshot = ?, total_amount = ?, advance_amount = ?, reminder_sent_at = NULL, updated_at = ? WHERE id = ?`)
      .run(iv.date, iv.startAt, iv.endAt, unitLabels, JSON.stringify(snapshot), total, advance, db.now(), b.id);
    recalcPayment(b.id);
    const nb = byId(b.id);
    audit.log(actor, 'booking.reschedule', 'booking', b.id,
      { start_at: b.start_at, end_at: b.end_at, units: b.unit_labels, total: b.total_amount },
      { start_at: iv.startAt, end_at: iv.endAt, units: unitLabels, total }, reason, ip);
    notify.customer('booking_rescheduled', nb);
    return nb;
  });
}

/** Recompute paid / due / payment_status from the payment and refund ledgers. */
function recalcPayment(bookingId) {
  const d = db.get();
  const b = byId(bookingId);
  if (b.recurring_id) { require('./recurring').recalc(b.recurring_id); return byId(bookingId); }
  const sums = d.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status = 'verified' THEN amount END), 0) AS verified,
      COALESCE(SUM(CASE WHEN status = 'pending_verification' THEN amount END), 0) AS pending,
      COUNT(CASE WHEN status = 'rejected' THEN 1 END) AS rejected
    FROM payments WHERE booking_id = ?`).get(bookingId);
  const refunded = d.prepare(`SELECT COALESCE(SUM(amount), 0) AS r FROM refunds WHERE booking_id = ? AND status IN ('approved','paid')`).get(bookingId).r;
  const paid = sums.verified - refunded;
  let status;
  if (refunded > 0) status = paid <= 0 ? 'refunded' : 'partially_refunded';
  else if (sums.pending > 0) status = 'pending_verification';
  else if (paid >= b.total_amount && b.total_amount > 0) status = 'paid';
  else if (paid > 0) status = 'partially_paid';
  else if (sums.rejected > 0) status = 'rejected';
  else status = 'unpaid';
  d.prepare('UPDATE bookings SET paid_amount = ?, due_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?')
    .run(paid, collectibleDue(b, paid), status, db.now(), bookingId);
  if (b.group_id) require('./groups').refresh(b.group_id);
  return byId(bookingId);
}

/**
 * v8.25 What can still be collected from the customer: nothing once the booking is closed (cancelled / rejected /
 * expired) or its cancellation has been requested — the original total stays on the booking as history. Otherwise
 * total minus verified money kept (verified payments net of approved / paid refunds).
 */
function collectibleDue(b, netPaid) {
  if (CLOSED.has(b.booking_status)) return 0;
  const c = db.get().prepare('SELECT status FROM booking_cancellations WHERE booking_id = ?').get(b.id);
  if (c && c.status === 'requested') return 0; // the customer asked to cancel; staff only confirm it
  return Math.max(0, b.total_amount - netPaid);
}

const moneySums = (bookingId) => db.get().prepare(`SELECT
    COALESCE(SUM(CASE WHEN status = 'verified' THEN amount END), 0) AS verified,
    COALESCE(SUM(CASE WHEN status = 'pending_verification' THEN amount END), 0) AS pending
  FROM payments WHERE booking_id = ?`).get(bookingId);
const refundSums = (bookingId) => db.get().prepare(`SELECT
    COALESCE(SUM(CASE WHEN status = 'requested' THEN amount END), 0) AS requested,
    COALESCE(SUM(CASE WHEN status = 'approved' THEN amount END), 0) AS approved,
    COALESCE(SUM(CASE WHEN status = 'paid' THEN amount END), 0) AS paid
  FROM refunds WHERE booking_id = ?`).get(bookingId);

/**
 * v8.25 ONE approval rule for every entry point (Approvals, booking page, admin "Approve immediately", auto-approve,
 * multi-slot requests, recurring series). Owner's live case N7-BKG-20261209-0002 was approved with ৳0 of ৳270 verified.
 * Server-authoritative: the total and the required advance come from the booking row, and only VERIFIED payments
 * count, net of approved / paid refunds. Pending, rejected or unverified submissions never count.
 * Rules that already existed and stay: a zero advance needs nothing; a recurring date is covered by its series'
 * verified advance (scope 'series'); an agent multi-slot request by the advance recorded on the request (scope 'group').
 * Cash at the counter is not an exception: staff record the cash (a verified payment) and then approve.
 */
function approvalCheck(b, { viaGroup = false } = {}) {
  const d = db.get();
  const out = { ok: false, code: 'advance_not_verified', scope: 'booking', required: 0, verified: 0, pending: 0, short: 0, reason: null };
  if (!['pending', 'on_hold'].includes(b.booking_status)) {
    return { ...out, code: 'bad_transition', reason: `A ${String(b.booking_status).replace('_', ' ')} booking cannot be approved.` };
  }
  if (b.recurring_id) {
    const s = d.prepare('SELECT code, advance_amount, paid_amount FROM recurring_bookings WHERE id = ?').get(b.recurring_id);
    const pend = d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE recurring_id = ? AND status = 'pending_verification'`).get(b.recurring_id).s;
    Object.assign(out, { scope: 'series', ref: s.code, required: Math.max(0, s.advance_amount || 0), verified: Math.max(0, s.paid_amount || 0), pending: pend });
  } else if (viaGroup && b.group_id) {
    const g = require('./groups');
    const grp = g.byId(b.group_id);
    Object.assign(out, { scope: 'group', ref: grp.code, required: Math.max(0, grp.advance_amount || 0), verified: Math.max(0, g.paidOf(b.group_id)) });
  } else {
    const m = moneySums(b.id), r = refundSums(b.id);
    Object.assign(out, { required: Math.max(0, Math.min(b.advance_amount || 0, b.total_amount || 0)), verified: Math.max(0, m.verified - r.approved - r.paid), pending: m.pending });
  }
  out.short = Math.max(0, out.required - out.verified);
  out.ok = out.short === 0;
  if (!out.ok) {
    const where = out.scope === 'series' ? ` on series ${out.ref}` : out.scope === 'group' ? ` on request ${out.ref}` : '';
    out.reason = `Advance not verified${where}: ৳${out.verified} of ৳${out.required} verified, ৳${out.short} still needed.`
      + (out.pending ? ` ৳${out.pending} is waiting for verification and does not count until it is approved.` : ' Record or verify the payment first.');
  }
  return out;
}

/**
 * v8.25 The booking's money, kept apart (customer page, admin page, My Payments all read this):
 * original_total (history, never changes on cancel) · verified_paid · pending_verification (not counted) ·
 * refund_requested / refund_approved (to be paid out) / refunded (money actually returned) · net_paid · collectible_due ·
 * kept_under_policy (money the venue keeps on a closed booking under the cancellation policy; there is no separate fee).
 */
function ledger(b) {
  const r = refundSums(b.id);
  let verified, pending;
  if (b.recurring_id) { verified = Math.max(0, (b.paid_amount || 0) + r.approved + r.paid); pending = 0; } // the series' share for this date
  else { const m = moneySums(b.id); verified = m.verified; pending = m.pending; }
  const net = verified - r.approved - r.paid;
  const closed = CLOSED.has(b.booking_status);
  const c = cancellationOf(b.id);
  const awaiting = c && c.status === 'requested' ? require('./payments').refundableFor(b) : 0; // refund owed once staff confirm
  return {
    original_total: b.total_amount, discount: b.discount_amount || 0, advance_required: b.advance_amount,
    verified_paid: verified, pending_verification: pending,
    refund_requested: r.requested, refund_approved: r.approved, refunded: r.paid, refund_to_confirm: awaiting,
    net_paid: net, collectible_due: collectibleDue(b, net),
    kept_under_policy: closed ? Math.max(0, net - r.requested) : 0,
    // v8.26.2 a live booking moved to a cheaper time can hold more verified money than its new total: the difference is
    // owed back to the customer (shown to both sides until a refund for it is requested)
    overpaid: closed || awaiting ? 0 : Math.max(0, net - r.requested - b.total_amount),
    closed,
  };
}

/** Optional setting: approve a pending booking once verified payments cover the advance. OFF by default. */
function maybeAutoApprove(bookingId) {
  if (!settings.get('auto_approve_after_verified')) return null;
  const b = byId(bookingId);
  if (!b || !['pending', 'on_hold'].includes(b.booking_status) || b.paid_amount < b.advance_amount || b.recurring_id) return null;
  if (b.group_id && require('./groups').blocksApproval(b)) return null; // a multi-slot request waits for its agent
  try {
    return transition(b.id, 'approved', { actor: { type: 'system', id: null }, reason: 'Auto-approved: verified payment covers the advance' });
  } catch (e) {
    audit.log({ type: 'system', id: null }, 'booking.auto_approve_failed', 'booking', b.id, null, null, e.message);
    return null;
  }
}

/**
 * Expire unpaid online/guest bookings whose 15-minute hold has passed (Blueprint §9.3).
 * Submitting a TrxID clears hold_expires_at, so a slot under verification is never released (§32.1).
 */
function expireStale(nowSec = db.now()) {
  const stale = db.get().prepare(`SELECT id FROM bookings WHERE booking_status = 'pending' AND hold_expires_at IS NOT NULL
      AND hold_expires_at < ? AND payment_status IN ('unpaid','rejected')`).all(nowSec);
  for (const { id } of stale) {
    try { transition(id, 'expired', { actor: { type: 'system', id: null }, reason: 'No payment submitted within the hold time' }); } catch { /* raced */ }
  }
  return stale.length;
}

/** Approved bookings become completed some time after they end (earns loyalty points). */
function autoComplete(nowSec = db.now()) {
  const hrs = settings.get('auto_complete_after_hours') ?? 2;
  const rows = db.get().prepare(`SELECT id FROM bookings WHERE booking_status = 'approved' AND end_at < ?`).all(nowSec - hrs * 3600);
  for (const { id } of rows) {
    try { transition(id, 'completed', { actor: { type: 'system', id: null }, reason: 'Finished', silent: true }); } catch { /* ignore */ }
  }
  return rows.length;
}

/**
 * Customer cancellation (Blueprint §13). 72 hours or more before the start: eligible for a refund of what was paid,
 * which is requested automatically and must still be approved by staff. Less than 72 hours: cancelled, no refund.
 */
/**
 * Customer cancels. v8.2 workflow:
 * - Money owed back (cancelled at least `refund_window_hours` before start and verified money paid): this is a
 *   CANCELLATION REQUEST. The slot stays held until staff press "Confirm Cancellation" (slot freed, Cancelled (Refund
 *   Pending)) and then "Refund Completed (✓)" once the money is returned. Staff answer within 1 hour.
 * - Nothing owed (nothing paid, or inside the no-refund window): cancelled at once; the freed slot is broadcast.
 * `quiet` = the caller (a recurring bulk cancel) sends one grouped notification instead of one per date.
 */
function cancelByCustomer(bookingId, { actor, reason, ip, batch = null, quiet = false }) {
  return db.immediate(() => {
    const b = byId(bookingId);
    if (!b) fail(404, 'not_found', 'Booking not found.');
    const prev = db.get().prepare('SELECT status FROM booking_cancellations WHERE booking_id = ?').get(b.id);
    if (prev && prev.status === 'requested') fail(409, 'cancel_requested', 'Your cancellation request is already with the venue. It is processed within 1 hour.');
    if (!['pending', 'on_hold', 'approved'].includes(b.booking_status)) fail(409, 'cannot_cancel', 'This booking can no longer be cancelled.');
    if (b.start_at <= db.now()) fail(409, 'cannot_cancel', 'This booking has already started.');
    const pendingPay = db.get().prepare(`SELECT COUNT(*) c FROM payments WHERE (booking_id = ? OR (recurring_id = ? AND recurring_id IS NOT NULL)) AND status = 'pending_verification'`).get(b.id, b.recurring_id).c;
    if (pendingPay) fail(409, 'payment_pending', 'A payment is still being verified. Please wait for it to be checked, then cancel.');
    const hours = (b.start_at - db.now()) / 3600;
    const windowH = settings.get('refund_window_hours') || 72;
    const payments = require('./payments');
    const refundable = payments.refundableFor(b);
    const eligible = hours >= windowH;
    const ins = db.get().prepare(`INSERT INTO booking_cancellations(booking_id, requested_by_type, requested_by_id, reason, hours_before, refund_eligible, refund_id, status, batch, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`);
    if (eligible && refundable > 0) {
      ins.run(b.id, actor.type, actor.id, reason || null, Math.round(hours * 10) / 10, 1, 'requested', batch, db.now());
      recalcPayment(b.id); // v8.25 nothing more is collected once the customer asked to cancel
      audit.log(actor, 'booking.cancel_request', 'booking', b.id, { booking_status: b.booking_status }, { cancellation: 'requested', refundable }, reason || null, ip);
      if (!quiet) {
        notify.staff('cancellation_request', b);
        if (b.customer_id) notify.toCustomer(b.customer_id, 'booking_cancelled', 'Cancellation request received', 'বাতিলের অনুরোধ পাওয়া গেছে',
          `${b.reference}: ${CANCEL_POLICY.en}`, `${b.reference}: ${CANCEL_POLICY.bn}`, `/booking.html?ref=${b.reference}`, { bookingId: b.id });
      }
      return { booking: byId(b.id), requested: true, refund_eligible: true, refund_requested: true, refundable, hours_before: hours };
    }
    const nb = transition(b.id, 'cancelled', { actor, reason: reason || 'Cancelled by customer', ip, silent: quiet });
    ins.run(b.id, actor.type, actor.id, reason || null, Math.round(hours * 10) / 10, eligible ? 1 : 0, 'cancelled', batch, db.now());
    if (!quiet) notify.staff('cancellation_request', nb);
    return { booking: byId(b.id), requested: false, refund_eligible: eligible, refund_requested: false, refundable, hours_before: hours };
  });
}
const CANCEL_POLICY = {
  en: 'Cancellation requests are processed within 1 hour maximum. You will receive a notification once your refund is completed.',
  bn: 'বাতিলকরণের অনুরোধ সর্বোচ্চ ১ ঘণ্টার মধ্যে সম্পন্ন করা হবে এবং রিফান্ড সম্পন্ন হলে আপনাকে নোটিফিকেশন পাঠানো হবে।',
};

/** v8.2 Where the booking's cancellation stands (null when none): requested | refund_pending | refunded | cancelled. */
function cancellationOf(bookingId) {
  return db.get().prepare('SELECT status, refund_eligible, created_at, confirmed_at, refunded_at FROM booking_cancellations WHERE booking_id = ?').get(bookingId) || null;
}

/** Display status combining booking + payment (Blueprint §9.2 wording). The two stored statuses stay separate. */
function displayStatus(b) {
  if (b.booking_status === 'pending') {
    if (b.payment_status === 'pending_verification') return 'pending_verification';
    if (['paid', 'partially_paid', 'covered_by_series'].includes(b.payment_status)) return 'pending_approval';
    return b.hold_expires_at ? 'temporary_hold' : 'pending_payment';
  }
  return b.booking_status;
}

/** Customer-facing view: no internal notes, no PIN hash. */
function publicView(b, { lang, noGroup = false } = {}) {
  if (!b) return null;
  const snap = JSON.parse(b.price_snapshot);
  const act = getActivity(b.activity);
  const v = vouchers.byBooking(b.id);
  const rec = b.recurring_id ? db.get().prepare('SELECT code FROM recurring_bookings WHERE id = ?').get(b.recurring_id) : null;
  const hoursBefore = (b.start_at - db.now()) / 3600;
  return {
    reference: b.reference,
    activity: b.activity,
    activity_name_en: act?.name_en, activity_name_bn: act?.name_bn,
    booking_date: b.booking_date,
    date_label: time.fmtDate(b.start_at),
    start_at: b.start_at, end_at: b.end_at,
    time_label: time.rangeLabel(b.start_at, b.end_at),
    hours: (b.end_at - b.start_at) / 3600,
    units: snap.units || [], unit_labels: b.unit_labels,
    players: b.players, quantity: b.quantity, hand_cash: !!b.hand_cash_at,
    segments: (snap.segments || []).map((s) => ({ label: s.label, from: s.from, to: s.to, minutes: s.minutes, rate_per_hour: s.rate_per_hour, amount: s.amount })),
    subtotal: snap.subtotal, discount: b.discount_amount, discount_lines: snap.discount_lines || [], coupon_code: b.coupon_code,
    points_used: b.loyalty_points_used, points_earned: b.loyalty_points_earned,
    total: b.total_amount, advance: b.advance_amount, paid: b.paid_amount, due: collectibleDue(b, b.paid_amount),
    money: ledger(b), // v8.25 original total, verified, refunds (requested / approved / refunded) and what is still collectible
    booking_status: b.booking_status, payment_status: b.payment_status, display_status: displayStatus(b), status_reason: b.status_reason,
    voucher: v ? { voucher_no: v.voucher_no, status: vouchers.effectiveStatus(v, b) } : null,
    hold_expires_at: b.booking_status === 'pending' ? b.hold_expires_at : null,
    recurring_code: rec ? rec.code : null,
    session: b.session_status || b.checked_in_at ? { status: b.session_status, checked_in_at: b.checked_in_at, started_at: b.session_started_at, ends_at: b.session_ends_at, ended_at: b.session_ended_at, server_now: db.now() } : null,
    group: b.group_id && !noGroup ? require('./groups').publicView(require('./groups').byId(b.group_id)) : null,
    cancellation: (() => { const c = cancellationOf(b.id); return c ? { status: c.status, refund_eligible: !!c.refund_eligible, created_at: c.created_at, confirmed_at: c.confirmed_at, refunded_at: c.refunded_at } : null; })(),
    can_cancel: ['pending', 'on_hold', 'approved'].includes(b.booking_status) && hoursBefore > 0 && cancellationOf(b.id)?.status !== 'requested',
    refund_eligible_if_cancelled: hoursBefore >= (settings.get('refund_window_hours') || 72),
    name: b.guest_name || null,
    source: b.source,
    is_sample: !!b.is_sample,
    created_at: b.created_at,
    lang,
  };
}

module.exports = {
  maybeAutoApprove, getActivity, byId, byRef, TRANSITIONS, staffTransitions, CLOSED, approvalCheck, ledger, collectibleDue, resolveInterval, quoteFor, quoteUnitIds, create, transition, reschedule, recalcPayment,
  expireStale, autoComplete, cancelByCustomer, cancellationOf, CANCEL_POLICY, displayStatus, publicView, chargePerPerson, HttpError,
};
