'use strict';
// Step 9 SMS auto-match tests.
// Every SMS text below is a SAMPLE written to fit the PLACEHOLDER patterns in config/sms-parsers.json.
// They are NOT real bKash / Nagad / Rocket formats. Replace with real samples when the owner provides them.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFile } = require('child_process');
const T = require('./helpers/setup');
const { db, Client, newCustomer, newStaff, newGuest, day, H } = T;

const TOKEN = process.env.SMS_WEBHOOK_TOKEN;
let owner, accountant, manager, staffUser, base;

before(async () => {
  base = await T.start();
  owner = await newStaff('super_admin', 'sms_owner');
  accountant = await newStaff('accountant');
  manager = await newStaff('manager');
  staffUser = await newStaff('staff');
  for (const m of ['bkash', 'nagad']) assert.equal((await owner.patch('/api/admin/payment-methods/' + m, { enabled: true, receiving_number: '01700000000' })).status, 200);
  assert.equal((await owner.patch('/api/admin/sms-settings', { enabled: true, auto_verify_limit: 5000 })).status, 200);
});
after(() => T.stop());

// SAMPLE message builders (test-only formats)
const bkashSms = (trx, amount, from = '01712345678') => `SAMPLE (test only, not a real bKash format): You have received payment Tk ${amount.toLocaleString('en-IN')}.00 from ${from}. TrxID ${trx} at 28/11/2026 19:05`;
const nagadSms = (trx, amount, from = '01712345678') => `SAMPLE (test only): Money received. Amount: Tk ${amount} Sender: ${from} TxnID: ${trx} Time: 28/11/2026 19:05`;

function hook(body, tok = TOKEN, headers = {}) {
  return fetch(base + '/api/sms-webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(tok ? { 'x-nexus7-token': tok } : {}), ...headers },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, data: await r.json() }));
}

let slot = 0;
let guest = null;
/** A fresh 1-hour off-peak football booking (৳1,500, advance ৳750) by a guest. Returns { c, ref, id }. */
async function freshBooking() {
  const n = slot++;
  const c = guest || (guest = await newGuest('01712345678'));
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'booking_create:%' OR bucket LIKE 'payment_submit:%'`).run();
  const r = await c.post('/api/bookings', { activity: 'football', date: day(1 + (n % 12)), start_minute: H(6 + Math.floor(n / 12)), duration_minutes: 60, name: 'Sample Guest' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ref = r.data.booking.reference;
  return { c, ref, id: db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id };
}
const pay = (bk, trx, amount = 750, method = 'bkash', sender = '01712345678') => bk.c.post(`/api/bookings/${bk.ref}/payments`, { method, amount, trx_id: trx, sender_number: sender });
const payment = (trx) => db.get().prepare('SELECT * FROM payments WHERE trx_id = ?').get(trx);
const sms = (trx) => db.get().prepare('SELECT * FROM received_payments WHERE trx_id = ?').get(trx);

// ------------------------------------------------------------------ webhook security
test('wrong or missing token is rejected (401), logged, and rate-limited', async () => {
  assert.equal((await hook({ sender: 'bKash', message: bkashSms('NOAUTH0001', 750) }, null)).status, 401);
  assert.equal((await hook({ sender: 'bKash', message: bkashSms('NOAUTH0001', 750) }, 'wrong-token')).status, 401);
  assert.equal((await hook({ sender: 'bKash', message: 'x' }, TOKEN.slice(0, -1))).status, 401);
  assert.equal(sms('NOAUTH0001'), undefined);
  assert.ok(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'sms.webhook_rejected'`).get().c >= 3);
  let limited = false;
  for (let i = 0; i < 12; i++) if ((await hook({ sender: 'bKash', message: 'x' }, 'bad')).status === 429) { limited = true; break; }
  assert.ok(limited, 'expected 429 after repeated bad tokens');
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'sms_webhook_fail:%'`).run();
  // The token is accepted as a Bearer header too, never as a query parameter.
  const viaQuery = await fetch(base + '/api/sms-webhook?token=' + TOKEN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"sender":"bKash","message":"x"}' });
  assert.equal(viaQuery.status, 401);
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'sms_webhook_fail:%'`).run();
  const bearer = await hook({ sender: 'bKash', message: bkashSms('BEARER0001', 750) }, null, { authorization: 'Bearer ' + TOKEN });
  assert.equal(bearer.status, 200);
});

