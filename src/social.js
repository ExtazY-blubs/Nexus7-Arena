'use strict';
// v6.0 Player Community social hub: player search, friends, friend-only chat, community posts (likes, comments,
// photos) and friends added to a booking as the match team.
// Privacy: other players only ever see a player's display name, photo, preferred sport and level — never mobile,
// e-mail or customer code. Chat is allowed only between accepted friends. Authors (and staff) remove posts.
const db = require('./db');
const notify = require('./notify');
const audit = require('./audit');
const { fail, str, int } = require('./util');

const CATEGORIES = ['match', 'experience', 'service', 'general'];
const live = () => { try { return require('./realtime'); } catch { return null; } };
const push = (customerId, type, data) => { const r = live(); if (r) r.toCustomer(customerId, type, data); };
const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

// ---------------------------------------------------------------- players
const PLAYER_SQL = `SELECT c.id, c.full_name, c.photo, c.is_sample, p.display_name, p.photo AS p_photo, p.preferred_sport, p.experience, p.position,
    COALESCE(p.visible, 1) AS visible, COALESCE(p.hidden_by_staff, 0) AS hidden_by_staff
  FROM customers c LEFT JOIN player_profiles p ON p.customer_id = c.id`;
/** The only player fields other players may see. */
function card(r) {
  if (!r) return null;
  const online = live() ? live().isOnline(r.id) : false;
  return { id: r.id, name: r.display_name || r.full_name, photo: r.p_photo || r.photo || null, sport: r.preferred_sport || null, level: r.experience || null,
    position: r.position || null, is_sample: !!r.is_sample, online };
}
function playerRow(id) { return db.get().prepare(`${PLAYER_SQL} WHERE c.id = ? AND c.status = 'active'`).get(id); }
/** A player others can find: active account with a password (not a walk-in record) and not hidden. */
function findable(r) { return r && r.visible === 1 && r.hidden_by_staff === 0 && db.get().prepare('SELECT password_hash FROM customers WHERE id = ?').get(r.id)?.password_hash; }

function relation(me, other) {
  const f = db.get().prepare('SELECT * FROM friendships WHERE pair_key = ?').get(pairKey(me, other));
  if (!f || f.status === 'declined') return { status: 'none' };
  if (f.status === 'accepted') return { status: 'friends', id: f.id };
  return { status: f.requester_id === me ? 'sent' : 'received', id: f.id };
}

