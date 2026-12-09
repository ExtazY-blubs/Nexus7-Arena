'use strict';
// v7.0 — several slots in one request (any game, any date) and booking agents.
// Each slot is a normal booking (same price, conflict and payment rules). The group ties them together:
//  * Up to the threshold (default 3 slots on one day, all games counted) it is just a basket: every booking
//    behaves exactly like a single booking.
//  * Above it the request needs a booking agent: the slots stay reserved for agent_hold_minutes, the customer calls
//    the agent shown, the agent records the advance (Advance Payment Confirmed) and then approves (Approved) or
//    rejects (Rejected). None of these bookings can be approved one by one or auto-approved before that.
// The threshold is an agent-approval trigger, never a booking limit.
const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const audit = require('./audit');
const notify = require('./notify');
const { fail, makeId, int, str } = require('./util');

const ACTIVE = ['pending', 'on_hold', 'approved'];
const CLOSED = ['rejected', 'cancelled', 'expired'];
const MAX_ITEMS = 24;
const threshold = () => Math.max(1, int(settings.get('agent_slot_threshold')) || 3);
const holdMinutes = () => Math.max(15, Math.min(48 * 60, int(settings.get('agent_hold_minutes')) || 120));

const byId = (id) => db.get().prepare('SELECT * FROM booking_groups WHERE id = ?').get(id);
const byCode = (code) => db.get().prepare('SELECT * FROM booking_groups WHERE code = ?').get(String(code || '').trim().toUpperCase());
const bookingsOf = (gid) => db.get().prepare('SELECT * FROM bookings WHERE group_id = ? ORDER BY start_at, id').all(gid);

/** Active slots this customer (or guest number) already has on a date — every game counts. */
function existingOnDate({ customerId, guestMobile }, date) {
  const who = customerId ? 'customer_id = ?' : 'customer_id IS NULL AND guest_mobile = ?';
  return db.get().prepare(`SELECT COUNT(*) c FROM bookings WHERE ${who} AND booking_date = ? AND booking_status IN ('pending','on_hold','approved')`)
    .get(customerId || guestMobile, date).c;
}

/** Which dates would go over the threshold if these items were added. */
function check(items, who) {
  const per = {};
  for (const it of items) per[it.date] = (per[it.date] || 0) + 1;
  const over = [];
  for (const [date, n] of Object.entries(per)) {
    const total = n + existingOnDate(who, date);
    if (total > threshold()) over.push({ date, slots: total, date_label: time.isValidDate(date) ? time.fmtDate(time.toEpoch(date, 12 * 60)) : date });
  }
  return { threshold: threshold(), over, needs_agent: over.length > 0 };
}

// ---------------------------------------------------------------- agents
/** An agent is online when they switched "available for calls" on and are signed in (seen in the last 15 minutes). */
function agentRows() {
  const now = db.now();
  return db.get().prepare(`SELECT s.id, s.full_name, s.role, s.is_agent, s.agent_phone, s.agent_available, s.agent_last_shown, s.status,
      (SELECT MAX(last_seen_at) FROM sessions x WHERE x.subject_type = 'staff' AND x.subject_id = s.id AND x.expires_at > ?) AS seen_at
    FROM staff s WHERE s.is_agent = 1 ORDER BY s.full_name`).all(now)
    .map((r) => ({ ...r, online: !!(r.status === 'active' && r.agent_available && r.agent_phone && r.seen_at && now - r.seen_at < 900) }));
}
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Agent';

/** Contact to show a customer: an online agent (fair rotation), else the venue's own numbers. */
function contact({ preferId = null, rotate = true } = {}) {
  const s = settings.getAll();
  const alt = { phone: s.business_phone || null, whatsapp: s.whatsapp_number || null };
  const online = agentRows().filter((a) => a.online);
  if (!online.length) return { online: false, agents_online: 0, alt };
  let a = online.find((x) => x.id === preferId);
  if (!a) {
    a = online.slice().sort((x, y) => (x.agent_last_shown || 0) - (y.agent_last_shown || 0) || x.id - y.id)[0];
    if (rotate) db.get().prepare('UPDATE staff SET agent_last_shown = ? WHERE id = ?').run(db.now(), a.id);
  }
  return { online: true, agents_online: online.length, agent_id: a.id, name: firstName(a.full_name), phone: a.agent_phone, alt };
}

