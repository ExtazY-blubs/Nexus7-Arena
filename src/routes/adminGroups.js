'use strict';
// Admin (v7.0): booking agents (online status, contact numbers) and multi-slot requests (Agent requests).
// Every action is checked on the server: viewing needs bookings.view, recording the advance payments.record,
// approving / rejecting bookings.approve, managing who is an agent staff.edit. Agents switch themselves on/off.
const express = require('express');
const auth = require('../auth');
const bookings = require('../bookings');
const payments = require('../payments');
const groups = require('../groups');
const { fail, str, int } = require('../util');

const router = express.Router();
const P = auth.requirePerm;
const actor = (req) => ({ type: 'staff', id: req.staff.id });

const agentView = (a) => ({ id: a.id, name: a.full_name, role: a.role, is_agent: !!a.is_agent, phone: a.agent_phone, available: !!a.agent_available, online: a.online, seen_at: a.seen_at });

router.get('/agents', (req, res) => {
  const rows = groups.agentRows();
  const me = rows.find((a) => a.id === req.staff.id);
  const canSee = auth.can(req, 'bookings.view') || auth.can(req, 'staff.view');
  res.json({ me: me ? agentView(me) : { id: req.staff.id, is_agent: false }, agents: canSee ? rows.map(agentView) : [], can_manage: auth.can(req, 'staff.edit'),
    open_requests: auth.can(req, 'bookings.view') ? groups.list({ status: 'open_requests' }).length : 0, threshold: groups.threshold(), hold_minutes: groups.holdMinutes() });
});
// An agent's own switch ("available for calls") and own number.
router.patch('/agents/me', (req, res) => {
  const b = req.body || {};
  const a = groups.setAgent(req.staff.id, { agent_available: b.available, agent_phone: b.phone }, { actor: actor(req), ip: req.ip, self: true });
  res.json({ agent: agentView(a) });
});
router.patch('/agents/:id', P('staff.edit'), (req, res) => {
  const b = req.body || {};
  const a = groups.setAgent(int(req.params.id), { is_agent: b.is_agent, agent_phone: b.phone, agent_available: b.available }, { actor: actor(req), ip: req.ip });
  res.json({ agent: agentView(a) });
});
router.get('/agents/staff', P('staff.edit'), (req, res) => {
  const rows = require('../db').get().prepare(`SELECT id, full_name, role, is_agent, agent_phone FROM staff WHERE status = 'active' ORDER BY full_name`).all();
  res.json({ staff: rows.map((r) => ({ id: r.id, name: r.full_name, role: r.role, is_agent: !!r.is_agent, phone: r.agent_phone })) });
});

router.get('/booking-groups', P('bookings.view'), (req, res) => {
  bookings.expireStale(); groups.sweep();
  const status = ['open_requests', 'open', 'pending_agent', 'advance_confirmed', 'approved', 'rejected', 'cancelled', 'expired'].includes(req.query.status) ? req.query.status : '';
  res.json({ groups: groups.list({ status, q: str(req.query.q, 60) }) });
});
router.get('/booking-groups/:id', P('bookings.view'), (req, res) => {
  bookings.expireStale();
  const g = groups.refresh(int(req.params.id));
  if (!g) fail(404, 'not_found', 'Request not found.');
  const out = groups.staffView(g);
  out.payments = auth.can(req, 'payments.view') ? out.bookings.flatMap((b) => payments.forBooking(b.id).map((p) => ({ ...p, reference: b.reference }))) : null;
  out.history = groups.history(g.id);
  out.payment_methods = payments.publicMethods ? payments.publicMethods() : [];
  out.can = { advance: auth.can(req, 'payments.record'), decide: auth.can(req, 'bookings.approve'), extend: auth.can(req, 'bookings.edit') };
  res.json(out);
});
router.post('/booking-groups/:id/advance', P('payments.record'), (req, res) => {
  const b = req.body || {};
  const out = groups.recordAdvance(int(req.params.id), { method: str(b.method, 30), amount: b.amount, trx_id: str(b.trx_id, 40), sender_number: str(b.sender_number, 20), note: str(b.note, 300) },
    { staff: req.staff, ip: req.ip });
  res.json({ group: groups.staffView(out.group), receipts: out.receipts });
});
router.post('/booking-groups/:id/approve', P('bookings.approve'), (req, res) => {
  const g = groups.approve(int(req.params.id), { staff: req.staff, ip: req.ip, reason: str(req.body?.reason, 300) || null });
  res.json({ group: groups.staffView(g) });
});
router.post('/booking-groups/:id/reject', P('bookings.approve'), (req, res) => {
  const g = groups.reject(int(req.params.id), { staff: req.staff, ip: req.ip, reason: str(req.body?.reason, 300) });
  res.json({ group: groups.staffView(g) });
});
router.post('/booking-groups/:id/extend', P('bookings.edit'), (req, res) => {
  const g = groups.extend(int(req.params.id), req.body?.minutes, { staff: req.staff, ip: req.ip });
  res.json({ group: groups.staffView(g) });
});

module.exports = router;
