'use strict';
// Admin: staff & roles (§21), finance (§22), reports & CSV (§20 O), notifications & providers (§23),
// security & settings incl. audit, backup & recovery, brand and media (§20 P).
const fs = require('fs');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const db = require('../db');
const time = require('../time');
const auth = require('../auth');
const perms = require('../permissions');
const settings = require('../settings');
const reports = require('../reports');
const messaging = require('../messaging');
const brand = require('../brand');
const media = require('../media');
const audit = require('../audit');
const totp = require('../totp');
const { fail, str, int, normEmail, normMobile, randomToken, sha256, asyncH } = require('../util');

const router = express.Router();
const P = auth.requirePerm;
const actor = (req) => ({ type: 'staff', id: req.staff.id });
const raw = express.raw({ type: () => true, limit: '16mb' });

// ---------------------------------------------------------------- staff
const staffCols = 'id, full_name, username, email, mobile, role, status, joined_at, last_login_at, totp_enabled, created_at, is_sample, email_verified_at, email_verified_to';
router.get('/staff', P('staff.view'), (req, res) => {
  const rows = db.get().prepare(`SELECT ${staffCols} FROM staff ORDER BY status, full_name`).all().map((s) => {
    const { email_verified_to: vt, ...rest } = s;
    return { ...rest, role_label: perms.roleLabel(s.role), email_verified: !!s.email_verified_at, verified_via_default: !!s.email_verified_at && vt !== s.email,
      verify_pending: db.get().prepare('SELECT MAX(created_at) t FROM staff_email_verifications WHERE staff_id = ? AND used_at IS NULL AND expires_at > ?').get(s.id, db.now()).t || null };
  });
  const salaries = auth.can(req, 'staff.salary') ? db.get().prepare('SELECT staff_id, amount, effective_from FROM staff_salaries WHERE id IN (SELECT MAX(id) FROM staff_salaries GROUP BY staff_id)').all() : [];
  res.json({ verification_required: !!settings.get('staff_email_verification_required'), default_email_set: !!settings.get('staff_default_email'), staff: rows, salaries: Object.fromEntries(salaries.map((x) => [x.staff_id, x])), roles: perms.roles().map((r) => ({ code: r.code, name: r.name })),
    invites: auth.can(req, 'staff.edit') ? db.get().prepare('SELECT id, full_name, email, role, created_at, expires_at, used_at FROM staff_invites ORDER BY id DESC LIMIT 50').all() : [] });
});

function guardRole(req, role, target = null) {
  if (!perms.exists(role)) fail(400, 'validation', 'Choose a valid role.', { fields: { role: 'Unknown role.' } });
  if ((role === 'super_admin' || target?.role === 'super_admin') && req.staff.role !== 'super_admin') fail(403, 'forbidden', 'Only a Super Admin can manage Super Admin accounts.');
}

