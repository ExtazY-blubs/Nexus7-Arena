'use strict';
// v8.4 bKash TrxID (exactly 10 characters) + the in-app screenshot verification agent.
// API tests use the mock OCR engine from tests/helpers/setup.js (each screenshot "reads" as the text registered for it);
// one test at the end runs the real tesseract.js engine on generated SAMPLE screenshots (light and dark mode).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;
const agent = require('../src/paymentVerificationAgent');

const LEN = 'bKash Transaction ID must be exactly 10 characters.';
const MISMATCH = 'Transaction ID mismatch: The TrxID in your screenshot does not match the TrxID you entered.';
const UNREADABLE = 'Could not verify TrxID from the screenshot. Please upload a clear, uncropped bKash screenshot.';
let cust, owner, slot = 0;
const clear = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'payment_submit%' OR bucket LIKE 'booking_create%'`).run();
async function book() {
  clear(); slot++;
  const r = await cust.post('/api/bookings', { activity: 'football', date: day(4 + Math.floor(slot / 8)), start_minute: H(8 + (slot % 8)), duration_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.booking;
}
const url = (b) => `/api/bookings/${b.reference}/payments`;
const fields = (b, trx) => ({ method: 'bkash', amount: b.advance, trx_id: trx, contact_number: '01712345678' });
const rows = (b) => db.get().prepare('SELECT COUNT(*) n FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = ?').get(b.reference).n;

before(async () => {
  await T.start();
  cust = await T.newCustomer();
  owner = await T.newStaff('super_admin', 'agent_owner');
});
after(() => T.stop());

test('bKash TrxID: 9 / 11 characters and special characters are refused with the exact message; nothing stored', async () => {
  const b = await book();
  for (const bad of ['AB1234567', 'AB123456789', 'AB12-45678', 'AB12#45678', 'AB12_45678', 'ট্রানজেকশন১']) {
    const r = await cust.pay(url(b), fields(b, bad));
    assert.equal(r.status, 400, bad); assert.equal(r.data.error, 'bkash_trx_len', bad);
    assert.equal(r.data.message, LEN, bad); assert.equal(r.data.fields.trx_id, LEN, bad);
  }
  assert.equal(rows(b), 0);
  const ok = await cust.pay(url(b), fields(b, ' ab12 cd34ef ')); // spaces removed, upper-cased -> exactly 10
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
});

test('agent mismatch: 422 with the exact message and NO payment row', async () => {
  const b = await book();
  const r = await cust.pay(url(b), fields(b, 'AGNTMIS001'), undefined, { ocr: 'bKash\nPayment Successful\nTrxID AGNTMIS999\nAmount Tk 500.00' });
  assert.equal(r.status, 422); assert.equal(r.data.error, 'trx_mismatch'); assert.equal(r.data.message, MISMATCH);
  assert.equal(rows(b), 0, 'zero rows');
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM payments WHERE normalized_trx_id = 'AGNTMIS001'`).get().n, 0);
});

test('agent unreadable: 422 with the exact message and NO payment row', async () => {
  const b = await book();
  const before = T.ocr.calls;
  const r = await cust.pay(url(b), fields(b, 'AGNTUNR001'), undefined, { ocr: '' });
  assert.equal(r.status, 422); assert.equal(r.data.error, 'trx_unreadable'); assert.equal(r.data.message, UNREADABLE);
  assert.equal(T.ocr.calls - before, 2, 'pass 2 (threshold) runs only because pass 1 failed');
  assert.equal(rows(b), 0, 'zero rows');
});

test('agent match: payment stored Pending with agent_verified, extracted TrxID and time stamped; never auto-approved', async () => {
  const b = await book();
  const before = T.ocr.calls;
  const r = await cust.pay(url(b), fields(b, 'AGNTOK0001'), undefined, { ocr: 'Payment Successful\nTransaction ID\nAGNTOKOOO1\nAmount Tk 500.00' }); // O/0 confusion folded
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(T.ocr.calls - before, 1, 'one pass when pass 1 matches');
  const p = db.get().prepare('SELECT * FROM payments WHERE id = ?').get(r.data.payment.id);
  assert.equal(p.agent_verified, 1); assert.equal(p.agent_extracted_trx_id, 'AGNTOKOOO1'); assert.ok(p.agent_verified_at > 0);
  assert.equal(p.status, 'pending_verification', 'staff still verify');
  assert.equal(db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(p.booking_id).booking_status, 'pending');
  const det = await owner.get(`/api/admin/payments/${p.id}`);
  assert.equal(det.status, 200); assert.equal(det.data.payment.agent_verified, 1);
  assert.throws(() => db.get().prepare('UPDATE payments SET agent_verified = 0 WHERE id = ?').run(p.id), /recorded once/);
});

