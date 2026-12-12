#!/usr/bin/env node
'use strict';
// Restore a Google Drive backup file on a new host WITHOUT the admin screen. STOP THE SERVER FIRST.
//   1. In Google Drive open the folder "Nexus7 Arena backups" and download the newest nexus7-database-….json.gz
//      (and, for payment screenshots and photos, download its "files" folder too and unzip it).
//   2. node scripts/restore-backup.js nexus7-database-20270101-033000.json.gz [path/to/downloaded/files]
//   3. Start the server again. Everyone signs in again (sign-ins are not part of a backup).
// The current database is kept in data/backups/before-restore-<time>.db. The easier way is the admin screen:
// Admin → Backup & recovery → Google Drive → Restore (it downloads everything itself).
const path = require('path');
const fs = require('fs');

if (require.main === module) {
  const [file, filesDir] = process.argv.slice(2);
  if (!file || !fs.existsSync(file)) {
    console.error('Usage: node scripts/restore-backup.js <nexus7-database-….json.gz> [downloaded files folder]');
    process.exit(1);
  }
  try {
    const out = require('../src/driveBackup').restoreFromFile(path.resolve(file), filesDir ? path.resolve(filesDir) : '');
    console.log(`Restored ${out.rows} rows and ${out.files} files from a backup made ${out.created_at} (version ${out.app_version}).`);
    if (out.previous) console.log('The previous database is kept at ' + out.previous);
    require('../src/db').close();
  } catch (e) {
    console.error('Restore failed: ' + e.message + '\nNothing was replaced.');
    process.exit(1);
  }
}
