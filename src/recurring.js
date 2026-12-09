'use strict';
// Recurring bookings (Blueprint §10). A series is one record; every occurrence is a normal booking row with its
// own reservation (the one conflict mechanism), so conflicts and per-slot refunds (72-hour rule) work per occurrence.
// Advance: at least the price of N slots (setting recurring_min_advance_slots, default 3); staff may raise it.
const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const pricing = require('./pricing');
const R = require('./reservations');
const bookings = require('./bookings');
const audit = require('./audit');
const notify = require('./notify');
const { fail, int, str, makeId } = require('./util');

const PATTERNS = ['daily', 'weekly', 'every_15_days', 'monthly', 'custom'];
const byId = (id) => db.get().prepare('SELECT * FROM recurring_bookings WHERE id = ?').get(id);
const byCode = (c) => db.get().prepare('SELECT * FROM recurring_bookings WHERE code = ?').get(String(c || '').toUpperCase());

const maxOcc = () => Math.max(110, settings.get('recurring_max_occurrences') || 0); // v8.2: 12 months × 2 days = 104
const bnN = (x) => String(x).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);

/**
 * v8.2 Month plan: { months: 1…12, weekdays_mask with 1 or 2 days } → weekly pattern from start_date for that many
 * months (end = same day N months later, minus one day).
 */
function applyPlan(input) {
  if (input.months == null || input.months === '') return input;
  const months = int(input.months);
  if (!(months >= 1 && months <= 12)) fail(400, 'bad_months', 'Choose 1 to 12 months.');
  const mask = int(input.weekdays_mask) || 0;
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d)).length;
  if (days < 1 || days > 2) fail(400, 'bad_days', 'Pick 1 or 2 days of the week.');
  if (!time.isValidDate(input.start_date)) fail(400, 'bad_dates', 'Choose a valid start date.');
  const [y, m, d] = input.start_date.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1 + months, d)); // JS rolls 31 Jan + 1 month to 3 Mar; clamp to the month's last day
  if (end.getUTCDate() !== d) end.setUTCDate(0);
  return { ...input, pattern: 'weekly', months, end_date: time.addDays(end.toISOString().slice(0, 10), -1) };
}

function datesFor({ pattern, start_date, end_date, weekdays_mask, custom_dates }) {
  const max = maxOcc();
  if (!PATTERNS.includes(pattern)) fail(400, 'bad_pattern', 'Choose how often it repeats.');
  if (pattern === 'custom') {
    const list = [...new Set((Array.isArray(custom_dates) ? custom_dates : []).map(String))].filter(time.isValidDate).sort();
    if (!list.length) fail(400, 'bad_dates', 'Pick at least one date.');
    if (list.length > max) fail(400, 'too_many', `At most ${max} dates.`);
    return list;
  }
  if (!time.isValidDate(start_date) || !time.isValidDate(end_date) || end_date < start_date) fail(400, 'bad_dates', 'Choose a valid start and end date.');
  const out = [];
  if (pattern === 'monthly') {
    const [y, m, d] = start_date.split('-').map(Number);
    for (let i = 0; out.length <= max; i++) {
      const dt = new Date(Date.UTC(y, m - 1 + i, d));
      if (dt.getUTCDate() !== d) continue; // skip months without that day (e.g. 31st)
      const s = dt.toISOString().slice(0, 10);
      if (s > end_date) break;
      out.push(s);
      if (i > 400) break;
    }
  } else {
    const step = pattern === 'every_15_days' ? 15 : 1;
    const mask = pattern === 'weekly' ? (int(weekdays_mask) || (1 << time.parts(time.toEpoch(start_date, 720)).dow)) : 127;
    for (let s = start_date; s <= end_date && out.length <= max; s = time.addDays(s, step)) {
      if (pattern === 'weekly' && !(mask & (1 << time.parts(time.toEpoch(s, 720)).dow))) continue;
      out.push(s);
    }
  }
  if (!out.length) fail(400, 'no_dates', 'That pattern gives no dates in the chosen range.');
  if (out.length > max) fail(400, 'too_many', `At most ${max} occurrences per series. Shorten the range.`);
  return out;
}