function setAgent(staffId, body, { actor, ip, self = false }) {
  const st = db.get().prepare('SELECT id, full_name, is_agent, agent_phone, agent_available FROM staff WHERE id = ?').get(staffId);
  if (!st) fail(404, 'not_found', 'Staff member not found.');
  const next = { is_agent: st.is_agent, agent_phone: st.agent_phone, agent_available: st.agent_available };
  if (!self && typeof body.is_agent === 'boolean') next.is_agent = body.is_agent ? 1 : 0;
  if (body.agent_phone !== undefined) {
    const p = String(body.agent_phone || '').replace(/[\s-]/g, '');
    if (p && !/^\+?[0-9]{6,15}$/.test(p)) fail(400, 'validation', 'Enter a valid phone number.', { fields: { agent_phone: 'Invalid.' } });
    next.agent_phone = p || null;
  }
  if (typeof body.agent_available === 'boolean') next.agent_available = body.agent_available ? 1 : 0;
  if (self && !st.is_agent) fail(403, 'not_agent', 'You are not a booking agent.');
  if (next.agent_available && !next.agent_phone) fail(400, 'validation', 'Add the phone number customers should call first.', { fields: { agent_phone: 'Required.' } });
  if (!next.is_agent) next.agent_available = 0;
  db.get().prepare('UPDATE staff SET is_agent = ?, agent_phone = ?, agent_available = ? WHERE id = ?').run(next.is_agent, next.agent_phone, next.agent_available, staffId);
  audit.log(actor, 'agent.update', 'staff', staffId, { is_agent: st.is_agent, agent_phone: st.agent_phone, agent_available: st.agent_available }, next, null, ip);
  return agentRows().find((a) => a.id === staffId) || { id: staffId, ...next, online: false };
}

// ---------------------------------------------------------------- create
/**
 * Create every slot in one transaction (all or nothing). `items` are booking inputs; `base` holds the guest fields
 * and note shared by all of them; ctx is the same context bookings.create() takes.
 */
