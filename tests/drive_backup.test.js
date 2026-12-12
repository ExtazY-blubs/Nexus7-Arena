'use strict';
// v8.29 Google Drive backup + restore, tested against a local fake of Google's OAuth and Drive v3 endpoints
// (the real Google account is connected by the venue itself; nothing here talks to Google).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { G, fake } = require('./helpers/fakeGoogle');

let T, admin, driveBackup;
const dbFiles = () => [...G.files.values()].filter((f) => /^nexus7-database-/.test(f.name));
// stored files outside the test's own screenshots (brand files, uploaded photos of this checkout) are mirrored too; the checks look at screenshots
const mirrored = () => [...G.files.values()].filter((f) => f.appProperties && f.appProperties.nx7 === 'file' && f.name.startsWith('/data/payment-screenshots/'));

before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  process.env.NX7_GOOGLE_OAUTH_BASE = process.env.NX7_GOOGLE_DRIVE_BASE = `http://127.0.0.1:${fake.address().port}`;
  T = require('./helpers/setup');
  await T.start();
  admin = await T.newStaff('super_admin', 'drive_owner');
  driveBackup = require('../src/driveBackup');
});
after(() => { T.stop(); fake.close(); });

const shotDir = () => path.join(path.dirname(process.env.DB_PATH), 'payment-screenshots');