test('OCR engine failure: accepted for manual review, agent_verified stays 0', async () => {
  const b = await book();
  agent.setEngine({ async recognize() { throw new Error('engine down'); } });
  try {
    const r = await cust.pay(url(b), fields(b, 'AGNTDWN001'));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const p = db.get().prepare('SELECT * FROM payments WHERE id = ?').get(r.data.payment.id);
    assert.equal(p.agent_verified, 0); assert.equal(p.agent_verified_at, null);
  } finally { agent.setEngine(T.ocr.engine); }
});

test('extraction: label first (TrxID / Trx ID / Transaction ID / Bangla), then standalone 10-char tokens', () => {
  assert.deepEqual([...agent.extract('Trx ID: BGT4K9XZ2Q').candidates], ['BGT4K9XZ2Q']);
  assert.deepEqual([...agent.extract('Transaction ID\nBGT4K9XZ2Q').candidates], ['BGT4K9XZ2Q']);
  assert.deepEqual([...agent.extract('ট্রানজেকশন আইডি BGT4K9XZ2Q').candidates], ['BGT4K9XZ2Q']);
  const mixed = agent.extract('Ref 9XZ2QBGT4K\nTrxID: BGT4K9XZ2Q\nTo 01712345678');
  assert.equal(mixed.candidates[0], 'BGT4K9XZ2Q'); assert.equal(mixed.labelled, 1);
  assert.deepEqual([...agent.extract('Payment Successful 01712345678 SUCCESSFUL').candidates], [], 'no phone numbers or plain words');
  assert.equal(agent.decide('TrxID BGT4K9XZ2O', 'BGT4K9XZ20').status, 'match');
  assert.equal(agent.decide('TrxID BGT4K9XZ2Q', 'BGT4K9XZ2R').status, 'mismatch');
  assert.equal(agent.decide('blurry', 'BGT4K9XZ2Q').status, 'unreadable');
});

test('real engine (tesseract.js, offline): light and dark SAMPLE screenshots are read; preprocessing upscales and orients', async () => {
  const sharp = require('sharp');
  const shot = (dark, id) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="${dark ? '#1b1b1f' : '#fff'}"/><rect width="360" height="90" fill="#E2136E"/><text x="20" y="55" font-family="DejaVu Sans" font-size="26" fill="#fff">SAMPLE</text><text x="20" y="260" font-family="DejaVu Sans" font-size="14" fill="${dark ? '#aaa' : '#666'}">Transaction ID</text><text x="20" y="285" font-family="DejaVu Sans" font-size="18" fill="${dark ? '#eee' : '#222'}">${id}</text></svg>`)).png().toBuffer();
  const pre = await agent.preprocess(await shot(true, 'BGT4K9XZ2Q'));
  const m = await sharp(pre.pass1).metadata();
  assert.ok(m.width >= agent.MIN_WIDTH, 'upscaled to >= 1400 px');
  assert.ok((await sharp(pre.pass1).stats()).channels[0].mean >= 128, 'dark screenshot inverted');
  agent.setEngine(null);
  try {
    assert.equal((await agent.verify(await shot(false, 'BGT4K9XZ2Q'), 'BGT4K9XZ2Q')).status, 'match');
    assert.equal((await agent.verify(await shot(true, 'CQX8H2M4TA'), 'CQX8H2M4TA')).status, 'match');
    assert.equal((await agent.verify(await shot(false, 'BGT4K9XZ2Q'), 'BGT4K9XZ2R')).status, 'mismatch');
  } finally { await agent.terminate(); agent.setEngine(T.ocr.engine); }
});
