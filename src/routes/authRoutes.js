'use strict';
// Customer & staff authentication (Blueprint §7, §8, §20.1). Customer login and admin login are fully separate.
const express = require('express');
const db = require('../db');
const time = require('../time');
const auth = require('../auth');
const rl = require('../ratelimit');
const audit = require('../audit');
const perms = require('../permissions');
const settings = require('../settings');
const bookings = require('../bookings');
const otp = require('../otp');
const totp = require('../totp');
const messaging = require('../messaging');
const config = require('../config');
const { fail, str, normMobile, normEmail, makeId, randomToken, sha256, asyncH } = require('../util');

// ---------------------------------------------------------------- customer auth  (/api/auth)
const customer = express.Router();

function customerPublic(c) {
  return { customer_code: c.customer_code, full_name: c.full_name, mobile: c.mobile, email: c.email, language: c.language, member_since: c.created_at, photo: c.photo || null, date_of_birth: c.date_of_birth || null, address: c.address || null, bio: c.bio || null,
    mobile_verified: !!c.mobile_verified_at, email_verified: !!c.email_verified_at, is_sample: !!c.is_sample };
}

customer.get('/human-check', (req, res) => res.json({ mode: settings.get('human_check'), site_key: settings.get('turnstile_site_key') || null, ...otp.challenge() }));

// Picture code for new accounts (28,629,151 possible codes; one use; 10 minutes).
customer.get('/captcha', rl.perIp('captcha', 120, 3600), (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(require('../captcha').issue()); });

customer.post('/register', rl.perIp('register', 10, 3600), asyncH(async (req, res) => {
  const b = req.body || {};
  require('../captcha').verify(b.captcha_token, b.captcha_answer); // checked first: no account details are processed for bots
  const full_name = str(b.full_name, 80);
  const mobile = normMobile(b.mobile);
  const email = normEmail(b.email);
  const errors = {};
  if (full_name.length < 2) errors.full_name = 'Enter your full name.';
  if (!mobile) errors.mobile = 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).';
  if (email === undefined) errors.email = 'Enter a valid email or leave it empty.';
  const pwErr = auth.validatePassword(b.password);
  if (pwErr) errors.password = pwErr;
  else if (b.password !== b.confirm_password) errors.confirm_password = 'Passwords do not match.';
  if (!b.terms) errors.terms = 'Please accept the terms to continue.';
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });

  const hash = await auth.hashPassword(b.password);
  const c = db.immediate(() => {
    const existing = db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
    // A walk-in record created by staff (no password yet) can be claimed by registering with the same mobile.
    if (existing && existing.password_hash) fail(409, 'exists', 'An account with this mobile number already exists. Try logging in.', { fields: { mobile: 'Already registered.' } });
    if (email && db.get().prepare('SELECT 1 FROM customers WHERE email = ? AND mobile <> ?').get(email, mobile)) fail(409, 'exists', 'An account with this email already exists.', { fields: { email: 'Already registered.' } });
    let id;
    if (existing) {
      db.get().prepare('UPDATE customers SET full_name = ?, email = COALESCE(?, email), password_hash = ?, language = ? WHERE id = ?').run(full_name, email, hash, b.language === 'bn' ? 'bn' : 'en', existing.id);
      id = existing.id;
      audit.log({ type: 'customer', id }, 'customer.claim_walkin', 'customer', id, null, null, null, req.ip);
    } else {
      const code = makeId('CUS', time.businessDate());
      id = db.get().prepare(`INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, language, created_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`).run(code, full_name, mobile, email, hash, b.language === 'bn' ? 'bn' : 'en', db.now()).lastInsertRowid;
      audit.log({ type: 'customer', id }, 'customer.register', 'customer', id, null, { customer_code: code }, null, req.ip);
    }
    // A mobile already verified by guest OTP in this browser counts as verified.
    if (req.guestSession?.data?.verified_mobile === mobile) db.get().prepare('UPDATE customers SET mobile_verified_at = ? WHERE id = ?').run(db.now(), id);
    return db.get().prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });
  auth.createSession(res, req, 'customer', c.id);
  res.status(201).json({ customer: customerPublic(c) });
}));

