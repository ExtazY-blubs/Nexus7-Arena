// Port of issueCsrf / validCsrf / csrfProtect (src/auth.js). Token "<random>.<HMAC('csrf:'+random)>" in the readable
// cookie nx7_csrf; every non-GET /api request must echo it in the X-CSRF-Token header, and a browser Origin must match.
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { cookieStr, setCookie } from './cookies';
import { hmac, randomToken, safeEqual } from './crypto';
import { HttpError } from './http';

export const CSRF_COOKIE = 'nx7_csrf';
const sign = (c: Context<AppEnv>, r: string) => hmac(c.env.SESSION_SECRET, 'csrf:' + r);

export async function validCsrf(c: Context<AppEnv>, tok: string | undefined): Promise<boolean> {
  const [r, sig] = String(tok || '').split('.');
  if (!r || !sig) return false;
  return safeEqual(sig, await sign(c, r));
}

export async function issueCsrf(c: Context<AppEnv>): Promise<string> {
  let tok = c.get('cookies')[CSRF_COOKIE];
  if (!tok || !(await validCsrf(c, tok))) {
    const r = randomToken(18);
    tok = `${r}.${await sign(c, r)}`;
    setCookie(c, cookieStr(CSRF_COOKIE, tok, { httpOnly: false, sameSite: 'Strict', maxAge: 30 * 86400, secure: c.get('secure') }));
  }
  return tok;
}

export const csrfProtect: MiddlewareHandler<AppEnv> = async (c, next) => {
  const m = c.req.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') {
    if (m === 'GET') await issueCsrf(c);
    return next();
  }
  const origin = c.req.header('origin');
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === new URL(c.req.url).host; } catch { ok = false; }
    if (!ok) throw new HttpError(403, 'bad_origin', 'Request blocked (origin).');
  }
  const header = c.req.header('x-csrf-token');
  const cookie = c.get('cookies')[CSRF_COOKIE];
  if (!header || !cookie || header !== cookie || !(await validCsrf(c, header))) {
    // hand the browser a fresh valid token with the refusal, so the page can retry at once (same as Node)
    await issueCsrf(c);
    throw new HttpError(403, 'csrf', 'Your session security token expired. Reload the page and try again.');
  }
  return next();
};
