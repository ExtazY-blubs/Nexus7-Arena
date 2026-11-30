'use strict';
// v5.7.3: laptop-as-server setup (preview) and the off-PC second backup copy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

test('laptop server setup: power, start-at-power-on task and address checks (preview)', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'laptop-server.js'), 'on', '--dry-run'],
    { env: { ...process.env, NX7_ENV_FILE: '/nonexistent', PUBLIC_BASE_URL: '' }, encoding: 'utf8' });
  assert.match(out, /powercfg \/change standby-timeout-ac 0/);
  assert.match(out, /powercfg \/change hibernate-timeout-ac 0/);
  assert.match(out, /LIDACTION 0/);
  assert.match(out, /schtasks \/Create \/TN "Nexus7 Arena" .*\/SC ONSTART \/RU SYSTEM/);
  assert.match(out, /PUBLIC_BASE_URL is not your https domain yet/);
  assert.match(out, /service install/);
});

test('every backup can also be copied to a second folder, keeping the same number of copies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-bk-'));
  const env = { ...process.env, NX7_ENV_FILE: '/nonexistent', DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'main'),
    BACKUP_COPY_DIR: path.join(dir, 'drive'), BACKUP_KEEP: '2', SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' };
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'migrate.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 3; i++) {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'backup.js')], { env, encoding: 'utf8' });
    assert.match(out, /Second copy:/);
    execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},1100)']); // backup names are per second
  }
  const main = fs.readdirSync(path.join(dir, 'main')).sort(), drive = fs.readdirSync(path.join(dir, 'drive')).sort();
  assert.equal(main.length, 2); assert.deepEqual(drive, main);
});