test('unknown sender is stored as ignored; malformed SMS is handled safely', async () => {
  const u = await hook({ sender: 'PROMO', message: bkashSms('UNKNOWN001', 750) });
  assert.equal(u.status, 200); assert.equal(u.data.status, 'ignored');
  assert.equal(db.get().prepare('SELECT trx_id FROM received_payments WHERE id = ?').get(u.data.id).trx_id, null);
  // Missing fields / too long
  assert.equal((await hook({ sender: 'bKash' })).status, 400);
  assert.equal((await hook({ sender: 'bKash', message: 'x'.repeat(2500) })).status, 400);
  const bad = await fetch(base + '/api/sms-webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexus7-token': TOKEN }, body: '{not json' });
  assert.equal(bad.status, 400);
  // Allowlisted sender but unreadable: no TrxID / paisa amount → needs_review, never verifies anything
  const noTrx = await hook({ sender: 'bKash', message: 'SAMPLE: You have received Tk 750 from 01712345678.' });
  assert.equal(noTrx.data.status, 'needs_review');
  const paisa = await hook({ sender: 'bKash', message: bkashSms('PAISA00001', 750).replace('750.00', '750.50') });
  assert.equal(paisa.data.status, 'needs_review');
  // Not incoming money (e.g. a promo from the provider) → ignored
  const promo = await hook({ sender: 'bKash', message: 'SAMPLE: Get 10% cashback on your next payment! TrxID PROMO00001 Tk 50' });
  assert.equal(promo.data.status, 'ignored');
  assert.ok(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'sms.parse_failed'`).get().c >= 2);
  assert.ok(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'sms.ignored'`).get().c >= 2);
  // Form-encoded bodies (some forwarders send these) are accepted too.
  const form = await fetch(base + '/api/sms-webhook', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-nexus7-token': TOKEN },
    body: new URLSearchParams({ sender: 'bKash', message: bkashSms('FORM000001', 750) }).toString() });
  assert.equal(form.status, 200);
});

