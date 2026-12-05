// Port of the session + guard parts of src/auth.js. Same cookie names, lifetimes, table and error JSON.
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { cookieStr, setCookie } from './cookies';
import { randomToken, sha256Hex } from './crypto';
import { first, now, run } from './db';
import { HttpError } from './http';
import { permsOfStaff, type StaffRow } from './permissions';
import { clientIp } from './ratelimit';
import * as settings from './settings';

export const COOKIE = { customer: 'nx7_sid', staff: 'nx7_admin_sid', guest: 'nx7_guest' } as const;
const TTL = { customer: 30 * 86400, staff: 12 * 3600, guest: 7 * 86400 };
type SubjectType = keyof typeof COOKIE;

export type Session = { id_hash: string; subject_type: SubjectType; subject_id: number | null; data: Record<string, unknown>; expires_at: number; last_seen_at: number };

export async function validatePassword(db: D1Database, pw: unknown): Promise<string | null> {
  const min = Math.max(8, (await settings.get<number>(db, 'password_min_length')) || 8);
  if (typeof pw !== 'string' || pw.length < min) return `Password must be at least ${min} characters.`;
  if (pw.length > 128) return 'Password is too long.';
  return null;
}

export async function createSession(c: Context<AppEnv>, type: SubjectType, subjectId: number | null, data: Record<string, unknown> = {}): Promise<string> {
  const db = c.env.DB;
  const token = randomToken(32);
  const t = now();
  const ttl = type === 'staff' ? ((await settings.get<number>(db, 'staff_session_hours')) || 12) * 3600
    : type === 'customer' ? ((await settings.get<number>(db, 'customer_session_days')) || 30) * 86400 : TTL[type];
  await run(db, `INSERT INTO sessions(id_hash, subject_type, subject_id, data, created_at, last_seen_at, expires_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, await sha256Hex(token), type, subjectId, JSON.stringify(data), t, t, t + ttl, clientIp(c),
  String(c.req.header('user-agent') || '').slice(0, 200));
  setCookie(c, cookieStr(COOKIE[type], token, { maxAge: ttl, secure: c.get('secure') }));
  return token;
}

export async function loadSession(c: Context<AppEnv>, type: SubjectType): Promise<Session | null> {
  const token = c.get('cookies')[COOKIE[type]];
  if (!token) return null;
  const db = c.env.DB;
  const s = await first<Session & { data: string }>(db, 'SELECT * FROM sessions WHERE id_hash = ? AND subject_type = ?', await sha256Hex(token), type);
  if (!s) return null;
  const t = now();
  if (s.expires_at <= t) { await run(db, 'DELETE FROM sessions WHERE id_hash = ?', s.id_hash); return null; }
  // "last seen" at most every 5 minutes (also keeps D1 writes low)
  if (t - s.last_seen_at > 300) c.executionCtx.waitUntil(run(db, 'UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?', t, s.id_hash).catch(() => {}));
  return { ...s, data: JSON.parse(s.data || '{}') };
}

export async function destroySession(c: Context<AppEnv>, type: SubjectType): Promise<void> {
  const token = c.get('cookies')[COOKIE[type]];
  if (token) await run(c.env.DB, 'DELETE FROM sessions WHERE id_hash = ?', await sha256Hex(token));
  setCookie(c, cookieStr(COOKIE[type], '', { maxAge: 0, secure: c.get('secure') }));
}

export async function saveSessionData(db: D1Database, sess: Session): Promise<void> {
  await run(db, 'UPDATE sessions SET data = ? WHERE id_hash = ?', JSON.stringify(sess.data), sess.id_hash);
}

/** Middleware: attach customer / staff / guest session from cookies (only the cookies that are present cost a query). */
export const attach: MiddlewareHandler<AppEnv> = async (c, next) => {
  const ck = c.get('cookies');
  if (ck[COOKIE.customer]) {
    const s = await loadSession(c, 'customer');
    if (s) {
      const cust = await first<Record<string, unknown> & { id: number; status: string }>(c.env.DB, 'SELECT * FROM customers WHERE id = ?', s.subject_id);
      if (cust && cust.status === 'active') { c.set('customer', cust); c.set('customerSession', s); }
    }
  }
  if (ck[COOKIE.staff]) {
    const s = await loadSession(c, 'staff');
    if (s) {
      const st = await first<StaffRow>(c.env.DB, 'SELECT id, full_name, username, email, role, status, totp_enabled FROM staff WHERE id = ?', s.subject_id);
      if (st && st.status === 'active') { c.set('staff', st); c.set('staffSession', s); }
    }
  }
  if (ck[COOKIE.guest]) { const g = await loadSession(c, 'guest'); if (g) c.set('guestSession', g); }
  await next();
};

// ---------------------------------------------------------------- guards (same codes and messages as Node)
export const requireCustomer: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('customer')) throw new HttpError(401, 'login_required', 'Please log in.');
  await next();
};
export const requireStaff: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('staff')) throw new HttpError(401, 'staff_login_required', 'Staff login required.');
  await next();
};

/** The staff member's permissions (loaded once per request). */
export async function staffPerms(c: Context<AppEnv>): Promise<Set<string>> {
  let p = c.get('perms');
  if (!p) { p = await permsOfStaff(c.env.DB, c.get('staff')!); c.set('perms', p); }
  return p;
}
export async function can(c: Context<AppEnv>, perm: string): Promise<boolean> {
  return !!c.get('staff') && (await staffPerms(c)).has(perm);
}

export const requirePerm = (...needed: string[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const staff = c.get('staff');
  if (!staff) throw new HttpError(401, 'staff_login_required', 'Staff login required.');
  // When the Super Admin requires 2FA, staff without it can only reach their own 2FA setup.
  if (!staff.totp_enabled && (await settings.get<boolean>(c.env.DB, 'staff_2fa_required'))) {
    throw new HttpError(403, 'setup_2fa', 'Set up two-factor authentication first (My account → Security).');
  }
  const mine = await staffPerms(c);
  for (const p of needed) if (!mine.has(p)) throw new HttpError(403, 'forbidden', 'You do not have permission for this action.');
  await next();
};

export function actorOf(c: Context<AppEnv>): { type: 'staff' | 'customer' | 'guest'; id: number | null } {
  const s = c.get('staff'); if (s) return { type: 'staff', id: s.id };
  const cu = c.get('customer'); if (cu) return { type: 'customer', id: cu.id };
  return { type: 'guest', id: null };
}

export async function sweepSessions(db: D1Database): Promise<void> {
  await run(db, 'DELETE FROM sessions WHERE expires_at <= ?', now());
}
