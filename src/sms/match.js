'use strict';
// SMS auto-match. Works in both orders:
//   SMS first   -> ingest() stores it; customer submits later -> matchForPayment()
//   payment first -> customer submits; SMS arrives later -> ingest() -> matchForSms()
// Everything that can verify a payment runs inside db.immediate() (BEGIN IMMEDIATE), and unique
// indexes on received_payments.matched_payment_id and payments.matched_sms_id make a double use impossible.
const crypto = require('crypto');
const db = require('../db');
const audit = require('../audit');
const notify = require('../notify');
const settings = require('../settings');
const bookings = require('../bookings');
const parser = require('./parser');
const { fail, nextSeq } = require('../util');

const SYSTEM = { type: 'system', id: null };
const VERIFIED_BY = 'system:sms-match';
const rpById = (id) => db.get().prepare('SELECT * FROM received_payments WHERE id = ?').get(id);
const payById = (id) => db.get().prepare('SELECT * FROM payments WHERE id = ?').get(id);

const allowlisted = (senderId) => (settings.get('sms_sender_allowlist') || []).map((s) => String(s).trim().toLowerCase()).includes(String(senderId).trim().toLowerCase());
const hashOf = (senderId, text) => crypto.createHash('sha256').update(String(senderId).trim().toLowerCase() + '\n' + String(text).trim().replace(/\r\n/g, '\n')).digest('hex');

/**
 * Store one forwarded SMS and try to match it. Idempotent: the same message twice returns the first row.
 * Returns { id, status, duplicate, payment_status? }.
 */