function searchPlayers(me, { q = '', sport = '' } = {}) {
  const term = str(q, 60).toLowerCase();
  const sp = str(sport, 40);
  if (term.length < 2 && !sp) return [];
  const like = `%${term.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
  const rows = db.get().prepare(`${PLAYER_SQL}
    WHERE c.status = 'active' AND c.password_hash IS NOT NULL AND c.id <> ? AND COALESCE(p.visible, 1) = 1 AND COALESCE(p.hidden_by_staff, 0) = 0
      AND (? = '' OR lower(COALESCE(p.display_name, '')) LIKE ? ESCAPE '\\' OR lower(c.full_name) LIKE ? ESCAPE '\\')
      AND (? = '' OR p.preferred_sport = ?)
    ORDER BY (lower(COALESCE(p.display_name, c.full_name)) LIKE ? ESCAPE '\\') DESC, COALESCE(p.display_name, c.full_name) LIMIT 30`)
    .all(me, term, like, like, sp, sp, `${term.replace(/[%_\\]/g, (c) => '\\' + c)}%`);
  return rows.map((r) => ({ ...card(r), relation: relation(me, r.id).status }));
}

// ---------------------------------------------------------------- friends
function requestFriend(me, otherId) {
  const other = int(otherId);
  if (!other || other === me.id) fail(400, 'validation', 'Choose another player.');
  const r = playerRow(other);
  if (!findable(r)) fail(404, 'not_found', 'Player not found.');
  const d = db.get(), t = db.now(), key = pairKey(me.id, other);
  const f = d.prepare('SELECT * FROM friendships WHERE pair_key = ?').get(key);
  const countToday = d.prepare('SELECT COUNT(*) n FROM friendships WHERE requester_id = ? AND created_at > ?').get(me.id, t - 86400).n;
  if (countToday >= 50) fail(429, 'too_many', 'You sent many friend requests today. Try again tomorrow.');
  if (f && f.status === 'accepted') return { status: 'friends' };
  if (f && f.status === 'pending') {
    if (f.requester_id === me.id) return { status: 'sent' };
    // They already asked me: asking back accepts.
    return respond(me, f.id, true);
  }
  if (f) d.prepare(`UPDATE friendships SET requester_id = ?, addressee_id = ?, status = 'pending', created_at = ?, responded_at = NULL WHERE id = ?`).run(me.id, other, t, f.id);
  else d.prepare(`INSERT INTO friendships(requester_id, addressee_id, pair_key, status, created_at) VALUES (?, ?, ?, 'pending', ?)`).run(me.id, other, key, t);
  const name = card(playerRow(me.id)).name;
  notify.toCustomer(other, 'friend_request', 'New friend request', 'নতুন বন্ধু অনুরোধ', `${name} wants to be your friend.`, `${name} আপনার বন্ধু হতে চান।`, '/community.html#friends');
  push(other, 'friend:request', { from: card(playerRow(me.id)) });
  return { status: 'sent' };
}

function respond(me, friendshipId, accept) {
  const d = db.get();
  const f = d.prepare('SELECT * FROM friendships WHERE id = ?').get(int(friendshipId));
  if (!f || f.addressee_id !== me.id || f.status !== 'pending') fail(404, 'not_found', 'Friend request not found.');
  d.prepare('UPDATE friendships SET status = ?, responded_at = ? WHERE id = ?').run(accept ? 'accepted' : 'declined', db.now(), f.id);
  if (accept) {
    const name = card(playerRow(me.id)).name;
    notify.toCustomer(f.requester_id, 'friend_accepted', 'Friend request accepted', 'বন্ধু অনুরোধ গৃহীত', `${name} accepted your friend request. Say hi!`, `${name} আপনার বন্ধু অনুরোধ গ্রহণ করেছেন।`, `/account/#/messages/${me.id}`);
    push(f.requester_id, 'friend:accepted', { friend: card(playerRow(me.id)) });
  }
  return { status: accept ? 'friends' : 'none' };
}

function removeFriend(me, otherId) {
  const other = int(otherId);
  const f = db.get().prepare('SELECT * FROM friendships WHERE pair_key = ?').get(pairKey(me.id, other));
  if (!f) fail(404, 'not_found', 'Not in your friends.');
  // Removing (or cancelling a sent request) marks the row declined; messages already sent stay (history is kept).
  db.get().prepare(`UPDATE friendships SET status = 'declined', responded_at = ? WHERE id = ?`).run(db.now(), f.id);
  return { status: 'none' };
}

const areFriends = (a, b) => !!db.get().prepare(`SELECT 1 FROM friendships WHERE pair_key = ? AND status = 'accepted'`).get(pairKey(a, b));
function friendIds(me) {
  return db.get().prepare(`SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS id FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`)
    .all(me, me, me).map((r) => r.id);
}

function listFriends(me) {
  const d = db.get();
  const unread = Object.fromEntries(d.prepare('SELECT sender_id, COUNT(*) n FROM chat_messages WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL GROUP BY sender_id').all(me.id).map((r) => [r.sender_id, r.n]));
  const last = (other) => d.prepare(`SELECT body, image, deleted_at, sender_id, created_at FROM chat_messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) ORDER BY id DESC LIMIT 1`).get(me.id, other, other, me.id) || null;
  const friends = friendIds(me.id).map((id) => playerRow(id)).filter(Boolean).map((r) => {
    const l = last(r.id);
    return { ...card(r), unread: unread[r.id] || 0, last: l ? { body: l.deleted_at ? '' : l.body.slice(0, 120), photo: !l.deleted_at && !!l.image, deleted: !!l.deleted_at, mine: l.sender_id === me.id, at: l.created_at } : null };
  }).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0) || a.name.localeCompare(b.name));
  const pend = (col, other) => d.prepare(`SELECT id, ${other} AS pid, created_at FROM friendships WHERE ${col} = ? AND status = 'pending' ORDER BY id DESC`).all(me.id)
    .map((f) => { const r = playerRow(f.pid); return r ? { request_id: f.id, at: f.created_at, ...card(r) } : null; }).filter(Boolean);
  return { friends, incoming: pend('addressee_id', 'requester_id'), outgoing: pend('requester_id', 'addressee_id') };
}

