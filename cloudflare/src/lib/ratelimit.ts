// Port of src/ratelimit.js: persistent fixed-window limiter in the rate_limits table.
// One atomic statement per attempt (no read-then-write race on D1): the window restarts when it is over, otherwise the
// counter goes up; more than `limit` attempts in the window -> 429 with Retry-After (same JSON as the Node version).
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { first, now, run } from './db';
import { HttpError } from './http';

export async function hit(db: D1Database, bucket: string, limit: number, windowSec: number): Promise<void> {
  const t = now();
  const r = await first<{ count: number; window_start: number }>(db, `INSERT INTO rate_limits(bucket, count, window_start) VALUES (?1, 1, ?2)
    ON CONFLICT(bucket) DO UPDATE SET
      count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
      window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
    RETURNING count, window_start`, bucket, t, windowSec);
  if (r && r.count > limit) {
    throw new HttpError(429, 'rate_limited', 'Too many attempts. Please wait and try again.', { retry_after: windowSec - (t - r.window_start) });
  }
}

export async function reset(db: D1Database, bucket: string): Promise<void> {
  await run(db, 'DELETE FROM rate_limits WHERE bucket = ?', bucket);
}

export const clientIp = (c: Context) => c.req.header('cf-connecting-ip') || c.req.header('x-real-ip') || '0.0.0.0';

/** Per-IP limit for a named route group (like rl.perIp in the Node version). */
export const perIp = (name: string, limit: number, windowSec: number): MiddlewareHandler<AppEnv> => async (c, next) => {
  await hit(c.env.DB, `${name}:ip:${clientIp(c)}`, limit, windowSec);
  await next();
};

export async function sweep(db: D1Database): Promise<void> {
  await run(db, 'DELETE FROM rate_limits WHERE window_start < ?', now() - 86400);
}
