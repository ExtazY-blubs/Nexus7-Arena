// Port of src/otp.js — one-time codes (verification, guest booking, password reset) and the built-in human check.
// Codes are stored hashed, expire in 10 minutes, allow 5 attempts, and are rate limited per number and per IP.
// "Used once" for human-check tokens is stored in D1 (Workers keep no memory between requests).
import { useNonce } from './captcha';
import { hmac, randomToken, safeEqual, sha256Hex } from './crypto';
import { first, now, run } from './db';
import { fail } from './http';
import * as messaging from './messaging';
import * as rl from './ratelimit';
import * as settings from './settings';

const TTL = 600;
const MAX_ATTEMPTS = 5;
type Ctx = { waitUntil(p: Promise<unknown>): void } | null;

export async function canShowCode(db: D1Database): Promise<boolean> {
  const s = await settings.getAll(db);
  return !s.go_live && s.otp_test_mode !== false;
}

const randInt = (a: number, b: number) => a + (crypto.getRandomValues(new Uint32Array(1))[0] % (b - a));
const hsig = async (secret: string, v: string) => (await hmac(secret, 'hc:' + v)).slice(0, 22);

export async function challenge(secret: string) {
  const a = randInt(2, 10), b = randInt(1, 10);
  const exp = now() + 600;
  const nonce = randomToken(6);
  return { question: `${a} + ${b}`, token: `${exp}.${nonce}.${await hsig(secret, `${a + b}.${exp}.${nonce}`)}` };
}

export async function verifyHuman(db: D1Database, secret: string, input: Record<string, unknown> | null | undefined, ip: string, isTest: boolean): Promise<true> {
  const mode = await settings.get<string>(db, 'human_check');
  if (mode === 'off') return true;
  if (mode === 'turnstile') {
    const key = await messaging.secret(db, 'turnstile_secret');
    if (!key) fail(503, 'human_check_unconfigured', 'The bot check is set to Cloudflare Turnstile but no secret key is saved.');
    if (isTest) return true;
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: key, response: String(input?.turnstile || ''), remoteip: ip || '' }), signal: AbortSignal.timeout(8000),
    }).then((x) => x.json() as Promise<{ success?: boolean }>).catch(() => ({ success: false }));
    if (!r.success) fail(400, 'human_check_failed', 'Please complete the security check.');
    return true;
  }
  const [exp, nonce, s] = String(input?.human_token || '').split('.');
  const answer = parseInt(String(input?.human_answer), 10);
  if (!exp || !nonce || !s || !Number.isFinite(answer) || +exp < now()) fail(400, 'human_check_failed', 'Please answer the security question.');
  if (!safeEqual(await hsig(secret, `${answer}.${exp}.${nonce}`), s)) fail(400, 'human_check_failed', 'That answer is not right. Try again.');
  if (!(await useNonce(db, 'hcn', nonce))) fail(400, 'human_check_failed', 'Please answer a new security question.');
  return true;
}

/** Which ways a code can really reach people right now (e-mail first; SMS only while the SIM SMS module is on). */
export async function channels(db: D1Database) {
  const st = await messaging.providerStatus(db);
  const shown = await canShowCode(db);
  return { email: shown || (st.email.configured && st.email.tested_ok), sms: st.sms.module_enabled && (shown || (st.sms.configured && st.sms.tested_ok)) };
}

export async function issue(db: D1Database, ctx: Ctx, purpose: string, target: string,
  { ip, channel = 'sms', deliverTo = null, isTest = false }: { ip: string; channel?: 'sms' | 'email'; deliverTo?: string | null; isTest?: boolean }) {
  const s = await settings.getAll(db);
  await rl.hit(db, `otp:target:${target}`, Number(s.otp_per_hour_per_number) || 5, 3600);
  await rl.hit(db, `otp:ip:${ip}`, Number(s.otp_per_hour_per_ip) || 15, 3600);
  const st = (await messaging.providerStatus(db))[channel];
  const show = await canShowCode(db);
  if (!st.configured && !show) {
    fail(503, 'otp_unavailable', channel === 'sms'
      ? 'Verification codes cannot be sent right now because the SMS service is not connected. Please call the venue or register with a password.'
      : 'Email verification is not available because no email service is connected.');
  }
  const code = String(randInt(0, 1e6)).padStart(6, '0');
  const t = now();
  await db.batch([
    db.prepare('UPDATE otp_codes SET consumed_at = ? WHERE target = ? AND purpose = ? AND consumed_at IS NULL').bind(t, target, purpose),
    db.prepare('INSERT INTO otp_codes(purpose, target, code_hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(purpose, target, await sha256Hex(`${purpose}:${target}:${code}`), t, t + TTL, ip || null),
  ]);
  const name = String(s.business_name || 'Nexus7');
  const out = await messaging.send(db, ctx, channel, deliverTo || target, `${name}: your verification code is ${code}. It expires in 10 minutes. Do not share it.`,
    { subject: `${name} verification code`, purpose: `otp:${purpose}`, sensitive: true, test: isTest });
  return { sent: out.status === 'queued', delivery: out.status, expires_in: TTL, ...(show ? { test_code: code, test_mode: true } : {}) };
}

/** Check a code; consumes it on success (the consume is conditional, so a code works only once even in parallel). */
export async function verify(db: D1Database, purpose: string, target: string, code: unknown): Promise<true> {
  const t = now();
  const row = await first<{ id: number; expires_at: number; attempts: number; code_hash: string }>(db,
    'SELECT id, expires_at, attempts, code_hash FROM otp_codes WHERE target = ? AND purpose = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1', target, purpose);
  if (!row || row.expires_at < t) fail(400, 'otp_expired', 'The code has expired. Request a new one.');
  if (row.attempts >= MAX_ATTEMPTS) fail(429, 'otp_locked', 'Too many wrong codes. Request a new one.');
  if (!safeEqual(await sha256Hex(`${purpose}:${target}:${String(code ?? '').trim()}`), row.code_hash)) {
    await run(db, 'UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    fail(400, 'otp_wrong', 'That code is not correct.');
  }
  const r = await run(db, 'UPDATE otp_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND attempts < ?', t, row.id, MAX_ATTEMPTS);
  if (!r.meta.changes) fail(400, 'otp_expired', 'The code has expired. Request a new one.');
  return true;
}