customer.post('/login', rl.perIp('login', 20, 900), asyncH(async (req, res) => {
  const ident = str(req.body?.identifier, 120);
  const mobile = normMobile(ident);
  const email = normEmail(ident);
  rl.hit(`login:id:${(mobile || email || ident).toLowerCase()}`, settings.get('login_attempts_limit') || 8, 900);
  const c = mobile ? db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile)
    : email ? db.get().prepare('SELECT * FROM customers WHERE email = ?').get(email) : null;
  const ok = await auth.checkPassword(String(req.body?.password || ''), c?.password_hash || auth.DUMMY_HASH);
  db.get().prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, ?, ?, ?)').run('customer', ident.slice(0, 120), ok && c ? 1 : 0, req.ip, db.now());
  if (!c || !ok) fail(401, 'bad_credentials', 'Mobile/email or password is incorrect.');
  if (c.status !== 'active') fail(403, 'blocked', 'This account is blocked. Please contact the venue.');
  rl.reset(`login:id:${(mobile || email || ident).toLowerCase()}`);
  auth.destroySession(req, res, 'customer');
  auth.createSession(res, req, 'customer', c.id);
  db.get().prepare('UPDATE customers SET last_login_at = ? WHERE id = ?').run(db.now(), c.id);
  await auth.upgradeHash('customers', c.id, String(req.body?.password || ''), c.password_hash);
  res.json({ customer: customerPublic(c) });
}));

// ---- Continue with Google (customers). First sign-in also asks for a mobile number (bookings, OTP and payments use it).
customer.post('/google', rl.perIp('google_login', 20, 900), asyncH(async (req, res) => {
  const g = await require('../googleAuth').verify(req.body?.credential);
  let c = db.get().prepare('SELECT * FROM customers WHERE email = ?').get(g.email);
  if (!c) {
    const mobile = normMobile(req.body?.mobile);
    if (!mobile) return res.json({ need_mobile: true, name: g.name, email: g.email });
    const byMobile = db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
    if (byMobile && (byMobile.email || byMobile.password_hash)) fail(409, 'mobile_taken', 'That mobile number already has an account. Log in with it and your password instead.', { fields: { mobile: 'Already registered.' } });
    if (byMobile) {
      db.get().prepare('UPDATE customers SET email = ?, email_verified_at = ?, full_name = COALESCE(NULLIF(full_name, \'\'), ?) WHERE id = ?').run(g.email, db.now(), g.name, byMobile.id);
      c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(byMobile.id);
      audit.log({ type: 'customer', id: c.id }, 'customer.google_link_walkin', 'customer', c.id, null, { email: g.email }, null, req.ip);
    } else {
      const id = db.get().prepare(`INSERT INTO customers(customer_code, full_name, mobile, email, password_hash, status, language, created_at, email_verified_at)
        VALUES (?, ?, ?, ?, NULL, 'active', ?, ?, ?)`).run(makeId('CUS', time.businessDate()), g.name, mobile, g.email, req.body?.language === 'bn' ? 'bn' : 'en', db.now(), db.now()).lastInsertRowid;
      c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(id);
      audit.log({ type: 'customer', id: c.id }, 'customer.register_google', 'customer', c.id, null, { customer_code: c.customer_code }, null, req.ip);
    }
  } else if (!c.email_verified_at) db.get().prepare('UPDATE customers SET email_verified_at = ? WHERE id = ?').run(db.now(), c.id);
  if (c.status !== 'active') fail(403, 'blocked', 'This account is blocked. Please contact the venue.');
  db.get().prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 1, ?, ?)').run('customer', 'google:' + g.email.slice(0, 100), req.ip, db.now());
  auth.destroySession(req, res, 'customer');
  auth.createSession(res, req, 'customer', c.id);
  db.get().prepare('UPDATE customers SET last_login_at = ? WHERE id = ?').run(db.now(), c.id);
  res.json({ customer: customerPublic(db.get().prepare('SELECT * FROM customers WHERE id = ?').get(c.id)) });
}));

