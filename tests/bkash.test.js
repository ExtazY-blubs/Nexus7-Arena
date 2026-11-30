'use strict';
// bKash merchant payments (v5.2):
//  * the merchant number and "Payment only" rule come from the database and stay editable;
//  * a Send Money SMS to the merchant number is never auto-verified;
//  * the checkout API stays off until keys + a passed live test + an admin switch, and only bKash's own
//    "Completed" answer for our invoice and exact amount creates a verified payment.
// bKash itself is replaced by a local MOCK server here — no real bKash call is made by these tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const T = require('./helpers/setup');
const { db, newCustomer, newStaff, day, H } = T;
const settings = require('../src/settings');
const bkash = require('../src/bkash');

let base, owner, mock, mockUrl;
const calls = [];
const behaviour = { amountOverride: null, status: 'Completed', grantFails: false };
const pays = {}; // paymentID -> body

function startMock() {
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ path: req.url, headers: req.headers, body });
      const send = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      if (req.url.endsWith('/token/grant') || req.url.endsWith('/token/refresh')) {
        if (behaviour.grantFails || req.headers.password !== 'mock-pass') return send({ statusCode: '2001', statusMessage: 'Invalid App Key' });
        return send({ statusCode: '0000', id_token: 'mock-id-token', refresh_token: 'mock-refresh', expires_in: 3600, token_type: 'Bearer' });
      }
      if (req.headers.authorization !== 'mock-id-token' || req.headers['x-app-key'] !== 'mock-app-key') { res.statusCode = 401; return send({ message: 'Unauthorized' }); }
      if (req.url.endsWith('/checkout/create')) {
        const id = 'MOCKPAY' + (Object.keys(pays).length + 1);
        pays[id] = body;
        return send({ statusCode: '0000', statusMessage: 'Successful', paymentID: id, bkashURL: 'https://mock.bkash.invalid/pay?id=' + id, amount: body.amount, merchantInvoiceNumber: body.merchantInvoiceNumber, transactionStatus: 'Initiated' });
      }
      if (req.url.endsWith('/checkout/execute') || req.url.endsWith('/payment/status')) {
        const p = pays[body.paymentID];
        if (!p) return send({ statusCode: '2056', statusMessage: 'Invalid Payment State' });
        return send({ statusCode: '0000', paymentID: body.paymentID, trxID: 'BKM' + body.paymentID.slice(-1) + 'X7Q9Z', transactionStatus: behaviour.status,
          amount: behaviour.amountOverride || p.amount, currency: 'BDT', merchantInvoiceNumber: p.merchantInvoiceNumber, customerMsisdn: '01712345678' });
      }
      res.statusCode = 404; send({});
    });
  }).listen(0, '127.0.0.1');
  return new Promise((r) => mock.once('listening', () => { mockUrl = `http://127.0.0.1:${mock.address().port}`; r(); }));
}
function useKeys(password = 'mock-pass') {
  Object.assign(process.env, { BKASH_MODE: 'mock', BKASH_BASE_URL: mockUrl, BKASH_APP_KEY: 'mock-app-key', BKASH_APP_SECRET: 'mock-secret', BKASH_USERNAME: 'mock-user', BKASH_PASSWORD: password });
  bkash._resetToken();
}
function noKeys() { for (const k of ['BKASH_MODE', 'BKASH_BASE_URL', 'BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD']) delete process.env[k]; bkash._resetToken(); }

