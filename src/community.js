'use strict';
// Player community (Blueprint §15): player profiles, player requests (public read, customers create/join),
// staff moderation, and a rating system that exists but is OFF until enabled in settings.
const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const audit = require('./audit');
const notify = require('./notify');
const { fail, int, str } = require('./util');

const LEVELS = ['beginner', 'intermediate', 'advanced', 'any'];
const EXPERIENCE = ['beginner', 'intermediate', 'advanced', 'pro'];
const CONTACT = ['in_app', 'phone', 'whatsapp'];

function profile(customerId) { return db.get().prepare('SELECT * FROM player_profiles WHERE customer_id = ?').get(customerId) || null; }
function saveProfile(customer, b) {
  const v = {
    display_name: str(b.display_name || customer.full_name, 60), photo: str(b.photo, 300) || null, preferred_sport: str(b.preferred_sport, 40) || null,
    position: str(b.position, 40) || null, experience: EXPERIENCE.includes(b.experience) ? b.experience : 'beginner',
    available_time: str(b.available_time, 80) || null, location: str(b.location, 80) || null, contact_pref: CONTACT.includes(b.contact_pref) ? b.contact_pref : 'in_app',
    bio: str(b.bio, 300) || null, visible: b.visible === false ? 0 : 1,
  };
  if (v.display_name.length < 2) fail(400, 'validation', 'Enter a player name.', { fields: { display_name: 'Required.' } });
  db.get().prepare(`INSERT INTO player_profiles(customer_id, display_name, photo, preferred_sport, position, experience, available_time, location, contact_pref, bio, visible, updated_at)
    VALUES (@id, @display_name, @photo, @preferred_sport, @position, @experience, @available_time, @location, @contact_pref, @bio, @visible, @t)
    ON CONFLICT(customer_id) DO UPDATE SET display_name=@display_name, photo=@photo, preferred_sport=@preferred_sport, position=@position, experience=@experience,
    available_time=@available_time, location=@location, contact_pref=@contact_pref, bio=@bio, visible=@visible, updated_at=@t`).run({ ...v, id: customer.id, t: db.now() });
  return profile(customer.id);
}

function ratingOf(customerId) {
  if (!settings.get('player_ratings_enabled')) return null;
  const r = db.get().prepare(`SELECT ROUND(AVG(rating),1) avg, COUNT(*) n FROM player_ratings WHERE player_id = ? AND status = 'visible'`).get(customerId);
  return r.n ? r : null;
}

function publicProfiles() {
  return db.get().prepare(`SELECT * FROM player_profiles WHERE visible = 1 AND hidden_by_staff = 0 ORDER BY updated_at DESC LIMIT 60`).all()
    .map((p) => ({ id: p.customer_id, display_name: p.display_name, photo: p.photo, preferred_sport: p.preferred_sport, position: p.position, experience: p.experience,
      available_time: p.available_time, location: p.location, rating: ratingOf(p.customer_id) }));
}

function requestView(r, viewerId = null) {
  const members = db.get().prepare(`SELECT m.customer_id, m.message, m.created_at, COALESCE(p.display_name, c.full_name) AS name FROM player_request_members m
    JOIN customers c ON c.id = m.customer_id LEFT JOIN player_profiles p ON p.customer_id = m.customer_id WHERE m.request_id = ? AND m.status = 'joined' ORDER BY m.created_at`).all(r.id);
  const owner = db.get().prepare('SELECT c.full_name, p.display_name FROM customers c LEFT JOIN player_profiles p ON p.customer_id = c.id WHERE c.id = ?').get(r.customer_id);
  const mine = viewerId === r.customer_id;
  const joined = members.some((m) => m.customer_id === viewerId);
  return {
    id: r.id, sport: r.sport, players_needed: r.players_needed, joined_count: members.length, spots_left: Math.max(0, r.players_needed - members.length),
    play_date: r.play_date, play_time: r.play_time, date_label: time.fmtDate(time.toEpoch(r.play_date, 720)), level: r.level, location: r.location,
    description: r.description, status: r.status, created_at: r.created_at, owner_name: owner?.display_name || owner?.full_name?.split(' ')[0] || 'Player',
    is_sample: !!r.is_sample, mine, joined,
    // Contact details are only shown to the owner and players who joined (never to anonymous visitors).
    contact: mine || joined ? r.contact : null,
    members: mine || joined ? members.map((m) => ({ name: m.name, message: m.message })) : members.map((m) => ({ name: m.name.split(' ')[0] })),
  };
}

