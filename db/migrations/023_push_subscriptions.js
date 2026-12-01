'use strict';
// v6.1 — device notifications (Web Push): a player's phones and computers that agreed to receive notifications,
// e.g. the game reminder 30 minutes before the start, even when the site is closed.
module.exports = function pushSubscriptions(d) {
  d.exec(`
  CREATE TABLE push_subscriptions (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    endpoint      TEXT NOT NULL UNIQUE,
    p256dh        TEXT NOT NULL,
    auth          TEXT NOT NULL,
    device        TEXT,
    created_at    INTEGER NOT NULL,
    last_ok_at    INTEGER,
    failures      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_push_customer ON push_subscriptions(customer_id);
  `);
};
