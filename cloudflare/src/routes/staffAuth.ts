// Port of the staff half of src/routes/authRoutes.js (/api/admin/auth/*) — behind the hidden admin gate.
// Password (+ authenticator code when 2FA is on), e-mail verification rule, sign-in alert, forgot/reset link, invitations.
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../env';
import { adminPath } from '../lib/adminGate';
import { logStmt } from '../lib/audit';
import * as auth from '../lib/auth';
import { hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto';
import { first, now, run } from '../lib/db';
import { fail } from '../lib/http';
import * as messaging from '../lib/messaging';
import { permsOfStaff } from '../lib/permissions';
import * as rl from '../lib/ratelimit';
import { body, ctxOf, isTest, isUnique } from '../lib/req';
import * as settings from '../lib/settings';
import * as totp from '../lib/totp';

type C = Context<AppEnv>;
type Staff = { id: number; full_name: string; username: string; email: string | null; mobile: string | null; password_hash: string; role: string; status: string;
  totp_secret: string | null; totp_enabled: number; email_verified_at: number | null; department: string | null; branch: string | null; photo: string | null };

export const staffAuth = new Hono<AppEnv>();
const ip = rl.clientIp;

export async function roleLabel(db: D1Database, code: string): Promise<string> {
  const r = await first<{ name: string }>(db, 'SELECT name FROM roles WHERE code = ?', code);
  return r ? r.name : code;
}

export async function staffMe(db: D1Database, s: Staff) {
  return { id: s.id, full_name: s.full_name, username: s.username, role: s.role, role_label: await roleLabel(db, s.role), permissions: [...(await permsOfStaff(db, s))],
    totp_enabled: !!s.totp_enabled, must_setup_2fa: !!(await settings.get(db, 'staff_2fa_required')) && !s.totp_enabled,
    email: s.email || null, mobile: s.mobile || null, department: s.department || null, branch: s.branch || null, photo: s.photo || null,
    email_verified: !!s.email_verified_at, staff_code: `N7-STF-${String(s.id).padStart(4, '0')}` };
}

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword('nexus7-dummy-password'));

/** Staff sign-in alert to the Super Admin's private address. Never blocks the sign-in. (src/loginAlert.js) */
async function signInAlert(c: C, s: Staff) {
  try {
    const db = c.env.DB;
    const to = String((await settings.get(db, 'staff_login_alert_email')) || '').trim();
    if (!to) return;
    const when = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' });
    const ua = String(c.req.header('user-agent') || 'unknown device').slice(0, 160);
    const text = [`${s.full_name} (${s.username}, ${await roleLabel(db, s.role)}) signed in to the Nexus7 Arena admin panel.`,
      `Time: ${when} (Bangladesh time)`, `IP address: ${ip(c) || 'unknown'}`, `Device: ${ua}`,
      '', 'If you did not expect this, open Admin > Security, end that session and change the password.'].join('\n');
    await messaging.send(db, ctxOf(c), 'email', to, text, { subject: `Staff sign-in: ${s.full_name}`, purpose: 'staff_login_alert', test: isTest(c) });
  } catch { /* an alert problem never blocks the sign-in */ }
}