// ---------------------------------------------------------------- chat (friends only) — v6.1 messenger features
function mustBeFriends(me, other) { if (!areFriends(me, other)) fail(403, 'not_friends', 'You can only chat with friends. Send a friend request first.'); }
const CHAT_IMG_RE = /^\/images\/uploads\/chat-[a-z0-9]+-[a-f0-9]{6}-\d+\.webp$/;
const DELETE_WINDOW = 3600; // "delete for everyone" within one hour
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️){1,8}$/u;
const PREF_DEFAULTS = { wallpaper: 'arena', bubble: 'glass', text_size: 'm', enter_send: true, show_last_seen: true, read_receipts: true };
const WALLPAPERS = ['arena', 'pitch', 'night', 'sunset', 'plain', 'paper'];
const BUBBLES = ['glass', 'brand', 'green', 'blue', 'purple', 'rose', 'slate'];

function prefRow(id) { return db.get().prepare('SELECT * FROM chat_prefs WHERE customer_id = ?').get(id) || null; }
function getPrefs(id) {
  const r = prefRow(id);
  if (!r) return { ...PREF_DEFAULTS };
  // A row created only for "last seen" (never customised) still gets the default look.
  return { wallpaper: r.wallpaper, bubble: r.updated_at ? r.bubble : PREF_DEFAULTS.bubble, text_size: r.text_size, enter_send: !!r.enter_send, show_last_seen: !!r.show_last_seen, read_receipts: !!r.read_receipts };
}
function savePrefs(me, b = {}) {
  const cur = getPrefs(me.id);
  const v = {
    wallpaper: WALLPAPERS.includes(b.wallpaper) ? b.wallpaper : cur.wallpaper,
    bubble: BUBBLES.includes(b.bubble) ? b.bubble : cur.bubble,
    text_size: ['s', 'm', 'l'].includes(b.text_size) ? b.text_size : cur.text_size,
    enter_send: typeof b.enter_send === 'boolean' ? b.enter_send : cur.enter_send,
    show_last_seen: typeof b.show_last_seen === 'boolean' ? b.show_last_seen : cur.show_last_seen,
    read_receipts: typeof b.read_receipts === 'boolean' ? b.read_receipts : cur.read_receipts,
  };
  db.get().prepare(`INSERT INTO chat_prefs(customer_id, wallpaper, bubble, text_size, enter_send, show_last_seen, read_receipts, updated_at) VALUES (@id, @wallpaper, @bubble, @text_size, @es, @sl, @rr, @t)
    ON CONFLICT(customer_id) DO UPDATE SET wallpaper=@wallpaper, bubble=@bubble, text_size=@text_size, enter_send=@es, show_last_seen=@sl, read_receipts=@rr, updated_at=@t`)
    .run({ id: me.id, ...v, es: v.enter_send ? 1 : 0, sl: v.show_last_seen ? 1 : 0, rr: v.read_receipts ? 1 : 0, t: db.now() });
  return getPrefs(me.id);
}
/** Called by the realtime server when a player's last tab closes. */
function touchLastSeen(id) {
  db.get().prepare(`INSERT INTO chat_prefs(customer_id, last_seen_at) VALUES (?, ?) ON CONFLICT(customer_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`).run(id, db.now());
}
/** Last seen is shown only when BOTH players share it (like popular messengers). */
function lastSeenFor(me, other) {
  if (!getPrefs(me).show_last_seen) return null;
  const r = prefRow(other);
  if (r && !r.show_last_seen) return null;
  if (r && r.last_seen_at) return r.last_seen_at;
  return db.get().prepare(`SELECT MAX(last_seen_at) t FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).get(other)?.t || null;
}
const receiptsOn = (a, b) => getPrefs(a).read_receipts && getPrefs(b).read_receipts;

function reactionsOf(messageId, me) {
  const rows = db.get().prepare('SELECT emoji, customer_id FROM chat_reactions WHERE message_id = ? ORDER BY created_at').all(messageId);
  const by = new Map();
  for (const r of rows) { const x = by.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false }; x.count++; if (r.customer_id === me) x.mine = true; by.set(r.emoji, x); }
  return [...by.values()];
}
function msgView(m, me, { receipts = true } = {}) {
  const deleted = !!m.deleted_at;
  let reply = null;
  if (m.reply_to) {
    const q = db.get().prepare('SELECT id, sender_id, body, image, deleted_at FROM chat_messages WHERE id = ?').get(m.reply_to);
    if (q) reply = { id: q.id, mine: q.sender_id === me, from: q.sender_id, body: q.deleted_at ? '' : q.body.slice(0, 160), image: !q.deleted_at && !!q.image, deleted: !!q.deleted_at };
  }
  const mine = m.sender_id === me;
  return {
    id: m.id, from: m.sender_id, to: m.recipient_id, mine, at: m.created_at, booking_id: m.booking_id,
    body: deleted ? '' : m.body, image: deleted ? null : m.image || null, deleted, reply: deleted ? null : reply,
    delivered_at: m.delivered_at || null, read_at: mine && !receipts ? null : m.read_at || null,
    reactions: deleted ? [] : reactionsOf(m.id, me),
    can_delete: mine && !deleted && db.now() - m.created_at <= DELETE_WINDOW,
  };
}
const pairWhere = '((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))';

function listMessages(me, otherId, { before = 0 } = {}) {
  const other = int(otherId);
  const r = playerRow(other);
  if (!r) fail(404, 'not_found', 'Player not found.');
  mustBeFriends(me.id, other);
  const d = db.get();
  // Opening the chat delivers everything waiting for me.
  const now = db.now();
  const nDel = d.prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND sender_id = ? AND delivered_at IS NULL').run(now, me.id, other).changes;
  if (nDel) push(other, 'chat:delivered', { by: me.id, at: now });
  const rows = d.prepare(`SELECT * FROM chat_messages WHERE ${pairWhere} AND (? = 0 OR id < ?) ORDER BY id DESC LIMIT 60`)
    .all(me.id, other, other, me.id, int(before) || 0, int(before) || 0).reverse();
  const receipts = receiptsOn(me.id, other);
  return { friend: { ...card(r), last_seen: lastSeenFor(me.id, other) }, prefs: getPrefs(me.id), messages: rows.map((m) => msgView(m, me.id, { receipts })), more: rows.length === 60 };
}

function sendMessage(me, otherId, { body, booking_ref, reply_to, image } = {}) {
  const other = int(otherId);
  mustBeFriends(me.id, other);
  const text = String(body ?? '').replace(/\r/g, '').trim().slice(0, 2000);
  const img = image ? String(image) : null;
  if (img && !CHAT_IMG_RE.test(img)) fail(400, 'validation', 'Send the photo again.', { fields: { image: 'Invalid.' } });
  if (!text && !img) fail(400, 'validation', 'Type a message.', { fields: { body: 'Required.' } });
  const d = db.get(), t = db.now();
  if (d.prepare('SELECT COUNT(*) n FROM chat_messages WHERE sender_id = ? AND created_at > ?').get(me.id, t - 60).n >= 30) fail(429, 'too_fast', 'You are sending messages too fast. Wait a moment.');
  let bookingId = null;
  if (booking_ref) {
    const b = d.prepare('SELECT id, customer_id FROM bookings WHERE reference = ?').get(str(booking_ref, 40));
    if (b && (b.customer_id === me.id || isBookingTeamMember(b.id, me.id))) bookingId = b.id;
  }
  let replyId = null;
  if (reply_to) {
    const q = d.prepare(`SELECT id FROM chat_messages WHERE id = ? AND ${pairWhere}`).get(int(reply_to), me.id, other, other, me.id);
    if (!q) fail(400, 'validation', 'The message you reply to is not in this chat.');
    replyId = q.id;
  }
  const rt = live();
  const delivered = rt && rt.isOnline(other) ? t : null;
  const id = Number(d.prepare('INSERT INTO chat_messages(sender_id, recipient_id, body, image, reply_to, booking_id, created_at, delivered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(me.id, other, text, img, replyId, bookingId, t, delivered).lastInsertRowid);
  const row = d.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  const m = msgView(row, me.id, { receipts: receiptsOn(me.id, other) });
  rt?.toCustomer(other, 'chat:message', { ...msgView(row, other, { receipts: receiptsOn(me.id, other) }), sender: card(playerRow(me.id)) });
  rt?.toCustomer(me.id, 'chat:message', m);
  // Not online right now: one in-app notice per friend per 10 minutes (not one per message).
  if (!delivered) {
    const recent = d.prepare(`SELECT 1 FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? AND event = 'chat_message' AND link = ? AND created_at > ?`).get(other, `/account/#/messages/${me.id}`, t - 600);
    const preview = text ? text.slice(0, 140) : '📷 Photo';
    if (!recent) { const name = card(playerRow(me.id)).name; notify.toCustomer(other, 'chat_message', `Message from ${name}`, `${name} এর বার্তা`, preview, preview, `/account/#/messages/${me.id}`); }
  }
  return m;
}

