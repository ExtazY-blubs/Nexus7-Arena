#!/usr/bin/env node
'use strict';
/*
 * v8.2 One date format everywhere: dd/mm/yy (03/12/26). Crawls the public site, the customer panel and every admin
 * page in English and বাংলা and fails on any legacy date ("Thu, 3 Dec 2026", "3 Dec", "Dec 2026", "2026-12-03",
 * "12/03/2026", "December", Bangla month names). Also checks the voucher PDF text and the live clock.
 *   npm run test:dates
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-dates-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'd.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'dates-'.padEnd(64, 'x'), NODE_ENV: 'test' });
const { chromium } = require('playwright');

const MON = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|January|February|March|April|June|July|August|September|October|November|December';
const BAD = [
  [new RegExp(`\\b\\d{1,2} (${MON})\\b`), 'day + month name'],
  [new RegExp(`\\b(${MON}) \\d{1,2}(,|\\b)`), 'month name + day'],
  [new RegExp(`\\b(${MON}) \\d{4}\\b`), 'month name + year'],
  [/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d/, 'weekday, date'],
  [/\b\d{4}-\d{2}-\d{2}\b/, 'ISO date'],
  [/\b\d{1,2}\/\d{1,2}\/\d{4}\b/, 'four-digit-year date'],
  [/(জানু|ফেব্রু|সেপ্টে|অক্টো|নভে|ডিসে|জানুয়ারি|ফেব্রুয়ারি|ডিসেম্বর|নভেম্বর)/, 'Bangla month name'],
];
const fails = [];
const check = (where, text) => {
  for (const line of text.split('\n')) for (const [re, what] of BAD) if (re.test(line)) { fails.push(`${where}: ${what}: "${line.trim().slice(0, 120)}"`); break; }
};

(async () => {
  const sample = await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db');
  const server = require('../../server').createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tour = db.get().prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const ref = db.get().prepare(`SELECT reference FROM bookings WHERE booking_status = 'approved' AND customer_id = (SELECT id FROM customers WHERE mobile = '01900000001') ORDER BY start_at LIMIT 1`).get().reference;
  const adminRoutes = (process.env.DATES_ADMIN || ',approvals,audit,backups,bookings,calendar,cancellations,checkin,gate,community,customers,customers/guests,discounts,dues,expenses,facilities,finance,holidays,items/inventory,items/products,items/purchases,items/sales,items/shifts,media,messaging,notifications,orders,payments,payments/verify,pos,pricing,recurring,refunds,reports,reviews,security,slots,sms,staff,staff/activity,tournaments,vouchers,me').split(',');
  const sets = {
    public: ['/', '/availability.html', '/book.html?activity=football', '/tournaments.html', `/tournament.html?code=${tour}`, '/community.html', '/rules.html'],
    account: ['/account/', '/account/#/bookings', '/account/#/payments', '/account/#/vouchers', '/account/#/notifications', '/account/#/loyalty', '/account/#/recurring', '/account/#/profile', `/booking.html?ref=${ref}`, `/voucher.html?ref=${ref}`, '/messages.html'],
    admin: adminRoutes.map((r) => '/admin/#/' + r),
  };
  const langs = (process.env.DATES_LANGS || 'en,bn').split(',');
  const browser = await chromium.launch();
  let pagesChecked = 0;
  for (const lang of langs) {
    for (const kind of Object.keys(sets)) {
      if (kind === 'admin' && lang === 'bn') continue; // the admin is English-only
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      await ctx.addInitScript((l) => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', l); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); }, lang);
      if (kind !== 'public') {
        await ctx.request.get(base + '/api/csrf');
        if (kind === 'admin') await ctx.request.get(base + require('../../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
        const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
        await ctx.request.post(base + (kind === 'admin' ? '/api/admin/auth/login' : '/api/auth/login'), { data: kind === 'admin' ? { username: 'sample.owner', password: sample.password } : { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': csrf } });
      }
      const page = await ctx.newPage();
      for (const url of sets[kind]) {
        await page.goto(base + url); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(500);
        const text = await page.evaluate(() => {
          const out = [];
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            const el = n.parentElement; if (!el || el.closest('script,style,code,.k,[data-date-exempt],input,textarea,select,option')) continue;
            const s = n.textContent.trim(); if (s) out.push(s);
          }
          return out.join('\n');
        });
        check(`${lang} ${url}`, text); pagesChecked++;
      }
      // the live clock shows h:mm:ss with AM/PM
      if (kind !== 'admin') {
        await page.goto(base + (kind === 'public' ? '/' : '/account/')); await page.waitForTimeout(1300);
        // v8.24: the header clock is the Arena Chrono custom element; its face carries the full accessible time label
        const clk = await page.evaluate(() => { const c = document.querySelector('n7-arena-clock'); const f = c && c.shadowRoot && c.shadowRoot.querySelector('.face'); return f ? f.getAttribute('aria-label') || '' : ''; });
        if (!/[0-9০-৯]{1,2}:[0-9০-৯]{2}:[0-9০-৯]{2}/.test(clk)) fails.push(`${lang} ${kind}: live clock with seconds missing ("${clk}")`);
      } else {
        await page.goto(base + '/admin/#/'); await page.waitForTimeout(1300);
        const clk = await page.evaluate(() => { const c = document.querySelector('#liveClock n7-arena-clock'); const f = c && c.shadowRoot && c.shadowRoot.querySelector('.face'); return f ? f.getAttribute('aria-label') || '' : ''; });
        if (!/\d{1,2}:\d{2}:\d{2}/.test(clk)) fails.push(`admin: live clock with seconds missing ("${clk}")`);
      }
      await ctx.close();
    }
  }
  // voucher PDF text (pdfkit writes text as hex glyph runs; check the data we feed it instead)
  const v = await require('../../src/voucherView').dataWithQr(db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(ref), require('../../src/vouchers').byBooking(db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(ref).id));
  check('voucher data', JSON.stringify(v).replace(/"(qr|qr_png|qr_svg|[a-z_]*_at|date|booking_date|business_date|from|to)":"[^"]*"/g, '').replace(/,/g, '\n'));
  await browser.close(); server.close();
  if (fails.length) { console.log(fails.slice(0, 60).join('\n')); console.log(`\n${fails.length} legacy date(s) on ${pagesChecked} pages.`); process.exit(1); }
  console.log(`Only dd/mm/yy dates on ${pagesChecked} pages (EN + বাংলা), voucher data clean, live clocks tick with seconds.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
