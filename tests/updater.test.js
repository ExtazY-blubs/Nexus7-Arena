'use strict';
// v8.3.1 automatic updates from GitHub: a folder that came from a zip is connected once (program files only, never the
// release zips in versions/), data/ and .env are never touched, repeating is a no-op, a new commit is installed,
// program files changed on the PC block the update, and only the Super Admin can update or switch auto-update.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('./helpers/setup');

const base = path.join(T.dir, 'upd');
const src = path.join(base, 'source');
const site = path.join(base, 'site');
const g = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main', ...a], { cwd, stdio: 'pipe' }).toString().trim();
const put = (root, f, body) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), body); };
const pkg = (v) => JSON.stringify({ name: 'nexus7-arena', version: v });
let updater, owner, gate, manager;

before(async () => {
  await T.start();
  owner = await T.newStaff('super_admin', 'up_owner');
  gate = await T.newStaff('gate_checker', 'up_gate');
  manager = await T.newStaff('manager', 'up_manager');
  fs.mkdirSync(src, { recursive: true });
  g(src, 'init', '-q');
  g(src, 'config', 'uploadpack.allowFilter', 'true');
  put(src, 'package.json', pkg('1.0.0'));
  put(src, 'src/app.js', 'console.log(1)\n');
  put(src, 'versions/nexus7-v1.0.zip', 'big release zip');
  put(src, '.gitignore', 'data/\n.env\n');
  g(src, 'add', '-A'); g(src, 'commit', '-qm', 'v1.0.0');
  // the site folder as unzipped from an older release: program files + the owner's own data
  put(site, 'package.json', pkg('0.9.0'));
  put(site, 'src/app.js', 'console.log(0)\n');
  put(site, 'data/nexus7.db', 'REAL BOOKINGS');
  put(site, '.env', 'SECRET=keep-me');
  process.env.UPDATE_REPO = 'file://' + src;
  updater = require('../src/updater');
});
after(() => { delete process.env.UPDATE_REPO; T.stop(); });

test('first update connects a zip folder: program files installed, versions/ skipped, data/ and .env untouched', async () => {
  const st = await updater.status({ root: site, offline: true });
  assert.equal(st.connected, false);
  assert.equal(st.available, true);
  const r = await updater.apply({ root: site, restart: false });
  assert.equal(r.updated, true);
  assert.equal(r.from_version, '0.9.0');
  assert.equal(r.to_version, '1.0.0');
  assert.equal(r.restart, 'manual');
  assert.equal(fs.readFileSync(path.join(site, 'src/app.js'), 'utf8'), 'console.log(1)\n');
  assert.equal(fs.existsSync(path.join(site, 'versions')), false, 'release zips are never downloaded');
  assert.equal(fs.readFileSync(path.join(site, 'data/nexus7.db'), 'utf8'), 'REAL BOOKINGS');
  assert.equal(fs.readFileSync(path.join(site, '.env'), 'utf8'), 'SECRET=keep-me');
  assert.equal(updater.isConnected(site), true);
});

test('repeating is safe: already up to date, nothing changes', async () => {
  const st = await updater.status({ root: site, offline: true });
  assert.equal(st.available, false);
  const r = await updater.apply({ root: site, restart: false });
  assert.equal(r.updated, false);
  assert.ok(r.log.includes('Already up to date'));
});

test('a new version on GitHub is detected and installed; data still untouched', async () => {
  put(src, 'package.json', pkg('1.1.0'));
  put(src, 'src/new.js', 'module.exports = 2;\n');
  g(src, 'add', '-A'); g(src, 'commit', '-qm', 'v1.1.0');
  const st = await updater.status({ root: site, offline: true });
  assert.equal(st.available, true);
  assert.equal(st.latest, g(src, 'rev-parse', 'HEAD'));
  const r = await updater.apply({ root: site, restart: false });
  assert.equal(r.updated, true);
  assert.equal(r.to_version, '1.1.0');
  assert.ok(fs.existsSync(path.join(site, 'src/new.js')));
  assert.equal(fs.readFileSync(path.join(site, 'data/nexus7.db'), 'utf8'), 'REAL BOOKINGS');
  assert.equal(fs.existsSync(path.join(site, 'versions')), false);
});

test('program files edited on this PC block the update instead of being overwritten', async () => {
  put(src, 'package.json', pkg('1.2.0'));
  g(src, 'commit', '-qam', 'v1.2.0');
  put(site, 'src/app.js', 'console.log("my own change")\n');
  await assert.rejects(updater.apply({ root: site, restart: false }), (e) => {
    assert.match(e.message, /changed on this computer/);
    assert.match(e.message, /src\/app\.js/);
    assert.equal(e.result.updated, false);
    return true;
  });
  assert.equal(fs.readFileSync(path.join(site, 'src/app.js'), 'utf8'), 'console.log("my own change")\n');
  const last = require('../src/settings').get('update_last');
  assert.equal(last.ok, false);
});

