'use strict';
// Exports (from the owner's AI Studio site): the database as JSON and the source code as one Markdown file.
// Secrets never leave: password hashes, 2FA secrets, session / OTP / reset tokens, API keys, the hidden admin address
// and the SMS webhook token are removed; .env, data/, backups and uploads are never part of the code export.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const config = require('./config');
const settings = require('./settings');

const SKIP_TABLES = new Set(['sessions', 'otp_codes', 'password_resets', 'rate_limits', 'staff_invites', 'schema_migrations']);
const REDACT_COLS = { staff: ['password_hash', 'totp_secret'], customers: ['password_hash'], vouchers: ['qr_token'] };

function databaseJson() {
  const d = db.get();
  const tables = d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((r) => r.name).filter((n) => !SKIP_TABLES.has(n));
  const out = {};
  let total = 0;
  for (const t of tables) {
    let rows = d.prepare(`SELECT * FROM "${t}"`).all();
    const red = REDACT_COLS[t] || [];
    if (red.length) rows = rows.map((r) => { const c = { ...r }; for (const k of red) if (k in c) c[k] = c[k] == null ? null : '[removed]'; return c; });
    if (t === 'settings') rows = rows.filter((r) => !settings.SECRET_KEYS.includes(r.key));
    out[t] = rows; total += rows.length;
  }
  return { exported_at: new Date().toISOString(), app: 'Nexus7 Arena', version: require('../package.json').version, totalTables: tables.length, totalRecords: total,
    note: 'Passwords, 2FA secrets, tokens, API keys and the hidden admin address are removed. Restore real data from a .db backup, not from this file.', tables: out };
}

const CODE_DIRS = ['src', 'scripts', 'db', 'tests', 'config', 'public/assets', 'public/admin', 'public/account'];
const CODE_FILES = ['package.json', 'server.js', '.env.example', '.gitignore', 'README.md', 'STATUS.md', 'start-windows.bat', 'start-mac-linux.sh', 'autostart-on-windows.bat', 'autostart-off-windows.bat', 'allow-phone-windows.bat'];
const TEXT = /\.(js|json|sql|css|html|md|sh|bat|txt|webmanifest|ts|tsx)$/i;

function codeMarkdown() {
  const root = config.root;
  const files = [];
  for (const f of CODE_FILES) if (fs.existsSync(path.join(root, f))) files.push(f);
  for (const top of ['public']) for (const f of fs.readdirSync(path.join(root, top))) if (/\.(html|js|txt)$/.test(f)) files.push(`${top}/${f}`);
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r); else if (TEXT.test(e.name) && fs.statSync(path.join(root, r)).size < 1.5e6) files.push(r);
    }
  };
  CODE_DIRS.forEach(walk);
  const lang = (f) => ({ js: 'js', json: 'json', sql: 'sql', css: 'css', html: 'html', md: 'markdown', sh: 'bash', bat: 'bat', ts: 'ts', tsx: 'tsx' }[f.split('.').pop()] || 'text');
  const fence = (body) => { let f = '```'; while (body.includes(f)) f += '`'; return f; };
  let md = `# NEXUS 7 Arena — Complete Source Codebase\n\nBundled single-file export of all source and configuration files (images, the database, backups, uploads and .env secrets omitted). Version ${require('../package.json').version}, exported ${new Date().toISOString()}.\n\n## Table of Contents\n\n`;
  md += files.map((f, i) => `${i + 1}. \`${f}\``).join('\n') + '\n\n---\n\n';
  for (const f of files) {
    const body = fs.readFileSync(path.join(root, f), 'utf8');
    const fc = fence(body);
    md += `## \`${f}\`\n\n${fc}${lang(f)}\n${body.replace(/\n$/, '')}\n${fc}\n\n---\n\n`;
  }
  return { filename: `nexus7-arena-codebase-v${require('../package.json').version}.md`, files: files.length, content: md };
}

module.exports = { databaseJson, codeMarkdown };