let slot = 9;
async function newBooking(c) {
  const r = await c.post('/api/bookings', { activity: 'football', date: day(4), start_minute: H(slot++), duration_minutes: H(1) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.booking;
}

before(async () => {
  base = await T.start();
  await startMock();
  owner = await newStaff('super_admin', 'bk_owner');
});
after(() => { noKeys(); mock.close(); T.stop(); });

test('bKash is the final merchant number 01989388088, Payment only, and it stays editable', async () => {
  // v5.3: the SMS bot is off after upgrading (bKash checkout and staff TrxID checks remain).
  assert.equal(settings.get('sms_auto_match_enabled'), false);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE entity_id = 'sms_auto_match_enabled' AND reason LIKE '%turned off%'`).get());
  const m = db.get().prepare(`SELECT * FROM payment_methods WHERE code = 'bkash'`).get();
  assert.equal(m.receiving_number, '01989388088');
  assert.equal(m.account_type, 'merchant');
  assert.equal(m.accept_send_money, 0);
  assert.equal(m.enabled, 1);
  assert.match(m.instructions_en, /Payment/); assert.match(m.instructions_en, /Send Money .*not accepted/);

  const pub = (await new T.Client().get('/api/public/info')).data;
  const pm = (pub.payment_methods || []).find((x) => x.code === 'bkash');
  if (pm) { assert.equal(pm.account_type, 'merchant'); assert.equal(pm.accept_send_money, false); assert.equal(pm.checkout, false); }

  // Future changes: number, type, rule and wording are editable (and audited).
  let r = await owner.patch('/api/admin/payment-methods/bkash', { receiving_number: '01631607485', account_type: 'personal', accept_send_money: true, instructions_en: 'Sample wording' });
  assert.equal(r.status, 200);
  const e = db.get().prepare(`SELECT * FROM payment_methods WHERE code = 'bkash'`).get();
  assert.deepEqual([e.receiving_number, e.account_type, e.accept_send_money, e.instructions_en], ['01631607485', 'personal', 1, 'Sample wording']);
  assert.equal((await owner.patch('/api/admin/payment-methods/bkash', { account_type: 'bank' })).status, 400);
  r = await owner.patch('/api/admin/payment-methods/bkash', { receiving_number: '01989388088', account_type: 'merchant', accept_send_money: false, instructions_en: m.instructions_en });
  assert.equal(r.status, 200);
  assert.ok(db.get().prepare(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'payment_method.update' AND entity_id = 'bkash'`).get().c >= 2);
});

