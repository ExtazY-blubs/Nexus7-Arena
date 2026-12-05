#!/usr/bin/env node
'use strict';
// One-time move of this PC's data to the Cloudflare version (database rows + payment screenshots, chat files, uploaded
// photos and brand files). Run it ONCE on the PC that runs Nexus7 today, after the Cloudflare site is deployed:
//
//   1. On Cloudflare set a long random import token (32+ characters) — it switches the import door on:
//        cd cloudflare && npx wrangler secret put IMPORT_TOKEN -c wrangler.api.toml
//   2. Here (the token is read from the environment, never from the command line):
//        Windows:  set NX7_IMPORT_TOKEN=<the same token>   &&  node scripts/move-to-cloudflare.js https://<your-site>
//        Mac/Linux: NX7_IMPORT_TOKEN=<token> node scripts/move-to-cloudflare.js https://<your-site>
//   3. Afterwards switch the door off again:  npx wrangler secret delete IMPORT_TOKEN -c wrangler.api.toml
//
// Safe to run again: it remembers what was sent (data/cloudflare-move.json) and continues from there. The PC database is
// only read, never changed. Nothing is deleted on Cloudflare except sample rows of a fresh, empty site that this PC does not have.
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const base = String(process.argv[2] || '').replace(/\/+$/, '');
const token = process.env.NX7_IMPORT_TOKEN || '';
const overwrite = process.argv.includes('--overwrite');
if (!/^https?:\/\/[^/]+$/.test(base) || token.length < 32) {
  console.error('Usage: NX7_IMPORT_TOKEN=<32+ characters> node scripts/move-to-cloudflare.js https://your-site [--overwrite]');
  process.exit(2);
}
const progressFile = path.join(path.dirname(config.dbPath), 'cloudflare-move.json');
const progress = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, 'utf8')) : { begun: false, tables: {}, files: {} };
const save = () => fs.writeFileSync(progressFile, JSON.stringify(progress, null, 1));