function create(items, base, ctx) {
  const bookings = require('./bookings');
  if (!Array.isArray(items) || !items.length) fail(400, 'validation', 'Choose at least one slot.');
  if (items.length > MAX_ITEMS) fail(400, 'validation', `Up to ${MAX_ITEMS} slots in one request.`);
  const who = { customerId: ctx.customerId || null, guestMobile: base.guest_mobile || null };
  const clean = items.map((it) => ({
    activity: str(it.activity, 40), date: str(it.date, 10), start_minute: it.start_minute, duration_minutes: it.duration_minutes,
    unit_code: it.unit_code ? str(it.unit_code, 40) : null, players: it.players, quantity: it.quantity,
  }));
  return db.immediate(() => {
    const chk = check(clean, who);
    const t = db.now();
    const needs = chk.needs_agent;
    const holdUntil = needs ? t + holdMinutes() * 60 : null;
    const firstDate = clean.map((i) => i.date).sort()[0] || time.businessDate(t);
    const code = makeId('GRP', firstDate);
    const agent = needs ? contact() : null;
    const gid = Number(db.get().prepare(`INSERT INTO booking_groups(code, customer_id, guest_name, guest_mobile, needs_agent, agent_reason, status, hold_until,
        agent_staff_id, customer_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      code, ctx.customerId || null, ctx.customerId ? null : base.guest_name, ctx.customerId ? null : base.guest_mobile, needs ? 1 : 0,
      needs ? chk.over.map((o) => `${o.slots} slots on ${o.date_label}`).join('; ') : null, needs ? 'pending_agent' : 'open', holdUntil,
      agent && agent.online ? agent.agent_id : null, base.customer_note || null, t, t).lastInsertRowid);
    const made = [];
    for (const it of clean) {
      const b = bookings.create({ ...it, guest_name: base.guest_name, guest_mobile: base.guest_mobile, guest_email: base.guest_email, customer_note: base.customer_note },
        { ...ctx, groupId: gid, holdUntil, quiet: true });
      made.push(b);
    }
    refresh(gid);
    const g = byId(gid);
    audit.log(ctx.actor, 'group.create', 'booking_group', gid, null,
      { code, slots: made.length, references: made.map((b) => b.reference), needs_agent: !!needs, reason: g.agent_reason, total: g.total_amount, advance: g.advance_amount }, null, ctx.ip);
    notify.customer('booking_received', made[0]);
    if (needs) notify.staffAlert('agent_request', `Agent approval needed: ${code}`, `${made.length} slots (${g.agent_reason}). Advance ৳${g.advance_amount}. Slots held until the request is handled.`, `/admin/#/agent-requests/${gid}`);
    else notify.staff(ctx.source === 'guest' ? 'guest_booking_received' : 'booking_received', made[0]);
    return { group: g, bookings: made };
  });
}

// ---------------------------------------------------------------- status
/** Recompute totals and the automatic statuses (advance confirmed, expired / cancelled when every slot closed). */
function refresh(gid) {
  const g = byId(gid);
  if (!g) return null;
  const rows = bookingsOf(gid);
  const live = rows.filter((b) => !CLOSED.includes(b.booking_status));
  const total = live.reduce((n, b) => n + b.total_amount, 0);
  const advance = live.reduce((n, b) => n + b.advance_amount, 0);
  const paid = live.reduce((n, b) => n + Math.max(0, b.paid_amount), 0);
  let status = g.status;
  if (['open', 'pending_agent', 'advance_confirmed'].includes(status) && rows.length && !live.length) {
    status = rows.every((b) => b.booking_status === 'expired') ? 'expired' : rows.some((b) => b.booking_status === 'rejected') && g.needs_agent ? 'rejected' : 'cancelled';
  } else if (g.needs_agent && status === 'pending_agent' && advance > 0 && paid >= advance) status = 'advance_confirmed';
  else if (g.needs_agent && status === 'advance_confirmed' && paid < advance) status = 'pending_agent';
  db.get().prepare('UPDATE booking_groups SET total_amount = ?, advance_amount = ?, status = ?, updated_at = ? WHERE id = ?').run(total, advance, status, db.now(), gid);
  if (status !== g.status) audit.log({ type: 'system', id: null }, `group.${status}`, 'booking_group', gid, { status: g.status }, { status, paid, advance }, null, null);
  return byId(gid);
}

/** Bookings of a request that still needs an agent cannot be approved on their own. */
function blocksApproval(booking) {
  if (!booking.group_id) return false;
  const g = byId(booking.group_id);
  return !!(g && g.needs_agent && g.status !== 'approved');
}

function paidOf(gid) { return bookingsOf(gid).filter((b) => !CLOSED.includes(b.booking_status)).reduce((n, b) => n + Math.max(0, b.paid_amount), 0); }

/** Agent records the advance received for the whole request; it is split over the slots (advance first, then the rest). */
function recordAdvance(gid, input, { staff, ip }) {
  const payments = require('./payments');
  return db.immediate(() => {
    const g = byId(gid);
    if (!g) fail(404, 'not_found', 'Request not found.');
    if (!['open', 'pending_agent', 'advance_confirmed', 'approved'].includes(g.status)) fail(409, 'group_closed', 'This request is closed.');
    let left = int(input.amount);
    if (!left || left <= 0) fail(400, 'bad_amount', 'Enter the amount received.');
    const live = bookingsOf(gid).filter((b) => ['pending', 'on_hold', 'approved'].includes(b.booking_status));
    const open = live.reduce((n, b) => n + Math.max(0, b.total_amount - b.paid_amount), 0);
    if (left > open) fail(400, 'over_amount', `More than the amount due (৳${open}).`);
    const plan = new Map();
    for (const pass of ['advance', 'total']) {
      for (const b of live) {
        if (!left) break;
        const have = Math.max(0, b.paid_amount) + (plan.get(b.id) || 0);
        const cap = pass === 'advance' ? b.advance_amount : b.total_amount;
        const add = Math.min(left, Math.max(0, cap - have));
        if (add > 0) { plan.set(b.id, (plan.get(b.id) || 0) + add); left -= add; }
      }
    }
    const receipts = [];
    let first = true;
    for (const [bid, amount] of plan) {
      const p = payments.recordFor('booking', bid, { ...input, amount, note: [input.note, `Request ${g.code}`].filter(Boolean).join(' · ') },
        { staff, ip, groupPart: !first, quiet: !first });
      receipts.push({ booking_id: bid, amount, receipt_no: p.receipt_no });
      first = false;
    }
    // The agent has taken the request: keep every slot held while it is being handled.
    db.get().prepare(`UPDATE bookings SET hold_expires_at = NULL WHERE group_id = ? AND booking_status = 'pending'`).run(gid);
    audit.log({ type: 'staff', id: staff.id }, 'group.advance', 'booking_group', gid, null, { amount: int(input.amount), method: input.method, split: receipts }, str(input.note, 300) || null, ip);
    return { group: refresh(gid), receipts };
  });
}

function approve(gid, { staff, ip, reason = null }) {
  const bookings = require('./bookings');
  return db.immediate(() => {
    const g = refresh(gid);
    if (!g) fail(404, 'not_found', 'Request not found.');
    if (g.status === 'approved') return g;
    if (g.needs_agent && g.status !== 'advance_confirmed') fail(409, 'advance_needed', `Record the advance first (৳${g.advance_amount} required, ৳${paidOf(gid)} received).`);
    const actor = { type: 'staff', id: staff.id };
    db.get().prepare(`UPDATE booking_groups SET status = 'approved', decided_by = ?, decided_at = ?, decision_reason = ?, updated_at = ? WHERE id = ?`).run(staff.id, db.now(), reason, db.now(), gid);
    for (const b of bookingsOf(gid)) {
      // v8.25 an agent request's advance is recorded on the request (checked above and again in transition, scope 'group')
      if (['pending', 'on_hold'].includes(b.booking_status)) bookings.transition(b.id, 'approved', { actor, ip, staffId: staff.id, reason: `Request ${g.code} approved`, viaGroup: !!g.needs_agent });
    }
    audit.log(actor, 'group.approve', 'booking_group', gid, { status: g.status }, { status: 'approved', paid: paidOf(gid), advance: g.advance_amount }, reason, ip);
    return byId(gid);
  });
}

function reject(gid, { staff, ip, reason }) {
  const bookings = require('./bookings');
  if (!reason) fail(400, 'reason_required', 'Please give a reason.');
  return db.immediate(() => {
    const g = byId(gid);
    if (!g) fail(404, 'not_found', 'Request not found.');
    if (!['open', 'pending_agent', 'advance_confirmed'].includes(g.status)) fail(409, 'group_closed', 'This request is already decided.');
    const actor = { type: 'staff', id: staff.id };
    db.get().prepare(`UPDATE booking_groups SET status = 'rejected', decided_by = ?, decided_at = ?, decision_reason = ?, updated_at = ? WHERE id = ?`).run(staff.id, db.now(), reason, db.now(), gid);
    for (const b of bookingsOf(gid)) {
      if (['pending', 'on_hold'].includes(b.booking_status)) bookings.transition(b.id, 'rejected', { actor, ip, staffId: staff.id, reason });
    }
    audit.log(actor, 'group.reject', 'booking_group', gid, { status: g.status }, { status: 'rejected', paid: paidOf(gid) }, reason, ip);
    return byId(gid);
  });
}

function extend(gid, minutes, { staff, ip }) {
  const m = Math.max(15, Math.min(48 * 60, int(minutes) || 0));
  return db.immediate(() => {
    const g = byId(gid);
    if (!g || !['open', 'pending_agent', 'advance_confirmed'].includes(g.status)) fail(409, 'group_closed', 'This request is closed.');
    const until = Math.max(db.now(), g.hold_until || 0) + m * 60;
    db.get().prepare('UPDATE booking_groups SET hold_until = ?, updated_at = ? WHERE id = ?').run(until, db.now(), gid);
    db.get().prepare(`UPDATE bookings SET hold_expires_at = ? WHERE group_id = ? AND booking_status = 'pending' AND hold_expires_at IS NOT NULL`).run(until, gid);
    audit.log({ type: 'staff', id: staff.id }, 'group.extend', 'booking_group', gid, { hold_until: g.hold_until }, { hold_until: until }, null, ip);
    return byId(gid);
  });
}

// ---------------------------------------------------------------- views
const STATUS_LABEL = { open: 'Booked together', pending_agent: 'Pending Agent Approval', advance_confirmed: 'Advance Payment Confirmed', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', expired: 'Expired' };

function publicView(g, { withBookings = true } = {}) {
  if (!g) return null;
  const bookings = require('./bookings');
  const rows = withBookings ? bookingsOf(g.id) : [];
  const ct = g.needs_agent && ['pending_agent', 'advance_confirmed'].includes(g.status) ? contact({ preferId: g.agent_staff_id, rotate: false }) : null;
  return {
    code: g.code, status: g.status, status_label: STATUS_LABEL[g.status], needs_agent: !!g.needs_agent, agent_reason: g.agent_reason,
    total: g.total_amount, advance: g.advance_amount, paid: withBookings ? rows.filter((b) => !CLOSED.includes(b.booking_status)).reduce((n, b) => n + Math.max(0, b.paid_amount), 0) : undefined,
    hold_until: ['pending_agent', 'advance_confirmed', 'open'].includes(g.status) ? g.hold_until : null, decision_reason: g.status === 'rejected' ? g.decision_reason : null,
    threshold: threshold(), contact: ct, created_at: g.created_at,
    bookings: rows.map((b) => bookings.publicView(b, { noGroup: true })),
  };
}

function staffView(g) {
  const rows = bookingsOf(g.id);
  const paid = rows.filter((b) => !CLOSED.includes(b.booking_status)).reduce((n, b) => n + Math.max(0, b.paid_amount), 0);
  const cust = g.customer_id ? db.get().prepare('SELECT id, full_name, mobile FROM customers WHERE id = ?').get(g.customer_id) : null;
  const sname = (id) => (id ? db.get().prepare('SELECT full_name FROM staff WHERE id = ?').get(id)?.full_name : null);
  return {
    id: g.id, code: g.code, status: g.status, status_label: STATUS_LABEL[g.status], needs_agent: !!g.needs_agent, agent_reason: g.agent_reason,
    customer: cust ? { id: cust.id, name: cust.full_name, mobile: cust.mobile } : { id: null, name: g.guest_name, mobile: g.guest_mobile, guest: true },
    total: g.total_amount, advance: g.advance_amount, paid, due: Math.max(0, g.total_amount - paid), hold_until: g.hold_until,
    agent: sname(g.agent_staff_id), decided_by: sname(g.decided_by), decided_at: g.decided_at, decision_reason: g.decision_reason, customer_note: g.customer_note,
    created_at: g.created_at, is_sample: !!g.is_sample,
    slots: rows.length, dates: [...new Set(rows.map((b) => b.booking_date))],
    bookings: rows.map((b) => ({ id: b.id, reference: b.reference, activity: b.activity, date: b.booking_date, start_at: b.start_at, end_at: b.end_at,
      time_label: `${time.fmtTime(b.start_at)} – ${time.fmtTime(b.end_at)}`, date_label: time.fmtDate(b.start_at), units: b.unit_labels, players: b.players,
      total: b.total_amount, advance: b.advance_amount, paid: b.paid_amount, due: b.due_amount, booking_status: b.booking_status, payment_status: b.payment_status })),
  };
}

function list({ status = '', q = '' } = {}) {
  const where = [], args = [];
  if (status === 'open_requests') where.push(`g.needs_agent = 1 AND g.status IN ('pending_agent','advance_confirmed')`);
  else if (status) { where.push('g.status = ?'); args.push(status); }
  if (q) { where.push('(g.code LIKE ? OR g.guest_mobile LIKE ? OR g.guest_name LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ?)'); const l = `%${q}%`; args.push(l, l, l, l, l); }
  const rows = db.get().prepare(`SELECT g.* FROM booking_groups g LEFT JOIN customers c ON c.id = g.customer_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE WHEN g.status IN ('pending_agent','advance_confirmed') THEN 0 ELSE 1 END, g.id DESC LIMIT 200`).all(...args);
  return rows.map(staffView);
}

function history(gid) {
  const ids = bookingsOf(gid).map((b) => String(b.id));
  const pays = ids.length ? db.get().prepare(`SELECT id FROM payments WHERE booking_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => String(r.id)) : [];
  const q = (entity, list) => (list.length ? `(a.entity = '${entity}' AND a.entity_id IN (${list.map(() => '?').join(',')}))` : null);
  const parts = [`(a.entity = 'booking_group' AND a.entity_id = ?)`, q('booking', ids), q('payment', pays)].filter(Boolean);
  return db.get().prepare(`SELECT a.action, a.entity, a.entity_id, a.new_values, a.reason, a.created_at, a.actor_type, s.full_name AS actor_name
    FROM audit_logs a LEFT JOIN staff s ON a.actor_type = 'staff' AND s.id = a.actor_id WHERE ${parts.join(' OR ')} ORDER BY a.id`).all(String(gid), ...ids, ...pays);
}

/** Close requests whose slots all lapsed (bookings.expireStale releases the slots themselves). */
function sweep() {
  const rows = db.get().prepare(`SELECT id FROM booking_groups WHERE status IN ('open','pending_agent','advance_confirmed')`).all();
  for (const { id } of rows) refresh(id);
}

module.exports = { paidOf, check, threshold, holdMinutes, contact, agentRows, setAgent, create, refresh, blocksApproval, recordAdvance, approve, reject, extend,
  publicView, staffView, list, history, sweep, byId, byCode, bookingsOf, STATUS_LABEL };
