// Port of the customer half of src/routes/authRoutes.js (/api/auth/*). Same paths, codes, messages and JSON.
// D1 has no interactive transactions: each change is one conditional statement or one atomic batch(), and unique
// indexes (customers.mobile / email) decide races.
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../env';
import { logStmt } from '../lib/audit';
import * as auth from '../lib/auth';
import * as captcha from '../lib/captcha';
import { hashPassword, sha256Hex, verifyPassword } from '../lib/crypto';
import { all, first, now, run } from '../lib/db';
import { fail } from '../lib/http';
import * as google from '../lib/google';
import * as otp from '../lib/otp';
import * as rl from '../lib/ratelimit';
import * as settings from '../lib/settings';
import { businessDate } from '../lib/time';
import { makeId, normEmail, normMobile, str } from '../lib/util';

type C = Context<AppEnv>;
type Customer = Record<string, unknown> & { id: number; status: string; mobile: string; email: string | null; password_hash: string | null; mobile_verified_at: number | null };
type Body = Record<string, unknown>;

export const customerAuth = new Hono<AppEnv>();

const isTest = (c: C) => c.env.ENVIRONMENT === 'test';
const ctxOf = (c: C) => { try { return c.executionCtx; } catch { return null; } };
const body = async (c: C): Promise<Body> => { try { const b = await c.req.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
const ip = rl.clientIp;
const byId = (db: D1Database, id: unknown) => first<Customer>(db, 'SELECT * FROM customers WHERE id = ?', id);
const byIdent = (db: D1Database, mobile: string | null, email: string | null | undefined) =>
  mobile ? first<Customer>(db, 'SELECT * FROM customers WHERE mobile = ?', mobile) : email ? first<Customer>(db, 'SELECT * FROM customers WHERE email = ?', email) : Promise.resolve(null);
const guestData = (c: C) => (c.get('guestSession')?.data || {}) as { verified_mobile?: string; quick_mobile?: string; verified_name?: string; bookings?: number[] };
const isUnique = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message || e));

export function customerPublic(c: Record<string, unknown>) {
  return { customer_code: c.customer_code, full_name: c.full_name, mobile: c.mobile, email: c.email, language: c.language, member_since: c.created_at, photo: c.photo || null, date_of_birth: c.date_of_birth || null, address: c.address || null, bio: c.bio || null,
    mobile_verified: !!c.mobile_verified_at, email_verified: !!c.email_verified_at, is_sample: !!c.is_sample };
}

// Same CPU cost for unknown accounts as for real ones (no account discovery by timing).
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword('nexus7-dummy-password'));

customerAuth.get('/human-check', async (c) => c.json({ mode: await settings.get(c.env.DB, 'human_check'), site_key: (await settings.get(c.env.DB, 'turnstile_site_key')) || null, ...(await otp.challenge(c.env.SESSION_SECRET)) }));

customerAuth.get('/captcha', rl.perIp('captcha', 120, 3600), async (c) => c.json(await captcha.issue(c.env.SESSION_SECRET, isTest(c))));

