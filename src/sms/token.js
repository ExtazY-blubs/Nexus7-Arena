'use strict';
// Webhook secret. Source of truth: a hash stored by "rotate token" in Admin (shown to the owner once),
// otherwise SMS_WEBHOOK_TOKEN from .env. The plain token is never stored in the database.
const crypto = require('crypto');
const config = require('../config');
const settings = require('../settings');

const MIN_LEN = 32;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

function expectedHash() {
  const stored = settings.get('sms_webhook_token_hash');
  if (stored) return { hash: Buffer.from(stored, 'hex'), source: 'rotated' };
  if (config.smsWebhookToken && config.smsWebhookToken.length >= MIN_LEN) return { hash: sha(config.smsWebhookToken), source: 'env' };
  return null;
}

/** Constant-time check of a presented token. */
function check(presented) {
  const exp = expectedHash();
  if (!exp || !presented) return false;
  return crypto.timingSafeEqual(sha(presented), exp.hash);
}

function status() {
  const exp = expectedHash();
  return {
    configured: !!exp,
    source: exp ? exp.source : null,
    env_token_too_short: !!config.smsWebhookToken && config.smsWebhookToken.length < MIN_LEN,
  };
}

/** Make a new token, store only its hash, return the plain token once. */
function rotate(staffId) {
  const token = crypto.randomBytes(32).toString('base64url'); // 43 chars
  settings.set('sms_webhook_token_hash', sha(token).toString('hex'), staffId);
  return token;
}

/** Token from the request: X-Nexus7-Token header or Authorization: Bearer. Never from the URL (URLs end up in logs). */
function fromRequest(req) {
  const h = req.headers['x-nexus7-token'];
  if (h) return String(h).trim();
  const a = req.headers.authorization || '';
  return a.toLowerCase().startsWith('bearer ') ? a.slice(7).trim() : null;
}

module.exports = { check, status, rotate, fromRequest, MIN_LEN };
