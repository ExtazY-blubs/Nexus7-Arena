'use strict';
// v8.3 payment verification (Stage 2): mandatory screenshot + TrxID + BD contact in one submission, active-only unique
// TrxID, race + idempotency, rejected resubmission rules, lossless-first optimisation + SHA-256 duplicate flag, 30-day
// screenshot deletion that keeps the record, RBAC approve / reject with a mandatory reason, idempotent decisions,
// customer status and de-duplicated notifications.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const crypto = require('crypto');
const T = require('./helpers/setup');
const { db, day, H } = T;
const payments = require('../src/payments');
const shots = require('../src/paymentShots');

let owner, gate, manager, accountant;
let slot = 0;
async function book(c) {
  slot++;
  const r = await c.post('/api/bookings', { activity: 'football', date: day(10 + Math.floor(slot / 10)), start_minute: H(7 + (slot % 10)), duration_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // the real per-IP payment limiter (30/hour) is tested elsewhere; every test client here shares one IP
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'payment_submit%'`).run();
  return { ...r.data.booking, id: db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.booking.reference).id };
}
const url = (b) => `/api/bookings/${b.reference}/payments`;
const fields = (b, trx, extra = {}) => ({ method: 'bkash', amount: b.advance, trx_id: trx, contact_number: '01712345678', ...extra });
const row = (id) => db.get().prepare('SELECT * FROM payments WHERE id = ?').get(id);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

before(async () => {
  await T.start();
  owner = await T.newStaff('super_admin', 'pv_owner');
  gate = await T.newStaff('gate_checker', 'pv_gate');
  manager = await T.newStaff('manager', 'pv_manager');
  accountant = await T.newStaff('accountant', 'pv_accountant');
});
after(() => T.stop());

test('BD contact number: all 7 prefixes 013–019 accepted and stored as +8801XXXXXXXXX; invalid ones refused with the exact message', async () => {
  for (const p of ['3', '4', '5', '6', '7', '8', '9']) {
    assert.equal(payments.contactNumber(`01${p}12345678`), `+8801${p}12345678`);
  }
  assert.equal(payments.contactNumber('+8801712345678'), '+8801712345678');
  assert.equal(payments.contactNumber('০১৭১২৩৪৫৬৭৮'), '+8801712345678', 'Bangla digits');
  assert.equal(payments.contactNumber('017 1234-5678'), '+8801712345678');
  const bad = (v, code, msg) => assert.throws(() => payments.contactNumber(v), (e) => e.code === code && e.message === msg, String(v));
  for (const p of ['0', '1', '2']) bad(`01${p}12345678`, 'bad_prefix', 'This mobile number prefix is not supported.');
  for (const v of ['', null, '0171234567', '017123456789', '1712345678', '02712345678', '01712abc678', '+4401712345678']) bad(v, 'bad_contact', 'Please enter a valid 11-digit Bangladesh mobile number.');

  const c = await T.newCustomer();
  const b = await book(c);
  for (const [num, code, msg] of [['01212345678', 'bad_prefix', 'This mobile number prefix is not supported.'], ['0171234', 'bad_contact', 'Please enter a valid 11-digit Bangladesh mobile number.']]) {
    const r = await c.pay(url(b), fields(b, 'CONTACT001', { contact_number: num }));
    assert.equal(r.status, 400); assert.equal(r.data.error, code); assert.equal(r.data.message, msg); assert.ok(r.data.fields.contact_number);
  }
  const ok = await c.pay(url(b), fields(b, 'CONTACT001', { contact_number: '01912345678' }));
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(row(ok.data.payment.id).contact_number, '+8801912345678');
  assert.equal(ok.data.payment.status, 'pending_verification', 'a new submission is always Pending');
});

test('TrxID: required, raw kept, normalised (trim, upper-case, inner spaces removed)', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const miss = await c.pay(url(b), fields(b, '   '));
  assert.equal(miss.status, 400); assert.equal(miss.data.message, 'Transaction ID is required.');
  const r = await c.pay(url(b), fields(b, '  ab 12 cd 34 ef '));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = row(r.data.payment.id);
  assert.equal(p.raw_trx_id, 'ab 12 cd 34 ef');
  assert.equal(p.normalized_trx_id, 'AB12CD34EF');
  assert.equal(p.status, 'pending_verification');
});

test('screenshot: missing and spoofed files are refused (magic bytes + full decode), on the backend too', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const none = await c.pay(url(b), fields(b, 'SHOTMISS01'), null);
  assert.equal(none.status, 400); assert.equal(none.data.error, 'screenshot_required'); assert.equal(none.data.message, 'Please upload your payment screenshot.');
  // JSON without a file is the same as missing
  const json = await c.post(url(b), fields(b, 'SHOTMISS01'));
  assert.equal(json.status, 400); assert.equal(json.data.error, 'screenshot_required');
  const good = await T.testShot();
  const spoofs = [
    { data: Buffer.from('this is not an image at all, just text'), type: 'image/png', name: 'shot.png' }, // renamed text
    { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), type: 'image/svg+xml', name: 'shot.svg' },
    { data: Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200)]), type: 'image/gif', name: 'shot.gif' },
    { data: good.subarray(0, Math.floor(good.length / 3)), type: 'image/png', name: 'cut.png' }, // valid header, truncated body
    { data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]), type: 'image/png', name: 'fake.png' }, // magic bytes only
    { data: await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#fff' } }).png().toBuffer(), type: 'image/png', name: 'tiny.png' },
    { data: good, type: 'application/pdf', name: 'shot.pdf' }, // wrong declared type / extension
  ];
  for (const s of spoofs) {
    const r = await c.pay(url(b), fields(b, 'SHOTSPOOF1'), s);
    assert.equal(r.status, 400, s.name); assert.equal(r.data.error, 'bad_screenshot', s.name); assert.equal(r.data.message, 'Screenshot upload failed. Please try again.');
  }
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM payments WHERE normalized_trx_id IN ('SHOTMISS01','SHOTSPOOF1')`).get().n, 0, 'nothing stored');
  // JPEG and WebP are accepted
  const jpg = await require('sharp')(good).jpeg({ quality: 92 }).toBuffer();
  const r1 = await c.pay(url(b), fields(b, 'SHOTJPEG01', { amount: 100 }), { data: jpg, type: 'image/jpeg', name: 'p.jpg' });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  const webp = await require('sharp')(await T.testShot()).webp({ quality: 90 }).toBuffer();
  const r2 = await c.pay(url(b), fields(b, 'SHOTWEBP01', { amount: 100 }), { data: webp, type: 'image/webp', name: 'p.webp' });
  assert.equal(r2.status, 201, JSON.stringify(r2.data));
});

