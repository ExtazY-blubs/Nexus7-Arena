#!/usr/bin/env node
'use strict';
// Applies db/migrations/*.sql and *.js in filename order, once each.
const fs = require('fs');
const path = require('path');
const db = require('../src/db');

function migrate({ quiet = false } = {}) {
  const d = db.get();
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  const done = new Set(d.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => /\.(sql|js)$/.test(f)).sort();
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const mod = f.endsWith('.js') ? require(path.join(dir, f)) : null;
    // Table rebuilds (changing CHECK constraints) must run with foreign keys off; integrity is verified after.
    const rebuilds = !!(mod && mod.rebuildsTables);
    if (rebuilds) d.pragma('foreign_keys = OFF');
    const run = d.transaction(() => {
      if (!mod) d.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
      else mod(d, db.now());
      if (rebuilds) {
        const bad = d.pragma('foreign_key_check');
        if (bad.length) throw new Error(`${f}: foreign key check failed: ${JSON.stringify(bad.slice(0, 5))}`);
      }
      d.prepare('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)').run(f, db.now());
    });
    try { run(); } finally { if (rebuilds) d.pragma('foreign_keys = ON'); }
    applied++;
    if (!quiet) console.log('applied', f);
  }
  if (!quiet) console.log(applied ? `${applied} migration(s) applied.` : 'Database is up to date.');
}

if (require.main === module) {
  migrate();
  db.close();
}
module.exports = migrate;
