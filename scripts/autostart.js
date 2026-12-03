#!/usr/bin/env node
'use strict';
/*
 * Start Nexus7 automatically when the computer starts, and restart it if it ever stops.
 *   npm run autostart:on       install (Windows: Startup folder · macOS: LaunchAgent · Linux: systemd user service)
 *   npm run autostart:off      remove
 *   npm run autostart:status   show whether it is installed
 * Add --dry-run to print what would be written without changing anything.
 * Logs go to logs/server.log (Windows / macOS) or `journalctl --user -u nexus7` (Linux).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const NODE = process.execPath;
const action = process.argv[2] || 'status';
const dry = process.argv.includes('--dry-run');
const LOGS = path.join(ROOT, 'logs');

function write(file, content, mode) {
  if (dry) { console.log(`--- would write ${file}\n${content}`); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, mode ? { mode } : undefined);
  console.log('Wrote', file);
}
function run(cmd, args) {
  if (dry) { console.log('would run:', cmd, args.join(' ')); return ''; }
  try { return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString(); } catch (e) { return `(${cmd} ${args.join(' ')}: ${String(e.stderr || e.message).trim()})`; }
}
function preflight() {
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) { console.error('Run "npm install" first.'); process.exit(1); }
  if (!fs.existsSync(path.join(ROOT, '.env'))) console.warn('Note: no .env file yet. The one-click start script creates it, or copy .env.example to .env (see README).');
}

// ------------------------------------------------------------ Windows: hidden restart loop started from the Startup folder
const winStartup = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const winVbs = () => path.join(winStartup(), 'Nexus7 Arena.vbs');
const winCmd = path.join(ROOT, 'scripts', 'run-forever.cmd');
function windows(on) {
  if (on) {
    write(winCmd, `@echo off\r\nREM Keeps Nexus7 running: restarts it 5 seconds after it stops. Started hidden at login by "Nexus7 Arena.vbs".\r\ncd /d "${ROOT}"\r\nset NX7_SUPERVISED=1\r\nif not exist logs mkdir logs\r\n:loop\r\n"${NODE}" server.js >> logs\\server.log 2>&1\r\ntimeout /t 5 /nobreak >nul\r\ngoto loop\r\n`);
    write(winVbs(), `' Starts Nexus7 Arena hidden when you sign in to Windows (installed by npm run autostart:on).\r\nCreateObject("WScript.Shell").Run """${winCmd}""", 0, False\r\n`);
    if (!dry) run('wscript.exe', [winVbs()]);
    console.log('\nDone. Nexus7 now starts by itself when you sign in to Windows and restarts if it stops.');
    console.log('Tip: to start even before anyone signs in, use Task Scheduler ("At startup", run scripts\\run-forever.cmd).');
  } else {
    for (const f of [winVbs(), winCmd]) if (fs.existsSync(f)) { if (!dry) fs.unlinkSync(f); console.log('Removed', f); }
    console.log('Autostart removed. A copy already running keeps running until you restart or end "node.exe" in Task Manager.');
  }
}

// ------------------------------------------------------------ macOS: LaunchAgent with KeepAlive
const macPlist = () => path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.nexus7.arena.plist');
function mac(on) {
  if (on) {
    write(macPlist(), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.nexus7.arena</string>
  <key>ProgramArguments</key><array><string>${NODE}</string><string>${path.join(ROOT, 'server.js')}</string></array>
  <key>WorkingDirectory</key><string>${ROOT}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>EnvironmentVariables</key><dict><key>NX7_SUPERVISED</key><string>1</string></dict>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${path.join(LOGS, 'server.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(LOGS, 'server.log')}</string>
</dict></plist>
`);
    if (!dry) fs.mkdirSync(LOGS, { recursive: true });
    run('launchctl', ['unload', macPlist()]);
    console.log(run('launchctl', ['load', '-w', macPlist()]));
    console.log('\nDone. Nexus7 now starts when you log in to this Mac and restarts if it stops. Logs: logs/server.log');
  } else {
    if (fs.existsSync(macPlist())) { run('launchctl', ['unload', '-w', macPlist()]); if (!dry) fs.unlinkSync(macPlist()); console.log('Removed', macPlist()); }
    console.log('Autostart removed.');
  }
}

// ------------------------------------------------------------ Linux: systemd user service with Restart=always
const unitFile = () => path.join(os.homedir(), '.config', 'systemd', 'user', 'nexus7.service');
function linux(on) {
  if (on) {
    write(unitFile(), `[Unit]
Description=Nexus7 Arena booking server
After=network-online.target

[Service]
WorkingDirectory=${ROOT}
ExecStart=${NODE} ${path.join(ROOT, 'server.js')}
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=NX7_SUPERVISED=1

[Install]
WantedBy=default.target
`);
    console.log(run('systemctl', ['--user', 'daemon-reload']));
    console.log(run('systemctl', ['--user', 'enable', '--now', 'nexus7.service']));
    console.log(run('loginctl', ['enable-linger', os.userInfo().username]));
    console.log('\nDone. Nexus7 starts at boot (even before you log in, thanks to "linger") and restarts if it stops.');
    console.log('Status: systemctl --user status nexus7 · Logs: journalctl --user -u nexus7 -f');
  } else {
    run('systemctl', ['--user', 'disable', '--now', 'nexus7.service']);
    if (fs.existsSync(unitFile())) { if (!dry) fs.unlinkSync(unitFile()); console.log('Removed', unitFile()); }
    run('systemctl', ['--user', 'daemon-reload']);
    console.log('Autostart removed.');
  }
}

function status() {
  const p = process.platform;
  const f = p === 'win32' ? winVbs() : p === 'darwin' ? macPlist() : unitFile();
  console.log(fs.existsSync(f) ? `Autostart is ON (${f}).` : 'Autostart is OFF. Turn it on with: npm run autostart:on');
  if (p === 'linux' && fs.existsSync(f)) console.log(run('systemctl', ['--user', 'is-active', 'nexus7.service']).trim());
}

if (!['on', 'off', 'status'].includes(action)) { console.error('Use: on | off | status  (optionally --dry-run)'); process.exit(1); }
if (action === 'status') status();
else {
  if (action === 'on') preflight();
  const on = action === 'on';
  if (process.platform === 'win32') windows(on);
  else if (process.platform === 'darwin') mac(on);
  else linux(on);
}
