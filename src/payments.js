'use strict';
// Payment submission and verification (Blueprint §12, §25.3). A TrxID alone NEVER verifies anything: a submitted
// payment is always 'pending_verification' until an authorised staff decision or an exact SMS auto-match
// (TrxID + provider + amount, src/sms/match.js). Payment status is separate from booking status.
//
// A payment belongs to exactly one payable: a booking, a recurring series, or a tournament team fee.
const db = require('./db');
const time = require('./time');
const audit = require('./audit');
const notify = require('./notify');
const bookings = require('./bookings');
const settings = require('./settings');
const { fail, int, normMobile, makeId } = require('./util');

const methods = () => db.get().prepare('SELECT * FROM payment_methods ORDER BY sort').all();
const method = (code) => db.get().prepare('SELECT * FROM payment_methods WHERE code = ?').get(code);
const byId = (id) => db.get().prepare('SELECT * FROM payments WHERE id = ?').get(id);
const receiptNo = () => makeId('PAY', time.businessDate());

/** A wallet/bank method is usable online only when enabled AND a receiving account is configured. */
function onlineUsable(m) {
  if (!m.enabled) return false;
  if (m.code === 'cash') return !!settings.get('allow_pay_at_venue');
  return !!m.receiving_number;
}

function publicMethods() {
  return methods().map((m) => ({
    code: m.code, name_en: m.name_en, name_bn: m.name_bn, enabled: !!m.enabled,
    available: onlineUsable(m),
    receiving_number: onlineUsable(m) ? m.receiving_number : null,
    account_name: onlineUsable(m) ? m.account_name : null,
    instructions_en: m.instructions_en, instructions_bn: m.instructions_bn,
    min_amount: m.min_amount, max_amount: m.max_amount, recommended: !!m.recommended,
    needs_trx_id: !!m.needs_trx_id, manual_verification: true,
    account_type: m.account_type || 'personal', accept_send_money: m.accept_send_money == null ? true : !!m.accept_send_money,
    // bKash checkout (pay on bKash's own page): only when keys are configured, switched on and a live test passed.
    checkout: m.code === 'bkash' && onlineUsable(m) && require('./bkash').ready(),
  }));
}

const normTrx = (v) => String(v || '').trim().toUpperCase().replace(/\s+/g, '');

// ------------------------------------------------------------ payables
function payable(kind, id) {
  const d = db.get();
  if (kind === 'booking') {
    const b = bookings.byId(id);
    if (!b) return null;
    return { kind, id: b.id, row: b, ref: b.reference, total: b.total_amount, paid: b.paid_amount, advance: b.advance_amount,
      open: ['pending', 'on_hold', 'approved'].includes(b.booking_status) && !b.recurring_id, col: 'booking_id',
      customerId: b.customer_id, recalc: () => bookings.recalcPayment(b.id) };
  }
  if (kind === 'recurring') {
    const r = d.prepare('SELECT * FROM recurring_bookings WHERE id = ?').get(id);
    if (!r) return null;
    return { kind, id: r.id, row: r, ref: r.code, total: r.total_amount, paid: r.paid_amount, advance: r.advance_amount,
      open: ['pending', 'approved'].includes(r.status), col: 'recurring_id', customerId: r.customer_id, recalc: () => require('./recurring').recalc(r.id) };
  }
  if (kind === 'team') {
    const t = d.prepare('SELECT * FROM tournament_teams WHERE id = ?').get(id);
    if (!t) return null;
    return { kind, id: t.id, row: t, ref: `Team ${t.name}`, total: t.fee_amount, paid: t.paid_amount, advance: t.fee_amount,
      open: ['pending', 'approved'].includes(t.status), col: 'team_id', customerId: t.captain_customer_id, recalc: () => require('./tournaments').recalcTeam(t.id) };
  }
  return null;
}
function payableOf(p) {
  if (p.booking_id) return payable('booking', p.booking_id);
  if (p.recurring_id) return payable('recurring', p.recurring_id);
  return payable('team', p.team_id);
}
const verifiedSum = (pa) => db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE ${pa.col} = ? AND status = 'verified'`).get(pa.id).s;
const pendingSum = (pa) => db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE ${pa.col} = ? AND status = 'pending_verification'`).get(pa.id).s;

