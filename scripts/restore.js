#!/usr/bin/env node
'use strict';
// Restore the database from a backup file. STOP THE SERVER FIRST.
// Usage: node scripts/restore.js backups/nexus7-20261128-030000.db
// The current database is kept as data/nexus7.db.before-restore-<time> in case you need it.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('../src/config');

function run(backupFile, { dbPath = config.dbPath } = {}) {
  if (!backupFile || !fs.existsSync(backupFile)) throw new Error('Backup file not found.');
  const b = new Database(backupFile, { readonly: true, fileMustExist: true });
  const ok = b.pragma('integrity_check', { simple: true });
  const hasSchema = b.prepare(`SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('bookings','payments','schema_migrations')`).get().c === 3;
  b.close();
  if (ok !== 'ok' || !hasSchema) throw new Error('That file is not a valid Nexus7 Arena backup.');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  let kept = null;
  if (fs.existsSync(dbPath)) {
    kept = `${dbPath}.before-restore-${Date.now()}`;
    fs.copyFileSync(dbPath, kept);
  }
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(dbPath + ext)) fs.unlinkSync(dbPath + ext);
  fs.copyFileSync(backupFile, dbPath);
  return { restored: dbPath, previous: kept };
}

if (require.main === module) {
  try {
    const r = run(process.argv[2]);
    console.log('Restored', r.restored, r.previous ? `(previous copy kept at ${r.previous})` : '');
  } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { run };