test('duplicate SMS creates one record and one verification', async () => {
  const bk = await freshBooking();
  assert.equal((await pay(bk, 'DUPSMS0001')).status, 201);
  const m = { sender: 'bKash', message: bkashSms('DUPSMS0001', 750) };
  const a = await hook(m), b = await hook(m);
  assert.equal(a.data.duplicate, false); assert.equal(a.data.payment, 'verified');
  assert.equal(b.data.duplicate, true); assert.equal(b.data.id, a.data.id);
  // Same TrxID with slightly different text (e.g. a forwarder that re-formats) is still a duplicate
  const c = await hook({ sender: 'bKash', message: m.message + ' ' });
  assert.equal(c.data.id, a.data.id);
  assert.equal(db.get().prepare(`SELECT COUNT(*) c FROM received_payments WHERE trx_id = 'DUPSMS0001'`).get().c, 1);
  assert.equal(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'payment.verified' AND entity_id = ?`).get(String(payment('DUPSMS0001').id)).c, 1);
});

// ------------------------------------------------------------------ matching rules
test('payment first, then SMS with exact amount and provider: auto-verified', async () => {
  const bk = await freshBooking();
  const s = await pay(bk, 'AFTER00001');
  assert.equal(s.data.payment.status, 'pending_verification');
  const h = await hook({ sender: 'bKash', message: bkashSms('AFTER00001', 750) });
  assert.equal(h.data.payment, 'verified');
  const p = payment('AFTER00001');
  assert.equal(p.status, 'verified'); assert.equal(p.verified_via, 'sms_auto'); assert.equal(p.decided_by, null); assert.equal(p.matched_sms_id, h.data.id);
  assert.equal(sms('AFTER00001').status, 'matched');
  const log = db.get().prepare(`SELECT * FROM audit_logs WHERE action = 'payment.verified' AND entity_id = ?`).get(String(p.id));
  const nv = JSON.parse(log.new_values);
  assert.equal(nv.verified_by, 'system:sms-match'); assert.equal(nv.sms_id, h.data.id); assert.ok(nv.at);
  const b = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(bk.id);
  assert.equal(b.payment_status, 'partially_paid');
  assert.equal(b.booking_status, 'pending', 'payment verified must not approve the booking (setting off)');
});

test('SMS first, then the customer submits: matched on submit', async () => {
  const h = await hook({ sender: 'bKash', message: bkashSms('BEFORE0001', 1500) });
  assert.equal(h.data.status, 'unmatched');
  const bk = await freshBooking();
  const s = await pay(bk, 'before0001', 1500); // full due, lower-case TrxID typed by customer
  assert.equal(s.status, 201);
  assert.equal(s.data.payment.status, 'verified');
  assert.equal(s.data.booking.payment_status, 'paid');
  assert.equal(sms('BEFORE0001').status, 'matched');
});

test('wrong amount → needs_review; no SMS → pending_verification', async () => {
  const bk = await freshBooking();
  await pay(bk, 'WRONGAMT01', 750);
  const h = await hook({ sender: 'bKash', message: bkashSms('WRONGAMT01', 700) });
  assert.equal(h.data.payment, 'needs_review');
  assert.equal(sms('WRONGAMT01').status, 'needs_review');
  const p = payment('WRONGAMT01');
  assert.equal(p.status, 'pending_verification'); assert.equal(p.review_status, 'needs_review'); assert.match(p.review_reason, /Amount differs/);

  // Amount matches the SMS but is neither the advance nor the full due → needs_review
  const bk2 = await freshBooking();
  await pay(bk2, 'ODDAMT0001', 900);
  await hook({ sender: 'bKash', message: bkashSms('ODDAMT0001', 900) });
  assert.match(payment('ODDAMT0001').review_reason, /neither the advance/);

  const bk3 = await freshBooking();
  await pay(bk3, 'NOSMS00001');
  assert.equal(payment('NOSMS00001').status, 'pending_verification');
  assert.equal(payment('NOSMS00001').review_status, null);
});

test('provider mismatch, sender mismatch and above-limit go to staff', async () => {
  const a = await freshBooking();
  await pay(a, 'PROVMIS001', 750, 'bkash');
  await hook({ sender: 'NAGAD', message: nagadSms('PROVMIS001', 750) });
  assert.match(payment('PROVMIS001').review_reason, /Provider differs/);

  const b = await freshBooking();
  await pay(b, 'SENDMIS001', 750, 'bkash', '01712345678');
  await hook({ sender: 'bKash', message: bkashSms('SENDMIS001', 750, '01899999999') });
  assert.match(payment('SENDMIS001').review_reason, /Sender number differs/);

  await owner.patch('/api/admin/sms-settings', { auto_verify_limit: 700 });
  const c = await freshBooking();
  await pay(c, 'LIMIT00001', 750);
  await hook({ sender: 'bKash', message: bkashSms('LIMIT00001', 750) });
  assert.match(payment('LIMIT00001').review_reason, /auto-verify limit/);
  await owner.patch('/api/admin/sms-settings', { auto_verify_limit: 5000 });
});

test('same TrxID for two bookings: the second is rejected', async () => {
  const a = await freshBooking(), b = await freshBooking();
  assert.equal((await pay(a, 'TWICE00001')).status, 201);
  const r = await pay(b, 'TWICE00001');
  assert.equal(r.status, 409); assert.equal(r.data.error, 'trx_used');
  // Also after the first one is verified by SMS
  await hook({ sender: 'bKash', message: bkashSms('TWICE00001', 750) });
  assert.equal(payment('TWICE00001').status, 'verified');
  assert.equal((await pay(b, 'TWICE00001')).status, 409);
});

test('a TrxID alone never verifies: auto-match off leaves everything pending', async () => {
  await owner.patch('/api/admin/sms-settings', { enabled: false });
  const bk = await freshBooking();
  await pay(bk, 'OFF0000001');
  const h = await hook({ sender: 'bKash', message: bkashSms('OFF0000001', 750) });
  assert.equal(h.data.status, 'unmatched');
  assert.equal(payment('OFF0000001').status, 'pending_verification');
  await owner.patch('/api/admin/sms-settings', { enabled: true });
  // A customer cannot verify by repeating the TrxID: the existing pending payment blocks reuse.
  assert.equal((await pay(bk, 'OFF0000001')).status, 409);
});

test('auto-approve after verified payment works only when switched on', async () => {
  await owner.patch('/api/admin/sms-settings', { auto_approve_after_verified: true });
  const bk = await freshBooking();
  await pay(bk, 'AUTOAPP001');
  await hook({ sender: 'bKash', message: bkashSms('AUTOAPP001', 750) });
  const b = db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(bk.id);
  assert.equal(b.booking_status, 'approved');
  assert.ok(db.get().prepare('SELECT 1 FROM vouchers WHERE booking_id = ?').get(bk.id));
  await owner.patch('/api/admin/sms-settings', { auto_approve_after_verified: false });
});

// ------------------------------------------------------------------ concurrency
function race(jobs) {
  const goAt = Date.now() + 1500;
  const w = path.join(__dirname, 'helpers', 'sms-worker.js');
  return Promise.all(jobs.map(([mode, input]) => new Promise((resolve, reject) => {
    execFile(process.execPath, [w, process.env.DB_PATH, String(goAt), mode, JSON.stringify(input)], (err, out) => (err ? reject(err) : resolve(JSON.parse(out))));
  })));
}

test('two (or six) simultaneous deliveries cannot verify one SMS twice', async () => {
  const bk = await freshBooking();
  await pay(bk, 'RACE000001');
  const msg = { sender: 'bKash', text: bkashSms('RACE000001', 750) };
  const res = await race(Array.from({ length: 6 }, (_, i) => ['ingest', i % 2 ? msg : { ...msg, text: msg.text + ' ' }]));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  assert.equal(res.filter((r) => !r.duplicate).length, 1, JSON.stringify(res));
  assert.equal(db.get().prepare(`SELECT COUNT(*) c FROM received_payments WHERE trx_id = 'RACE000001'`).get().c, 1);
  const p = payment('RACE000001');
  assert.equal(p.status, 'verified');
  assert.equal(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'payment.verified' AND entity_id = ?`).get(String(p.id)).c, 1);
  assert.equal(db.get().prepare('SELECT paid_amount FROM bookings WHERE id = ?').get(bk.id).paid_amount, 750);
});

