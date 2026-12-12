'use strict';
// v8.29 Automatic off-site backup to the venue's own Google Drive, and restore from it on a new host.
//
// Every day (after 03:30 Dhaka) and on "Back up now":
//   - a complete copy of the database (every table except short-lived sign-in data) goes to the Drive folder
//     "Nexus7 Arena backups" as nexus7-database-YYYYMMDD-HHMMSS.json.gz; the newest `keep` (30) are kept;
//   - stored files (payment screenshots, chat files, uploaded photos, brand files) are MIRRORED to its sub-folder "files":
//     new or changed files are uploaded, and a file removed here (e.g. a payment screenshot after its 30 days) is removed
//     from Drive as well, so the backup never keeps what the venue's own rules delete.
// Works the same on a PC / Node host and on Cloudflare (the Durable Object runs this same code).
//
// Access: the owner signs in with Google once (Admin → Backup & recovery → Connect Google Drive). The scope is drive.file:
// the app can only see and change the files it created itself, nothing else in that Drive. The refresh token and the
// OAuth client secret are secret settings (never returned by any API, never in a backup, never in logs).
//
// Restore (PC / Node host): Admin → Backup & recovery → Restore from Google Drive. The current database is kept as
// data/backups/before-restore-<time>.db first; a database that already has real customers, bookings or payments is only
// replaced after the Super Admin types REPLACE ALL DATA. Offline: scripts/restore-backup.js with a downloaded file.
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');
const config = require('./config');
const time = require('./time');
const audit = require('./audit');
const { fail } = require('./util');

const OAUTH = () => process.env.NX7_GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com';
const DRIVE = () => process.env.NX7_GOOGLE_DRIVE_BASE || 'https://www.googleapis.com';
const SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';
const RUN_AFTER_MIN = 3 * 60 + 30; // 03:30 Dhaka: after the 02:05 nightly check, before the 06:00 business day
const RETRY_MIN = 30;
const FORMAT = 'nexus7-backup';
const DB_NAME = /^nexus7-database-\d{8}-\d{6}\.json\.gz$/;
// rows not worth restoring: sign-in sessions, one-time codes, rate counters (everyone simply signs in again)
const NO_ROWS = new Set(['sessions', 'rate_limits', 'otp_codes', 'password_resets']);
const INTERNAL = (name) => /^(sqlite_|_cf_|__)/.test(name) || name === 'cf_files' || name === 'cf_file_chunks';
const DRIVE_KEYS = ['gdrive', 'gdrive_client_secret', 'gdrive_refresh_token'];
const FILE_PREFIXES = ['/data/payment-screenshots/', '/data/chat-blobs/', '/public/images/uploads/', '/public/brand/'];
const MAX_UPLOAD_PER_RUN = 300; // files; the rest follow on the next minute's tick (keeps one run short on Cloudflare)

const secret = (k) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : ''; };
const state = () => ({ enabled: false, email: '', folder_id: '', files_folder_id: '', keep: 30, last: null, last_ok_at: 0, next_try_at: 0, fails: 0, pending_files: 0, ...(secret('gdrive') || {}) });
const save = (patch, staffId = null) => { const s = { ...state(), ...patch }; settings.set('gdrive', s, staffId); return s; };
// its own setting: the same Google OAuth client may be reused, but saving it here never turns on "Continue with Google"
const clientId = () => String(settings.get('gdrive_client_id') || '').trim();
const connected = () => !!secret('gdrive_refresh_token') && !!state().folder_id;

