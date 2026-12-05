'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('./config');
const db = require('./db');
const perms = require('./permissions');
const { HttpError, randomToken, sha256 } = require('./util');

const COOKIE = { customer: 'nx7_sid', staff: 'nx7_admin_sid', guest: 'nx7_guest' };
const TTL = { customer: 30 * 86400, staff: 12 * 3600, guest: 7 * 86400 };
const CSRF_COOKIE = 'nx7_csrf';
const BCRYPT_COST = 12;

// ------------------------------------------------------------------ cookies
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || out[k] !== undefined) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip */ }
  }
  return out;
}

function cookieStr(name, value, { maxAge, httpOnly = true, sameSite = 'Lax' } = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=${sameSite}`;
  if (httpOnly) s += '; HttpOnly';
  if (config.cookieSecure) s += '; Secure';
  if (maxAge != null) s += `; Max-Age=${maxAge}`;
  return s;
}

function appendCookie(res, c) {
  // COOKIE_SECURE applies to HTTPS visits only: on a plain-http address (PC Wi-Fi IP, localhost) a Secure cookie would be
  // dropped by the browser and every form would fail with an expired-token error.
  const req = res.req;
  if (req && !req.secure && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() !== 'https') c = c.replace('; Secure', '');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
}

// ------------------------------------------------------------------ passwords
// v8.6 Cloudflare move: every stored hash is "<bcrypt>|pbkdf2-sha256$<iterations>$<salt>$<key>". bcrypt stays the check
// used here; the PBKDF2 part is what the Cloudflare Workers version verifies (bcrypt needs ~250 ms CPU, Workers Free allows
// 10 ms). Old bcrypt-only hashes get the second part at the next successful login (upgradeHash), so people who sign in
// before the move never notice it. Iterations are stored in the hash, so they can be raised later.
const CF_ITERATIONS = 30000;
const cfHash = (pw) => new Promise((ok, bad) => {
  const salt = crypto.randomBytes(16);
  crypto.pbkdf2(String(pw), salt, CF_ITERATIONS, 32, 'sha256', (e, key) => (e ? bad(e) : ok(`pbkdf2-sha256$${CF_ITERATIONS}$${salt.toString('base64')}$${key.toString('base64')}`)));
});
const bcryptPart = (hash) => String(hash || '').split('|')[0];
const hasCfHash = (hash) => String(hash || '').includes('|pbkdf2-sha256$');
// On Cloudflare (cloudflare/do) new hashes are PBKDF2 only and the PBKDF2 part is the one checked; an old bcrypt-only
// hash is still checked with bcrypt there (slower, once) and upgraded at that login.
const ON_CF = config.platform === 'cloudflare';
const cfPart = (hash) => { const s = String(hash || ''); const i = s.indexOf('pbkdf2-sha256$'); return i < 0 ? null : s.slice(i); };
function cfVerify(pw, part) {
  const [, it, salt, key] = String(part).split('$');
  const iter = Number(it);
  if (!(iter >= 1000 && iter <= 1000000) || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = crypto.pbkdf2Sync(String(pw), Buffer.from(salt, 'base64'), iter, want.length || 32, 'sha256');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const hashPassword = async (pw) => (ON_CF ? cfHash(pw) : `${await bcrypt.hash(pw, BCRYPT_COST)}|${await cfHash(pw)}`);
function checkPassword(pw, hash) {
  if (!hash) return Promise.resolve(false);
  const part = cfPart(hash);
  if (part && (ON_CF || String(hash).startsWith('pbkdf2-sha256$'))) return Promise.resolve(cfVerify(pw, part));
  return bcrypt.compare(pw, bcryptPart(hash));
}
/** After a successful password check: add the Cloudflare part to an old bcrypt-only hash (table: customers | staff). */
async function upgradeHash(table, id, pw, hash) {
  if (!hash || hasCfHash(hash) || !['customers', 'staff'].includes(table)) return;
  try {
    const next = `${bcryptPart(hash)}|${await cfHash(pw)}`;
    db.get().prepare(`UPDATE ${table} SET password_hash = ? WHERE id = ? AND password_hash = ?`).run(next, id, hash);
  } catch (e) { console.error('password hash upgrade failed', e.message); }
}
// Used to keep timing similar when the account does not exist (made on first use; same kind of hash as real accounts).
let dummyHash = null;
const dummy = () => (dummyHash ??= ON_CF ? `pbkdf2-sha256$${CF_ITERATIONS}$${crypto.randomBytes(16).toString('base64')}$${crypto.randomBytes(32).toString('base64')}` : bcrypt.hashSync('nexus7-dummy-password', 10));

function validatePassword(pw) {
  const min = Math.max(8, require('./settings').get('password_min_length') || 8);
  if (typeof pw !== 'string' || pw.length < min) return `Password must be at least ${min} characters.`;
  if (pw.length > 128) return 'Password is too long.';
  return null;
}

// ------------------------------------------------------------------ sessions
function createSession(res, req, type, subjectId, data = {}) {
  const token = randomToken(32);
  const t = db.now();
  const s = require('./settings');
  const ttl = type === 'staff' ? (s.get('staff_session_hours') || 12) * 3600 : type === 'customer' ? (s.get('customer_session_days') || 30) * 86400 : TTL[type];
  db.get().prepare(`INSERT INTO sessions(id_hash, subject_type, subject_id, data, created_at, last_seen_at, expires_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sha256(token), type, subjectId, JSON.stringify(data), t, t, t + ttl, req.ip, String(req.headers['user-agent'] || '').slice(0, 200));
  appendCookie(res, cookieStr(COOKIE[type], token, { maxAge: ttl }));
  return token;
}

