'use strict';
// Hidden admin panel.
// The admin panel has a secret address (e.g. /manage-k3x9q2w7vd). Opening it sets an HttpOnly "gate" cookie and forwards to
// the panel. Without that cookie (or a signed-in staff session), every admin page, admin file and admin API call answers
// exactly like a page that does not exist (404), so visitors and scanners cannot tell there is an admin panel at all.
// The real protection is still the staff login (+ optional 2FA, rate limits, permissions); this hides the door.
//   - ADMIN_PATH in .env overrides the stored address. Otherwise it is generated once and stored in settings (admin_path).
//   - Super Admin can generate a new address in Admin > Security; the old link and every gate cookie stop working at once.
// v8.12: two separate entrances. The Super Admin signs in only through the admin address (ADMIN_PATH); every other role
// (admins, managers, staff) only through the staff address (STAFF_PATH, or a generated one stored as staff_path). The public
// footer "Staff login" (/staff-login) is a decoy page: it opens nothing.
const crypto = require('crypto');
const path = require('path');
const config = require('./config');
const settings = require('./settings');
const audit = require('./audit');

const COOKIE = 'nx7_gate';
const MAX_AGE = 180 * 24 * 3600;
const VALID = /^\/[a-z0-9][a-z0-9_-]{7,63}$/;
const RESERVED = /^\/(api|admin|assets|images|brand|fonts|account|sw\.js|manifest|styleguide)/;

function randomPath() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.randomBytes(12)) s += abc[b % abc.length];
  return '/manage-' + s;
}

const envPath = (name) => {
  const v = String(process.env[name] || '').trim().toLowerCase().replace(/\/+$/, '');
  return v && VALID.test(v) && !RESERVED.test(v) && v !== '/staff-login' ? v : '';
};

/** Super Admin's secret address ("/manage-xxxx"). */
function adminPath() {
  const env = envPath('ADMIN_PATH');
  if (env) return env;
  let p = settings.get('admin_path');
  if (!p || !VALID.test(p)) { p = randomPath(); settings.set('admin_path', p); }
  return p;
}
const fromEnv = () => !!envPath('ADMIN_PATH');

/** Address for every other role (admins, managers, staff). Never the same as the Super Admin's. */
function staffPath() {
  const env = envPath('STAFF_PATH');
  if (env && env !== adminPath()) return env;
  let p = settings.get('staff_path');
  if (!p || !VALID.test(p) || p === adminPath()) { p = randomPath(); settings.set('staff_path', p); }
  return p;
}
const staffFromEnv = () => { const e = envPath('STAFF_PATH'); return !!e && e !== adminPath(); };

const sig = (p) => crypto.createHmac('sha256', config.sessionSecret).update('admin-gate:' + p).digest('base64url').slice(0, 32);
const same = (v, w) => { const a = Buffer.from(String(v)), b = Buffer.from(w); return a.length === b.length && crypto.timingSafeEqual(a, b); };
/** Which entrance this browser came through: 'super', 'staff' or null. */
function gateKind(req) {
  const v = req.cookies && req.cookies[COOKIE];
  if (!v) return null;
  if (same(v, sig(adminPath()))) return 'super';
  if (same(v, sig(staffPath()))) return 'staff';
  return null;
}
const hasGate = (req) => !!gateKind(req);
const allowed = (req) => !!req.staff || hasGate(req);
/** May this role sign in through the entrance this browser used? Super Admin: admin address only; others: staff address only. */
const entranceFits = (req, role) => gateKind(req) === (role === 'super_admin' ? 'super' : 'staff');

function setGate(res, kind = 'super') {
  const parts = [`${COOKIE}=${sig(kind === 'staff' ? staffPath() : adminPath())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`];
  const https = res.req && (res.req.secure || String(res.req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  if (config.cookieSecure && https) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, parts.join('; ')) : parts.join('; '));
}

/**
 * Express middleware, mounted before the API and static files.
 *   /<secret>/[file]      -> set gate cookie, serve the admin panel file (internally /admin/[file]); the URL keeps the secret address
 *   /admin, /admin/*      -> 404 page (signed-in staff are sent to their own address)
 *   /api/admin/*          -> 404 JSON unless allowed
 */