router.post('/staff', P('staff.edit'), asyncH(async (req, res) => {
  const b = req.body || {};
  const v = { full_name: str(b.full_name, 80), username: str(b.username, 40).toLowerCase(), email: normEmail(b.email), mobile: b.mobile ? normMobile(b.mobile) : null, role: str(b.role, 40) };
  const e = {};
  if (v.full_name.length < 2) e.full_name = 'Enter the name.';
  if (!/^[a-z0-9._-]{3,40}$/.test(v.username)) e.username = '3–40 letters, numbers, dot, dash.';
  if (v.email === undefined) e.email = 'Invalid email.';
  if (b.mobile && !v.mobile) e.mobile = 'Invalid mobile.';
  const pw = auth.validatePassword(b.password);
  if (pw) e.password = pw;
  if (Object.keys(e).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: e });
  guardRole(req, v.role);
  const hash = await auth.hashPassword(b.password);
  try {
    const id = db.get().prepare(`INSERT INTO staff(full_name, username, email, mobile, password_hash, role, status, joined_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
      .run(v.full_name, v.username, v.email, v.mobile, hash, v.role, db.now(), db.now()).lastInsertRowid;
    audit.log(actor(req), 'staff.create', 'staff', id, null, v, null, req.ip);
    let verification = null;
    try { verification = require('../staffVerify').start(Number(id), { by: req.staff.id, ip: req.ip }); } catch (e) { verification = { status: 'not_sent', reason: e.message }; }
    res.status(201).json({ id, verification });
  } catch (err) { if (String(err.message).includes('UNIQUE')) fail(409, 'validation', 'Username or email already used.', { fields: { username: 'Already used.' } }); throw err; }
}));

router.patch('/staff/:id', P('staff.edit'), (req, res) => {
  const s = db.get().prepare('SELECT * FROM staff WHERE id = ?').get(int(req.params.id));
  if (!s) fail(404, 'not_found', 'Staff member not found.');
  const b = req.body || {};
  const n = { full_name: b.full_name !== undefined ? str(b.full_name, 80) : s.full_name, email: b.email !== undefined ? normEmail(b.email) : s.email,
    mobile: b.mobile !== undefined ? (b.mobile ? normMobile(b.mobile) : null) : s.mobile, role: b.role !== undefined ? str(b.role, 40) : s.role,
    status: b.status !== undefined ? (b.status === 'disabled' ? 'disabled' : 'active') : s.status };
  if (n.full_name.length < 2 || n.email === undefined) fail(400, 'validation', 'Check name and email.');
  guardRole(req, n.role, s);
  if (s.id === req.staff.id && (n.status === 'disabled' || n.role !== s.role)) fail(409, 'self', 'You cannot disable yourself or change your own role.');
  if (s.role === 'super_admin' && (n.role !== 'super_admin' || n.status === 'disabled')) {
    const others = db.get().prepare(`SELECT COUNT(*) n FROM staff WHERE role = 'super_admin' AND status = 'active' AND id <> ?`).get(s.id).n;
    if (!others) fail(409, 'last_super_admin', 'There must always be at least one active Super Admin.');
  }
  db.get().prepare('UPDATE staff SET full_name = ?, email = ?, mobile = ?, role = ?, status = ? WHERE id = ?').run(n.full_name, n.email, n.mobile, n.role, n.status, s.id);
  if ((n.email || null) !== (s.email || null)) db.get().prepare('UPDATE staff SET email_verified_at = NULL, email_verified_to = NULL WHERE id = ?').run(s.id);
  if (n.status === 'disabled' || n.role !== s.role) db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'staff' AND subject_id = ?`).run(s.id);
  audit.log(actor(req), 'staff.update', 'staff', s.id, { role: s.role, status: s.status, email: s.email }, n, str(b.reason, 300) || null, req.ip);
  res.json({ ok: true });
});

// (Re)send the e-mail confirmation link.
router.post('/staff/:id/verify-email', P('staff.edit'), (req, res) => {
  const s = db.get().prepare('SELECT role FROM staff WHERE id = ?').get(int(req.params.id));
  if (s && s.role === 'super_admin' && req.staff.role !== 'super_admin') fail(403, 'forbidden', 'Only a Super Admin can manage Super Admin accounts.');
  res.json(require('../staffVerify').start(int(req.params.id), { by: req.staff.id, ip: req.ip }));
});

router.post('/staff/:id/reset-link', P('staff.edit'), (req, res) => {
  const s = db.get().prepare('SELECT * FROM staff WHERE id = ?').get(int(req.params.id));
  if (!s) fail(404, 'not_found', 'Staff member not found.');
  guardRole(req, s.role, s);
  const token = randomToken(24);
  db.get().prepare('INSERT INTO password_resets(token_hash, subject_type, subject_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(sha256(token), 'staff', s.id, `staff:${req.staff.id}`, db.now(), db.now() + 86400);
  audit.log(actor(req), 'staff.reset_link', 'staff', s.id, null, null, null, req.ip);
  res.json({ link: `${require('../adminGate').pathFor(s.role)}/login.html#reset=${token}`, expires_in_hours: 24 });
});
router.post('/staff/:id/reset-2fa', P('security.manage'), (req, res) => {
  db.get().prepare('UPDATE staff SET totp_enabled = 0, totp_secret = NULL WHERE id = ?').run(int(req.params.id));
  audit.log(actor(req), 'staff.2fa_reset', 'staff', int(req.params.id), null, null, str(req.body?.reason, 300) || null, req.ip);
  res.json({ ok: true });
});
router.post('/staff/:id/salary', P('staff.salary'), (req, res) => {
  const a = int(req.body?.amount);
  const from = time.isValidDate(req.body?.effective_from) ? req.body.effective_from : time.businessDate();
  if (a == null || a < 0) fail(400, 'validation', 'Enter the monthly salary.');
  db.get().prepare('INSERT INTO staff_salaries(staff_id, amount, effective_from, created_at, created_by) VALUES (?, ?, ?, ?, ?)').run(int(req.params.id), a, from, db.now(), req.staff.id);
  audit.log(actor(req), 'staff.salary', 'staff', int(req.params.id), null, { effective_from: from }, 'Salary changed (amount restricted)', req.ip);
  res.json({ ok: true });
});
// Invite (Admin Registration – invite / Super Admin controlled, §20.1)
router.post('/staff/invites', P('staff.edit'), (req, res) => {
  const b = req.body || {};
  const name = str(b.full_name, 80), role = str(b.role, 40), email = normEmail(b.email);
  if (name.length < 2) fail(400, 'validation', 'Enter the name.', { fields: { full_name: 'Required.' } });
  if (email === undefined) fail(400, 'validation', 'Invalid email.', { fields: { email: 'Invalid.' } });
  guardRole(req, role);
  const token = randomToken(24);
  const id = db.get().prepare('INSERT INTO staff_invites(token_hash, full_name, email, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sha256(token), name, email, role, req.staff.id, db.now(), db.now() + 3 * 86400).lastInsertRowid;
  audit.log(actor(req), 'staff.invite', 'staff_invite', id, null, { full_name: name, role, email }, null, req.ip);
  const link = `${require('../adminGate').pathFor(role)}/login.html#invite=${token}`;
  let emailed = 'not_configured';
  if (email) emailed = messaging.send('email', email, `You are invited to ${settings.get('business_name')} staff. Open ${config.publicBaseUrl}${link} (valid 3 days).`, { subject: 'Staff invitation', purpose: 'invite', sensitive: true }).status;
  res.status(201).json({ link, expires_in_days: 3, email_status: emailed });
});
router.delete('/staff/invites/:id', P('staff.edit'), (req, res) => {
  db.get().prepare('UPDATE staff_invites SET expires_at = ? WHERE id = ? AND used_at IS NULL').run(db.now() - 1, int(req.params.id));
  audit.log(actor(req), 'staff.invite_revoke', 'staff_invite', int(req.params.id), null, null, null, req.ip);
  res.json({ ok: true });
});
router.get('/staff/activity', P('staff.view'), (req, res) => {
  const sid = int(req.query.staff_id);
  res.json({
    activity: db.get().prepare(`SELECT a.id, a.action, a.entity, a.entity_id, a.reason, a.created_at, s.full_name FROM audit_logs a JOIN staff s ON s.id = a.actor_id
      WHERE a.actor_type = 'staff' ${sid ? 'AND a.actor_id = ' + sid : ''} ORDER BY a.id DESC LIMIT 300`).all(),
    summary: db.get().prepare(`SELECT s.id, s.full_name, s.last_login_at, (SELECT COUNT(*) FROM audit_logs a WHERE a.actor_type='staff' AND a.actor_id = s.id AND a.created_at > ?) AS actions_7d
      FROM staff s ORDER BY actions_7d DESC`).all(db.now() - 7 * 86400),
  });
});

// ---------------------------------------------------------------- roles & permissions (Super Admin)
router.get('/roles', P('staff.view'), (req, res) => res.json({ roles: perms.roles(), groups: perms.GROUPS, can_edit: auth.can(req, 'roles.manage') }));
router.post('/roles', P('roles.manage'), (req, res) => {
  const code = str(req.body?.code, 40).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const name = str(req.body?.name, 60);
  if (!/^[a-z][a-z0-9_]{2,39}$/.test(code) || name.length < 2) fail(400, 'validation', 'Enter a role name and a short code (letters, numbers, underscore).');
  if (perms.exists(code)) fail(409, 'validation', 'That role code exists.');
  db.get().prepare('INSERT INTO roles(code, name, description, system, created_at) VALUES (?, ?, ?, 0, ?)').run(code, name, str(req.body?.description, 200) || null, db.now());
  perms.invalidate();
  audit.log(actor(req), 'role.create', 'role', code, null, { name }, null, req.ip);
  res.status(201).json({ code });
});
router.put('/roles/:code/permissions', P('roles.manage'), (req, res) => {
  const code = String(req.params.code);
  if (code === 'super_admin') fail(409, 'locked', 'Super Admin always has every permission.');
  if (!perms.exists(code)) fail(404, 'not_found', 'Role not found.');
  const list = (Array.isArray(req.body?.perms) ? req.body.perms : []).filter((p) => perms.ALL.includes(p));
  const old = perms.permsOf(code);
  db.immediate(() => {
    db.get().prepare('DELETE FROM role_permissions WHERE role = ?').run(code);
    const ins = db.get().prepare('INSERT INTO role_permissions(role, perm) VALUES (?, ?)');
    for (const p of new Set(list)) ins.run(code, p);
  });
  perms.invalidate();
  audit.log(actor(req), 'role.permissions', 'role', code, { perms: old }, { perms: list }, str(req.body?.reason, 300) || null, req.ip);
  res.json({ perms: perms.permsOf(code) });
});
// Per-staff access (v5.9): the Super Admin ticks exactly what one staff member may do. Ticks that match their role are
// stored as nothing; only the differences are kept as switches, so a later role change still applies to the rest.
router.get('/staff/:id/access', P('roles.manage'), (req, res) => {
  const s = db.get().prepare('SELECT id, full_name, username, role FROM staff WHERE id = ?').get(int(req.params.id));
  if (!s) fail(404, 'not_found', 'Staff member not found.');
  const o = perms.overrides(s.id);
  res.json({ staff: { ...s, role_label: perms.roleLabel(s.role) }, groups: perms.GROUPS, role_perms: perms.permsOf(s.role), effective: perms.permsOfStaff(s),
    switches: [...o].map(([perm, allow]) => ({ perm, allow: !!allow })), locked: s.role === 'super_admin' });
});
router.put('/staff/:id/access', P('roles.manage'), (req, res) => {
  const s = db.get().prepare('SELECT id, full_name, role FROM staff WHERE id = ?').get(int(req.params.id));
  if (!s) fail(404, 'not_found', 'Staff member not found.');
  if (s.role === 'super_admin') fail(409, 'locked', 'Super Admin always has every permission.');
  if (s.id === req.staff.id) fail(409, 'locked', 'You cannot change your own access.');
  const want = new Set((Array.isArray(req.body?.perms) ? req.body.perms : []).filter((p) => perms.ALL.includes(p)));
  const role = new Set(perms.permsOf(s.role));
  const before = perms.permsOfStaff(s);
  const t = db.now();
  db.immediate(() => {
    db.get().prepare('DELETE FROM staff_permissions WHERE staff_id = ?').run(s.id);
    const ins = db.get().prepare('INSERT INTO staff_permissions(staff_id, perm, allow, set_by, set_at) VALUES (?, ?, ?, ?, ?)');
    for (const p of perms.ALL) { const w = want.has(p), r = role.has(p); if (w !== r) ins.run(s.id, p, w ? 1 : 0, req.staff.id, t); }
  });
  perms.invalidate();
  const after = perms.permsOfStaff(s);
  audit.log(actor(req), 'staff.access', 'staff', s.id, { perms: before }, { perms: after }, str(req.body?.reason, 300) || null, req.ip);
  res.json({ effective: after });
});
router.delete('/roles/:code', P('roles.manage'), (req, res) => {
  const r = db.get().prepare('SELECT * FROM roles WHERE code = ?').get(String(req.params.code));
  if (!r) fail(404, 'not_found', 'Role not found.');
  if (r.system) fail(409, 'locked', 'Built-in roles cannot be deleted.');
  if (db.get().prepare('SELECT COUNT(*) n FROM staff WHERE role = ?').get(r.code).n) fail(409, 'in_use', 'Move staff to another role first.');
  db.get().prepare('DELETE FROM role_permissions WHERE role = ?').run(r.code);
  db.get().prepare('DELETE FROM roles WHERE code = ?').run(r.code);
  perms.invalidate();
  audit.log(actor(req), 'role.delete', 'role', r.code, r, null, null, req.ip);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- finance (§22)
router.get('/finance/summary', P('finance.view'), (req, res) => res.json(reports.financial(req.query.from, req.query.to)));
const EXP_CATS = ['product_purchase', 'staff_salary', 'electricity', 'maintenance', 'facility', 'marketing', 'other'];
router.get('/expenses', P('expenses.view'), (req, res) => {
  const [f, t] = reports.range(req.query.from, req.query.to);
  res.json({ from: f, to: t, categories: EXP_CATS,
    expenses: db.get().prepare(`SELECT e.*, s.full_name AS staff_name FROM expenses e LEFT JOIN staff s ON s.id = e.staff_id WHERE business_date BETWEEN ? AND ? ORDER BY business_date DESC, id DESC`).all(f, t),
    other_revenue: db.get().prepare(`SELECT o.*, s.full_name AS staff_name FROM other_revenue o LEFT JOIN staff s ON s.id = o.staff_id WHERE business_date BETWEEN ? AND ? ORDER BY business_date DESC, id DESC`).all(f, t) });
});
function expenseInput(b) {
  const v = { category: str(b.category, 30), amount: int(b.amount), business_date: str(b.business_date, 10) || time.businessDate(), description: str(b.description, 300),
    paid_to: str(b.paid_to, 80) || null, method: str(b.method, 20) || null };
  const e = {};
  if (!EXP_CATS.includes(v.category)) e.category = 'Choose a category.';
  if (!v.amount || v.amount <= 0) e.amount = 'Enter the amount.';
  if (!time.isValidDate(v.business_date)) e.business_date = 'Invalid date.';
  if (v.description.length < 3) e.description = 'Describe the expense.';
  if (Object.keys(e).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: e });
  return v;
}
router.post('/expenses', P('expenses.edit'), (req, res) => {
  const v = expenseInput(req.body || {});
  const id = db.get().prepare(`INSERT INTO expenses(category, amount, business_date, description, paid_to, method, staff_id, created_at, updated_at) VALUES (@category, @amount, @business_date, @description, @paid_to, @method, @s, @t, @t)`)
    .run({ ...v, s: req.staff.id, t: db.now() }).lastInsertRowid;
  audit.log(actor(req), 'expense.create', 'expense', id, null, v, null, req.ip);
  res.status(201).json({ id });
});
router.patch('/expenses/:id', P('expenses.edit'), (req, res) => {
  const old = db.get().prepare('SELECT * FROM expenses WHERE id = ?').get(int(req.params.id));
  if (!old) fail(404, 'not_found', 'Expense not found.');
  if (old.status === 'void') fail(409, 'void', 'A void expense cannot be edited.');
  const v = expenseInput({ ...old, ...req.body });
  db.get().prepare('UPDATE expenses SET category=@category, amount=@amount, business_date=@business_date, description=@description, paid_to=@paid_to, method=@method, updated_at=@t WHERE id=@id').run({ ...v, t: db.now(), id: old.id });
  audit.log(actor(req), 'expense.update', 'expense', old.id, old, v, str(req.body?.reason, 300) || null, req.ip);
  res.json({ ok: true });
});
router.post('/expenses/:id/void', P('expenses.edit'), (req, res) => {
  const reason = str(req.body?.reason, 300);
  if (!reason) fail(400, 'reason_required', 'Please give a reason.');
  const r = db.get().prepare(`UPDATE expenses SET status = 'void', void_reason = ?, updated_at = ? WHERE id = ? AND status = 'active'`).run(reason, db.now(), int(req.params.id));
  if (!r.changes) fail(404, 'not_found', 'Expense not found or already void.');
  audit.log(actor(req), 'expense.void', 'expense', int(req.params.id), null, { status: 'void' }, reason, req.ip);
  res.json({ ok: true });
});
router.post('/other-revenue', P('expenses.edit'), (req, res) => {
  const b = req.body || {};
  const v = { category: b.category === 'membership' ? 'membership' : 'other', amount: int(b.amount), business_date: str(b.business_date, 10) || time.businessDate(), description: str(b.description, 300), method: str(b.method, 20) || null };
  if (!v.amount || v.amount <= 0 || v.description.length < 3 || !time.isValidDate(v.business_date)) fail(400, 'validation', 'Enter amount, date and description.');
  const id = db.get().prepare('INSERT INTO other_revenue(category, amount, business_date, description, method, staff_id, created_at) VALUES (@category, @amount, @business_date, @description, @method, @s, @t)').run({ ...v, s: req.staff.id, t: db.now() }).lastInsertRowid;
  audit.log(actor(req), 'revenue.create', 'other_revenue', id, null, v, null, req.ip);
  res.status(201).json({ id });
});
router.post('/other-revenue/:id/void', P('expenses.edit'), (req, res) => {
  const reason = str(req.body?.reason, 300);
  if (!reason) fail(400, 'reason_required', 'Please give a reason.');
  const r = db.get().prepare(`UPDATE other_revenue SET status = 'void', void_reason = ? WHERE id = ? AND status = 'active'`).run(reason, int(req.params.id));
  if (!r.changes) fail(404, 'not_found', 'Entry not found or already void.');
  audit.log(actor(req), 'revenue.void', 'other_revenue', int(req.params.id), null, null, reason, req.ip);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- reports (§20 O) with CSV export
const REPORT_PERMS = { loyalty: 'customers.view', revenue: 'finance.view', financial: 'finance.view', payments: 'payments.view', refunds: 'payments.view', expenses: 'expenses.view' };
router.get('/reports/:type', P('reports.view'), (req, res) => {
  const type = String(req.params.type);
  if (REPORT_PERMS[type] && !auth.can(req, REPORT_PERMS[type])) fail(403, 'forbidden', 'You do not have permission for this report.');
  const r = reports.run(type, req.query.from, req.query.to);
  if (!r) fail(404, 'not_found', 'Unknown report.');
  if (req.query.format === 'csv') {
    if (!auth.can(req, 'reports.export')) fail(403, 'forbidden', 'You do not have permission to export reports.');
    audit.log(actor(req), 'report.export', 'report', type, null, { from: r.from, to: r.to, rows: r.rows.length }, null, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nexus7-${type}-${r.from}-to-${r.to}.csv"`);
    return res.send(reports.csv(r));
  }
  if (req.query.format === 'json') {
    if (!auth.can(req, 'reports.export')) fail(403, 'forbidden', 'You do not have permission to export reports.');
    audit.log(actor(req), 'report.export', 'report', type, null, { from: r.from, to: r.to, rows: r.rows.length, format: 'json' }, null, req.ip);
    res.setHeader('Content-Disposition', `attachment; filename="nexus7-${type}-${r.from || 'all'}-to-${r.to || 'all'}.json"`);
    return res.type('application/json').send(JSON.stringify(r, null, 2));
  }
  res.json(r);
});

// ---------------------------------------------------------------- notifications: providers, outbox, event switches (§23)
router.get('/messaging', P('notifications.view'), (req, res) => {
  const s = settings.getAll();
  const superAdmin = req.staff.role === 'super_admin';
  res.json({
    providers: messaging.providerStatus(), events: require('../notify').EVENTS, notify_events: s.notify_events || {},
    config: { sms_provider: s.sms_provider, sms_http_url: s.sms_http_url, sms_http_method: s.sms_http_method, sms_http_body: s.sms_http_body, sms_sender_id: s.sms_sender_id,
      sms_api_key_set: !!messaging.secret('sms_api_key'), email_provider: s.email_provider, email_http_url: s.email_http_url, email_from: s.email_from, email_api_key_set: !!messaging.secret('email_api_key'),
      email_smtp_host: s.email_smtp_host, email_smtp_port: s.email_smtp_port, email_smtp_user: s.email_smtp_user, email_from_name: s.email_from_name, email_smtp_pass_set: !!messaging.secret('email_smtp_pass'),
      reminder_minutes_before: s.reminder_minutes_before, sms_module_enabled: s.sms_module_enabled === true },
    outbox: db.get().prepare('SELECT * FROM outbox_messages ORDER BY id DESC LIMIT 200').all().map((m) => ({ ...m, body: m.sensitive && !superAdmin ? m.body.replace(/\b\d{6}\b/g, '••••••').replace(/(reset|invite)=[\w-]+/g, '$1=•••') : m.body })),
    can_manage: auth.can(req, 'notifications.manage'),
  });
});
router.patch('/messaging', P('notifications.manage'), (req, res) => {
  const b = req.body || {};
  const set = (k, v) => settings.set(k, v, req.staff.id);
  if (b.sms_module_enabled !== undefined) set('sms_module_enabled', b.sms_module_enabled === true);
  if (b.sms_provider !== undefined) set('sms_provider', b.sms_provider === 'http' ? 'http' : 'none');
  if (b.email_provider !== undefined) set('email_provider', ['http', 'smtp'].includes(b.email_provider) ? b.email_provider : 'none');
  if (b.email_smtp_host !== undefined) { const v = str(b.email_smtp_host, 120).toLowerCase(); if (v && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) fail(400, 'validation', 'Enter a mail server name like smtp.gmail.com'); set('email_smtp_host', v || 'smtp.gmail.com'); }
  if (b.email_smtp_port !== undefined) { const v = int(b.email_smtp_port); if (![465, 587].includes(v)) fail(400, 'validation', 'Port must be 465 or 587.'); set('email_smtp_port', v); }
  if (b.email_smtp_user !== undefined) { const v = b.email_smtp_user ? normEmail(b.email_smtp_user) : ''; if (b.email_smtp_user && !v) fail(400, 'validation', 'Enter the sending Gmail address.'); set('email_smtp_user', v); }
  if (b.email_from_name !== undefined) set('email_from_name', str(b.email_from_name, 80) || 'Nexus7 Arena');
  if (b.email_smtp_pass !== undefined) set('email_smtp_pass', String(b.email_smtp_pass || '').replace(/\s+/g, '').slice(0, 200));
  for (const k of ['sms_http_url', 'email_http_url']) if (b[k] !== undefined) { const v = str(b[k], 500); if (v && !/^https:\/\//.test(v)) fail(400, 'validation', 'Provider URLs must start with https://'); set(k, v); }
  if (b.sms_http_method !== undefined) set('sms_http_method', b.sms_http_method === 'POST' ? 'POST' : 'GET');
  if (b.sms_http_body !== undefined) set('sms_http_body', str(b.sms_http_body, 500));
  if (b.sms_sender_id !== undefined) set('sms_sender_id', str(b.sms_sender_id, 20));
  if (b.email_from !== undefined) set('email_from', str(b.email_from, 120));
  if (b.reminder_minutes_before !== undefined) { const m = int(b.reminder_minutes_before); if (!m || m < 5 || m > 1440) fail(400, 'validation', 'Reminder must be 5–1440 minutes.'); set('reminder_minutes_before', m); }
  if (b.notify_events && typeof b.notify_events === 'object') set('notify_events', Object.fromEntries(Object.entries(b.notify_events).map(([k, v]) => [String(k).slice(0, 60), !!v])));
  // Secrets: stored server-side, never returned.
  if (b.sms_api_key !== undefined) set('sms_api_key', str(b.sms_api_key, 300));
  if (b.email_api_key !== undefined) set('email_api_key', str(b.email_api_key, 300));
  // Any change to a provider resets its "tested" state: it must be tested again.
  if (['sms_provider', 'sms_http_url', 'sms_api_key', 'sms_http_method', 'sms_http_body'].some((k) => b[k] !== undefined)) set('sms_last_test', null);
  if (['email_provider', 'email_http_url', 'email_api_key', 'email_smtp_host', 'email_smtp_port', 'email_smtp_user', 'email_smtp_pass'].some((k) => b[k] !== undefined)) set('email_last_test', null);
  audit.log(actor(req), 'messaging.update', 'settings', 'messaging', null, Object.fromEntries(Object.keys(b).map((k) => [k, /key|pass/.test(k) ? '(secret changed)' : b[k]])), null, req.ip);
  res.json({ ok: true, providers: messaging.providerStatus() });
});
router.post('/messaging/test', P('notifications.manage'), asyncH(async (req, res) => {
  const ch = req.body?.channel === 'email' ? 'email' : 'sms';
  const to = ch === 'sms' ? normMobile(req.body?.to) : normEmail(req.body?.to);
  if (!to) fail(400, 'validation', ch === 'sms' ? 'Enter a mobile number to test.' : 'Enter an email to test.');
  const r = await messaging.test(ch, to, req.staff.id);
  audit.log(actor(req), 'messaging.test', 'settings', ch, null, { ok: r.ok }, r.detail, req.ip);
  res.json(r);
}));

// ---------------------------------------------------------------- security (§20 P)
router.get('/security', P('security.manage'), (req, res) => {
  const s = settings.getAll();
  res.json({
    settings: Object.fromEntries(['go_live', 'staff_2fa_required', 'staff_session_hours', 'customer_session_days', 'password_min_length', 'login_attempts_limit', 'otp_test_mode', 'otp_per_hour_per_number', 'otp_per_hour_per_ip', 'human_check', 'turnstile_site_key'].map((k) => [k, s[k]])),
    turnstile_secret_set: !!messaging.secret('turnstile_secret'),
    staff_verification: { required: !!settings.get('staff_email_verification_required'), default_email: settings.get('staff_default_email') || '',
      unverified: db.get().prepare(`SELECT COUNT(*) n FROM staff WHERE status = 'active' AND role <> 'super_admin' AND email_verified_at IS NULL`).get().n },
    login_alert: { email: settings.get('staff_login_alert_email') || '', from_env: !settings.get('staff_login_alert_email') && !!process.env.STAFF_LOGIN_ALERT_EMAIL,
      email_provider: messaging.providerStatus().email,
      recent: db.get().prepare(`SELECT status, created_at, sent_at, error FROM outbox_messages WHERE purpose = 'staff_login_alert' ORDER BY id DESC LIMIT 5`).all() },
    // v8.22: one sign-in address for every role (the Super Admin too)
    staff_url: require('../adminGate').staffEntranceUrl(), staff_path_from_env: require('../adminGate').staffFromEnv(),
    sessions: db.get().prepare(`SELECT s.id_hash, s.subject_type, s.subject_id, s.created_at, s.last_seen_at, s.expires_at, s.ip, s.user_agent, COALESCE(st.full_name, c.full_name) AS name
      FROM sessions s LEFT JOIN staff st ON s.subject_type = 'staff' AND st.id = s.subject_id LEFT JOIN customers c ON s.subject_type = 'customer' AND c.id = s.subject_id
      WHERE s.subject_type IN ('staff','customer') ORDER BY s.last_seen_at DESC LIMIT 200`).all().map((x) => ({ ...x, id_hash: x.id_hash.slice(0, 16) })),
    logins: db.get().prepare('SELECT * FROM login_events ORDER BY id DESC LIMIT 200').all(),
    failed_24h: db.get().prepare('SELECT COUNT(*) n FROM login_events WHERE success = 0 AND created_at > ?').get(db.now() - 86400).n,
    staff_2fa: db.get().prepare(`SELECT id, full_name, role, totp_enabled FROM staff WHERE status = 'active' ORDER BY role`).all(),
  });
});
router.patch('/security', P('security.manage'), (req, res) => {
  const b = req.body || {};
  const old = settings.getAll();
  const ch = {};
  const num = (k, min, max) => { if (b[k] === undefined) return; const v = int(b[k]); if (v == null || v < min || v > max) fail(400, 'validation', `${k.replace(/_/g, ' ')} must be ${min}–${max}.`); ch[k] = v; };
  for (const k of ['go_live', 'staff_2fa_required', 'otp_test_mode']) if (b[k] !== undefined) ch[k] = !!b[k];
  num('staff_session_hours', 1, 72); num('customer_session_days', 1, 90); num('password_min_length', 8, 64); num('login_attempts_limit', 3, 50); num('otp_per_hour_per_number', 1, 20); num('otp_per_hour_per_ip', 1, 100);
  if (b.human_check !== undefined) { if (!['builtin', 'turnstile', 'off'].includes(b.human_check)) fail(400, 'validation', 'Unknown bot check.'); ch.human_check = b.human_check; }
  if (b.turnstile_site_key !== undefined) ch.turnstile_site_key = str(b.turnstile_site_key, 120);
  if (b.turnstile_secret !== undefined) settings.set('turnstile_secret', str(b.turnstile_secret, 200), req.staff.id);
  if (b.staff_default_email !== undefined) {
    const raw = str(b.staff_default_email, 200).trim();
    const em = raw ? normEmail(raw) : '';
    if (raw && !em) fail(400, 'validation', 'Enter a valid default Gmail address.');
    const before = settings.get('staff_default_email') || '';
    settings.set('staff_default_email', em, req.staff.id);
    const la = require('../loginAlert');
    audit.log(actor(req), 'security.staff_default_email', 'settings', 'staff_default_email', { email: la.mask(before) }, { email: la.mask(em) }, null, req.ip);
  }
  if (b.staff_email_verification_required !== undefined) {
    const on = !!b.staff_email_verification_required;
    // Only once e-mail really works: otherwise nobody could ever confirm and staff would be locked out.
    if (on && !messaging.providerStatus().email.tested_ok) fail(409, 'email_not_tested', 'Connect Gmail and send a successful test e-mail first (Settings > Notifications); otherwise staff could not confirm and would be locked out.');
    settings.set('staff_email_verification_required', on, req.staff.id);
    audit.log(actor(req), 'security.staff_email_verification', 'settings', 'staff_email_verification_required', null, { required: on }, null, req.ip);
  }
  if (b.login_alert_email !== undefined) {
    const raw = str(b.login_alert_email, 200).trim();
    const em = raw ? normEmail(raw) : '';
    if (raw && !em) fail(400, 'validation', 'Enter a valid e-mail address for sign-in alerts.');
    const la = require('../loginAlert');
    const before = settings.get('staff_login_alert_email') || '';
    settings.set('staff_login_alert_email', em, req.staff.id);
    // The address is private: the audit log only keeps a masked form.
    audit.log(actor(req), 'security.login_alert_email', 'settings', 'staff_login_alert_email', { email: la.mask(before) }, { email: la.mask(em) }, null, req.ip);
  }
  if (ch.go_live === true && !old.go_live) {
    const sample = db.get().prepare('SELECT 1 FROM bookings WHERE is_sample = 1 UNION SELECT 1 FROM customers WHERE is_sample = 1 UNION SELECT 1 FROM products WHERE is_sample = 1 AND deleted_at IS NULL LIMIT 1').get();
    if (sample && !b.confirm_sample) fail(409, 'sample_data', 'Some SAMPLE data is still in the database (e.g. the SAMPLE Sports Gear items: Products → "Remove SAMPLE items"). Remove it first, or confirm to go live anyway.');
  }
  for (const [k, v] of Object.entries(ch)) settings.set(k, v, req.staff.id);
  audit.log(actor(req), 'security.update', 'settings', 'security', Object.fromEntries(Object.keys(ch).map((k) => [k, old[k]])), ch, str(b.reason, 300) || null, req.ip);
  res.json({ ok: true });
});
router.post('/security/sessions/revoke', P('security.manage'), (req, res) => {
  const prefix = str(req.body?.id, 16);
  const type = req.body?.subject_type, sid = int(req.body?.subject_id);
  let n = 0;
  if (prefix && /^[0-9a-f]{16}$/.test(prefix)) n = db.get().prepare(`DELETE FROM sessions WHERE substr(id_hash, 1, 16) = ? AND id_hash <> ?`).run(prefix, req.staffSession.id_hash).changes;
  else if (['staff', 'customer'].includes(type) && sid) n = db.get().prepare(`DELETE FROM sessions WHERE subject_type = ? AND subject_id = ? AND id_hash <> ?`).run(type, sid, req.staffSession.id_hash).changes;
  audit.log(actor(req), 'security.revoke_sessions', 'session', prefix || `${type}:${sid}`, null, { revoked: n }, null, req.ip);
  res.json({ revoked: n });
});

// v8.1 Own staff profile (any staff, own record only): e-mail, phone, department, branch, photo; own shift, check-in and
// activity records. Partial updates: only the fields sent change; an empty value removes an optional field.
router.patch('/me/profile', (req, res) => {
  const b = req.body || {};
  const cur = db.get().prepare('SELECT * FROM staff WHERE id = ?').get(req.staff.id);
  const next = { email: cur.email, mobile: cur.mobile, department: cur.department || null, branch: cur.branch || null };
  const e = {};
  if (b.email !== undefined) {
    const raw = String(b.email || '').trim();
    if (!raw) next.email = null;
    else { const em = normEmail(raw); if (!em) e.email = 'Enter a valid e-mail address.'; else next.email = em; }
  }
  if (b.mobile !== undefined) {
    const raw = String(b.mobile || '').trim();
    if (!raw) next.mobile = null;
    else { const m = normMobile(raw); if (!m) e.mobile = 'Enter a Bangladesh mobile number (01XXXXXXXXX).'; else next.mobile = m; }
  }
  for (const k of ['department', 'branch']) if (b[k] !== undefined) { const v = str(b[k], 61).trim(); if (v.length > 60) e[k] = 'Use 60 characters or fewer.'; else next[k] = v || null; }
  const unknown = Object.keys(b).filter((k) => !['email', 'mobile', 'department', 'branch'].includes(k));
  if (unknown.length) e[unknown[0]] = 'This field cannot be changed here.';
  if (Object.keys(e).length) fail(400, 'validation', Object.values(e)[0], { fields: e });
  if (next.email && next.email !== cur.email && db.get().prepare('SELECT 1 FROM staff WHERE email = ? AND id <> ?').get(next.email, cur.id)) fail(409, 'validation', 'That e-mail is used by another staff account.', { fields: { email: 'Already used.' } });
  db.get().prepare(`UPDATE staff SET email = ?, mobile = ?, department = ?, branch = ?,
      email_verified_at = CASE WHEN ? IS NOT email THEN NULL ELSE email_verified_at END, email_verified_to = CASE WHEN ? IS NOT email THEN NULL ELSE email_verified_to END WHERE id = ?`)
    .run(next.email, next.mobile, next.department, next.branch, next.email, next.email, cur.id);
  audit.log(actor(req), 'staff.profile_update', 'staff', cur.id, { email: cur.email, mobile: cur.mobile, department: cur.department || null, branch: cur.branch || null }, next, null, req.ip);
  res.json({ staff: require('./authRoutes').staffMe(db.get().prepare('SELECT * FROM staff WHERE id = ?').get(cur.id)) });
});
router.post('/me/photo', raw, asyncH(async (req, res) => {
  let crop = null; try { crop = req.headers['x-crop'] ? JSON.parse(req.headers['x-crop']) : null; } catch { crop = null; }
  const out = await media.processImage(req.body, { crop, aspect: '1:1', maxWidth: 480, prefix: 'staff' });
  const src = `${out.base}-${out.sizes[out.sizes.length - 1]}.webp`;
  db.get().prepare('UPDATE staff SET photo = ? WHERE id = ?').run(src, req.staff.id);
  audit.log(actor(req), 'staff.photo_change', 'staff', req.staff.id, null, null, null, req.ip);
  res.json({ photo: src });
}));
router.delete('/me/photo', (req, res) => {
  db.get().prepare('UPDATE staff SET photo = NULL WHERE id = ?').run(req.staff.id);
  audit.log(actor(req), 'staff.photo_remove', 'staff', req.staff.id, null, null, null, req.ip);
  res.json({ ok: true });
});
router.get('/me/records', (req, res) => {
  const d = db.get(), id = req.staff.id;
  const shifts = d.prepare('SELECT id, business_date, opened_at, closed_at, difference, status FROM pos_shifts WHERE staff_id = ? ORDER BY id DESC LIMIT 30').all(id);
  const checkins = d.prepare(`SELECT b.reference, a.name_en activity_name, b.checked_in_at at FROM bookings b JOIN activities a ON a.code = b.activity WHERE b.checked_in_by = ? AND b.checked_in_at IS NOT NULL
    UNION SELECT b.reference, a.name_en, v.used_at FROM vouchers v JOIN bookings b ON b.id = v.booking_id JOIN activities a ON a.code = b.activity WHERE v.used_by = ? AND v.used_at IS NOT NULL
    ORDER BY at DESC LIMIT 30`).all(id, id);
  const activity = d.prepare(`SELECT action, entity, entity_id, created_at FROM audit_logs WHERE actor_type = 'staff' AND actor_id = ? ORDER BY id DESC LIMIT 50`).all(id);
  res.json({ shifts, checkins, activity });
});

// Own 2FA (any staff)
router.post('/me/2fa/setup', asyncH(async (req, res) => {
  const sec = totp.secret();
  db.get().prepare('UPDATE staff SET totp_secret = ?, totp_enabled = 0 WHERE id = ?').run(sec, req.staff.id);
  const uri = totp.uri(sec, req.staff.username, settings.get('business_name') || 'Nexus7');
  res.json({ secret: sec, uri, qr_svg: await QRCode.toString(uri, { type: 'svg', margin: 1 }) });
}));
router.post('/me/2fa/enable', (req, res) => {
  const s = db.get().prepare('SELECT totp_secret FROM staff WHERE id = ?').get(req.staff.id);
  if (!s.totp_secret || !totp.verify(s.totp_secret, req.body?.code)) fail(400, 'validation', 'That code is not right. Check the time on your phone and try again.', { fields: { code: 'Wrong code.' } });
  db.get().prepare('UPDATE staff SET totp_enabled = 1 WHERE id = ?').run(req.staff.id);
  audit.log(actor(req), 'staff.2fa_enable', 'staff', req.staff.id, null, null, null, req.ip);
  res.json({ ok: true });
});
router.post('/me/2fa/disable', asyncH(async (req, res) => {
  if (settings.get('staff_2fa_required')) fail(409, 'required', 'Two-factor authentication is required for all staff.');
  const s = db.get().prepare('SELECT password_hash FROM staff WHERE id = ?').get(req.staff.id);
  if (!(await auth.checkPassword(String(req.body?.password || ''), s.password_hash))) fail(400, 'validation', 'Password is incorrect.', { fields: { password: 'Incorrect.' } });
  db.get().prepare('UPDATE staff SET totp_enabled = 0, totp_secret = NULL WHERE id = ?').run(req.staff.id);
  audit.log(actor(req), 'staff.2fa_disable', 'staff', req.staff.id, null, null, null, req.ip);
  res.json({ ok: true });
}));
router.post('/me/password', asyncH(async (req, res) => {
  const s = db.get().prepare('SELECT password_hash FROM staff WHERE id = ?').get(req.staff.id);
  if (!(await auth.checkPassword(String(req.body?.current_password || ''), s.password_hash))) fail(400, 'validation', 'Current password is incorrect.', { fields: { current_password: 'Incorrect.' } });
  const e = auth.validatePassword(req.body?.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  db.get().prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(await auth.hashPassword(req.body.new_password), req.staff.id);
  db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'staff' AND subject_id = ? AND id_hash <> ?`).run(req.staff.id, req.staffSession.id_hash);
  audit.log(actor(req), 'staff.password_change', 'staff', req.staff.id, null, null, null, req.ip);
  res.json({ ok: true });
}));

/**
 * Signed-in staff who forgot their current password: a one-hour reset link goes to their Gmail (or, for staff without
 * Gmail, the Super Admin's default Gmail). Before go-live with no e-mail connected, the link is shown on screen (test mode).
 */
router.post('/me/forgot-password', require('../ratelimit').perIp('staff_self_forgot', 5, 3600), (req, res) => {
  const s = db.get().prepare('SELECT id, email, role FROM staff WHERE id = ?').get(req.staff.id);
  const to = s.email || (s.role !== 'super_admin' ? settings.get('staff_default_email') : '') || '';
  const emailReady = messaging.providerStatus().email.configured;
  const testMode = !settings.get('go_live');
  if (!to && !testMode) fail(409, 'no_email', 'There is no Gmail on your account. Ask the Super Admin to reset your password from Staff & Roles.');
  if (!emailReady && !testMode) fail(409, 'email_off', 'E-mail is not connected yet, so no link can be sent. Ask the Super Admin to reset your password from Staff & Roles.');
  const token = randomToken(24);
  db.get().prepare('INSERT INTO password_resets(token_hash, subject_type, subject_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(sha256(token), 'staff', s.id, 'self', db.now(), db.now() + 3600);
  const link = `${require('../adminGate').urlFor(s.role, 'login.html')}#reset=${token}`;
  audit.log(actor(req), 'staff.forgot_self', 'staff', s.id, null, null, null, req.ip);
  if (emailReady && to) {
    messaging.send('email', to, `Reset your staff password: ${link} (valid 1 hour). If you did not ask for this, ignore this e-mail.`, { subject: 'Password reset', purpose: 'staff_reset', sensitive: true });
    const [u, d] = to.split('@');
    return res.json({ ok: true, sent: true, to_hint: `${u.slice(0, 2)}***@${d}` });
  }
  res.json({ ok: true, sent: false, test_mode: true, test_link: link });
});

// ---------------------------------------------------------------- backup & recovery
const backupFiles = () => (fs.existsSync(config.backupDir) ? fs.readdirSync(config.backupDir).filter((f) => /^nexus7-\d{8}-\d{6}\.db$/.test(f)).sort().reverse() : [])
  .map((f) => { const st = fs.statSync(path.join(config.backupDir, f)); return { file: f, size: st.size, created_at: Math.floor(st.mtimeMs / 1000) }; });
router.get('/backups', P('backup.manage'), (req, res) => res.json({ nightly: settings.get('nightly_last') || null, nightly_at: '02:05', backups: backupFiles(), daily: config.backupDaily, keep: config.backupKeep, dir: path.relative(config.root, config.backupDir) || config.backupDir }));
// v8.3.1 software updates from GitHub (Super Admin). Status is read-only; "update" makes a backup first.
router.get('/system/update', P('backup.manage'), asyncH(async (req, res) => res.json(await require('../updater').status())));
router.post('/system/update', P('security.manage'), asyncH(async (req, res) => {
  const u = require('../updater');
  if (req.body && typeof req.body.auto === 'boolean') {
    settings.set('auto_update', req.body.auto, req.staff.id);
    audit.log(actor(req), 'system.auto_update', 'system', 'update', null, { auto: req.body.auto }, null, req.ip);
    return res.json(await u.status({ offline: true }));
  }
  try {
    const r = await u.apply({ actor: actor(req), reason: 'manual', ip: req.ip });
    res.json({ ok: true, result: r });
  } catch (e) {
    res.status(e.status || 500).json({ error: 'update_failed', message: e.message, result: e.result || null });
  }
}));
router.post('/system/nightly-check', P('backup.manage'), (req, res) => {
  audit.log(actor(req), 'system.nightly_check_manual', 'system', 'nightly', null, null, null, req.ip);
  res.json({ nightly: require('../nightly').run({ reason: 'manual' }) });
});
router.post('/backups', P('backup.manage'), (req, res) => {
  const f = require('../../scripts/backup').run();
  audit.log(actor(req), 'backup.create', 'backup', path.basename(f), null, null, null, req.ip);
  res.status(201).json({ file: path.basename(f), backups: backupFiles() });
});
// v8.29 Google Drive backup (src/driveBackup.js). Secrets are written here and never read back.
const drive = () => require('../driveBackup');
const superRestore = (req) => { if (req.staff.role !== 'super_admin') fail(403, 'forbidden', 'Only the Super Admin can restore a backup.'); };
router.get('/backups/drive', P('backup.manage'), (req, res) => res.json(drive().status()));
router.post('/backups/drive/setup', P('backup.manage'), (req, res) => {
  const b = req.body || {};
  drive().setClient({ client_id: b.client_id, client_secret: b.client_secret }, req.staff.id);
  audit.log(actor(req), 'backup.drive_setup', 'system', 'gdrive', null, { client_id: drive().status().client_id, secret_changed: !!String(b.client_secret || '').trim() }, null, req.ip);
  res.json(drive().status());
});
router.post('/backups/drive/connect', P('backup.manage'), asyncH(async (req, res) => res.json(await drive().connect((req.body || {}).code, { staff: req.staff, ip: req.ip }))));
router.post('/backups/drive/disconnect', P('backup.manage'), asyncH(async (req, res) => res.json(await drive().disconnect({ staff: req.staff, ip: req.ip }))));
router.patch('/backups/drive', P('backup.manage'), (req, res) => {
  const b = req.body || {};
  res.json(drive().setOptions({ enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined, keep: b.keep }, req.staff.id));
});
router.post('/backups/drive/run', P('backup.manage'), asyncH(async (req, res) => {
  const last = await drive().backupNow({ reason: 'manual', staff: req.staff, ip: req.ip });
  res.status(201).json({ last, status: drive().status() });
}));
router.get('/backups/drive/list', P('backup.manage'), asyncH(async (req, res) => { superRestore(req); res.json({ backups: await drive().listBackups(), fresh: drive().isFresh() }); }));
router.post('/backups/drive/restore', P('backup.manage'), asyncH(async (req, res) => {
  superRestore(req);
  const b = req.body || {};
  const out = await drive().restoreFromDrive(str(b.file_id, 200), { confirm: String(b.confirm || ''), staff: req.staff, ip: req.ip });
  res.json(out); // the sessions table was not restored: every one signs in again (the next request answers 401)
}));
// Exports (Super Admin): database as JSON (secrets removed) and the full source code as one Markdown file.
const superOnly = (req) => { if (!['super_admin', 'admin'].includes(req.staff.role)) fail(403, 'forbidden', 'Only the Super Admin or Admin can export.'); };
router.get('/export/database', P('backup.manage'), (req, res) => {
  superOnly(req);
  const data = require('../exporter').databaseJson();
  audit.log(actor(req), 'export.database', 'system', 'database', null, { tables: data.totalTables, records: data.totalRecords }, null, req.ip);
  res.setHeader('Content-Disposition', `attachment; filename="nexus7-database-${new Date().toISOString().slice(0, 10)}.json"`);
  res.type('application/json').send(JSON.stringify(data, null, 2));
});
router.get('/export/codebase', P('backup.manage'), (req, res) => {
  if (req.staff.role !== 'super_admin') fail(403, 'forbidden', 'Only the Super Admin can export the code.');
  const out = require('../exporter').codeMarkdown();
  audit.log(actor(req), 'export.codebase', 'system', 'codebase', null, { files: out.files }, null, req.ip);
  res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
  res.type('text/markdown; charset=utf-8').send(out.content);
});
router.get('/backups/:file', P('backup.manage'), (req, res) => {
  const f = String(req.params.file);
  if (!/^nexus7-\d{8}-\d{6}\.db$/.test(f) || !fs.existsSync(path.join(config.backupDir, f))) fail(404, 'not_found', 'Backup not found.');
  audit.log(actor(req), 'backup.download', 'backup', f, null, null, null, req.ip);
  res.download(path.join(config.backupDir, f));
});

// ---------------------------------------------------------------- brand (logo, favicon, colours) — live preview in the UI
router.get('/brand', P('settings.view'), (req, res) => res.json({ brand: brand.status(), can_edit: auth.can(req, 'brand.manage') }));
router.post('/brand/upload/:kind', P('brand.manage'), raw, asyncH(async (req, res) => res.json({ brand: await brand.upload(String(req.params.kind), req.body, req.staff, req.ip) })));
router.patch('/brand/colors', P('brand.manage'), asyncH(async (req, res) => res.json({ brand: await brand.setColors(req.body || {}, req.staff, req.ip) })));
router.post('/brand/variant/:name', P('brand.manage'), asyncH(async (req, res) => res.json({ brand: await brand.selectVariant(String(req.params.name), req.staff, req.ip) })));
router.post('/brand/reset', P('brand.manage'), asyncH(async (req, res) => res.json({ brand: await brand.resetPlaceholder(req.staff, req.ip) })));

// ---------------------------------------------------------------- media (every site image replaceable)
router.get('/media', P('settings.view'), (req, res) => res.json({ slots: media.adminList(), can_edit: auth.can(req, 'media.manage'), widths: media.WIDTHS }));
router.post('/media/:slot', P('media.manage'), raw, asyncH(async (req, res) => {
  let crop = null; try { crop = req.headers['x-crop'] ? JSON.parse(req.headers['x-crop']) : null; } catch { crop = null; }
  const dec = (h) => { try { return h ? decodeURIComponent(String(h)).slice(0, 200) : null; } catch { return null; } };
  const slot = await media.replaceSlot(String(req.params.slot), req.body, { crop, alt_en: dec(req.headers['x-alt-en']), alt_bn: dec(req.headers['x-alt-bn']), staffId: req.staff.id, originalName: dec(req.headers['x-filename']) });
  audit.log(actor(req), 'media.replace', 'media_slot', req.params.slot, null, { src: slot.image?.src }, null, req.ip);
  res.json({ slot });
}));
/** Generic image upload (tournament banners etc.): returns the WebP path to store on the record. */
router.post('/uploads/image', P('media.manage'), raw, asyncH(async (req, res) => {
  let crop = null; try { crop = req.headers['x-crop'] ? JSON.parse(req.headers['x-crop']) : null; } catch { crop = null; }
  const out = await media.processImage(req.body, { crop, aspect: String(req.headers['x-aspect'] || '') || null, prefix: 'upload' });
  db.get().prepare('INSERT INTO media_uploads(path, width, height, sizes, purpose, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(out.base, out.width, out.height, JSON.stringify(out.sizes), String(req.headers['x-purpose'] || 'upload').slice(0, 40), req.staff.id, db.now());
  res.json({ src: `${out.base}-${out.sizes[out.sizes.length - 1]}.webp`, ...out });
}));
router.patch('/media/:slot', P('media.manage'), (req, res) => {
  media.updateAlt(String(req.params.slot), { alt_en: str(req.body?.alt_en, 200), alt_bn: str(req.body?.alt_bn, 200) }, req.staff.id);
  audit.log(actor(req), 'media.alt', 'media_slot', req.params.slot, null, null, null, req.ip);
  res.json({ ok: true });
});
router.post('/media/:slot/:action', P('media.manage'), (req, res, next) => {
  if (!['restore', 'clear'].includes(req.params.action)) return next();
  if (req.params.action === 'restore') media.restoreDefault(String(req.params.slot), req.staff.id); else media.clearSlot(String(req.params.slot), req.staff.id);
  audit.log(actor(req), `media.${req.params.action}`, 'media_slot', req.params.slot, null, null, null, req.ip);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- live facility snapshots (home page, v8.18)
const live = require('../livePhotos');
router.get('/live-photos', P('settings.view'), (req, res) => res.json({ photos: live.adminList(), can_edit: auth.can(req, 'media.manage'), activities: db.get().prepare('SELECT code, name_en, name_bn FROM activities ORDER BY sort').all() }));
router.post('/live-photos', P('media.manage'), raw, asyncH(async (req, res) => {
  const dec = (v) => { try { return v ? decodeURIComponent(String(v)).slice(0, 200) : ''; } catch { return ''; } };
  const photo = await live.create(req.body, { facility_tag: dec(req.headers['x-facility-tag']), caption_en: dec(req.headers['x-caption-en']), caption_bn: dec(req.headers['x-caption-bn']) }, req.staff.id);
  audit.log(actor(req), 'live_photo.upload', 'live_facility_photo', String(photo.id), null, { tag: photo.facility_tag, path: photo.image_path }, null, req.ip);
  res.status(201).json({ photo });
}));
router.patch('/live-photos/:id', P('media.manage'), (req, res) => {
  const photo = live.update(int(req.params.id), req.body || {});
  audit.log(actor(req), 'live_photo.edit', 'live_facility_photo', String(photo.id), null, req.body || {}, null, req.ip);
  res.json({ photo });
});
router.delete('/live-photos/:id', P('media.manage'), (req, res) => {
  const out = live.remove(int(req.params.id));
  audit.log(actor(req), 'live_photo.delete', 'live_facility_photo', String(out.photo.id), { path: out.photo.image_path }, null, null, req.ip);
  res.json({ ok: true, removed_files: out.files.length });
});

module.exports = router;
