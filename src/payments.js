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

// v8.4 Counter methods are paid at the venue (no TrxID / screenshot); wallets need a receiving number and a TrxID.
const COUNTER = ['cash', 'card'];
const WALLETS = ['bkash', 'rocket', 'nagad'];
const UNAVAILABLE = 'Selected payment method is currently unavailable.';
/** Usable at checkout right now: switched on by Admin, and a wallet also needs its receiving number. */
const checkoutUsable = (m) => !!m && !!m.enabled && (COUNTER.includes(m.code) || !!m.receiving_number);
function publicMethods() {
  return methods().map((m) => ({
    code: m.code, name_en: m.name_en, name_bn: m.name_bn, enabled: !!m.enabled,
    kind: COUNTER.includes(m.code) ? 'counter' : WALLETS.includes(m.code) ? 'wallet' : 'bank', usable: checkoutUsable(m),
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

// v8.3 customer-facing messages (Bangla translations live in public/assets/js/i18n.js under the same codes).
const MSG = {
  screenshot_required: 'Please upload your payment screenshot.',
  trx_required: 'Transaction ID is required.',
  bad_contact: 'Please enter a valid 11-digit Bangladesh mobile number.',
  bad_prefix: 'This mobile number prefix is not supported.',
  trx_used: 'This Transaction ID has already been submitted.',
  in_progress: 'Your payment submission is already being processed.',
  duplicate_screenshot: 'This payment screenshot appears to have been submitted before.',
  bad_screenshot: 'Screenshot upload failed. Please try again.',
  server_error: 'Something went wrong. Please try again.',
  screenshot_expired: 'Screenshot expired and was automatically deleted after 30 days.',
  bkash_trx_len: 'bKash Transaction ID must be exactly 10 characters.',
  trx_mismatch: 'Transaction ID mismatch: The TrxID in your screenshot does not match the TrxID you entered.',
  trx_unreadable: 'Could not verify TrxID from the screenshot. Please upload a clear, uncropped bKash screenshot.',
};
const MAX_TRX_ATTEMPTS = 3;

/**
 * Bangladesh contact number: the form shows a fixed "+88" and takes the 11 digits 01XXXXXXXXX (013–019 only).
 * Also accepts a pasted +8801… / 8801… and Bangla digits. Returns "+8801XXXXXXXXX"; throws the exact message otherwise.
 */
function contactNumber(v) {
  let s = String(v == null ? '' : v).replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)).replace(/[\s-]/g, '');
  if (s.startsWith('+88')) s = s.slice(3); else if (/^880\d{10}$/.test(s)) s = s.slice(2);
  if (!/^01\d{9}$/.test(s)) fail(400, 'bad_contact', MSG.bad_contact, { fields: { contact_number: MSG.bad_contact } });
  if (!/^01[3-9]/.test(s)) fail(400, 'bad_prefix', MSG.bad_prefix, { fields: { contact_number: MSG.bad_prefix } });
  return '+88' + s;
}

/** Field checks shared by the HTTP layer (before the screenshot is processed) and submitFor. */
function checkFields(input) {
  const raw = String(input.trx_id == null ? '' : input.trx_id).slice(0, 80);
  const trx = normTrx(raw);
  if (!trx) fail(400, 'trx_required', MSG.trx_required, { fields: { trx_id: MSG.trx_required } });
  // v8.4 bKash TrxIDs are exactly 10 letters / digits (spaces are removed, letters upper-cased first)
  if (String(input.method || '') === 'bkash' && !/^[A-Z0-9]{10}$/.test(trx)) fail(400, 'bkash_trx_len', MSG.bkash_trx_len, { fields: { trx_id: MSG.bkash_trx_len } });
  if (!/^[A-Z0-9]{6,30}$/.test(trx)) fail(400, 'bad_trx', 'Enter the transaction ID exactly as shown in your SMS.', { fields: { trx_id: 'Enter the transaction ID exactly as shown in your SMS.' } });
  const contact = contactNumber(input.contact_number != null && input.contact_number !== '' ? input.contact_number : input.sender_number);
  return { raw: raw.trim(), trx, contact };
}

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

/**
 * Customer or guest submits payment details. Result is ALWAYS pending_verification (a new submission is never approved).
 * v8.3: normalised TrxID unique among live (pending / verified) payments; a TrxID whose only uses were rejected may be
 * resubmitted by the same customer for the same booking, up to 3 attempts in total (new row, previous_payment_id set);
 * optional server-side Idempotency-Key; `shot` = screenshot facts from paymentShots.prepare() (the HTTP layer makes it
 * mandatory). Everything below runs in one IMMEDIATE transaction, so two racing submissions cannot both win.
 */
function submitFor(kind, id, input, { actor, source, ip, shot = null, idemKey = null, agent = null }) {
  const m = method(input.method);
  if (!m || !m.enabled || !onlineUsable(m)) fail(400, 'method_unavailable', UNAVAILABLE); // v8.4 Admin switched it off
  if (COUNTER.includes(m.code)) fail(400, 'cash_at_venue', 'This method is paid at the venue counter; nothing to submit online.');
  const amount = int(input.amount);
  const { raw: rawTrx, trx, contact } = checkFields(input);
  const sender = normMobile(contact);
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the amount you sent.');
  if (amount < m.min_amount) fail(400, 'bad_amount', `Minimum for ${m.name_en} is ৳${m.min_amount}.`);
  if (m.max_amount && amount > m.max_amount) fail(400, 'bad_amount', `Maximum for ${m.name_en} is ৳${m.max_amount}.`);

  const scope = `${actor.type}:${actor.id == null ? '' : actor.id}:${kind}:${id}`;
  return db.immediate(() => {
    const d = db.get();
    if (idemKey) {
      const seen = d.prepare('SELECT payment_id FROM payment_idempotency WHERE scope = ? AND key = ?').get(scope, idemKey);
      if (seen && seen.payment_id) { const prev = byId(seen.payment_id); prev._replay = true; return prev; }
      if (seen) fail(409, 'in_progress', MSG.in_progress);
    }
    const pa = payable(kind, id);
    if (!pa) fail(404, 'not_found', 'Not found.');
    if (!pa.open) fail(409, 'booking_closed', 'This can no longer take payments.');
    const open = pa.total - verifiedSum(pa) - pendingSum(pa) + refundedSum(pa);
    if (amount > open) fail(400, 'over_amount', `The amount is more than what is still due (৳${Math.max(0, open)}).`);
    // active-only uniqueness (the partial UNIQUE index uq_payments_ntrx_active is the final guard)
    if (d.prepare(`SELECT id FROM payments WHERE (normalized_trx_id = ? OR trx_id = ?) AND status IN ('pending_verification','verified')`).get(trx, trx)) {
      fail(409, 'trx_used', MSG.trx_used, { fields: { trx_id: MSG.trx_used } });
    }
    // only rejected uses exist: same customer + same booking may try again, max 3 attempts in total
    const tries = d.prepare(`SELECT * FROM payments WHERE normalized_trx_id = ? OR trx_id = ? ORDER BY id`).all(trx, trx);
    let previous = null;
    if (tries.length) {
      const mine = tries.every((x) => x[pa.col] === pa.id && x.submitted_by_type === actor.type && (actor.type === 'guest' || x.submitted_by_id === actor.id));
      if (!mine) fail(409, 'trx_used', MSG.trx_used, { fields: { trx_id: MSG.trx_used } });
      if (tries.length >= MAX_TRX_ATTEMPTS) fail(409, 'trx_attempts', MSG.trx_used, { fields: { trx_id: MSG.trx_used }, attempts: tries.length });
      previous = tries[tries.length - 1].id;
    }
    const t = db.now();
    const dup = shot ? require('./paymentShots').duplicateOf(d, shot) : null;
    let pid;
    try {
      pid = d.prepare(`INSERT INTO payments(${pa.col}, method, amount, trx_id, sender_number, status, source, submitted_by_type, submitted_by_id, submitted_at,
          raw_trx_id, normalized_trx_id, contact_number, previous_payment_id, idempotency_key,
          screenshot_path, screenshot_mime, screenshot_bytes, original_bytes, screenshot_width, screenshot_height, original_sha256, optimized_sha256,
          duplicate_screenshot_of, screenshot_expires_at, review_status, review_reason, agent_verified, agent_extracted_trx_id, agent_verified_at)
        VALUES (?, ?, ?, ?, ?, 'pending_verification', ?, ?, ?, ?,  ?, ?, ?, ?, ?,  ?, ?, ?, ?, ?, ?, ?, ?,  ?, ?, ?, ?,  ?, ?, ?)`).run(
        pa.id, m.code, amount, trx, sender, source, actor.type, actor.id, t,
        rawTrx, trx, contact, previous, idemKey,
        shot ? shot.path : null, shot ? shot.mime : null, shot ? shot.bytes : null, shot ? shot.original_bytes : null, shot ? shot.width : null, shot ? shot.height : null,
        shot ? shot.original_sha256 : null, shot ? shot.optimized_sha256 : null,
        dup, shot ? t + require('./paymentShots').KEEP_DAYS * 86400 : null,
        dup ? 'needs_review' : null, dup ? `Screenshot matches payment #${dup}` : null,
        agent && agent.status === 'match' ? 1 : 0, agent ? agent.extracted || null : null, agent && agent.status === 'match' ? t : null).lastInsertRowid;
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) fail(409, 'trx_used', MSG.trx_used, { fields: { trx_id: MSG.trx_used } });
      throw e;
    }
    if (idemKey) d.prepare('INSERT INTO payment_idempotency(key, scope, payment_id, created_at) VALUES (?, ?, ?, ?)').run(idemKey, scope, pid, t);
    // §32.1: submitting a TrxID locks the slot into Pending Verification and stops the 15-minute timer.
    if (kind === 'booking') db.get().prepare('UPDATE bookings SET hold_expires_at = NULL WHERE id = ?').run(pa.id);
    pa.recalc();
    audit.log(actor, previous ? 'payment.resubmit' : 'payment.submit', 'payment', pid, null,
      { [kind]: pa.ref, method: m.code, amount, trx_id: trx, previous_payment_id: previous, screenshot: shot ? { bytes: shot.bytes, original_bytes: shot.original_bytes, sha256: shot.original_sha256 } : null, duplicate_screenshot_of: dup,
        agent: agent ? { status: agent.status, extracted: agent.extracted || null } : null }, null, ip);
    notifyPayable(pa, 'payment_submitted');
    const auto = require('./sms/match').matchForPayment(Number(pid));
    if (auto !== 'verified' && kind === 'booking') notify.staff('payment_submitted', bookings.byId(pa.id));
    else if (auto !== 'verified') notify.staffAlert('payment_submitted', 'Payment verification required', `${pa.ref}: ৳${amount} via ${m.name_en}`, '/admin/#/payments/verify');
    const row = byId(pid);
    if (dup) row._duplicate = true;
    return row;
  });
}

/**
 * HTTP submission (customer / guest): fields + ONE mandatory screenshot (multipart). Field errors come first (cheap), then
 * the screenshot is validated, optimised and written to private storage, then the database transaction runs. If the
 * transaction fails, or an Idempotency-Key replay returns the earlier payment, the new file is removed again.
 */
const inflight = new Set();
async function submitOnline(kind, id, input, file, { actor, source, ip, idemKey }) {
  const pm = method(String(input.method || ''));
  if (!pm || !pm.enabled || !onlineUsable(pm)) fail(400, 'method_unavailable', UNAVAILABLE); // v8.4: a switched-off method is refused first
  checkFields(input);
  if (!file || !file.data || !file.data.length) fail(400, 'screenshot_required', MSG.screenshot_required, { fields: { screenshot: MSG.screenshot_required } });
  const key = idemKey && /^[A-Za-z0-9_.:-]{8,100}$/.test(idemKey) ? idemKey : null;
  const flight = key ? `${actor.type}:${actor.id}:${kind}:${id}:${key}` : null;
  if (flight && inflight.has(flight)) fail(409, 'in_progress', MSG.in_progress);
  if (flight) inflight.add(flight);
  const shots = require('./paymentShots');
  let shot = null;
  try {
    shot = await shots.prepare(file);
    // v8.4 verification agent (bKash): the TrxID in the screenshot must be the TrxID entered. A mismatch or an unreadable
    // screenshot is refused with 422 BEFORE anything is stored (the prepared file is removed by the catch below).
    let agent = null;
    if (pm.code === 'bkash') {
      agent = await require('./paymentVerificationAgent').verify(file.data, normTrx(input.trx_id));
      if (agent.status === 'mismatch') fail(422, 'trx_mismatch', MSG.trx_mismatch, { fields: { trx_id: MSG.trx_mismatch } });
      if (agent.status === 'unreadable') fail(422, 'trx_unreadable', MSG.trx_unreadable, { fields: { screenshot: MSG.trx_unreadable } });
      // 'unavailable' (the OCR engine itself failed): accepted for normal manual review, agent_verified stays 0
    }
    const p = submitFor(kind, id, input, { actor, source, ip, shot, idemKey: key, agent });
    if (p._replay) shots.discard(shot.path);
    return p;
  } catch (e) {
    if (shot) shots.discard(shot.path);
    throw e;
  } finally { if (flight) inflight.delete(flight); }
}
const submit = (booking, input, ctx) => submitFor('booking', booking.id, input, ctx);

/**
 * Customer chooses to pay the advance in HAND CASH at the counter (v6.3). Nothing is paid or verified here: the slot is
 * kept a little longer (setting hand_cash_hold_minutes) and staff are told; staff then record the cash (recordFor),
 * which creates a verified "Hand Cash" payment with a receipt. A TrxID / online payment stays possible meanwhile.
 */
function chooseHandCash(booking, { actor, ip, methodCode = 'cash' }) {
  const m = method(COUNTER.includes(methodCode) ? methodCode : '');
  if (!m || !m.enabled) fail(400, 'method_unavailable', UNAVAILABLE);
  if (booking.booking_status !== 'pending' || booking.recurring_id) fail(409, 'booking_closed', 'This booking cannot take a hand cash promise.');
  if (booking.hand_cash_at) return { ok: true, hold_expires_at: booking.hold_expires_at, already: true };
  const mins = Math.max(15, Math.min(24 * 60, int(settings.get('hand_cash_hold_minutes')) || 120));
  const until = db.now() + mins * 60;
  db.get().prepare('UPDATE bookings SET hand_cash_at = ?, hold_expires_at = CASE WHEN hold_expires_at IS NULL THEN NULL ELSE MAX(hold_expires_at, ?) END, updated_at = ? WHERE id = ?').run(db.now(), until, db.now(), booking.id);
  audit.log(actor, 'payment.hand_cash_chosen', 'booking', booking.id, null, { hold_until: until, method: m.code }, null, ip);
  notify.staffAlert('payment_submitted', m.code === 'card' ? 'Card payment at the counter' : 'Hand cash advance coming', `${booking.reference}: the customer will pay the advance (৳${booking.advance_amount}) ${m.code === 'card' ? 'by card' : 'in cash'} at the counter.`, '/admin/#/bookings/' + booking.id);
  return { ok: true, hold_expires_at: until };
}

/** Staff decision on a pending payment. Decided payments are immutable (DB trigger). */
function decide(paymentId, decision, { staff, reason, ip }) {
  if (!['verified', 'rejected'].includes(decision)) fail(400, 'bad_decision', 'Unknown decision.');
  if (decision === 'rejected' && !String(reason || '').trim()) fail(400, 'reason_required', 'Please give a reason for rejecting.');
  return db.immediate(() => {
    const p = byId(paymentId);
    if (!p) fail(404, 'not_found', 'Payment not found.');
    // v8.3 idempotent: repeating the same decision changes nothing and sends no second notification
    if (p.status === decision) { p._unchanged = true; return p; }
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
  if (m.code === 'bkash' && !groupPart && !/^[A-Z0-9]{10}$/.test(trx)) fail(400, 'bkash_trx_len', MSG.bkash_trx_len);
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
  p.raw_trx_id, p.contact_number, p.previous_payment_id, p.duplicate_screenshot_of, p.screenshot_path IS NOT NULL AS has_screenshot,
  p.screenshot_expires_at, p.screenshot_deleted_at,
  (SELECT COUNT(*) FROM payment_proofs pp WHERE pp.payment_id = p.id) AS screenshots`;
function forBooking(bookingId) {
  return db.get().prepare(`SELECT ${PAY_COLS}, s.full_name AS decided_by_name FROM payments p LEFT JOIN staff s ON s.id = p.decided_by WHERE p.booking_id = ? ORDER BY p.id`).all(bookingId);
}
function forPayable(kind, id) {
  const col = { booking: 'booking_id', recurring: 'recurring_id', team: 'team_id' }[kind];
  return db.get().prepare(`SELECT ${PAY_COLS}, s.full_name AS decided_by_name FROM payments p LEFT JOIN staff s ON s.id = p.decided_by WHERE p.${col} = ? ORDER BY p.id`).all(id);
}

/** Customer-safe payment history (masks sender number, hides staff identity). */
function screenshotState(p) {
  if (p.screenshot_deleted_at) return 'expired';
  if (p.screenshot_path || p.has_screenshot) return 'stored';
  return require('./paymentProofs').count(p.id) ? 'legacy' : 'none';
}
function customerView(p) {
  const shot = screenshotState(p);
  return {
    id: p.id, method: p.method, amount: p.amount, trx_id: p.raw_trx_id || p.trx_id,
    screenshots: shot === 'stored' || shot === 'legacy' ? 1 : 0, screenshot: shot,
    screenshot_note: shot === 'expired' ? MSG.screenshot_expired : null,
    sender_number: p.sender_number ? p.sender_number.slice(0, 3) + '****' + p.sender_number.slice(-4) : null,
    contact_number: p.contact_number ? p.contact_number.slice(0, 6) + '****' + p.contact_number.slice(-4) : null,
    status: p.status, submitted_at: p.submitted_at, decided_at: p.decided_at, resubmission: !!p.previous_payment_id,
    reason: p.status === 'rejected' ? p.decision_reason : null, receipt_no: p.receipt_no,
    warning: p._duplicate ? 'duplicate_screenshot' : null, replay: !!p._replay,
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
    return db.get().prepare('SELECT amount, status, reason, created_at, decided_at, paid_at FROM refunds WHERE id = ?').get(id);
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
    // v8.26.2 approve / reject is the decision (the reports count an approved refund on that business day); the payout
    // keeps that day and only records when the money went back (paid_at), so a closed day's figures never change.
    db.get().prepare(`UPDATE refunds SET status = ?, approved_by = CASE WHEN ? = 'approve' THEN ? ELSE approved_by END, decision_note = COALESCE(?, decision_note),
        decided_at = CASE WHEN ? = 'paid' THEN COALESCE(decided_at, ?) ELSE ? END, paid_at = CASE WHEN ? = 'paid' THEN ? ELSE paid_at END WHERE id = ?`)
      .run(next[1], action, staff.id, note || null, action, t, t, action, t, r.id);
    if (r.booking_id) { bookings.recalcPayment(r.booking_id); if (!silent) notify.customer('refund_update', bookings.byId(r.booking_id)); }
    if (r.team_id) require('./tournaments').recalcTeam(r.team_id);
    audit.log({ type: 'staff', id: staff.id }, `refund.${action}`, 'refund', r.id, { status: r.status }, { status: next[1] }, note, ip);
    return db.get().prepare('SELECT * FROM refunds WHERE id = ?').get(r.id);
  });
}

module.exports = { chooseHandCash, insertRefund, COUNTER, WALLETS, UNAVAILABLE, checkoutUsable,
  refundable, refundableFor, requestCustomerRefund, customerRefundState, customerRefundRequest, createRefund, teamRefund, decideRefund, methods, method, publicMethods, onlineUsable,
  submit, submitFor, submitOnline, checkFields, contactNumber, MSG, MAX_TRX_ATTEMPTS, screenshotState, decide, record, recordFor, forBooking, forPayable, customerView, byId, payable, payableOf, verifiedSum, refundedSum, receiptNo,
};
