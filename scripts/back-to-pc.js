#!/usr/bin/env node
'use strict';
// Bring the Nexus7 data back from Cloudflare to this PC (the opposite of scripts/move-to-cloudflare.js), so the site can
// run on the PC again exactly as before — with today's customers, bookings, payments, screenshots and photos.
//
//   1. On Cloudflare switch the import door on (a long random token, 32+ characters):
//        cd cloudflare && npx wrangler secret put IMPORT_TOKEN -c wrangler.api.toml
//   2. Stop Nexus7 on this PC if it is running, then (the token is read from the environment, never the command line):
//        Windows:   set NX7_IMPORT_TOKEN=<the same token>  &&  npm run go-pc -- https://<your-site>
//        Mac/Linux: NX7_IMPORT_TOKEN=<token> npm run go-pc -- https://<your-site>
//   3. Start Nexus7 on the PC (start-windows.bat / npm start) and point the domain back at the PC.
//   4. Switch the door off again:  cd cloudflare && npx wrangler secret delete IMPORT_TOKEN -c wrangler.api.toml
//
// Nothing is deleted: the PC's current database is kept as data/backups/before-back-to-pc-<time>.db, and Cloudflare is only
// read. The new database is an exact copy (same tables, rows, ids, triggers); it replaces the old one only when complete.
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const base = String(process.argv[2] || '').replace(/\/+$/, '');
const token = process.env.NX7_IMPORT_TOKEN || '';
if (!/^https?:\/\/[^/]+$/.test(base) || token.length < 32) {
  console.error('Usage: NX7_IMPORT_TOKEN=<32+ characters> npm run go-pc -- https://your-site');
  process.exit(2);
}

async function call(p, raw = false) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(base + '/api/_import/' + p, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120000) });
      if (res.status === 404 && !raw) throw Object.assign(new Error('The import door is closed: IMPORT_TOKEN is not set on Cloudflare, or the token here is different.'), { fatal: true });
      if (!res.ok) throw Object.assign(new Error(`GET ${p}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`), { fatal: res.status < 500 && res.status !== 429 });
      return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
    } catch (e) {
      if (e.fatal || attempt >= 5) throw e;
      console.log(`  (retrying in ${attempt * 5} s: ${e.message})`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}
const dec = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? Buffer.from(v.$b64, 'base64') : v);

