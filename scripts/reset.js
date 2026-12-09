#!/usr/bin/env node
'use strict';
/*
 * Wipe the database (after a backup) and start again.
 *   node scripts/reset.js            -> empty database, ready for go-live   (npm run reset:clean)
 *   node scripts/reset.js --sample   -> empty database + SAMPLE data          (npm run sample:reset)
 * Stop the server first. Uploaded photos/logos in public/images/uploads and public/brand are kept.
 * Add --yes to skip the confirmation question.
 */
const fs = require('fs');
const readline = require('readline');
const config = require('../src/config');

const sample = process.argv.includes('--sample');
const yes = process.argv.includes('--yes') || process.env.NX7_RESET_YES === '1';

async function confirm() {
  if (yes || !process.stdin.isTTY) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await new Promise((r) => rl.question(`This deletes ALL bookings, customers, payments and staff in ${config.dbPath}\n(a backup is made first). Type RESET to continue: `, r));
  rl.close();
  return a.trim() === 'RESET';
}

(async () => {
  if (!(await confirm())) { console.log('Cancelled. Nothing changed.'); process.exit(1); }
  // Keep the old (retired) admin address across resets so old bookmarks keep forwarding to the staff sign-in.
  let keepAdminPath = null;
  if (fs.existsSync(config.dbPath)) {
    try {
      const old = new (require('better-sqlite3'))(config.dbPath, { readonly: true, fileMustExist: true });
      const row = old.prepare(`SELECT value FROM settings WHERE key = 'admin_path'`).get();
      old.close();
      if (row) keepAdminPath = JSON.parse(row.value);
    } catch { keepAdminPath = null; }
  }
  if (fs.existsSync(config.dbPath)) {
    try {
      const file = require('./backup').run();
      console.log('Backup written:', file);
    } catch (e) { console.error('Backup failed, nothing deleted:', e.message); process.exit(1); }
    for (const f of [config.dbPath, config.dbPath + '-wal', config.dbPath + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  require('./migrate')({ quiet: true });
  if (keepAdminPath) require('../src/settings').set('admin_path', keepAdminPath);
  console.log('Fresh database created.');
  if (sample) {
    const r = await require('./sample-data').run();
    console.log('\nSAMPLE data loaded (every record is tagged "Sample").');
    console.log('Sample password for all sample sign-ins:', r.password);
    console.log('Staff sign-in (every role, the Super Admin too):', require('../src/adminGate').entranceUrl());
    console.log('Staff usernames:', r.staff.map((s) => `${s.username} = ${s.role}`).join(', '));
    console.log('Customer mobiles (/login.html):', r.customers.join(', '));
  } else {
    console.log('The database is empty. Create your Super Admin next:  npm run create-admin');
    console.log('create-admin prints the staff sign-in address (the footer "Staff login" link).');
  }
  require('../src/db').close();
})().catch((e) => { console.error(e.message); process.exit(1); });
