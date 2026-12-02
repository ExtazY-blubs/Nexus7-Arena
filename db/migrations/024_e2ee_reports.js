'use strict';
// v6.2 — end-to-end encrypted chat + post reports / staff editing.
// Chat: the server only stores encrypted envelopes (column enc) and the public keys of each player's devices.
// Older plain-text messages stay as they were (marked "sent before encryption" in the app).
module.exports = function e2eeReports(d) {
  d.exec(`
  CREATE TABLE chat_devices (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    device_id     TEXT NOT NULL UNIQUE,
    ecdh_pub      TEXT NOT NULL,
    sign_pub      TEXT NOT NULL,
    label         TEXT,
    created_at    INTEGER NOT NULL,
    last_seen_at  INTEGER,
    revoked_at    INTEGER
  );
  CREATE INDEX idx_chat_devices_customer ON chat_devices(customer_id, revoked_at);

  -- chat_messages is rebuilt: new columns enc (encrypted envelope, JSON; body stays '' for these) and expires_at
  -- (disappearing messages), and the content rule now also accepts an encrypted message.
  CREATE TABLE chat_messages_v3 (
    id            INTEGER PRIMARY KEY,
    sender_id     INTEGER NOT NULL REFERENCES customers(id),
    recipient_id  INTEGER NOT NULL REFERENCES customers(id),
    body          TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
    image         TEXT,
    enc           TEXT CHECK (enc IS NULL OR length(enc) <= 48000),
    reply_to      INTEGER REFERENCES chat_messages_v3(id),
    booking_id    INTEGER REFERENCES bookings(id),
    created_at    INTEGER NOT NULL,
    delivered_at  INTEGER,
    read_at       INTEGER,
    deleted_at    INTEGER,
    expires_at    INTEGER,
    CHECK (length(body) > 0 OR image IS NOT NULL OR enc IS NOT NULL OR deleted_at IS NOT NULL)
  );
  INSERT INTO chat_messages_v3(id, sender_id, recipient_id, body, image, reply_to, booking_id, created_at, delivered_at, read_at, deleted_at)
    SELECT id, sender_id, recipient_id, body, image, reply_to, booking_id, created_at, delivered_at, read_at, deleted_at FROM chat_messages;
  DROP TABLE chat_messages;
  ALTER TABLE chat_messages_v3 RENAME TO chat_messages;
  CREATE INDEX idx_chat_pair ON chat_messages(sender_id, recipient_id, id);
  CREATE INDEX idx_chat_unread ON chat_messages(recipient_id, read_at);
  CREATE INDEX idx_chat_expiry ON chat_messages(expires_at) WHERE expires_at IS NOT NULL;
  ALTER TABLE chat_reactions ADD COLUMN enc TEXT;           -- encrypted reaction (emoji column holds '*')

  CREATE TABLE chat_blobs (
    id            TEXT PRIMARY KEY,                         -- random; file lives outside the public folder
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    size          INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE chat_threads (
    pair_key          TEXT PRIMARY KEY,
    disappear_seconds INTEGER NOT NULL DEFAULT 0,
    updated_by        INTEGER REFERENCES customers(id),
    updated_at        INTEGER
  );
  CREATE TABLE chat_mutes (
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    friend_id     INTEGER NOT NULL REFERENCES customers(id),
    until         INTEGER,                                 -- NULL = until turned back on
    PRIMARY KEY (customer_id, friend_id)
  );

  CREATE TABLE community_reports (
    id            INTEGER PRIMARY KEY,
    post_id       INTEGER REFERENCES community_posts(id),
    comment_id    INTEGER REFERENCES community_post_comments(id),
    reporter_id   INTEGER NOT NULL REFERENCES customers(id),
    reason        TEXT NOT NULL CHECK (reason IN ('spam','abuse','fake','unsafe','other')),
    note          TEXT,
    status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
    handled_by    INTEGER REFERENCES staff(id),
    handled_at    INTEGER,
    created_at    INTEGER NOT NULL,
    CHECK (post_id IS NOT NULL OR comment_id IS NOT NULL)
  );
  CREATE INDEX idx_reports_status ON community_reports(status, id);
  ALTER TABLE community_posts ADD COLUMN edited_by_staff INTEGER REFERENCES staff(id);
  ALTER TABLE community_posts ADD COLUMN edited_at INTEGER;
  `);
};
module.exports.rebuildsTables = true;
