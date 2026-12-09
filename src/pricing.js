'use strict';
// Server-side pricing engine. The browser never sends a price; it only asks for a quote.
const db = require('./db');
const time = require('./time');
const settings = require('./settings');

function loadRules(activity) {
  return db.get().prepare('SELECT * FROM pricing_rules WHERE activity = ? AND active = 1 ORDER BY priority DESC, id DESC').all(activity);
}

function loadHolidays(fromDate, toDate) {
  return new Set(db.get().prepare('SELECT date FROM holidays WHERE date BETWEEN ? AND ?').all(fromDate, toDate).map((r) => r.date));
}

function ruleMatches(rule, p, holidays, unitIds) {
  if (rule.unit_id && !(unitIds || []).includes(rule.unit_id)) return false;
  if (rule.valid_from && p.date < rule.valid_from) return false;
  if (rule.valid_to && p.date > rule.valid_to) return false;
  if (!(rule.days_mask & (1 << p.dow))) return false;
  if (rule.holiday_only && !holidays.has(p.date)) return false;
  const m = p.minute;
  if (rule.start_minute <= rule.end_minute) return m >= rule.start_minute && m < rule.end_minute;
  return m >= rule.start_minute || m < rule.end_minute; // wraps midnight
}

/** Pick the applicable rule for one minute: highest priority, then newest. */
function ruleAt(rules, epoch, holidays, unitIds) {
  const p = time.parts(epoch);
  for (const r of rules) if (ruleMatches(r, p, holidays, unitIds)) return r;
  return null;
}

/** The advance rule that applies to a sport: its own fixed amount (e.g. Football ৳500) or the general rule.
 *  v8.20: the ONE source for both the charge (advanceFor) and every public display (activity list → NX7.advanceText). */
function advanceRule(activityCode = null, s = settings.getAll()) {
  if (activityCode) {
    const a = db.get().prepare('SELECT advance_amount FROM activities WHERE code = ?').get(String(activityCode));
    if (a && a.advance_amount != null) return { type: 'fixed', value: Math.max(0, a.advance_amount), source: 'activity' };
  }
  if (s.advance_type === 'fixed') return { type: 'fixed', value: Math.max(0, parseInt(s.advance_value, 10) || 0), source: 'general' };
  return { type: 'percent', value: Math.min(100, Math.max(0, Number(s.advance_value) || 0)), source: 'general' };
}

/** Advance to pay now (never more than the total). */
function advanceFor(total, s = settings.getAll(), activityCode = null) {
  if (total <= 0) return 0;
  const r = advanceRule(activityCode, s);
  return r.type === 'fixed' ? Math.min(total, r.value) : Math.min(total, Math.ceil((total * r.value) / 100));
}

/**
 * Price an interval. Splits into segments wherever the applicable rule changes
 * (e.g. a booking that crosses into the peak window).
 * Returns { price_set:false } if any minute has no rule.
 */
function quote({ activity, startAt, endAt, unitIds = [], quantity = 1, chargePerPerson = false, rules, holidays }) {
  rules = rules || loadRules(activity);
  holidays = holidays || loadHolidays(time.parts(startAt).date, time.parts(endAt).date);
  const segs = [];
  for (let t = startAt; t < endAt; t += 60) {
    const r = ruleAt(rules, t, holidays, unitIds);
    if (!r) return { price_set: false, activity };
    const last = segs[segs.length - 1];
    if (last && last.rule_id === r.id) { last.end_at = t + 60; last.minutes += 1; }
    else segs.push({ rule_id: r.id, label: r.label, rate_per_hour: r.rate_per_hour, start_at: t, end_at: t + 60, minutes: 1 });
  }
  const mult = chargePerPerson ? quantity : 1;
  let subtotal = 0;
  for (const s of segs) {
    // Integer taka: rate * minutes / 60, rounded up per segment (whole-hour slots are exact).
    s.amount = Math.ceil((s.rate_per_hour * s.minutes * mult) / 60);
    s.from = time.fmtTime(s.start_at);
    s.to = time.fmtTime(s.end_at);
    subtotal += s.amount;
  }
  const discount = 0; // Discounts & promotions arrive in build step 11.
  const total = subtotal - discount;
  const st = settings.getAll();
  const advance = advanceFor(total, st, activity);
  return {
    price_set: true,
    currency: 'BDT',
    activity,
    start_at: startAt,
    end_at: endAt,
    quantity,
    charge_per_person: chargePerPerson,
    segments: segs,
    subtotal,
    discount,
    total,
    advance,
    due_after_advance: total - advance,
    advance_rule: advanceRule(activity, st),
    computed_at: db.now(),
  };
}

/** Rate summary for public pages: normal and peak hourly rates + peak windows. */
function rateCard(activity) {
  const rules = loadRules(activity);
  if (!rules.length) return { price_set: false };
  const normal = rules.filter((r) => r.label === 'normal' && !r.holiday_only).sort((a, b) => a.rate_per_hour - b.rate_per_hour)[0];
  const peaks = rules.filter((r) => r.label === 'peak');
  const holiday = rules.filter((r) => r.holiday_only || r.label === 'holiday');
  const fmtM = (m) => time.fmtTime(time.toEpoch('2026-01-01', m));
  return {
    price_set: true,
    normal: normal ? normal.rate_per_hour : null,
    peak: peaks.length ? Math.max(...peaks.map((r) => r.rate_per_hour)) : null,
    from: Math.min(...rules.map((r) => r.rate_per_hour)),
    peak_windows: peaks.map((r) => ({ from: fmtM(r.start_minute), to: fmtM(r.end_minute), days_mask: r.days_mask, rate: r.rate_per_hour })),
    has_holiday_rules: holiday.length > 0,
    has_day_rules: rules.some((r) => r.days_mask !== 127),
  };
}

/** Does this date have rules that differ from an ordinary day (weekend/holiday)? */
function isSpecialDay(activity, dateStr, rules, holidays) {
  rules = rules || loadRules(activity);
  const p = time.parts(time.toEpoch(dateStr, 0));
  if (holidays.has(dateStr) && rules.some((r) => r.holiday_only)) return true;
  return rules.some((r) => r.days_mask !== 127 && (r.days_mask & (1 << p.dow)) && !r.holiday_only);
}

module.exports = { loadRules, loadHolidays, quote, rateCard, advanceFor, advanceRule, isSpecialDay, ruleAt };
