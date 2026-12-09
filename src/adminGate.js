'use strict';
// Hidden admin panel.
// The admin panel has a secret address (e.g. /manage-k3x9q2w7vd). Opening it sets an HttpOnly "gate" cookie and forwards to
// the panel. Without that cookie (or a signed-in staff session), every admin page, admin file and admin API call answers
// exactly like a page that does not exist (404), so visitors and scanners cannot tell there is an admin panel at all.
// The real protection is still the staff login (+ optional 2FA, rate limits, permissions); this hides the door.
//   - ADMIN_PATH in .env overrides the stored address. Otherwise it is generated once and stored in settings (admin_path).
//   - Super Admin can generate a new address in Admin > Security; the old link and every gate cookie stop working at once.
// v8.22: ONE entrance for everyone. The Super Admin, admins, managers and staff all sign in at the staff address: the
// public footer "Staff login" link (/staff-login), or STAFF_PATH / a generated private address when that link is switched
// off. The old Super Admin address (ADMIN_PATH or the stored admin_path, v8.12–v8.21) is retired: it only forwards to the
// staff address, so old bookmarks keep working. Password, 2FA, rate limits and permissions are unchanged.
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

/** The retired Super Admin address (v8.12–v8.21), if this install ever had one. It only forwards to the staff address. */
function oldAdminPath() {
  const env = envPath('ADMIN_PATH');
  if (env) return env;
  const p = settings.get('admin_path');
  return p && VALID.test(p) ? p : '';
}

/** The sign-in address for every role, the Super Admin included.
 *  STAFF_PATH if set; otherwise the public footer link /staff-login; if that link is switched off, a generated one. */
const PUBLIC_STAFF = '/staff-login';
const publicStaffOn = () => settings.get('show_staff_login') !== false;
function staffPath() {
  const env = envPath('STAFF_PATH');
  if (env) return env;
  if (publicStaffOn()) return PUBLIC_STAFF;
  let p = settings.get('staff_path');
  if (!p || !VALID.test(p) || p === oldAdminPath()) { p = randomPath(); settings.set('staff_path', p); }
  return p;
}
const staffFromEnv = () => !!envPath('STAFF_PATH');
/** Kept for older callers (scripts, tests): there is only one entrance now. */
const adminPath = () => staffPath();

const sig = (p) => crypto.createHmac('sha256', config.sessionSecret).update('admin-gate:' + p).digest('base64url').slice(0, 32);
const same = (v, w) => { const a = Buffer.from(String(v)), b = Buffer.from(w); return a.length === b.length && crypto.timingSafeEqual(a, b); };
/** Did this browser come through the sign-in address? 'staff' or null. */
function gateKind(req) {
  const v = req.cookies && req.cookies[COOKIE];
  return v && same(v, sig(staffPath())) ? 'staff' : null;
}
const hasGate = (req) => !!gateKind(req);
const allowed = (req) => !!req.staff || hasGate(req);
/** Every role signs in through the one sign-in address (the browser must have opened it). */
const entranceFits = (req) => gateKind(req) === 'staff';

function setGate(res) {
  const parts = [`${COOKIE}=${sig(staffPath())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`];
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
    const at = (x) => !!x && (url === x || url.startsWith(x + '/'));
    const sp = staffPath(), old = oldAdminPath();
    if (old && old !== sp && old !== PUBLIC_STAFF && at(old)) {
      // v8.22: the retired Super Admin address forwards to the one sign-in address (old bookmarks keep working)
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.redirect(302, sp + '/' + req.originalUrl.slice(old.length).replace(/^\/?/, ''));
    }
    const doors = [['staff', sp]];
    if (publicStaffOn() && sp !== PUBLIC_STAFF) doors.push(['staff', PUBLIC_STAFF]); // footer link stays a door too
    const door = doors.find(([, x]) => at(x));
    if (door) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (!gateKind(req)) setGate(res);
      const q = req.originalUrl.indexOf('?');
      if (url === door[1]) return res.redirect(302, door[1] + '/' + (q < 0 ? '' : req.originalUrl.slice(q)));
      req.url = '/admin' + req.url.slice(door[1].length);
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
        return res.redirect(302, staffPath() + (req.originalUrl.slice('/admin'.length).replace(/^\/?/, '/')));
      }
      return res.status(404).sendFile(path.join(pub, '404.html'));
    }
    if (allowed(req)) return next();
    return res.status(404).json({ error: 'not_found', message: 'Not found.' });
  };
}

/** Absolute URL of the sign-in address (console output, invites and reset links), for every role. */
const staffEntranceUrl = (suffix = '') => `${config.publicBaseUrl}${staffPath()}${suffix ? '/' + suffix.replace(/^\/+/, '') : '/'}`;
const entranceUrl = staffEntranceUrl;
const pathFor = () => staffPath();
const urlFor = (role, suffix) => staffEntranceUrl(suffix);

module.exports = { COOKIE, adminPath, oldAdminPath, staffPath, staffFromEnv, gateKind, hasGate, allowed, entranceFits, setGate, middleware,
  entranceUrl, staffEntranceUrl, pathFor, urlFor };