staffAuth.post('/login', rl.perIp('admin_login', 10, 900), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const username = String(b.username ?? '').trim().slice(0, 120).toLowerCase();
  await rl.hit(db, `admin_login:id:${username}`, 6, 900);
  const s = await first<Staff>(db, 'SELECT * FROM staff WHERE lower(username) = ? OR lower(email) = ?', username, username);
  const pw = String(b.password || '');
  const ok = await verifyPassword(pw, s?.password_hash || (await dummyHash()));
  const failed = () => db.prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 0, ?, ?)').bind('staff', username, ip(c), now());
  if (s && ok === null && s.status === 'active') {
    // Made before the Cloudflare move and not signed in since: the old hash cannot be checked here.
    await failed().run();
    fail(409, 'password_reset_required', 'For security after the system upgrade, please reset your password (Forgot password) or ask the Super Admin for a reset link.');
  }
  if (!s || !ok || s.status !== 'active') {
    await db.batch([failed(), logStmt(db, { type: 'system', id: null }, 'staff.login_failed', 'staff', s ? s.id : null, null, { username }, null, ip(c))]);
    fail(401, 'bad_credentials', 'Username or password is incorrect.');
  }
  if (s.totp_enabled) {
    if (!b.code) return c.json({ error: 'code_required', message: 'Enter the 6-digit code from your authenticator app.', two_factor: true }, 401);
    if (!(await totp.verify(s.totp_secret, b.code))) {
      await failed().run();
      fail(401, 'bad_code', 'That authenticator code is not right.', { two_factor: true });
    }
  }
  if ((await settings.get(db, 'staff_email_verification_required')) && s.role !== 'super_admin' && !s.email_verified_at) {
    await logStmt(db, { type: 'staff', id: s.id }, 'staff.login_blocked_unverified', 'staff', s.id, null, null, null, ip(c)).run();
    fail(403, 'email_unverified', 'Please confirm your e-mail first: open the link the Super Admin sent to your Gmail. Ask them to send a new one if it expired.');
  }
  await rl.reset(db, `admin_login:id:${username}`);
  await auth.destroySession(c, 'staff');
  await auth.createSession(c, 'staff', s.id);
  await db.batch([
    db.prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 1, ?, ?)').bind('staff', username, ip(c), now()),
    db.prepare('UPDATE staff SET last_login_at = ? WHERE id = ?').bind(now(), s.id),
    logStmt(db, { type: 'staff', id: s.id }, 'staff.login', 'staff', s.id, null, null, null, ip(c)),
  ]);
  await signInAlert(c, s);
  return c.json({ staff: await staffMe(db, s) });
});

staffAuth.post('/logout', async (c) => {
  const st = c.get('staff');
  if (st) await logStmt(c.env.DB, { type: 'staff', id: st.id }, 'staff.logout', 'staff', st.id, null, null, null, ip(c)).run();
  await auth.destroySession(c, 'staff');
  return c.json({ ok: true });
});

staffAuth.get('/me', async (c) => {
  const st = c.get('staff');
  if (!st) return c.json({ staff: null });
  const s = await first<Staff>(c.env.DB, 'SELECT * FROM staff WHERE id = ?', st.id);
  return c.json({ staff: await staffMe(c.env.DB, s!) });
});

/** Forgot password (staff). With an e-mail provider: a link is e-mailed. Without: honest answer (ask the Super Admin). */
staffAuth.post('/forgot', rl.perIp('admin_forgot', 5, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const ident = String(b.identifier ?? '').trim().slice(0, 120).toLowerCase();
  const s = await first<Staff>(db, `SELECT * FROM staff WHERE (lower(username) = ? OR lower(email) = ?) AND status = 'active'`, ident, ident);
  const emailReady = (await messaging.providerStatus(db)).email.configured;
  if (s && s.email && emailReady) {
    const token = randomToken(24);
    await run(db, 'INSERT INTO password_resets(token_hash, subject_type, subject_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', await sha256Hex(token), 'staff', s.id, 'self', now(), now() + 3600);
    const link = `${new URL(c.req.url).origin}${await adminPath(c)}/login.html#reset=${token}`;
    await messaging.send(db, ctxOf(c), 'email', s.email, `Reset your staff password: ${link} (valid 1 hour).`, { subject: 'Password reset', purpose: 'staff_reset', sensitive: true, test: isTest(c) });
  }
  await logStmt(db, { type: 'system', id: null }, 'staff.forgot', 'staff', s ? s.id : null, null, null, null, ip(c)).run();
  return c.json({ ok: true, email_configured: emailReady });
});

