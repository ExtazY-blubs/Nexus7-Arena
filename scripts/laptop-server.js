#!/usr/bin/env node
'use strict';
/*
 * Turn this Windows laptop into the Nexus7 server (run once, as administrator — laptop-server-windows.bat does that).
 *   node scripts/laptop-server.js on        set it up
 *   node scripts/laptop-server.js status    show what is set up
 *   node scripts/laptop-server.js off       undo (the site stops starting by itself; your data is untouched)
 * Add --dry-run to only print what would happen (works on any system).
 *
 * "on" does:
 *  1. Power (when plugged in): never sleep, never hibernate, closing the lid does nothing. On battery nothing changes.
 *  2. Starts Nexus7 when the laptop switches on — before anyone signs in — and restarts it if it ever stops
 *     (Task Scheduler task "Nexus7 Arena"; logs in logs\server.log).
 *  3. Checks the public address: the permanent Cloudflare connection runs as its own Windows service ("cloudflared"),
 *     which also starts at power-on. If it is missing, it prints the exact steps.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const NODE = process.execPath;
const TASK = 'Nexus7 Arena';
const action = process.argv[2] || 'status';
const dry = process.argv.includes('--dry-run');
const CMD = path.join(ROOT, 'scripts', 'run-forever.cmd');
require('dotenv').config({ path: process.env.NX7_ENV_FILE || path.join(ROOT, '.env'), quiet: true });

if (process.platform !== 'win32' && !dry) {
  console.error('This setup is for Windows laptops. (Linux: npm run autostart:on; Mac: same.) Add --dry-run to preview.');
  process.exit(1);
}
const sh = (cmd, args, { quiet = false } = {}) => {
  if (dry) { console.log('  would run:', cmd, args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')); return ''; }
  try { return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString(); }
  catch (e) { if (!quiet) console.error(`  ${cmd} ${args.join(' ')} -> ${String(e.stderr || e.message).trim()}`); return null; }
};
const ok = (m) => console.log('  ✔ ' + m);
const warn = (m) => console.log('  ! ' + m);

function isAdmin() { return dry || sh('net', ['session'], { quiet: true }) !== null; }

function power(on) {
  console.log('\n1. Power settings (plugged in only)');
  const set = on
    ? [['/change', 'standby-timeout-ac', '0'], ['/change', 'hibernate-timeout-ac', '0'], ['/change', 'disk-timeout-ac', '0'], ['/setacvalueindex', 'SCHEME_CURRENT', 'SUB_BUTTONS', 'LIDACTION', '0']]
    : [['/change', 'standby-timeout-ac', '30'], ['/setacvalueindex', 'SCHEME_CURRENT', 'SUB_BUTTONS', 'LIDACTION', '1']];
  for (const a of set) sh('powercfg', a);
  sh('powercfg', ['/setactive', 'SCHEME_CURRENT']);
  ok(on ? 'never sleeps or hibernates while plugged in; closing the lid keeps it running' : 'sleep after 30 min and lid-close-to-sleep restored');
}

function task(on) {
  console.log('\n2. Start at power-on');
  if (on) {
    const body = `@echo off\r\nREM Keeps Nexus7 running: restarts it 5 seconds after it stops. Started at power-on by the "${TASK}" task.\r\ncd /d "${ROOT}"\r\nset NX7_SUPERVISED=1\r\nif not exist logs mkdir logs\r\n:loop\r\n"${NODE}" server.js >> logs\\server.log 2>&1\r\ntimeout /t 5 /nobreak >nul\r\ngoto loop\r\n`;
    if (dry) console.log('  would write', CMD); else fs.writeFileSync(CMD, body);
    // The older "start when I sign in" shortcut would start a second copy: remove it.
    const vbs = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Nexus7 Arena.vbs');
    if (fs.existsSync(vbs)) { if (dry) console.log('  would remove', vbs); else fs.unlinkSync(vbs); }
    sh('schtasks', ['/Create', '/TN', TASK, '/TR', `"${CMD}"`, '/SC', 'ONSTART', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F']);
    sh('schtasks', ['/Run', '/TN', TASK]);
    ok('Nexus7 starts when the laptop switches on (no sign-in needed) and restarts itself if it stops. Log: logs\\server.log');
  } else {
    sh('schtasks', ['/End', '/TN', TASK], { quiet: true });
    sh('schtasks', ['/Delete', '/TN', TASK, '/F'], { quiet: true });
    ok('the "Nexus7 Arena" start-up task is removed (data untouched)');
  }
}

function address() {
  console.log('\n3. Public address');
  const url = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  const svc = dry ? null : sh('sc', ['query', 'cloudflared'], { quiet: true });
  if (/^https:\/\//.test(url)) ok(`.env address: ${url}`); else warn('.env PUBLIC_BASE_URL is not your https domain yet (e.g. PUBLIC_BASE_URL=https://nexus7arena.com).');
  if (process.env.COOKIE_SECURE !== 'true' || !process.env.TRUST_PROXY || process.env.TRUST_PROXY === '0') warn('.env should also have COOKIE_SECURE=true and TRUST_PROXY=1 when it is online.');
  if (svc && /RUNNING/.test(svc)) ok('Cloudflare connection service is running (starts at power-on too).');
  else {
    warn('The permanent Cloudflare connection is not installed yet. One time, after buying the domain:');
    console.log(`    a) Add the domain to a free Cloudflare account and set the 2 name servers it shows at your domain seller.
    b) Cloudflare dashboard → Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared) → name: nexus7.
    c) It shows a command "cloudflared.exe service install eyJ…". Run it in PowerShell as administrator (do not share it).
    d) In the tunnel, add a Public Hostname: nexus7arena.com → Service: HTTP → localhost:${process.env.PORT || 3000}.
    e) Run this setup again to check. Until then, go-online-windows.bat gives a free test address.`);
  }
}

function status() {
  console.log('Nexus7 laptop server — status');
  const q = sh('schtasks', ['/Query', '/TN', TASK], { quiet: true });
  console.log(q ? '  ✔ start-up task installed' : '  ✗ start-up task not installed (run: laptop-server-windows.bat)');
  const p = sh('powercfg', ['/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'], { quiet: true });
  if (p) console.log(/Current AC Power Setting Index:\s*0x0+\b/i.test(p) ? '  ✔ no sleep while plugged in' : '  ! the laptop may sleep while plugged in');
  address();
}

if (!['on', 'off', 'status'].includes(action)) { console.error('Use: on | off | status'); process.exit(1); }
if (action !== 'status' && !isAdmin()) { console.error('Please run as administrator: right-click laptop-server-windows.bat → Run as administrator.'); process.exit(1); }
if (action === 'on') { console.log('Setting up this laptop as the Nexus7 server…'); power(true); task(true); address(); console.log('\nDone. Read HOSTING.md → "Laptop as the server" for the power-cut / internet / heat checklist.'); }
else if (action === 'off') { power(false); task(false); }
else status();