customer.post('/logout', (req, res) => { const id = req.customer?.id; auth.destroySession(req, res, 'customer'); if (id && !require('../db').get().prepare(`SELECT 1 FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).get(id)) require('../realtime').disconnect(id); res.json({ ok: true }); });

customer.get('/me', (req, res) => {
  res.json({ customer: req.customer ? customerPublic(req.customer) : null, guest_bookings: (req.guestSession?.data?.bookings || []).length,
    guest_verified_mobile: req.guestSession?.data?.verified_mobile || null, guest_quick_mobile: req.guestSession?.data?.quick_mobile || null,
    guest_name: req.guestSession?.data?.verified_name || null });
});

customer.post('/password', auth.requireCustomer, asyncH(async (req, res) => {
  const ok = await auth.checkPassword(String(req.body?.current_password || ''), req.customer.password_hash);
  if (!ok) fail(400, 'validation', 'Current password is incorrect.', { fields: { current_password: 'Incorrect.' } });
  const e = auth.validatePassword(req.body?.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (req.body.new_password !== req.body.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  const hash = await auth.hashPassword(req.body.new_password);
  db.get().prepare('UPDATE customers SET password_hash = ? WHERE id = ?').run(hash, req.customer.id);
  db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'customer' AND subject_id = ? AND id_hash <> ?`).run(req.customer.id, req.customerSession.id_hash);
  audit.log({ type: 'customer', id: req.customer.id }, 'customer.password_change', 'customer', req.customer.id, null, null, null, req.ip);
  res.json({ ok: true });
}));

// ---- forgot / reset password: code to the registered mobile (or email); staff can also issue a reset link.
customer.post('/forgot', rl.perIp('forgot', 10, 3600), asyncH(async (req, res) => {
  await otp.verifyHuman(req.body, req.ip);
  const ident = str(req.body?.identifier, 120);
  const mobile = normMobile(ident), email = normEmail(ident);
  const c = mobile ? db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile) : email ? db.get().prepare('SELECT * FROM customers WHERE email = ?').get(email) : null;
  // Same answer whether or not the account exists (no account discovery).
  // Gmail first: the code goes to the account's e-mail; SMS only when the SIM SMS module is on and the account has no e-mail.
  const ch = otp.channels();
  const via = ch.email ? 'email' : ch.sms ? 'sms' : 'none';
  let out = { sent: false, delivery: 'unknown' };
  if (c && c.password_hash) {
    if (ch.email && c.email) out = otp.issue('reset', c.mobile, { ip: req.ip, channel: 'email', deliverTo: c.email });
    else if (ch.sms) out = otp.issue('reset', c.mobile, { ip: req.ip, channel: 'sms' });
  }
  // Identical answer for real and unknown accounts (the on-screen test code exists only in test mode, before go-live).
  res.json({ ok: true, via, expires_in: 600, target_hint: via === 'sms' && mobile ? mobile.slice(0, 3) + '*****' + mobile.slice(-3) : null,
    ...(out.test_code ? { test_code: out.test_code, test_mode: true } : {}) });
}));
customer.post('/reset', rl.perIp('reset', 20, 3600), asyncH(async (req, res) => {
  const b = req.body || {};
  const e = auth.validatePassword(b.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (b.new_password !== b.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  let c;
  if (b.token) {
    const r = db.get().prepare(`SELECT * FROM password_resets WHERE token_hash = ? AND subject_type = 'customer' AND used_at IS NULL AND expires_at > ?`).get(sha256(String(b.token)), db.now());
    if (!r) fail(400, 'bad_token', 'This reset link is invalid or has expired. Ask the venue for a new one.');
    c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(r.subject_id);
    db.get().prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(db.now(), r.id);
  } else {
    const ident = str(b.identifier, 120);
    const mobile = normMobile(ident), email = normEmail(ident);
    c = mobile ? db.get().prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile) : email ? db.get().prepare('SELECT * FROM customers WHERE email = ?').get(email) : null;
    if (!c) fail(400, 'otp_wrong', 'That code is not correct.');
    otp.verify('reset', c.mobile, b.code);
  }
  db.get().prepare('UPDATE customers SET password_hash = ?, mobile_verified_at = COALESCE(mobile_verified_at, ?) WHERE id = ?').run(await auth.hashPassword(b.new_password), b.token ? null : db.now(), c.id);
  db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).run(c.id);
  audit.log({ type: 'customer', id: c.id }, 'customer.password_reset', 'customer', c.id, null, null, b.token ? 'staff link' : 'mobile code', req.ip);
  auth.createSession(res, req, 'customer', c.id);
  res.json({ customer: customerPublic(db.get().prepare('SELECT * FROM customers WHERE id = ?').get(c.id)) });
}));