function notifyPayable(pa, event) {
  if (pa.kind === 'booking') return notify.customer(event, bookings.byId(pa.id));
  if (pa.customerId) {
    const t = { payment_submitted: ['Payment submitted', 'Staff will verify it.'], payment_verified: ['Payment verified', 'Your payment was verified.'], payment_rejected: ['Payment rejected', 'A payment could not be verified.'] }[event];
    if (t) notify.toCustomer(pa.customerId, event, t[0], null, `${pa.ref}: ${t[1]}`, null, pa.kind === 'recurring' ? '/account/#/recurring' : '/account/#/tournaments');
  }
}

/** Customer or guest submits payment details. Result is always pending_verification. */
function submitFor(kind, id, input, { actor, source, ip }) {
  const m = method(input.method);
  if (!m || !onlineUsable(m)) fail(400, 'method_unavailable', 'That payment method is not available.');
  if (m.code === 'cash') fail(400, 'cash_at_venue', 'Cash is paid at the venue counter; nothing to submit online.');
  const amount = int(input.amount);
  const trx = normTrx(input.trx_id);
  const sender = normMobile(input.sender_number || '');
  if (!/^[A-Z0-9]{6,30}$/.test(trx)) fail(400, 'bad_trx', 'Enter the transaction ID exactly as shown in your SMS.');
  if (m.code !== 'bank' && !sender) fail(400, 'bad_sender', 'Enter the mobile number you paid from.');
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the amount you sent.');
  if (amount < m.min_amount) fail(400, 'bad_amount', `Minimum for ${m.name_en} is ৳${m.min_amount}.`);
  if (m.max_amount && amount > m.max_amount) fail(400, 'bad_amount', `Maximum for ${m.name_en} is ৳${m.max_amount}.`);

  return db.immediate(() => {
    const pa = payable(kind, id);
    if (!pa) fail(404, 'not_found', 'Not found.');
    if (!pa.open) fail(409, 'booking_closed', 'This can no longer take payments.');
    const open = pa.total - verifiedSum(pa) - pendingSum(pa) + refundedSum(pa);
    if (amount > open) fail(400, 'over_amount', `The amount is more than what is still due (৳${Math.max(0, open)}).`);
    if (db.get().prepare(`SELECT id FROM payments WHERE trx_id = ? AND status <> 'rejected'`).get(trx)) fail(409, 'trx_used', 'This transaction ID has already been used.');
    const t = db.now();
    const pid = db.get().prepare(`INSERT INTO payments(${pa.col}, method, amount, trx_id, sender_number, status, source, submitted_by_type, submitted_by_id, submitted_at)
      VALUES (?, ?, ?, ?, ?, 'pending_verification', ?, ?, ?, ?)`).run(pa.id, m.code, amount, trx, sender, source, actor.type, actor.id, t).lastInsertRowid;
    // §32.1: submitting a TrxID locks the slot into Pending Verification and stops the 15-minute timer.
    if (kind === 'booking') db.get().prepare('UPDATE bookings SET hold_expires_at = NULL WHERE id = ?').run(pa.id);
    pa.recalc();
    audit.log(actor, 'payment.submit', 'payment', pid, null, { [kind]: pa.ref, method: m.code, amount, trx_id: trx }, null, ip);
    notifyPayable(pa, 'payment_submitted');
    const auto = require('./sms/match').matchForPayment(Number(pid));
    if (auto !== 'verified' && kind === 'booking') notify.staff('payment_submitted', bookings.byId(pa.id));
    else if (auto !== 'verified') notify.staffAlert('payment_submitted', 'Payment verification required', `${pa.ref}: ৳${amount} via ${m.name_en}`, '/admin/#/payments/verify');
    return byId(pid);
  });
}
const submit = (booking, input, ctx) => submitFor('booking', booking.id, input, ctx);

