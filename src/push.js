'use strict';
// v6.1 device notifications (Web Push, free — no third-party account): the browser's own push service delivers
// them to phones and computers that said "Allow", even when the site is closed.
// - The VAPID key pair is created on first use and stored in the database (never in code, the zip or GitHub).
// - Only https pages (or localhost) can subscribe; iPhone needs the site added to the Home Screen (iOS 16.4+).
// - Gone subscriptions (404/410) are removed; repeated failures stop after 5 tries.
// - Tests never contact a push service: messages are collected in push.sent instead.
const db = require('./db');
const settings = require('./settings');
const config = require('./config');
const { fail, str } = require('./util');

const sent = []; // test mode only
let vapid = null;
function keys() {
  if (vapid) return vapid;
  const row = (k) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : ''; };
  let pub = row('push_vapid_public'), priv = row('push_vapid_private');
  if (!pub || !priv) {
    const k = require('web-push').generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    settings.set('push_vapid_public', pub); settings.set('push_vapid_private', priv);
  }
  vapid = { publicKey: pub, privateKey: priv };
  return vapid;
}
const subject = () => (/^https:\/\//.test(config.publicBaseUrl) ? config.publicBaseUrl : 'mailto:notifications@nexus7.invalid');

function subscribe(customerId, sub, device) {
  const endpoint = str(sub && sub.endpoint, 1000), p256dh = str(sub && sub.keys && sub.keys.p256dh, 200), auth = str(sub && sub.keys && sub.keys.auth, 100);
  if (!/^https:\/\/[^\s]+$/.test(endpoint) || !/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{10,100}$/.test(auth)) fail(400, 'validation', 'This browser sent an invalid notification subscription.');
  if (db.get().prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE customer_id = ?').get(customerId).n >= 10) {
    db.get().prepare('DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE customer_id = ? ORDER BY COALESCE(last_ok_at, created_at) LIMIT 1)').run(customerId);
  }
  db.get().prepare(`INSERT INTO push_subscriptions(customer_id, endpoint, p256dh, auth, device, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET customer_id = excluded.customer_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0`)
    .run(customerId, endpoint, p256dh, auth, str(device, 120) || null, db.now());
  return { ok: true, devices: count(customerId) };
}
function unsubscribe(customerId, endpoint) {
  db.get().prepare('DELETE FROM push_subscriptions WHERE customer_id = ? AND endpoint = ?').run(customerId, str(endpoint, 1000));
  return { ok: true, devices: count(customerId) };
}
const count = (customerId) => db.get().prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE customer_id = ?').get(customerId).n;

/** Send to every device of this player. Never throws; returns the number of devices tried. */
function toCustomer(customerId, msg = {}) {
  return sendTo(db.get().prepare('SELECT * FROM push_subscriptions WHERE customer_id = ? AND failures < 5').all(customerId), msg, customerId);
}
/** v8.2 Send to EVERY subscribed device (slot-freed alerts), except the listed players. */
function broadcast(msg = {}, { except = [] } = {}) {
  const skip = new Set(except);
  return sendTo(db.get().prepare('SELECT * FROM push_subscriptions WHERE failures < 5').all().filter((s) => !skip.has(s.customer_id)), msg, null);
}
function sendTo(subs, { title, body, url = '/account/', tag = null } = {}, customerId) {
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title: String(title || settings.get('business_name') || 'Nexus7').slice(0, 120), body: String(body || '').slice(0, 300), url: String(url).startsWith('/') ? url : '/account/', tag });
  if (process.env.NODE_ENV === 'test') { for (const s of subs) sent.push({ customerId: customerId || s.customer_id, endpoint: s.endpoint, payload: JSON.parse(payload) }); return subs.length; }
  const wp = require('web-push');
  const k = keys();
  for (const s of subs) {
    wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high', vapidDetails: { subject: subject(), publicKey: k.publicKey, privateKey: k.privateKey } })
      .then(() => db.get().prepare('UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE id = ?').run(db.now(), s.id))
      .catch((e) => {
        if (e && (e.statusCode === 404 || e.statusCode === 410)) db.get().prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
        else db.get().prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?').run(s.id);
      });
  }
  return subs.length;
}

module.exports = { keys, subscribe, unsubscribe, count, toCustomer, broadcast, sent };
