#!/usr/bin/env node
'use strict';
/*
 * Put Nexus7 online from this PC for free, over HTTPS, with Cloudflare Tunnel. No router changes, no card, no account
 * needed for the test address; the bookings and photos stay on this PC.
 *
 *   npm run online                  free test address  https://<random>.trycloudflare.com  (new address each start)
 *   npm run online -- --name nexus7 permanent address on your own domain (after the one-time setup in HOSTING.md)
 *
 * What it does: starts the tunnel, reads the public address, then starts the server with
 *   PUBLIC_BASE_URL = that address (so QR vouchers, bKash return links and e-mail links point to it),
 *   COOKIE_SECURE = true and TRUST_PROXY = 1 (correct for HTTPS behind Cloudflare).
 * Ctrl+C stops both. Needs the free `cloudflared` program (see the message it prints if it is missing).
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: process.env.NX7_ENV_FILE || path.join(ROOT, '.env'), quiet: true });
const PORT = parseInt(process.env.PORT || '3000', 10);
const BIN = process.env.CLOUDFLARED || 'cloudflared';
const argName = (() => { const i = process.argv.indexOf('--name'); return i > 0 ? process.argv[i + 1] : null; })();

function hasCloudflared() {
  const r = spawnSync(BIN, ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0;
}
function installHelp() {
  console.error('\n  The free "cloudflared" program is not installed yet. Install it once, then run this again:\n');
  if (process.platform === 'win32') console.error('    Windows:  open PowerShell and run   winget install --id Cloudflare.cloudflared\n              (or download cloudflared-windows-amd64.msi from Cloudflare\'s "Downloads" page)\n');
  else if (process.platform === 'darwin') console.error('    Mac:      brew install cloudflared\n');
  else console.error('    Linux:    see https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/\n');
  console.error('  Then close and reopen this window.\n');
}

let tunnel = null, server = null, stopping = false;
function stop(code = 0) {
  if (stopping) return; stopping = true;
  for (const p of [server, tunnel]) if (p && !p.killed) try { p.kill(); } catch {}
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => { console.log('\nStopping…'); stop(0); });
process.on('SIGTERM', () => stop(0));

// v8.4.1: this window supervises the server (NX7_SUPERVISED=1), so the hourly automatic update can install a new version:
// the server exits after updating and is started again here (new migrations run at start). The tunnel keeps running.
let restarts = [];
function startServer(publicUrl) {
  const env = { ...process.env, NX7_SUPERVISED: '1', PUBLIC_BASE_URL: publicUrl, COOKIE_SECURE: 'true', TRUST_PROXY: process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0' ? process.env.TRUST_PROXY : '1' };
  server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, stdio: 'inherit' });
  server.on('exit', (c) => {
    if (stopping) return;
    restarts = restarts.filter((t) => Date.now() - t < 10 * 60 * 1000).concat(Date.now());
    if (restarts.length > 5) { console.error(`\nThe Nexus7 server keeps stopping (code ${c}). See the messages above.`); return stop(c || 1); }
    console.log(`\nThe Nexus7 server stopped (code ${c}); starting it again in 3 seconds (an update restarts it this way)…`);
    setTimeout(() => { if (!stopping) startServer(publicUrl); }, 3000);
  });
}

async function banner(url) {
  console.log('\n  ============================================================');
  console.log('   Nexus7 Arena is ONLINE');
  console.log(`   Public address:  ${url}`);
  console.log('   Share it, or scan the QR code below with a phone.');
  console.log('   Keep this window open. Ctrl+C stops it.');
  if (!argName) console.log('   (Free test address: it changes every time you start this.)');
  console.log('  ============================================================\n');
  try { const q = await require('../src/lan').qr(url); if (q) console.log(q); } catch { /* QR is optional */ }
  try { console.log(`   Staff (keep private): ${url}${require('../src/adminGate').adminPath()}/\n`); } catch { /* database not ready yet */ }
}

function main() {
  if (!hasCloudflared()) { installHelp(); process.exit(2); }
  // Make sure the database exists and is up to date before anything is shared.
  const mig = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'migrate.js')], { cwd: ROOT, stdio: 'inherit' });
  if (mig.status !== 0) process.exit(mig.status || 1);

  if (argName) {
    const url = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
    if (!/^https:\/\//.test(url)) { console.error('Set PUBLIC_BASE_URL=https://your-domain in .env first (see HOSTING.md).'); process.exit(1); }
    tunnel = spawn(BIN, ['tunnel', 'run', '--url', `http://localhost:${PORT}`, argName], { stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' });
    tunnel.on('exit', (c) => { if (!stopping) { console.error(`\nThe tunnel stopped (code ${c}).`); stop(c || 1); } });
    startServer(url); setTimeout(() => banner(url), 1500);
    return;
  }

  console.log('Opening a free Cloudflare tunnel…');
  tunnel = spawn(BIN, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  let found = false, log = '';
  const watch = (d) => {
    const s = d.toString(); log = (log + s).slice(-4000);
    const m = !found && s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m) { found = true; startServer(m[0]); setTimeout(() => banner(m[0]), 1500); }
  };
  tunnel.stdout.on('data', watch); tunnel.stderr.on('data', watch);
  tunnel.on('exit', (c) => { if (!stopping) { console.error(`\nThe tunnel stopped (code ${c}).\n${found ? '' : log}`); stop(c || 1); } });
  setTimeout(() => { if (!found && !stopping) { console.error('\nNo public address after 60 seconds. Check the internet connection and try again.\n' + log); stop(1); } }, 60000);
}

main();