function listRequests({ viewerId = null, sport = '', includeClosed = false, staff = false } = {}) {
  const rows = db.get().prepare(`SELECT * FROM player_requests WHERE ${staff ? '1=1' : "status <> 'hidden'"} ${includeClosed ? '' : "AND status IN ('open','full') AND play_date >= ?"} ${sport ? 'AND sport = ?' : ''}
    ORDER BY play_date, id DESC LIMIT 200`).all(...(includeClosed ? [] : [time.businessDate()]), ...(sport ? [sport] : []));
  return rows.map((r) => (staff ? { ...requestView(r), customer_id: r.customer_id, contact: r.contact, moderation_reason: r.moderation_reason } : requestView(r, viewerId)));
}

function createRequest(customer, b) {
  const v = {
    sport: str(b.sport, 40), players_needed: int(b.players_needed), play_date: str(b.play_date, 10), play_time: str(b.play_time, 20),
    level: LEVELS.includes(b.level) ? b.level : 'any', location: str(b.location, 80) || 'Nexus7', contact: str(b.contact, 80) || customer.mobile,
    description: str(b.description, 500) || null,
  };
  const errors = {};
  if (!v.sport) errors.sport = 'Choose a sport.';
  if (!v.players_needed || v.players_needed < 1 || v.players_needed > 30) errors.players_needed = 'Between 1 and 30 players.';
  if (!time.isValidDate(v.play_date) || v.play_date < time.businessDate()) errors.play_date = 'Choose today or a future date.';
  if (!v.play_time) errors.play_time = 'Enter a time.';
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });
  const open = db.get().prepare(`SELECT COUNT(*) n FROM player_requests WHERE customer_id = ? AND status IN ('open','full')`).get(customer.id).n;
  if (open >= 5) fail(429, 'too_many', 'You already have 5 open requests. Close one first.');
  const t = db.now();
  const status = settings.get('community_requires_approval') ? 'hidden' : 'open';
  const id = db.get().prepare(`INSERT INTO player_requests(customer_id, sport, players_needed, play_date, play_time, level, location, contact, description, status, moderation_reason, created_at, updated_at)
    VALUES (@cid, @sport, @players_needed, @play_date, @play_time, @level, @location, @contact, @description, @status, @mr, @t, @t)`)
    .run({ ...v, cid: customer.id, status, mr: status === 'hidden' ? 'Waiting for approval' : null, t }).lastInsertRowid;
  audit.log({ type: 'customer', id: customer.id }, 'community.request_create', 'player_request', id, null, v);
  return requestView(db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(id), customer.id);
}