// ---- verification of the logged-in customer's mobile / email
customer.post('/verify/start', auth.requireCustomer, rl.perIp('verify', 15, 3600), asyncH(async (req, res) => {
  await otp.verifyHuman(req.body, req.ip);
  const what = req.body?.what === 'email' ? 'email' : 'mobile';
  if (what === 'email' && !req.customer.email) fail(409, 'no_email', 'Add an email to your profile first.');
  res.json(otp.issue(`verify_${what}`, what === 'email' ? req.customer.email : req.customer.mobile, { ip: req.ip, channel: what === 'email' ? 'email' : 'sms' }));
}));
customer.post('/verify/confirm', auth.requireCustomer, (req, res) => {
  const what = req.body?.what === 'email' ? 'email' : 'mobile';
  otp.verify(`verify_${what}`, what === 'email' ? req.customer.email : req.customer.mobile, req.body?.code);
  db.get().prepare(`UPDATE customers SET ${what}_verified_at = ? WHERE id = ?`).run(db.now(), req.customer.id);
  audit.log({ type: 'customer', id: req.customer.id }, `customer.verify_${what}`, 'customer', req.customer.id, null, null, null, req.ip);
  res.json({ ok: true });
});

// ---- guest mode (§8): name + mobile -> OTP -> verified guest session (needed to book and to track)
customer.post('/guest/start', rl.perIp('guest_otp', 15, 3600), asyncH(async (req, res) => {
  if (!settings.get('guest_booking_enabled')) fail(409, 'guest_off', 'Guest booking is turned off. Please register or log in.');
  await otp.verifyHuman(req.body, req.ip);
  const mobile = normMobile(req.body?.mobile);
  const name = str(req.body?.name, 80);
  if (!mobile) fail(400, 'validation', 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).', { fields: { mobile: 'Invalid number.' } });
  if (req.body?.purpose !== 'track' && name.length < 2) fail(400, 'validation', 'Enter your name.', { fields: { name: 'Required.' } });
  if (!require('./public').deliverySettings().guest_booking_enabled) fail(409, 'guest_unavailable', 'Booking without an account is not available right now. Create a free account (it takes a minute) or call the venue.');
  { const c0 = otp.channels(); if (!c0.email && !c0.sms) fail(409, 'use_picture_code', 'No code can be sent right now — continue as a guest with the picture code instead.'); }
  // Gmail first (free): the code is keyed to the mobile number but delivered to the guest's e-mail.
  const ch = otp.channels();
  const email = normEmail(req.body?.email);
  if (req.body?.email && !email) fail(400, 'validation', 'Enter a valid e-mail address.', { fields: { email: 'Invalid e-mail.' } });
  if (ch.email && email) return res.json({ ...otp.issue('guest', mobile, { ip: req.ip, channel: 'email', deliverTo: email }), via: 'email' });
  // (test mode shows the code on screen, so no address is needed there)
  if (ch.sms || otp.canShowCode()) return res.json({ ...otp.issue('guest', mobile, { ip: req.ip, channel: 'sms' }), via: ch.sms ? 'sms' : 'screen' });
  fail(400, 'validation', 'Enter your e-mail (Gmail) to receive a free one-time code.', { fields: { email: 'Required.' } });
}));
customer.post('/guest/verify', rl.perIp('guest_verify', 30, 3600), (req, res) => {
  const mobile = normMobile(req.body?.mobile);
  if (!mobile) fail(400, 'validation', 'Enter a valid mobile number.');
  otp.verify('guest', mobile, req.body?.code);
  const data = { verified_mobile: mobile, verified_name: str(req.body?.name, 80) || null, verified_at: db.now(), bookings: [] };
  // Every guest booking ever made with this mobile becomes visible to this verified browser.
  data.bookings = db.get().prepare('SELECT id FROM bookings WHERE customer_id IS NULL AND guest_mobile = ? ORDER BY id DESC LIMIT 50').all(mobile).map((r) => r.id);
  db.get().prepare('UPDATE bookings SET guest_verified = 1 WHERE customer_id IS NULL AND guest_mobile = ?').run(mobile);
  auth.destroySession(req, res, 'guest');
  auth.createSession(res, req, 'guest', null, data);
  audit.log({ type: 'guest', id: null }, 'guest.verified', 'guest', mobile.slice(-4), null, null, null, req.ip);
  res.json({ ok: true, mobile, bookings: data.bookings.length });
});
/**
 * Guest without a one-time code (v6.3) — only while no code can be delivered (Gmail / SMS not connected): name + mobile +
 * picture code. This session can book and see ONLY the bookings it makes itself; it never unlocks other bookings made
 * with that number (tracking those still needs a code), and staff see the number as "not verified".
 */
