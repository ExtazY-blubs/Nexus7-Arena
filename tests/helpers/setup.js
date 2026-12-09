'use strict';
// Shared test harness: fresh temp database, real HTTP server, cookie-jar clients with CSRF.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-test-'));
process.env.NX7_ENV_FILE = path.join(dir, 'none.env');
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.SESSION_SECRET = 'test-secret-'.padEnd(64, 'x');
process.env.NODE_ENV = 'test';
process.env.SMS_WEBHOOK_TOKEN = 'test-webhook-token-'.padEnd(48, 'z');

const db = require('../../src/db');
require('../../scripts/migrate')({ quiet: true });
// Most tests assert exact weekday prices; weekend (Fri/Sat) rates are switched off here and tested on their own (v2.test.js).
db.get().prepare(`UPDATE pricing_rules SET active = 0 WHERE label = 'weekend'`).run();
// Most tests check the general advance rule (50%); the per-sport fixed advance (v6.3) is tested on its own (tests/owner_v63.test.js).
db.get().prepare('UPDATE activities SET advance_amount = NULL').run();
const { createApp } = require('../../server');
// v8.4 the bKash screenshot agent runs real OCR in production; the API tests use a mock engine instead: each screenshot
// (by SHA-256 of the uploaded bytes) "reads" as the text registered for it. Client.pay registers "TrxID <the entered TrxID>"
// unless opts.ocr says otherwise ('' = unreadable). tests/agent.test.js covers the real preprocessing + extraction.
const ocrText = new Map();
const sha = (b) => require('crypto').createHash('sha256').update(b).digest('hex');
const ocr = {
  set(buf, text) { ocrText.set(sha(Buffer.from(buf)), text); },
  calls: 0,
  engine: { async recognize(png, { original }) { ocr.calls++; return ocrText.get(sha(original)) || ''; } },
};
require('../../src/paymentVerificationAgent').setEngine(ocr.engine);
const auth = require('../../src/auth');
const time = require('../../src/time');

let server, base;
async function start() {
  if (server) return base;
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}
function stop() { if (server) server.close(); server = null; }

class Client {
  constructor() { this.jar = {}; }
  cookieHeader() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/.test(c)) delete this.jar[k]; else this.jar[k] = v;
    }
  }
  async req(method, url, body, extra = {}) {
    if (!this.jar.nx7_csrf && method !== 'GET') await this.req('GET', '/api/csrf');
    const headers = { cookie: this.cookieHeader(), ...extra };
    const form = body instanceof FormData;
    if (body !== undefined && !form) headers['content-type'] = 'application/json';
    if (this.jar.nx7_csrf) headers['x-csrf-token'] = decodeURIComponent(this.jar.nx7_csrf);
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : form ? body : JSON.stringify(body), redirect: 'manual' });
    this.store(res);
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  get(u) { return this.req('GET', u); }
  /** v8.3 payment submission: multipart form with the fields + a screenshot (a fresh unique PNG unless `shot` is given;
   *  shot === null sends none). opts.key sets the Idempotency-Key header. */
  async pay(u, fields = {}, shot, opts = {}) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) fd.append(k, String(v));
    if (shot === undefined) shot = await testShot();
    if (shot) ocr.set(shot.data || shot, opts.ocr !== undefined ? opts.ocr : `TrxID ${String(fields.trx_id || '').toUpperCase().replace(/\s+/g, '')}`);
    if (shot) fd.append('screenshot', new Blob([shot.data || shot], { type: shot.type || 'image/png' }), shot.name || 'payment.png');
    return this.req('POST', u, fd, opts.key ? { 'idempotency-key': opts.key } : {});
  }
  post(u, b = {}) { return this.req('POST', u, b); }
  patch(u, b = {}) { return this.req('PATCH', u, b); }
  put(u, b = {}) { return this.req('PUT', u, b); }
}

let shotN = 0;
/** A unique, valid PNG payment screenshot (noise so every one has its own hash). */
async function testShot(w = 360, h = 640) {
  shotN++;
  const px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7 + shotN * 131 + ((i / 3) | 0) % 97) & 255;
  px[0] = shotN & 255; px[1] = (shotN >> 8) & 255;
  return require('sharp')(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

let custN = 0;
async function newCustomer() {
  // The register limiter is real (10/hour per IP); the tests create many accounts from one IP, so clear it here.
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'register:%' OR bucket LIKE 'booking_create:%'`).run();
  const c = new Client();
  custN++;
  const mobile = '0171' + String(1000000 + custN).slice(-7);
  const cap = (await c.get('/api/auth/captcha')).data; // the test server reveals the answer (NODE_ENV=test only)
  const r = await c.post('/api/auth/register', { captcha_token: cap.token, captcha_answer: cap._answer, full_name: `Sample Customer ${custN}`, mobile, password: 'sample-pass-123', confirm_password: 'sample-pass-123', terms: true });
  if (r.status !== 201) throw new Error('register failed ' + JSON.stringify(r.data));
  c.mobile = mobile;
  return c;
}

const ROLE_ALIAS = { staff: 'booking_staff' }; // v1 name -> v2 role
async function newStaff(role, username = `${role}_${Math.random().toString(36).slice(2, 7)}`) {
  role = ROLE_ALIAS[role] || role;
  const hash = await auth.hashPassword('staff-password-123');
  db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)`).run(`Sample ${role}`, username, hash, role, db.now());
  const c = new Client();
  await c.get(require('../../src/adminGate').pathFor(role) + '/'); // the sign-in address sets the gate cookie (v8.22: one door for every role)
  const r = await c.post('/api/admin/auth/login', { username, password: 'staff-password-123' });
  if (r.status !== 200) throw new Error('staff login failed ' + JSON.stringify(r.data));
  return c;
}

/**
 * A guest browser with a verified mobile (human check -> OTP -> verify). In tests the site is not live and OTP test mode
 * is on, so the server returns the code in the response (it never does after go-live).
 */
async function newGuest(mobile, name = 'Sample Guest') {
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'guest_%' OR bucket LIKE 'otp%' OR bucket LIKE 'booking_create:%'`).run();
  db.get().prepare('DELETE FROM otp_codes WHERE target = ?').run(mobile);
  const c = new Client();
  const hc = await c.get('/api/auth/human-check');
  const answer = hc.data.question.split('+').reduce((a, x) => a + Number(x), 0);
  const s = await c.post('/api/auth/guest/start', { name, mobile, human_token: hc.data.token, human_answer: answer });
  if (s.status !== 200 || !s.data.test_code) throw new Error('guest start failed ' + JSON.stringify(s.data));
  const v = await c.post('/api/auth/guest/verify', { name, mobile, code: s.data.test_code });
  if (v.status !== 200) throw new Error('guest verify failed ' + JSON.stringify(v.data));
  c.mobile = mobile;
  return c;
}

/** A date N days ahead of the venue's business day (Asia/Dhaka, the day runs 06:00–06:00), the same "today" the booking
 *  window, the date list and the booking page use. v8.26.3: it used the calendar date, so between midnight and 06:00 a test
 *  asking for the last bookable day was one day past the window and failed ("Bookings open 14 days ahead"). */
const day = (n = 1) => time.addDays(time.businessDate(), n);
const H = (h) => h * 60;

module.exports = { ocr, testShot, dir, db, start, stop, Client, newCustomer, newStaff, newGuest, day, H, time };
