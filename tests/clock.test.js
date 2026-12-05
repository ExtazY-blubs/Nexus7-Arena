'use strict';
// v8.4.1 pill clock: the face text, ring progress and tooltip come from Asia/Dhaka time whatever the device time zone.
// The browser functions are read from public/assets/js/app.js and run here with the same helpers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '../public/assets/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../public/assets/css/app.css'), 'utf8');
const grab = (name) => { const i = src.indexOf(`  function ${name}(`); const j = src.indexOf('\n  }\n', i); assert.ok(i > 0 && j > i, name); return src.slice(i, j + 4); };
function load(lang = 'en') {
  const ctx = { OFF: 6 * 3600, lang, p2: (n) => String(n).padStart(2, '0'), digits: (s) => (lang === 'bn' ? String(s).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]) : String(s)),
    fmtDate: (e) => { const d = new Date((e + 6 * 3600) * 1000); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCFullYear() % 100)}`; } };
  vm.createContext(ctx);
  vm.runInContext(['dhakaNow', 'clockFrac', 'clockHM', 'clockText', 'clockDigits'].map(grab).join('\n') + '\nthis.f = { dhakaNow, clockFrac, clockHM, clockText, clockDigits };', ctx);
  return ctx.f;
}

test('Dhaka time regardless of device zone: 2026-12-03 13:05:09 UTC = 7:05 PM on the face, full text 07:05:09 PM · 03/12/26', () => {
  const f = load();
  const p = f.dhakaNow(Date.UTC(2026, 11, 3, 13, 5, 9, 500));
  assert.equal([p.h, p.m, p.s].join(), '19,5,9');
  assert.equal(`${f.clockHM(p).hm} ${f.clockHM(p).ap}`, '7:05 PM');
  assert.equal(f.clockText(p), '07:05:09 PM · 03/12/26');
  const noon = f.dhakaNow(Date.UTC(2026, 11, 3, 6, 0, 0)), midnight = f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 0));
  assert.equal(`${f.clockHM(noon).hm} ${f.clockHM(noon).ap}`, '12:00 PM');
  assert.equal(`${f.clockHM(midnight).hm} ${f.clockHM(midnight).ap}`, '12:00 AM');
});

test('ring: fills over the minute; smooth glides to the next second, reduced motion steps whole seconds', () => {
  const f = load();
  const p = f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 30, 500)); // 00:00:30.5 Dhaka
  assert.equal(f.clockFrac(p, false), 0.5);
  assert.equal(f.clockFrac(p, true), 31 / 60);
  assert.equal(f.clockFrac(f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 59)), true), 1, 'full at the end of the minute');
  assert.equal(f.clockFrac(f.dhakaNow(Date.UTC(2026, 11, 3, 18, 1, 0)), false), 0, 'empty at the start of the next');
});

test('Bangla: digits and AM/PM in Bangla', () => {
  const f = load('bn');
  const p = f.dhakaNow(Date.UTC(2026, 11, 3, 3, 4, 5));
  assert.equal(f.clockText(p), '০৯:০৪:০৫ এএম · 03/12/26');
  assert.equal(`${f.clockHM(p).hm} ${f.clockHM(p).ap}`, '৯:০৪ এএম');
});

test('the clock is the shared component everywhere, with aria label, tooltip, reduced motion and cleanup', () => {
  assert.match(src, /role="timer" tabindex="0" aria-live="off" aria-label=/);
  assert.match(src, /visibilitychange', \(\) => \{ if \(document\.hidden\) clockStop\(\); else clockStart\(\); \}/);
  assert.match(src, /if \(!clockPaint\(smooth\)\) return clockStop\(\)/, 'stops when no clock is left on the page');
  assert.match(src, /const smooth = !reducedMotion\(\)/, 'reduced motion: discrete 1-second step');
  assert.doesNotMatch(src, /requestAnimationFrame\(frame\)/, 'no per-frame JavaScript: the ring glides with a CSS transition');
  assert.match(css, /\.nx-clock\.ck-smooth \.ck-prog \{ transition: stroke-dashoffset 1s linear; \}/);
  assert.match(css, /:root\[data-motion="reduced"\] [^{]*\.nx-clock \.ck-prog \{ transition: none !important; \}/);
  assert.match(css, /\.nx-clock \.ck-pill \{[^}]*background: #0A0A0B;/, 'black pill');
  assert.match(css, /--ck-on: #FF9F0A;/, 'orange ring and digits');
  for (const f of ['public/admin/admin-core.js', 'public/admin/admin-ops.js']) assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /NX7\.clockHtml\(\{ cls: '[a-z-]+', size: '(bar|widget)' \}\)/, f);
});

test('v8.9 nixie tubes (header + customer panel): 24-hour HHMMSS in Dhaka time, Latin digits in Bangla too; admin keeps the pill', () => {
  for (const l of ['en', 'bn']) {
    const f = load(l);
    assert.equal(f.clockDigits(f.dhakaNow(Date.UTC(2026, 11, 3, 7, 4, 43))), '130443', l);
    assert.equal(f.clockDigits(f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 5))), '000005', l + ' midnight');
  }
  assert.match(src, /clockHtml\(\{ cls: 'head-clock', size: 'nixie' \}\)/, 'the shared site header (public + customer panel) uses the nixie face');
  assert.match(src, /NIXIE TUBE TIME/, 'tap / hover card');
  assert.doesNotMatch(css, /\.nx-face \.nx-sec \{ display: none; \}/, 'phones show the seconds too (owner)');
  assert.match(css, /@media \(max-width: 599px\) \{[^\n]*\.nx-face \.nx-tube \{ --tw: 12px; \}/, 'smaller tubes on phones');
  assert.match(css, /:root\[data-motion="reduced"\] \.nx-tube\.nx-flick \.nx-dig \{ animation: none; \}/, 'reduced motion: no flicker');
});
