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
  // v8.26.8 the admin top bar uses the Arena Chrono (below); the gate dashboard keeps the widget clock
  for (const f of ['public/admin/admin-ops.js']) assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /NX7\.clockHtml\(\{ cls: '[a-z-]+', size: '(bar|widget)' \}\)/, f);
});

test('v8.19.3 nixie tubes (header + customer panel): 12-hour hhMMSS in Dhaka time, Latin digits in Bangla too; admin keeps the pill', () => {
  for (const l of ['en', 'bn']) {
    const f = load(l);
    assert.equal(f.clockDigits(f.dhakaNow(Date.UTC(2026, 11, 3, 7, 4, 43))), '010443', l);
    assert.equal(f.clockDigits(f.dhakaNow(Date.UTC(2026, 11, 3, 18, 0, 5))), '120005', l + ' midnight');
    assert.equal(f.clockDigits(f.dhakaNow(Date.UTC(2026, 11, 3, 6, 0, 0))), '120000', l + ' noon');
  }
  // v8.24: the shared site header uses the owner's Arena Chrono kit instead of the nixie face (nixie code kept for reference).
  assert.match(src, /NIXIE TUBE TIME/, 'nixie card still available');
  assert.doesNotMatch(css, /\.nx-face \.nx-sec \{ display: none; \}/, 'phones show the seconds too (owner)');
  assert.match(css, /@media \(max-width: 599px\) \{[^\n]*\.nx-face \.nx-tube \{ --tw: 12px; \}/, 'smaller tubes on phones');
  assert.match(css, /:root\[data-motion="reduced"\] \.nx-tube\.nx-flick \.nx-dig \{ animation: none; \}/, 'reduced motion: no flicker');
});

test('v8.24 Arena Chrono in the shared header: kit file, one element, saved colour + reduced motion wired', () => {
  const kit = fs.readFileSync(path.join(__dirname, '../public/assets/js/n7-arena-clock.js'), 'utf8');
  const boot = fs.readFileSync(path.join(__dirname, '../public/assets/js/boot.js'), 'utf8');
  assert.match(kit, /customElements\.define\('n7-arena-clock'/);
  assert.match(kit, /timeZone:zone/); assert.match(kit, /'Asia\/Dhaka'/); assert.match(kit, /hourCycle:'h12'/);
  assert.match(src, /chronoHtml\(\)\}/, 'header renders the Arena Chrono');
  assert.match(src, /<n7-arena-clock class="head-clock" accent="\$\{clockColor\(\)\}"/);
  assert.match(src, /addEventListener\('n7-clock-accent'/, 'colour chosen on the clock is saved');
  assert.match(src, /toggleAttribute\('reduced-motion'/, 'Reduce animations switch reaches the clock');
  assert.match(src, /return clockColors\(\)\.includes\(c\) \? c : 'orange'/, 'kit default: orange');
  assert.match(boot, /\^\(green\|red\|blue\|purple\|white\)\$/, 'saved non-default colours applied before paint');
  assert.match(css, /n7-arena-clock\.head-clock \{ --n7-clock-width: calc\(100px \/ var\(--pz, 1\)\); \}/, 'compact face keeps 100 px on zoomed phone pages');
});

test('v8.19.3 clock colour: six colours, six colours, saved per device and applied before first paint', () => {
  const boot = fs.readFileSync(path.join(__dirname, '../public/assets/js/boot.js'), 'utf8');
  const i18n = fs.readFileSync(path.join(__dirname, '../public/assets/js/i18n.js'), 'utf8');
  assert.match(css, /\.nx-clock\.ck-nixie, \.ck-sw \{ --nx-dig: #8CFFA8;/, 'green default');
  for (const c of ['orange', 'red', 'blue', 'purple', 'white']) assert.match(css, new RegExp(`:root\\[data-clock="${c}"\\] \\.nx-clock\\.ck-nixie`), c);
  for (const c of ['green', 'red', 'blue', 'purple', 'white']) assert.match(boot, new RegExp(c), 'boot ' + c);
  for (const c of ['green', 'orange', 'red', 'blue', 'purple', 'white']) assert.match(i18n, new RegExp(`\\['color_${c}', '[A-Z][a-z]+', '[^']+'\\]`), 'bilingual ' + c);
  assert.doesNotMatch(css.slice(css.indexOf('.nx-tube {'), css.indexOf('@keyframes nxFlick')), /#FF9A3C|#FFB866;\n|255, 140, 40/, 'no hardcoded orange glow');
  assert.match(src, /LS\.set\('nx7_clock', c\)/);
  assert.match(src, /if \(sw\) \{ setClockColor\(sw\.dataset\.ckc\); return; \}/, 'swatch click keeps the card open');
  assert.equal((src.match(/\$\{clockSwatches\(\)\}/g) || []).length, 3, 'card + menu + footer');
  assert.doesNotMatch(src, / on[a-z]+="/, 'no inline handlers');
});

test('v8.26.8 admin top bar: the same Arena Chrono as the public header, in the page itself and loaded early', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  assert.match(html, /<script src="\/assets\/js\/n7-arena-clock\.js" async><\/script>/, 'clock script in <head>, loads in parallel');
  assert.ok(html.indexOf('n7-arena-clock.js') < html.indexOf('/assets/js/app.js'), 'before the admin scripts');
  assert.match(html, /id="liveClock"><n7-arena-clock class="head-clock adm-chrono"><\/n7-arena-clock>/);
  const core = fs.readFileSync(path.join(__dirname, '../public/admin/admin-core.js'), 'utf8');
  assert.doesNotMatch(core, /clockHtml\(\{ cls: 'adm-nx-clock'/, 'the old pill is gone');
  assert.match(core, /setAttribute\('accent', NX7\.clockColor\(\)\)/, 'saved colour applies');
});
