'use strict';
// Cloudflare replacement for scripts/migrate.js: the same db/migrations files, embedded in the bundle at build time
// (tools/build-worker.mjs writes migrations.gen.js), applied once each inside a real transaction.
const db = require('./db');
const { list, snapshot } = require('../migrations.gen');

function migrate() {
  const d = db.get();
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  let done = new Set(d.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  let applied = 0;
  if (!done.size && !d.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'`).get()) {
    // brand-new database: the schema + default rows of a fresh Node install, in one transaction
    d.transaction(() => {
      d.exec(snapshot.schema);
      d.exec(snapshot.seed);
      const ins = d.prepare('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)');
      for (const n of snapshot.names) ins.run(n, db.now());
    })();
    done = new Set(snapshot.names);
    applied = snapshot.names.length;
  }
  for (const m of list) {
    if (done.has(m.name)) continue;
    d.transaction(() => {
      if (m.mod && m.mod.rebuildsTables) d.pragma('foreign_keys = OFF'); // deferred until commit on Cloudflare
      if (m.sql != null) d.exec(m.sql); else m.mod(d, db.now());
      if (m.mod && m.mod.rebuildsTables) {
        const bad = d.pragma('foreign_key_check');
        if (bad.length) throw new Error(`${m.name}: foreign key check failed: ${JSON.stringify(bad.slice(0, 5))}`);
      }
      d.prepare('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)').run(m.name, db.now());
    })();
    applied++;
  }
  return applied;
}
module.exports = migrate;