staffAuth.post('/reset', rl.perIp('admin_reset', 10, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const th = await sha256Hex(String(b.token || ''));
  const valid = await first(db, `SELECT 1 FROM password_resets WHERE token_hash = ? AND subject_type = 'staff' AND used_at IS NULL AND expires_at > ?`, th, now());
  if (!valid) fail(400, 'bad_token', 'This reset link is invalid or has expired.');
  const e = await auth.validatePassword(db, b.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (b.new_password !== b.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  const hash = await hashPassword(String(b.new_password));
  // one conditional statement consumes the link: a second use (even in parallel) gets nothing back
  const r = await first<{ subject_id: number }>(db, `UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND subject_type = 'staff' AND used_at IS NULL AND expires_at > ? RETURNING subject_id`, now(), th, now());
  if (!r) fail(400, 'bad_token', 'This reset link is invalid or has expired.');
  await run(db, 'UPDATE staff SET password_hash = ? WHERE id = ?', hash, r.subject_id);
  await db.batch([
    db.prepare(`DELETE FROM sessions WHERE subject_type = 'staff' AND subject_id = ?`).bind(r.subject_id),
    logStmt(db, { type: 'staff', id: r.subject_id }, 'staff.password_reset', 'staff', r.subject_id, null, null, null, ip(c)),
  ]);
  return c.json({ ok: true });
});

type Invite = { id: number; full_name: string; email: string | null; role: string; expires_at: number; used_at: number | null };
const invite = async (db: D1Database, token: string) => {
  const i = await first<Invite>(db, 'SELECT id, full_name, email, role, expires_at, used_at FROM staff_invites WHERE token_hash = ?', await sha256Hex(token));
  if (!i || i.used_at || i.expires_at < now()) fail(404, 'bad_invite', 'This invitation is invalid, used or expired.');
  return i;
};

staffAuth.get('/invite/:token', async (c) => {
  const i = await invite(c.env.DB, c.req.param('token'));
  return c.json({ invite: { full_name: i.full_name, email: i.email, role_label: await roleLabel(c.env.DB, i.role) } });
});

staffAuth.post('/invite/:token', rl.perIp('admin_invite', 10, 3600), async (c) => {
  const db = c.env.DB;
  const i = await invite(db, c.req.param('token'));
  const b = await body(c);
  const username = String(b.username ?? '').trim().slice(0, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'validation', 'Choose a username (3–40 letters, numbers, dot, dash).', { fields: { username: 'Invalid.' } });
  const e = await auth.validatePassword(db, b.password);
  if (e) fail(400, 'validation', e, { fields: { password: e } });
  if (b.password !== b.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  const hash = await hashPassword(String(b.password));
  const taken = () => fail(409, 'validation', 'That username is taken.', { fields: { username: 'Taken.' } });
  if (await first(db, 'SELECT 1 FROM staff WHERE lower(username) = ?', username)) taken();
  // claim the invitation first (one statement: an invite is used once), then create the account
  const claim = await run(db, 'UPDATE staff_invites SET used_at = ? WHERE id = ? AND used_at IS NULL', now(), i.id);
  if (!claim.meta.changes) fail(404, 'bad_invite', 'This invitation is invalid, used or expired.');
  let id: number;
  try {
    id = (await first<{ id: number }>(db, `INSERT INTO staff(full_name, username, email, password_hash, role, status, joined_at, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?) RETURNING id`,
      i.full_name, username, i.email, hash, i.role, now(), now()))!.id;
  } catch (err) {
    await run(db, 'UPDATE staff_invites SET used_at = NULL WHERE id = ? AND used_by IS NULL', i.id); // give the invite back
    if (isUnique(err)) taken();
    throw err;
  }
  await db.batch([
    db.prepare('UPDATE staff_invites SET used_by = ? WHERE id = ?').bind(id, i.id),
    logStmt(db, { type: 'staff', id }, 'staff.invite_accept', 'staff', id, null, { role: i.role }, null, ip(c)),
  ]);
  await auth.createSession(c, 'staff', id);
  return c.json({ staff: await staffMe(db, (await first<Staff>(db, 'SELECT * FROM staff WHERE id = ?', id))!) }, 201);
});