/**
 * Customer chooses to pay the advance in HAND CASH at the counter (v6.3). Nothing is paid or verified here: the slot is
 * kept a little longer (setting hand_cash_hold_minutes) and staff are told; staff then record the cash (recordFor),
 * which creates a verified "Hand Cash" payment with a receipt. A TrxID / online payment stays possible meanwhile.
 */
function chooseHandCash(booking, { actor, ip }) {
  const m = method('cash');
  if (!m || !m.enabled) fail(400, 'method_unavailable', 'Hand cash is not accepted right now.');
  if (booking.booking_status !== 'pending' || booking.recurring_id) fail(409, 'booking_closed', 'This booking cannot take a hand cash promise.');
  if (booking.hand_cash_at) return { ok: true, hold_expires_at: booking.hold_expires_at, already: true };
  const mins = Math.max(15, Math.min(24 * 60, int(settings.get('hand_cash_hold_minutes')) || 120));
  const until = db.now() + mins * 60;
  db.get().prepare('UPDATE bookings SET hand_cash_at = ?, hold_expires_at = CASE WHEN hold_expires_at IS NULL THEN NULL ELSE MAX(hold_expires_at, ?) END, updated_at = ? WHERE id = ?').run(db.now(), until, db.now(), booking.id);
  audit.log(actor, 'payment.hand_cash_chosen', 'booking', booking.id, null, { hold_until: until }, null, ip);
  notify.staffAlert('payment_submitted', 'Hand cash advance coming', `${booking.reference}: the customer will pay the advance (৳${booking.advance_amount}) in hand cash at the counter.`, '/admin/#/bookings/' + booking.id);
  return { ok: true, hold_expires_at: until };
}

/** Staff decision on a pending payment. Decided payments are immutable (DB trigger). */
function decide(paymentId, decision, { staff, reason, ip }) {
  if (!['verified', 'rejected'].includes(decision)) fail(400, 'bad_decision', 'Unknown decision.');
  if (decision === 'rejected' && !reason) fail(400, 'reason_required', 'Please give a reason for rejecting.');
  return db.immediate(() => {
    const p = byId(paymentId);
    if (!p) fail(404, 'not_found', 'Payment not found.');
    if (p.status !== 'pending_verification') fail(409, 'already_decided', 'This payment was already decided.');
    const pa = payableOf(p);
    if (decision === 'verified' && verifiedSum(pa) - refundedSum(pa) + p.amount > pa.total) fail(409, 'overpayment', 'Verifying this would exceed the total. Reject it or record a refund.');
    const t = db.now();
    const receipt = decision === 'verified' ? receiptNo() : null;
    db.get().prepare('UPDATE payments SET status = ?, decided_by = ?, decided_at = ?, decision_reason = ?, receipt_no = ?, verified_via = ?, review_status = NULL WHERE id = ?')
      .run(decision, staff.id, t, reason || null, receipt, decision === 'verified' ? 'staff' : null, p.id);
    pa.recalc();
    if (pa.kind === 'booking' && decision === 'rejected') {
      const nb = bookings.byId(pa.id);
      // Give the customer a fresh hold window to submit a correct payment.
      if (nb.booking_status === 'pending' && nb.payment_status === 'rejected') db.get().prepare('UPDATE bookings SET hold_expires_at = ? WHERE id = ?').run(t + settings.get('pending_hold_minutes') * 60, pa.id);
    }
    audit.log({ type: 'staff', id: staff.id }, `payment.${decision}`, 'payment', p.id, { status: p.status }, { status: decision, receipt_no: receipt }, reason, ip);
    notifyPayable(pa, decision === 'verified' ? 'payment_verified' : 'payment_rejected');
    if (decision === 'verified' && pa.kind === 'booking') bookings.maybeAutoApprove(pa.id);
    return byId(p.id);
  });
}