function ownMessage(me, messageId) {
  const m = db.get().prepare('SELECT * FROM chat_messages WHERE id = ?').get(int(messageId));
  if (!m || (m.sender_id !== me.id && m.recipient_id !== me.id)) fail(404, 'not_found', 'Message not found.');
  return m;
}
function react(me, messageId, emoji) {
  const m = ownMessage(me, messageId);
  if (m.deleted_at) fail(409, 'deleted', 'This message was deleted.');
  const other = m.sender_id === me.id ? m.recipient_id : m.sender_id;
  mustBeFriends(me.id, other);
  const d = db.get();
  const e = String(emoji || '').trim();
  const had = d.prepare('SELECT emoji FROM chat_reactions WHERE message_id = ? AND customer_id = ?').get(m.id, me.id);
  if (!e || (had && had.emoji === e)) d.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND customer_id = ?').run(m.id, me.id); // same emoji again = remove
  else {
    if (!EMOJI_RE.test(e)) fail(400, 'validation', 'Choose an emoji.');
    d.prepare(`INSERT INTO chat_reactions(message_id, customer_id, emoji, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(message_id, customer_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`).run(m.id, me.id, e, db.now());
  }
  push(other, 'chat:reaction', { id: m.id, reactions: reactionsOf(m.id, other) });
  push(me.id, 'chat:reaction', { id: m.id, reactions: reactionsOf(m.id, me.id) });
  return { id: m.id, reactions: reactionsOf(m.id, me.id) };
}
function deleteMessage(me, messageId) {
  const m = ownMessage(me, messageId);
  if (m.sender_id !== me.id) fail(403, 'forbidden', 'You can only delete your own messages.');
  if (m.deleted_at) return { id: m.id, deleted: true };
  if (db.now() - m.created_at > DELETE_WINDOW) fail(409, 'too_late', 'Messages can be deleted for everyone within one hour.');
  const d = db.get();
  // The text and photo are removed; the row stays as "This message was deleted".
  d.prepare(`UPDATE chat_messages SET body = '', image = NULL, deleted_at = ? WHERE id = ?`).run(db.now(), m.id);
  d.prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(m.id);
  push(m.recipient_id, 'chat:deleted', { id: m.id }); push(me.id, 'chat:deleted', { id: m.id });
  return { id: m.id, deleted: true };
}

