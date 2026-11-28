'use strict';
const db = require('./db');
const audit = require('./audit');
const { makeId, randomToken } = require('./util');
const time = require('./time');

const byBooking = (bookingId) => db.get().prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(bookingId);

/** Issue (or re-activate) the voucher for an approved booking. Call inside a transaction. */
function issueForBooking(booking, actor) {
  const existing = byBooking(booking.id);
  const t = db.now();
  if (existing) {
    if (existing.status === 'cancelled' || existing.status === 'draft' || existing.status === 'generated') {
      db.get().prepare(`UPDATE vouchers SET status = 'approved', updated_at = ? WHERE id = ?`).run(t, existing.id);
      audit.log(actor, 'voucher.reactivate', 'voucher', existing.id, { status: existing.status }, { status: 'approved' });
    }
    return byBooking(booking.id);
  }
  const no = makeId('VCH', time.businessDate());
  const id = db.get().prepare(`INSERT INTO vouchers(voucher_no, booking_id, qr_token, status, issued_by, issued_at, updated_at)
    VALUES (?, ?, ?, 'approved', ?, ?, ?)`).run(no, booking.id, randomToken(18), actor.type === 'staff' ? actor.id : null, t, t).lastInsertRowid;
  audit.log(actor, 'voucher.issue', 'voucher', id, null, { voucher_no: no, booking: booking.reference });
  require('./notify').customer('voucher_generated', booking);
  return byBooking(booking.id);
}

function cancelForBooking(bookingId, actor) {
  const v = byBooking(bookingId);
  if (v && !['cancelled', 'used'].includes(v.status)) {
    db.get().prepare(`UPDATE vouchers SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(db.now(), v.id);
    audit.log(actor, 'voucher.cancel', 'voucher', v.id, { status: v.status }, { status: 'cancelled' });
  }
}

/** Effective status: an approved voucher whose slot has ended reads as expired. */
function effectiveStatus(v, booking) {
  if (v.status === 'approved' && booking && booking.end_at <= db.now()) return 'expired';
  return v.status;
}

/** When a booking completes, an approved voucher becomes used (if staff did not already check it in). */
function markUsedIfApproved(bookingId) {
  db.get().prepare(`UPDATE vouchers SET status = 'used', used_at = COALESCE(used_at, ?), updated_at = ? WHERE booking_id = ? AND status = 'approved'`).run(db.now(), db.now(), bookingId);
}

module.exports = { markUsedIfApproved, byBooking, issueForBooking, cancelForBooking, effectiveStatus };