/** Staff record a payment taken in person (cash at counter, or a wallet payment checked on the business phone). */
function recordFor(kind, id, input, { staff, ip, shiftId = null, groupPart = false, quiet = false }) {
  const m = method(input.method);
  if (!m) fail(400, 'bad_method', 'Unknown payment method.');
  const amount = int(input.amount);
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the amount received.');
  // One TrxID paid for a whole multi-slot request: it is stored on the first part only (TrxIDs stay unique).
  const trx = m.code === 'cash' || groupPart ? null : normTrx(input.trx_id);
  if (m.code !== 'cash' && !groupPart && !/^[A-Z0-9]{6,30}$/.test(trx)) fail(400, 'bad_trx', 'Enter the transaction ID.');
  const note = String(input.note || '').trim().slice(0, 300);
  return db.immediate(() => {
    const pa = payable(kind, id);
    if (!pa) fail(404, 'not_found', 'Not found.');
    if (kind === 'booking' && ['rejected', 'cancelled', 'expired'].includes(pa.row.booking_status)) fail(409, 'booking_closed', 'This booking is closed.');
    if (kind === 'booking' && pa.row.recurring_id) fail(409, 'series_payment', 'Record payments for recurring bookings on the series.');
    const open = pa.total - (verifiedSum(pa) - refundedSum(pa));
    if (amount > open) fail(400, 'over_amount', `More than the amount due (৳${open}).`);
    if (trx && db.get().prepare(`SELECT id FROM payments WHERE trx_id = ? AND status <> 'rejected'`).get(trx)) fail(409, 'trx_used', 'This transaction ID has already been used.');
    const t = db.now();
    const receipt = receiptNo();
    const sid = shiftId || (m.code === 'cash' ? db.get().prepare(`SELECT id FROM pos_shifts WHERE staff_id = ? AND status = 'open'`).get(staff.id)?.id : null) || null;
    const pid = db.get().prepare(`INSERT INTO payments(${pa.col}, method, amount, trx_id, sender_number, status, source, submitted_by_type, submitted_by_id, submitted_at, decided_by, decided_at, decision_reason, receipt_no, verified_via, shift_id)
      VALUES (?, ?, ?, ?, ?, 'verified', 'staff', 'staff', ?, ?, ?, ?, ?, ?, 'staff_record', ?)`)
      .run(pa.id, m.code, amount, trx, normMobile(input.sender_number || '') || null, staff.id, t, staff.id, t, note || 'Recorded by staff', receipt, sid).lastInsertRowid;
    if (kind === 'booking') db.get().prepare('UPDATE bookings SET hold_expires_at = NULL WHERE id = ?').run(pa.id);
    pa.recalc();
    audit.log({ type: 'staff', id: staff.id }, 'payment.record', 'payment', pid, null, { [kind]: pa.ref, method: m.code, amount, trx_id: trx, receipt }, note, ip);
    if (!quiet) notifyPayable(pa, 'payment_verified');
    return byId(pid);
  });
}
const record = (booking, input, ctx) => recordFor('booking', booking.id, input, ctx);

const PAY_COLS = `p.id, p.booking_id, p.recurring_id, p.team_id, p.method, p.amount, p.trx_id, p.sender_number, p.status, p.source, p.submitted_at, p.decided_at,
  p.decision_reason, p.receipt_no, p.verified_via, p.matched_sms_id, p.review_status, p.review_reason,
  (SELECT COUNT(*) FROM payment_proofs pp WHERE pp.payment_id = p.id) AS screenshots`;