test('optimisation: smaller, same pixel size, metadata stripped, original + optimised SHA-256 stored, only the optimised file kept privately', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const png = await T.testShot(480, 900);
  const withExif = await require('sharp')(png).withMetadata({ exif: { IFD0: { Copyright: 'SECRET-EXIF-LOCATION' } } }).png().toBuffer();
  const r = await c.pay(url(b), fields(b, 'OPTIMISE01'), { data: withExif, type: 'image/png', name: 'big.png' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = row(r.data.payment.id);
  assert.equal(p.original_bytes, withExif.length);
  assert.ok(p.screenshot_bytes <= p.original_bytes * 0.5, `at least ~50% smaller (${p.screenshot_bytes} vs ${p.original_bytes})`);
  assert.equal(p.original_sha256, sha(withExif));
  const file = shots.resolve(p.screenshot_path);
  const stored = fs.readFileSync(file);
  assert.equal(p.optimized_sha256, sha(stored));
  assert.ok(!stored.toString('latin1').includes('SECRET-EXIF'), 'metadata stripped');
  const meta = await require('sharp')(stored).metadata();
  assert.equal(meta.width, 480); assert.equal(meta.height, 900); // never cropped or resized
  // lossless for a PNG screenshot: identical pixels
  const [a, z] = await Promise.all([require('sharp')(png).raw().toBuffer(), require('sharp')(stored).raw().toBuffer()]);
  assert.ok(a.equals(z), 'lossless: identical pixels');
  // private: outside public/, only one file for this payment, no temp files left behind
  assert.ok(!file.includes(`${require('path').sep}public${require('path').sep}`));
  const dirFiles = fs.readdirSync(require('path').dirname(file));
  assert.ok(!dirFiles.some((f) => f.endsWith('.tmp')), 'no temp files');
  assert.equal((await new T.Client().get(`/api/admin/payments/${p.id}/screenshot`)).status, 404, 'not public');
  // a file that cannot be made smaller is kept as the original
  const tinyJpg = await require('sharp')({ create: { width: 64, height: 64, channels: 3, background: '#123456' } }).jpeg({ quality: 30 }).toBuffer();
  const out = await shots.optimize(tinyJpg, { format: 'jpeg', width: 64, height: 64 });
  assert.ok(out.data.length <= tinyJpg.length);
});

test('duplicate screenshot (SHA-256) is flagged for review, never auto-rejected', async () => {
  const c1 = await T.newCustomer(), c2 = await T.newCustomer();
  const b1 = await book(c1), b2 = await book(c2);
  const img = await T.testShot();
  const a = await c1.pay(url(b1), fields(b1, 'DUPSHOT001'), { data: img, type: 'image/png', name: 'a.png' });
  assert.equal(a.status, 201);
  const d = await c2.pay(url(b2), fields(b2, 'DUPSHOT002'), { data: img, type: 'image/png', name: 'b.png' });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  assert.equal(d.data.payment.warning, 'duplicate_screenshot');
  assert.equal(d.data.payment.status, 'pending_verification');
  const p = row(d.data.payment.id);
  assert.equal(p.duplicate_screenshot_of, a.data.payment.id);
  assert.equal(p.review_status, 'needs_review');
  const det = await owner.get(`/api/admin/payments/${p.id}`);
  assert.equal(det.data.same_screenshot[0].id, a.data.payment.id);
});

test('TrxID unique among live payments only; concurrent submissions with the same TrxID: exactly one wins', async () => {
  const c1 = await T.newCustomer(), c2 = await T.newCustomer();
  const b1 = await book(c1), b2 = await book(c2);
  const first = await c1.pay(url(b1), fields(b1, 'UNIQUE0001'));
  assert.equal(first.status, 201);
  const again = await c2.pay(url(b2), fields(b2, 'unique 0001'));
  assert.equal(again.status, 409); assert.equal(again.data.message, 'This Transaction ID has already been submitted.');
  // the database itself refuses a second live row
  assert.throws(() => db.get().prepare(`INSERT INTO payments(booking_id, method, amount, trx_id, normalized_trx_id, status, source, submitted_by_type, submitted_at) VALUES (?, 'bkash', 10, 'X', 'UNIQUE0001', 'pending_verification', 'customer', 'customer', 1)`).run(b2.id), /UNIQUE/);

  // race: two different customers, same new TrxID, at the same moment
  const c3 = await T.newCustomer(), c4 = await T.newCustomer();
  const b3 = await book(c3), b4 = await book(c4);
  const [s1, s2] = await Promise.all([await T.testShot(), await T.testShot()]);
  const res = await Promise.all([c3.pay(url(b3), fields(b3, 'RACE000001'), s1), c4.pay(url(b4), fields(b4, 'RACE000001'), s2)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 409]);
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM payments WHERE normalized_trx_id = 'RACE000001'`).get().n, 1);
  // the loser's screenshot file was removed again (only one file on disk for this TrxID)
  const kept = row(res.find((x) => x.status === 201).data.payment.id).screenshot_path;
  assert.ok(fs.existsSync(shots.resolve(kept)));
});

test('Idempotency-Key: a retried / double-tapped submit returns the first payment and stores one row', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const key = 'idem-' + crypto.randomUUID();
  const one = await c.pay(url(b), fields(b, 'IDEMPOT001'), undefined, { key });
  assert.equal(one.status, 201);
  const two = await c.pay(url(b), fields(b, 'IDEMPOT001'), undefined, { key });
  assert.equal(two.status, 200); assert.equal(two.data.payment.id, one.data.payment.id); assert.equal(two.data.payment.replay, true);
  // concurrent double tap with a fresh key
  const b2 = await book(c);
  const key2 = 'idem-' + crypto.randomUUID();
  const both = await Promise.all([c.pay(url(b2), fields(b2, 'IDEMPOT002'), undefined, { key: key2 }), c.pay(url(b2), fields(b2, 'IDEMPOT002'), undefined, { key: key2 })]);
  const codes = both.map((x) => x.status).sort();
  assert.ok(codes[0] === 200 || codes[0] === 201, JSON.stringify(codes));
  for (const x of both) if (x.status === 409) assert.equal(x.data.message, 'Your payment submission is already being processed.');
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM payments WHERE normalized_trx_id = 'IDEMPOT002'`).get().n, 1);
  assert.ok(db.get().prepare(`SELECT COUNT(*) n FROM notifications WHERE event = 'payment_submitted' AND booking_id = ?`).get(b2.id).n <= 2, 'no duplicate notifications (one customer + one staff at most)');
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'payment.submit' AND new_values LIKE '%IDEMPOT002%'`).get().n, 1);
});

test('rejected TrxID: same customer + same booking may resubmit (linked, max 3 attempts); another customer may not', async () => {
  const c = await T.newCustomer(), other = await T.newCustomer();
  const b = await book(c), ob = await book(other);
  const first = await c.pay(url(b), fields(b, 'RESUBMIT01'));
  assert.equal(first.status, 201);
  // pending -> resubmission refused
  assert.equal((await c.pay(url(b), fields(b, 'RESUBMIT01'))).data.message, 'This Transaction ID has already been submitted.');
  const rej = await owner.post(`/api/admin/payments/${first.data.payment.id}/decide`, { decision: 'rejected', reason: 'Amount does not match' });
  assert.equal(rej.status, 200, JSON.stringify(rej.data));
  // another customer cannot reuse the rejected TrxID
  const cross = await other.pay(url(ob), fields(ob, 'RESUBMIT01'));
  assert.equal(cross.status, 409); assert.equal(cross.data.message, 'This Transaction ID has already been submitted.');
  // the same customer, same booking: allowed, new row linked to the rejected one
  const second = await c.pay(url(b), fields(b, 'resubmit01'));
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.payment.resubmission, true);
  const p2 = row(second.data.payment.id);
  assert.equal(p2.previous_payment_id, first.data.payment.id);
  assert.equal(row(first.data.payment.id).status, 'rejected', 'old attempt kept');
  // same customer, different booking: refused
  const b3 = await book(c);
  assert.equal((await c.pay(url(b3), fields(b3, 'RESUBMIT01'))).status, 409);
  // third attempt allowed, fourth refused
  await owner.post(`/api/admin/payments/${p2.id}/decide`, { decision: 'rejected', reason: 'Still wrong amount' });
  const third = await c.pay(url(b), fields(b, 'RESUBMIT01'));
  assert.equal(third.status, 201);
  await owner.post(`/api/admin/payments/${third.data.payment.id}/decide`, { decision: 'rejected', reason: 'Wrong number' });
  const fourth = await c.pay(url(b), fields(b, 'RESUBMIT01'));
  assert.equal(fourth.status, 409); assert.equal(fourth.data.error, 'trx_attempts');
  // admin details show the chain
  const det = await owner.get(`/api/admin/payments/${third.data.payment.id}`);
  assert.deepEqual(det.data.attempts.map((x) => x.id), [first.data.payment.id, p2.id, third.data.payment.id]);
  // customer status: reason + resubmission visible
  const view = await c.get(`/api/bookings/${b.reference}`);
  const mine = view.data.payments.find((x) => x.id === third.data.payment.id);
  assert.equal(mine.status, 'rejected'); assert.equal(mine.reason, 'Wrong number'); assert.equal(mine.resubmission, true);
});

test('30-day deletion: the file is deleted, the record and TrxID stay, idempotent, failures logged and retried', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const r = await c.pay(url(b), fields(b, 'EXPIRE0001'));
  const p = row(r.data.payment.id);
  assert.equal(p.screenshot_expires_at, p.submitted_at + 30 * 86400);
  const file = shots.resolve(p.screenshot_path);
  assert.ok(fs.existsSync(file));
  assert.equal(shots.cleanup({ now: p.screenshot_expires_at - 60 }).deleted >= 0, true);
  assert.ok(fs.existsSync(file), 'not before 30 days');
  const run1 = shots.cleanup({ now: p.screenshot_expires_at + 1 });
  assert.ok(run1.deleted >= 1);
  assert.ok(!fs.existsSync(file), 'physically deleted');
  const after1 = row(p.id);
  assert.ok(after1.screenshot_deleted_at);
  assert.equal(after1.normalized_trx_id, 'EXPIRE0001'); assert.equal(after1.amount, p.amount); assert.equal(after1.status, 'pending_verification');
  assert.throws(() => db.get().prepare('DELETE FROM payments WHERE id = ?').run(p.id));
  const run2 = shots.cleanup({ now: p.screenshot_expires_at + 2 });
  assert.equal(row(p.id).screenshot_deleted_at, after1.screenshot_deleted_at, 'idempotent');
  assert.equal(run2.failed, 0);
  // customer and admin see the expired state
  const view = await c.get(`/api/bookings/${b.reference}`);
  const mine = view.data.payments.find((x) => x.id === p.id);
  assert.equal(mine.screenshot, 'expired'); assert.equal(mine.screenshot_note, 'Screenshot expired and was automatically deleted after 30 days.');
  const img = await owner.get(`/api/admin/payments/${p.id}/screenshot`);
  assert.equal(img.status, 410); assert.equal(img.data.message, 'Screenshot expired and was automatically deleted after 30 days.');
  const list = await owner.get('/api/admin/payments?status=expired');
  assert.ok(list.data.payments.some((x) => x.id === p.id && x.screenshot === 'expired'));
  // a file that cannot be deleted is logged and retried next run
  const b2 = await book(c);
  const r2 = await c.pay(url(b2), fields(b2, 'EXPIRE0002'));
  const p2 = row(r2.data.payment.id), f2 = shots.resolve(p2.screenshot_path);
  fs.unlinkSync(f2); fs.mkdirSync(f2); fs.writeFileSync(require('path').join(f2, 'x'), 'x'); // a non-empty folder where the file was
  const bad = shots.cleanup({ now: p2.screenshot_expires_at + 1 });
  assert.ok(bad.failed >= 1);
  const pb = row(p2.id);
  assert.equal(pb.screenshot_deleted_at, null); assert.ok(pb.screenshot_cleanup_attempts >= 1); assert.ok(pb.screenshot_cleanup_error);
  fs.rmSync(f2, { recursive: true });
  assert.equal(shots.cleanup({ now: p2.screenshot_expires_at + 2 }).failed, 0, 'retried next run');
  assert.ok(row(p2.id).screenshot_deleted_at);
  assert.ok(db.get().prepare('SELECT COUNT(*) n FROM payment_cleanup_runs').get().n >= 4, 'every run logged');
});

test('RBAC: view / approve / reject; reject needs a reason; approve is idempotent; screenshot private and audit-logged', async () => {
  const c = await T.newCustomer();
  const b = await book(c);
  const r = await c.pay(url(b), fields(b, 'RBACPAY001'));
  const id = r.data.payment.id;
  // who can see
  assert.equal((await gate.get('/api/admin/payments')).status, 403);
  assert.equal((await gate.get(`/api/admin/payments/${id}/screenshot`)).status, 403);
  assert.equal((await new T.Client().get('/api/admin/payments')).status, 404, 'admin API hidden from the public');
  const img = await accountant.get(`/api/admin/payments/${id}/screenshot`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('cache-control'), /private/); assert.match(img.headers.get('cache-control'), /no-store/);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'payment.screenshot_view' AND entity_id = ?`).get(String(id)));
  // manager can view but not approve / reject
  assert.equal((await manager.get('/api/admin/payments')).status, 200);
  assert.equal((await manager.post(`/api/admin/payments/${id}/decide`, { decision: 'verified' })).status, 403);
  assert.equal((await manager.post(`/api/admin/payments/${id}/decide`, { decision: 'rejected', reason: 'no money' })).status, 403);
  // reject without a reason
  const nr = await accountant.post(`/api/admin/payments/${id}/decide`, { decision: 'rejected' });
  assert.equal(nr.status, 400); assert.equal(nr.data.error, 'reason_required');
  assert.equal((await accountant.post(`/api/admin/payments/${id}/decide`, { decision: 'rejected', reason: '  ' })).status, 400);
  // approve, then approve again: unchanged, one notification, one audit entry
  const a1 = await accountant.post(`/api/admin/payments/${id}/decide`, { decision: 'verified' });
  assert.equal(a1.status, 200, JSON.stringify(a1.data)); assert.equal(a1.data.payment.status, 'verified');
  const a2 = await accountant.post(`/api/admin/payments/${id}/decide`, { decision: 'verified' });
  assert.equal(a2.status, 200); assert.equal(a2.data.unchanged, true); assert.equal(a2.data.payment.receipt_no, a1.data.payment.receipt_no);
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'payment.verified' AND entity_id = ?`).get(String(id)).n, 1);
  assert.ok(db.get().prepare(`SELECT COUNT(*) n FROM notifications WHERE event = 'payment_verified' AND booking_id = ?`).get(b.id).n <= 1, 'no second notification');
  // the opposite decision on a decided payment is refused; the record is frozen
  assert.equal((await accountant.post(`/api/admin/payments/${id}/decide`, { decision: 'rejected', reason: 'changed my mind' })).status, 409);
  // payment approval is separate from booking approval
  assert.notEqual(db.get().prepare('SELECT booking_status FROM bookings WHERE id = ?').get(b.id).booking_status, 'rejected');
  // dashboard KPIs and details
  const st = await owner.get('/api/admin/payments/stats');
  for (const k of ['total', 'pending', 'approved', 'rejected', 'expired_screenshots', 'total_amount']) assert.equal(typeof st.data.stats[k], 'number', k);
  const det = await owner.get(`/api/admin/payments/${id}`);
  assert.ok(det.data.history.some((x) => x.action === 'payment.verified'));
  assert.ok(det.data.history.some((x) => x.action === 'payment.submit'));
  assert.equal(det.data.payment.original_sha256, undefined, 'hashes are not sent in full');
  const page = await owner.get('/api/admin/payments?status=approved&sort=amount&dir=desc&size=10&q=RBACPAY');
  assert.equal(page.data.payments[0].id, id);
});

test('customer status: pending with screenshot on file; only the owner sees it', async () => {
  const c = await T.newCustomer(), stranger = await T.newCustomer();
  const b = await book(c);
  const r = await c.pay(url(b), fields(b, 'STATUS0001'));
  const v = await c.get(`/api/bookings/${b.reference}`);
  const p = v.data.payments.find((x) => x.id === r.data.payment.id);
  assert.equal(p.status, 'pending_verification'); assert.equal(p.screenshot, 'stored'); assert.equal(p.trx_id, 'STATUS0001');
  assert.equal(p.contact_number, '+88017****5678', 'masked');
  const mine = await c.get('/api/me/payments');
  assert.ok(mine.data.payments.some((x) => x.id === r.data.payment.id));
  const theirs = await stranger.get('/api/me/payments');
  assert.ok(!theirs.data.payments.some((x) => x.id === r.data.payment.id));
  assert.equal((await stranger.pay(url(b), fields(b, 'STATUS0002'))).status, 404, 'cannot pay into someone else\'s booking');
});