/**
 * Occurrences (date + start time). v6.3 "Custom days": week_slots = { dow: [start minutes…] } (0 = Sunday … 6 = Saturday)
 * between start_date and end_date — any number of days per week and several slots on the same day. Slots on one day
 * may not overlap each other (start times at least one session apart).
 */
function occurrencesFor(input) {
  const sm = int(input.start_minute), dur = int(input.duration_minutes);
  const ws = input.week_slots && typeof input.week_slots === 'object' && !Array.isArray(input.week_slots) ? input.week_slots : null;
  if (input.pattern !== 'custom' || !ws) return datesFor(input).map((date) => ({ date, start_minute: sm }));
  const { start_date, end_date } = input;
  if (!time.isValidDate(start_date) || !time.isValidDate(end_date) || end_date < start_date) fail(400, 'bad_dates', 'Choose a valid start and end date.');
  if (!dur || dur < 15) fail(400, 'bad_duration', 'Choose how long each session is.');
  const days = {};
  for (const [k, v] of Object.entries(ws)) {
    const dow = int(k);
    if (!(dow >= 0 && dow <= 6) || !Array.isArray(v)) continue;
    const mins = [...new Set(v.map(int).filter((m) => Number.isInteger(m) && m >= 0 && m < 48 * 60))].sort((a, b) => a - b);
    for (let i = 1; i < mins.length; i++) if (mins[i] < mins[i - 1] + dur) fail(400, 'slots_overlap', 'Two times on the same day overlap. Pick times at least one session apart.');
    if (mins.length) days[dow] = mins;
  }
  if (!Object.keys(days).length) fail(400, 'bad_dates', 'Pick at least one day and one time.');
  const max = Math.max(200, maxOcc());
  const out = [];
  for (let d = start_date; d <= end_date; d = time.addDays(d, 1)) {
    const dow = time.parts(time.toEpoch(d, 720)).dow;
    for (const m of days[dow] || []) out.push({ date: d, start_minute: m });
    if (out.length > max) fail(400, 'too_many', `At most ${max} sessions per request. Shorten the date range.`);
  }
  if (!out.length) fail(400, 'no_dates', 'Those days do not fall in the chosen dates.');
  return out;
}

/** Read-only plan: every date with free/conflict state and price; totals and minimum advance. */
function preview(input0, { isStaff = false } = {}) {
  const input = applyPlan(input0);
  const activity = bookings.getActivity(str(input.activity, 40));
  if (!activity || !activity.active) fail(400, 'bad_activity', 'Choose an available facility.');
  if (!settings.get('recurring_enabled')) fail(409, 'recurring_off', 'Recurring booking is turned off.');
  const occ = occurrencesFor(input);
  const dur = int(input.duration_minutes);
  const unitCode = activity.unit_mode === 'one_unit' && input.unit_code ? String(input.unit_code) : null;
  const quantity = activity.unit_mode === 'capacity' ? Math.max(1, int(input.quantity) || 1) : 1;
  const rows = occ.map(({ date, start_minute: sm }) => {
    try {
      const iv = bookings.resolveInterval(activity, { date, start_minute: sm, duration_minutes: dur }, { isStaff: true });
      if (iv.startAt < db.now()) return { date, ok: false, reason: 'In the past' };
      const units = R.chooseUnits(activity, iv.startAt, iv.endAt, { unitCode, quantity });
      for (const u of units) if (R.freeCapacity(u.unit, iv.startAt, iv.endAt) < u.quantity) return { date, ok: false, reason: 'Already booked' };
      const q = pricing.quote({ activity: activity.code, startAt: iv.startAt, endAt: iv.endAt, unitIds: units.map((u) => u.unit_id), quantity, chargePerPerson: bookings.chargePerPerson(activity) });
      if (!q.price_set) return { date, ok: false, reason: 'Price not set' };
      return { date, start_minute: sm, ok: true, start_at: iv.startAt, end_at: iv.endAt, price: q.subtotal, label: time.fmtDate(iv.startAt), time_label: `${time.fmtTime(iv.startAt)} – ${time.fmtTime(iv.endAt)}` };
    } catch (e) { return { date, start_minute: sm, ok: false, reason: e.message }; }
  });
  const ok = rows.filter((r) => r.ok);
  const total = ok.reduce((a, r) => a + r.price, 0);
  const n = settings.get('recurring_min_advance_slots') || 3;
  const minAdvance = Math.min(total, ok.slice(0, n).reduce((a, r) => a + r.price, 0));
  return { activity: activity.code, months: input.months || null, start_date: input.start_date, end_date: input.end_date, weekdays_mask: int(input.weekdays_mask) || null, rows, occurrences: ok.length, skipped: rows.length - ok.length, total, min_advance: minAdvance, min_advance_slots: n, quantity, unit_code: unitCode };
}

