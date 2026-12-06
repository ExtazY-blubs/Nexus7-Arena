'use strict';
// v8.18 Live Facility Snapshots: public list (newest first, dd/mm/yy), magic-byte upload check, RBAC, physical delete.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('./helpers/setup');
const { db, Client, newStaff, testShot } = T;
const media = require('../src/media');

let base, admin, staffUser;
before(async () => { base = await T.start(); admin = await newStaff('super_admin', 'lp_owner'); staffUser = await newStaff('staff'); });
after(() => T.stop());

const send = (c, method, url, body, headers = {}) => fetch(base + url, { method, headers: { cookie: c.cookieHeader(), 'x-csrf-token': decodeURIComponent(c.jar.nx7_csrf), 'content-type': 'application/octet-stream', ...headers }, body })
  .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
const upload = (c, buf, tag = 'general', en = '', bn = '') => send(c, 'POST', '/api/admin/live-photos', buf, { 'x-facility-tag': tag, 'x-caption-en': encodeURIComponent(en), 'x-caption-bn': encodeURIComponent(bn) });
const filesOf = (p) => JSON.parse(db.get().prepare('SELECT sizes FROM live_facility_photos WHERE id = ?').get(p.id).sizes).map((w) => path.join(media.UPLOAD_DIR, `${path.basename(p.image_path)}-${w}.webp`));

test('upload accepts only real JPG / PNG / WEBP (magic bytes), compresses to WebP', async () => {
  const fake = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(400, 1)]);
  assert.equal((await upload(admin, fake)).status, 400, 'GIF refused');
  const named = Buffer.concat([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), Buffer.alloc(200, 32)]);
  assert.equal((await upload(admin, named)).status, 400, 'SVG / text refused even if called .jpg');
  const sharp = require('sharp');
  const jpg = await sharp(await testShot(800, 600)).jpeg().toBuffer();
  const webp = await sharp(await testShot(640, 480)).webp().toBuffer();
  const r1 = await upload(admin, await testShot(900, 600), 'football', 'SAMPLE: Turf lights on', 'SAMPLE: টার্ফে আলো');
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  assert.equal((await upload(admin, jpg, 'cricket')).status, 201);
  assert.equal((await upload(admin, webp)).status, 201);
  assert.equal((await upload(admin, jpg, 'no-such-place')).status, 400, 'unknown facility tag');
  for (const f of filesOf(r1.data.photo)) assert.ok(fs.existsSync(f) && fs.readFileSync(f).slice(8, 12).toString() === 'WEBP', f);
});

test('public list: active only, newest first, dd/mm/yy dates, no login needed', async () => {
  const d = db.get();
  const ids = d.prepare('SELECT id FROM live_facility_photos ORDER BY id').all().map((x) => x.id);
  const now = Math.floor(Date.now() / 1000);
  ids.forEach((id, i) => d.prepare('UPDATE live_facility_photos SET created_at = ?, sort_order = 0 WHERE id = ?').run(now - (ids.length - i) * 3600, id)); // SAMPLE: spread over hours
  const r = await new Client().get('/api/live-photos');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.photos.map((p) => p.id), [...ids].reverse(), 'newest first');
  for (const p of r.data.photos) {
    assert.match(p.date_label, /^\d{2}\/\d{2}\/\d{2}$/);
    assert.equal(p.date_label, T.time.fmtDate(p.created_at));
    assert.match(p.url, /^\/images\/uploads\/live-.+\.webp$/);
  }
  assert.equal(r.data.photos[r.data.photos.length - 1].caption_bn, 'SAMPLE: টার্ফে আলো');
  // hide one -> gone from the public list
  assert.equal((await admin.patch(`/api/admin/live-photos/${ids[0]}`, { is_active: false })).status, 200);
  assert.ok(!(await new Client().get('/api/live-photos')).data.photos.some((p) => p.id === ids[0]));
  // reorder: move the oldest visible one up to the top
  await admin.patch(`/api/admin/live-photos/${ids[0]}`, { is_active: true });
  await admin.patch(`/api/admin/live-photos/${ids[0]}`, { move: 'up' });
  await admin.patch(`/api/admin/live-photos/${ids[0]}`, { move: 'up' });
  assert.equal((await new Client().get('/api/live-photos')).data.photos[0].id, ids[0]);
});

test('RBAC: guests and staff without media.manage cannot upload, edit or delete', async () => {
  const id = db.get().prepare('SELECT id FROM live_facility_photos LIMIT 1').get().id;
  const guest = new Client(); await guest.get('/api/csrf');
  assert.equal((await upload(guest, await testShot())).status, 404, 'admin API hidden from guests');
  assert.equal((await upload(staffUser, await testShot())).status, 403);
  assert.equal((await staffUser.patch(`/api/admin/live-photos/${id}`, { caption_en: 'x' })).status, 403);
  assert.equal((await staffUser.req('DELETE', `/api/admin/live-photos/${id}`)).status, 403);
  assert.ok(db.get().prepare('SELECT 1 FROM live_facility_photos WHERE id = ?').get(id));
});

test('delete removes the image files from disk and the database row; audited', async () => {
  const r = await upload(admin, await testShot(700, 500), 'general', 'SAMPLE: to delete');
  const files = filesOf(r.data.photo);
  assert.ok(files.length && files.every((f) => fs.existsSync(f)));
  const del = await admin.req('DELETE', `/api/admin/live-photos/${r.data.photo.id}`);
  assert.equal(del.status, 200); assert.equal(del.data.removed_files, files.length);
  assert.ok(files.every((f) => !fs.existsSync(f)), 'files physically removed');
  assert.equal(db.get().prepare('SELECT COUNT(*) n FROM live_facility_photos WHERE id = ?').get(r.data.photo.id).n, 0);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'live_photo.delete' AND entity_id = ?`).get(String(r.data.photo.id)));
  assert.equal((await admin.req('DELETE', `/api/admin/live-photos/${r.data.photo.id}`)).status, 404);
  // clean up this test's other uploads
  for (const p of (await admin.get('/api/admin/live-photos')).data.photos) await admin.req('DELETE', `/api/admin/live-photos/${p.id}`);
});