// ---------------------------------------------------------------- Google calls
async function call(url, { method = 'GET', headers = {}, body, token, raw = false, timeout = 60000 } = {}) {
  let res;
  try {
    res = await fetch(url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body, signal: AbortSignal.timeout(timeout) });
  } catch (e) { const err = new Error('Could not reach Google: ' + (e.message || e)); err.network = true; throw err; }
  if (raw && res.ok) return res;
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = (data && (data.error_description || (data.error && (data.error.message || data.error)))) || text.slice(0, 200) || res.statusText;
    const err = new Error(`Google answered ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    err.httpStatus = res.status; err.code = data && data.error; throw err;
  }
  return data;
}
const form = (o) => new URLSearchParams(o).toString();
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

let cachedToken = null; // { token, until }
async function accessToken() {
  if (cachedToken && cachedToken.until > Date.now() + 60000) return cachedToken.token;
  const rt = secret('gdrive_refresh_token');
  if (!rt) throw new Error('Google Drive is not connected.');
  try {
    const t = await call(OAUTH() + '/token', { method: 'POST', headers: FORM, body: form({ client_id: clientId(), client_secret: secret('gdrive_client_secret'), refresh_token: rt, grant_type: 'refresh_token' }) });
    cachedToken = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
    return cachedToken.token;
  } catch (e) {
    if (e.code === 'invalid_grant') e.message = 'Google no longer accepts this connection (access was removed or the password changed). Connect Google Drive again.';
    throw e;
  }
}

const q = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function list(token, query, fields = 'id,name,size,createdTime,appProperties') {
  const out = [];
  let page = '';
  do {
    const u = `${DRIVE()}/drive/v3/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(`nextPageToken,files(${fields})`)}&pageSize=1000&orderBy=createdTime%20desc${page ? '&pageToken=' + encodeURIComponent(page) : ''}`;
    const r = await call(u, { token });
    out.push(...(r.files || []));
    page = r.nextPageToken || '';
  } while (page);
  return out;
}
const createFolder = async (token, name, parent) => (await call(`${DRIVE()}/drive/v3/files?fields=id`, { method: 'POST', token, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }) })).id;
async function folderAlive(token, id) {
  if (!id) return false;
  try { const f = await call(`${DRIVE()}/drive/v3/files/${encodeURIComponent(id)}?fields=id,trashed`, { token }); return !f.trashed; }
  catch (e) { if (e.httpStatus === 404) return false; throw e; }
}
/** Resumable upload in two calls (works for any size; one PUT carries the whole file). */
async function upload(token, { name, parent, buf, mime = 'application/octet-stream', props = {} }) {
  const start = await call(`${DRIVE()}/upload/drive/v3/files?uploadType=resumable&fields=id,name,size`, {
    method: 'POST', token, raw: true,
    headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mime, 'x-upload-content-length': String(buf.length) },
    body: JSON.stringify({ name, parents: [parent], appProperties: props }),
  });
  const loc = start.headers.get('location');
  if (!loc) throw new Error('Google did not start the upload.');
  return call(loc, { method: 'PUT', headers: { 'content-type': mime }, body: buf, timeout: 300000 });
}
const remove = (token, id) => call(`${DRIVE()}/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE', token }).catch((e) => { if (e.httpStatus !== 404) throw e; });
const download = async (token, id) => Buffer.from(await (await call(`${DRIVE()}/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { token, raw: true, timeout: 300000 })).arrayBuffer());

// ---------------------------------------------------------------- connect / disconnect
/** Status for the admin screen. Never contains a secret. */
function status() {
  const s = state();
  return {
    client_id_set: /\.apps\.googleusercontent\.com$/.test(clientId()), client_id: clientId(), client_secret_set: !!secret('gdrive_client_secret'),
    connected: connected(), enabled: !!s.enabled, email: s.email, keep: s.keep, last: s.last, last_ok_at: s.last_ok_at, fails: s.fails,
    pending_files: s.pending_files, next_try_at: s.next_try_at, run_at: '03:30', scope: SCOPE, running,
    can_restore: config.platform !== 'cloudflare', fresh: isFresh(),
  };
}

/** Step 1–2 of the setup: the Google OAuth client (ID + secret). Empty secret = keep the saved one. */
function setClient({ client_id, client_secret } = {}, staffId) {
  const id = String(client_id == null ? clientId() : client_id).trim();
  const v = String(client_secret || '').trim();
  if (id && !/^[\w.-]{3,200}\.apps\.googleusercontent\.com$/.test(id)) fail(400, 'validation', 'That does not look like a Google OAuth Client ID.', { fields: { client_id: 'It ends with .apps.googleusercontent.com' } });
  if (v && !/^[\w-]{10,100}$/.test(v)) fail(400, 'validation', 'That does not look like a Google OAuth client secret.', { fields: { client_secret: 'Paste the Client secret from Google Cloud → Credentials.' } });
  if (id !== clientId()) settings.set('gdrive_client_id', id, staffId);
  if (v) settings.set('gdrive_client_secret', v, staffId);
  cachedToken = null;
}

/** The authorization code from the Google pop-up (Google Identity Services code client, redirect "postmessage"). */
async function connect(code, { staff, ip }) {
  if (!/\.apps\.googleusercontent\.com$/.test(clientId())) fail(409, 'gdrive_no_client', 'Add the Google OAuth Client ID first (step 2).');
  if (!secret('gdrive_client_secret')) fail(409, 'gdrive_no_secret', 'Add the Google OAuth Client secret first (step 2).');
  const c = String(code || '');
  if (!c || c.length > 1024) fail(400, 'gdrive_bad_code', 'Google did not send a sign-in code. Please try again.');
  let t;
  try { t = await call(OAUTH() + '/token', { method: 'POST', headers: FORM, body: form({ code: c, client_id: clientId(), client_secret: secret('gdrive_client_secret'), redirect_uri: 'postmessage', grant_type: 'authorization_code' }) }); }
  catch (e) { fail(400, 'gdrive_denied', 'Google refused the connection: ' + e.message.replace(/^Google answered \d+: /, '')); }
  if (!t.refresh_token) fail(400, 'gdrive_no_refresh', 'Google did not give lasting access. Remove "Nexus7" from your Google account’s third-party access, then connect again.');
  if (!String(t.scope || '').includes('drive.file')) fail(400, 'gdrive_scope', 'Please allow "See, edit, create and delete only the specific Google Drive files you use with this app" when Google asks.');
  let email = '';
  try { email = JSON.parse(Buffer.from(String(t.id_token || '').split('.')[1] || '', 'base64url').toString('utf8')).email || ''; } catch { email = ''; }
  settings.set('gdrive_refresh_token', t.refresh_token, staff.id);
  cachedToken = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
  // our own folder (reused when this account connected before and the folder is still there)
  const token = t.access_token;
  let folder = (await list(token, `name = 'Nexus7 Arena backups' and mimeType = '${FOLDER}' and trashed = false and 'root' in parents`, 'id,name'))[0];
  const folderId = folder ? folder.id : await createFolder(token, 'Nexus7 Arena backups');
  folder = (await list(token, `name = 'files' and mimeType = '${FOLDER}' and trashed = false and '${q(folderId)}' in parents`, 'id,name'))[0];
  const filesId = folder ? folder.id : await createFolder(token, 'files', folderId);
  save({ enabled: true, email, folder_id: folderId, files_folder_id: filesId, fails: 0, next_try_at: 0, last: null }, staff.id);
  audit.log({ type: 'staff', id: staff.id }, 'backup.drive_connect', 'system', 'gdrive', null, { email }, null, ip);
  return status();
}

async function disconnect({ staff, ip }) {
  const rt = secret('gdrive_refresh_token');
  if (rt) { try { await call(OAUTH() + '/revoke', { method: 'POST', headers: FORM, body: form({ token: rt }) }); } catch { /* removed here anyway */ } }
  settings.set('gdrive_refresh_token', '', staff.id);
  cachedToken = null;
  const s = save({ enabled: false, folder_id: '', files_folder_id: '', email: '' }, staff.id);
  audit.log({ type: 'staff', id: staff.id }, 'backup.drive_disconnect', 'system', 'gdrive', null, { was: s.email }, null, ip);
  return status();
}

function setOptions({ enabled, keep }, staffId) {
  const patch = {};
  if (typeof enabled === 'boolean') patch.enabled = enabled;
  if (keep != null) { const k = Math.round(Number(keep)); if (!(k >= 7 && k <= 365)) fail(400, 'validation', 'Keep between 7 and 365 backups.', { fields: { keep: '7–365' } }); patch.keep = k; }
  save(patch, staffId);
  return status();
}

// ---------------------------------------------------------------- snapshot (database) and files
const enc = (v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? { $b64: Buffer.from(v.buffer ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : v).toString('base64') } : v);
const dec = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? Buffer.from(v.$b64, 'base64') : v);

/** One consistent copy of the whole database, read in one synchronous pass (nothing can change it half-way). */
function snapshot() {
  const c = db.get();
  const objects = c.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid`).all()
    .filter((o) => !INTERNAL(o.name) && !INTERNAL(o.tbl_name));
  let sequence = [];
  try { sequence = c.prepare('SELECT name, seq FROM sqlite_sequence').all().filter((r) => !INTERNAL(r.name)); } catch { /* no AUTOINCREMENT tables */ }
  const tables = {};
  for (const o of objects) {
    if (o.type !== 'table') continue;
    const columns = c.prepare(`PRAGMA table_info("${o.name}")`).all().map((r) => r.name);
    let rows = NO_ROWS.has(o.name) ? [] : c.prepare(`SELECT ${columns.map((x) => `"${x}"`).join(', ')} FROM "${o.name}" ORDER BY rowid`).raw().all().map((r) => r.map(enc));
    if (o.name === 'settings') { const ki = columns.indexOf('key'); rows = rows.filter((r) => !DRIVE_KEYS.includes(r[ki])); }
    tables[o.name] = { columns, rows };
  }
  const migrations = c.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map((r) => r.name);
  let version = '';
  try { version = require('../package.json').version; } catch { version = ''; }
  return { format: FORMAT, version: 1, app_version: version, created_at: new Date().toISOString(), business_date: time.businessDate(), platform: config.platform || 'node', migrations, objects, sequence, tables };
}

/** Where stored files live: the same four places on a PC and on Cloudflare (shim/fs.js maps them to stored files). */
function places() {
  const dataDir = path.dirname(config.dbPath);
  const shots = process.env.PAYMENT_SHOT_DIR ? path.resolve(process.env.PAYMENT_SHOT_DIR) : path.join(dataDir, 'payment-screenshots');
  return [['/data/payment-screenshots/', shots], ['/data/chat-blobs/', path.join(dataDir, 'chat-blobs')],
    ['/public/images/uploads/', path.join(config.root, 'public', 'images', 'uploads')], ['/public/brand/', path.join(config.root, 'public', 'brand')]];
}
function localFiles() {
  const out = [];
  for (const [pre, dir] of places()) {
    const walk = (d, rel) => {
      let names = [];
      try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of names) {
        if (e.name.startsWith('.') || e.name.endsWith('.tmp')) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { walk(full, rel + e.name + '/'); continue; }
        if (typeof fs._stored === 'function' && !fs._stored(full)) continue; // Cloudflare: static site files are not ours to copy
        let st; try { st = fs.statSync(full); } catch { continue; }
        out.push({ path: pre + rel + e.name, full, size: st.size, mtime: Math.round(st.mtimeMs) });
      }
    };
    walk(dir, '');
  }
  return out;
}
const sig = (f) => `${f.size}:${f.mtime}`;

