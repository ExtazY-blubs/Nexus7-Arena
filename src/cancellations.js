'use strict';
// v8.2 Admin cancellation workflow (two buttons per request):
//  1. Confirm Cancellation  — frees the slot now, status "Cancelled (Refund Pending)", creates the approved refund for
//     the money owed, sends the slot-freed broadcast (once for the whole bulk request), tells the customer.
//  2. Refund Completed (✓)  — staff returned the money: refund marked paid, status "✓ Refunded", customer told
//     "Refund Completed". Payment and audit history stay append-only.
// A request made of several dates (a recurring bulk cancellation) shares a `batch`; both buttons act on the whole
// batch, so the customer gets ONE message and the other players ONE "slot free" alert.
const db = require('./db');
const time = require('./time');
const audit = require('./audit');
const notify = require('./notify');
const bookings = require('./bookings');
const slotFreed = require('./slotFreed');
const { fail, int } = require('./util');

const LABEL = { requested: 'Cancellation requested', refund_pending: 'Cancelled (Refund Pending)', refunded: '✓ Refunded', cancelled: 'Cancelled' };
const bn = (s) => String(s).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);

function list({ status } = {}) {
  const where = status ? 'WHERE bc.status = ?' : '';
  const rows = db.get().prepare(`SELECT bc.*, b.reference, b.activity, b.start_at, b.end_at, b.total_amount, b.paid_amount, b.booking_status, b.recurring_id, b.is_sample,
      COALESCE(c.full_name, b.guest_name) AS customer_name, COALESCE(c.mobile, b.guest_mobile) AS customer_mobile, rf.status AS refund_status, rf.amount AS refund_amount, rf.method AS refund_method,
      rb.code AS series_code, cs.full_name AS confirmed_by_name, rs.full_name AS refunded_by_name
    FROM booking_cancellations bc JOIN bookings b ON b.id = bc.booking_id LEFT JOIN customers c ON c.id = b.customer_id LEFT JOIN refunds rf ON rf.id = bc.refund_id
    LEFT JOIN recurring_bookings rb ON rb.id = b.recurring_id LEFT JOIN staff cs ON cs.id = bc.confirmed_by LEFT JOIN staff rs ON rs.id = bc.refunded_by
    ${where} ORDER BY CASE bc.status WHEN 'requested' THEN 0 WHEN 'refund_pending' THEN 1 ELSE 2 END, bc.id DESC LIMIT 400`).all(...(status ? [status] : []));
  const payments = require('./payments');
  return rows.map((r) => ({
    ...r, label: LABEL[r.status] || r.status, activity_name: bookings.getActivity(r.activity)?.name_en || r.activity,
    when: `${time.fmtDate(r.start_at)} ${time.fmtTime(r.start_at)} – ${time.fmtTime(r.end_at)}`,
    owed: r.status === 'requested' ? payments.refundableFor(bookings.byId(r.booking_id)) : r.refund_amount || 0,
    batch_size: r.batch ? db.get().prepare('SELECT COUNT(*) n FROM booking_cancellations WHERE batch = ?').get(r.batch).n : 1,
  }));
}

/** The request rows a button acts on: the one row, or its whole batch (same state). */
function rowsFor(id, state) {
  const r = db.get().prepare('SELECT * FROM booking_cancellations WHERE id = ?').get(int(id));
  if (!r) fail(404, 'not_found', 'Cancellation not found.');
  if (r.status !== state) fail(409, 'bad_state', state === 'requested' ? 'This cancellation is already confirmed.' : 'Confirm the cancellation first, or the refund is already completed.');
  return r.batch ? db.get().prepare('SELECT * FROM booking_cancellations WHERE batch = ? AND status = ? ORDER BY id').all(r.batch, state) : [r];
}

function summary(rows) {
  const bs = rows.map((r) => bookings.byId(r.booking_id)).sort((a, c) => a.start_at - c.start_at);
  const dates = bs.map((b) => time.fmtDate(b.start_at));
  const label = dates.length <= 4 ? dates.join(', ') : `${dates.slice(0, 3).join(', ')} +${dates.length - 3}`;
  return { bs, first: bs[0], label, n: bs.length };
}