customerAuth.post('/register', rl.perIp('register', 10, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  await captcha.verify(db, c.env.SESSION_SECRET, b.captcha_token, b.captcha_answer); // first: no account details are processed for bots
  const full_name = str(b.full_name, 80);
  const mobile = normMobile(b.mobile);
  const email = normEmail(b.email);
  const errors: Record<string, string> = {};
  if (full_name.length < 2) errors.full_name = 'Enter your full name.';
  if (!mobile) errors.mobile = 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).';
  if (email === undefined) errors.email = 'Enter a valid email or leave it empty.';
  const pwErr = await auth.validatePassword(db, b.password);
  if (pwErr) errors.password = pwErr;
  else if (b.password !== b.confirm_password) errors.confirm_password = 'Passwords do not match.';
  if (!b.terms) errors.terms = 'Please accept the terms to continue.';
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });

  const hash = await hashPassword(String(b.password));
  const lang = b.language === 'bn' ? 'bn' : 'en';
  const existing = await first<Customer>(db, 'SELECT * FROM customers WHERE mobile = ?', mobile);
  if (existing && existing.password_hash) fail(409, 'exists', 'An account with this mobile number already exists. Try logging in.', { fields: { mobile: 'Already registered.' } });
  if (email && (await first(db, 'SELECT 1 FROM customers WHERE email = ? AND mobile <> ?', email, mobile))) fail(409, 'exists', 'An account with this email already exists.', { fields: { email: 'Already registered.' } });
  const verifiedHere = guestData(c).verified_mobile === mobile;
  let id: number;
  try {
    if (existing) {
      // A walk-in record created by staff (no password yet) is claimed — only while it still has no password.
      const r = await db.batch([
        db.prepare('UPDATE customers SET full_name = ?, email = COALESCE(?, email), password_hash = ?, language = ? WHERE id = ? AND password_hash IS NULL').bind(full_name, email, hash, lang, existing.id),
        logStmt(db, { type: 'customer', id: existing.id }, 'customer.claim_walkin', 'customer', existing.id, null, null, null, ip(c)),
      ]);
      if (!r[0].meta.changes) fail(409, 'exists', 'An account with this mobile number already exists. Try logging in.', { fields: { mobile: 'Already registered.' } });
      id = existing.id;
    } else {
      const code = await makeId(db, 'CUS', businessDate());
      const row = await first<{ id: number }>(db, `INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, language, created_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?) RETURNING id`, code, full_name, mobile, email, hash, lang, now());
      id = row!.id;
      await logStmt(db, { type: 'customer', id }, 'customer.register', 'customer', id, null, { customer_code: code }, null, ip(c)).run();
    }
  } catch (e) {
    if (isUnique(e)) fail(409, 'exists', 'An account with this mobile number or email already exists. Try logging in.');
    throw e;
  }
  // A mobile already verified by guest OTP in this browser counts as verified.
  if (verifiedHere) await run(db, 'UPDATE customers SET mobile_verified_at = ? WHERE id = ?', now(), id);
  await auth.createSession(c, 'customer', id);
  return c.json({ customer: customerPublic((await byId(db, id))!) }, 201);
});

customerAuth.post('/login', rl.perIp('login', 20, 900), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const ident = str(b.identifier, 120);
  const mobile = normMobile(ident);
  const email = normEmail(ident);
  const bucket = `login:id:${(mobile || email || ident).toLowerCase()}`;
  await rl.hit(db, bucket, (await settings.get<number>(db, 'login_attempts_limit')) || 8, 900);
  const cust = await byIdent(db, mobile, email);
  const pw = String(b.password || '');
  const ok = await verifyPassword(pw, cust?.password_hash || (await dummyHash()));
  await run(db, 'INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, ?, ?, ?)', 'customer', ident.slice(0, 120), ok && cust ? 1 : 0, ip(c), now());
  // Account made before the Cloudflare move whose owner never logged in since: the old hash cannot be checked here.
  if (cust && ok === null) fail(409, 'password_reset_required', 'For security after our system upgrade, please set a new password: tap "Forgot password" to get a code.');
  if (!cust || !ok) fail(401, 'bad_credentials', 'Mobile/email or password is incorrect.');
  if (cust.status !== 'active') fail(403, 'blocked', 'This account is blocked. Please contact the venue.');
  await rl.reset(db, bucket);
  await auth.destroySession(c, 'customer');
  await auth.createSession(c, 'customer', cust.id);
  await run(db, 'UPDATE customers SET last_login_at = ? WHERE id = ?', now(), cust.id);
  return c.json({ customer: customerPublic(cust) });
});