let running = false;
/** Upload today's database copy and bring the files mirror up to date. Returns the result recorded in status().last. */
async function backupNow({ reason = 'manual', staff = null, ip = null, now = null } = {}) {
  const at = () => now || db.now();
  if (!connected()) fail(409, 'gdrive_off', 'Connect Google Drive first.');
  if (running) fail(409, 'gdrive_busy', 'A backup to Google Drive is already running.');
  running = true;
  const t0 = Date.now();
  const s0 = state();
  try {
    const token = await accessToken();
    if (!(await folderAlive(token, s0.folder_id)) || !(await folderAlive(token, s0.files_folder_id))) {
      // the folder was deleted or moved to the bin in Drive: start a new one rather than fail every night
      const folderId = (await folderAlive(token, s0.folder_id)) ? s0.folder_id : await createFolder(token, 'Nexus7 Arena backups');
      save({ folder_id: folderId, files_folder_id: await createFolder(token, 'files', folderId) });
    }
    const s = state();
    // 1. database
    const snap = snapshot();
    const rows = Object.values(snap.tables).reduce((n, t) => n + t.rows.length, 0);
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(snap)), { level: 6 });
    const p = time.parts(at());
    const stamp = `${p.ymd}-${time.pad(p.hh)}${time.pad(p.mm)}${time.pad(new Date().getUTCSeconds())}`;
    const name = `nexus7-database-${stamp}.json.gz`;
    const up = await upload(token, { name, parent: s.folder_id, buf: gz, mime: 'application/gzip', props: { nx7: 'db', rows: String(rows), app: snap.app_version } });
    // keep the newest `keep` database copies (only our own files in our own folder)
    const copies = (await list(token, `'${q(s.folder_id)}' in parents and trashed = false and mimeType != '${FOLDER}'`)).filter((f) => DB_NAME.test(f.name)).sort((a, b) => (a.name < b.name ? 1 : -1));
    let pruned = 0;
    for (const f of copies.slice(s.keep)) { await remove(token, f.id); pruned++; }
    // 2. files mirror
    const local = localFiles();
    const remote = await list(token, `'${q(s.files_folder_id)}' in parents and trashed = false`);
    const byPath = new Map();
    for (const f of remote) { const k = (f.appProperties && f.appProperties.p) || f.name; if (byPath.has(k)) await remove(token, f.id); else byPath.set(k, f); } // a doubled copy (interrupted run) is tidied
    let uploaded = 0, upBytes = 0, deleted = 0;
    const todo = local.filter((f) => { const r = byPath.get(f.path); return !r || (r.appProperties && r.appProperties.s) !== sig(f); });
    for (const f of todo.slice(0, MAX_UPLOAD_PER_RUN)) {
      const buf = fs.readFileSync(f.full);
      await upload(token, { name: f.path, parent: s.files_folder_id, buf, props: { nx7: 'file', p: f.path.length <= 100 ? f.path : '', s: sig(f) } });
      const old = byPath.get(f.path);
      if (old) await remove(token, old.id);
      uploaded++; upBytes += buf.length;
    }
    const here = new Set(local.map((f) => f.path));
    for (const [k, r] of byPath) if (!here.has(k)) { await remove(token, r.id); deleted++; } // removed here (e.g. 30-day screenshot deletion) → removed in Drive
    const pending = Math.max(0, todo.length - MAX_UPLOAD_PER_RUN);
    const last = { at: at(), ok: true, reason, file: name, bytes: gz.length, rows, kept: Math.min(copies.length, s.keep), pruned, files: local.length, uploaded, uploaded_bytes: upBytes, deleted, pending, ms: Date.now() - t0, id: up && up.id };
    save({ last, last_ok_at: at(), fails: 0, next_try_at: pending ? at() + 60 : 0, pending_files: pending });
    audit.log(staff ? { type: 'staff', id: staff.id } : { type: 'system', id: null }, 'backup.drive', 'system', 'gdrive', null, { file: name, rows, bytes: gz.length, uploaded, deleted, pending }, null, ip);
    return last;
  } catch (e) {
    const fails = (state().fails || 0) + 1;
    const last = { at: at(), ok: false, reason, error: String(e.message || e).slice(0, 300), ms: Date.now() - t0 };
    save({ last, fails, next_try_at: at() + RETRY_MIN * 60 });
    console.error('[drive backup] failed:', last.error);
    if (fails === 1 || fails % 6 === 0) { // tell the staff once, then again every ~3 hours while it keeps failing
      try { require('./notify').staffAlert('system', 'Google Drive backup failed', `${last.error} — it is tried again every ${RETRY_MIN} minutes. Admin → Backup & recovery.`, '/admin/#/backups'); } catch { /* the backup error is what matters */ }
    }
    if (e.status) throw e;
    const err = new Error(last.error); err.status = 502; err.code = 'gdrive_failed'; err.expose = true; throw err;
  } finally { running = false; }
}

