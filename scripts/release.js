#!/usr/bin/env node
'use strict';
/*
 * Record a release so every version stays findable and downloadable.
 *   npm run release -- 5.2 "Short description of what changed"
 * Sets package.json "version", commits, tags vX.Y locally, and adds a row to VERSIONS.md that links to the exact
 * commit (Download zip / View code), and saves versions/nexus7-vX.Y.zip. Nothing is ever deleted or rewritten: older rows and history stay as they are.
 * Push afterwards with:  git push origin main   (and, where allowed:  git push origin --tags)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const [version, ...rest] = process.argv.slice(2);
const note = rest.join(' ').trim();
if (!/^\d+\.\d+(\.\d+)?$/.test(version || '') || !note) {
  console.error('Usage: npm run release -- 5.2 "What changed"');
  process.exit(1);
}
const tag = 'v' + version;
if (git('tag', '--list', tag)) { console.error(`${tag} already exists — versions are never replaced. Pick a new number.`); process.exit(1); }

// 1. Version number in package.json (x.y → x.y.0).
const pkgFile = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
pkg.version = version.split('.').length === 2 ? version + '.0' : version;
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');

// 2. Commit the release (everything staged by the caller plus package.json), then tag it.
const ident = ['-c', 'user.name=Nexus7 Arena', '-c', 'user.email=nexus7-arena@users.noreply.github.com'];
git('add', 'package.json');
git(...ident, 'commit', '-q', '-m', `${tag}: ${note}`);
const sha = git('rev-parse', 'HEAD');
git(...ident, 'tag', '-a', tag, sha, '-m', note);

// 3. Add the row to VERSIONS.md (newest first) and commit that too.
const repo = git('remote', 'get-url', 'origin').replace(/\.git$/, '');
const vf = path.join(ROOT, 'VERSIONS.md');
let md = fs.readFileSync(vf, 'utf8');
const head = '| Version | What changed | Get it |\n|---|---|---|\n';
const row = `| **${tag}** | ${note.replace(/\|/g, '/')} | [Download zip](${repo}/archive/${sha}.zip) · [View code](${repo}/tree/${sha}) |\n`;
if (!md.includes(head)) throw new Error('VERSIONS.md table header not found');
md = md.replace(head, head + row);
fs.writeFileSync(vf, md);
git('add', 'VERSIONS.md');
// 4. Keep a downloadable zip of this exact version in versions/ (never deleted).
fs.mkdirSync(path.join(ROOT, 'versions'), { recursive: true });
const zip = `versions/nexus7-${tag}.zip`;
git('archive', '--format=zip', `--prefix=nexus7-${tag}/`, '-o', zip, tag);
git('add', zip);
git(...ident, 'commit', '-q', '-m', `VERSIONS.md + ${zip}`);
console.log(`Released ${tag} (${sha.slice(0, 7)}). Now push:  git push origin main`);
