#!/usr/bin/env node
'use strict';
// Consistent online backup of the SQLite file (safe while the server is running).
// Usage: node scripts/backup.js        -> writes backups/nexus7-YYYYMMDD-HHMMSS.db and prunes old ones
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('../src/config');
const time = require('../src/time');

function stamp() {
  const now = Math.floor(Date.now() / 1000);
  const p = time.parts(now);
  return `${p.ymd}-${time.pad(p.hh)}${time.pad(p.mm)}${time.pad(now % 60)}`;
}

function run({ dbPath = config.dbPath, dir = config.backupDir, keep = config.backupKeep } = {}) {
  if (!fs.existsSync(dbPath)) throw new Error(`Database not found: ${dbPath}`);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `nexus7-${stamp()}.db`);
  // v8.28.2 a second backup in the same second (double click, or the nightly run at that moment): that one is it
  if (fs.existsSync(target)) return target;
  const src = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    // VACUUM INTO writes a compact, consistent single-file copy (no -wal needed).
    src.prepare('VACUUM INTO ?').run(target);
  } finally { src.close(); }
  const check = new Database(target, { readonly: true });
  const ok = check.pragma('integrity_check', { simple: true });
  check.close();
  if (ok !== 'ok') throw new Error(`Backup integrity check failed: ${ok}`);
  const files = fs.readdirSync(dir).filter((f) => /^nexus7-\d{8}-\d{6}\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(dir, f));
  copyOff(target, keep);
  return target;
}

// Second copy (BACKUP_COPY_DIR). A problem here never spoils the main backup; it is reported in lastCopy.
let lastCopy = null;
function copyOff(file, keep) {
  const to = config.backupCopyDir;
  if (!to) { lastCopy = null; return; }
  try {
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(file, path.join(to, path.basename(file)));
    const copies = fs.readdirSync(to).filter((f) => /^nexus7-\d{8}-\d{6}\.db$/.test(f)).sort();
    for (const f of copies.slice(0, Math.max(0, copies.length - keep))) fs.unlinkSync(path.join(to, f));
    lastCopy = { ok: true, dir: to };
  } catch (e) { lastCopy = { ok: false, dir: to, error: e.message }; console.error('Second backup copy failed:', e.message); }
}

if (require.main === module) {
  try { console.log('Backup written:', run()); const c = lastCopy; if (c) console.log(c.ok ? `Second copy: ${c.dir}` : `Second copy FAILED (${c.dir}): ${c.error}`); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { run, lastCopy: () => lastCopy };
