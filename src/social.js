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
  const last = (other) => d.prepare(`SELECT id, body, image, enc, deleted_at, sender_id, created_at FROM chat_messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) ORDER BY id DESC LIMIT 1`).get(me.id, other, other, me.id) || null;
  const friends = friendIds(me.id).map((id) => playerRow(id)).filter(Boolean).map((r) => {
    const l = last(r.id);
    return { ...card(r), unread: unread[r.id] || 0, last: l ? { id: l.id, enc: l.deleted_at || !l.enc ? null : JSON.parse(l.enc), body: l.deleted_at || l.enc ? '' : l.body.slice(0, 120), photo: !l.deleted_at && !!l.image, deleted: !!l.deleted_at, mine: l.sender_id === me.id, at: l.created_at } : null, muted: !!muteRow(me.id, r.id), last_seen: lastSeenFor(me.id, r.id) };
  }).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0) || a.name.localeCompare(b.name));
  const pend = (col, other) => d.prepare(`SELECT id, ${other} AS pid, created_at FROM friendships WHERE ${col} = ? AND status = 'pending' ORDER BY id DESC`).all(me.id)
    .map((f) => { const r = playerRow(f.pid); return r ? { request_id: f.id, at: f.created_at, ...card(r) } : null; }).filter(Boolean);
  return { friends, incoming: pend('addressee_id', 'requester_id'), outgoing: pend('requester_id', 'addressee_id') };
}

// ---------------------------------------------------------------- chat (friends only) — v6.2 END-TO-END ENCRYPTED
// The server never sees message text, photos or reactions: it stores signed, encrypted envelopes made on the players'
// devices (public/assets/js/e2ee.js) and the PUBLIC keys of their devices. Staff tools have no chat endpoints at all.
// Metadata the server needs to deliver messages stays visible to it (who wrote to whom, when, delivered/read).
function mustBeFriends(me, other) { if (!areFriends(me, other)) fail(403, 'not_friends', 'You can only chat with friends. Send a friend request first.'); }
const DELETE_WINDOW = 3600; // "delete for everyone" within one hour
const DISAPPEAR = [0, 86400, 7 * 86400, 90 * 86400];
const B64U = /^[A-Za-z0-9_-]+$/;
const PREF_DEFAULTS = { wallpaper: 'plain', bubble: 'insta', text_size: 'm', enter_send: true, show_last_seen: true, read_receipts: true };
const WALLPAPERS = ['arena', 'pitch', 'night', 'sunset', 'plain', 'paper'];
const BUBBLES = ['glass', 'brand', 'insta', 'green', 'blue', 'purple', 'rose', 'slate'];

