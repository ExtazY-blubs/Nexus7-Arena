'use strict';
// v8.4 dd/mm/yy everywhere on screen (ISO YYYY-MM-DD stays in the database, the API and <input type="date">).
// Boundaries for the server formatter (src/time.js) and the browser one (public/assets/js/app.js, run here in a vm).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const time = require('../src/time');

const src = fs.readFileSync(require('path').join(__dirname, '../public/assets/js/app.js'), 'utf8').split('\n');
const line = (start) => { const l = src.find((x) => x.startsWith('  ' + start)); assert.ok(l, start); return l; };
function browser(lang = 'en') {
  const ctx = { lang };
  vm.createContext(ctx);
  vm.runInContext([`const BN = '০১২৩৪৫৬৭৮৯';`, line('const digits ='), line('const OFF ='), line('const dk ='), line('const toEpoch ='), line('const p2 ='),
    line('function fmtDate('), line('const fmtYmd ='), line('const fmtDay ='), 'this.f = { fmtDate, fmtYmd, fmtDay };'].join('\n'), ctx);
  return ctx.f;
}
const utc = (...a) => Date.UTC(...a) / 1000;

test('server: 2026-12-03 -> 03/12/26, and the Asia/Dhaka midnight / year / leap-day boundaries', () => {
  assert.equal(time.fmtYmd('2026-12-03'), '03/12/26');
  assert.equal(time.fmtDate(time.toEpoch('2026-12-03', 0)), '03/12/26');
  assert.equal(time.fmtDate(utc(2026, 11, 3, 17, 59, 59)), '03/12/26', '23:59:59 Dhaka');
  assert.equal(time.fmtDate(utc(2026, 11, 3, 18, 0, 0)), '04/12/26', '00:00 Dhaka is already the next day');
  assert.equal(time.fmtDate(utc(2026, 11, 31, 17, 59, 59)), '31/12/26');
  assert.equal(time.fmtDate(utc(2026, 11, 31, 18, 0, 0)), '01/01/27', 'new year in Dhaka');
  assert.equal(time.fmtYmd('2028-02-29'), '29/02/28');
  assert.equal(time.fmtYmd('2000-01-01'), '01/01/00');
  assert.equal(time.fmtYmd('2026-12-03T10:00:00Z'), '03/12/26');
  assert.equal(time.fmtYmd(''), ''); assert.equal(time.fmtYmd(null), '');
  assert.match(time.fmtDateTime(time.toEpoch('2026-12-03', 9 * 60 + 5)), /^03\/12\/26 9:05 AM$/);
});

test('browser: same output as the server, Bangla digits in Bangla', () => {
  const en = browser('en'), bn = browser('bn');
  for (const e of [utc(2026, 11, 3, 6, 0, 0), utc(2026, 11, 3, 18, 0, 0), utc(2026, 11, 31, 18, 0, 0), utc(2028, 1, 28, 18, 30, 0)]) {
    assert.equal(en.fmtDate(e), time.fmtDate(e), String(e));
  }
  assert.equal(en.fmtYmd('2026-12-03'), '03/12/26');
  assert.equal(en.fmtDay('2026-12-03', { year: true }), '03/12/26', 'options never change the format');
  assert.equal(bn.fmtYmd('2026-12-03'), '০৩/১২/২৬');
  assert.equal(bn.fmtDate(utc(2026, 11, 31, 18, 0, 0)), '০১/০১/২৭');
});

test('ISO stays in storage and the API: validation accepts YYYY-MM-DD only', () => {
  assert.equal(time.isValidDate('2026-12-03'), true);
  assert.equal(time.isValidDate('03/12/26'), false);
  assert.equal(time.isValidDate('2026-02-30'), false);
  assert.equal(time.addDays('2026-12-31', 1), '2027-01-01');
});
