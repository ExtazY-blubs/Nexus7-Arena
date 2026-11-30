'use strict';
// Staff e-mail verification. The link is e-mailed from the venue's Gmail (Admin > Settings > Notifications > Gmail).
// Staff without a Gmail of their own: the link goes to the Super Admin's default Gmail (Admin > Security), who confirms.
// Tokens: 32 random bytes, only their SHA-256 is stored, valid 24 hours, usable once, tied to the address it was sent to.
const crypto = require('crypto');
const db = require('./db');
const audit = require('./audit');
const settings = require('./settings');
const messaging = require('./messaging');
const config = require('./config');
const { fail, sha256 } = require('./util');

const DAY = 86400;
const staffById = (id) => db.get().prepare('SELECT * FROM staff WHERE id = ?').get(id);
const defaultEmail = () => String(settings.get('staff_default_email') || '').trim();
/** Where this person's link goes: their own Gmail, else the default one. */
const targetOf = (s) => (s.email ? { to: s.email, usesDefault: false } : defaultEmail() ? { to: defaultEmail(), usesDefault: true } : null);

function start(staffId, { by = null, ip = null } = {}) {
  const s = staffById(staffId);
  if (!s) fail(404, 'not_found', 'Staff member not found.');
  if (s.status !== 'active') fail(409, 'inactive', 'This account is disabled.');
  const tgt = targetOf(s);
  if (!tgt) fail(400, 'no_email', 'Add this person\'s Gmail address, or set a default Gmail in Security, then send the link.');
  const token = crypto.randomBytes(32).toString('base64url');
  const t = db.now();
  const link = `${config.publicBaseUrl}/verify-email?t=${token}`;
  const body = tgt.usesDefault
    ? [`Please confirm the staff account of ${s.full_name} (username: ${s.username}).`, `This person has no Gmail of their own, so the confirmation comes to you.`, '', `Confirm: ${link}`, '', 'The link works once and expires in 24 hours. If you did not create this account, ignore this e-mail and check Admin > Staff.']
    : [`Hello ${s.full_name},`, '', `Your Nexus7 Arena staff account (username: ${s.username}) was created by the venue's Super Admin.`, 'Please confirm that this Gmail address is yours:', '', link, '', 'The link works once and expires in 24 hours. If you were not expecting this, ignore this e-mail.'];
  const out = messaging.send('email', tgt.to, body.join('\n'), { subject: 'Confirm your Nexus7 Arena staff e-mail', purpose: 'staff_email_verify', sensitive: true });
  db.get().prepare(`INSERT INTO staff_email_verifications(staff_id, sent_to, uses_default, token_hash, created_by, created_at, expires_at, outbox_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(s.id, tgt.to, tgt.usesDefault ? 1 : 0, sha256(token), by, t, t + DAY, out.id);
  audit.log(by ? { type: 'staff', id: by } : { type: 'system', id: null }, 'staff.email_verify_sent', 'staff', s.id, null,
    { uses_default: tgt.usesDefault, delivery: out.status }, null, ip);
  return { status: out.status, uses_default: tgt.usesDefault, ...(process.env.NODE_ENV === 'test' ? { _token: token } : {}) };
}

/** Called from the link. Returns { ok, name } or { ok: false, reason }. */
function confirm(token, { ip = null } = {}) {
  if (!token || typeof token !== 'string' || token.length > 100) return { ok: false, reason: 'invalid' };
  return db.immediate(() => {
    const v = db.get().prepare('SELECT * FROM staff_email_verifications WHERE token_hash = ?').get(sha256(token));
    if (!v) return { ok: false, reason: 'invalid' };
    if (v.used_at) return { ok: false, reason: 'used' };
    if (v.expires_at < db.now()) return { ok: false, reason: 'expired' };
    const s = staffById(v.staff_id);
    const tgt = s && targetOf(s);
    // The address must still be the one the link was sent to (an e-mail change makes old links useless).
    if (!s || s.status !== 'active' || !tgt || tgt.to !== v.sent_to) return { ok: false, reason: 'invalid' };
    const t = db.now();
    db.get().prepare('UPDATE staff_email_verifications SET used_at = ? WHERE id = ?').run(t, v.id);
    db.get().prepare('UPDATE staff SET email_verified_at = ?, email_verified_to = ? WHERE id = ?').run(t, v.sent_to, s.id);
    audit.log({ type: 'system', id: null }, 'staff.email_verified', 'staff', s.id, null, { uses_default: !!v.uses_default }, null, ip);
    return { ok: true, name: s.full_name };
  });
}

/** Staff who must verify before signing in (when the rule is on). Super Admins are never locked out. */
const mustVerify = (s) => !!settings.get('staff_email_verification_required') && s.role !== 'super_admin' && !s.email_verified_at;

module.exports = { start, confirm, mustVerify, targetOf, defaultEmail };