test('merchant number: a Send Money SMS is never auto-verified; a merchant Payment SMS is', async () => {
  settings.set('sms_auto_match_enabled', true);
  const match = require('../src/sms/match');
  const c = await newCustomer();
  for (const [kind, text, expect] of [
    ['send_money', (trx, a) => `SAMPLE (test only): You have received Tk ${a}.00 from 01712345678. TrxID ${trx} at 28/11/2026 19:05`, 'pending_verification'],
    ['payment', (trx, a) => `SAMPLE (test only): You have received payment Tk ${a}.00 from 01712345678. TrxID ${trx} at 28/11/2026 19:05`, 'verified'],
  ]) {
    const b = await newBooking(c);
    const trx = kind === 'payment' ? 'MPAY0000A1' : 'SMNY0000A1';
    const sms = match.ingest({ senderId: 'bKash', text: text(trx, b.advance) });
    assert.equal(db.get().prepare('SELECT kind FROM received_payments WHERE id = ?').get(sms.id).kind, kind);
    const r = await c.post(`/api/bookings/${b.reference}/payments`, { method: 'bkash', amount: b.advance, trx_id: trx, sender_number: '01712345678' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const p = db.get().prepare('SELECT * FROM payments WHERE trx_id = ?').get(trx);
    assert.equal(p.status, expect, kind);
    if (kind === 'send_money') { assert.equal(p.review_status, 'needs_review'); assert.match(p.review_reason, /Send Money/); }
  }
  settings.set('sms_auto_match_enabled', false);
});

test('checkout API stays off without keys, without a passed test, and until switched on', async () => {
  noKeys();
  const c = await newCustomer();
  const b = await newBooking(c);
  let r = await c.post(`/api/bookings/${b.reference}/bkash`, { amount: b.advance });
  assert.equal(r.status, 400); assert.equal(r.data.error, 'gateway_off');
  assert.equal((await owner.post('/api/admin/bkash/test')).data.error, 'not_configured');
  assert.equal((await owner.post('/api/admin/bkash/enabled', { enabled: true })).data.error, 'not_configured');

  useKeys('wrong-pass');
  r = await owner.post('/api/admin/bkash/test');
  assert.equal(r.status, 200); assert.equal(r.data.status.tested_ok, false);
  assert.equal((await owner.post('/api/admin/bkash/enabled', { enabled: true })).data.error, 'not_tested');

  useKeys();
  r = await owner.post('/api/admin/bkash/test');
  assert.equal(r.data.status.tested_ok, true);
  assert.equal(r.data.status.ready, false); // still needs the switch
  // Key values never leave the server.
  assert.doesNotMatch(JSON.stringify((await owner.get('/api/admin/bkash')).data), /mock-pass|mock-secret|mock-app-key/);
  const desk = await newStaff('booking_staff', 'bk_desk');
  assert.equal((await desk.post('/api/admin/bkash/enabled', { enabled: true })).status, 403);
  r = await owner.post('/api/admin/bkash/enabled', { enabled: true });
  assert.equal(r.data.status.ready, true);

  // Other keys = the old test no longer counts.
  process.env.BKASH_USERNAME = 'someone-else'; bkash._resetToken();
  assert.equal(bkash.status().ready, false);
  useKeys();
  assert.equal(bkash.status().ready, true);
});

test('checkout: only bKash\'s "Completed" for our invoice and exact amount becomes a verified payment', async () => {
  useKeys();
  settings.set('bkash_api_enabled', true);
  const c = await newCustomer();
  const b = await newBooking(c);
  assert.equal((await c.get(`/api/bookings/${b.reference}`)).data.payment_methods.find((m) => m.code === 'bkash').checkout, true);
  // Another customer cannot start a checkout on this booking.
  assert.equal((await (await newCustomer()).post(`/api/bookings/${b.reference}/bkash`, { amount: b.advance })).status, 404);
  assert.equal((await c.post(`/api/bookings/${b.reference}/bkash`, { amount: b.total + 1 })).data.error, 'over_amount');

  let r = await c.post(`/api/bookings/${b.reference}/bkash`, { amount: b.advance });
  assert.equal(r.status, 201); assert.match(r.data.url, /^https:\/\/mock\.bkash\.invalid\//);
  const create = calls.filter((x) => x.path.endsWith('/checkout/create')).pop();
  assert.equal(create.body.amount, String(b.advance)); assert.equal(create.body.intent, 'sale');
  assert.match(create.body.callbackURL, /\/api\/pay\/bkash\/callback$/);
  const pid = Object.keys(pays).pop();

  // The address bar alone proves nothing: a made-up paymentID records nothing.
  r = await c.get('/api/pay/bkash/callback?paymentID=FAKE123&status=success');
  assert.equal(r.status, 303); assert.match(r.headers.get('location'), /pay=failed/);

  r = await c.get(`/api/pay/bkash/callback?paymentID=${pid}&status=success`);
  assert.equal(r.status, 303); assert.equal(r.headers.get('location'), `/booking.html?ref=${encodeURIComponent(b.reference)}&pay=paid`);
  const p = db.get().prepare('SELECT * FROM payments WHERE gateway_ref = ?').get(pid);
  assert.equal(p.status, 'verified'); assert.equal(p.source, 'gateway'); assert.equal(p.verified_via, 'bkash_api');
  assert.equal(p.amount, b.advance); assert.equal(p.method, 'bkash'); assert.ok(p.receipt_no);
  const bk = db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(b.reference);
  assert.equal(bk.paid_amount, b.advance);
  assert.notEqual(bk.booking_status, 'approved', 'payment verified, but approval is a separate step');
  // Coming back twice does not pay twice.
  r = await c.get(`/api/pay/bkash/callback?paymentID=${pid}&status=success`);
  assert.match(r.headers.get('location'), /pay=paid/);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM payments WHERE gateway_ref = ?').get(pid).c, 1);
  // History stays append-only.
  assert.throws(() => db.get().prepare('DELETE FROM gateway_checkouts').run(), /append-only/);
  assert.throws(() => db.get().prepare(`UPDATE gateway_checkouts SET status = 'created' WHERE gateway_ref = ?`).run(pid), /already finished/);

  // Wrong amount reported by bKash -> no payment.
  const b2 = await newBooking(c);
  await c.post(`/api/bookings/${b2.reference}/bkash`, { amount: b2.advance });
  behaviour.amountOverride = '1.00';
  r = await c.get(`/api/pay/bkash/callback?paymentID=${Object.keys(pays).pop()}&status=success`);
  behaviour.amountOverride = null;
  assert.match(r.headers.get('location'), /pay=failed/);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE reference = ?)').get(b2.reference).c, 0);

  // "success" in the address but bKash says not completed -> no payment.
  const b3 = await newBooking(c);
  await c.post(`/api/bookings/${b3.reference}/bkash`, { amount: b3.advance });
  behaviour.status = 'Initiated';
  r = await c.get(`/api/pay/bkash/callback?paymentID=${Object.keys(pays).pop()}&status=success`);
  behaviour.status = 'Completed';
  assert.match(r.headers.get('location'), /pay=failed/);

  // Customer cancels on bKash's page.
  const b4 = await newBooking(c);
  await c.post(`/api/bookings/${b4.reference}/bkash`, { amount: b4.advance });
  r = await c.get(`/api/pay/bkash/callback?paymentID=${Object.keys(pays).pop()}&status=cancel`);
  assert.match(r.headers.get('location'), /pay=cancelled/);

  const list = (await owner.get('/api/admin/bkash')).data.checkouts;
  assert.deepEqual(new Set(list.map((x) => x.status)), new Set(['completed', 'error', 'failed', 'cancelled']));
  settings.set('bkash_api_enabled', false);
});