function forBooking(bookingId) {
  return db.get().prepare(`SELECT ${PAY_COLS}, s.full_name AS decided_by_name FROM payments p LEFT JOIN staff s ON s.id = p.decided_by WHERE p.booking_id = ? ORDER BY p.id`).all(bookingId);
}
function forPayable(kind, id) {
  const col = { booking: 'booking_id', recurring: 'recurring_id', team: 'team_id' }[kind];
  return db.get().prepare(`SELECT ${PAY_COLS}, s.full_name AS decided_by_name FROM payments p LEFT JOIN staff s ON s.id = p.decided_by WHERE p.${col} = ? ORDER BY p.id`).all(id);
}

/** Customer-safe payment history (masks sender number, hides staff identity). */
function customerView(p) {
  return {
    id: p.id, method: p.method, amount: p.amount, trx_id: p.trx_id,
    screenshots: require('./paymentProofs').count(p.id),
    sender_number: p.sender_number ? p.sender_number.slice(0, 3) + '****' + p.sender_number.slice(-4) : null,
    status: p.status, submitted_at: p.submitted_at, decided_at: p.decided_at,
    reason: p.status === 'rejected' ? p.decision_reason : null, receipt_no: p.receipt_no,
  };
}

// ------------------------------------------------------------ refunds (Blueprint §13, append-only, one live refund per booking)
function refundedSum(pa) {
  if (pa.kind === 'recurring') {
    return db.get().prepare(`SELECT COALESCE(SUM(r.amount),0) s FROM refunds r JOIN bookings b ON b.id = r.booking_id WHERE b.recurring_id = ? AND r.status IN ('approved','paid')`).get(pa.id).s;
  }
  const col = pa.kind === 'team' ? 'team_id' : 'booking_id';
  return db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE ${col} = ? AND status IN ('approved','paid')`).get(pa.id).s;
}

/**
 * Money that could be refunded for one booking. For a recurring occurrence, the series' verified payments are
 * allocated to occurrences in date order (earliest first), so each occurrence is refunded on its own (§13).
 */
function refundableFor(b) {
  const d = db.get();
  const liveRefunds = (bid) => d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE booking_id = ? AND status IN ('requested','approved','paid')`).get(bid).s;
  if (!b.recurring_id) {
    const verified = d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE booking_id = ? AND status = 'verified'`).get(b.id).s;
    return Math.max(0, verified - liveRefunds(b.id));
  }
  const paid = d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE recurring_id = ? AND status = 'verified'`).get(b.recurring_id).s;
  let left = paid;
  for (const occ of d.prepare(`SELECT id, total_amount FROM bookings WHERE recurring_id = ? ORDER BY start_at`).all(b.recurring_id)) {
    const share = Math.min(left, occ.total_amount);
    left -= share;
    if (occ.id === b.id) return Math.max(0, share - liveRefunds(b.id));
  }
  return 0;
}
const refundable = (bookingId) => refundableFor(bookings.byId(bookingId));