test('SMS and customer submit at the same instant: exactly one verification', async () => {
  const bk = await freshBooking();
  const res = await race([
    ['ingest', { sender: 'bKash', text: bkashSms('RACE000002', 750) }],
    ['submit', { ref: bk.ref, payment: { method: 'bkash', amount: 750, trx_id: 'RACE000002', sender_number: '01712345678' } }],
  ]);
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  assert.equal(payment('RACE000002').status, 'verified');
  assert.equal(sms('RACE000002').status, 'matched');
  assert.equal(db.get().prepare('SELECT paid_amount FROM bookings WHERE id = ?').get(bk.id).paid_amount, 750);
});

// ------------------------------------------------------------------ admin, permissions, append-only
test('SMS Inbox: raw text and numbers only for accountant/admin; manual match needs sms.manage and a reason', async () => {
  const bk = await freshBooking();
  await pay(bk, 'TYPO000001'); // customer typed the wrong TrxID
  const h = await hook({ sender: 'bKash', message: bkashSms('REAL000001', 750) });
  assert.equal(h.data.status, 'unmatched');
  const pid = payment('TYPO000001').id;

  const m = await manager.get('/api/admin/sms?status=unmatched');
  assert.equal(m.status, 200);
  const row = m.data.items.find((x) => x.id === h.data.id);
  assert.equal(row.raw_sms, undefined); assert.match(row.sender_number, /\*{5}/);
  const a = await accountant.get('/api/admin/sms?status=unmatched');
  assert.equal(a.data.items.find((x) => x.id === h.data.id).sender_number, '01712345678');
  assert.match(a.data.items.find((x) => x.id === h.data.id).raw_sms, /SAMPLE/);
  assert.equal((await staffUser.get('/api/admin/sms')).status, 403);

  assert.equal((await manager.post(`/api/admin/sms/${h.data.id}/match`, { payment_id: pid, reason: 'x' })).status, 403);
  assert.equal((await accountant.post(`/api/admin/sms/${h.data.id}/match`, { payment_id: pid })).status, 400);
  const ok = await accountant.post(`/api/admin/sms/${h.data.id}/match`, { payment_id: pid, reason: 'Sample: customer mistyped TrxID, amount and number match' });
  assert.equal(ok.status, 200);
  const p = payment('TYPO000001');
  assert.equal(p.status, 'verified'); assert.equal(p.verified_via, 'sms_manual'); assert.ok(p.decided_by);
  // Payment Management shows how it was verified.
  const list = await accountant.get('/api/admin/payments?status=verified');
  const auto = list.data.payments.find((x) => x.trx_id === 'AFTER00001');
  const man = list.data.payments.find((x) => x.trx_id === 'TYPO000001');
  assert.equal(auto.verified_via, 'sms_auto'); assert.equal(auto.decided_by_name, null);
  assert.equal(man.verified_via, 'sms_manual'); assert.ok(man.decided_by_name);
  // A matched SMS cannot be matched again or ignored.
  assert.equal((await accountant.post(`/api/admin/sms/${h.data.id}/ignore`, { reason: 'x' })).status, 409);
  // Ignore an unmatched one
  const junk = await hook({ sender: 'bKash', message: bkashSms('JUNK000001', 50) });
  assert.equal((await accountant.post(`/api/admin/sms/${junk.data.id}/ignore`, { reason: 'Sample: personal transfer, not a booking' })).data.sms.status, 'ignored');
});

