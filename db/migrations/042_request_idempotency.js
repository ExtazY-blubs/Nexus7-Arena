'use strict';
// v8.20 Idempotency-Key for creating a booking / slot hold: a double tap, a retry after a dropped connection or a
// resubmitted form returns the FIRST result instead of holding a second slot. Kept 24 hours, per owner.
module.exports = function requestIdempotency(d) {
  d.exec(`CREATE TABLE IF NOT EXISTS request_idempotency (
    scope      TEXT NOT NULL,
    key        TEXT NOT NULL,
    owner      TEXT NOT NULL,
    status     INTEGER NOT NULL,
    body       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (scope, key)
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_request_idem_created ON request_idempotency(created_at)');
};
