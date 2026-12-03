'use strict';
// v8.3.1 Software updates from GitHub. The site's own computer downloads the newest version of the PROGRAM files from the
// public GitHub repository (branch main), never the release zips in versions/ (sparse + partial fetch, ~10 MB).
// Bookings, payments, photos and settings live in data/, storage/, backups/ and .env — those are not program files and are
// never touched. Every update makes a verified backup first, refuses to overwrite program files changed on this computer,
// installs new packages only when package-lock.json changed, and restarts the site when it runs under the auto-start
// supervisor (laptop-server task / systemd: NX7_SUPERVISED=1). New database migrations run on that restart.
// Automatic mode: checks GitHub every hour (autoTick, from the server minute tick), only after the owner connected the folder once.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_REPO = 'https://github.com/ExtazY-blubs/Nexus7-Arena.git';
const repo = () => process.env.UPDATE_REPO || DEFAULT_REPO;
const branch = () => process.env.UPDATE_BRANCH || 'main';
const rootDir = (o = {}) => o.root || require('./config').root;
let busy = false;

function run(cmd, args, { cwd, timeout = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let p;
    try {
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
      // Windows runs npm through the shell; pass one command line (arguments are fixed words, never user input) so
      // newer Node versions don't warn (DEP0190).
      p = process.platform === 'win32' && cmd === 'npm'
        ? spawn([cmd, ...args].join(' '), { cwd, shell: true, windowsHide: true, env })
        : spawn(cmd, args, { cwd, windowsHide: true, env });
    } catch (e) { resolve({ code: -1, out: '', err: e.message }); return; }
    const timer = setTimeout(() => { if (!done) { p.kill(); resolve({ code: -1, out, err: err + '\ntimed out' }); done = true; } }, timeout);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); resolve({ code: -1, out, err: e.message }); } });
    p.on('close', (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ code, out, err }); } });
  });
}
// The auto-start task runs as SYSTEM in a folder owned by the user: allow git to work there.
const gitT = (root, timeout, ...a) => run('git', ['-c', 'safe.directory=*', '-c', 'core.autocrlf=false', ...a], { cwd: root, timeout });
const git = (root, ...a) => gitT(root, 10 * 60 * 1000, ...a);
async function must(p, what) {
  const r = await p;
  if (r.code !== 0) throw new Error(`${what}: ${(r.err || r.out || 'failed').trim().split('\n').slice(-2).join(' ')}`);
  return r.out.trim();
}
const versionOf = (root) => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { return null; } };
const isConnected = (root) => fs.existsSync(path.join(root, '.git'));
const supervised = () => process.env.NX7_SUPERVISED === '1';

async function hasGit() { return (await run('git', ['--version'], { timeout: 10 * 1000 })).code === 0; }