function create(input0, { customerId, actor, ip, staffId = null, isSample = false }) {
  const input = applyPlan(input0);
  const pv = preview(input);
  if (!pv.occurrences) fail(409, 'no_free_dates', 'None of those dates are free. Try another time or pattern.');
  return db.immediate(() => {
    const t = db.now();
    const first = pv.rows.find((r) => r.ok).date;
    const code = makeId('REC', first);
    const ok = pv.rows.filter((r) => r.ok);
    const sid = Number(db.get().prepare(`INSERT INTO recurring_bookings(code, customer_id, activity, unit_code, pattern, weekdays_mask, custom_dates, start_date, end_date,
        start_minute, duration_minutes, occurrences, skipped_dates, total_amount, advance_amount, status, payment_status, note, is_sample, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, ?)`).run(
      code, customerId, pv.activity, pv.unit_code, input.pattern, int(input.weekdays_mask) || null,
      input.pattern === 'custom' ? JSON.stringify(input.week_slots ? ok.map((r) => ({ date: r.date, start_minute: r.start_minute })) : ok.map((r) => r.date)) : null,
      ok[0].date, ok[ok.length - 1].date, ok[0].start_minute, int(input.duration_minutes), ok.length,
      JSON.stringify(pv.rows.filter((r) => !r.ok).map((r) => ({ date: r.date, reason: r.reason }))), 0, pv.min_advance, str(input.note, 300) || null, isSample ? 1 : 0, t, t).lastInsertRowid);
    let total = 0;
    for (const r of ok) {
      const b = bookings.create({ activity: pv.activity, date: r.date, start_minute: r.start_minute, duration_minutes: input.duration_minutes, unit_code: pv.unit_code, quantity: pv.quantity },
        { customerId, source: 'recurring', recurringId: sid, isStaff: true, staffId, actor, ip, isSample });
      total += b.total_amount;
    }
    db.get().prepare('UPDATE recurring_bookings SET total_amount = ?, advance_amount = MIN(advance_amount, ?) WHERE id = ?').run(total, total, sid);
    audit.log(actor, 'recurring.create', 'recurring', sid, null, { code, occurrences: ok.length, total }, null, ip);
    notify.staffAlert('booking_received', 'New recurring booking', `${code}: ${ok.length} sessions, ৳${total}`, '/admin/#/recurring/' + sid);
    // v8.2 ONE grouped notification for the whole series (never one per date).
    const from = time.fmtYmd(ok[0].date), to = time.fmtYmd(ok[ok.length - 1].date);
    notify.toCustomer(customerId, 'booking_received', 'Recurring booking received', 'নিয়মিত বুকিং গৃহীত হয়েছে',
      `${code}: ${ok.length} sessions, ${from} – ${to}. Total ৳${total}. Pay the advance ৳${Math.min(pv.min_advance, total)} to get it approved. One master voucher covers every date.`,
      `${code}: ${bnN(ok.length)}টি সেশন, ${bnN(from)} – ${bnN(to)}। মোট ৳${bnN(total)}। অনুমোদনের জন্য অগ্রিম ৳${bnN(Math.min(pv.min_advance, total))} পরিশোধ করুন। সব তারিখের জন্য একটি মাস্টার ভাউচার।`,
      '/account/#/recurring');
    recalc(sid);
    return byId(sid);
  });
}

