'use strict';
// Discounts, coupons and loyalty (Blueprint §17). All amounts are computed on the server only.
// Order: best automatic discount -> coupon -> loyalty points (capped). Total never goes below zero.
const db = require('./db');
const settings = require('./settings');
const time = require('./time');
const { fail } = require('./util');

const amountOf = (d, base) => {
  let a = d.value_type === 'percent' ? Math.floor((base * Math.min(100, d.value)) / 100) : d.value;
  if (d.max_discount) a = Math.min(a, d.max_discount);
  return Math.max(0, Math.min(a, base));
};
const inDates = (d, date) => (!d.valid_from || date >= d.valid_from) && (!d.valid_to || date <= d.valid_to);

function autoDiscounts({ activity, subtotal, date, customerId }) {
  return db.get().prepare(`SELECT * FROM discounts WHERE active = 1 AND kind <> 'tournament'`).all()
    .filter((d) => inDates(d, date) && (!d.activity || d.activity === activity) && subtotal >= d.min_amount
      && (d.kind !== 'customer' || (customerId && d.customer_id === customerId)) && (d.kind !== 'loyalty_reward'));
}

function couponState(code, { activity, subtotal, date, customerId, guestMobile }) {
  const c = db.get().prepare('SELECT * FROM coupons WHERE code = ? COLLATE NOCASE').get(String(code || '').trim());
  if (!c || !c.active) return { error: 'This coupon code is not valid.' };
  if (!inDates(c, date)) return { error: 'This coupon is not valid for that date.' };
  if (c.activity && c.activity !== activity) return { error: 'This coupon does not apply to this facility.' };
  if (subtotal < c.min_amount) return { error: `This coupon needs a booking of at least ৳${c.min_amount}.` };
  const used = db.get().prepare(`SELECT COUNT(*) n FROM coupon_redemptions WHERE coupon_id = ? AND status = 'active'`).get(c.id).n;
  if (c.max_uses && used >= c.max_uses) return { error: 'This coupon has been fully used.' };
  const mine = customerId
    ? db.get().prepare(`SELECT COUNT(*) n FROM coupon_redemptions WHERE coupon_id = ? AND customer_id = ? AND status = 'active'`).get(c.id, customerId).n
    : db.get().prepare(`SELECT COUNT(*) n FROM coupon_redemptions WHERE coupon_id = ? AND guest_mobile = ? AND status = 'active'`).get(c.id, guestMobile || '').n;
  if (c.per_customer_limit && mine >= c.per_customer_limit) return { error: 'You have already used this coupon.' };
  return { coupon: c };
}

function balance(customerId) {
  return db.get().prepare('SELECT COALESCE(SUM(points),0) p FROM loyalty_transactions WHERE customer_id = ?').get(customerId).p;
}

/**
 * Price adjustments for a booking. Returns { lines, discount, coupon, coupon_error, points, points_amount, total }.
 * strict=true throws on an invalid coupon or points request (used when actually booking).
 */
function apply({ activity, subtotal, date, customerId = null, guestMobile = null, couponCode = null, points = 0, strict = false }) {
  const lines = [];
  let remaining = subtotal;
  const autos = autoDiscounts({ activity, subtotal, date, customerId });
  let best = null;
  for (const d of autos) { const a = amountOf(d, remaining); if (!best || a > best.a) best = { d, a }; }
  if (best && best.a > 0) { lines.push({ kind: best.d.kind, name: best.d.name, discount_id: best.d.id, amount: best.a }); remaining -= best.a; }

  let coupon = null, couponError = null;
  if (couponCode) {
    const st = couponState(couponCode, { activity, subtotal, date, customerId, guestMobile });
    if (st.error) { couponError = st.error; if (strict) fail(400, 'bad_coupon', st.error); }
    else {
      const a = amountOf(st.coupon, remaining);
      if (a > 0) { lines.push({ kind: 'coupon', name: `Coupon ${st.coupon.code}`, coupon_id: st.coupon.id, amount: a }); remaining -= a; coupon = st.coupon; }
    }
  }

  let usePoints = 0, pointsAmount = 0;
  const s = settings.getAll();
  points = Math.max(0, parseInt(points, 10) || 0);
  if (points > 0) {
    if (!customerId) { if (strict) fail(400, 'login_required', 'Log in to use loyalty points.'); }
    else if (!s.loyalty_enabled) { if (strict) fail(400, 'loyalty_off', 'Loyalty points are not available right now.'); }
    else {
      const bal = balance(customerId);
      if (points > bal) { if (strict) fail(400, 'not_enough_points', `You have ${bal} points.`); points = bal; }
      if (points < s.loyalty_min_redeem) { if (strict) fail(400, 'min_points', `Redeem at least ${s.loyalty_min_redeem} points.`); points = 0; }
      const cap = Math.floor((remaining * (s.loyalty_max_redeem_percent || 0)) / 100);
      const value = s.loyalty_point_value || 1;
      usePoints = Math.min(points, Math.floor(cap / value));
      pointsAmount = usePoints * value;
      if (pointsAmount > 0) { lines.push({ kind: 'loyalty', name: `${usePoints} loyalty points`, amount: pointsAmount }); remaining -= pointsAmount; }
    }
  }
  const discount = subtotal - remaining;
  return { lines, discount, coupon, coupon_error: couponError, points: usePoints, points_amount: pointsAmount, total: remaining };
}