test('connecting needs the client ID and secret, and the secret is never sent back', async () => {
  let r = await admin.post('/api/admin/backups/drive/connect', { code: 'good-code' });
  assert.equal(r.status, 409);
  assert.equal((await admin.post('/api/admin/backups/drive/setup', { client_id: 'not-a-client-id' })).status, 400);
  assert.equal((await admin.post('/api/admin/backups/drive/setup', { client_id: '1234-abc.apps.googleusercontent.com' })).status, 200);
  assert.equal(require('../src/settings').get('google_client_id'), '', 'customer "Continue with Google" stays off');
  r = await admin.post('/api/admin/backups/drive/connect', { code: 'good-code' });
  assert.equal(r.data.error, 'gdrive_no_secret');
  assert.equal((await admin.post('/api/admin/backups/drive/setup', { client_secret: 'not a secret!' })).status, 400);
  r = await admin.post('/api/admin/backups/drive/setup', { client_secret: 'GOCSPX-test-secret-123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.client_secret_set, true);
  assert.equal((await admin.post('/api/admin/backups/drive/connect', { code: 'wrong' })).status, 400);
  r = await admin.post('/api/admin/backups/drive/connect', { code: 'good-code' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.connected, true);
  assert.equal(r.data.email, 'venue.owner@example.com');
  for (const u of ['/api/admin/backups/drive', '/api/admin/settings']) {
    const t = JSON.stringify((await admin.get(u)).data);
    assert.ok(!t.includes('GOCSPX-test-secret-123') && !t.includes('rt-1'), u + ' leaks a secret');
  }
  assert.equal([...G.files.values()].filter((f) => f.folder).length, 2, 'one backups folder + its files folder');
});

test('a backup uploads the whole database and mirrors stored files; deleted files leave Drive too', async () => {
  fs.mkdirSync(shotDir(), { recursive: true });
  fs.writeFileSync(path.join(shotDir(), 'SAMPLE-shot-1.png'), Buffer.from('png-one'));
  fs.writeFileSync(path.join(shotDir(), 'SAMPLE-shot-2.png'), Buffer.from('png-two'));
  let r = await admin.post('/api/admin/backups/drive/run', {});
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.last.ok, true);
  assert.equal(dbFiles().length, 1);
  const snap = JSON.parse(zlib.gunzipSync(dbFiles()[0].data).toString());
  assert.equal(snap.format, 'nexus7-backup');
  assert.equal(snap.tables.bookings.rows.length, T.db.get().prepare('SELECT COUNT(*) n FROM bookings').get().n);
  assert.equal(snap.tables.sessions.rows.length, 0, 'sign-in sessions are not backed up');
  assert.ok(!JSON.stringify(snap.tables.settings).includes('rt-1') && !JSON.stringify(snap.tables.settings).includes('GOCSPX'), 'Drive keys are not inside the backup');
  assert.deepEqual(mirrored().map((f) => f.name).sort(), ['/data/payment-screenshots/SAMPLE-shot-1.png', '/data/payment-screenshots/SAMPLE-shot-2.png']);
  // nothing changed → nothing uploaded again
  r = await admin.post('/api/admin/backups/drive/run', {});
  assert.equal(r.data.last.uploaded, 0, 'unchanged files are not uploaded again');
  assert.equal(mirrored().length, 2);
  // a screenshot removed here (30-day privacy deletion) is removed from Drive as well
  fs.unlinkSync(path.join(shotDir(), 'SAMPLE-shot-2.png'));
  r = await admin.post('/api/admin/backups/drive/run', {});
  assert.equal(r.data.last.deleted, 1);
  assert.deepEqual(mirrored().map((f) => f.name), ['/data/payment-screenshots/SAMPLE-shot-1.png']);
});

test('only the newest N database copies are kept', async () => {
  assert.equal((await admin.req('PATCH', '/api/admin/backups/drive', { keep: 3 })).status, 400, 'below 7 is refused');
  require('../src/settings').set('gdrive', { ...require('../src/settings').get('gdrive'), keep: 2 }); // test-only: keep 2
  await new Promise((r) => setTimeout(r, 1100));
  await admin.post('/api/admin/backups/drive/run', {});
  assert.equal(dbFiles().length, 2);
  await admin.req('PATCH', '/api/admin/backups/drive', { keep: 30 });
});

test('the daily run happens once a day after 03:30, and a failure is recorded and retried later', async () => {
  const time = require('../src/time');
  const day = time.businessDate();
  const at = (hhmm) => time.toEpoch(time.addDays(day, 1), hhmm);
  const s = require('../src/settings');
  s.set('gdrive', { ...s.get('gdrive'), last_ok_at: at(120), next_try_at: 0, pending_files: 0 });
  assert.equal(driveBackup.tick(at(200)), null, 'before 03:30 nothing runs');
  const before = dbFiles().length;
  G.failUploads = true;
  const p = driveBackup.tick(at(215));
  assert.ok(p, 'after 03:30 a run starts');
  await p;
  const st = (await admin.get('/api/admin/backups/drive')).data;
  assert.equal(st.last.ok, false);
  assert.match(st.last.error, /503/);
  assert.equal(driveBackup.tick(at(220)), null, 'waits 30 minutes before trying again');
  const alert = T.db.get().prepare(`SELECT COUNT(*) n FROM notifications WHERE title_en = 'Google Drive backup failed'`).get().n;
  assert.ok(alert >= 1, 'staff are told');
  G.failUploads = false;
  await driveBackup.tick(at(250));
  assert.equal(dbFiles().length, before + 1 > 30 ? 30 : before + 1);
  assert.equal(driveBackup.tick(at(300)), null, 'done for the day');
});

test('restore: refused on a database with real data unless confirmed; brings back rows and files; keeps the old copy', async () => {
  const list = await admin.get('/api/admin/backups/drive/list');
  assert.equal(list.status, 200, JSON.stringify(list.data));
  const newest = list.data.backups[0];
  const bookings = JSON.parse(zlib.gunzipSync(G.files.get(newest.id).data).toString()).tables.bookings.rows.length;
  // real data arrives after the backup, and the screenshot disappears from this host
  T.db.get().prepare(`INSERT INTO customers (customer_code, full_name, mobile, created_at) VALUES ('C-LATE-1', 'Late Customer', '01799999999', 1)`).run();
  fs.unlinkSync(path.join(shotDir(), 'SAMPLE-shot-1.png'));
  let r = await admin.post('/api/admin/backups/drive/restore', { file_id: newest.id });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'gdrive_confirm');
  const other = await T.newStaff('manager', 'drive_mgr');
  assert.equal((await other.post('/api/admin/backups/drive/restore', { file_id: newest.id, confirm: 'REPLACE ALL DATA' })).status, 403);
  r = await admin.post('/api/admin/backups/drive/restore', { file_id: newest.id, confirm: 'REPLACE ALL DATA' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.files, 1);
  assert.equal(T.db.get().prepare('SELECT COUNT(*) n FROM bookings').get().n, bookings);
  assert.equal(T.db.get().prepare(`SELECT COUNT(*) n FROM customers WHERE mobile = '01799999999'`).get().n, 0);
  assert.equal(fs.readFileSync(path.join(shotDir(), 'SAMPLE-shot-1.png'), 'utf8'), 'png-one');
  assert.ok(fs.existsSync(path.join(path.dirname(process.env.DB_PATH), 'backups', r.data.previous)), 'the replaced database is kept');
  assert.equal(T.db.get().pragma('integrity_check', { simple: true }), 'ok');
  assert.equal(driveBackup.status().connected, true, 'still connected to Drive after the restore');
  assert.equal((await admin.get('/api/admin/backups/drive')).status, 401, 'sessions were not restored: sign in again');
});

test('offline restore from a downloaded file', async () => {
  const f = dbFiles().sort((a, b) => (a.name < b.name ? 1 : -1))[0];
  const tmp = path.join(path.dirname(process.env.DB_PATH), 'download.json.gz');
  fs.writeFileSync(tmp, f.data);
  const out = driveBackup.restoreFromFile(tmp);
  assert.ok(out.rows > 0);
  assert.equal(T.db.get().pragma('integrity_check', { simple: true }), 'ok');
  assert.throws(() => { fs.writeFileSync(tmp, zlib.gzipSync('{"format":"other"}')); driveBackup.restoreFromFile(tmp); }, /not a Nexus7 Arena backup/);
});

test('a revoked Google connection is reported plainly', async () => {
  G.revoked.add('rt-1');
  driveBackup._reset();
  await assert.rejects(driveBackup.backupNow(), /Connect Google Drive again/);
});
