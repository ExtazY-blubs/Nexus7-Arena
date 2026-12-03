#!/usr/bin/env node
'use strict';
/*
 * Update Nexus7 Arena to the newest version from GitHub (program files only; your data stays).
 *   npm run update            back up, download, install, then restart the running site
 *   npm run update -- --check only show whether a newer version is waiting
 * Windows: double-click update-windows.bat. The first run connects this folder to GitHub (needs Git: git-scm.com).
 * After that the site also checks for updates every 2 hours when "Automatic updates" is on (Admin > Backup & recovery).
 */
const path = require('path');
process.chdir(path.join(__dirname, '..'));
require('./migrate')({ quiet: true });
const updater = require('../src/updater');

(async () => {
  const st = await updater.status();
  console.log(`Nexus7 Arena ${st.version} — ${st.connected ? 'connected to GitHub' : 'not connected to GitHub yet'}`);
  if (!st.git) { console.error('\nGit is not installed. Install it from https://git-scm.com (default options), then run this again.'); process.exit(1); }
  if (st.error) { console.error('\n' + st.error); process.exit(1); }
  if (!st.available) { console.log('You already have the newest version.'); return; }
  console.log(st.connected ? `Newer version available${st.latest_version ? `: ${st.latest_version}` : ''}.` : 'Connecting this folder to GitHub for automatic updates (once).');
  if (process.argv.includes('--check')) return;
  console.log('Making a backup and installing… (this can take a minute)');
  try {
    const r = await updater.apply({ reason: 'manual (command line)', restart: false });
    for (const l of r.log) console.log('  • ' + l);
    if (!r.updated) return;
    // ask the running site to restart itself with the new version (it checks every minute)
    updater.requestRestart();
    console.log(r.from_version === r.to_version ? `\nDone: connected to GitHub. You have the newest version (${r.to_version}).` : `\nDone: ${r.from_version} → ${r.to_version}.`);
    console.log('If the site runs by itself (laptop-server / autostart), it restarts within a minute.');
    console.log('If you started it with go-online-windows.bat, close that window and open it again.');
  } catch (e) {
    console.error('\nUpdate stopped: ' + e.message + '\nNothing was lost; your data and the backup are safe.');
    process.exitCode = 1;
  }
})().finally(() => setTimeout(() => process.exit(process.exitCode || 0), 200));