function insertRefund({ bookingId = null, teamId = null, amount, methodCode, reason, status, origin, requestedBy = null, approvedBy = null }) {
  const t = db.now();
  try {
    return Number(db.get().prepare(`INSERT INTO refunds(booking_id, team_id, amount, method, reason, status, origin, requested_by, approved_by, created_at, decided_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(bookingId, teamId, amount, methodCode, reason, status, origin, requestedBy, approvedBy, t, approvedBy ? t : null).lastInsertRowid);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) fail(409, 'refund_exists', 'A refund already exists for this booking. Reject it first to create a different one.');
    throw e;
  }
}

/** Created automatically by an eligible customer cancellation; staff must approve. */
function requestCustomerRefund(b, amount, reason) {
  const lastMethod = db.get().prepare(`SELECT method FROM payments WHERE (booking_id = ? OR recurring_id = ?) AND status = 'verified' ORDER BY id DESC LIMIT 1`).get(b.id, b.recurring_id || -1)?.method || 'cash';
  const id = insertRefund({ bookingId: b.id, amount, methodCode: lastMethod, reason, status: 'requested', origin: 'customer_cancellation' });
  audit.log({ type: b.customer_id ? 'customer' : 'guest', id: b.customer_id }, 'refund.request', 'refund', id, null, { booking: b.reference, amount }, reason);
  return id;
}

/**
 * v8.1.1 Can the booking's owner ask for their money back? Yes when the booking ended without being played (cancelled
 * by the venue, rejected, or expired) and verified money is left. Not when the customer cancelled inside the
 * no-refund window themselves (the cancellation policy). A request is never a refund: staff approve, then pay it out.
 */
function customerRefundState(b) {
  const out = { can: false, amount: 0, why: null };
  if (!b || !['cancelled', 'rejected', 'expired'].includes(b.booking_status)) return out;
  const d = db.get();
  if (d.prepare(`SELECT 1 FROM refunds WHERE booking_id = ? AND status <> 'rejected'`).get(b.id)) return { ...out, why: 'exists' };
  out.amount = refundableFor(b);
  if (out.amount <= 0) return { ...out, why: 'nothing' };
  const late = d.prepare(`SELECT 1 FROM booking_cancellations WHERE booking_id = ? AND refund_eligible = 0 AND requested_by_type IN ('customer','guest')`).get(b.id);
  if (late) return { ...out, why: 'late_cancel' };
  return { ...out, can: true };
}

/** v8.1.1 The owner asks for a refund of a cancelled / rejected booking. Creates a *requested* refund for staff. */
function customerRefundRequest(b, input, { actor, ip }) {
  const m = method(String(input.method || ''));
  const fields = {};
  if (!m || m.code === 'bank') fields.method = 'Choose how you want the money back.';
  const to = m && m.code !== 'cash' ? normMobile(String(input.to_number || '')) : null;
  if (m && m.code !== 'cash' && !to) fields.to_number = 'Enter the 11-digit number to send the money to.';
  if (Object.keys(fields).length) fail(400, 'validation', Object.values(fields)[0], { fields });
  const note = String(input.note || '').trim().slice(0, 200);
  return db.immediate(() => {
    const fresh = bookings.byId(b.id);
    const st = customerRefundState(fresh);
    if (!st.can) {
      const msg = { exists: 'A refund for this booking is already being handled.', nothing: 'There is no verified payment to refund on this booking.',
        late_cancel: 'This booking was cancelled inside the no-refund window, so the cancellation policy does not allow a refund. Please contact the venue if you think this is wrong.' }[st.why] || 'This booking cannot be refunded.';
      fail(409, st.why === 'exists' ? 'refund_exists' : 'not_refundable', msg);
    }
    const reason = `Customer asked for a refund (booking ${fresh.booking_status}). Send to: ${m.code === 'cash' ? 'cash at the counter' : `${m.name_en} ${to}`}.${note ? ` Note: ${note}` : ''}`;
    const id = insertRefund({ bookingId: fresh.id, amount: st.amount, methodCode: m.code, reason, status: 'requested', origin: 'customer_request' });
    audit.log(actor, 'refund.request', 'refund', id, null, { booking: fresh.reference, amount: st.amount, method: m.code }, reason, ip);
    notify.staff('refund_request', fresh);
    return db.get().prepare('SELECT amount, status, reason, created_at, decided_at FROM refunds WHERE id = ?').get(id);
  });
}

function createRefund(booking, input, { staff, canApprove, ip }) {
  const amount = int(input.amount);
  const reason = String(input.reason || '').trim().slice(0, 300);
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the refund amount.');
  if (!reason) fail(400, 'reason_required', 'Please give a reason for the refund.');
  const m = method(input.method);
  if (!m) fail(400, 'bad_method', 'Choose how the refund is paid.');
  return db.immediate(() => {
    const max = refundableFor(bookings.byId(booking.id));
    if (amount > max) fail(409, 'over_refund', `Refund cannot exceed the refundable amount (৳${max}).`);
    const status = canApprove ? 'approved' : 'requested';
    const id = insertRefund({ bookingId: booking.id, amount, methodCode: m.code, reason, status, origin: 'staff', requestedBy: staff.id, approvedBy: canApprove ? staff.id : null });
    bookings.recalcPayment(booking.id);
    audit.log({ type: 'staff', id: staff.id }, 'refund.create', 'refund', id, null, { booking: booking.reference, amount, method: m.code, status }, reason, ip);
    if (status === 'approved') notify.customer('refund_update', bookings.byId(booking.id));
    else notify.staff('refund_request', bookings.byId(booking.id));
    return db.get().prepare('SELECT * FROM refunds WHERE id = ?').get(id);
  });
}

function teamRefund(teamId, input, { staff, canApprove, ip }) {
  const amount = int(input.amount);
  const reason = String(input.reason || '').trim().slice(0, 300);
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the refund amount.');
  if (!reason) fail(400, 'reason_required', 'Please give a reason for the refund.');
  return db.immediate(() => {
    const pa = payable('team', teamId);
    if (!pa) fail(404, 'not_found', 'Team not found.');
    const max = verifiedSum(pa) - db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE team_id = ? AND status IN ('requested','approved','paid')`).get(teamId).s;
    if (amount > max) fail(409, 'over_refund', `Refund cannot exceed ৳${Math.max(0, max)}.`);
    const id = insertRefund({ teamId, amount, methodCode: input.method || 'cash', reason, status: canApprove ? 'approved' : 'requested', origin: 'staff', requestedBy: staff.id, approvedBy: canApprove ? staff.id : null });
    pa.recalc();
    audit.log({ type: 'staff', id: staff.id }, 'refund.create', 'refund', id, null, { team: teamId, amount }, reason, ip);
    return id;
  });
}