/** What is installed, what GitHub has, and whether an update is waiting. Never changes anything. */
async function status(o = {}) {
  const root = rootDir(o);
  const settings = require('./settings');
  const out = { version: versionOf(root), git: await hasGit(), connected: isConnected(root), commit: null, latest: null, latest_version: null,
    available: false, auto: settings.get('auto_update') !== false, every_hours: EVERY_H(), supervised: supervised(), busy, last: settings.get('update_last') || null, repo: repo().replace(/\.git$/, '') };
  if (!out.git) return out;
  if (out.connected) out.commit = (await git(root, 'rev-parse', 'HEAD')).out.trim() || null;
  const ls = await gitT(root, 20 * 1000, 'ls-remote', repo(), `refs/heads/${branch()}`); // the status card never hangs
  out.latest = ls.code === 0 ? (ls.out.split(/\s+/)[0] || null) : null;
  if (ls.code !== 0) out.error = 'Could not reach GitHub (check the internet connection).';
  out.available = !!out.latest && out.latest !== out.commit;
  if (out.available && !o.offline) {
    try {
      const raw = repo().replace(/^https:\/\/github\.com\//, 'https://raw.githubusercontent.com/').replace(/\.git$/, '');
      if (raw.startsWith('https://raw.githubusercontent.com/')) {
        const r = await fetch(`${raw}/${out.latest}/package.json`, { signal: AbortSignal.timeout(8000) });
        if (r.ok) out.latest_version = (await r.json()).version || null;
      }
    } catch { /* version label is optional */ }
  }
  return out;
}

/**
 * Download and install the newest version. Safe to repeat (nothing happens when already up to date).
 * Returns { updated, from, to, from_version, to_version, packages, restart: 'now' | 'manual' | null, log }.
 */
async function apply({ actor = { type: 'system', id: null }, reason = 'manual', root: r0, restart = true, ip = null } = {}) {
  const root = rootDir({ root: r0 });
  if (busy) { const e = new Error('An update is already running.'); e.status = 409; throw e; }
  busy = true;
  const log = [];
  const settings = require('./settings');
  const t0 = Math.floor(Date.now() / 1000);
  const result = { updated: false, from: null, to: null, from_version: versionOf(root), to_version: null, packages: false, restart: null, log, reason };
  try {
    if (!(await hasGit())) throw new Error('Git is not installed on this computer. Install it from git-scm.com (default options), then try again.');
    const first = !isConnected(root);
    if (!first) {
      result.from = (await git(root, 'rev-parse', 'HEAD')).out.trim() || null;
      // v8.4.1 package-lock.json is rewritten by npm itself (npm install on Windows, and our own package step below), so a
      // change there is never the owner's work: it no longer blocks updates (it is replaced by the new version's copy).
      const dirty = (await must(git(root, 'status', '--porcelain', '--untracked-files=no'), 'check for local changes'))
        .split('\n').filter((l) => l.trim() && !/^\s*\S+\s+"?package-lock\.json"?$/.test(l)).join('\n');
      if (dirty) throw new Error(`Program files were changed on this computer, so the update stopped instead of overwriting them: ${dirty.split('\n').map((l) => l.replace(/^\s*\S+\s+/, '')).slice(0, 5).join(', ')}`);
    }
    // 1. a verified backup of all data before anything changes
    if (!r0) {
      const f = require('../scripts/backup').run();
      log.push(`Backup: ${path.basename(f)}`);
    }
    // 2. connect a folder that came from a zip (once): program files only, never versions/
    if (first) {
      await must(git(root, 'init', '-q'), 'git init');
      await must(git(root, 'remote', 'add', 'origin', repo()), 'add GitHub address');
      log.push('Connected this folder to GitHub');
    } else {
      await git(root, 'remote', 'set-url', 'origin', repo());
    }
    await must(git(root, 'sparse-checkout', 'set', '--no-cone', '/*', '!/versions/'), 'skip release zips');
    // 3. download the newest version (only the latest snapshot, file contents on demand)
    await must(git(root, 'fetch', '-q', '--filter=blob:none', '--depth=1', 'origin', branch()), 'download from GitHub');
    const target = await must(git(root, 'rev-parse', 'FETCH_HEAD'), 'read the new version');
    result.to = target;
    if (target === result.from) {
      log.push('Already up to date');
      result.to_version = result.from_version;
      return result;
    }
    // 4. replace the program files (data/, storage/, backups/, .env and node_modules are not program files)
    // packages are compared on the lock file as published (not the local copy npm may have rewritten)
    const lockBefore = result.from ? (await git(root, 'rev-parse', `${result.from}:package-lock.json`)).out.trim() : '';
    const lockAfter = (await git(root, 'rev-parse', `${target}:package-lock.json`)).out.trim();
    await must(git(root, 'checkout', '-q', '-f', '-B', branch(), target), 'install the new files');
    result.updated = true;
    result.to_version = versionOf(root);
    log.push(`Installed ${result.from_version || '?'} → ${result.to_version || '?'}`);
    // 5. packages only when they changed
    if (lockAfter && (lockAfter !== lockBefore || !fs.existsSync(path.join(root, 'node_modules')))) {
      await must(run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: root, timeout: 20 * 60 * 1000 }), 'install packages');
      result.packages = true;
      log.push('Packages updated');
    }
    result.restart = restart && supervised() ? 'now' : 'manual';
    return result;
  } catch (e) {
    result.error = e.message;
    log.push('Stopped: ' + e.message);
    throw Object.assign(e, { result });
  } finally {
    busy = false;
    const summary = { at: Math.floor(Date.now() / 1000), started_at: t0, reason, ok: !result.error, updated: result.updated, from_version: result.from_version,
      to_version: result.to_version, to: result.to, packages: result.packages, error: result.error || null, log };
    try { settings.set('update_last', summary); } catch { /* database may be closed in tests */ }
    try { require('./audit').log(actor, result.error ? 'system.update_failed' : result.updated ? 'system.update' : 'system.update_check', 'system', 'update', { version: result.from_version, commit: result.from }, { version: result.to_version, commit: result.to, packages: result.packages }, result.error || null, ip); } catch { /* ignore */ }
    if (result.updated && !result.error && result.restart === 'now') {
      try { require('./notify').staffAlert('system', `Updated to v${result.to_version}`, `The site restarts now with the new version (backup made first).`, '/admin/#/backups'); } catch { /* ignore */ }
      setTimeout(() => process.exit(0), 1500).unref(); // the supervisor starts the new version; migrations run on start
    }
  }
}

/** Automatic update: only when switched on, connected once by the owner, and running under the supervisor. Asks GitHub
 *  first (a few bytes) and only backs up / downloads when a newer version is really waiting. */
async function auto() {
  const settings = require('./settings');
  const root = rootDir();
  if (busy || settings.get('auto_update') === false || !isConnected(root) || !supervised()) return null;
  try {
    const st = await status({ offline: true });
    if (!st.available) return null;
    return await apply({ reason: 'auto' });
  } catch (e) { console.error('[update] automatic update stopped:', e.message); return null; }
}

// v8.3.3: check every hour (UPDATE_EVERY_HOURS in .env, 1–24); the first check 5 minutes after the site starts.
const EVERY_H = () => Math.min(24, Math.max(1, Number(process.env.UPDATE_EVERY_HOURS) || 1));
let nextAuto = Date.now() + 5 * 60 * 1000;
function autoTick(now = Date.now()) {
  if (now < nextAuto) return false;
  nextAuto = now + EVERY_H() * 60 * 60 * 1000;
  auto();
  return true;
}

// The command-line updater runs in a separate process: it leaves a note in data/ and the running site (when supervised)
// restarts itself on its next minute tick.
const restartFile = () => path.join(path.dirname(require('./config').dbPath), 'restart-requested');
function requestRestart() { try { fs.writeFileSync(restartFile(), String(Date.now())); } catch { /* ignore */ } }
function checkRestart() {
  const f = restartFile();
  if (!fs.existsSync(f) || !supervised()) return false;
  try { fs.unlinkSync(f); } catch { return false; }
  console.log('[update] restarting with the new version');
  setTimeout(() => process.exit(0), 500).unref();
  return true;
}

module.exports = { status, apply, auto, autoTick, EVERY_H, isConnected, supervised, requestRestart, checkRestart, DEFAULT_REPO };
