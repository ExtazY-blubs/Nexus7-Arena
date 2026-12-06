'use strict';
// Notifications (Blueprint §23). In-app notifications always work. Automated messages (confirmation, reminder,
// thank-you, due reminder) are also handed to messaging.send(), which records them as 'not_configured' until an
// SMS/email provider is connected. Nothing here claims an SMS or email was delivered.
const db = require('./db');
const { VENUE } = require('../public/assets/js/venue.js');
const settings = require('./settings');

const bk = (fn) => fn;
const T = {
  booking_received: ['Booking received', 'বুকিং গ্রহণ করা হয়েছে', bk((b) => [`${b.reference} is on a temporary hold. Pay the advance to keep the slot.`, `${b.reference} সাময়িক হোল্ডে আছে। স্লট রাখতে অগ্রিম পরিশোধ করুন।`])],
  booking_approved: ['Booking approved', 'বুকিং অনুমোদিত', bk((b) => [`${b.reference} is confirmed. Your voucher is ready.`, `${b.reference} নিশ্চিত হয়েছে। আপনার ভাউচার প্রস্তুত।`])],
  booking_rejected: ['Booking rejected', 'বুকিং প্রত্যাখ্যাত', bk((b) => [`${b.reference} was rejected.${b.status_reason ? ' Reason: ' + b.status_reason : ''}`, `${b.reference} প্রত্যাখ্যান করা হয়েছে।${b.status_reason ? ' কারণ: ' + b.status_reason : ''}`])],
  booking_on_hold: ['Booking on hold', 'বুকিং হোল্ডে', bk((b) => [`${b.reference} is on hold.${b.status_reason ? ' ' + b.status_reason : ''}`, `${b.reference} হোল্ডে রাখা হয়েছে।`])],
  booking_cancelled: ['Booking cancelled', 'বুকিং বাতিল', bk((b) => [`${b.reference} was cancelled.`, `${b.reference} বাতিল করা হয়েছে।`])],
  booking_expired: ['Booking expired', 'বুকিংয়ের মেয়াদ শেষ', bk((b) => [`${b.reference} expired because no payment was submitted within the hold time.`, `সময়মতো পেমেন্ট না দেওয়ায় ${b.reference} এর মেয়াদ শেষ হয়েছে।`])],
  booking_no_show: ['Marked as no-show', 'নো-শো হিসেবে চিহ্নিত', bk((b) => [`${b.reference} was marked as a no-show.`, `${b.reference} নো-শো হিসেবে চিহ্নিত হয়েছে।`])],
  booking_rescheduled: ['Booking rescheduled', 'বুকিংয়ের সময় পরিবর্তন', bk((b) => [`${b.reference} has a new time.`, `${b.reference} এর সময় পরিবর্তন হয়েছে।`])],
  payment_submitted: ['Payment submitted', 'পেমেন্ট জমা হয়েছে', bk((b) => [`We received your payment details for ${b.reference}. Staff will verify them.`, `${b.reference} এর পেমেন্ট তথ্য পেয়েছি। স্টাফ যাচাই করবেন।`])],
  payment_verified: ['Payment received', 'পেমেন্ট গৃহীত', bk((b) => [`Your payment for ${b.reference} was verified.`, `${b.reference} এর পেমেন্ট যাচাই হয়েছে।`])],
  payment_rejected: ['Payment rejected', 'পেমেন্ট প্রত্যাখ্যাত', bk((b) => [`A payment for ${b.reference} could not be verified.`, `${b.reference} এর একটি পেমেন্ট যাচাই করা যায়নি।`])],
  voucher_generated: ['Voucher generated', 'ভাউচার তৈরি হয়েছে', bk((b) => [`Your voucher for ${b.reference} is ready to download.`, `${b.reference} এর ভাউচার ডাউনলোডের জন্য প্রস্তুত।`])],
  booking_reminder: ['Starting soon', 'শীঘ্রই শুরু', bk((b) => [`${b.reference} starts in about 30 minutes. See you soon! ${VENUE.name}, ${VENUE.plusCode}: ${VENUE.google.place}`, `${b.reference} প্রায় ৩০ মিনিটের মধ্যে শুরু। দেখা হবে! ${VENUE.name}, ${VENUE.plusCode}: ${VENUE.google.place}`])],
  booking_thanks: ['Thanks for playing', 'খেলার জন্য ধন্যবাদ', bk((b) => [`Thanks for playing at Nexus7 (${b.reference}). We hope to see you again.`, `Nexus7-এ খেলার জন্য ধন্যবাদ (${b.reference})। আবার দেখা হবে।`])],
  due_reminder: ['Payment due', 'বকেয়া পেমেন্ট', bk((b) => [`৳${b.due_amount} is still due for ${b.reference}.`, `${b.reference} এর ৳${b.due_amount} বকেয়া আছে।`])],
  refund_update: ['Refund update', 'রিফান্ড আপডেট', bk((b) => [`There is an update on the refund for ${b.reference}.`, `${b.reference} এর রিফান্ডে আপডেট আছে।`])],
};