function middleware(pub) {
  return (req, res, next) => {
    const url = req.path;
    // v8.13: the panel lives AT the secret address (/manage-xxxx/, /manage-xxxx/login.html, its css/js). There is no
    // public /admin page: the request is handed on internally as /admin/... and the browser never sees that name.
    const door = [['super', adminPath()], ['staff', staffPath()]].find(([, x]) => url === x || url.startsWith(x + '/'));
    if (door) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (gateKind(req) !== door[0]) setGate(res, door[0]);
      const q = req.originalUrl.indexOf('?');
      if (url === door[1]) return res.redirect(302, door[1] + '/' + (q < 0 ? '' : req.originalUrl.slice(q)));
      req.url = '/admin' + req.url.slice(door[1].length);
      return next();
    }
    // Public "Staff login" link (footer): a decoy (v8.14). It looks exactly like the staff login, but it opens no door,
    // sets no cookie and its form never signs anyone in — not even with the Super Admin's real password. Only the
    // secret addresses lead to the real login.
    if (url === '/staff-login' || url.startsWith('/staff-login/')) {
      if (require('./settings').get('show_staff_login') === false) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (url === '/staff-login') return res.redirect(302, '/staff-login/');
      const f = { '/staff-login/': 'login.html', '/staff-login/login.html': 'login.html', '/staff-login/admin.css': 'admin.css', '/staff-login/admin-login.js': 'admin-login.js' }[url];
      if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) return res.status(404).sendFile(path.join(pub, '404.html'));
      req.url = '/admin/' + f;
      return next();
    }
    const isAdminPage = url === '/admin' || url.startsWith('/admin/');
    const isAdminApi = url.startsWith('/api/admin/') || url === '/api/admin';
    if (!isAdminPage && !isAdminApi) return next();
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (isAdminPage) {
      // Old /admin/#/... links (notifications, e-mails) still work for someone already signed in: they go to their own
      // address. Everyone else gets the ordinary "page not found" — typing /admin shows nothing, not even a login page.
      if (req.staff && (req.method === 'GET' || req.method === 'HEAD')) {
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(302, pathFor(req.staff.role) + (req.originalUrl.slice('/admin'.length).replace(/^\/?/, '/')));
      }
      return res.status(404).sendFile(path.join(pub, '404.html'));
    }
    if (allowed(req)) return next();
    return res.status(404).json({ error: 'not_found', message: 'Not found.' });
  };
}

/** API of the decoy login (/api/staff-login): every attempt is refused like a wrong password and recorded. */
function decoyApi() {
  const router = require('express').Router();
  const rl = require('./ratelimit');
  const wait = () => new Promise((r) => setTimeout(r, 400 + crypto.randomInt(400))); // about as slow as a real password check
  router.post('/login', rl.perIp('decoy_login', 10, 900), async (req, res, next) => {
    try {
      const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 120);
      audit.log({ type: 'system', id: null }, 'staff.decoy_login', 'staff', null, null, { username, page: '/staff-login' }, 'Sign-in tried on the public decoy page (never allowed)', req.ip);
      await wait();
      res.status(401).json({ error: 'bad_credentials', message: 'Username or password is incorrect.' });
    } catch (e) { next(e); }
  });
  router.post('/forgot', rl.perIp('decoy_forgot', 5, 3600), async (req, res) => {
    await wait();
    res.json({ ok: true, email_configured: require('./messaging').providerStatus().email.configured });
  });
  return router;
}

/** Super Admin: new secret address. Old links and gate cookies stop working; signed-in staff keep their session. */
function rotate(staff, ip) {
  if (fromEnv()) {
    const { fail } = require('./util');
    fail(409, 'admin_path_env', 'The admin address is fixed by ADMIN_PATH in the .env file. Change it there and restart.');
  }
  const p = randomPath();
  settings.set('admin_path', p, staff.id);
  audit.log({ type: 'staff', id: staff.id }, 'security.admin_path_rotate', 'setting', 'admin_path', null, null, 'New hidden admin address generated', ip);
  return p;
}

/** Absolute URL of the hidden admin entrance (for console output, invites and reset links). */
const entranceUrl = (suffix = '') => `${config.publicBaseUrl}${adminPath()}${suffix ? '/' + suffix.replace(/^\/+/, '') : '/'}`;
/** Entrance of the other roles (for their invites and reset links). */
const staffEntranceUrl = (suffix = '') => `${config.publicBaseUrl}${staffPath()}${suffix ? '/' + suffix.replace(/^\/+/, '') : '/'}`;
/** Path (no host) of the entrance for a role. */
const pathFor = (role) => (role === 'super_admin' ? adminPath() : staffPath());
const urlFor = (role, suffix) => (role === 'super_admin' ? entranceUrl(suffix) : staffEntranceUrl(suffix));

module.exports = { decoyApi, COOKIE, adminPath, staffPath, fromEnv, staffFromEnv, gateKind, hasGate, allowed, entranceFits, setGate, middleware, rotate,
  entranceUrl, staffEntranceUrl, pathFor, urlFor };