customerAuth.post('/google', rl.perIp('google_login', 20, 900), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const g = await google.verify(db, b.credential);
  let cust = await first<Customer>(db, 'SELECT * FROM customers WHERE email = ?', g.email);
  if (!cust) {
    const mobile = normMobile(b.mobile);
    if (!mobile) return c.json({ need_mobile: true, name: g.name, email: g.email });
    const byMobile = await first<Customer>(db, 'SELECT * FROM customers WHERE mobile = ?', mobile);
    if (byMobile && (byMobile.email || byMobile.password_hash)) fail(409, 'mobile_taken', 'That mobile number already has an account. Log in with it and your password instead.', { fields: { mobile: 'Already registered.' } });
    try {
      if (byMobile) {
        const r = await db.batch([
          db.prepare(`UPDATE customers SET email = ?, email_verified_at = ?, full_name = COALESCE(NULLIF(full_name, ''), ?) WHERE id = ? AND email IS NULL AND password_hash IS NULL`).bind(g.email, now(), g.name, byMobile.id),
          logStmt(db, { type: 'customer', id: byMobile.id }, 'customer.google_link_walkin', 'customer', byMobile.id, null, { email: g.email }, null, ip(c)),
        ]);
        if (!r[0].meta.changes) fail(409, 'mobile_taken', 'That mobile number already has an account. Log in with it and your password instead.', { fields: { mobile: 'Already registered.' } });
        cust = await byId(db, byMobile.id);
      } else {
        const code = await makeId(db, 'CUS', businessDate());
        const row = await first<{ id: number }>(db, `INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, language, created_at, email_verified_at)
          VALUES (?, ?, ?, ?, NULL, 'active', ?, ?, ?) RETURNING id`, code, g.name, mobile, g.email, b.language === 'bn' ? 'bn' : 'en', now(), now());
        await logStmt(db, { type: 'customer', id: row!.id }, 'customer.register_google', 'customer', row!.id, null, { customer_code: code }, null, ip(c)).run();
        cust = await byId(db, row!.id);
      }
    } catch (e) {
      if (isUnique(e)) fail(409, 'mobile_taken', 'That mobile number already has an account. Log in with it and your password instead.', { fields: { mobile: 'Already registered.' } });
      throw e;
    }
  } else if (!cust.email_verified_at) await run(db, 'UPDATE customers SET email_verified_at = ? WHERE id = ?', now(), cust.id);
  if (cust!.status !== 'active') fail(403, 'blocked', 'This account is blocked. Please contact the venue.');
  await run(db, 'INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 1, ?, ?)', 'customer', 'google:' + g.email.slice(0, 100), ip(c), now());
  await auth.destroySession(c, 'customer');
  await auth.createSession(c, 'customer', cust!.id);
  await run(db, 'UPDATE customers SET last_login_at = ? WHERE id = ?', now(), cust!.id);
  return c.json({ customer: customerPublic((await byId(db, cust!.id))!) });
});

// (realtime disconnect of the last session moves to the Durable Object in Phase 9)
customerAuth.post('/logout', async (c) => { await auth.destroySession(c, 'customer'); return c.json({ ok: true }); });

customerAuth.get('/me', (c) => {
  const cust = c.get('customer');
  const g = guestData(c);
  return c.json({ customer: cust ? customerPublic(cust) : null, guest_bookings: (g.bookings || []).length,
    guest_verified_mobile: g.verified_mobile || null, guest_quick_mobile: g.quick_mobile || null, guest_name: g.verified_name || null });
});