function loadSession(req, type) {
  const token = req.cookies[COOKIE[type]];
  if (!token) return null;
  const s = db.get().prepare('SELECT * FROM sessions WHERE id_hash = ? AND subject_type = ?').get(sha256(token), type);
  if (!s) return null;
  const t = db.now();
  if (s.expires_at <= t) {
    db.get().prepare('DELETE FROM sessions WHERE id_hash = ?').run(s.id_hash);
    return null;
  }
  if (t - s.last_seen_at > 300) db.get().prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').run(t, s.id_hash);
  s.data = JSON.parse(s.data || '{}');
  return s;
}

function destroySession(req, res, type) {
  const token = req.cookies[COOKIE[type]];
  if (token) db.get().prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
  appendCookie(res, cookieStr(COOKIE[type], '', { maxAge: 0 }));
}

function saveSessionData(sess) {
  db.get().prepare('UPDATE sessions SET data = ? WHERE id_hash = ?').run(JSON.stringify(sess.data), sess.id_hash);
}

/** Middleware: attach req.customer / req.staff / req.guest from cookies. */
function attach(req, res, next) {
  req.cookies = parseCookies(req.headers.cookie);
  const c = loadSession(req, 'customer');
  if (c) {
    const cust = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(c.subject_id);
    if (cust && cust.status === 'active') { req.customer = cust; req.customerSession = c; }
  }
  const s = loadSession(req, 'staff');
  if (s) {
    const st = db.get().prepare('SELECT id, full_name, username, email, role, status, totp_enabled FROM staff WHERE id = ?').get(s.subject_id);
    if (st && st.status === 'active') { req.staff = st; req.staffSession = s; }
  }
  const g = loadSession(req, 'guest');
  if (g) req.guestSession = g;
  next();
}

// ------------------------------------------------------------------ CSRF
// Signed double-submit token: cookie value = rand.hmac(rand). The browser must echo it in X-CSRF-Token.
// SameSite cookies + Origin check + this token together block cross-site writes.
const sign = (v) => crypto.createHmac('sha256', config.sessionSecret).update('csrf:' + v).digest('base64url');

function issueCsrf(req, res) {
  let tok = req.cookies[CSRF_COOKIE];
  if (!tok || !validCsrf(tok)) {
    const r = randomToken(18);
    tok = `${r}.${sign(r)}`;
    appendCookie(res, cookieStr(CSRF_COOKIE, tok, { httpOnly: false, sameSite: 'Strict', maxAge: 30 * 86400 }));
  }
  return tok;
}

function validCsrf(tok) {
  const [r, sig] = String(tok).split('.');
  if (!r || !sig) return false;
  const exp = sign(r);
  return sig.length === exp.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp));
}

function csrfProtect(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) { if (req.method === 'GET') issueCsrf(req, res); return next(); }
  // Origin check when the browser sends one.
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let ok = false;
    try { ok = new URL(origin).host === host; } catch { ok = false; }
    if (!ok) return next(new HttpError(403, 'bad_origin', 'Request blocked (origin).'));
  }
  const header = req.headers['x-csrf-token'];
  const cookie = req.cookies[CSRF_COOKIE];
  if (!header || !cookie || header !== cookie || !validCsrf(header)) {
    // Hand the browser a fresh valid token with the refusal, so the page can retry at once (no reload needed).
    issueCsrf(req, res);
    return next(new HttpError(403, 'csrf', 'Your session security token expired. Reload the page and try again.'));
  }
  next();
}

// ------------------------------------------------------------------ guards
function requireCustomer(req, res, next) {
  if (!req.customer) return next(new HttpError(401, 'login_required', 'Please log in.'));
  next();
}

function requireStaff(req, res, next) {
  if (!req.staff) return next(new HttpError(401, 'staff_login_required', 'Staff login required.'));
  next();
}

// When the Super Admin requires 2FA, staff without it can only reach their own 2FA setup.
function needs2fa(req) {
  return !req.staff.totp_enabled && require('./settings').get('staff_2fa_required');
}

function requirePerm(...needed) {
  return (req, res, next) => {
    if (!req.staff) return next(new HttpError(401, 'staff_login_required', 'Staff login required.'));
    if (needs2fa(req)) return next(new HttpError(403, 'setup_2fa', 'Set up two-factor authentication first (My account → Security).'));
    for (const p of needed) {
      if (!perms.staffHas(req.staff, p)) return next(new HttpError(403, 'forbidden', 'You do not have permission for this action.'));
    }
    next();
  };
}

const can = (req, p) => !!req.staff && perms.staffHas(req.staff, p);

function actorOf(req) {
  if (req.staff) return { type: 'staff', id: req.staff.id };
  if (req.customer) return { type: 'customer', id: req.customer.id };
  return { type: 'guest', id: null };
}

function sweepSessions() {
  db.get().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(db.now());
}

module.exports = {
  COOKIE, parseCookies, hashPassword, checkPassword, upgradeHash, hasCfHash, CF_ITERATIONS, validatePassword,
  createSession, loadSession, destroySession, saveSessionData, attach,
  issueCsrf, csrfProtect, requireCustomer, requireStaff, requirePerm, can, actorOf, sweepSessions,
};
Object.defineProperty(module.exports, "DUMMY_HASH", { get: dummy, enumerable: true });
