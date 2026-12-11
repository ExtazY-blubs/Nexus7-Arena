'use strict';
// v7.3 Gate check-in and game sessions. One place decides who may enter — always on the server, from the database:
// the QR only carries a random voucher code (no name, phone or payment data) and the browser's view is never trusted.
// Payment status and entry permission are separate facts: a partly paid booking is shown as PARTIALLY PAID and is
// NOT permitted to enter until the balance is paid and verified. Check-in is atomic (one winner if two phones scan
// at once) and starts the session on server time; the session ends at the booked end time (plus staff extensions).
const db = require('./db');
const time = require('./time');
const audit = require('./audit');
const bookings = require('./bookings');
const vouchers = require('./vouchers');
const R = require('./reservations');
const { fail, int, str } = require('./util');

const EARLY_MIN = 60; // check-in opens 60 minutes before the start
const tokenOf = (raw) => String(raw || '').trim().split('/v/').pop().split(/[?#\s]/)[0].slice(0, 120);
const refOf = (raw) => String(raw || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 40);

/**
 * v8.2 Master voucher: the QR / code of a recurring series stands for the series' session on today's business date
 * (the next one still to start today, else the one running, else today's first). Null when nothing is on today.
 */
function seriesOccurrence(raw) {
  const code = refOf(tokenOf(raw));
  if (!/^N7-REC-/.test(code)) return null;
  const s = db.get().prepare('SELECT id FROM recurring_bookings WHERE code = ?').get(code);
  if (!s) return null;
  const today = time.businessDate ? time.businessDate(db.now()) : time.today();
  const rows = db.get().prepare('SELECT * FROM bookings WHERE recurring_id = ? AND booking_date = ? ORDER BY start_at').all(s.id, today);
  const now = db.now();
  return rows.find((b) => b.end_at > now && !['cancelled', 'rejected', 'expired'].includes(b.booking_status)) || rows[0] || null;
}

/** Find the booking (and its voucher) from a scanned QR / pasted link, or a typed booking ID / voucher no / mobile. */
function resolve({ token, ref }) {
  if (token) {
    const v = db.get().prepare('SELECT * FROM vouchers WHERE qr_token = ?').get(tokenOf(token));
    if (v) return { v, b: bookings.byId(v.booking_id), via: 'qr' };
    const occ = seriesOccurrence(token);
    return occ ? { v: vouchers.byBooking(occ.id) || null, b: occ, via: 'master_qr' } : null;
  }
  const r = refOf(ref);
  if (!r) return null;
  const occ = seriesOccurrence(r);
  if (occ) return { v: vouchers.byBooking(occ.id) || null, b: occ, via: 'master_voucher' };
  let b = bookings.byRef(r) || db.get().prepare('SELECT b.* FROM bookings b JOIN vouchers v ON v.booking_id = b.id WHERE v.voucher_no = ?').get(r);
  if (!b) { // v8.2 a mobile number: that player's booking on today (the one not yet over first)
    const m = require('./util').normMobile(String(ref || ''));
    if (m) {
      const today = time.businessDate ? time.businessDate(db.now()) : time.today();
      const rows = db.get().prepare(`SELECT b.* FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id WHERE (c.mobile = ? OR b.guest_mobile = ?) AND b.booking_date = ?
        AND b.booking_status NOT IN ('rejected','expired') ORDER BY b.start_at`).all(m, m, today);
      b = rows.find((x) => x.end_at > db.now() && x.booking_status !== 'cancelled') || rows[0] || null;
      if (b) return { v: vouchers.byBooking(b.id) || null, b, via: 'mobile' };
    }
  }
  return b ? { v: vouchers.byBooking(b.id) || null, b, via: 'reference' } : null;
}

/** Fully paid = verified money covers the total (recurring sessions: the series is paid). */
function paymentOf(b) {
  if (b.payment_status === 'covered_by_series' && b.recurring_id) {
    const s = db.get().prepare('SELECT total_amount, paid_amount, payment_status FROM recurring_bookings WHERE id = ?').get(b.recurring_id);
    const due = s ? Math.max(0, s.total_amount - s.paid_amount) : 1;
    return { full: due <= 0, label: due <= 0 ? 'FULLY PAID' : 'PARTIALLY PAID', paid: s ? s.paid_amount : 0, due, series: true };
  }
  const refunded = ['refunded', 'partially_refunded'].includes(b.payment_status);
  const full = !refunded && b.total_amount > 0 && b.due_amount <= 0 && b.payment_status === 'paid';
  const label = refunded ? (b.payment_status === 'refunded' ? 'REFUNDED' : 'PARTIALLY REFUNDED')
    : full ? 'FULLY PAID' : b.payment_status === 'pending_verification' ? 'PAYMENT BEING VERIFIED' : b.paid_amount > 0 ? 'PARTIALLY PAID' : 'UNPAID';
  return { full, label, paid: b.paid_amount, due: b.due_amount, refunded };
}

/** Close sessions whose server-side end time has passed. Safe to call often. */
function sweep(nowSec = db.now()) {
  const rows = db.get().prepare(`SELECT id, session_ends_at FROM bookings WHERE session_status = 'running' AND session_ends_at <= ?`).all(nowSec);
  for (const r of rows) {
    const n = db.get().prepare(`UPDATE bookings SET session_status = 'completed', session_ended_at = ?, updated_at = ? WHERE id = ? AND session_status = 'running'`).run(r.session_ends_at, nowSec, r.id).changes;
    if (n) {
      db.get().prepare(`INSERT INTO session_events(booking_id, kind, ends_at, created_at) VALUES (?, 'complete', ?, ?)`).run(r.id, r.session_ends_at, nowSec);
      audit.log({ type: 'system', id: null }, 'session.complete', 'booking', r.id, { session_status: 'running' }, { session_status: 'completed' }, 'Booked time is over', null);
    }
  }
  return rows.length;
}

const sessionView = (b, now = db.now()) => ({
  status: b.session_status ? b.session_status.toUpperCase() : 'NOT STARTED',
  started_at: b.session_started_at, ends_at: b.session_ends_at, ended_at: b.session_ended_at,
  remaining_seconds: b.session_status === 'running' ? Math.max(0, b.session_ends_at - now) : 0,
});

/**
 * Everything staff see after a scan, plus every check. `facility` = the gate the staff member is working at
 * (an activity code) — a booking for another facility is refused there.
 */
function evaluate(found, { facility = '', staff = null, canCheckin = true } = {}) {
  sweep();
  const { v } = found;
  const b = bookings.byId(found.b.id); // always fresh from the database
  const now = db.now();
  const act = bookings.getActivity(b.activity);
  const cust = b.customer_id ? db.get().prepare('SELECT full_name, mobile, email, customer_code FROM customers WHERE id = ?').get(b.customer_id) : null;
  const pay = paymentOf(b);
  const vStatus = v ? vouchers.effectiveStatus(v, b) : null;
  const checkedIn = !!(b.checked_in_at || (v && v.used_at));
  const ciBy = b.checked_in_by || (v && v.used_by);
  const ciName = ciBy ? db.get().prepare('SELECT full_name FROM staff WHERE id = ?').get(ciBy)?.full_name : null;
  const ciAt = b.checked_in_at || (v && v.used_at) || null;
  const timing = now < b.start_at - EARLY_MIN * 60 ? 'early' : now >= b.end_at ? 'ended' : 'now';
  const closed = ['cancelled', 'rejected', 'expired', 'no_show'].includes(b.booking_status);
  const fac = facility ? bookings.getActivity(facility) : null;
  const checks = [
    { key: 'staff', ok: !!canCheckin, label: 'Staff authorised', detail: staff ? staff.full_name : '' },
    { key: 'voucher', ok: !!v && !['cancelled', 'expired'].includes(vStatus), label: 'Genuine voucher', detail: v ? `${v.voucher_no} · ${vStatus}` : 'No voucher — issued only after approval' },
    { key: 'approved', ok: ['approved', 'completed'].includes(b.booking_status), label: 'Booking approved', detail: b.booking_status.replace('_', ' ') },
    { key: 'not_cancelled', ok: !closed && !pay.refunded, label: 'Not cancelled or refunded', detail: closed ? b.booking_status : pay.refunded ? pay.label.toLowerCase() : 'OK' },
    { key: 'payment', ok: pay.full, label: 'Fully paid', detail: pay.full ? `৳${pay.paid} paid · ৳0 due` : `${pay.label} · ৳${pay.paid} paid · ৳${pay.due} due` },
    { key: 'facility', ok: !fac || fac.code === b.activity, label: 'Correct facility', detail: fac && fac.code !== b.activity ? `Booked for ${act.name_en}, not ${fac.name_en}` : act.name_en },
    { key: 'time', ok: timing === 'now', label: 'Date & time', detail: `${time.fmtDate(b.start_at)} ${time.fmtTime(b.start_at)} – ${time.fmtTime(b.end_at)}${timing === 'early' ? ` (opens ${EARLY_MIN} min before)` : timing === 'ended' ? ' (time is over)' : ''}` },
    { key: 'first_checkin', ok: !checkedIn, label: 'Not checked in before', detail: checkedIn ? `Checked in ${time.fmtDate(ciAt)} ${time.fmtTime(ciAt)}${ciName ? ' by ' + ciName : ''}` : 'OK' },
  ];
  const permitted = checks.every((c) => c.ok);
  const failed = checks.find((c) => !c.ok);
  let message = 'ENTRY PERMITTED — confirm check-in.';
  if (!permitted) {
    message = failed.key === 'payment' ? 'ENTRY NOT ALLOWED — PAYMENT INCOMPLETE'
      : failed.key === 'first_checkin' ? 'ALREADY CHECKED IN — do not let in again.'
      : failed.key === 'not_cancelled' ? `ENTRY NOT ALLOWED — BOOKING ${closed ? b.booking_status.toUpperCase() : pay.label}`
      : failed.key === 'approved' ? 'ENTRY NOT ALLOWED — BOOKING NOT APPROVED'
      : failed.key === 'voucher' ? 'ENTRY NOT ALLOWED — NO VALID VOUCHER'
      : failed.key === 'facility' ? 'WRONG FACILITY — send the player to the right gate'
      : failed.key === 'time' ? (timing === 'early' ? 'TOO EARLY — check-in opens 60 minutes before' : 'BOOKING TIME IS OVER')
      : 'NOT AUTHORISED TO CHECK IN';
  }
  const dur = Math.round((b.end_at - b.start_at) / 60);
  return {
    found: true, ok: permitted, can_checkin: permitted, entry_permission: permitted ? 'PERMITTED' : 'NOT PERMITTED', message, failed: failed ? failed.key : null,
    booking_id: b.id, reference: b.reference, voucher_no: v ? v.voucher_no : null, via: found.via,
    customer: { name: cust ? cust.full_name : b.guest_name, code: cust ? cust.customer_code : null, phone: cust ? cust.mobile : b.guest_mobile, email: cust ? cust.email : b.guest_email, guest: !cust },
    facility: act.name_en, facility_code: b.activity, area: b.unit_labels, players: b.players, quantity: b.quantity,
    date: time.fmtDate(b.start_at), start: time.fmtTime(b.start_at), end: time.fmtTime(b.end_at), start_at: b.start_at, end_at: b.end_at,
    duration_minutes: dur, duration_label: dur < 60 ? `${dur} min` : `${Math.floor(dur / 60)} h${dur % 60 ? ` ${dur % 60} min` : ''}`,
    total: b.total_amount, paid: pay.paid, due: pay.due, payment_status: pay.label, booking_status: b.booking_status.toUpperCase().replace('_', ' '),
    checkin_status: checkedIn ? 'CHECKED IN' : 'NOT CHECKED IN', checked_in_at: ciAt, checked_in_by: ciName,
    session: sessionView(b, now), server_now: now, checks, is_sample: !!b.is_sample,
  };
}

/** Atomic check-in: re-checks everything inside one write transaction; only one scan can ever win. */
function checkin(input, { staff, ip, canCheckin = true }) {
  return db.immediate(() => {
    const found = resolve(input);
    if (!found) fail(404, 'not_found', 'Not a valid voucher or booking reference.');
    const ev = evaluate(found, { facility: input.facility, staff, canCheckin });
    if (!ev.can_checkin) fail(409, ev.failed === 'first_checkin' ? 'already_checked_in' : 'entry_not_allowed', ev.message, { scan: ev });
    const now = db.now();
    const b = found.b;
    const v1 = db.get().prepare(`UPDATE vouchers SET status = 'used', used_at = ?, used_by = ?, updated_at = ? WHERE id = ? AND status = 'approved'`).run(now, staff.id, now, found.v.id).changes;
    const b1 = db.get().prepare(`UPDATE bookings SET checked_in_at = ?, checked_in_by = ?, session_status = 'running', session_started_at = ?, session_ends_at = ?, updated_at = ?
      WHERE id = ? AND checked_in_at IS NULL`).run(now, staff.id, now, b.end_at, now, b.id).changes;
    if (!v1 || !b1) fail(409, 'already_checked_in', 'ALREADY CHECKED IN — do not let in again.');
    db.get().prepare(`INSERT INTO session_events(booking_id, kind, ends_at, staff_id, facility, created_at) VALUES (?, 'start', ?, ?, ?, ?)`).run(b.id, b.end_at, staff.id, b.activity, now);
    audit.log({ type: 'staff', id: staff.id }, 'booking.checkin', 'booking', b.id, { checkin: null },
      { reference: b.reference, facility: b.activity, staff_id: staff.id, at: now, session_ends_at: b.end_at, via: found.via }, null, ip);
    audit.log({ type: 'staff', id: staff.id }, 'voucher.checkin', 'voucher', found.v.id, { status: 'approved' }, { status: 'used' }, null, ip);
    return evaluate({ ...found, v: vouchers.byBooking(b.id) }, { facility: input.facility, staff, canCheckin });
  });
}

function extend(bookingId, minutes, { staff, ip, reason }) {
  const m = int(minutes);
  if (!m || m < 5 || m > 240) fail(400, 'validation', 'Extend by 5 to 240 minutes.');
  return db.immediate(() => {
    sweep();
    const b = bookings.byId(int(bookingId));
    if (!b || b.session_status !== 'running') fail(409, 'not_running', 'Only a running session can be extended.');
    const newEnd = b.session_ends_at + m * 60;
    // The extra time must be free on the same court/table/pool, then it is held like any booking.
    const held = R.activeReservationForBooking(b.id);
    if (held) {
      for (const u of R.unitsOfReservation(held.id)) {
        const unit = R.unitById(u.unit_id);
        if (R.freeCapacity(unit, b.session_ends_at, newEnd, held.id) < u.quantity) fail(409, 'slot_taken', `${unit.name_en} is booked right after — cannot extend.`);
      }
      db.get().prepare('UPDATE reservations SET end_at = MAX(end_at, ?) WHERE id = ?').run(newEnd, held.id);
      db.get().prepare('UPDATE reservation_units SET end_at = MAX(end_at, ?) WHERE reservation_id = ? AND active = 1').run(newEnd, held.id);
      require('./slotRev').bump(); // v8.28 an extended session keeps the slot taken on every open page
    }
    db.get().prepare('UPDATE bookings SET session_ends_at = ?, updated_at = ? WHERE id = ?').run(newEnd, db.now(), b.id);
    db.get().prepare(`INSERT INTO session_events(booking_id, kind, minutes, ends_at, staff_id, reason, created_at) VALUES (?, 'extend', ?, ?, ?, ?, ?)`).run(b.id, m, newEnd, staff.id, str(reason, 200) || null, db.now());
    audit.log({ type: 'staff', id: staff.id }, 'session.extend', 'booking', b.id, { session_ends_at: b.session_ends_at }, { session_ends_at: newEnd, minutes: m }, str(reason, 200) || null, ip);
    return bookings.byId(b.id);
  });
}

function terminate(bookingId, { staff, ip, reason }) {
  if (!str(reason, 200)) fail(400, 'reason_required', 'Please give a reason.');
  return db.immediate(() => {
    const b = bookings.byId(int(bookingId));
    if (!b || b.session_status !== 'running') fail(409, 'not_running', 'Only a running session can be ended.');
    const now = db.now();
    db.get().prepare(`UPDATE bookings SET session_status = 'terminated', session_ended_at = ?, updated_at = ? WHERE id = ? AND session_status = 'running'`).run(now, now, b.id);
    db.get().prepare(`INSERT INTO session_events(booking_id, kind, ends_at, staff_id, reason, created_at) VALUES (?, 'terminate', ?, ?, ?, ?)`).run(b.id, now, staff.id, str(reason, 200), now);
    audit.log({ type: 'staff', id: staff.id }, 'session.terminate', 'booking', b.id, { session_status: 'running' }, { session_status: 'terminated' }, str(reason, 200), ip);
    return bookings.byId(b.id);
  });
}

/** Live and recent sessions for the staff board. */
function board() {
  sweep();
  const now = db.now();
  const rows = db.get().prepare(`SELECT b.*, c.full_name AS cust_name FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
    WHERE b.session_status = 'running' OR (b.session_status IS NOT NULL AND b.session_ended_at > ?) ORDER BY b.session_status = 'running' DESC, b.session_ends_at`).all(now - 6 * 3600);
  return { server_now: now, sessions: rows.map((b) => ({ booking_id: b.id, reference: b.reference, facility: bookings.getActivity(b.activity).name_en, area: b.unit_labels,
    customer: b.cust_name || b.guest_name, players: b.players, ...sessionView(b, now), is_sample: !!b.is_sample,
    events: db.get().prepare(`SELECT e.kind, e.minutes, e.ends_at, e.reason, e.created_at, s.full_name AS staff FROM session_events e LEFT JOIN staff s ON s.id = e.staff_id WHERE e.booking_id = ? ORDER BY e.id`).all(b.id) })) };
}

/**
 * v8.2 Gate Checker Dashboard: today's arrivals (business date, dd/mm/yy), checked-in vs remaining, and the live
 * check-in feed. Optional `q` filters by name, booking ID, voucher number or mobile.
 */
function dashboard({ q = '', facility = '' } = {}) {
  sweep();
  const now = db.now();
  const today = time.businessDate ? time.businessDate(now) : time.today();
  const rows = db.get().prepare(`SELECT b.*, c.full_name AS cust_name, c.mobile AS cust_mobile, v.voucher_no, s.full_name AS ci_name
    FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id LEFT JOIN vouchers v ON v.booking_id = b.id LEFT JOIN staff s ON s.id = b.checked_in_by
    WHERE b.booking_date = ? AND b.booking_status IN ('approved','completed','no_show') ORDER BY b.start_at`).all(today);
  const qq = String(q || '').trim().toLowerCase();
  const arrivals = rows.filter((b) => !facility || b.activity === facility).map((b) => {
    const pay = paymentOf(b);
    const ci = !!b.checked_in_at;
    return { booking_id: b.id, reference: b.reference, voucher_no: b.voucher_no, customer: b.cust_name || b.guest_name, mobile: b.cust_mobile || b.guest_mobile,
      facility: bookings.getActivity(b.activity)?.name_en || b.activity, facility_code: b.activity, area: b.unit_labels, date: time.fmtDate(b.start_at),
      start: time.fmtTime(b.start_at), end: time.fmtTime(b.end_at), start_at: b.start_at, end_at: b.end_at, players: b.players,
      checked_in: ci, checked_in_at: b.checked_in_at, checked_in_by: b.ci_name, due: pay.due, paid_full: pay.full, payment_status: pay.label,
      state: ci ? 'in' : b.end_at <= now ? 'missed' : b.start_at - EARLY_MIN * 60 <= now ? 'due_now' : 'later', is_sample: !!b.is_sample };
  });
  const shown = qq ? arrivals.filter((a) => [a.customer, a.reference, a.voucher_no, a.mobile].some((x) => String(x || '').toLowerCase().includes(qq))) : arrivals;
  const feed = db.get().prepare(`SELECT e.created_at, e.booking_id, b.reference, b.activity, COALESCE(c.full_name, b.guest_name) AS customer, s.full_name AS staff
    FROM session_events e JOIN bookings b ON b.id = e.booking_id LEFT JOIN customers c ON c.id = b.customer_id LEFT JOIN staff s ON s.id = e.staff_id
    WHERE e.kind = 'start' AND e.created_at >= ? ORDER BY e.id DESC LIMIT 25`).all(now - 18 * 3600)
    .map((e) => ({ ...e, facility: bookings.getActivity(e.activity)?.name_en || e.activity, at: time.fmtTime(e.created_at), date: time.fmtDate(e.created_at) }));
  const total = arrivals.length, inN = arrivals.filter((a) => a.checked_in).length;
  return { server_now: now, business_date: time.fmtYmd(today), kpi: { total, checked_in: inN, remaining: total - inN, due_now: arrivals.filter((a) => a.state === 'due_now').length,
    with_due: arrivals.filter((a) => !a.checked_in && a.due > 0).length }, arrivals: shown, feed };
}

/** A customer's own running sessions (player dashboard countdown). */
function mine(customerId) {
  sweep();
  const now = db.now();
  return db.get().prepare(`SELECT * FROM bookings WHERE customer_id = ? AND session_status = 'running' ORDER BY session_ends_at`).all(customerId)
    .map((b) => ({ reference: b.reference, activity: b.activity, area: b.unit_labels, ...sessionView(b, now) }));
}

module.exports = { seriesOccurrence, dashboard, resolve, evaluate, checkin, extend, terminate, sweep, board, mine, sessionView, paymentOf, tokenOf };
