// Nexus7 Arena API on Cloudflare (Hono). Same paths, methods and JSON as the Express version (server.js + src/routes).
// Phase 4 skeleton: global middleware + the first routes; the rest is ported route group by route group
// (docs/cloudflare-migration/API_MIGRATION_MAP.md).
import { Hono } from 'hono';
import type { AppEnv } from './env';
import { gate } from './lib/adminGate';
import { attach } from './lib/auth';
import { parseCookies } from './lib/cookies';
import { csrfProtect, issueCsrf } from './lib/csrf';
import { all, first } from './lib/db';
import { errorResponse, notFound } from './lib/http';
import { customerAuth } from './routes/customerAuth';
import { staffAuth } from './routes/staffAuth';
import * as settings from './lib/settings';

export const app = new Hono<AppEnv>();

// ---------------------------------------------------------------- global middleware
app.use('*', async (c, next) => {
  c.set('cookies', parseCookies(c.req.header('cookie')));
  c.set('setCookies', []);
  c.set('secure', new URL(c.req.url).protocol === 'https:');
  await next();
  for (const v of c.get('setCookies')) c.res.headers.append('Set-Cookie', v);
  // security headers (API responses; HTML pages get theirs from the Pages _headers file)
  const h = c.res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Frame-Options', 'SAMEORIGIN');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (c.get('secure')) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
});
// sessions first (a signed-in staff member passes the admin gate), then the hidden-admin gate
app.use('*', attach);
app.use('*', gate);

const api = new Hono<AppEnv>();
api.use('*', csrfProtect);
api.use('*', async (c, next) => { await next(); c.res.headers.set('Cache-Control', 'no-store'); });

// ---------------------------------------------------------------- routes (ported from src/routes/public.js)
api.get('/csrf', async (c) => c.json({ token: await issueCsrf(c) }));

// Real reviews only. Below the minimum count this returns { enough: false } and no numbers.  (src/reviews.js publicSummary)
api.get('/public/reviews', async (c) => {
  const db = c.env.DB;
  const min = await settings.get<number>(db, 'reviews_min_count');
  const s = await first<{ c: number; a: number | null }>(db, `SELECT COUNT(*) c, AVG(rating) a FROM reviews WHERE status = 'visible'`);
  if (!s || s.c < min) return c.json({ enough: false, min_count: min, count: null, average: null, items: [] });
  const rows = await all<{ rating: number; comment: string; activity: string; created_at: number; full_name: string }>(db,
    `SELECT r.rating, r.comment, r.activity, r.created_at, c.full_name FROM reviews r JOIN customers c ON c.id = r.customer_id
    WHERE r.status = 'visible' ORDER BY r.created_at DESC LIMIT 12`);
  const items = rows.map((r) => {
    const parts = String(r.full_name).trim().split(/\s+/); // first name + initial only
    return { rating: r.rating, comment: r.comment, activity: r.activity, created_at: r.created_at, name: parts[0] + (parts[1] ? ' ' + parts[1][0] + '.' : '') };
  });
  return c.json({ enough: true, min_count: min, count: s.c, average: Math.round((s.a ?? 0) * 10) / 10, items });
});

// Cloudflare-only: deployment check (no data, no secrets).
api.get('/_cf/health', async (c) => {
  const t = await first<{ n: number }>(c.env.DB, `SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table'`);
  return c.json({ ok: true, tables: t?.n ?? 0 });
});

api.route('/auth', customerAuth);
api.route('/admin/auth', staffAuth);

api.all('*', notFound);
app.route('/api', api);

app.notFound(notFound);
app.onError((err, c) => errorResponse(err, c));
