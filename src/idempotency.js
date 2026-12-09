'use strict';
// v8.20 Idempotency-Key for creating bookings / holds (payments have their own, src/payments.js).
// Same key + same owner within 24 h → the stored first response is replayed (header Idempotent-Replay: true).
// Same key from someone else → 409, so a key can never be used to read another person's booking.
const db = require('./db');
const { fail } = require('./util');

const KEY = /^[A-Za-z0-9_-]{16,100}$/;
const TTL = 24 * 3600;

function ownerOf(req) {
  if (req.customer) return 'c:' + req.customer.id;
  if (req.guestSession && req.guestSession.id_hash) return 'g:' + req.guestSession.id_hash; // sessions are keyed by token hash
  return 'ip:' + req.ip;
}

/** Wrap a synchronous route handler (better-sqlite3 / Durable Object: no other request runs in between). */
function wrap(scope, handler) {
  return (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (!key) return handler(req, res, next);
    if (!KEY.test(key)) fail(400, 'validation', 'Invalid Idempotency-Key.');
    const d = db.get(), owner = ownerOf(req);
    d.prepare('DELETE FROM request_idempotency WHERE created_at < ?').run(db.now() - TTL);
    const seen = d.prepare('SELECT owner, status, body FROM request_idempotency WHERE scope = ? AND key = ?').get(scope, key);
    if (seen) {
      if (seen.owner !== owner) fail(409, 'idempotency_conflict', 'This request was already used. Please reload the page.');
      res.set('Idempotent-Replay', 'true');
      return res.status(seen.status).json(JSON.parse(seen.body));
    }
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        d.prepare('INSERT OR IGNORE INTO request_idempotency(scope, key, owner, status, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(scope, key, owner, res.statusCode, JSON.stringify(body), db.now());
      }
      return json(body);
    };
    return handler(req, res, next);
  };
}

module.exports = { wrap, ownerOf };