/** Series ledger -> series status; payments are allocated to occurrences earliest-first. */
function recalc(seriesId) {
  const d = db.get();
  const s = byId(seriesId);
  const sums = d.prepare(`SELECT COALESCE(SUM(CASE WHEN status='verified' THEN amount END),0) v, COALESCE(SUM(CASE WHEN status='pending_verification' THEN amount END),0) p,
    COUNT(CASE WHEN status='rejected' THEN 1 END) r FROM payments WHERE recurring_id = ?`).get(seriesId);
  const refunded = d.prepare(`SELECT COALESCE(SUM(r.amount),0) s FROM refunds r JOIN bookings b ON b.id = r.booking_id WHERE b.recurring_id = ? AND r.status IN ('approved','paid')`).get(seriesId).s;
  const paid = sums.v - refunded;
  const liveTotal = d.prepare(`SELECT COALESCE(SUM(total_amount),0) s FROM bookings WHERE recurring_id = ? AND booking_status NOT IN ('cancelled','rejected','expired')`).get(seriesId).s;
  let status = 'unpaid';
  if (refunded > 0) status = paid <= 0 ? 'refunded' : 'partially_refunded';
  else if (sums.p > 0) status = 'pending_verification';
  else if (paid >= liveTotal && liveTotal > 0) status = 'paid';
  else if (paid > 0) status = 'partially_paid';
  else if (sums.r > 0) status = 'rejected';
  d.prepare('UPDATE recurring_bookings SET paid_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(paid, status, db.now(), seriesId);
  let left = sums.v;
  for (const occ of d.prepare('SELECT id, total_amount, booking_status FROM bookings WHERE recurring_id = ? ORDER BY start_at').all(seriesId)) {
    const share = Math.min(left, occ.total_amount); left -= share;
    const ref = d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE booking_id = ? AND status IN ('approved','paid')`).get(occ.id).s;
    const net = share - ref;
    d.prepare('UPDATE bookings SET paid_amount = ?, due_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?')
      .run(net, ['cancelled', 'rejected', 'expired'].includes(occ.booking_status) ? 0 : Math.max(0, occ.total_amount - share), ref > 0 ? (net <= 0 ? 'refunded' : 'partially_refunded') : 'covered_by_series', db.now(), occ.id);
  }
  return byId(seriesId);
}

function occurrences(seriesId) {
  return db.get().prepare('SELECT * FROM bookings WHERE recurring_id = ? ORDER BY start_at').all(seriesId);
}

function decide(seriesId, action, { staff, reason, ip }) {
  const s = byId(seriesId);
  if (!s) fail(404, 'not_found', 'Series not found.');
  const actor = { type: 'staff', id: staff.id };
  if (action === 'approve') {
    if (s.status !== 'pending') fail(409, 'bad_state', 'Only a pending series can be approved.');
    if (s.paid_amount < s.advance_amount) fail(409, 'advance_not_verified', `The advance (৳${s.advance_amount}) is not verified yet. Verified so far: ৳${s.paid_amount}.`);
    const res = { approved: 0, failed: [] };
    for (const b of occurrences(seriesId).filter((x) => x.booking_status === 'pending')) {
      try { bookings.transition(b.id, 'approved', { actor, staffId: staff.id, ip, silent: true }); res.approved++; } catch (e) { res.failed.push({ reference: b.reference, error: e.message }); }
    }
    db.get().prepare(`UPDATE recurring_bookings SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`).run(staff.id, db.now(), db.now(), seriesId);
    audit.log(actor, 'recurring.approve', 'recurring', seriesId, { status: s.status }, { status: 'approved', ...res }, reason, ip);
    notify.toCustomer(s.customer_id, 'booking_approved', 'Recurring booking approved', 'নিয়মিত বুকিং অনুমোদিত', `${s.code} is confirmed: ${res.approved} sessions. Your master voucher is ready.`, `${s.code} নিশ্চিত: ${bnN(res.approved)}টি সেশন। আপনার মাস্টার ভাউচার প্রস্তুত।`, `/series.html?code=${s.code}`);
    return { series: recalc(seriesId), ...res };
  }
  if (action === 'reject' || action === 'cancel') {
    if (!reason) fail(400, 'reason_required', 'Please give a reason.');
    if (action === 'reject' && s.status !== 'pending') fail(409, 'bad_state', 'Only a pending series can be rejected.');
    if (!['pending', 'approved'].includes(s.status)) fail(409, 'bad_state', 'This series is closed.');
    let n = 0;
    require('./slotFreed').batch(() => { // one slot-freed alert for the whole series
      for (const b of occurrences(seriesId)) {
        if (['pending', 'on_hold'].includes(b.booking_status) || (b.booking_status === 'approved' && b.start_at > db.now())) {
          bookings.transition(b.id, action === 'reject' && b.booking_status === 'pending' ? 'rejected' : 'cancelled', { actor, reason, staffId: staff.id, ip, silent: true }); n++;
        }
      }
    });
    const to = action === 'reject' ? 'rejected' : 'cancelled';
    db.get().prepare('UPDATE recurring_bookings SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?').run(to, reason, db.now(), seriesId);
    audit.log(actor, `recurring.${action}`, 'recurring', seriesId, { status: s.status }, { status: to, occurrences: n }, reason, ip);
    notify.toCustomer(s.customer_id, 'booking_cancelled', `Recurring booking ${to}`, to === 'rejected' ? 'নিয়মিত বুকিং প্রত্যাখ্যাত' : 'নিয়মিত বুকিং বাতিল', `${s.code} was ${to}. ${reason}`, `${s.code} ${to === 'rejected' ? 'প্রত্যাখ্যাত' : 'বাতিল'} হয়েছে। ${reason}`, '/account/#/recurring');
    return { series: recalc(seriesId), affected: n };
  }
  fail(400, 'bad_action', 'Unknown action.');
}

function setAdvance(seriesId, amount, { staff, ip }) {
  const s = byId(seriesId);
  if (!s) fail(404, 'not_found', 'Series not found.');
  const pv = occurrences(seriesId).filter((b) => !['cancelled', 'rejected', 'expired'].includes(b.booking_status));
  const n = settings.get('recurring_min_advance_slots') || 3;
  const min = Math.min(s.total_amount, pv.slice(0, n).reduce((a, b) => a + b.total_amount, 0));
  const a = int(amount);
  if (a == null || a < min || a > s.total_amount) fail(400, 'bad_amount', `Advance must be between ৳${min} (price of ${n} slots) and ৳${s.total_amount}.`);
  db.get().prepare('UPDATE recurring_bookings SET advance_amount = ?, updated_at = ? WHERE id = ?').run(a, db.now(), seriesId);
  audit.log({ type: 'staff', id: staff.id }, 'recurring.set_advance', 'recurring', seriesId, { advance: s.advance_amount }, { advance: a }, null, ip);
  return byId(seriesId);
}

/** Customer asks to change the schedule (staff decides and reschedules occurrences). */
function requestChange(seriesId, customerId, text) {
  const s = byId(seriesId);
  if (!s || s.customer_id !== customerId) fail(404, 'not_found', 'Series not found.');
  const msg = str(text, 500);
  if (msg.length < 5) fail(400, 'validation', 'Describe the change you need.');
  db.get().prepare('UPDATE recurring_bookings SET change_request = ?, updated_at = ? WHERE id = ?').run(msg, db.now(), seriesId);
  audit.log({ type: 'customer', id: customerId }, 'recurring.change_request', 'recurring', seriesId, null, { request: msg });
  notify.staffAlert('system', 'Schedule change request', `${s.code}: ${msg}`, '/admin/#/recurring/' + seriesId);
  return byId(seriesId);
}

/** v8.2 Can the customer cancel this one date? Only future live dates at least `refund_window_hours` (72 h) away. */
function dateCancelState(b) {
  const windowH = settings.get('refund_window_hours') || 72;
  const c = bookings.cancellationOf(b.id);
  if (c && c.status === 'requested') return { can: false, why: 'requested' };
  if (!['pending', 'on_hold', 'approved'].includes(b.booking_status)) return { can: false, why: 'closed' };
  if (b.start_at <= db.now()) return { can: false, why: 'past' };
  if ((b.start_at - db.now()) / 3600 < windowH) return { can: false, why: 'within_window', hours: windowH };
  return { can: true, why: null };
}

/** Close the series when nothing live is left. */
function closeIfDone(seriesId, reason) {
  if (!occurrences(seriesId).some((b) => ['pending', 'on_hold', 'approved'].includes(b.booking_status))) {
    const s = byId(seriesId);
    if (['pending', 'approved'].includes(s.status)) db.get().prepare(`UPDATE recurring_bookings SET status = 'cancelled', status_reason = ?, updated_at = ? WHERE id = ?`).run(reason || 'Cancelled by customer', db.now(), seriesId);
  }
}

/**
 * v8.2 Customer cancels chosen future dates (or `all`). Every date must be at least 72 hours away; dates inside that
 * window cannot be cancelled here. Dates with money owed become ONE cancellation request (a batch staff confirm with one
 * tap); the rest are cancelled at once. One grouped notification to the customer and one slot-freed alert.
 */
function cancelDates(seriesId, customerId, refs, { reason, ip, all = false } = {}) {
  const s = byId(seriesId);
  if (!s || s.customer_id !== customerId) fail(404, 'not_found', 'Series not found.');
  if (!['pending', 'approved'].includes(s.status)) fail(409, 'bad_state', 'This series is closed.');
  const occ = occurrences(seriesId);
  const want = all ? occ.filter((b) => dateCancelState(b).can) : [...new Set((Array.isArray(refs) ? refs : []).map((r) => String(r).toUpperCase()))].map((r) => occ.find((b) => b.reference === r));
  if (!want.length) fail(400, 'no_dates', all ? 'No date can be cancelled: dates within 3 days cannot be cancelled.' : 'Choose at least one date.');
  if (want.some((b) => !b)) fail(404, 'not_found', 'A chosen date is not part of this series.');
  for (const b of want) {
    const st = dateCancelState(b);
    if (!st.can) fail(409, st.why === 'within_window' ? 'within_window' : 'cannot_cancel', st.why === 'within_window' ? `${time.fmtDate(b.start_at)} is less than 72 hours away and cannot be cancelled.` : `${time.fmtDate(b.start_at)} can no longer be cancelled.`);
  }
  const actor = { type: 'customer', id: customerId };
  const batchId = `${s.code}-${Date.now().toString(36)}`;
  const out = db.immediate(() => require('./slotFreed').batch(() => want.map((b) => ({ b, r: bookings.cancelByCustomer(b.id, { actor, reason: reason || 'Dates cancelled by customer', ip, batch: batchId, quiet: true }) }))));
  recalc(seriesId); closeIfDone(seriesId, reason);
  const requested = out.filter((x) => x.r.requested), done = out.filter((x) => !x.r.requested);
  const dl = (xs) => { const d = xs.map((x) => time.fmtDate(x.b.start_at)); return d.length <= 4 ? d.join(', ') : `${d.slice(0, 3).join(', ')} +${d.length - 3}`; };
  const P = bookings.CANCEL_POLICY;
  const en = [], bnT = [];
  if (requested.length) { en.push(`Cancellation request for ${requested.length} date${requested.length > 1 ? 's' : ''} (${dl(requested)}) received. ${P.en}`); bnT.push(`${bnN(requested.length)}টি তারিখ (${bnN(dl(requested))}) বাতিলের অনুরোধ পাওয়া গেছে। ${P.bn}`); }
  if (done.length) { en.push(`${done.length} date${done.length > 1 ? 's' : ''} (${dl(done)}) cancelled.`); bnT.push(`${bnN(done.length)}টি তারিখ (${bnN(dl(done))}) বাতিল হয়েছে।`); }
  notify.toCustomer(customerId, 'booking_cancelled', requested.length ? 'Cancellation request received' : 'Dates cancelled', requested.length ? 'বাতিলের অনুরোধ পাওয়া গেছে' : 'তারিখ বাতিল হয়েছে',
    `${s.code}: ${en.join(' ')}`, `${s.code}: ${bnT.join(' ')}`, '/account/#/recurring');
  notify.staffAlert('cancellation_request', requested.length ? 'Recurring cancellation request' : 'Recurring dates cancelled', `${s.code}: ${out.length} date(s) — ${dl(out)}${requested.length ? ' · confirm in Cancellations' : ''}`, requested.length ? '/admin/#/cancellations' : '/admin/#/recurring/' + seriesId);
  return out.map(({ b, r }) => ({ reference: b.reference, date: time.fmtDate(b.start_at), requested: !!r.requested, refund_eligible: !!r.refund_eligible, error: null }));
}

/** Customer cancels the whole series: every date that may still be cancelled (72-hour rule), as one batch. */
function cancelByCustomer(seriesId, customerId, reason, ip) {
  const s = byId(seriesId);
  if (s && s.customer_id === customerId && s.status === 'pending' && !occurrences(seriesId).some((b) => b.booking_status === 'approved')) {
    // nothing approved yet and nothing paid: the whole request is withdrawn at once
    const unpaid = !db.get().prepare(`SELECT 1 FROM payments WHERE recurring_id = ? AND status IN ('verified','pending_verification')`).get(seriesId);
    if (unpaid) {
      const actor = { type: 'customer', id: customerId };
      require('./slotFreed').batch(() => { for (const b of occurrences(seriesId)) if (['pending', 'on_hold'].includes(b.booking_status)) bookings.transition(b.id, 'cancelled', { actor, reason: reason || 'Series cancelled by customer', ip, silent: true }); });
      closeIfDone(seriesId, reason); recalc(seriesId);
      notify.toCustomer(customerId, 'booking_cancelled', 'Recurring booking cancelled', 'নিয়মিত বুকিং বাতিল', `${s.code} was cancelled.`, `${s.code} বাতিল হয়েছে।`, '/account/#/recurring');
      return occurrences(seriesId).map((b) => ({ reference: b.reference, requested: false, refund_eligible: false, error: null }));
    }
  }
  return cancelDates(seriesId, customerId, null, { reason: reason || 'Series cancelled by customer', ip, all: true });
}

/** Scheduler: approved series whose occurrences are all finished become completed. */
function sweep() {
  for (const s of db.get().prepare(`SELECT id FROM recurring_bookings WHERE status = 'approved'`).all()) {
    if (!occurrences(s.id).some((b) => ['pending', 'on_hold', 'approved'].includes(b.booking_status))) {
      db.get().prepare(`UPDATE recurring_bookings SET status = 'completed', updated_at = ? WHERE id = ?`).run(db.now(), s.id);
    }
  }
}

function view(s, { staff = false } = {}) {
  const occ = occurrences(s.id).map((b) => ({ ...bookings.publicView(b), ...(staff ? { id: b.id } : {}), date_cancel: dateCancelState(b) }));
  return {
    ...(staff ? { id: s.id, customer_id: s.customer_id, note: s.note } : {}),
    id: s.id, code: s.code, activity: s.activity, unit_code: s.unit_code, pattern: s.pattern, weekdays_mask: s.weekdays_mask,
    start_date: s.start_date, end_date: s.end_date, start_minute: s.start_minute, duration_minutes: s.duration_minutes,
    time_label: (() => { // several start times (custom days with more than one slot) → "6:00 PM, 8:00 PM (1 hr each)"
      let mins = []; try { mins = [...new Set((JSON.parse(s.custom_dates || '[]') || []).filter((x) => x && typeof x === 'object').map((x) => x.start_minute))].sort((a, b) => a - b); } catch { mins = []; }
      return mins.length > 1 ? `${mins.map((m) => time.fmtMinute(m)).join(', ')} (${s.duration_minutes / 60} hr each)` : `${time.fmtMinute(s.start_minute)} – ${time.fmtMinute(s.start_minute + s.duration_minutes)}`;
    })(),
    occurrences: s.occurrences, skipped: JSON.parse(s.skipped_dates || '[]'), total: s.total_amount, advance: s.advance_amount, paid: s.paid_amount,
    due: Math.max(0, s.total_amount - s.paid_amount), status: s.status, payment_status: s.payment_status, status_reason: s.status_reason,
    change_request: s.change_request, created_at: s.created_at, is_sample: !!s.is_sample, sessions: occ,
    upcoming: occ.filter((b) => b.end_at > db.now() && ['pending', 'approved'].includes(b.booking_status)).length,
    pending_count: occ.filter((b) => b.booking_status === 'pending').length,
    start_label: time.fmtYmd(s.start_date), end_label: time.fmtYmd(s.end_date),
    months: s.start_date && s.end_date ? Math.max(1, Math.round((time.toEpoch(s.end_date, 0) - time.toEpoch(s.start_date, 0)) / (86400 * 30.4))) : null,
    cancel_window_hours: settings.get('refund_window_hours') || 72,
  };
}

module.exports = { PATTERNS, applyPlan, datesFor, preview, create, recalc, occurrences, decide, setAdvance, requestChange, cancelByCustomer, cancelDates, dateCancelState, closeIfDone, sweep, view, byId, byCode };