const STAFF_T = {
  booking_received: ['New booking', 'নতুন বুকিং', (b) => [`${b.reference} needs review.`, `${b.reference} পর্যালোচনা প্রয়োজন।`]],
  guest_booking_received: ['New guest booking', 'নতুন গেস্ট বুকিং', (b) => [`Guest booking ${b.reference} needs review.`, `গেস্ট বুকিং ${b.reference} পর্যালোচনা প্রয়োজন।`]],
  payment_submitted: ['Payment verification required', 'পেমেন্ট যাচাই প্রয়োজন', (b) => [`A payment for ${b.reference} is waiting for verification.`, `${b.reference} এর পেমেন্ট যাচাইয়ের অপেক্ষায়।`]],
  cancellation_request: ['Cancellation', 'বাতিল', (b) => [`${b.reference} was cancelled by the customer.`, `${b.reference} কাস্টমার বাতিল করেছেন।`]],
  refund_request: ['Refund request', 'রিফান্ড অনুরোধ', (b) => [`A refund for ${b.reference} needs approval.`, `${b.reference} এর রিফান্ড অনুমোদন প্রয়োজন।`]],
};

function enabled(event) {
  const map = settings.get('notify_events') || {};
  return map[event] !== false;
}

function insert(recipientType, recipientId, event, titleEn, titleBn, bodyEn, bodyBn, link, { bookingId = null, tournamentId = null, tag = null } = {}) {
  // v8.3: payment notifications are never duplicated — the same message to the same person within 60 seconds is dropped
  // (double taps, retried requests, repeated staff clicks). Decisions are also idempotent in src/payments.js.
  if (/^payment_/.test(event) && db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_type = ? AND recipient_id IS ? AND event = ? AND booking_id IS ? AND body_en IS ? AND created_at >= ? LIMIT 1`)
    .get(recipientType, recipientId, event, bookingId, bodyEn, db.now() - 60)) return;
  db.get().prepare(`INSERT INTO notifications(recipient_type, recipient_id, event, title_en, title_bn, body_en, body_bn, link, booking_id, tournament_id, channel, delivery_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_app', 'delivered', ?)`).run(recipientType, recipientId, event, titleEn, titleBn, bodyEn, bodyBn, link, bookingId, tournamentId, db.now());
  if (recipientType === 'customer') {
    try { require('./realtime').toCustomer(recipientId, 'notification:new', { event, title_en: titleEn, title_bn: titleBn, body_en: bodyEn, body_bn: bodyBn, link }); } catch { /* realtime is optional */ }
    // Phones and computers that allowed notifications get it even when the site is closed (game reminders etc.).
    try {
      const bn = db.get().prepare('SELECT language FROM customers WHERE id = ?').get(recipientId)?.language === 'bn';
      require('./push').toCustomer(recipientId, { title: bn ? titleBn || titleEn : titleEn, body: bn ? bodyBn || bodyEn : bodyEn, url: link || '/account/#/notifications', tag: tag || (event === 'chat_message' ? 'chat-' + link : event + (bookingId ? '-' + bookingId : '')) });
    } catch { /* push is optional */ }
  }
}

// Automated messages that also go out by SMS (Blueprint §23 "Automated Messages").
const SMS_EVENTS = new Set(['booking_approved', 'booking_reminder', 'booking_thanks', 'due_reminder']);

/** Notify the booking's customer; guests get the SMS copy only (they have no in-app inbox). */
function customer(event, booking) {
  if (!T[event] || !enabled(event)) return;
  const [te, tb, body] = T[event];
  const [be, bb] = body(booking);
  if (booking.customer_id) insert('customer', booking.customer_id, event, te, tb, be, bb, `/account/#/bookings/${booking.reference}`, { bookingId: booking.id });
  if (SMS_EVENTS.has(event)) {
    const mobile = booking.customer_id ? db.get().prepare('SELECT mobile FROM customers WHERE id = ?').get(booking.customer_id)?.mobile : booking.guest_mobile;
    const messaging = require('./messaging');
    const text = `${settings.get('business_name') || 'Nexus7'}: ${be}`;
    const st = messaging.providerStatus();
    const email = booking.customer_id ? db.get().prepare('SELECT email FROM customers WHERE id = ?').get(booking.customer_id)?.email : booking.guest_email;
    // Gmail first (free); SMS only while the SIM SMS module is switched on.
    if (st.email.configured && email) messaging.send('email', email, text, { subject: te, purpose: event });
    else if (st.sms.module_enabled && mobile) messaging.send('sms', mobile, text, { purpose: event });
  }
}

function staff(event, booking) {
  if (!STAFF_T[event] || !enabled('staff_' + event)) return;
  const [te, tb, body] = STAFF_T[event];
  const [be, bb] = body(booking);
  insert('staff_all', null, event, te, tb, be, bb, `/admin/#/bookings/${booking.id}`, { bookingId: booking.id });
}

/** Free-form staff alert (low stock, new sale, tournament registration, system). */
function staffAlert(event, titleEn, bodyEn, link) {
  if (!enabled('staff_' + event)) return;
  insert('staff_all', null, event, titleEn, titleEn, bodyEn, bodyEn, link);
}

/** Free-form customer notification (tournament updates, loyalty, broadcasts). */
function toCustomer(customerId, event, titleEn, titleBn, bodyEn, bodyBn, link, extra) {
  if (!enabled(event)) return;
  insert('customer', customerId, event, titleEn, titleBn || titleEn, bodyEn, bodyBn || bodyEn, link, extra);
}

function loyalty(customerId, points, b) {
  toCustomer(customerId, 'loyalty_update', 'Loyalty points earned', 'লয়্যালটি পয়েন্ট অর্জন',
    `You earned ${points} points for ${b.reference}.`, `${b.reference} এর জন্য আপনি ${points} পয়েন্ট পেয়েছেন।`, '/account/#/loyalty');
}

/**
 * Scheduler: 30-minute reminders, thank-you after play, due reminders (once). Idempotent via timestamps.
 */
function runAutomations(nowSec = db.now()) {
  const d = db.get();
  const before = (settings.get('reminder_minutes_before') || 30) * 60;
  for (const b of d.prepare(`SELECT * FROM bookings WHERE booking_status = 'approved' AND reminder_sent_at IS NULL AND start_at > ? AND start_at <= ?`).all(nowSec, nowSec + before)) {
    d.prepare('UPDATE bookings SET reminder_sent_at = ? WHERE id = ?').run(nowSec, b.id);
    customer('booking_reminder', b);
    if (b.due_amount > 0) customer('due_reminder', b);
    // Friends in the match team get the same 30-minute reminder.
    if (enabled('booking_reminder')) {
      const [te, tb, body] = T.booking_reminder; const [be, bb] = body(b);
      for (const m of d.prepare('SELECT customer_id FROM booking_team_members WHERE booking_id = ?').all(b.id)) insert('customer', m.customer_id, 'booking_reminder', te, tb, be, bb, `/booking.html?ref=${b.reference}`, { bookingId: b.id });
    }
  }
  for (const b of d.prepare(`SELECT * FROM bookings WHERE booking_status IN ('approved','completed') AND thanks_sent_at IS NULL AND end_at <= ? AND end_at > ?`).all(nowSec, nowSec - 6 * 3600)) {
    d.prepare('UPDATE bookings SET thanks_sent_at = ? WHERE id = ?').run(nowSec, b.id);
    customer('booking_thanks', b);
  }
}

const EVENTS = {
  customer: Object.keys(T).concat(['tournament_update', 'loyalty_update', 'community_update', 'broadcast', 'slot_freed']),
  staff: Object.keys(STAFF_T).concat(['low_stock', 'new_sale', 'tournament_registration', 'system', 'agent_request']).map((e) => 'staff_' + e),
};

module.exports = { customer, staff, staffAlert, toCustomer, loyalty, runAutomations, EVENTS, enabled };