customer.post('/guest/quick', rl.perIp('guest_quick', 15, 3600), (req, res) => {
  if (!settings.get('guest_booking_enabled')) fail(409, 'guest_off', 'Guest booking is turned off. Please register or log in.');
  const ch = otp.channels();
  if (ch.email || ch.sms) fail(409, 'use_code', 'Please verify with the one-time code.');
  require('../captcha').verify(req.body?.captcha_token, req.body?.captcha_answer);
  const mobile = normMobile(req.body?.mobile);
  const name = str(req.body?.name, 80);
  if (name.length < 2) fail(400, 'validation', 'Enter your name.', { fields: { name: 'Required.' } });
  if (!mobile) fail(400, 'validation', 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).', { fields: { mobile: 'Invalid number.' } });
  auth.destroySession(req, res, 'guest');
  auth.createSession(res, req, 'guest', null, { quick_mobile: mobile, verified_name: name, bookings: [], quick_at: db.now() });
  audit.log({ type: 'guest', id: null }, 'guest.quick', 'guest', mobile.slice(-4), null, null, null, req.ip);
  res.json({ ok: true, mobile });
});
customer.post('/guest/end', (req, res) => { auth.destroySession(req, res, 'guest'); res.json({ ok: true }); });

/** Claim: link guest bookings to the logged-in account. Requires the account's mobile to be verified (§8 / rule 18). */
customer.post('/link-guest-bookings', auth.requireCustomer, (req, res) => {
  const c = req.customer;
  const verifiedHere = req.guestSession?.data?.verified_mobile === c.mobile;
  if (!c.mobile_verified_at && !verifiedHere) fail(409, 'verify_mobile', 'Verify your mobile number first (Settings → Verify mobile), then link your guest bookings.');
  let linked = 0;
  db.immediate(() => {
    for (const b of db.get().prepare('SELECT * FROM bookings WHERE customer_id IS NULL AND guest_mobile = ?').all(c.mobile)) {
      db.get().prepare('UPDATE bookings SET customer_id = ?, updated_at = ? WHERE id = ?').run(c.id, db.now(), b.id);
      audit.log({ type: 'customer', id: c.id }, 'booking.link_guest', 'booking', b.id, { customer_id: null }, { customer_id: c.id }, null, req.ip);
      linked++;
    }
    if (verifiedHere && !c.mobile_verified_at) db.get().prepare('UPDATE customers SET mobile_verified_at = ? WHERE id = ?').run(db.now(), c.id);
  });
  res.json({ linked });
});

// ---------------------------------------------------------------- staff auth  (/api/admin/auth)
const staff = express.Router();

function staffMe(s) {
  return { id: s.id, full_name: s.full_name, username: s.username, role: s.role, role_label: perms.roleLabel(s.role), permissions: perms.permsOfStaff(s),
    totp_enabled: !!s.totp_enabled, must_setup_2fa: !!settings.get('staff_2fa_required') && !s.totp_enabled,
    // v8.1 own profile
    email: s.email || null, mobile: s.mobile || null, department: s.department || null, branch: s.branch || null, photo: s.photo || null,
    email_verified: !!s.email_verified_at, staff_code: `N7-STF-${String(s.id).padStart(4, '0')}` };
}

