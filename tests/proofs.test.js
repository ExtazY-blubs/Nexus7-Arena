'use strict';
// v8.2: optional payment screenshot next to the TrxID. Only the payer can attach it, only while the payment waits for
// verification, max 3, stored privately (re-encoded, EXIF stripped), append-only, staff need payments.view to see it,
// and it never verifies the payment by itself.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day, H } = T;

let base, owner, gate;
const png = () => require('sharp')({ create: { width: 400, height: 800, channels: 3, background: '#2E7D32' } })
  .withMetadata({ exif: { IFD0: { Copyright: 'SAMPLE-EXIF' } } }).jpeg().toBuffer();
async function upload(c, url, buf, type = 'image/jpeg') {
  if (!c.jar.nx7_csrf) await c.get('/api/csrf');
  const res = await fetch(base + url, { method: 'POST', body: buf, headers: { cookie: c.cookieHeader(), 'content-type': type, 'x-csrf-token': decodeURIComponent(c.jar.nx7_csrf) } });
  return { status: res.status, data: await res.json().catch(() => null) };
}
async function bookAndPay(c, trx) {
  const r = await c.post('/api/bookings', { activity: 'football', date: day(8), start_minute: H(7 + Math.floor(Math.random() * 10)), duration_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = r.data.booking;
  const p = await c.post(`/api/bookings/${b.reference}/payments`, { method: 'bkash', amount: b.advance, trx_id: trx, sender_number: '01712345678' });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.ok(p.data.payment.id);
  assert.equal(p.data.payment.screenshots, 0);
  return { b, p: p.data.payment };
}

before(async () => {
  base = await T.start();
  owner = await T.newStaff('super_admin', 'proof_owner');
  gate = await T.newStaff('gate_checker', 'proof_gate');
});
after(() => T.stop());

test('payment screenshot: owner attaches, staff view, never verifies, private and append-only', async () => {
  const c = await T.newCustomer();
  const { b, p } = await bookAndPay(c, 'SHOT000001');
  const url = `/api/bookings/${b.reference}/payments/${p.id}/screenshot`;

  // another customer cannot attach to it
  const other = await T.newCustomer();
  assert.equal((await upload(other, url, await png())).status, 404);
  // not an image
  assert.equal((await upload(c, url, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml')).status, 400);
  assert.equal((await upload(c, url, Buffer.from('hello'), 'text/plain')).status, 400);

  const ok = await upload(c, url, await png());
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.screenshots, 1);
  const row = db.get().prepare('SELECT * FROM payment_proofs WHERE payment_id = ?').get(p.id);
  assert.equal(row.mime, 'image/webp');
  assert.ok(!row.data.toString('latin1').includes('SAMPLE-EXIF'), 'metadata stripped');

  // still waiting for staff: a screenshot never verifies a payment
  assert.equal(db.get().prepare('SELECT status FROM payments WHERE id = ?').get(p.id).status, 'pending_verification');
  const view = await c.get(`/api/bookings/${b.reference}`);
  assert.equal(view.data.payments[0].screenshots, 1);

  // max 3
  await upload(c, url, await png()); await upload(c, url, await png());
  assert.equal((await upload(c, url, await png())).status, 409);

  // staff with payments.view can list and open it; gate checker (no payments.view) cannot
  const list = await owner.get('/api/admin/payments?status=pending_verification');
  assert.equal(list.data.payments.find((x) => x.id === p.id).screenshots, 3);
  const meta = await owner.get(`/api/admin/payments/${p.id}/screenshots`);
  assert.equal(meta.data.screenshots.length, 3);
  const img = await owner.get(`/api/admin/payments/${p.id}/screenshots/${meta.data.screenshots[0].id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/webp');
  assert.match(img.headers.get('cache-control'), /no-store/);
  assert.equal((await gate.get(`/api/admin/payments/${p.id}/screenshots`)).status, 403);
  // not served from the public site
  assert.equal((await new T.Client().get(`/api/admin/payments/${p.id}/screenshots/${meta.data.screenshots[0].id}`)).status, 404);

  // append-only
  assert.throws(() => db.get().prepare('DELETE FROM payment_proofs WHERE payment_id = ?').run(p.id), /append-only/);
  assert.throws(() => db.get().prepare('UPDATE payment_proofs SET bytes = 1 WHERE payment_id = ?').run(p.id), /append-only/);
});

test('payment screenshot: closed once staff decided the payment', async () => {
  const c = await T.newCustomer();
  const { b, p } = await bookAndPay(c, 'SHOT000002');
  const d = await owner.post(`/api/admin/payments/${p.id}/decide`, { decision: 'verified' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal((await upload(c, `/api/bookings/${b.reference}/payments/${p.id}/screenshot`, await png())).status, 409);
});