function markRead(me, otherId) {
  const other = int(otherId);
  const t = db.now();
  db.get().prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND sender_id = ? AND delivered_at IS NULL').run(t, me.id, other);
  const n = db.get().prepare('UPDATE chat_messages SET read_at = ? WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL').run(t, me.id, other).changes;
  // Blue ticks only when both players keep read receipts on.
  if (n && receiptsOn(me.id, other)) push(other, 'chat:read', { by: me.id, at: t });
  return { read: n };
}
/** Everything waiting for this player counts as delivered once one of their tabs connects. */
function deliverPending(id) {
  const t = db.now();
  const senders = db.get().prepare('SELECT DISTINCT sender_id FROM chat_messages WHERE recipient_id = ? AND delivered_at IS NULL').all(id).map((r) => r.sender_id);
  if (!senders.length) return;
  db.get().prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND delivered_at IS NULL').run(t, id);
  for (const s of senders) push(s, 'chat:delivered', { by: id, at: t });
}
const unreadChat = (me) => db.get().prepare('SELECT COUNT(*) n FROM chat_messages WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL').get(me).n;
const pendingFriends = (me) => db.get().prepare(`SELECT COUNT(*) n FROM friendships WHERE addressee_id = ? AND status = 'pending'`).get(me).n;

