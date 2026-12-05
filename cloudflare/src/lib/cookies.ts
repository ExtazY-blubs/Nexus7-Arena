// Port of the cookie helpers in src/auth.js (same names, same attributes).
import type { Context } from 'hono';
import type { AppEnv } from '../env';

export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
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

export function cookieStr(name: string, value: string, opts: { maxAge?: number; httpOnly?: boolean; sameSite?: 'Lax' | 'Strict'; secure: boolean }): string {
  const { maxAge, httpOnly = true, sameSite = 'Lax', secure } = opts;
  let s = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=${sameSite}`;
  if (httpOnly) s += '; HttpOnly';
  if (secure) s += '; Secure'; // the Node version drops Secure on plain-http visits; same here
  if (maxAge != null) s += `; Max-Age=${maxAge}`;
  return s;
}

/** Queue a Set-Cookie header (several per response are allowed). */
export function setCookie(c: Context<AppEnv>, value: string): void {
  c.get('setCookies').push(value);
}
