'use strict';
// Admin SMS Inbox + SMS settings (/api/admin/sms...). Mounted inside the admin router (staff login required).
const os = require('os');
const express = require('express');
const config = require('../config');
const db = require('../db');
const auth = require('../auth');
const audit = require('../audit');
const settings = require('../settings');
const parser = require('../sms/parser');
const smsMatch = require('../sms/match');
const token = require('../sms/token');
const { fail, int, str } = require('../util');

const router = express.Router();
const P = auth.requirePerm;
const mask = (n) => (n ? String(n).slice(0, 3) + '*****' + String(n).slice(-3) : null);

function view(r, req) {
  const raw = auth.can(req, 'sms.raw');
  return {
    id: r.id, provider: r.provider, sender_id: r.sender_id, trx_id: r.trx_id, amount: r.amount,
    sender_number: raw ? r.sender_number : mask(r.sender_number),
    received_at: r.received_at, status: r.status, status_reason: r.status_reason,
    matched_payment_id: r.matched_payment_id, matched_by: r.matched_by, matched_at: r.matched_at, created_at: r.created_at,
    raw_sms: raw ? r.raw_sms : undefined,
    booking_reference: r.booking_reference || null, booking_id: r.booking_id || null,
  };
}

router.get('/sms', P('sms.view'), (req, res) => {
  const q = req.query, where = [], args = [];
  if (q.status) { where.push('r.status = ?'); args.push(String(q.status)); }
  if (q.provider) { where.push('r.provider = ?'); args.push(String(q.provider)); }
  if (q.q) { const s = `%${str(q.q, 40).toUpperCase()}%`; where.push('(r.trx_id LIKE ? OR CAST(r.amount AS TEXT) LIKE ?)'); args.push(s, s); }
  const page = Math.max(1, int(q.page) || 1), size = 25;
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.get().prepare(`SELECT COUNT(*) c FROM received_payments r ${w}`).get(...args).c;
  const rows = db.get().prepare(`SELECT r.*, b.reference AS booking_reference, b.id AS booking_id FROM received_payments r
    LEFT JOIN payments p ON p.id = r.matched_payment_id LEFT JOIN bookings b ON b.id = p.booking_id
    ${w} ORDER BY r.received_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  const counts = Object.fromEntries(db.get().prepare('SELECT status, COUNT(*) c FROM received_payments GROUP BY status').all().map((x) => [x.status, x.c]));
  res.json({ total, page, size, counts, items: rows.map((r) => view(r, req)), can_manage: auth.can(req, 'sms.manage'), can_raw: auth.can(req, 'sms.raw') });
});

router.get('/sms/:id', P('sms.view'), (req, res) => {
  const r = db.get().prepare('SELECT * FROM received_payments WHERE id = ?').get(int(req.params.id));
  if (!r) fail(404, 'not_found', 'SMS not found.');
  const out = { sms: view(r, req) };
  if (auth.can(req, 'sms.manage') && r.status !== 'matched') {
    // Candidates: pending payments with the same TrxID, or the same amount in the last 3 days.
    out.candidates = db.get().prepare(`SELECT p.id, p.method, p.amount, p.trx_id, p.sender_number, p.submitted_at, p.review_reason, b.reference, b.id AS booking_id,
        COALESCE(c.full_name, b.guest_name) AS customer_name
      FROM payments p JOIN bookings b ON b.id = p.booking_id LEFT JOIN customers c ON c.id = b.customer_id
      WHERE p.status = 'pending_verification' AND (p.trx_id = ? OR (p.amount = ? AND p.submitted_at > ?))
      ORDER BY (p.trx_id = ?) DESC, p.submitted_at DESC LIMIT 20`).all(r.trx_id || '', r.amount ?? -1, db.now() - 3 * 86400, r.trx_id || '');
  }
  out.history = db.get().prepare(`SELECT a.action, a.reason, a.created_at, a.actor_type, s.full_name AS actor_name FROM audit_logs a
    LEFT JOIN staff s ON a.actor_type = 'staff' AND s.id = a.actor_id WHERE a.entity = 'received_payment' AND a.entity_id = ? ORDER BY a.id`).all(String(r.id));
  res.json(out);
});

router.post('/sms/:id/match', P('sms.manage'), (req, res) => {
  const r = smsMatch.manualMatch(int(req.params.id), int(req.body?.payment_id), { staff: req.staff, reason: str(req.body?.reason, 300), ip: req.ip });
  res.json({ sms: view(r, req) });
});

router.post('/sms/:id/ignore', P('sms.manage'), (req, res) => {
  const r = smsMatch.ignore(int(req.params.id), { staff: req.staff, reason: str(req.body?.reason, 300), ip: req.ip });
  res.json({ sms: view(r, req) });
});

// ---------------------------------------------------------------- SMS settings
function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${config.port}/api/sms-webhook`);
  }
  return out;
}

