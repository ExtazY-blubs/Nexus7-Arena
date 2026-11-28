'use strict';
// Real reviews only: one per completed booking, by the booking's own customer.
// The average and count are shown publicly only once there are at least `reviews_min_count` visible reviews.
const db = require('./db');
const audit = require('./audit');
const settings = require('./settings');
const bookings = require('./bookings');
const { fail, int, str } = require('./util');

const byBooking = (bookingId) => db.get().prepare('SELECT * FROM reviews WHERE booking_id = ?').get(bookingId);

function create(customer, input, ip) {
  const rating = int(input.rating);
  if (!rating || rating < 1 || rating > 5) fail(400, 'validation', 'Choose 1 to 5 stars.', { fields: { rating: 'Choose 1 to 5 stars.' } });
  const comment = str(input.comment, 600) || null;
  return db.immediate(() => {
    const b = bookings.byRef(input.reference);
    // Not found and not yours look the same, so nobody can probe other customers' bookings.
    if (!b || b.customer_id !== customer.id) fail(404, 'not_found', 'Booking not found.');
    if (b.booking_status !== 'completed') fail(409, 'not_completed', 'You can review a booking after it is marked completed.');
    if (byBooking(b.id)) fail(409, 'already_reviewed', 'You have already reviewed this booking.');
    const t = db.now();
    const id = db.get().prepare(`INSERT INTO reviews(booking_id, customer_id, activity, rating, comment, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'visible', ?, ?)`).run(b.id, customer.id, b.activity, rating, comment, t, t).lastInsertRowid;
    audit.log({ type: 'customer', id: customer.id }, 'review.create', 'review', id, null, { booking: b.reference, rating }, null, ip);
    return db.get().prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  });
}

function setStatus(id, status, { staff, reason, ip }) {
  if (!['visible', 'hidden'].includes(status)) fail(400, 'bad_status', 'Unknown status.');
  if (status === 'hidden' && !String(reason || '').trim()) fail(400, 'reason_required', 'Please give a reason for hiding this review.');
  return db.immediate(() => {
    const r = db.get().prepare('SELECT * FROM reviews WHERE id = ?').get(int(id));
    if (!r) fail(404, 'not_found', 'Review not found.');
    db.get().prepare('UPDATE reviews SET status = ?, status_reason = ?, moderated_by = ?, moderated_at = ?, updated_at = ? WHERE id = ?')
      .run(status, reason || null, staff.id, db.now(), db.now(), r.id);
    audit.log({ type: 'staff', id: staff.id }, `review.${status === 'hidden' ? 'hide' : 'show'}`, 'review', r.id, { status: r.status }, { status }, reason || null, ip);
    return db.get().prepare('SELECT * FROM reviews WHERE id = ?').get(r.id);
  });
}

/** Public summary. Below the threshold: no average, no count, no review text, just "new". */
function publicSummary() {
  const min = settings.get('reviews_min_count');
  const s = db.get().prepare(`SELECT COUNT(*) c, AVG(rating) a FROM reviews WHERE status = 'visible'`).get();
  if (s.c < min) return { enough: false, min_count: min, count: null, average: null, items: [] };
  const items = db.get().prepare(`SELECT r.rating, r.comment, r.activity, r.created_at, c.full_name FROM reviews r JOIN customers c ON c.id = r.customer_id
    WHERE r.status = 'visible' ORDER BY r.created_at DESC LIMIT 12`).all()
    .map((r) => {
      // First name + initial only.
      const parts = String(r.full_name).trim().split(/\s+/);
      return { rating: r.rating, comment: r.comment, activity: r.activity, created_at: r.created_at, name: parts[0] + (parts[1] ? ' ' + parts[1][0] + '.' : '') };
    });
  return { enough: true, min_count: min, count: s.c, average: Math.round(s.a * 10) / 10, items };
}

module.exports = { create, setStatus, publicSummary, byBooking };