/** Approve / reject a requested refund, or mark an approved refund as paid out. */
function decideRefund(refundId, action, { staff, note, ip, silent = false }) {
  return db.immediate(() => {
    const r = db.get().prepare('SELECT * FROM refunds WHERE id = ?').get(refundId);
    if (!r) fail(404, 'not_found', 'Refund not found.');
    const next = { approve: ['requested', 'approved'], reject: ['requested', 'rejected'], paid: ['approved', 'paid'] }[action];
    if (!next) fail(400, 'bad_action', 'Unknown action.');
    if (r.status !== next[0]) fail(409, 'bad_state', `Only a ${next[0]} refund can be ${next[1]}.`);
    if (action === 'reject' && !note) fail(400, 'reason_required', 'Please give a reason.');
    const t = db.now();
    db.get().prepare('UPDATE refunds SET status = ?, approved_by = CASE WHEN ? = \'approve\' THEN ? ELSE approved_by END, decision_note = COALESCE(?, decision_note), decided_at = ? WHERE id = ?')
      .run(next[1], action, staff.id, note || null, t, r.id);
    if (r.booking_id) { bookings.recalcPayment(r.booking_id); if (!silent) notify.customer('refund_update', bookings.byId(r.booking_id)); }
    if (r.team_id) require('./tournaments').recalcTeam(r.team_id);
    audit.log({ type: 'staff', id: staff.id }, `refund.${action}`, 'refund', r.id, { status: r.status }, { status: next[1] }, note, ip);
    return db.get().prepare('SELECT * FROM refunds WHERE id = ?').get(r.id);
  });
}

module.exports = { chooseHandCash, insertRefund,
  refundable, refundableFor, requestCustomerRefund, customerRefundState, customerRefundRequest, createRefund, teamRefund, decideRefund, methods, method, publicMethods, onlineUsable,
  submit, submitFor, decide, record, recordFor, forBooking, forPayable, customerView, byId, payable, payableOf, verifiedSum, refundedSum, receiptNo,
};
