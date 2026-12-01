'use strict';
// One-time codes for mobile/email verification, guest booking and guest tracking (Blueprint §7, §8, §32.4).
// - Rate limited per number and per IP; a human check is required before a code is issued.
// - Codes are stored hashed, expire in 10 minutes, allow 5 attempts.
// - Delivery goes through messaging.send(). While no SMS provider is connected and the venue is in test mode,
//   the code is returned to the browser and shown with a clear "test mode" label. After go-live without a
//   provider, codes cannot be delivered and the API says so honestly.
const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');
const messaging = require('./messaging');
const rl = require('./ratelimit');
const { fail, sha256 } = require('./util');

const TTL = 600;
const MAX_ATTEMPTS = 5;

function canShowCode() {
  const s = settings.getAll();
  return !s.go_live && s.otp_test_mode !== false;
}

// ------------------------------------------------------------ built-in human check (no third-party service)
// A small arithmetic puzzle signed with the session secret. Stops naive bots and repeated scripted requests.
const config = require('./config');
const sig = (v) => crypto.createHmac('sha256', config.sessionSecret).update('hc:' + v).digest('base64url').slice(0, 22);
function challenge() {
  const a = crypto.randomInt(2, 10), b = crypto.randomInt(1, 10);
  const exp = db.now() + 600;
  const nonce = crypto.randomBytes(6).toString('base64url');
  const payload = `${a + b}.${exp}.${nonce}`;
  return { question: `${a} + ${b}`, token: `${exp}.${nonce}.${sig(payload)}` };
}
const usedNonces = new Map();
async function verifyHuman(input, ip) {
  const mode = settings.get('human_check');
  if (mode === 'off') return true;
  if (mode === 'turnstile') {
    const secret = require('./messaging').secret('turnstile_secret');
    if (!secret) fail(503, 'human_check_unconfigured', 'The bot check is set to Cloudflare Turnstile but no secret key is saved.');
    if (process.env.NODE_ENV === 'test') return true;
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret, response: String(input?.turnstile || ''), remoteip: ip || '' }), signal: AbortSignal.timeout(8000),
    }).then((x) => x.json()).catch(() => ({ success: false }));
    if (!r.success) fail(400, 'human_check_failed', 'Please complete the security check.');
    return true;
  }
  const [exp, nonce, s] = String(input?.human_token || '').split('.');
  const answer = parseInt(input?.human_answer, 10);
  if (!exp || !nonce || !s || !Number.isFinite(answer) || +exp < db.now()) fail(400, 'human_check_failed', 'Please answer the security question.');
  if (sig(`${answer}.${exp}.${nonce}`) !== s) fail(400, 'human_check_failed', 'That answer is not right. Try again.');
  if (usedNonces.has(nonce)) fail(400, 'human_check_failed', 'Please answer a new security question.');
  usedNonces.set(nonce, +exp);
  if (usedNonces.size > 5000) for (const [k, v] of usedNonces) if (v < db.now()) usedNonces.delete(k);
  return true;
}

/** Issue a code. Returns { sent, delivery, test_code? }. */
function issue(purpose, target, { ip, channel = 'sms', deliverTo = null } = {}) {
  const s = settings.getAll();
  rl.hit(`otp:target:${target}`, s.otp_per_hour_per_number || 5, 3600);
  rl.hit(`otp:ip:${ip}`, s.otp_per_hour_per_ip || 15, 3600);
  const st = messaging.providerStatus()[channel];
  if (!st.configured && !canShowCode()) {
    fail(503, 'otp_unavailable', channel === 'sms'
      ? 'Verification codes cannot be sent right now because the SMS service is not connected. Please call the venue or register with a password.'
      : 'Email verification is not available because no email service is connected.');
  }
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const t = db.now();
  db.get().prepare(`UPDATE otp_codes SET consumed_at = ? WHERE target = ? AND purpose = ? AND consumed_at IS NULL`).run(t, target, purpose);
  db.get().prepare('INSERT INTO otp_codes(purpose, target, code_hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .run(purpose, target, sha256(`${purpose}:${target}:${code}`), t, t + TTL, ip || null);
  const name = s.business_name || 'Nexus7';
  const out = messaging.send(channel, deliverTo || target, `${name}: your verification code is ${code}. It expires in 10 minutes. Do not share it.`,
    { subject: `${name} verification code`, purpose: `otp:${purpose}`, sensitive: true });
  return { sent: out.status === 'queued', delivery: out.status, expires_in: TTL, ...(canShowCode() ? { test_code: code, test_mode: true } : {}) };
}

/** Check a code; consumes it on success. Throws on failure. */
function verify(purpose, target, code) {
  const t = db.now();
  const row = db.get().prepare(`SELECT * FROM otp_codes WHERE target = ? AND purpose = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1`).get(target, purpose);
  if (!row || row.expires_at < t) fail(400, 'otp_expired', 'The code has expired. Request a new one.');
  if (row.attempts >= MAX_ATTEMPTS) fail(429, 'otp_locked', 'Too many wrong codes. Request a new one.');
  const ok = sha256(`${purpose}:${target}:${String(code || '').trim()}`) === row.code_hash;
  if (!ok) {
    db.get().prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    fail(400, 'otp_wrong', 'That code is not correct.');
  }
  db.get().prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').run(t, row.id);
  return true;
}

/** Which ways a code can really reach people right now. Gmail (free) comes first; SMS only while the SIM SMS module is on. */
function channels() {
  const st = messaging.providerStatus();
  const shown = canShowCode();
  const email = shown || (st.email.configured && st.email.tested_ok);
  const sms = st.sms.module_enabled && (shown || (st.sms.configured && st.sms.tested_ok));
  return { email, sms };
}

module.exports = { issue, verify, challenge, verifyHuman, canShowCode, channels };