// ---------------------------------------------------------------- community posts
const UPLOAD_RE = /^\/images\/uploads\/post-[a-z0-9]+-[a-f0-9]{6}-\d+\.webp$/;
function postView(p, viewer) {
  const d = db.get();
  return {
    id: p.id, category: p.category, sport: p.sport, rating: p.rating, body: p.body, image: p.image, at: p.created_at, status: p.status,
    author: card(playerRow(p.customer_id)) || { id: p.customer_id, name: 'Player', photo: null },
    likes: d.prepare('SELECT COUNT(*) n FROM community_post_likes WHERE post_id = ?').get(p.id).n,
    comments: d.prepare(`SELECT COUNT(*) n FROM community_post_comments WHERE post_id = ? AND status = 'visible'`).get(p.id).n,
    liked: viewer ? !!d.prepare('SELECT 1 FROM community_post_likes WHERE post_id = ? AND customer_id = ?').get(p.id, viewer) : false,
    mine: viewer === p.customer_id,
  };
}

function listPosts({ viewer = null, category = '', sport = '', before = 0, author = 0, limit = 20 } = {}) {
  const cat = CATEGORIES.includes(category) ? category : '';
  const rows = db.get().prepare(`SELECT p.* FROM community_posts p JOIN customers c ON c.id = p.customer_id
    WHERE p.status = 'visible' AND c.status = 'active' AND (? = '' OR p.category = ?) AND (? = '' OR p.sport = ?) AND (? = 0 OR p.id < ?) AND (? = 0 OR p.customer_id = ?)
    ORDER BY p.id DESC LIMIT ?`).all(cat, cat, str(sport, 40), str(sport, 40), int(before) || 0, int(before) || 0, int(author) || 0, int(author) || 0, Math.min(50, int(limit) || 20));
  return rows.map((p) => postView(p, viewer));
}