customerAuth.post('/password', auth.requireCustomer, async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const cust = c.get('customer') as Customer;
  const ok = await verifyPassword(String(b.current_password || ''), cust.password_hash);
  if (!ok) fail(400, 'validation', 'Current password is incorrect.', { fields: { current_password: 'Incorrect.' } });
  const e = await auth.validatePassword(db, b.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (b.new_password !== b.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  const hash = await hashPassword(String(b.new_password));
  await db.batch([
    db.prepare('UPDATE customers SET password_hash = ? WHERE id = ?').bind(hash, cust.id),
    db.prepare(`DELETE FROM sessions WHERE subject_type = 'customer' AND subject_id = ? AND id_hash <> ?`).bind(cust.id, c.get('customerSession')!.id_hash),
    logStmt(db, { type: 'customer', id: cust.id }, 'customer.password_change', 'customer', cust.id, null, null, null, ip(c)),
  ]);
  return c.json({ ok: true });
});

customerAuth.post('/forgot', rl.perIp('forgot', 10, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  await otp.verifyHuman(db, c.env.SESSION_SECRET, b, ip(c), isTest(c));
  const ident = str(b.identifier, 120);
  const mobile = normMobile(ident), email = normEmail(ident);
  const cust = await byIdent(db, mobile, email);
  const ch = await otp.channels(db);
  const via = ch.email ? 'email' : ch.sms ? 'sms' : 'none';
  let out: { test_code?: string } = {};
  // Same answer whether or not the account exists (no account discovery).
  if (cust && cust.password_hash) {
    if (ch.email && cust.email) out = await otp.issue(db, ctxOf(c), 'reset', cust.mobile, { ip: ip(c), channel: 'email', deliverTo: cust.email, isTest: isTest(c) });
    else if (ch.sms) out = await otp.issue(db, ctxOf(c), 'reset', cust.mobile, { ip: ip(c), channel: 'sms', isTest: isTest(c) });
  }
  return c.json({ ok: true, via, expires_in: 600, target_hint: via === 'sms' && mobile ? mobile.slice(0, 3) + '*****' + mobile.slice(-3) : null,
    ...(out.test_code ? { test_code: out.test_code, test_mode: true } : {}) });
});

customerAuth.post('/reset', rl.perIp('reset', 20, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const e = await auth.validatePassword(db, b.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (b.new_password !== b.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  let cust: Customer | null;
  if (b.token) {
    // one conditional statement: a reset link works exactly once
    const r = await first<{ subject_id: number }>(db, `UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND subject_type = 'customer' AND used_at IS NULL AND expires_at > ? RETURNING subject_id`,
      now(), await sha256Hex(String(b.token)), now());
    if (!r) fail(400, 'bad_token', 'This reset link is invalid or has expired. Ask the venue for a new one.');
    cust = await byId(db, r.subject_id);
  } else {
    const ident = str(b.identifier, 120);
    cust = await byIdent(db, normMobile(ident), normEmail(ident));
    if (!cust) fail(400, 'otp_wrong', 'That code is not correct.');
    await otp.verify(db, 'reset', cust.mobile, b.code);
  }
  await db.batch([
    db.prepare('UPDATE customers SET password_hash = ?, mobile_verified_at = COALESCE(mobile_verified_at, ?) WHERE id = ?').bind(await hashPassword(String(b.new_password)), b.token ? null : now(), cust!.id),
    db.prepare(`DELETE FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).bind(cust!.id),
    logStmt(db, { type: 'customer', id: cust!.id }, 'customer.password_reset', 'customer', cust!.id, null, null, b.token ? 'staff link' : 'mobile code', ip(c)),
  ]);
  await auth.createSession(c, 'customer', cust!.id);
  return c.json({ customer: customerPublic((await byId(db, cust!.id))!) });
});

customerAuth.post('/verify/start', auth.requireCustomer, rl.perIp('verify', 15, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  await otp.verifyHuman(db, c.env.SESSION_SECRET, b, ip(c), isTest(c));
  const cust = c.get('customer') as Customer;
  const what = b.what === 'email' ? 'email' : 'mobile';
  if (what === 'email' && !cust.email) fail(409, 'no_email', 'Add an email to your profile first.');
  return c.json(await otp.issue(db, ctxOf(c), `verify_${what}`, what === 'email' ? cust.email! : cust.mobile, { ip: ip(c), channel: what === 'email' ? 'email' : 'sms', isTest: isTest(c) }));
});

customerAuth.post('/verify/confirm', auth.requireCustomer, async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const cust = c.get('customer') as Customer;
  const what = b.what === 'email' ? 'email' : 'mobile';
  await otp.verify(db, `verify_${what}`, what === 'email' ? String(cust.email) : cust.mobile, b.code);
  await db.batch([
    db.prepare(`UPDATE customers SET ${what}_verified_at = ? WHERE id = ?`).bind(now(), cust.id),
    logStmt(db, { type: 'customer', id: cust.id }, `customer.verify_${what}`, 'customer', cust.id, null, null, null, ip(c)),
  ]);
  return c.json({ ok: true });
});

// ---- guest mode: name + mobile -> code -> verified guest session (book and track)
const guestOff = () => fail(409, 'guest_off', 'Guest booking is turned off. Please register or log in.');

customerAuth.post('/guest/start', rl.perIp('guest_otp', 15, 3600), async (c) => {
  const db = c.env.DB;
  if (!(await settings.get(db, 'guest_booking_enabled'))) guestOff();
  const b = await body(c);
  await otp.verifyHuman(db, c.env.SESSION_SECRET, b, ip(c), isTest(c));
  const mobile = normMobile(b.mobile);
  const name = str(b.name, 80);
  if (!mobile) fail(400, 'validation', 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).', { fields: { mobile: 'Invalid number.' } });
  if (b.purpose !== 'track' && name.length < 2) fail(400, 'validation', 'Enter your name.', { fields: { name: 'Required.' } });
  const ch = await otp.channels(db);
  if (!ch.email && !ch.sms) fail(409, 'use_picture_code', 'No code can be sent right now — continue as a guest with the picture code instead.');
  const email = normEmail(b.email);
  if (b.email && !email) fail(400, 'validation', 'Enter a valid e-mail address.', { fields: { email: 'Invalid e-mail.' } });
  const opts = { ip: ip(c), isTest: isTest(c) };
  if (ch.email && email) return c.json({ ...(await otp.issue(db, ctxOf(c), 'guest', mobile, { ...opts, channel: 'email', deliverTo: email })), via: 'email' });
  if (ch.sms || (await otp.canShowCode(db))) return c.json({ ...(await otp.issue(db, ctxOf(c), 'guest', mobile, { ...opts, channel: 'sms' })), via: ch.sms ? 'sms' : 'screen' });
  fail(400, 'validation', 'Enter your e-mail (Gmail) to receive a free one-time code.', { fields: { email: 'Required.' } });
});

customerAuth.post('/guest/verify', rl.perIp('guest_verify', 30, 3600), async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const mobile = normMobile(b.mobile);
  if (!mobile) fail(400, 'validation', 'Enter a valid mobile number.');
  await otp.verify(db, 'guest', mobile, b.code);
  // Every guest booking ever made with this mobile becomes visible to this verified browser.
  const ids = (await all<{ id: number }>(db, 'SELECT id FROM bookings WHERE customer_id IS NULL AND guest_mobile = ? ORDER BY id DESC LIMIT 50', mobile)).map((r) => r.id);
  await db.batch([
    db.prepare('UPDATE bookings SET guest_verified = 1 WHERE customer_id IS NULL AND guest_mobile = ?').bind(mobile),
    logStmt(db, { type: 'guest', id: null }, 'guest.verified', 'guest', mobile.slice(-4), null, null, null, ip(c)),
  ]);
  await auth.destroySession(c, 'guest');
  await auth.createSession(c, 'guest', null, { verified_mobile: mobile, verified_name: str(b.name, 80) || null, verified_at: now(), bookings: ids });
  return c.json({ ok: true, mobile, bookings: ids.length });
});

// Guest without a code — only while no code can be delivered: name + mobile + picture code; sees only its own bookings.
customerAuth.post('/guest/quick', rl.perIp('guest_quick', 15, 3600), async (c) => {
  const db = c.env.DB;
  if (!(await settings.get(db, 'guest_booking_enabled'))) guestOff();
  const ch = await otp.channels(db);
  if (ch.email || ch.sms) fail(409, 'use_code', 'Please verify with the one-time code.');
  const b = await body(c);
  await captcha.verify(db, c.env.SESSION_SECRET, b.captcha_token, b.captcha_answer);
  const mobile = normMobile(b.mobile);
  const name = str(b.name, 80);
  if (name.length < 2) fail(400, 'validation', 'Enter your name.', { fields: { name: 'Required.' } });
  if (!mobile) fail(400, 'validation', 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).', { fields: { mobile: 'Invalid number.' } });
  await auth.destroySession(c, 'guest');
  await auth.createSession(c, 'guest', null, { quick_mobile: mobile, verified_name: name, bookings: [], quick_at: now() });
  await logStmt(db, { type: 'guest', id: null }, 'guest.quick', 'guest', mobile.slice(-4), null, null, null, ip(c)).run();
  return c.json({ ok: true, mobile });
});

customerAuth.post('/guest/end', async (c) => { await auth.destroySession(c, 'guest'); return c.json({ ok: true }); });

customerAuth.post('/link-guest-bookings', auth.requireCustomer, async (c) => {
  const db = c.env.DB;
  const cust = c.get('customer') as Customer;
  const verifiedHere = guestData(c).verified_mobile === cust.mobile;
  if (!cust.mobile_verified_at && !verifiedHere) fail(409, 'verify_mobile', 'Verify your mobile number first (Settings → Verify mobile), then link your guest bookings.');
  // one statement claims them (a booking can only be linked once), then one audit row each
  const linked = await all<{ id: number }>(db, 'UPDATE bookings SET customer_id = ?, updated_at = ? WHERE customer_id IS NULL AND guest_mobile = ? RETURNING id', cust.id, now(), cust.mobile);
  const stmts = linked.map((b) => logStmt(db, { type: 'customer', id: cust.id }, 'booking.link_guest', 'booking', b.id, { customer_id: null }, { customer_id: cust.id }, null, ip(c)));
  if (verifiedHere && !cust.mobile_verified_at) stmts.push(db.prepare('UPDATE customers SET mobile_verified_at = ? WHERE id = ?').bind(now(), cust.id));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return c.json({ linked: linked.length });
});