async function call(method, p, body, type = 'application/json') {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(base + '/api/_import/' + p, {
        method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': type } : {}) },
        body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
        signal: AbortSignal.timeout(120000),
      });
      const text = await res.text();
      let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
      if (res.status === 404) throw Object.assign(new Error('The import door is closed: IMPORT_TOKEN is not set on Cloudflare, or the token here is different.'), { fatal: true });
      if (!res.ok) throw Object.assign(new Error(`${method} ${p}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 400)}`), { fatal: res.status < 500 && res.status !== 429 });
      return data;
    } catch (e) {
      if (e.fatal || attempt >= 5) throw e;
      console.log(`  (retrying in ${attempt * 5} s: ${e.message})`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}

const enc = (v) => (Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : typeof v === 'bigint' ? Number(v) : v);

async function main() {
  const Database = require('better-sqlite3');
  const db = new Database(config.dbPath, { readonly: true, fileMustExist: true });
  console.log(`Moving ${config.dbPath} -> ${base}`);

  const remote = await call('GET', 'status');
  const mine = db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map((r) => r.name);
  const missingThere = mine.filter((m) => !remote.migrations.includes(m)), missingHere = remote.migrations.filter((m) => !mine.includes(m));
  if (missingThere.length) throw new Error(`Cloudflare runs an older version (missing ${missingThere.join(', ')}). Deploy the latest version first.`);
  if (missingHere.length) throw new Error(`This PC runs an older version (missing ${missingHere.join(', ')}). Update the PC first (Admin > System > Update), then run this again.`);

  if (!progress.begun) {
    if (!remote.fresh && !overwrite) throw new Error('The Cloudflare site already has customers, bookings or payments. Nothing was changed. (Use --overwrite only if you are sure.)');
    await call('POST', 'begin' + (overwrite ? '?overwrite=yes' : ''), {});
    // tables that already hold sample rows on Cloudflare: rows the PC does not have are removed at the end
    progress.sampleTables = Object.keys(remote.tables).filter((t) => remote.tables[t] > 0 && !remote.append_only.includes(t));
    progress.begun = true; save();
  }

  // ---- rows
  const skip = new Set(['schema_migrations', 'rate_limits', 'sqlite_sequence']);
  const names = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((r) => r.name).filter((t) => !skip.has(t) && remote.tables[t] !== undefined);
  // parents before children (foreign keys are checked at the end of every chunk); tables that point at each other
  // (a cycle, e.g. payments <-> received_payments) are sent together in one request
  const deps = new Map(names.map((t) => [t, db.prepare(`PRAGMA foreign_key_list("${t}")`).all().map((f) => f.table).filter((x) => x !== t && names.includes(x))]));
  const groups = []; // Tarjan: strongly connected components come out children-last
  { let i = 0; const idx = new Map(), low = new Map(), st = [], on = new Set();
    const sc = (v) => { idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
      for (const w of deps.get(v)) { if (!idx.has(w)) { sc(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w))); }
      if (low.get(v) === idx.get(v)) { const g = []; let w; do { w = st.pop(); on.delete(w); g.push(w); } while (w !== v); groups.push(g.sort()); } };
    for (const t of names) if (!idx.has(t)) sc(t); }
  let rowsTotal = 0;
  const colsOf = (t) => db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
  const countOf = (t) => db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
  for (const g of groups) {
    if (g.length > 1) { // a cycle: everything in one request
      const key = g.join('+');
      if (progress.tables[key]) continue;
      const batches = g.map((t) => ({ table: t, columns: colsOf(t), rows: db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw(true).all().map((r) => r.map(enc)) }));
      await call('POST', 'rows', { batches });
      for (const b of batches) rowsTotal += b.rows.length;
      progress.tables[key] = true; save();
      console.log(`  ${g.join(' + ')}: ${batches.map((b) => b.rows.length).join(' + ')}`);
      continue;
    }
    const t = g[0];
    const cols = colsOf(t), n = countOf(t);
    let done = progress.tables[t] || 0;
    if (done >= n) continue;
    const st = db.prepare(`SELECT * FROM "${t}" ORDER BY rowid LIMIT ? OFFSET ?`).raw(true);
    while (done < n) {
      // chunks of up to 400 rows / ~4 MB
      const batch = [];
      let bytes = 0;
      for (const r of st.all(400, done)) {
        const row = r.map(enc);
        bytes += JSON.stringify(row).length;
        batch.push(row);
        if (bytes > 4e6) break;
      }
      if (!batch.length) break;
      await call('POST', 'rows', { table: t, columns: cols, rows: batch });
      done += batch.length; rowsTotal += batch.length;
      progress.tables[t] = done; save();
      process.stdout.write(`\r  ${t}: ${done}/${n}        `);
    }
    process.stdout.write('\n');
  }
  console.log(`  rows sent: ${rowsTotal}`);

  // ---- files
  const dataDir = path.dirname(config.dbPath);
  const shotDir = process.env.PAYMENT_SHOT_DIR ? path.resolve(process.env.PAYMENT_SHOT_DIR) : path.join(dataDir, 'payment-screenshots');
  const sets = [
    [shotDir, '/data/payment-screenshots'],
    [path.join(dataDir, 'chat-blobs'), '/data/chat-blobs'],
    [path.join(config.root, 'public', 'images', 'uploads'), '/public/images/uploads'],
    [path.join(config.root, 'public', 'brand'), '/public/brand', (rel) => !rel.includes('/')], // top-level brand files only
  ];
  let files = 0, bytes = 0;
  for (const [dir, to, keep] of sets) {
    if (!fs.existsSync(dir)) continue;
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(dir)) {
      const rel = path.relative(dir, f).split(path.sep).join('/');
      if (rel.endsWith('.tmp') || (keep && !keep(rel))) continue;
      const st = fs.statSync(f);
      const key = `${to}/${rel}`;
      if (progress.files[key] === st.size) continue;
      await call('PUT', 'file?path=' + encodeURIComponent(key), fs.readFileSync(f), 'application/octet-stream');
      progress.files[key] = st.size; save();
      files++; bytes += st.size;
      process.stdout.write(`\r  files: ${files} (${(bytes / 1048576).toFixed(1)} MB)        `);
    }
  }
  process.stdout.write('\n');

  const keep = {};
  for (const t of progress.sampleTables || []) {
    const pk = db.prepare(`PRAGMA table_info("${t}")`).all().filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    if (pk.length && names.includes(t)) keep[t] = db.prepare(`SELECT ${pk.map((c) => `"${c}"`).join(', ')} FROM "${t}"`).raw(true).all();
  }
  const fin = await call('POST', 'finish', { keep });
  if (Object.keys(fin.removed || {}).length) console.log(`  sample rows removed: ${JSON.stringify(fin.removed)}`);
  console.log(`Done. Cloudflare now has ${fin.tables.customers} customers, ${fin.tables.bookings} bookings, ${fin.tables.payments} payments.`);
  console.log('Next: switch the import door off:  cd cloudflare && npx wrangler secret delete IMPORT_TOKEN -c wrangler.api.toml');
}

main().catch((e) => { console.error('\nStopped: ' + e.message + '\nRun the same command again to continue from here.'); process.exit(1); });