router.get('/sms-settings', P('sms.view'), (req, res) => {
  const s = settings.getAll();
  res.json({
    webhook_url: `${config.publicBaseUrl}/api/sms-webhook`,
    lan_urls: lanUrls(),
    token: token.status(),
    enabled: !!s.sms_auto_match_enabled,
    allowlist: s.sms_sender_allowlist,
    auto_verify_limit: s.sms_auto_verify_limit,
    auto_approve_after_verified: !!s.auto_approve_after_verified,
    parsers: parser.summary(),
    parser_file: 'config/sms-parsers.json',
    last_received_at: db.get().prepare('SELECT MAX(created_at) t FROM received_payments').get().t,
    editable: auth.can(req, 'sms.settings'),
  });
});

router.patch('/sms-settings', P('sms.settings'), (req, res) => {
  const b = req.body || {};
  const cur = settings.getAll(), changed = {};
  if (b.enabled !== undefined) changed.sms_auto_match_enabled = !!b.enabled;
  if (b.auto_approve_after_verified !== undefined) changed.auto_approve_after_verified = !!b.auto_approve_after_verified;
  if (b.auto_verify_limit !== undefined) {
    const v = int(b.auto_verify_limit);
    if (v == null || v < 0 || v > 10000000) fail(400, 'validation', 'Enter the limit in whole taka.');
    changed.sms_auto_verify_limit = v;
  }
  if (b.allowlist !== undefined) {
    const list = (Array.isArray(b.allowlist) ? b.allowlist : String(b.allowlist).split(/[,\n]/)).map((x) => String(x).trim()).filter(Boolean);
    if (!list.length || list.length > 20 || list.some((x) => x.length > 40)) fail(400, 'validation', 'Enter 1 to 20 sender IDs, comma separated.');
    changed.sms_sender_allowlist = [...new Set(list)];
  }
  for (const [k, v] of Object.entries(changed)) settings.set(k, v, req.staff.id);
  if (Object.keys(changed).length) audit.log({ type: 'staff', id: req.staff.id }, 'sms.settings_update', 'settings', null,
    Object.fromEntries(Object.keys(changed).map((k) => [k, cur[k]])), changed, str(b.reason, 300) || null, req.ip);
  res.json({ ok: true });
});

router.post('/sms-settings/rotate-token', P('sms.settings'), (req, res) => {
  const t = token.rotate(req.staff.id);
  audit.log({ type: 'staff', id: req.staff.id }, 'sms.token_rotated', 'settings', 'sms_webhook_token', null, null, str(req.body?.reason, 300) || null, req.ip);
  res.json({ token: t, note: 'Shown once. Paste it into the forwarder app now. The previous token stops working immediately.' });
});

// Try a message against the parser file without storing anything.
router.post('/sms-settings/test-parse', P('sms.raw'), (req, res) => {
  const sender = str(req.body?.sender, 40), text = String(req.body?.message || '').slice(0, 2000);
  res.json({ allowlisted: smsMatch.allowlisted(sender), result: parser.parse(sender, text, { fallbackTime: db.now() }) });
});

module.exports = router;
