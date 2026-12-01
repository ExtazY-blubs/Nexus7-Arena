'use strict';
// v6.1 — chat like popular messengers: replies, photos, emoji reactions, delete for everyone, delivered ticks,
// per-player chat look (wallpaper, bubble colour, text size) and privacy (last seen, read receipts).
// chat_messages is rebuilt so a photo can be sent without text (the old CHECK needed 1–2000 characters).
module.exports = function chatPlus(d) {
  d.exec(`
  CREATE TABLE chat_messages_v2 (
    id            INTEGER PRIMARY KEY,
    sender_id     INTEGER NOT NULL REFERENCES customers(id),
    recipient_id  INTEGER NOT NULL REFERENCES customers(id),
    body          TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
    image         TEXT,
    reply_to      INTEGER REFERENCES chat_messages_v2(id),
    booking_id    INTEGER REFERENCES bookings(id),
    created_at    INTEGER NOT NULL,
    delivered_at  INTEGER,
    read_at       INTEGER,
    deleted_at    INTEGER,
    CHECK (length(body) > 0 OR image IS NOT NULL OR deleted_at IS NOT NULL)
  );
  INSERT INTO chat_messages_v2(id, sender_id, recipient_id, body, booking_id, created_at, delivered_at, read_at)
    SELECT id, sender_id, recipient_id, body, booking_id, created_at, read_at, read_at FROM chat_messages;
  DROP TABLE chat_messages;
  ALTER TABLE chat_messages_v2 RENAME TO chat_messages;
  CREATE INDEX idx_chat_pair ON chat_messages(sender_id, recipient_id, id);
  CREATE INDEX idx_chat_unread ON chat_messages(recipient_id, read_at);

  CREATE TABLE chat_reactions (
    message_id    INTEGER NOT NULL REFERENCES chat_messages(id),
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    emoji         TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 16),
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (message_id, customer_id)
  );

  CREATE TABLE chat_prefs (
    customer_id     INTEGER PRIMARY KEY REFERENCES customers(id),
    wallpaper       TEXT NOT NULL DEFAULT 'arena',
    bubble          TEXT NOT NULL DEFAULT 'brand',
    text_size       TEXT NOT NULL DEFAULT 'm' CHECK (text_size IN ('s','m','l')),
    enter_send      INTEGER NOT NULL DEFAULT 1,
    show_last_seen  INTEGER NOT NULL DEFAULT 1,
    read_receipts   INTEGER NOT NULL DEFAULT 1,
    last_seen_at    INTEGER,
    updated_at      INTEGER
  );
  `);
};
module.exports.rebuildsTables = true;