async function pcIsRunning() {
  try { await fetch(`http://127.0.0.1:${config.port}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

async function main() {
  if (await pcIsRunning()) throw new Error(`Nexus7 is running on this PC (port ${config.port}). Stop it first, then run this again.`);
  const Database = require('better-sqlite3');
  const schema = await call('export/schema');

  // the PC program must know every change Cloudflare's database has (same version or newer)
  const mine = fs.readdirSync(path.join(__dirname, '..', 'db', 'migrations')).filter((f) => /\.(sql|js)$/.test(f));
  const missing = schema.migrations.filter((m) => !mine.includes(m));
  if (missing.length) throw new Error(`This PC runs an older version (missing ${missing.join(', ')}). Update the PC first (npm run update), then run this again.`);

  const dataDir = path.dirname(config.dbPath);
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const tmp = config.dbPath + '.from-cloudflare';
  for (const f of [tmp, tmp + '-wal', tmp + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f); // an unfinished earlier try
  const db = new Database(tmp);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = OFF');
  console.log(`Copying ${base} -> ${config.dbPath}`);

  // tables first, rows, then indexes and triggers (so no trigger runs while the copy is loaded)
  for (const o of schema.objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  let total = 0;
  for (const o of schema.objects.filter((x) => x.type === 'table')) {
    let after = 0, n = 0, ins = null;
    for (;;) {
      const page = await call(`export/rows?table=${encodeURIComponent(o.name)}&after=${after}&limit=1000`);
      if (!page.rows.length) break;
      ins = ins || db.prepare(`INSERT INTO "${o.name}" (${page.columns.map((c) => `"${c}"`).join(', ')}) VALUES (${page.columns.map(() => '?').join(', ')})`);
      db.transaction(() => { for (const r of page.rows) ins.run(...r.map(dec)); })();
      n += page.rows.length; after = page.last;
      process.stdout.write(`\r  ${o.name}: ${n}/${schema.counts[o.name]}        `);
    }
    if (n) process.stdout.write('\n');
    if (n !== schema.counts[o.name]) throw new Error(`${o.name}: got ${n} rows, Cloudflare has ${schema.counts[o.name]}. Run again.`);
    total += n;
  }
  if (schema.sequence.length) {
    db.exec('DELETE FROM sqlite_sequence');
    const st = db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)');
    for (const s of schema.sequence) st.run(s.name, s.seq);
  }
  for (const o of schema.objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  db.pragma('foreign_keys = ON');
  const bad = db.pragma('foreign_key_check');
  if (bad.length) throw new Error(`The copy has ${bad.length} broken links (${JSON.stringify(bad.slice(0, 3))}). Nothing was replaced.`);
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The copy failed the integrity check. Nothing was replaced.');
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  console.log(`  rows copied: ${total}`);

  // files: screenshots, chat files, uploaded photos, brand files (PC files that Cloudflare does not have are kept)
  const shotDir = process.env.PAYMENT_SHOT_DIR ? path.resolve(process.env.PAYMENT_SHOT_DIR) : path.join(dataDir, 'payment-screenshots');
  const where = [['/data/payment-screenshots/', shotDir], ['/data/chat-blobs/', path.join(dataDir, 'chat-blobs')],
    ['/public/images/uploads/', path.join(config.root, 'public', 'images', 'uploads')], ['/public/brand/', path.join(config.root, 'public', 'brand')]];
  const { files } = await call('export/files');
  let got = 0, bytes = 0;
  for (const f of files) {
    const w = where.find(([pre]) => f.path.startsWith(pre));
    if (!w) continue;
    const to = path.join(w[1], ...f.path.slice(w[0].length).split('/'));
    if (!to.startsWith(w[1] + path.sep)) continue;
    if (fs.existsSync(to) && fs.statSync(to).size === f.size) continue;
    const buf = await call('export/file?path=' + encodeURIComponent(f.path), true);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to + '.tmp', buf); fs.renameSync(to + '.tmp', to);
    got++; bytes += buf.length;
    process.stdout.write(`\r  files: ${got} (${(bytes / 1048576).toFixed(1)} MB)        `);
  }
  if (got) process.stdout.write('\n');

  // swap in the copy; the old database stays as a backup
  if (fs.existsSync(config.dbPath)) {
    const old = new Database(config.dbPath); old.pragma('wal_checkpoint(TRUNCATE)'); old.close();
    const keep = path.join(dataDir, 'backups', `before-back-to-pc-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    fs.renameSync(config.dbPath, keep);
    for (const x of ['-wal', '-shm']) if (fs.existsSync(config.dbPath + x)) fs.renameSync(config.dbPath + x, keep + x);
    console.log(`  old PC database kept as ${path.relative(config.root, keep)}`);
  }
  fs.renameSync(tmp, config.dbPath);
  for (const x of ['-wal', '-shm']) if (fs.existsSync(tmp + x)) fs.unlinkSync(tmp + x);
  const c = new Database(config.dbPath, { readonly: true });
  const n = (t) => c.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
  console.log(`Done. The PC now has ${n('customers')} customers, ${n('bookings')} bookings, ${n('payments')} payments.`);
  c.close();
  console.log('Next: start Nexus7 on the PC, point the domain back at it, and switch the import door off:');
  console.log('  cd cloudflare && npx wrangler secret delete IMPORT_TOKEN -c wrangler.api.toml');
}

main().catch((e) => { console.error('\nStopped: ' + e.message + '\nThe PC database was not changed. Run the same command again.'); process.exit(1); });
