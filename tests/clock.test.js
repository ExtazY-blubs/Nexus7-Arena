'use strict';
// v8.4 analog clock: the hand angles and the tooltip text come from Asia/Dhaka time whatever the device time zone.
// The browser functions are read from public/assets/js/app.js and run here with the same helpers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(require('path').join(__dirname, '../public/assets/js/app.js'), 'utf8');
const grab = (name) => { const i = src.indexOf(`  function ${name}(`); const j = src.indexOf('\n  }\n', i); assert.ok(i > 0 && j > i, name); return src.slice(i, j + 4); };
function load(lang = 'en') {
  const ctx = { OFF: 6 * 3600, lang, p2: (n) => String(n).padStart(2, '0'), digits: (s) => (lang === 'bn' ? String(s).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]) : String(s)),
    fmtDate: (e) => { const d = new Date((e + 6 * 3600) * 1000); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCFullYear() % 100)}`; } };
  vm.createContext(ctx);
  vm.runInContext(['dhakaNow', 'clockAngles', 'clockText'].map(grab).join('\n') + '\nthis.f = { dhakaNow, clockAngles, clockText };', ctx);
  return ctx.f;
}

test('Dhaka time regardless of device zone: 2026-12-03 13:05:09 UTC = 07:05:09 PM · 03/12/26', () => {
  const f = load();
  const p = f.dhakaNow(Date.UTC(2026, 11, 3, 13, 5, 9, 500));
  assert.deepEqual([p.h, p.m, p.s].join(), '19,5,9');
  assert.equal(f.clockText(p), '07:05:09 PM · 03/12/26');
});

test('hand angles: smooth sweep uses milliseconds, reduced motion ticks whole seconds', () => {
  const f = load();
  const p = f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 30, 500)); // 00:00:30.5 Dhaka on 04/12/26
  assert.equal(f.clockAngles(p, true).s, 183);
  assert.equal(f.clockAngles(p, false).s, 180);
  assert.ok(Math.abs(f.clockAngles(p, false).h - 0.25) < 1e-9);
  const q = f.dhakaNow(Date.UTC(2026, 11, 3, 3, 0, 0)); // 09:00 Dhaka
  assert.deepEqual({ ...f.clockAngles(q, false) }, { s: 0, m: 0, h: 270 });
  assert.equal(f.clockText(q), '09:00:00 AM · 03/12/26');
});

test('Bangla: digits and AM/PM in Bangla', () => {
  const f = load('bn');
  assert.equal(f.clockText(f.dhakaNow(Date.UTC(2026, 11, 3, 3, 4, 5))), '০৯:০৪:০৫ এএম · 03/12/26');
});

test('the clock is the shared component everywhere, with aria label, tooltip and cleanup', () => {
  assert.match(src, /role="timer" tabindex="0" aria-live="off" aria-label=/);
  assert.match(src, /visibilitychange', \(\) => \{ if \(document\.hidden\) clockStop\(\); else clockStart\(\); \}/);
  assert.match(src, /if \(!clockPaint\(smooth\)\) return clockStop\(\)/, 'stops when no clock is left on the page');
  assert.match(src, /const smooth = !reducedMotion\(\)/, 'reduced motion: discrete 1-second tick');
  assert.doesNotMatch(src, /requestAnimationFrame\(frame\)/, 'no per-frame JavaScript: the sweep is a CSS animation');
  assert.match(fs.readFileSync(require('path').join(__dirname, '../public/assets/css/app.css'), 'utf8'), /\.nx-clock \.ck-sec\.run \{ animation: ck-sweep 60s linear infinite;/);
  const tick = (src.match(/<line x1="50" y1="\$\{hr/g) || []).length;
  assert.equal(tick, 1, 'one tick template drawn 60 times');
  for (const f of ['public/admin/admin-core.js', 'public/admin/admin-ops.js']) assert.match(fs.readFileSync(require('path').join(__dirname, '..', f), 'utf8'), /NX7\.clockHtml\(\{ cls: '[a-z-]+', size: '(bar|widget)' \}\)/, f);
});