function createPost(me, b = {}) {
  const body = String(b.body ?? '').replace(/\r/g, '').trim().slice(0, 2000);
  if (body.length < 2) fail(400, 'validation', 'Write something about your match or visit.', { fields: { body: 'Required.' } });
  const category = CATEGORIES.includes(b.category) ? b.category : 'general';
  const sport = b.sport ? str(b.sport, 40) : null;
  if (sport && !db.get().prepare('SELECT 1 FROM activities WHERE code = ?').get(sport)) fail(400, 'validation', 'Choose a sport from the list.', { fields: { sport: 'Invalid.' } });
  const rating = b.rating == null || b.rating === '' ? null : int(b.rating);
  if (rating != null && (rating < 1 || rating > 5)) fail(400, 'validation', 'Rating is 1 to 5 stars.', { fields: { rating: 'Invalid.' } });
  const image = b.image ? String(b.image) : null;
  if (image && !UPLOAD_RE.test(image)) fail(400, 'validation', 'Upload the photo again.', { fields: { image: 'Invalid.' } });
  const d = db.get(), t = db.now();
  if (d.prepare('SELECT COUNT(*) n FROM community_posts WHERE customer_id = ? AND created_at > ?').get(me.id, t - 3600).n >= 10) fail(429, 'too_many', 'You posted a lot in the last hour. Try again later.');
  const id = Number(d.prepare(`INSERT INTO community_posts(customer_id, category, sport, rating, body, image, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(me.id, category, sport, rating, body, image, t).lastInsertRowid);
  return postView(d.prepare('SELECT * FROM community_posts WHERE id = ?').get(id), me.id);
}

function visiblePost(id) {
  const p = db.get().prepare(`SELECT * FROM community_posts WHERE id = ? AND status = 'visible'`).get(int(id));
  if (!p) fail(404, 'not_found', 'Post not found.');
  return p;
}

function deletePost(me, id) {
  const p = db.get().prepare(`SELECT * FROM community_posts WHERE id = ? AND status <> 'deleted'`).get(int(id));
  if (!p) fail(404, 'not_found', 'Post not found.');
  if (p.customer_id !== me.id) fail(403, 'forbidden', 'Only the player who posted this can delete it.');
  db.get().prepare(`UPDATE community_posts SET status = 'deleted', updated_at = ? WHERE id = ?`).run(db.now(), p.id);
  return { ok: true };
}

function toggleLike(me, id) {
  const p = visiblePost(id);
  const d = db.get();
  const had = d.prepare('DELETE FROM community_post_likes WHERE post_id = ? AND customer_id = ?').run(p.id, me.id).changes;
  if (!had) d.prepare('INSERT INTO community_post_likes(post_id, customer_id, created_at) VALUES (?, ?, ?)').run(p.id, me.id, db.now());
  return { liked: !had, likes: d.prepare('SELECT COUNT(*) n FROM community_post_likes WHERE post_id = ?').get(p.id).n };
}

function listComments(postId, viewer = null) {
  const p = visiblePost(postId);
  return db.get().prepare(`SELECT * FROM community_post_comments WHERE post_id = ? AND status = 'visible' ORDER BY id LIMIT 200`).all(p.id)
    .map((c) => ({ id: c.id, body: c.body, at: c.created_at, author: card(playerRow(c.customer_id)) || { id: c.customer_id, name: 'Player' }, mine: viewer === c.customer_id }));
}

function addComment(me, postId, body) {
  const p = visiblePost(postId);
  const text = String(body ?? '').replace(/\r/g, '').trim().slice(0, 600);
  if (!text) fail(400, 'validation', 'Write a comment.', { fields: { body: 'Required.' } });
  const d = db.get(), t = db.now();
  if (d.prepare('SELECT COUNT(*) n FROM community_post_comments WHERE customer_id = ? AND created_at > ?').get(me.id, t - 60).n >= 10) fail(429, 'too_fast', 'Slow down a little before commenting again.');
  d.prepare('INSERT INTO community_post_comments(post_id, customer_id, body, created_at) VALUES (?, ?, ?, ?)').run(p.id, me.id, text, t);
  if (p.customer_id !== me.id) {
    const name = card(playerRow(me.id)).name;
    notify.toCustomer(p.customer_id, 'post_comment', 'New comment on your post', 'আপনার পোস্টে নতুন মন্তব্য', `${name}: ${text.slice(0, 120)}`, `${name}: ${text.slice(0, 120)}`, '/community.html#feed');
  }
  return listComments(p.id, me.id);
}

// ---------------------------------------------------------------- staff moderation
function staffPosts({ status = '' } = {}) {
  const st = ['visible', 'hidden', 'deleted'].includes(status) ? status : '';
  return db.get().prepare(`SELECT * FROM community_posts WHERE (? = '' OR status = ?) ORDER BY id DESC LIMIT 200`).all(st, st).map((p) => ({ ...postView(p, null), hidden_reason: p.hidden_reason }));
}
function moderatePost(staff, id, action, reason, ip) {
  const p = db.get().prepare('SELECT * FROM community_posts WHERE id = ?').get(int(id));
  if (!p || p.status === 'deleted') fail(404, 'not_found', 'Post not found.');
  if (action === 'hide') {
    if (!str(reason, 300)) fail(400, 'validation', 'Give a reason for hiding the post.');
    db.get().prepare(`UPDATE community_posts SET status = 'hidden', hidden_reason = ?, hidden_by = ?, updated_at = ? WHERE id = ?`).run(str(reason, 300), staff.id, db.now(), p.id);
  } else if (action === 'show') db.get().prepare(`UPDATE community_posts SET status = 'visible', hidden_reason = NULL, hidden_by = NULL, updated_at = ? WHERE id = ?`).run(db.now(), p.id);
  else fail(400, 'validation', 'Unknown action.');
  audit.log({ type: 'staff', id: staff.id }, `community.post_${action}`, 'community_post', p.id, { status: p.status }, { status: action === 'hide' ? 'hidden' : 'visible' }, str(reason, 300) || null, ip);
  return { ok: true };
}

// ---------------------------------------------------------------- booking-time team
/** Attach accepted friends to a booking the customer owns (max 30). Returns the team. */
function addBookingTeam(me, bookingId, ids = []) {
  const want = [...new Set((Array.isArray(ids) ? ids : []).map(int).filter((x) => x && x !== me.id))].slice(0, 30);
  const d = db.get();
  const b = d.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!b || b.customer_id !== me.id) fail(404, 'not_found', 'Booking not found.');
  const bad = want.filter((id) => !areFriends(me.id, id));
  if (bad.length) fail(400, 'validation', 'You can only add friends to your team.', { fields: { team_member_ids: 'Friends only.' } });
  const ins = d.prepare('INSERT OR IGNORE INTO booking_team_members(booking_id, customer_id, added_by, created_at) VALUES (?, ?, ?, ?)');
  const name = card(playerRow(me.id)).name;
  for (const id of want) {
    if (ins.run(b.id, id, me.id, db.now()).changes) {
      notify.toCustomer(id, 'team_booking_invite', 'You are in a match team', 'আপনি একটি ম্যাচ টিমে আছেন', `${name} added you to the team for booking ${b.reference}.`, `${name} আপনাকে ${b.reference} বুকিংয়ের টিমে যোগ করেছেন।`, `/booking.html?ref=${b.reference}`, { bookingId: b.id });
    }
  }
  return bookingTeam(b.id);
}
function bookingTeam(bookingId) {
  return db.get().prepare('SELECT customer_id FROM booking_team_members WHERE booking_id = ? ORDER BY created_at, customer_id').all(bookingId)
    .map((r) => card(playerRow(r.customer_id))).filter(Boolean);
}
const isBookingTeamMember = (bookingId, customerId) => !!db.get().prepare('SELECT 1 FROM booking_team_members WHERE booking_id = ? AND customer_id = ?').get(bookingId, customerId);
function removeFromTeam(me, bookingId, memberId) {
  const b = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!b) fail(404, 'not_found', 'Booking not found.');
  // The owner removes anyone; a teammate can leave the team.
  if (b.customer_id !== me.id && int(memberId) !== me.id) fail(403, 'forbidden', 'Only the booking owner can change the team.');
  db.get().prepare('DELETE FROM booking_team_members WHERE booking_id = ? AND customer_id = ?').run(b.id, int(memberId));
  return bookingTeam(b.id);
}

module.exports = {
  CATEGORIES, card, playerRow, searchPlayers, relation, requestFriend, respond, removeFriend, areFriends, friendIds, listFriends,
  listMessages, sendMessage, markRead, unreadChat, pendingFriends, react, deleteMessage, deliverPending, getPrefs, savePrefs, touchLastSeen, CHAT_IMG_RE,
  listPosts, createPost, deletePost, toggleLike, listComments, addComment, staffPosts, moderatePost, UPLOAD_RE,
  addBookingTeam, bookingTeam, isBookingTeamMember, removeFromTeam,
};