// ------------------------------------------------------------ loyalty ledger
function loyaltyHistory(customerId, limit = 100) {
  return db.get().prepare('SELECT * FROM loyalty_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT ?').all(customerId, limit);
}
function addPoints(customerId, points, kind, { bookingId = null, note = null, staffId = null, expiresAt = null } = {}) {
  if (!points) return;
  db.get().prepare('INSERT INTO loyalty_transactions(customer_id, points, kind, booking_id, note, expires_at, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(customerId, points, kind, bookingId, note, expiresAt, staffId, db.now());
}

/** Earn points once per completed booking (unique index), based on money actually paid. */
function earnForBooking(b) {
  const s = settings.getAll();
  if (!s.loyalty_enabled || !b.customer_id || b.paid_amount <= 0) return 0;
  const pts = Math.floor((b.paid_amount / 100) * (s.loyalty_points_per_100 || 0));
  if (pts <= 0) return 0;
  const exists = db.get().prepare(`SELECT 1 FROM loyalty_transactions WHERE booking_id = ? AND kind = 'earn'`).get(b.id);
  if (exists) return 0;
  const exp = s.loyalty_expiry_days ? db.now() + s.loyalty_expiry_days * 86400 : null;
  addPoints(b.customer_id, pts, 'earn', { bookingId: b.id, note: `Booking ${b.reference}`, expiresAt: exp });
  db.get().prepare('UPDATE bookings SET loyalty_points_earned = ? WHERE id = ?').run(pts, b.id);
  require('./notify').loyalty(b.customer_id, pts, b);
  return pts;
}

/** Give back redeemed points when a booking is cancelled/rejected/expired before play; take back coupon use. */
function reverseForBooking(b) {
  if (b.loyalty_points_used > 0) {
    const done = db.get().prepare(`SELECT 1 FROM loyalty_transactions WHERE booking_id = ? AND kind = 'reverse'`).get(b.id);
    if (!done) addPoints(b.customer_id, b.loyalty_points_used, 'reverse', { bookingId: b.id, note: `Returned from ${b.reference}` });
  }
  db.get().prepare(`UPDATE coupon_redemptions SET status = 'reversed' WHERE booking_id = ? AND status = 'active'`).run(b.id);
}

/** Expire earned points past their expiry (FIFO approximation: expired earn rows minus later redemptions). */
function expirePoints() {
  const t = db.now();
  const rows = db.get().prepare(`SELECT id, customer_id, points FROM loyalty_transactions WHERE kind = 'earn' AND expires_at IS NOT NULL AND expires_at < ?
    AND NOT EXISTS (SELECT 1 FROM loyalty_transactions x WHERE x.kind = 'expire' AND x.note = 'earn#' || loyalty_transactions.id)`).all(t);
  for (const r of rows) {
    const bal = balance(r.customer_id);
    const take = Math.min(r.points, Math.max(0, bal));
    db.get().prepare('INSERT INTO loyalty_transactions(customer_id, points, kind, note, created_at) VALUES (?, ?, ?, ?, ?)').run(r.customer_id, -take, 'expire', 'earn#' + r.id, t);
  }
  return rows.length;
}

const todayStr = () => time.businessDate();

// Loyalty tiers (from the owner's AI Studio site): Bronze Member 0+, Silver Squad 250+, Gold Captain 500+ points.
const DEFAULT_TIERS = [{ code: 'bronze', name_en: 'Bronze Member', name_bn: 'ব্রোঞ্জ মেম্বার', min: 0 }, { code: 'silver', name_en: 'Silver Squad', name_bn: 'সিলভার স্কোয়াড', min: 250 }, { code: 'gold', name_en: 'Gold Captain', name_bn: 'গোল্ড ক্যাপ্টেন', min: 500 }];
function tiers() {
  const st = require('./settings');
  const t = st.get('loyalty_tiers');
  const list = (Array.isArray(t) && t.length ? t : DEFAULT_TIERS).map((x) => ({ ...x }));
  const silver = Number(st.get('loyalty_tier_silver_min')), gold = Number(st.get('loyalty_tier_gold_min'));
  for (const x of list) { if (x.code === 'silver' && silver > 0) x.min = silver; if (x.code === 'gold' && gold > 0) x.min = gold; }
  return list.sort((a, b) => a.min - b.min);
}
/** Tier for a points balance, with the next tier and how many points are still needed. */
function tierOf(points) {
  const list = tiers();
  let cur = list[0], next = null;
  for (let i = 0; i < list.length; i++) if (points >= list[i].min) { cur = list[i]; next = list[i + 1] || null; }
  return { ...cur, points, next: next ? { code: next.code, name_en: next.name_en, name_bn: next.name_bn, min: next.min, needed: Math.max(0, next.min - points) } : null,
    progress: next ? Math.min(100, Math.round(((points - cur.min) / Math.max(1, next.min - cur.min)) * 100)) : 100 };
}
module.exports = { tiers, tierOf, apply, couponState, balance, loyaltyHistory, addPoints, earnForBooking, reverseForBooking, expirePoints, amountOf, todayStr };