staff.post('/login', rl.perIp('admin_login', 10, 900), asyncH(async (req, res) => {
  const username = str(req.body?.username, 120).toLowerCase();
  rl.hit(`admin_login:id:${username}`, 6, 900);
  const s = db.get().prepare('SELECT * FROM staff WHERE lower(username) = ? OR lower(email) = ?').get(username, username);
  const ok = await auth.checkPassword(String(req.body?.password || ''), s?.password_hash || auth.DUMMY_HASH);
  // v8.12: the Super Admin signs in only through the admin address, everyone else only through the staff address.
  // A wrong door answers exactly like a wrong password (nobody learns which door is whose).
  const door = !s || require('../adminGate').entranceFits(req, s.role);
  if (!s || !ok || s.status !== 'active' || !door) {
    db.get().prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 0, ?, ?)').run('staff', username, req.ip, db.now());
    audit.log({ type: 'system', id: null }, 'staff.login_failed', 'staff', s ? s.id : null, null, ok && !door ? { username, reason: 'wrong_entrance' } : { username }, null, req.ip);
    fail(401, 'bad_credentials', 'Username or password is incorrect.');
  }
  await auth.upgradeHash('staff', s.id, String(req.body?.password || ''), s.password_hash); // password is right (2FA may still follow)
  if (s.totp_enabled) {
    if (!req.body?.code) return res.status(401).json({ error: 'code_required', message: 'Enter the 6-digit code from your authenticator app.', two_factor: true });
    if (!totp.verify(s.totp_secret, req.body.code)) {
      db.get().prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 0, ?, ?)').run('staff', username, req.ip, db.now());
      fail(401, 'bad_code', 'That authenticator code is not right.', { two_factor: true });
    }
  }
  if (require('../staffVerify').mustVerify(s)) {
    audit.log({ type: 'staff', id: s.id }, 'staff.login_blocked_unverified', 'staff', s.id, null, null, null, req.ip);
    fail(403, 'email_unverified', 'Please confirm your e-mail first: open the link the Super Admin sent to your Gmail. Ask them to send a new one if it expired.');
  }
  db.get().prepare('INSERT INTO login_events(subject_type, identifier, success, ip, created_at) VALUES (?, ?, 1, ?, ?)').run('staff', username, req.ip, db.now());
  rl.reset(`admin_login:id:${username}`);
  auth.destroySession(req, res, 'staff');
  auth.createSession(res, req, 'staff', s.id);
  db.get().prepare('UPDATE staff SET last_login_at = ? WHERE id = ?').run(db.now(), s.id);
  audit.log({ type: 'staff', id: s.id }, 'staff.login', 'staff', s.id, null, null, null, req.ip);
  require('../loginAlert').staffSignedIn(s, req);
  res.json({ staff: staffMe(s) });
}));

staff.post('/logout', (req, res) => {
  if (req.staff) audit.log({ type: 'staff', id: req.staff.id }, 'staff.logout', 'staff', req.staff.id, null, null, null, req.ip);
  auth.destroySession(req, res, 'staff');
  res.json({ ok: true });
});

staff.get('/me', (req, res) => {
  if (!req.staff) return res.json({ staff: null });
  const s = db.get().prepare('SELECT * FROM staff WHERE id = ?').get(req.staff.id);
  res.json({ staff: staffMe(s) });
});