function ingest({ senderId, text, receivedAt = null, ip = null }) {
  const now = db.now();
  const hash = hashOf(senderId, text);
  const parsed = allowlisted(senderId) ? parser.parse(senderId, text, { fallbackTime: receivedAt || now }) : { ok: false, provider: null, reason: 'not_allowlisted' };

  return db.immediate(() => {
    const d = db.get();
    const dup = d.prepare('SELECT * FROM received_payments WHERE msg_hash = ?').get(hash)
      || (parsed.trx_id && parsed.provider ? d.prepare('SELECT * FROM received_payments WHERE provider = ? AND trx_id = ?').get(parsed.provider, parsed.trx_id) : null);
    if (dup) {
      audit.log(SYSTEM, 'sms.duplicate', 'received_payment', dup.id, null, { sender_id: senderId, trx_id: parsed.trx_id || null }, 'Same SMS forwarded again; ignored', ip);
      return { id: dup.id, status: dup.status, duplicate: true };
    }
    let status, reason;
    if (parsed.reason === 'not_allowlisted' || parsed.reason === 'unknown_sender') { status = 'ignored'; reason = parsed.reason === 'unknown_sender' ? 'Sender is allowlisted but has no parser' : 'Sender is not on the allowlist'; }
    else if (parsed.reason === 'not_incoming') { status = 'ignored'; reason = 'Not an incoming-money message'; }
    else if (!parsed.ok) { status = 'needs_review'; reason = `Could not read the message (${parsed.reason})${parsed.amount_problem ? ': ' + parsed.amount_problem : ''}`; }
    else { status = 'unmatched'; reason = null; }

    const id = Number(d.prepare(`INSERT INTO received_payments(provider, sender_id, trx_id, amount, sender_number, received_at, raw_sms, msg_hash, status, status_reason, source_ip, created_at, updated_at, kind)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      parsed.provider || null, String(senderId).slice(0, 40), parsed.trx_id || null, parsed.amount ?? null, parsed.sender_number || null,
      parsed.received_at || receivedAt || now, String(text), hash, status, reason, ip, now, now, parsed.kind || null).lastInsertRowid);

    const action = status === 'ignored' ? 'sms.ignored' : !parsed.ok ? 'sms.parse_failed' : 'sms.received';
    audit.log(SYSTEM, action, 'received_payment', id, null,
      { sender_id: senderId, provider: parsed.provider || null, trx_id: parsed.trx_id || null, amount: parsed.amount ?? null, status }, reason, ip);

    const out = { id, status, duplicate: false };
    if (status === 'unmatched') {
      const r = matchForSms(id);
      out.status = rpById(id).status;
      if (r) out.payment_status = r;
    }
    return out;
  });
}

/** SMS arrived: is a customer payment waiting for this TrxID? */
function matchForSms(rpId) {
  const rp = rpById(rpId);
  if (!rp || !rp.trx_id || !['unmatched', 'needs_review'].includes(rp.status)) return null;
  const p = db.get().prepare(`SELECT * FROM payments WHERE trx_id = ? AND status = 'pending_verification'`).get(rp.trx_id);
  if (!p) return null;
  return evaluate(rp, p);
}

/** Customer submitted a payment: did the SMS for this TrxID already arrive? Call inside the submit transaction. */
function matchForPayment(paymentId) {
  const p = payById(paymentId);
  if (!p || p.status !== 'pending_verification' || !p.trx_id) return null;
  const rows = db.get().prepare(`SELECT * FROM received_payments WHERE trx_id = ? AND status IN ('unmatched','needs_review','matched') ORDER BY id`).all(p.trx_id);
  if (!rows.length) return null;
  const rp = rows.find((r) => r.provider === p.method && r.status !== 'matched') || rows.find((r) => r.status !== 'matched') || rows[0];
  return evaluate(rp, p);
}

/** Every rule must pass. Otherwise the SMS and the payment are flagged for staff. */
function evaluate(rp, p) {
  if (!settings.get('sms_auto_match_enabled')) return 'auto_match_off';
  const pa = require('../payments').payableOf(p);
  const reasons = [];
  if (rp.status === 'matched') reasons.push('This TrxID was already used by another payment');
  if (rp.provider !== p.method) reasons.push(`Provider differs (SMS: ${rp.provider}, payment: ${p.method})`);
  if (rp.amount == null) reasons.push('SMS amount could not be read');
  // A merchant account that refuses Send Money only auto-verifies SMS that bKash marks as a merchant "Payment".
  const m = require('../payments').method(p.method);
  if (m && !m.accept_send_money && rp.kind !== 'payment') {
    reasons.push(rp.kind === 'send_money' ? 'Customer used Send Money; this number only accepts Payment'
      : rp.kind === 'cash_in' ? 'This SMS is a Cash In, not a merchant Payment' : 'Could not confirm this SMS is a merchant Payment');
  }
  else if (rp.amount !== p.amount) reasons.push(`Amount differs (SMS: ৳${rp.amount}, submitted: ৳${p.amount})`);
  const advanceLeft = Math.max(0, pa.advance - pa.paid);
  const dueNow = Math.max(0, pa.total - pa.paid);
  if (p.amount !== advanceLeft && p.amount !== dueNow) reasons.push(`Amount is neither the advance due (৳${advanceLeft}) nor the full due (৳${dueNow})`);
  const limit = settings.get('sms_auto_verify_limit');
  if (p.amount > limit) reasons.push(`Above the auto-verify limit (৳${limit})`);
  if (rp.sender_number && p.sender_number && rp.sender_number !== p.sender_number) reasons.push('Sender number differs');
  if (!pa.open) reasons.push(`${pa.ref} is no longer open for payment`);
  const verified = require('../payments').verifiedSum(pa) - require('../payments').refundedSum(pa);
  if (verified + p.amount > pa.total) reasons.push('Would exceed the total due');

  const t = db.now();
  if (reasons.length) {
    const why = reasons.join('; ');
    if (rp.status !== 'matched') db.get().prepare(`UPDATE received_payments SET status = 'needs_review', status_reason = ?, updated_at = ? WHERE id = ?`).run(why, t, rp.id);
    db.get().prepare(`UPDATE payments SET review_status = 'needs_review', review_reason = ? WHERE id = ?`).run(why, p.id);
    audit.log(SYSTEM, 'sms.needs_review', 'payment', p.id, null, { sms_id: rp.id, trx_id: p.trx_id }, why);
    return 'needs_review';
  }
  verifyWith(rp, p, { by: VERIFIED_BY, staff: null, reason: `Auto-verified: SMS #${rp.id} matched TrxID, provider and amount` });
  return 'verified';
}

/** Mark the payment verified and the SMS matched, in the caller's transaction. */
function verifyWith(rp, p, { by, staff, reason, via = 'sms_auto' }) {
  const t = db.now();
  const receipt = require('../payments').receiptNo();
  db.get().prepare(`UPDATE payments SET status = 'verified', decided_by = ?, decided_at = ?, decision_reason = ?, receipt_no = ?,
      verified_via = ?, matched_sms_id = ?, review_status = NULL, review_reason = NULL WHERE id = ? AND status = 'pending_verification'`)
    .run(staff ? staff.id : null, t, reason, receipt, via, rp.id, p.id);
  db.get().prepare(`UPDATE received_payments SET status = 'matched', status_reason = NULL, matched_payment_id = ?, matched_by = ?, matched_at = ?, updated_at = ? WHERE id = ?`)
    .run(p.id, by, t, t, rp.id);
  const pa = require('../payments').payableOf(p);
  pa.recalc();
  audit.log(staff ? { type: 'staff', id: staff.id } : SYSTEM, 'payment.verified', 'payment', p.id, { status: 'pending_verification' },
    { status: 'verified', verified_by: by, verified_via: via, sms_id: rp.id, at: t, receipt_no: receipt }, reason);
  if (pa.kind === 'booking') { notify.customer('payment_verified', bookings.byId(pa.id)); bookings.maybeAutoApprove(pa.id); }
  else if (pa.customerId) notify.toCustomer(pa.customerId, 'payment_verified', 'Payment verified', null, `${pa.ref}: your payment was verified.`, null, '/account/');
}

/** Staff link an SMS to a pending payment by hand (e.g. the customer mistyped the TrxID). */
function manualMatch(rpId, paymentId, { staff, reason, ip }) {
  if (!reason || !String(reason).trim()) fail(400, 'reason_required', 'Please give a reason for the manual match.');
  return db.immediate(() => {
    const rp = rpById(rpId);
    if (!rp) fail(404, 'not_found', 'SMS not found.');
    if (rp.status === 'matched') fail(409, 'already_matched', 'This SMS is already matched to a payment.');
    if (rp.amount == null) fail(409, 'no_amount', 'This SMS has no readable amount. Verify the payment manually instead.');
    const p = payById(paymentId);
    if (!p) fail(404, 'not_found', 'Payment not found.');
    if (p.status !== 'pending_verification') fail(409, 'already_decided', 'This payment was already decided.');
    const pa = require('../payments').payableOf(p);
    const verified = require('../payments').verifiedSum(pa) - require('../payments').refundedSum(pa);
    if (verified + p.amount > pa.total) fail(409, 'overpayment', 'Verifying this would exceed the total due.');
    if (rp.amount < p.amount) fail(409, 'sms_amount_lower', `The SMS shows ৳${rp.amount}, less than the ৳${p.amount} submitted. Reject the payment or ask the customer.`);
    verifyWith(rp, p, { by: `staff:${staff.id}`, staff, via: 'sms_manual', reason: `Manually matched to SMS #${rp.id}: ${String(reason).trim().slice(0, 300)}` });
    audit.log({ type: 'staff', id: staff.id }, 'sms.manual_match', 'received_payment', rp.id, { status: rp.status }, { status: 'matched', payment_id: p.id }, reason, ip);
    return rpById(rp.id);
  });
}

function ignore(rpId, { staff, reason, ip }) {
  if (!reason || !String(reason).trim()) fail(400, 'reason_required', 'Please give a reason.');
  return db.immediate(() => {
    const rp = rpById(rpId);
    if (!rp) fail(404, 'not_found', 'SMS not found.');
    if (rp.status === 'matched') fail(409, 'already_matched', 'A matched SMS cannot be ignored.');
    db.get().prepare(`UPDATE received_payments SET status = 'ignored', status_reason = ?, updated_at = ? WHERE id = ?`).run(String(reason).slice(0, 300), db.now(), rp.id);
    audit.log({ type: 'staff', id: staff.id }, 'sms.ignore', 'received_payment', rp.id, { status: rp.status }, { status: 'ignored' }, reason, ip);
    return rpById(rp.id);
  });
}

module.exports = { ingest, matchForSms, matchForPayment, manualMatch, ignore, hashOf, allowlisted, VERIFIED_BY };
