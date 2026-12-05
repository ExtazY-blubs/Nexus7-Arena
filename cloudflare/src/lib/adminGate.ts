// Port of src/adminGate.js — hidden admin panel. Opening the secret address (/manage-xxxx) sets an HttpOnly gate cookie
// and forwards to the panel. Without it (or a signed-in staff session) every admin page and admin API answers 404, so the
// panel cannot be found. The real protection stays the staff login (+2FA, rate limits, permissions).
// Cloudflare difference: the secret address must start with /manage- (only those paths run code; see tools/build-site.mjs).
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { logStmt } from './audit';
import { hmac, safeEqual } from './crypto';
import { HttpError } from './http';
import * as settings from './settings';

export const GATE_COOKIE = 'nx7_gate';
const MAX_AGE = 180 * 24 * 3600;
const VALID = /^\/manage-[a-z0-9_-]{4,56}$/;

function randomPath(): string {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(12))) s += abc[b % abc.length];
  return '/manage-' + s;
}

const envPath = (c: Context<AppEnv>) => String(c.env.ADMIN_PATH || '').trim().toLowerCase().replace(/\/+$/, '');
export const fromEnv = (c: Context<AppEnv>) => VALID.test(envPath(c));

/** Current secret address ("/manage-xxxx"). */
export async function adminPath(c: Context<AppEnv>): Promise<string> {
  if (fromEnv(c)) return envPath(c);
  let p = await settings.get<string>(c.env.DB, 'admin_path');
  if (!p || !VALID.test(p)) { p = randomPath(); await settings.set(c.env.DB, 'admin_path', p); }
  return p;
}

const sig = async (c: Context<AppEnv>, p: string) => (await hmac(c.env.SESSION_SECRET, 'admin-gate:' + p)).slice(0, 32);

export async function hasGate(c: Context<AppEnv>): Promise<boolean> {
  const v = c.get('cookies')[GATE_COOKIE];
  return !!v && safeEqual(v, await sig(c, await adminPath(c)));
}

async function gateCookie(c: Context<AppEnv>): Promise<string> {
  const parts = [`${GATE_COOKIE}=${await sig(c, await adminPath(c))}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`];
  if (c.get('secure')) parts.push('Secure');
  return parts.join('; ');
}

/** Serve a file of the static site (Pages ASSETS binding). */
function asset(c: Context<AppEnv>, path: string, status = 200): Promise<Response> | Response {
  if (!c.env.ASSETS) return c.text(`[asset ${path}]`, status as 200); // no ASSETS binding outside Pages (tests)
  const url = new URL(path, c.req.url);
  return c.env.ASSETS.fetch(new Request(url, { headers: c.req.raw.headers })).then((r) => new Response(r.body, { status, headers: r.headers }));
}

const noIndex = (c: Context<AppEnv>) => { c.header('X-Robots-Tag', 'noindex, nofollow'); c.header('Cache-Control', 'no-store'); };

/**
 *   /<secret>[/page.html] -> gate cookie, 302 to /admin/<page>
 *   /staff-login           -> same, to /admin/login.html (unless the owner switched the footer link off)
 *   /admin, /admin/*       -> the admin files if allowed, else the normal 404 page
 *   /api/admin/*           -> 404 JSON unless allowed
 */
export const gate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const url = c.req.path;
  if (url.startsWith('/manage-')) {
    const p = await adminPath(c);
    if (url === p || url.startsWith(p + '/')) {
      c.get('setCookies').push(await gateCookie(c));
      noIndex(c);
      const rest = url.slice(p.length).replace(/^\/+/, '');
      return c.redirect('/admin/' + (rest && /^[a-z0-9._-]+\.html$/i.test(rest) ? rest : ''), 302);
    }
    return asset(c, '/404.html', 404);
  }
  if (url === '/staff-login') {
    if ((await settings.get<boolean>(c.env.DB, 'show_staff_login')) === false) return asset(c, '/404.html', 404);
    c.get('setCookies').push(await gateCookie(c));
    noIndex(c);
    return c.redirect('/admin/login.html', 302);
  }
  const isAdminPage = url === '/admin' || url.startsWith('/admin/');
  const isAdminApi = url === '/api/admin' || url.startsWith('/api/admin/');
  if (!isAdminPage && !isAdminApi) return next();
  c.header('X-Robots-Tag', 'noindex, nofollow');
  const allowed = !!c.get('staff') || (await hasGate(c));
  if (!allowed) {
    if (isAdminApi) return c.json({ error: 'not_found', message: 'Not found.' }, 404);
    return asset(c, '/404.html', 404);
  }
  if (isAdminPage) {
    c.header('Cache-Control', 'no-store');
    const file = url === '/admin' || url === '/admin/' ? '/admin/index.html' : url;
    return asset(c, file);
  }
  return next();
};

/** Super Admin: new secret address. Old links and gate cookies stop working; signed-in staff keep their session. */
export async function rotate(c: Context<AppEnv>, staffId: number, ip: string): Promise<string> {
  if (fromEnv(c)) throw new HttpError(409, 'admin_path_env', 'The admin address is fixed by ADMIN_PATH in the Cloudflare settings. Change it there.');
  const p = randomPath();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES ('admin_path', ?, unixepoch(), ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`).bind(JSON.stringify(p), staffId),
    logStmt(c.env.DB, { type: 'staff', id: staffId }, 'security.admin_path_rotate', 'setting', 'admin_path', null, null, 'New hidden admin address generated', ip),
  ]);
  return p;
}