// ---- device keys (public halves only)
const devRow = (d) => ({ device_id: d.device_id, customer_id: d.customer_id, ecdh_pub: d.ecdh_pub, sign_pub: d.sign_pub, label: d.label, created_at: d.created_at, revoked: !!d.revoked_at });
function registerDevice(me, b = {}) {
  const id = str(b.device_id, 40), ep = str(b.ecdh_pub, 200), sp = str(b.sign_pub, 200);
  if (!B64U.test(id) || id.length < 16 || !B64U.test(ep) || ep.length < 100 || !B64U.test(sp) || sp.length < 100) fail(400, 'validation', 'This device sent invalid keys.');
  const d = db.get(), t = db.now();
  const cur = d.prepare('SELECT * FROM chat_devices WHERE device_id = ?').get(id);
  if (cur && cur.customer_id !== me.id) fail(409, 'device_taken', 'This device key belongs to another account.');
  if (cur && (cur.ecdh_pub !== ep || cur.sign_pub !== sp)) fail(409, 'device_keys_changed', 'Keys for a device can never change.');
  if (cur && cur.revoked_at) fail(409, 'device_revoked', 'This device was removed from your account. Clear this browser\'s site data to start again.');
  if (cur) d.prepare('UPDATE chat_devices SET last_seen_at = ? WHERE id = ?').run(t, cur.id);
  else {
    // At most 8 active devices: the one unused for longest is removed (it can no longer receive new messages).
    const act = d.prepare('SELECT id FROM chat_devices WHERE customer_id = ? AND revoked_at IS NULL ORDER BY COALESCE(last_seen_at, created_at)').all(me.id);
    if (act.length >= 8) d.prepare('UPDATE chat_devices SET revoked_at = ? WHERE id = ?').run(t, act[0].id);
    d.prepare('INSERT INTO chat_devices(customer_id, device_id, ecdh_pub, sign_pub, label, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(me.id, id, ep, sp, str(b.label, 60) || null, t, t);
    for (const f of friendIds(me.id)) push(f, 'e2ee:keys', { id: me.id }); // friends' open chats refresh the key list
  }
  return { ok: true, devices: myDevices(me.id) };
}
const activeDevices = (cid) => db.get().prepare('SELECT * FROM chat_devices WHERE customer_id = ? AND revoked_at IS NULL ORDER BY created_at').all(cid).map(devRow);
const myDevices = (cid) => db.get().prepare('SELECT * FROM chat_devices WHERE customer_id = ? ORDER BY created_at').all(cid).map(devRow);
function revokeDevice(me, deviceId) {
  const n = db.get().prepare('UPDATE chat_devices SET revoked_at = ? WHERE customer_id = ? AND device_id = ? AND revoked_at IS NULL').run(db.now(), me.id, str(deviceId, 40)).changes;
  if (!n) fail(404, 'not_found', 'Device not found.');
  for (const f of friendIds(me.id)) push(f, 'e2ee:keys', { id: me.id });
  return { ok: true, devices: myDevices(me.id) };
}
/** Keys needed to write to / read from one friend: active devices to encrypt for, all devices (incl. removed) to check signatures. */
function keyDirectory(me, otherId) {
  const other = int(otherId);
  mustBeFriends(me.id, other);
  const all = db.get().prepare('SELECT * FROM chat_devices WHERE customer_id IN (?, ?)').all(me.id, other).map(devRow);
  return { mine: all.filter((d) => d.customer_id === me.id && !d.revoked), friend: all.filter((d) => d.customer_id === other && !d.revoked), signers: all.map((d) => ({ device_id: d.device_id, customer_id: d.customer_id, sign_pub: d.sign_pub })) };
}
/** Shape check of an envelope (the server cannot and does not read it). */
function checkEnvelope(env, me, other, { needFriendKey = true } = {}) {
  if (!env || typeof env !== 'object' || env.v !== 1) fail(400, 'validation', 'Messages must be end-to-end encrypted.');
  for (const k of ['sd', 'eph', 'iv', 'ct', 'sig']) if (typeof env[k] !== 'string' || !B64U.test(env[k])) fail(400, 'validation', 'Broken encrypted message.');
  if (typeof env.k !== 'object' || !env.k || Array.isArray(env.k)) fail(400, 'validation', 'Broken encrypted message.');
  const ids = Object.keys(env.k);
  if (!ids.length || ids.length > 20 || ids.some((d) => !B64U.test(d) || !Array.isArray(env.k[d]) || env.k[d].length !== 2 || !env.k[d].every((x) => typeof x === 'string' && B64U.test(x) && x.length < 200))) fail(400, 'validation', 'Broken encrypted message.');
  const json = JSON.stringify({ v: 1, sd: env.sd, eph: env.eph, iv: env.iv, ct: env.ct, sig: env.sig, k: env.k });
  if (json.length > 48000) fail(413, 'too_large', 'Message too long.');
  const sender = db.get().prepare('SELECT customer_id, revoked_at FROM chat_devices WHERE device_id = ?').get(env.sd);
  if (!sender || sender.customer_id !== me.id || sender.revoked_at) fail(409, 'device_unknown', 'This device is not registered for secure chat. Reopen the chat.');
  if (needFriendKey) {
    const fr = new Set(activeDevices(other).map((d) => d.device_id));
    if (!ids.some((d) => fr.has(d))) fail(409, 'friend_no_device', 'Your friend has not opened secure chat on any device yet. They will be able to read messages after they do.');
  }
  return json;
}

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
function touchLastSeen(id) {
  db.get().prepare(`INSERT INTO chat_prefs(customer_id, last_seen_at) VALUES (?, ?) ON CONFLICT(customer_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`).run(id, db.now());
}
function lastSeenFor(me, other) {
  if (!getPrefs(me).show_last_seen) return null;
  const r = prefRow(other);
  if (r && !r.show_last_seen) return null;
  if (r && r.last_seen_at) return r.last_seen_at;
  return db.get().prepare(`SELECT MAX(last_seen_at) t FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).get(other)?.t || null;
}
const receiptsOn = (a, b) => getPrefs(a).read_receipts && getPrefs(b).read_receipts;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

function reactionsOf(messageId) {
  return db.get().prepare('SELECT customer_id, emoji, enc FROM chat_reactions WHERE message_id = ? ORDER BY created_at').all(messageId)
    .map((r) => (r.enc ? { by: r.customer_id, enc: parse(r.enc) } : { by: r.customer_id, emoji: r.emoji }));
}
function msgView(m, me, { receipts = true } = {}) {
  const deleted = !!m.deleted_at, mine = m.sender_id === me;
  return {
    id: m.id, from: m.sender_id, to: m.recipient_id, mine, at: m.created_at, booking_id: m.booking_id, reply_to: deleted ? null : m.reply_to || null,
    enc: deleted || !m.enc ? null : parse(m.enc),
    // Messages from before v6.2 were not encrypted; they are shown with a note.
    legacy: !deleted && !m.enc ? { body: m.body, image: m.image || null } : null,
    deleted, expires_at: m.expires_at || null,
    delivered_at: m.delivered_at || null, read_at: mine && !receipts ? null : m.read_at || null,
    reactions: deleted ? [] : reactionsOf(m.id),
    can_delete: mine && !deleted && db.now() - m.created_at <= DELETE_WINDOW,
  };
}
const pairWhere = '((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))';
const threadRow = (a, b) => db.get().prepare('SELECT * FROM chat_threads WHERE pair_key = ?').get(pairKey(a, b)) || { disappear_seconds: 0 };
const muteRow = (me, f) => { const r = db.get().prepare('SELECT * FROM chat_mutes WHERE customer_id = ? AND friend_id = ?').get(me, f); return r && (!r.until || r.until > db.now()) ? r : null; };

function listMessages(me, otherId, { before = 0 } = {}) {
  const other = int(otherId);
  const r = playerRow(other);
  if (!r) fail(404, 'not_found', 'Player not found.');
  mustBeFriends(me.id, other);
  const d = db.get(), now = db.now();
  sweepExpired();
  const nDel = d.prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND sender_id = ? AND delivered_at IS NULL').run(now, me.id, other).changes;
  if (nDel) push(other, 'chat:delivered', { by: me.id, at: now });
  const rows = d.prepare(`SELECT * FROM chat_messages WHERE ${pairWhere} AND (? = 0 OR id < ?) ORDER BY id DESC LIMIT 60`)
    .all(me.id, other, other, me.id, int(before) || 0, int(before) || 0).reverse();
  const receipts = receiptsOn(me.id, other);
  const mute = muteRow(me.id, other);
  return { friend: { ...card(r), last_seen: lastSeenFor(me.id, other) }, prefs: getPrefs(me.id), disappear_seconds: threadRow(me.id, other).disappear_seconds, muted: mute ? { until: mute.until } : null,
    messages: rows.map((m) => msgView(m, me.id, { receipts })), more: rows.length === 60 };
}

function sendMessage(me, otherId, { enc, booking_ref, reply_to } = {}) {
  const other = int(otherId);
  mustBeFriends(me.id, other);
  const json = checkEnvelope(enc, me, other);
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
  const ds = threadRow(me.id, other).disappear_seconds;
  const id = Number(d.prepare(`INSERT INTO chat_messages(sender_id, recipient_id, body, enc, reply_to, booking_id, created_at, delivered_at, expires_at) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)`)
    .run(me.id, other, json, replyId, bookingId, t, delivered, ds ? t + ds : null).lastInsertRowid);
  const row = d.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  const receipts = receiptsOn(me.id, other);
  rt?.toCustomer(other, 'chat:message', { ...msgView(row, other, { receipts }), sender: card(playerRow(me.id)) });
  rt?.toCustomer(me.id, 'chat:message', msgView(row, me.id, { receipts }));
  // Not online: one in-app notice per friend per 10 minutes. It never contains the text (the server cannot read it).
  if (!delivered && !muteRow(other, me.id)) {
    const recent = d.prepare(`SELECT 1 FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? AND event = 'chat_message' AND link = ? AND created_at > ?`).get(other, `/account/#/messages/${me.id}`, t - 600);
    if (!recent) { const name = card(playerRow(me.id)).name; notify.toCustomer(other, 'chat_message', `Message from ${name}`, `${name} এর বার্তা`, '🔒 New encrypted message', '🔒 নতুন এনক্রিপ্টেড মেসেজ', `/account/#/messages/${me.id}`); }
  }
  return msgView(row, me.id, { receipts });
}

