'use strict';
const db = require('./db');
const { HttpError } = require('./util');

/**
 * Persistent fixed-window limiter stored in SQLite (survives restarts).
 * hit() counts an attempt and throws 429 once the limit is exceeded.
 */
function hit(bucket, limit, windowSec) {
  const d = db.get();
  const t = db.now();
  const row = d.prepare('SELECT count, window_start FROM rate_limits WHERE bucket = ?').get(bucket);
  if (!row || t - row.window_start >= windowSec) {
    d.prepare('INSERT INTO rate_limits(bucket, count, window_start) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = 1, window_start = excluded.window_start').run(bucket, t);
    return;
  }
  if (row.count >= limit) {
    const retry = windowSec - (t - row.window_start);
    throw new HttpError(429, 'rate_limited', 'Too many attempts. Please wait and try again.', { retry_after: retry });
  }
  d.prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket = ?').run(bucket);
}

function reset(bucket) {
  db.get().prepare('DELETE FROM rate_limits WHERE bucket = ?').run(bucket);
}

/** Express middleware: limit per client IP for a named route group. */
function perIp(name, limit, windowSec) {
  return (req, res, next) => {
    try { hit(`${name}:ip:${req.ip}`, limit, windowSec); next(); } catch (e) { next(e); }
  };
}

function sweep() {
  db.get().prepare('DELETE FROM rate_limits WHERE window_start < ?').run(db.now() - 86400);
}

module.exports = { hit, reset, perIp, sweep };
