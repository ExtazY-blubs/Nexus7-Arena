'use strict';
// v6.0 — Player Community social hub: friends, friend-to-friend chat, community posts (with likes and comments),
// and friends added to a booking as the match team. Only new tables; nothing existing changes.
module.exports = function playerSocial(d) {
  d.exec(`
  CREATE TABLE friendships (
    id            INTEGER PRIMARY KEY,
    requester_id  INTEGER NOT NULL REFERENCES customers(id),
    addressee_id  INTEGER NOT NULL REFERENCES customers(id),
    pair_key      TEXT NOT NULL UNIQUE,                 -- "smallerId:largerId": one row per pair of players
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
    created_at    INTEGER NOT NULL,
    responded_at  INTEGER,
    CHECK (requester_id <> addressee_id)
  );
  CREATE INDEX idx_friend_req ON friendships(requester_id, status);
  CREATE INDEX idx_friend_addr ON friendships(addressee_id, status);

  CREATE TABLE chat_messages (
    id            INTEGER PRIMARY KEY,
    sender_id     INTEGER NOT NULL REFERENCES customers(id),
    recipient_id  INTEGER NOT NULL REFERENCES customers(id),
    body          TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    booking_id    INTEGER REFERENCES bookings(id),
    created_at    INTEGER NOT NULL,
    read_at       INTEGER
  );
  CREATE INDEX idx_chat_pair ON chat_messages(sender_id, recipient_id, id);
  CREATE INDEX idx_chat_unread ON chat_messages(recipient_id, read_at);

  CREATE TABLE community_posts (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    category      TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('match','experience','service','general')),
    sport         TEXT,
    rating        INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
    body          TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    image         TEXT,
    status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','deleted')),
    hidden_reason TEXT,
    hidden_by     INTEGER REFERENCES staff(id),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER
  );
  CREATE INDEX idx_posts_feed ON community_posts(status, id);
  CREATE INDEX idx_posts_author ON community_posts(customer_id, id);

  CREATE TABLE community_post_likes (
    post_id       INTEGER NOT NULL REFERENCES community_posts(id),
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (post_id, customer_id)
  );

  CREATE TABLE community_post_comments (
    id            INTEGER PRIMARY KEY,
    post_id       INTEGER NOT NULL REFERENCES community_posts(id),
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    body          TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 600),
    status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','deleted')),
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_comments_post ON community_post_comments(post_id, id);

  CREATE TABLE booking_team_members (
    booking_id    INTEGER NOT NULL REFERENCES bookings(id),
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    added_by      INTEGER NOT NULL REFERENCES customers(id),
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (booking_id, customer_id)
  );
  CREATE INDEX idx_team_member ON booking_team_members(customer_id);
  `);
};