function ownMessage(me, messageId) {
  const m = db.get().prepare('SELECT * FROM chat_messages WHERE id = ?').get(int(messageId));
  if (!m || (m.sender_id !== me.id && m.recipient_id !== me.id)) fail(404, 'not_found', 'Message not found.');
  return m;
}
/** Reactions are encrypted too. enc = null removes my reaction. */
function react(me, messageId, enc) {
  const m = ownMessage(me, messageId);
  if (m.deleted_at) fail(409, 'deleted', 'This message was deleted.');
  const other = m.sender_id === me.id ? m.recipient_id : m.sender_id;
  mustBeFriends(me.id, other);
  const d = db.get();
  if (!enc) d.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND customer_id = ?').run(m.id, me.id);
  else {
    const json = checkEnvelope(enc, me, other, { needFriendKey: false });
    d.prepare(`INSERT INTO chat_reactions(message_id, customer_id, emoji, enc, created_at) VALUES (?, ?, '*', ?, ?) ON CONFLICT(message_id, customer_id) DO UPDATE SET enc = excluded.enc, emoji = '*', created_at = excluded.created_at`).run(m.id, me.id, json, db.now());
  }
  const reactions = reactionsOf(m.id);
  push(other, 'chat:reaction', { id: m.id, reactions }); push(me.id, 'chat:reaction', { id: m.id, reactions });
  return { id: m.id, reactions };
}
function deleteMessage(me, messageId) {
  const m = ownMessage(me, messageId);
  if (m.sender_id !== me.id) fail(403, 'forbidden', 'You can only delete your own messages.');
  if (m.deleted_at) return { id: m.id, deleted: true };
  if (db.now() - m.created_at > DELETE_WINDOW) fail(409, 'too_late', 'Messages can be deleted for everyone within one hour.');
  db.get().prepare(`UPDATE chat_messages SET body = '', image = NULL, enc = NULL, deleted_at = ? WHERE id = ?`).run(db.now(), m.id);
  db.get().prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(m.id);
  push(m.recipient_id, 'chat:deleted', { id: m.id }); push(me.id, 'chat:deleted', { id: m.id });
  return { id: m.id, deleted: true };
}
/** Disappearing messages for this chat (both players see the same setting). */
function setDisappear(me, otherId, seconds) {
  const other = int(otherId);
  mustBeFriends(me.id, other);
  const s = int(seconds) || 0;
  if (!DISAPPEAR.includes(s)) fail(400, 'validation', 'Choose off, 24 hours, 7 days or 90 days.');
  db.get().prepare(`INSERT INTO chat_threads(pair_key, disappear_seconds, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(pair_key) DO UPDATE SET disappear_seconds = excluded.disappear_seconds, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(pairKey(me.id, other), s, me.id, db.now());
  push(other, 'chat:settings', { with: me.id, disappear_seconds: s, by: me.id }); push(me.id, 'chat:settings', { with: other, disappear_seconds: s, by: me.id });
  return { disappear_seconds: s };
}
function setMute(me, otherId, hours) {
  const other = int(otherId);
  mustBeFriends(me.id, other);
  const h = hours === null || hours === 'always' ? null : int(hours);
  if (h === 0) db.get().prepare('DELETE FROM chat_mutes WHERE customer_id = ? AND friend_id = ?').run(me.id, other);
  else {
    if (h !== null && ![1, 8, 24, 168].includes(h)) fail(400, 'validation', 'Choose 1 hour, 8 hours, 1 day, 1 week or always.');
    db.get().prepare('INSERT INTO chat_mutes(customer_id, friend_id, until) VALUES (?, ?, ?) ON CONFLICT(customer_id, friend_id) DO UPDATE SET until = excluded.until').run(me.id, other, h === null ? null : db.now() + h * 3600);
  }
  const m = muteRow(me.id, other);
  return { muted: m ? { until: m.until } : null };
}
/** Disappearing messages that ran out are emptied (envelope removed; the row stays as "expired"). */
function sweepExpired() {
  db.get().prepare(`UPDATE chat_messages SET body = '', image = NULL, enc = NULL, deleted_at = expires_at WHERE expires_at IS NOT NULL AND expires_at <= ? AND deleted_at IS NULL`).run(db.now());
}

function markRead(me, otherId) {
  const other = int(otherId);
  const t = db.now();
  db.get().prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND sender_id = ? AND delivered_at IS NULL').run(t, me.id, other);
  const n = db.get().prepare('UPDATE chat_messages SET read_at = ? WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL').run(t, me.id, other).changes;
  if (n && receiptsOn(me.id, other)) push(other, 'chat:read', { by: me.id, at: t });
  return { read: n };
}
function deliverPending(id) {
  const t = db.now();
  const senders = db.get().prepare('SELECT DISTINCT sender_id FROM chat_messages WHERE recipient_id = ? AND delivered_at IS NULL').all(id).map((r) => r.sender_id);
  if (!senders.length) return;
  db.get().prepare('UPDATE chat_messages SET delivered_at = ? WHERE recipient_id = ? AND delivered_at IS NULL').run(t, id);
  for (const s of senders) push(s, 'chat:delivered', { by: id, at: t });
}
const unreadChat = (me) => db.get().prepare('SELECT COUNT(*) n FROM chat_messages WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL').get(me).n;

// ---- encrypted photos: stored as opaque blobs outside the public folder, only for the two players.
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const blobDir = () => path.join(path.dirname(require('./config').dbPath), 'chat-blobs');
function saveBlob(me, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) fail(400, 'no_file', 'Choose a photo.');
  if (buf.length > 10 * 1024 * 1024) fail(413, 'too_large', 'Photos must be 10 MB or smaller.');
  const id = crypto.randomBytes(18).toString('base64url');
  fs.mkdirSync(blobDir(), { recursive: true });
  fs.writeFileSync(path.join(blobDir(), id + '.bin'), buf);
  db.get().prepare('INSERT INTO chat_blobs(id, customer_id, size, created_at) VALUES (?, ?, ?, ?)').run(id, me.id, buf.length, db.now());
  return { id };
}
function blobPath(me, id) {
  const b = db.get().prepare('SELECT * FROM chat_blobs WHERE id = ?').get(str(id, 40));
  // The file is encrypted; the key is only inside the encrypted message. Still, only the uploader and their friends may fetch it.
  if (!b || (b.customer_id !== me.id && !areFriends(me.id, b.customer_id))) fail(404, 'not_found', 'Photo not found.');
  return path.join(blobDir(), b.id + '.bin');
}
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
    mine: viewer === p.customer_id, edited_by_staff: !!p.edited_by_staff,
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
  } else if (action === 'remove') {
    if (!str(reason, 300)) fail(400, 'validation', 'Give a reason for removing the post.');
    db.get().prepare(`UPDATE community_posts SET status = 'deleted', hidden_reason = ?, hidden_by = ?, updated_at = ? WHERE id = ?`).run('Removed by staff: ' + str(reason, 280), staff.id, db.now(), p.id);
  } else if (action === 'show') db.get().prepare(`UPDATE community_posts SET status = 'visible', hidden_reason = NULL, hidden_by = NULL, updated_at = ? WHERE id = ?`).run(db.now(), p.id);
  else fail(400, 'validation', 'Unknown action.');
  audit.log({ type: 'staff', id: staff.id }, `community.post_${action}`, 'community_post', p.id, { status: p.status }, { status: action === 'hide' ? 'hidden' : 'visible' }, str(reason, 300) || null, ip);
  return { ok: true };
}

// ---------------------------------------------------------------- reports + staff post management (v6.2)
// Staff manage PUBLIC community content only (posts, comments, reports). There is deliberately no staff access to chat.
const REPORT_REASONS = ['spam', 'abuse', 'fake', 'unsafe', 'other'];
function report(me, { post_id, comment_id, reason, note } = {}) {
  if (!REPORT_REASONS.includes(reason)) fail(400, 'validation', 'Choose a reason.', { fields: { reason: 'Required.' } });
  const d = db.get();
  let postId = null, commentId = null;
  if (comment_id) {
    const c = d.prepare(`SELECT id, post_id, customer_id FROM community_post_comments WHERE id = ? AND status = 'visible'`).get(int(comment_id));
    if (!c) fail(404, 'not_found', 'Comment not found.');
    if (c.customer_id === me.id) fail(400, 'validation', 'You cannot report your own comment.');
    commentId = c.id; postId = c.post_id;
  } else {
    const p = visiblePost(post_id);
    if (p.customer_id === me.id) fail(400, 'validation', 'You cannot report your own post.');
    postId = p.id;
  }
  const dup = d.prepare(`SELECT id FROM community_reports WHERE reporter_id = ? AND status = 'open' AND post_id IS ? AND comment_id IS ?`).get(me.id, postId, commentId);
  if (dup) return { ok: true, id: dup.id };
  if (d.prepare('SELECT COUNT(*) n FROM community_reports WHERE reporter_id = ? AND created_at > ?').get(me.id, db.now() - 3600).n >= 20) fail(429, 'too_many', 'Too many reports. Try again later.');
  const id = Number(d.prepare('INSERT INTO community_reports(post_id, comment_id, reporter_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(postId, commentId, me.id, reason, str(note, 300) || null, db.now()).lastInsertRowid);
  try { notify.staffAlert('system', 'Community report', `A player reported a ${commentId ? 'comment' : 'post'} (${reason}).`, '/admin/#/community/reports'); } catch { /* alerts optional */ }
  return { ok: true, id };
}
function staffReports({ status = 'open' } = {}) {
  const st = ['open', 'actioned', 'dismissed'].includes(status) ? status : 'open';
  const d = db.get();
  return d.prepare('SELECT * FROM community_reports WHERE status = ? ORDER BY id DESC LIMIT 200').all(st).map((r) => {
    const p = r.post_id ? d.prepare('SELECT * FROM community_posts WHERE id = ?').get(r.post_id) : null;
    const c = r.comment_id ? d.prepare('SELECT * FROM community_post_comments WHERE id = ?').get(r.comment_id) : null;
    return { id: r.id, reason: r.reason, note: r.note, status: r.status, at: r.created_at, handled_at: r.handled_at,
      reporter: card(playerRow(r.reporter_id))?.name || 'Player',
      target: c ? { type: 'comment', id: c.id, post_id: c.post_id, body: c.body, status: c.status, author: card(playerRow(c.customer_id))?.name || 'Player' }
        : p ? { type: 'post', id: p.id, body: p.body, image: p.image, status: p.status, author: card(playerRow(p.customer_id))?.name || 'Player' } : null };
  });
}
function handleReport(staff, id, action, note, ip) {
  const r = db.get().prepare('SELECT * FROM community_reports WHERE id = ?').get(int(id));
  if (!r || r.status !== 'open') fail(404, 'not_found', 'Report not found or already handled.');
  if (!['dismiss', 'hide'].includes(action)) fail(400, 'validation', 'Unknown action.');
  const reason = str(note, 300) || `Report #${r.id}: ${r.reason}`;
  if (action === 'hide') {
    if (r.comment_id) moderateComment(staff, r.comment_id, 'hide', reason, ip);
    else moderatePost(staff, r.post_id, 'hide', reason, ip);
  }
  // Every open report on the same item is closed together.
  db.get().prepare(`UPDATE community_reports SET status = ?, handled_by = ?, handled_at = ? WHERE status = 'open' AND post_id IS ? AND comment_id IS ?`)
    .run(action === 'hide' ? 'actioned' : 'dismissed', staff.id, db.now(), r.post_id, r.comment_id);
  audit.log({ type: 'staff', id: staff.id }, `community.report_${action}`, 'community_report', r.id, null, null, reason, ip);
  return { ok: true };
}
/** Staff correct a post (e.g. remove a phone number or a rude word). The old text is kept in the audit log. */
function staffEditPost(staff, id, b = {}, ip) {
  const p = db.get().prepare(`SELECT * FROM community_posts WHERE id = ? AND status <> 'deleted'`).get(int(id));
  if (!p) fail(404, 'not_found', 'Post not found.');
  const body = b.body === undefined ? p.body : String(b.body).replace(/\r/g, '').trim().slice(0, 2000);
  if (body.length < 2) fail(400, 'validation', 'The post needs some text.');
  const category = CATEGORIES.includes(b.category) ? b.category : p.category;
  const reason = str(b.reason, 300);
  if (!reason) fail(400, 'validation', 'Give a reason for the edit (saved in the audit log).');
  const removeImage = b.remove_image === true;
  db.get().prepare('UPDATE community_posts SET body = ?, category = ?, image = ?, edited_by_staff = ?, edited_at = ?, updated_at = ? WHERE id = ?')
    .run(body, category, removeImage ? null : p.image, staff.id, db.now(), db.now(), p.id);
  audit.log({ type: 'staff', id: staff.id }, 'community.post_edit', 'community_post', p.id, { body: p.body, category: p.category, image: p.image }, { body, category, image: removeImage ? null : p.image }, reason, ip);
  return { ok: true };
}
function staffComments({ postId = 0, status = '' } = {}) {
  const st = ['visible', 'hidden', 'deleted'].includes(status) ? status : '';
  return db.get().prepare(`SELECT * FROM community_post_comments WHERE (? = 0 OR post_id = ?) AND (? = '' OR status = ?) ORDER BY id DESC LIMIT 300`).all(int(postId) || 0, int(postId) || 0, st, st)
    .map((c) => ({ id: c.id, post_id: c.post_id, body: c.body, status: c.status, at: c.created_at, author: card(playerRow(c.customer_id))?.name || 'Player' }));
}
function moderateComment(staff, id, action, reason, ip) {
  const c = db.get().prepare('SELECT * FROM community_post_comments WHERE id = ?').get(int(id));
  if (!c || c.status === 'deleted') fail(404, 'not_found', 'Comment not found.');
  if (!['hide', 'show'].includes(action)) fail(400, 'validation', 'Unknown action.');
  if (action === 'hide' && !str(reason, 300)) fail(400, 'validation', 'Give a reason for hiding the comment.');
  db.get().prepare('UPDATE community_post_comments SET status = ? WHERE id = ?').run(action === 'hide' ? 'hidden' : 'visible', c.id);
  audit.log({ type: 'staff', id: staff.id }, `community.comment_${action}`, 'community_comment', c.id, { status: c.status }, { status: action === 'hide' ? 'hidden' : action === 'remove' ? 'deleted' : 'visible' }, str(reason, 300) || null, ip);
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
  listMessages, sendMessage, markRead, unreadChat, pendingFriends, react, deleteMessage, deliverPending, getPrefs, savePrefs, touchLastSeen,
  registerDevice, revokeDevice, keyDirectory, myDevices, setDisappear, setMute, sweepExpired, saveBlob, blobPath,
  listPosts, createPost, deletePost, toggleLike, listComments, addComment, staffPosts, moderatePost, UPLOAD_RE,
  addBookingTeam, bookingTeam, isBookingTeamMember, removeFromTeam,
  report, staffReports, handleReport, staffEditPost, staffComments, moderateComment, REPORT_REASONS,
};