test('v8.4.1 package-lock.json rewritten by npm on this PC never blocks an update; new packages are installed', async () => {
  g(site, 'checkout', '-q', '--', 'src/app.js'); // undo the previous test's own edit
  const lock = (n) => JSON.stringify({ name: 'nexus7-arena', version: n, lockfileVersion: 3, requires: true, packages: { '': { name: 'nexus7-arena', version: n } } });
  put(src, 'package.json', pkg('1.3.0')); put(src, 'package-lock.json', lock('1.3.0'));
  g(src, 'add', '-A'); g(src, 'commit', '-qm', 'v1.3.0');
  assert.equal((await updater.apply({ root: site, restart: false })).to_version, '1.3.0');
  put(site, 'package-lock.json', lock('1.3.0') + '\n  '); // what "npm install" on Windows does to the lock file
  put(src, 'package.json', pkg('1.4.0')); put(src, 'package-lock.json', lock('1.4.0'));
  g(src, 'add', '-A'); g(src, 'commit', '-qm', 'v1.4.0');
  const r = await updater.apply({ root: site, restart: false });
  assert.equal(r.updated, true); assert.equal(r.to_version, '1.4.0');
  assert.equal(r.packages, true, 'the published lock file changed: packages installed');
  assert.equal(fs.readFileSync(path.join(site, 'data/nexus7.db'), 'utf8'), 'REAL BOOKINGS');
});

test('restart request: written by the command-line updater, honoured only by a supervised server', () => {
  const f = path.join(path.dirname(require('../src/config').dbPath), 'restart-requested');
  updater.requestRestart();
  assert.ok(fs.existsSync(f));
  delete process.env.NX7_SUPERVISED;
  assert.equal(updater.checkRestart(), false, 'a hand-started server does not exit');
  assert.ok(fs.existsSync(f));
  fs.unlinkSync(f);
});

test('admin: Super Admin sees status and switches auto-update; gate checker and manager are refused', async () => {
  assert.equal((await gate.get('/api/admin/system/update')).status, 403);
  assert.equal((await manager.get('/api/admin/system/update')).status, 403);
  assert.equal((await manager.post('/api/admin/system/update', { auto: false })).status, 403);
  const off = await owner.post('/api/admin/system/update', { auto: false });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal(off.data.auto, false);
  assert.equal(require('../src/settings').get('auto_update'), false);
  assert.equal(await updater.auto(), null, 'switched off: the nightly run does nothing');
  const on = await owner.post('/api/admin/system/update', { auto: true });
  assert.equal(on.data.auto, true);
  const audit = T.db.get().prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'system.auto_update'`).get();
  assert.equal(audit.n, 2);
});

test('automatic updates: checked every hour (first 5 minutes after start), never on a hand-started server', async () => {
  assert.equal(updater.EVERY_H(), 1);
  process.env.UPDATE_EVERY_HOURS = '99'; assert.equal(updater.EVERY_H(), 24); delete process.env.UPDATE_EVERY_HOURS;
  delete process.env.NX7_SUPERVISED;
  const t0 = Date.now();
  assert.equal(updater.autoTick(t0), false, 'not within the first 5 minutes');
  assert.equal(updater.autoTick(t0 + 6 * 60 * 1000), true);
  assert.equal(updater.autoTick(t0 + 50 * 60 * 1000), false, 'not again within the hour');
  assert.equal(updater.autoTick(t0 + 6 * 60 * 1000 + 2 * 60 * 60 * 1000), true);
  assert.equal(await updater.auto(), null, 'unsupervised: does nothing');
});

test('v8.4.1 every Windows launcher runs the server under the restart loop, so automatic updates can install', () => {
  const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
  const bat = fs.readFileSync(path.join(root, 'start-windows.bat'), 'utf8');
  assert.match(bat, /set NX7_SUPERVISED=1\r?\n:loop\r?\nnode server\.js[\s\S]*goto loop/);
  const online = fs.readFileSync(path.join(root, 'scripts/online.js'), 'utf8');
  assert.match(online, /NX7_SUPERVISED: '1'/);
  assert.match(online, /setTimeout\(\(\) => \{ if \(!stopping\) startServer\(publicUrl\); \}, 3000\)/, 'restarts the server after an update');
  for (const f of ['scripts/autostart.js', 'scripts/laptop-server.js']) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /NX7_SUPERVISED=1/, f);
});

test('v8.4.1 the offline cache is named after the installed version, so an update reaches every browser', async () => {
  const v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
  const r = await new T.Client().req('GET', '/sw.js');
  assert.equal(r.status, 200);
  assert.match(String(r.headers.get('content-type')), /javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.ok(String(r.data).includes(`const VERSION = 'nx7-shell-${v}';`), 'cache name follows package.json');
});

test('v8.4.1 scripts, styles and pages are re-checked on every visit, so an update shows at once (images keep caching)', async () => {
  const c = new T.Client();
  for (const u of ['/assets/js/app.js', '/assets/css/app.css', '/']) {
    const r = await c.req('GET', u, undefined, { 'accept-encoding': 'br' });
    assert.equal(r.status, 200, u); assert.equal(r.headers.get('cache-control'), 'no-cache', u);
  }
  assert.ok(require('../src/staticCompress').REVALIDATE.includes('.js'));
});