/** Called every minute (PC timer, shared-hosting cron, Cloudflare alarm). Returns a promise only when it started a run. */
function tick(nowSec = db.now()) {
  try {
    if (running || !connected()) return null;
    const s = state();
    if (!s.enabled) return null;
    if (s.next_try_at && nowSec < s.next_try_at) return null;
    const p = time.parts(nowSec), lp = s.last_ok_at ? time.parts(s.last_ok_at) : null;
    const doneToday = lp && lp.date === p.date && lp.minute >= RUN_AFTER_MIN;
    const due = s.pending_files > 0 || (p.minute >= RUN_AFTER_MIN && !doneToday) || (!s.last_ok_at && !s.last);
    if (!due) return null;
    return backupNow({ reason: s.pending_files > 0 ? 'files' : 'daily', now: nowSec }).catch(() => null); // failures are recorded in status
  } catch (e) { console.error('[drive backup] tick:', e.message); return null; }
}

// ---------------------------------------------------------------- restore (PC / Node host)
function isFresh() {
  try {
    const d = db.get();
    const real = (t) => { try { return d.prepare(`SELECT COUNT(*) n FROM "${t}" WHERE COALESCE(is_sample, 0) = 0`).get().n; } catch { return d.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n; } };
    // payments of SAMPLE bookings / teams are sample too; any real venue with payments also has real customers or bookings
    const pays = d.prepare('SELECT COUNT(*) n FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE COALESCE(b.is_sample, 0) = 0').get().n;
    return real('customers') === 0 && real('bookings') === 0 && pays === 0; // SAMPLE data does not count as real data
  } catch { return false; }
}