test('SMS settings: secrets never leak, rotate replaces the token, only authorised roles edit', async () => {
  const s = await owner.get('/api/admin/sms-settings');
  assert.equal(s.data.token.configured, true); assert.match(s.data.webhook_url, /\/api\/sms-webhook$/);
  assert.equal(JSON.stringify(s.data).includes(TOKEN), false);
  assert.equal(JSON.stringify((await owner.get('/api/admin/settings')).data).includes('sms_webhook_token_hash'), false);
  assert.equal((await accountant.patch('/api/admin/sms-settings', { enabled: false })).status, 403);
  assert.equal((await manager.post('/api/admin/sms-settings/rotate-token')).status, 403);
  // The generic settings endpoint cannot change SMS keys.
  await owner.patch('/api/admin/settings', { sms_webhook_token_hash: 'x', sms_auto_match_enabled: false });
  assert.equal((await owner.get('/api/admin/sms-settings')).data.enabled, true);
  const t = await owner.post('/api/admin/sms-settings/rotate-token', { reason: 'Sample rotation' });
  assert.ok(t.data.token.length >= 40);
  assert.equal((await hook({ sender: 'bKash', message: 'x' }, TOKEN)).status, 401, 'old token must stop working');
  const ok = await hook({ sender: 'bKash', message: bkashSms('ROTATED001', 750) }, t.data.token);
  assert.equal(ok.status, 200);
  // Parser test tool (does not store)
  const before = db.get().prepare('SELECT COUNT(*) c FROM received_payments').get().c;
  const tp = await accountant.post('/api/admin/sms-settings/test-parse', { sender: 'bKash', message: bkashSms('PARSE00001', 1800) });
  assert.equal(tp.data.result.ok, true); assert.equal(tp.data.result.amount, 1800); assert.equal(tp.data.result.trx_id, 'PARSE00001');
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM received_payments').get().c, before);
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'sms_webhook_fail:%'`).run();
});

test('received SMS and payment verification records are append-only', () => {
  const r = sms('AFTER00001');
  assert.throws(() => db.get().prepare('DELETE FROM received_payments WHERE id = ?').run(r.id), /append-only/);
  assert.throws(() => db.get().prepare('UPDATE received_payments SET raw_sms = ? WHERE id = ?').run('x', r.id), /immutable/);
  assert.throws(() => db.get().prepare(`UPDATE received_payments SET status = 'unmatched' WHERE id = ?`).run(r.id), /already matched/);
  const p = payment('AFTER00001');
  assert.throws(() => db.get().prepare(`UPDATE payments SET verified_via = 'staff' WHERE id = ?`).run(p.id), /already recorded/);
  assert.throws(() => db.get().prepare(`UPDATE payments SET matched_sms_id = NULL WHERE id = ?`).run(p.id), /already recorded/);
});

test('parser reads Asia/Dhaka time from the SMS when present', () => {
  const parser = require('../src/sms/parser');
  const r = parser.parse('bKash', bkashSms('TIME000001', 750), { fallbackTime: 1 });
  assert.equal(r.received_at, T.time.toEpoch('2026-11-28', 19 * 60 + 5));
  assert.equal(parser.parseTime('28/11/2026 07:05 PM', ['DD/MM/YYYY hh:mm A']), T.time.toEpoch('2026-11-28', 19 * 60 + 5));
  assert.equal(parser.parse('Someone', 'hello').reason, 'unknown_sender');
});
