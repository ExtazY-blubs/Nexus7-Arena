#!/usr/bin/env node
'use strict';
// Create a staff account. Usage:
//   node scripts/create-superadmin.js                       (interactive, creates a Super Admin)
//   node scripts/create-superadmin.js --username owner --name "Owner" --role super_admin --email owner@example.com
// The password is always typed interactively (or via NX7_ADMIN_PASSWORD for automation) so it never lands in shell history.
const readline = require('readline');
const migrate = require('./migrate');
const db = require('../src/db');
const auth = require('../src/auth');
const audit = require('../src/audit');
const perms = require('../src/permissions');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// One reader for all questions (a reader per question loses typed-ahead or piped lines).
let rl = null;
let hideFor = null;
function ask(q, hidden = false) {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    const write = rl._writeToOutput ? rl._writeToOutput.bind(rl) : null;
    // Hide password characters: only the prompt itself is echoed while hideFor is set.
    if (write) rl._writeToOutput = (s) => { if (hideFor && !s.includes(hideFor)) return; write(s); };
  }
  if (!ask.queue) {
    ask.queue = []; ask.waiting = null;
    rl.on('line', (l) => { if (ask.waiting) { const w = ask.waiting; ask.waiting = null; w(l); } else ask.queue.push(l); });
    rl.on('close', () => { if (ask.waiting) { const w = ask.waiting; ask.waiting = null; w(''); } });
  }
  hideFor = hidden ? q : null;
  rl.setPrompt(q); rl.prompt();
  return new Promise((resolve) => {
    const finish = (a) => { if (hidden && process.stdin.isTTY) process.stdout.write('\n'); hideFor = null; resolve(String(a).trim()); };
    if (ask.queue.length) finish(ask.queue.shift()); else ask.waiting = finish;
  });
}
const done = () => { if (rl) rl.close(); };

(async () => {
  migrate({ quiet: true });
  const username = (arg('username') || await ask('Username: ')).toLowerCase();
  const name = arg('name') || await ask('Full name: ');
  const role = arg('role') || 'super_admin';
  // Optional private e-mail: lets this person sign in with it and receive password-reset links. Never shown publicly.
  const emailRaw = arg('email') !== undefined ? arg('email') : await ask('E-mail (optional, private — press Enter to skip): ');
  const email = emailRaw ? require('../src/util').normEmail(emailRaw) : null;
  if (emailRaw && !email) { console.error('That e-mail address does not look right.'); done(); process.exit(1); }
  if (email && db.get().prepare('SELECT 1 FROM staff WHERE lower(email) = ?').get(email)) { console.error('Another staff account already uses that e-mail.'); done(); process.exit(1); }
  if (!perms.exists(role)) { console.error('Unknown role. Use one of:', perms.roles().map((r) => r.code).join(', ')); done(); process.exit(1); }
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) { console.error('Username: 3-40 chars, letters/numbers/._-'); done(); process.exit(1); }
  let pw = process.env.NX7_ADMIN_PASSWORD;
  if (!pw) {
    pw = await ask('Password (min 12 chars): ', true);
    const again = await ask('Repeat password: ', true);
    if (pw !== again) { console.error('Passwords do not match.'); done(); process.exit(1); }
  }
  if (pw.length < 12) { console.error('Staff passwords must be at least 12 characters.'); done(); process.exit(1); }
  if (db.get().prepare('SELECT 1 FROM staff WHERE lower(username) = ?').get(username)) { console.error('That username already exists.'); done(); process.exit(1); }
  const hash = await auth.hashPassword(pw);
  const t = db.now();
  const id = db.get().prepare(`INSERT INTO staff(full_name, username, email, password_hash, role, status, joined_at, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
    .run(name || username, username, email, hash, role, t, t).lastInsertRowid;
  audit.log({ type: 'system', id: null }, 'staff.create', 'staff', id, null, { username, role }, 'Created from command line');
  const gate = require('../src/adminGate');
  console.log(`Created ${perms.roleLabel(role)} "${username}"${email ? ' (sign-in e-mail saved)' : ''}.`);
  console.log('Change the password any time: Admin panel > My account > Change password.');
  console.log(`Sign in (every role, the Super Admin too): ${gate.entranceUrl()}  — the footer "Staff login" link.`);
  console.log('Opening /admin directly shows "page not found"; the admin panel lives at this address.');
  done();
  db.close();
})();