async function listBackups() {
  if (!connected()) fail(409, 'gdrive_off', 'Connect Google Drive first.');
  const token = await accessToken();
  const s = state();
  const files = (await list(token, `'${q(s.folder_id)}' in parents and trashed = false and mimeType != '${FOLDER}'`)).filter((f) => DB_NAME.test(f.name));
  return files.sort((a, b) => (a.name < b.name ? 1 : -1)).map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0, created: f.createdTime, rows: Number(f.appProperties && f.appProperties.rows) || null, app: (f.appProperties && f.appProperties.app) || '' }));
}

/** Check a parsed backup and build a complete new SQLite file from it (nothing current is touched). */
function buildDatabase(snap, file) {
  if (!snap || snap.format !== FORMAT || snap.version !== 1 || !Array.isArray(snap.objects) || !snap.tables) throw Object.assign(new Error('That file is not a Nexus7 Arena backup.'), { status: 400 });
  const mine = fs.readdirSync(path.join(__dirname, '..', 'db', 'migrations')).filter((f) => /\.(sql|js)$/.test(f));
  const missing = (snap.migrations || []).filter((m) => !mine.includes(m));
  if (missing.length) throw Object.assign(new Error(`This backup is from a newer version of Nexus7 (${snap.app_version}). Update this installation first, then restore.`), { status: 409 });
  for (const t of ['bookings', 'payments', 'customers', 'staff', 'settings']) if (!snap.tables[t]) throw Object.assign(new Error(`The backup has no ${t} table.`), { status: 400 });
  const Database = require('better-sqlite3');
  for (const f of [file, file + '-wal', file + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
  const b = new Database(file);
  try {
    b.pragma('journal_mode = WAL'); b.pragma('foreign_keys = OFF');
    for (const o of snap.objects.filter((x) => x.type === 'table')) b.exec(o.sql);
    let rows = 0;
    for (const o of snap.objects.filter((x) => x.type === 'table')) {
      const t = snap.tables[o.name];
      if (!t || !t.rows.length) continue;
      const ins = b.prepare(`INSERT INTO "${o.name}" (${t.columns.map((c) => `"${c}"`).join(', ')}) VALUES (${t.columns.map(() => '?').join(', ')})`);
      b.transaction(() => { for (const r of t.rows) ins.run(...r.map(dec)); })();
      rows += t.rows.length;
    }
    if (snap.sequence && snap.sequence.length) { b.exec('DELETE FROM sqlite_sequence'); const st = b.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)'); for (const s of snap.sequence) st.run(s.name, s.seq); }
    for (const o of snap.objects.filter((x) => x.type !== 'table')) b.exec(o.sql);
    b.pragma('foreign_keys = ON');
    const bad = b.pragma('foreign_key_check');
    if (bad.length) throw new Error(`The backup has ${bad.length} broken link(s); nothing was replaced.`);
    if (b.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The rebuilt database failed the integrity check; nothing was replaced.');
    b.pragma('wal_checkpoint(TRUNCATE)');
    return rows;
  } finally { b.close(); }
}

/** Put a built database file in place of the current one (the current one is kept), then bring it up to this version. */
function swapIn(file, keepDrive) {
  const dataDir = path.dirname(config.dbPath);
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const kept = path.join(dataDir, 'backups', `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  try { db.get().pragma('wal_checkpoint(TRUNCATE)'); } catch { /* not open */ }
  db.close();
  if (fs.existsSync(config.dbPath)) fs.copyFileSync(config.dbPath, kept);
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(config.dbPath + ext)) fs.unlinkSync(config.dbPath + ext);
  fs.renameSync(file, config.dbPath);
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(file + ext)) fs.unlinkSync(file + ext);
  db.get();
  require('../scripts/migrate')({ quiet: true }); // an older backup is brought up to this version
  if (keepDrive) for (const [k, v] of Object.entries(keepDrive)) if (v !== undefined && v !== '') settings.set(k, v); // stay connected to Drive
  return fs.existsSync(kept) ? kept : null;
}

/** Restore the chosen Drive backup (database + the files mirror). */
async function restoreFromDrive(fileId, { confirm = '', staff, ip }) {
  if (config.platform === 'cloudflare') fail(409, 'gdrive_restore_here', 'Restoring runs on the new host (a PC or Node hosting). On Cloudflare the data is already here.');
  if (!connected()) fail(409, 'gdrive_off', 'Connect Google Drive first.');
  if (running) fail(409, 'gdrive_busy', 'A backup is running. Try again in a minute.');
  if (!isFresh() && confirm !== 'REPLACE ALL DATA') fail(409, 'gdrive_confirm', 'This installation already has real customers, bookings or payments. Type REPLACE ALL DATA to replace them with the backup (the current data is kept as a file).');
  running = true;
  try {
    const token = await accessToken();
    const s = state();
    const all = await listBackups();
    const pick = all.find((f) => f.id === String(fileId || '')) || null;
    if (!pick) fail(404, 'not_found', 'That backup is not in the Nexus7 Arena backups folder.');
    const snap = JSON.parse(zlib.gunzipSync(await download(token, pick.id)).toString('utf8'));
    const tmp = config.dbPath + '.from-drive';
    const rows = buildDatabase(snap, tmp);
    // files: download what is missing or different here (files already present with the same size are kept)
    const remote = await list(token, `'${q(s.files_folder_id)}' in parents and trashed = false`);
    let files = 0, bytes = 0;
    for (const f of remote) {
      const p = (f.appProperties && f.appProperties.p) || f.name;
      const w = places().find(([pre]) => p.startsWith(pre));
      if (!w || p.includes('..')) continue;
      const to = path.join(w[1], ...p.slice(w[0].length).split('/'));
      if (!to.startsWith(w[1] + path.sep)) continue;
      if (fs.existsSync(to) && fs.statSync(to).size === Number(f.size)) continue;
      const buf = await download(token, f.id);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to + '.tmp', buf); fs.renameSync(to + '.tmp', to);
      files++; bytes += buf.length;
    }
    const keepDrive = { gdrive: secret('gdrive'), gdrive_client_secret: secret('gdrive_client_secret'), gdrive_refresh_token: secret('gdrive_refresh_token') };
    const kept = swapIn(tmp, keepDrive);
    audit.log({ type: 'staff', id: staff.id }, 'backup.restore', 'system', 'gdrive', null, { file: pick.name, rows, files, bytes, previous: kept && path.basename(kept) }, null, ip);
    return { restored: pick.name, rows, files, bytes, previous: kept && path.basename(kept), app_version: snap.app_version, created_at: snap.created_at };
  } finally { running = false; }
}

/** Offline restore from a downloaded backup file (scripts/restore-backup.js); `filesDir` = a downloaded "files" folder. */
function restoreFromFile(gzFile, filesDir = '') {
  const snap = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzFile)).toString('utf8'));
  const tmp = config.dbPath + '.from-file';
  const rows = buildDatabase(snap, tmp);
  let files = 0;
  if (filesDir && fs.existsSync(filesDir)) {
    // Google Drive names each mirrored file by its full path (/data/payment-screenshots/…); a Drive folder download keeps
    // those names, with "/" written as "_" by some systems — both are accepted.
    for (const name of fs.readdirSync(filesDir)) {
      const p = name.startsWith('/') ? name : FILE_PREFIXES.map((pre) => [pre, pre.replace(/\//g, '_')]).reduce((acc, [pre, alt]) => (name.startsWith(alt) ? pre + name.slice(alt.length) : acc), '');
      const w = p && places().find(([pre]) => p.startsWith(pre));
      if (!w || p.includes('..')) continue;
      const to = path.join(w[1], ...p.slice(w[0].length).split('/'));
      if (!to.startsWith(w[1] + path.sep)) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(filesDir, name), to); files++;
    }
  }
  const kept = swapIn(tmp, { gdrive: secret('gdrive'), gdrive_client_secret: secret('gdrive_client_secret'), gdrive_refresh_token: secret('gdrive_refresh_token') });
  return { rows, files, previous: kept, app_version: snap.app_version, created_at: snap.created_at };
}

module.exports = { status, setClient, connect, disconnect, setOptions, backupNow, tick, listBackups, restoreFromDrive, restoreFromFile, snapshot, buildDatabase, localFiles, isFresh, SCOPE, _reset: () => { cachedToken = null; running = false; } };