/** Forgot password (staff). With an email provider: a link is emailed. Without: honest message to ask the Super Admin. */
staff.post('/forgot', rl.perIp('admin_forgot', 5, 3600), (req, res) => {
  const ident = str(req.body?.identifier, 120).toLowerCase();
  const s = db.get().prepare('SELECT * FROM staff WHERE (lower(username) = ? OR lower(email) = ?) AND status = \'active\'').get(ident, ident);
  const emailReady = messaging.providerStatus().email.configured;
  if (s && s.email && emailReady) {
    const token = randomToken(24);
    db.get().prepare('INSERT INTO password_resets(token_hash, subject_type, subject_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(sha256(token), 'staff', s.id, 'self', db.now(), db.now() + 3600);
    messaging.send('email', s.email, `Reset your staff password: ${require('../adminGate').urlFor(s.role, 'login.html')}#reset=${token} (valid 1 hour).`, { subject: 'Password reset', purpose: 'staff_reset', sensitive: true });
  }
  audit.log({ type: 'system', id: null }, 'staff.forgot', 'staff', s ? s.id : null, null, null, null, req.ip);
  res.json({ ok: true, email_configured: emailReady });
});

staff.post('/reset', rl.perIp('admin_reset', 10, 3600), asyncH(async (req, res) => {
  const r = db.get().prepare(`SELECT * FROM password_resets WHERE token_hash = ? AND subject_type = 'staff' AND used_at IS NULL AND expires_at > ?`).get(sha256(String(req.body?.token || '')), db.now());
  if (!r) fail(400, 'bad_token', 'This reset link is invalid or has expired.');
  const e = auth.validatePassword(req.body?.new_password);
  if (e) fail(400, 'validation', e, { fields: { new_password: e } });
  if (req.body.new_password !== req.body.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  db.get().prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(await auth.hashPassword(req.body.new_password), r.subject_id);
  db.get().prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(db.now(), r.id);
  db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'staff' AND subject_id = ?`).run(r.subject_id);
  audit.log({ type: 'staff', id: r.subject_id }, 'staff.password_reset', 'staff', r.subject_id, null, null, null, req.ip);
  res.json({ ok: true });
}));

staff.get('/invite/:token', (req, res) => {
  const i = db.get().prepare('SELECT full_name, email, role, expires_at, used_at FROM staff_invites WHERE token_hash = ?').get(sha256(String(req.params.token)));
  if (!i || i.used_at || i.expires_at < db.now()) fail(404, 'bad_invite', 'This invitation is invalid, used or expired.');
  res.json({ invite: { full_name: i.full_name, email: i.email, role_label: perms.roleLabel(i.role) } });
});
staff.post('/invite/:token', rl.perIp('admin_invite', 10, 3600), asyncH(async (req, res) => {
  const i = db.get().prepare('SELECT * FROM staff_invites WHERE token_hash = ?').get(sha256(String(req.params.token)));
  if (!i || i.used_at || i.expires_at < db.now()) fail(404, 'bad_invite', 'This invitation is invalid, used or expired.');
  const username = str(req.body?.username, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'validation', 'Choose a username (3–40 letters, numbers, dot, dash).', { fields: { username: 'Invalid.' } });
  const e = auth.validatePassword(req.body?.password);
  if (e) fail(400, 'validation', e, { fields: { password: e } });
  if (req.body.password !== req.body.confirm_password) fail(400, 'validation', 'Passwords do not match.', { fields: { confirm_password: 'Does not match.' } });
  const hash = await auth.hashPassword(req.body.password);
  const id = db.immediate(() => {
    if (db.get().prepare('SELECT 1 FROM staff WHERE lower(username) = ?').get(username)) fail(409, 'validation', 'That username is taken.', { fields: { username: 'Taken.' } });
    const sid = db.get().prepare(`INSERT INTO staff(full_name, username, email, password_hash, role, status, joined_at, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
      .run(i.full_name, username, i.email, hash, i.role, db.now(), db.now()).lastInsertRowid;
    db.get().prepare('UPDATE staff_invites SET used_at = ?, used_by = ? WHERE id = ?').run(db.now(), sid, i.id);
    audit.log({ type: 'staff', id: sid }, 'staff.invite_accept', 'staff', sid, null, { role: i.role }, null, req.ip);
    return sid;
  });
  auth.createSession(res, req, 'staff', id);
  res.status(201).json({ staff: staffMe(db.get().prepare('SELECT * FROM staff WHERE id = ?').get(id)) });
}));

module.exports = { customer, staff, customerPublic, staffMe, bookingsModule: bookings };