/** Button 1 — Confirm Cancellation. */
function confirm(id, { staff, ip }) {
  return db.immediate(() => {
    const rows = rowsFor(id, 'requested');
    const payments = require('./payments');
    const actor = { type: 'staff', id: staff.id };
    const t = db.now();
    let refundTotal = 0;
    const series = new Set();
    slotFreed.batch(() => {
      for (const r of rows) {
        const b = bookings.byId(r.booking_id);
        const owed = payments.refundableFor(b);
        if (['pending', 'on_hold', 'approved'].includes(b.booking_status)) bookings.transition(b.id, 'cancelled', { actor, reason: r.reason || 'Customer cancellation confirmed', ip, staffId: staff.id, silent: true });
        let refundId = null;
        if (owed > 0) {
          const method = db.get().prepare(`SELECT method FROM payments WHERE (booking_id = ? OR recurring_id = ?) AND status = 'verified' ORDER BY id DESC LIMIT 1`).get(b.id, b.recurring_id || -1)?.method || 'cash';
          refundId = payments.insertRefund({ bookingId: b.id, amount: owed, methodCode: method, reason: `Customer cancelled ${Math.round(r.hours_before)} hours before start (confirmed by staff)`, status: 'approved', origin: 'customer_cancellation', requestedBy: null, approvedBy: staff.id });
          audit.log(actor, 'refund.approve', 'refund', refundId, null, { booking: b.reference, amount: owed, status: 'approved' }, 'Cancellation confirmed', ip);
          refundTotal += owed;
        }
        if (b.recurring_id) series.add(b.recurring_id); else bookings.recalcPayment(b.id);
        db.get().prepare(`UPDATE booking_cancellations SET status = ?, refund_id = ?, confirmed_by = ?, confirmed_at = ? WHERE id = ?`).run(refundId ? 'refund_pending' : 'cancelled', refundId, staff.id, t, r.id);
        audit.log(actor, 'cancellation.confirm', 'booking', b.id, { cancellation: 'requested' }, { cancellation: refundId ? 'refund_pending' : 'cancelled', refund: owed }, null, ip);
      }
    });
    const recurring = require('./recurring');
    for (const sid of series) { recurring.recalc(sid); recurring.closeIfDone(sid, 'Cancelled by customer'); }
    const s = summary(rows);
    if (s.first.customer_id) {
      notify.toCustomer(s.first.customer_id, 'booking_cancelled', 'Cancellation confirmed — refund pending', 'বাতিল নিশ্চিত — রিফান্ড প্রক্রিয়াধীন',
        `${s.n > 1 ? `${s.n} dates` : s.first.reference} (${s.label}) cancelled. Refund ৳${refundTotal} is being returned; you will be notified once it is completed.`,
        `${s.n > 1 ? `${bn(s.n)}টি তারিখ` : s.first.reference} (${bn(s.label)}) বাতিল হয়েছে। ৳${bn(refundTotal)} রিফান্ড দেওয়া হচ্ছে; সম্পন্ন হলে আপনাকে জানানো হবে।`,
        s.first.recurring_id ? '/account/#/recurring' : `/booking.html?ref=${s.first.reference}`, { bookingId: s.first.id });
    }
    return { confirmed: rows.length, refund_total: refundTotal };
  });
}

/** Button 2 — Refund Completed (✓). */
function refunded(id, { staff, ip, note }) {
  return db.immediate(() => {
    const rows = rowsFor(id, 'refund_pending');
    const payments = require('./payments');
    const t = db.now();
    let total = 0;
    for (const r of rows) {
      const rf = r.refund_id && db.get().prepare('SELECT * FROM refunds WHERE id = ?').get(r.refund_id);
      if (rf && rf.status === 'approved') payments.decideRefund(rf.id, 'paid', { staff, note: note || 'Refund completed', ip, silent: true });
      total += rf ? rf.amount : 0;
      db.get().prepare(`UPDATE booking_cancellations SET status = 'refunded', refunded_by = ?, refunded_at = ? WHERE id = ?`).run(staff.id, t, r.id);
      audit.log({ type: 'staff', id: staff.id }, 'cancellation.refunded', 'booking', r.booking_id, { cancellation: 'refund_pending' }, { cancellation: 'refunded', amount: rf ? rf.amount : 0 }, note || null, ip);
    }
    const s = summary(rows);
    if (s.first.recurring_id) require('./recurring').recalc(s.first.recurring_id);
    if (s.first.customer_id) {
      notify.toCustomer(s.first.customer_id, 'refund_update', 'Refund Completed', 'রিফান্ড সম্পন্ন হয়েছে',
        `৳${total} for ${s.n > 1 ? `${s.n} cancelled dates` : s.first.reference} (${s.label}) has been returned to you.`,
        `${s.n > 1 ? `${bn(s.n)}টি বাতিল তারিখের` : s.first.reference + ' এর'} (${bn(s.label)}) ৳${bn(total)} আপনাকে ফেরত দেওয়া হয়েছে।`,
        s.first.recurring_id ? '/account/#/recurring' : `/booking.html?ref=${s.first.reference}`, { bookingId: s.first.id });
    }
    return { refunded: rows.length, amount: total };
  });
}

module.exports = { list, confirm, refunded, LABEL };