function join(customer, requestId, message) {
  return db.immediate(() => {
    const r = db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId);
    if (!r || r.status === 'hidden') fail(404, 'not_found', 'Request not found.');
    if (r.customer_id === customer.id) fail(409, 'own_request', 'This is your own request.');
    if (r.status !== 'open') fail(409, 'closed', 'This request is not taking players.');
    const n = db.get().prepare(`SELECT COUNT(*) n FROM player_request_members WHERE request_id = ? AND status = 'joined'`).get(requestId).n;
    if (n >= r.players_needed) fail(409, 'full', 'This request is full.');
    db.get().prepare(`INSERT INTO player_request_members(request_id, customer_id, message, status, created_at) VALUES (?, ?, ?, 'joined', ?)
      ON CONFLICT(request_id, customer_id) DO UPDATE SET status = 'joined', message = excluded.message`).run(requestId, customer.id, str(message, 200) || null, db.now());
    if (n + 1 >= r.players_needed) db.get().prepare(`UPDATE player_requests SET status = 'full', updated_at = ? WHERE id = ?`).run(db.now(), requestId);
    notify.toCustomer(r.customer_id, 'community_update', 'A player joined', 'একজন খেলোয়াড় যোগ দিয়েছেন', `${customer.full_name.split(' ')[0]} joined your ${r.sport} request for ${time.fmtYmd(r.play_date)}.`, null, '/account/#/community');
    return requestView(db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId), customer.id);
  });
}
function leave(customer, requestId) {
  const r = db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId);
  if (!r) fail(404, 'not_found', 'Request not found.');
  db.get().prepare(`UPDATE player_request_members SET status = 'left' WHERE request_id = ? AND customer_id = ?`).run(requestId, customer.id);
  if (r.status === 'full') db.get().prepare(`UPDATE player_requests SET status = 'open', updated_at = ? WHERE id = ?`).run(db.now(), requestId);
  return requestView(db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId), customer.id);
}
function closeOwn(customer, requestId) {
  const r = db.get().prepare('SELECT * FROM player_requests WHERE id = ? AND customer_id = ?').get(requestId, customer.id);
  if (!r) fail(404, 'not_found', 'Request not found.');
  db.get().prepare(`UPDATE player_requests SET status = 'closed', updated_at = ? WHERE id = ?`).run(db.now(), requestId);
}
function moderate(requestId, action, reason, staff, ip) {
  const r = db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId);
  if (!r) fail(404, 'not_found', 'Request not found.');
  const to = { hide: 'hidden', approve: 'open', close: 'closed', reopen: 'open' }[action];
  if (!to) fail(400, 'bad_action', 'Unknown action.');
  if (action === 'hide' && !reason) fail(400, 'reason_required', 'Please give a reason.');
  db.get().prepare('UPDATE player_requests SET status = ?, moderation_reason = ?, updated_at = ? WHERE id = ?').run(to, reason || null, db.now(), requestId);
  audit.log({ type: 'staff', id: staff.id }, `community.${action}`, 'player_request', requestId, { status: r.status }, { status: to }, reason, ip);
  if (action === 'hide') notify.toCustomer(r.customer_id, 'community_update', 'Request hidden', null, `Your player request was hidden by the venue. ${reason}`, null, '/account/#/community');
}
function moderateProfile(customerId, hide, staff, ip) {
  const r = db.get().prepare('UPDATE player_profiles SET hidden_by_staff = ? WHERE customer_id = ?').run(hide ? 1 : 0, customerId);
  if (!r.changes) fail(404, 'not_found', 'Profile not found.');
  audit.log({ type: 'staff', id: staff.id }, hide ? 'community.profile_hide' : 'community.profile_show', 'player_profile', customerId, null, null, null, ip);
}
function staffProfiles() {
  return db.get().prepare('SELECT p.*, c.customer_code, c.mobile FROM player_profiles p JOIN customers c ON c.id = p.customer_id ORDER BY p.updated_at DESC LIMIT 300').all();
}

/** Rating (disabled by default). Only between players who were in the same request. */
function rate(customer, b) {
  if (!settings.get('player_ratings_enabled')) fail(403, 'feature_disabled', 'Player ratings are turned off.');
  const playerId = int(b.player_id), requestId = int(b.request_id), rating = int(b.rating);
  if (!rating || rating < 1 || rating > 5) fail(400, 'validation', 'Choose 1 to 5 stars.');
  if (playerId === customer.id) fail(400, 'validation', 'You cannot rate yourself.');
  const r = db.get().prepare('SELECT * FROM player_requests WHERE id = ?').get(requestId);
  const inReq = (cid) => r && (r.customer_id === cid || db.get().prepare(`SELECT 1 FROM player_request_members WHERE request_id = ? AND customer_id = ? AND status = 'joined'`).get(requestId, cid));
  if (!inReq(customer.id) || !inReq(playerId)) fail(403, 'forbidden', 'You can only rate players you played with.');
  try {
    db.get().prepare('INSERT INTO player_ratings(rater_id, player_id, request_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(customer.id, playerId, requestId, rating, str(b.comment, 300) || null, db.now());
  } catch { fail(409, 'already_rated', 'You already rated this player for this game.'); }
  return ratingOf(playerId);
}
function ratings() { return db.get().prepare(`SELECT r.*, a.full_name AS rater, b.full_name AS player FROM player_ratings r JOIN customers a ON a.id = r.rater_id JOIN customers b ON b.id = r.player_id ORDER BY r.id DESC LIMIT 200`).all(); }
function setRatingStatus(id, status, staff, ip) {
  if (!['visible', 'hidden'].includes(status)) fail(400, 'bad_status', 'Unknown status.');
  db.get().prepare('UPDATE player_ratings SET status = ? WHERE id = ?').run(status, id);
  audit.log({ type: 'staff', id: staff.id }, 'community.rating_' + status, 'player_rating', id, null, null, null, ip);
}

module.exports = { LEVELS, EXPERIENCE, profile, saveProfile, publicProfiles, listRequests, createRequest, join, leave, closeOwn, moderate, moderateProfile, staffProfiles, rate, ratings, setRatingStatus, requestView };
