'use strict';
// Hidden admin panel.
// The admin panel has a secret address (e.g. /manage-k3x9q2w7vd). Opening it sets an HttpOnly "gate" cookie and forwards to
// the panel. Without that cookie (or a signed-in staff session), every admin page, admin file and admin API call answers
// exactly like a page that does not exist (404), so visitors and scanners cannot tell there is an admin panel at all.
// The real protection is still the staff login (+ optional 2FA, rate limits, permissions); this hides the door.
//   - ADMIN_PATH in .env overrides the stored address. Otherwise it is generated once and stored in settings (admin_path).
//   - Super Admin can generate a new address in Admin > Security; the old link and every gate cookie stop working at once.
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

/** Current secret address ("/manage-xxxx"). */
function adminPath() {
  const env = String(process.env.ADMIN_PATH || '').trim().toLowerCase().replace(/\/+$/, '');
  if (env && VALID.test(env) && !RESERVED.test(env)) return env;
  let p = settings.get('admin_path');
  if (!p || !VALID.test(p)) { p = randomPath(); settings.set('admin_path', p); }
  return p;
}
const fromEnv = () => { const env = String(process.env.ADMIN_PATH || '').trim().toLowerCase().replace(/\/+$/, ''); return !!(env && VALID.test(env) && !RESERVED.test(env)); };

const sig = (p) => crypto.createHmac('sha256', config.sessionSecret).update('admin-gate:' + p).digest('base64url').slice(0, 32);
function hasGate(req) {
  const v = req.cookies && req.cookies[COOKIE];
  if (!v) return false;
  const a = Buffer.from(String(v)), b = Buffer.from(sig(adminPath()));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const allowed = (req) => !!req.staff || hasGate(req);

function setGate(res) {
  const parts = [`${COOKIE}=${sig(adminPath())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`];
  const https = res.req && (res.req.secure || String(res.req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  if (config.cookieSecure && https) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, parts.join('; ')) : parts.join('; '));
}

/**
 * Express middleware, mounted before the API and static files.
 *   /<secret>[/anything]  -> set gate cookie, redirect to /admin/<anything> (the #fragment, e.g. an invite token, is kept by the browser)
 *   /admin, /admin/*      -> 404 page unless allowed
 *   /api/admin/*          -> 404 JSON unless allowed
 */
function middleware(pub) {
  return (req, res, next) => {
    const p = adminPath();
    const url = req.path;
    if (url === p || url.startsWith(p + '/')) {
      setGate(res);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      const rest = url.slice(p.length).replace(/^\/+/, '');
      return res.redirect(302, '/admin/' + (rest && /^[a-z0-9._-]+\.html$/i.test(rest) ? rest : ''));
    }
    // Public "Staff login" link (footer): same as the secret entrance, unless the owner switched the link off.
    if (url === '/staff-login') {
      if (require('./settings').get('show_staff_login') === false) return next();
      setGate(res);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      // Straight to the login page (it forwards signed-in staff to the dashboard). One hop, no client-side redirect
      // that could override a visitor's next click.
      return res.redirect(302, '/admin/login.html');
    }
    const isAdminPage = url === '/admin' || url.startsWith('/admin/');
    const isAdminApi = url.startsWith('/api/admin/') || url === '/api/admin';
    if (!isAdminPage && !isAdminApi) return next();
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (allowed(req)) {
      if (isAdminPage) res.setHeader('Cache-Control', 'no-store');
      return next();
    }
    if (isAdminApi) return res.status(404).json({ error: 'not_found', message: 'Not found.' });
    return res.status(404).sendFile(path.join(pub, '404.html'));
  };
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

module.exports = { COOKIE, adminPath, fromEnv, hasGate, allowed, setGate, middleware, rotate, entranceUrl };
