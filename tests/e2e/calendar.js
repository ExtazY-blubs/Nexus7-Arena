// v8.27 full booking calendar — the real customer journey in a browser (SAMPLE data, local test server, server clock fixed).
// Business date 10/12/26 (CAL_NOW, Asia/Dhaka business day) and a 14-day window: 24/12 selectable, 25/12 not. Then a longer
// window: 25/12 and a date more than 31 days ahead, the facility Book link and a slot link (after midnight when one is
// offered) carry the exact date through the booking page, the quote and a test booking. Also December -> January, a closed
// date, invalid / past / too-far links, rapid date changes, keyboard, and phone / desktop in both themes (+ Bangla).
// Screenshots go to SHOTS (default: a temp folder). Run: node tests/e2e/calendar.js
const NOW = Date.parse(process.env.CAL_NOW || '2026-12-10T08:00:00Z'); // 14:00 in Dhaka
{ const off = NOW - Date.now(), RealDate = Date;
  global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } }; }
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-cal-'));
const SHOTS = process.env.SHOTS || path.join(dir, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const d = require(R + 'src/db').get(), settings = require(R + 'src/settings'), time = require(R + 'src/time');
  ok(time.businessDate() === '2026-12-10', 'server business date is 10/12/26 (got ' + time.businessDate() + ')');
  settings.set('booking_window_days', 14);
  d.prepare("INSERT INTO holidays(date, name_en, kind) VALUES ('2026-12-16', 'SAMPLE maintenance', 'closed') ON CONFLICT(date) DO UPDATE SET kind = 'closed', name_en = excluded.name_en").run();
  const custMobile = d.prepare(`SELECT mobile FROM customers WHERE is_sample = 1 AND status = 'active' ORDER BY id LIMIT 1`).get().mobile;
  // the facility whose day runs past midnight (late-night slots belong to the business date they start in)
  const acts = d.prepare('SELECT code, close_minute FROM activities WHERE active = 1 ORDER BY close_minute DESC').all();
  const late = acts[0];
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const b = await chromium.launch();
  const open = async (opt, { who = 'guest', theme = 'light', lang = 'en' } = {}) => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript(([th, lg]) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', lg); localStorage.setItem('nx7_theme', th); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* */ } }, [theme, lang]);
    await c.request.get(base + '/api/csrf');
    const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (who === 'cust') { const r = await c.request.post(base + '/api/auth/login', { data: { identifier: custMobile, password: sample.password }, headers: { 'x-csrf-token': cc } }); ok(r.ok(), 'SAMPLE customer signed in'); }
    const p = await c.newPage(); p.errs = [];
    p.on('pageerror', (e) => p.errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) p.errs.push(m.text()); });
    return p;
  };
  const board = async (p) => { await p.waitForFunction(() => document.querySelector('#board .card') && !document.querySelector('#board .skel'), null, { timeout: 15000 }); };
  const bookHrefs = (p) => p.$$eval('#board a[href^="/book.html"]', (as) => as.map((a) => a.getAttribute('href')));
  const allDate = (hrefs, dt) => hrefs.length > 0 && hrefs.every((x) => new URL(x, 'http://x').searchParams.get('date') === dt);
  const openCal = async (p) => { await p.click('#calBtn'); await p.waitForSelector('.cal-panel .cal-d'); await wait(120); };
  const cell = (p, dt) => p.$eval(`.cal-d[data-d="${dt}"]`, (x) => ({ off: x.getAttribute('aria-disabled') === 'true', cls: x.className, label: x.getAttribute('aria-label') })).catch(() => null);
  const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
  // axe-core (WCAG 2.1 A/AA) on the open calendar; colour contrast is measured by test:contrast on real pixels
  let AXE = null; try { AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* optional */ }
  const axe = async (p, nm) => {
    if (!AXE) return console.log('skip - axe-core not installed (' + nm + ')');
    await p.evaluate(AXE); // the site CSP forbids inline <script>; evaluate is the test harness, not the page
    const v = await p.evaluate(async () => (await axe.run(document.querySelector('.cal-panel'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, rules: { 'color-contrast': { enabled: false } } })).violations.map((x) => x.id + ' ×' + x.nodes.length));
    ok(!v.length, `axe: open calendar has no WCAG A/AA findings (${nm}) ${v.join(', ')}`);
  };

  // ================================================================ desktop, light, 14-day window
  const pc = { viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1 };
  let p = await open(pc, { theme: 'light' });
  await p.goto(base + '/availability.html'); await board(p);
  const btn = await p.$eval('#calBtn', (x) => { const r = x.getBoundingClientRect(); return { inStrip: !!x.closest('#days'), w: r.width, h: r.height, label: x.getAttribute('aria-label'), popup: x.getAttribute('aria-haspopup') }; });
  ok(!btn.inStrip && btn.label === 'Choose another date' && btn.popup === 'dialog', 'calendar button sits outside the scrolling strip, labelled "Choose another date"');
  ok(btn.w >= 44 && btn.h >= 44, `touch target ${Math.round(btn.w)}x${Math.round(btn.h)} ≥ 44x44`);
  ok((await p.$$eval('#days .day', (x) => x.length)) === 15, 'quick strip still shows 15 dates');
  await openCal(p);
  ok(await p.$eval('.cal-back', (x) => x.classList.contains('anchored')), 'desktop: anchored panel (not a sheet)');
  ok(await p.evaluate(() => document.activeElement?.dataset.d) === '2026-12-10', 'opens on the selected date (focus on 10/12/26)');
  const c10 = await cell(p, '2026-12-10'), c24 = await cell(p, '2026-12-24'), c25 = await cell(p, '2026-12-25'), c09 = await cell(p, '2026-12-09');
  ok(/is-today/.test(c10.cls) && /is-sel/.test(c10.cls), 'today is marked today + selected');
  ok(!c24.off, '24/12/26 (last day of a 14-day window) is selectable');
  ok(c25.off && /^25 December 2026, Friday, not open for booking yet/.test(c25.label), '25/12/26 is disabled and says why');
  ok(c09.off && /already passed/.test(c09.label), '09/12/26 is disabled (past)');
  ok(/Bookable until Thu · 24\/12\/26/.test(await p.textContent('.cal-last')), 'picker shows the last bookable date (Thu · 24/12/26)');
  await p.waitForFunction(() => document.querySelector('.cal-d[data-d="2026-12-16"]')?.classList.contains('is-closed'), null, { timeout: 5000 }).catch(() => {});
  const c16 = await cell(p, '2026-12-16');
  ok(c16.off && /closed/.test(c16.label) && /SAMPLE maintenance/.test(c16.label), 'closed day 16/12/26 is disabled with its reason');
  ok(await p.$eval('#calM option[value="1"]', (x) => x.disabled) && (await p.$$eval('#calY option', (x) => x.length)) === 1, 'months after the window are not offered (14-day window = December 2026 only)');
  await shot(p, 'desktop-light-calendar');
  await axe(p, 'desktop');
  await p.click('.cal-d[data-d="2026-12-25"]', { force: true });
  ok(await p.isVisible('.cal-panel') && /25\/12\/26: not open for booking yet/.test(await p.textContent('.cal-msg')), 'tapping 25/12 keeps the calendar open and explains');
  // keyboard: arrows move, Escape closes and focus returns to the button
  await p.focus('.cal-d[data-d="2026-12-25"]'); await p.keyboard.press('ArrowLeft');
  ok(await p.evaluate(() => document.activeElement?.dataset.d) === '2026-12-24', 'ArrowLeft moves to 24/12');
  await p.keyboard.press('ArrowUp');
  ok(await p.evaluate(() => document.activeElement?.dataset.d) === '2026-12-17', 'ArrowUp moves a week back');
  await p.keyboard.press('Escape');
  ok(!(await p.$('.cal-back')) && await p.evaluate(() => document.activeElement?.id) === 'calBtn', 'Escape closes, focus back on the calendar button');
  // choose 24/12 with the keyboard (Enter)
  const boardReqs = []; p.on('request', (q) => { if (q.url().includes('/api/public/board')) boardReqs.push(new URL(q.url()).searchParams.get('date')); });
  await openCal(p); await p.focus('.cal-d[data-d="2026-12-24"]'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => !document.querySelector('.cal-back')); await board(p);
  ok(boardReqs.at(-1) === '2026-12-24', 'board refreshed for exactly 2026-12-24');
  ok(await p.$eval('#days [data-d="2026-12-24"]', (x) => x.getAttribute('aria-pressed')) === 'true' && await p.$eval('#calLbl', (x) => x.hidden), 'inside the strip: its chip is selected, no extra label');
  ok(new URL(p.url()).searchParams.get('date') === '2026-12-24', 'address keeps ?date=2026-12-24 (refresh-safe)');
  ok(allDate(await bookHrefs(p), '2026-12-24'), 'every Book / slot link carries date=2026-12-24');
  // the button stays visible when the strip is scrolled to its last chip
  await p.setViewportSize({ width: 820, height: 860 });
  await p.$eval('#days', (x) => { x.scrollLeft = x.scrollWidth; }); await wait(300);
  const vis = await p.$eval('#calBtn', (x) => { const r = x.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.right <= innerWidth && (e === x || x.contains(e)); });
  ok(vis, 'calendar button still visible and tappable with the strip scrolled to the end');
  await p.setViewportSize(pc.viewport);
  // Refresh keeps the date
  await p.click('#refresh'); await board(p);
  ok(boardReqs.at(-1) === '2026-12-24', 'Refresh reloads the same date');
  ok(!p.errs.length, 'no page errors (desktop light) ' + p.errs.join(' | '));

  // rapid date changes: an older, slower answer never overwrites the newer choice
  await p.route('**/api/public/board?date=2026-12-11', async (route) => { await wait(1500); await route.continue(); });
  await p.click('#days [data-d="2026-12-11"]'); await wait(80); await p.click('#days [data-d="2026-12-12"]');
  await wait(2200); await board(p);
  ok(allDate(await bookHrefs(p), '2026-12-12') && await p.$eval('#days [data-d="2026-12-12"]', (x) => x.getAttribute('aria-pressed')) === 'true', 'rapid change 11 -> 12: board stays on 12/12 after the slow 11/12 answer');
  await p.unroute('**/api/public/board?date=2026-12-11');
  // a shared availability link outside the window is explained, never silently honoured
  await p.goto(base + '/availability.html?date=2026-12-25'); await board(p);
  ok(/after the last bookable date/.test(await p.textContent('#dateNote')) && allDate(await bookHrefs(p), '2026-12-10'), 'availability ?date=25/12 (outside window) explains and shows today');
  await p.context().close();

  // ================================================================ longer window (60 days): 25/12, > 31 days, Dec -> Jan
  settings.set('booking_window_days', 60);
  p = await open(pc, { who: 'cust', theme: 'dark' });
  await p.goto(base + '/availability.html'); await board(p);
  await openCal(p);
  ok(/Bookable until .*08\/02\/27/.test(await p.textContent('.cal-last')), 'longer window: last bookable date 08/02/27 shown');
  await p.click('.cal-d[data-d="2026-12-25"]', { force: true }); await p.waitForFunction(() => !document.querySelector('.cal-back')); await board(p);
  ok(!(await p.$eval('#calLbl', (x) => x.hidden)) && /25\/12\/26/.test(await p.textContent('#calLbl')), '25/12/26 (outside the strip) is shown beside the calendar icon');
  ok((await p.$$eval('#days [aria-pressed="true"]', (x) => x.length)) === 0, 'no strip chip claims to be selected');
  ok(allDate(await bookHrefs(p), '2026-12-25'), 'links carry date=2026-12-25');
  // December -> January with the next arrow, then jump with the month / year menus
  await openCal(p);
  ok(/December 2026/.test(await p.textContent('#calCap')), 'opens on December 2026 (the selected date)');
  await p.click('.cal-nav [data-step="1"]');
  ok(/January 2027/.test(await p.textContent('#calCap')) && await p.$eval('#calY', (x) => x.value) === '2027', 'next month: December 2026 -> January 2027 (year follows)');
  await p.selectOption('#calM', '2'); ok(/February 2027/.test(await p.textContent('#calCap')), 'month menu jumps straight to February 2027');
  ok(await p.$eval('.cal-nav [data-step="1"]', (x) => x.disabled) && (await cell(p, '2027-02-09')).off && !(await cell(p, '2027-02-08')).off, 'February: 08/02/27 bookable, 09/02/27 not, no "next" beyond the window');
  await p.selectOption('#calY', '2026'); ok(/December 2026/.test(await p.textContent('#calCap')), 'year menu jumps back to 2026');
  await p.selectOption('#calY', '2027'); await p.selectOption('#calM', '1');
  await shot(p, 'desktop-dark-calendar-jan');
  const far = '2027-01-15'; // 36 days ahead
  await p.click(`.cal-d[data-d="${far}"]`); await p.waitForFunction(() => !document.querySelector('.cal-back')); await board(p);
  ok(/15\/01\/27/.test(await p.textContent('#calLbl')) && allDate(await bookHrefs(p), far), 'a date 36 days ahead: label shown, board and links for 2027-01-15');
  await shot(p, 'desktop-dark-far-date');

  // facility Book link -> booking page keeps 15/01/27 (beyond the old 31-day list)
  const fHref = await p.$eval(`#f-${late.code} a.btn-primary[href^="/book.html"]`, (a) => a.getAttribute('href'));
  await p.goto(base + fHref);
  await p.waitForSelector('#days [aria-pressed="true"]', { timeout: 15000 });
  ok(await p.$eval('#days [aria-pressed="true"]', (x) => x.dataset.d) === far && !(await p.textContent('#dateWarn')).trim(), 'facility Book link: booking page selected 15/01/27 (no substitution)');
  await p.waitForSelector('#slots [data-m]', { timeout: 15000 });

  // slot link (after midnight when the facility offers it) -> booking page: same date + minute, quote + test booking
  await p.goto(base + '/availability.html?date=' + far); await board(p);
  const sl = await p.$$eval(`#f-${late.code} a.slot`, (as) => as.map((a) => a.getAttribute('href')));
  const pickHref = sl.find((x) => +new URL(x, 'http://x').searchParams.get('minute') >= 1440) || sl[0];
  const minute = +new URL(pickHref, 'http://x').searchParams.get('minute');
  ok(!!pickHref, `slot link found (${late.code}, minute ${minute}${minute >= 1440 ? ', after midnight' : ''})`);
  const quotes = []; p.on('request', (q) => { if (q.url().endsWith('/api/public/quote') && q.method() === 'POST') quotes.push(q.postDataJSON()); });
  await p.goto(base + pickHref);
  await p.waitForSelector(`#slots [data-m="${minute}"][aria-checked="true"]`, { timeout: 15000 });
  await p.waitForFunction(() => document.querySelector('#sumBody') && /\d/.test(document.querySelector('#sumBody').textContent), null, { timeout: 10000 });
  await wait(600);
  ok(await p.$eval('#days [aria-pressed="true"]', (x) => x.dataset.d) === far, 'slot link: booking page on 15/01/27');
  const q = quotes.at(-1);
  ok(q && q.date === far && q.start_minute === minute, `quote asked for date ${q && q.date}, minute ${q && q.start_minute}`);
  ok(/15\/01\/27/.test(await p.textContent('#sumBody')), 'booking summary shows 15/01/27');
  await shot(p, 'desktop-dark-book-summary');
  await p.click('#confirm');
  await p.waitForURL(/booking\.html\?ref=/, { timeout: 15000 });
  const ref = new URL(p.url()).searchParams.get('ref');
  const bk = d.prepare('SELECT booking_date AS date, start_at FROM bookings WHERE reference = ?').get(ref);
  ok(bk && bk.date === far && bk.start_at === time.toEpoch(far, minute), `test booking ${ref}: business date ${bk && bk.date}, starts at business minute ${minute}${minute >= 1440 ? ' (starts ' + time.fmtDateTime(bk.start_at) + ')' : ''}`);
  ok(!p.errs.length, 'no page errors (desktop dark journey) ' + p.errs.join(' | '));

  // booking page links that can't be honoured are explained, never swapped for another date
  for (const [dt, re, nm] of [['2026-12-16', /closed on .*16\/12\/26 \(SAMPLE maintenance\)/, 'closed'], ['2027-03-01', /after the last bookable date \(.*08\/02\/27\)/, 'too far'], ['2026-12-01', /has already passed/, 'past'], ['2026-02-30', /not a valid date/, 'invalid']]) {
    await p.goto(`${base}/book.html?activity=${late.code}&date=${dt}&minute=${minute}`);
    await p.waitForFunction(() => document.querySelector('#dateWarn')?.textContent.trim(), null, { timeout: 15000 });
    const st = await p.evaluate(() => ({ warn: document.querySelector('#dateWarn').textContent, pressed: document.querySelectorAll('#days [aria-pressed="true"]').length, time: document.querySelector('#timeCard')?.hidden }));
    ok(re.test(st.warn) && st.pressed === 0 && st.time, `book link ${nm} (${dt}): explained, no date chosen for them, times hidden`);
    if (nm === 'closed' || nm === 'too far') await (await p.$('#dateCard')).screenshot({ path: path.join(SHOTS, `desktop-dark-book-${nm.replace(' ', '-')}.png`) });
  }
  // and the customer can choose again right away
  await p.click('#days .day:not([disabled])');
  await p.waitForSelector('#slots [data-m]', { timeout: 15000 });
  ok(!(await p.textContent('#dateWarn')).trim(), 'choosing another date clears the explanation and loads times');
  await p.context().close();

  // ================================================================ phones, both themes (+ Bangla)
  for (const [theme, lang] of [['light', 'en'], ['dark', 'en'], ['dark', 'bn']]) {
    p = await open(devices['Pixel 7'], { theme, lang });
    await p.goto(base + '/availability.html'); await board(p);
    // v8.28.3 every day word fits its button ("Tomorrow" was cut to "TOMORRO" in English)
    const cut = await p.$$eval('#days .day small', (xs) => xs.filter((x) => x.scrollWidth > x.closest('.day').clientWidth).map((x) => x.textContent.trim()));
    ok(!cut.length, `phone ${theme}/${lang}: every day word fits its button ${cut.length ? '— cut: ' + cut.join(', ') : ''}`);
    await openCal(p);
    const sh = await p.evaluate(() => { const b0 = document.querySelector('.cal-back'), r = document.querySelector('.cal-panel').getBoundingClientRect(); return { sheet: b0.classList.contains('sheet'), bottom: Math.round(innerHeight - r.bottom), w: Math.round(r.width), vw: innerWidth, cell: Math.round(document.querySelector('.cal-d').getBoundingClientRect().height) }; });
    ok(sh.sheet && sh.bottom <= 1 && sh.w >= sh.vw - 1 && sh.cell >= 44, `phone ${theme}/${lang}: bottom sheet, full width, day cells ${sh.cell}px tall`);
    if (lang === 'bn') ok(/ডিসেম্বর ২০২৬/.test(await p.textContent('#calCap')) && /পর্যন্ত বুকিং করা যায়/.test(await p.textContent('.cal-last')), 'Bangla: month, digits and last-date line in Bangla');
    await shot(p, `phone-${theme}-${lang}-calendar`);
    if (lang === 'bn') await axe(p, 'phone, Bangla');
    await p.click('.cal-back', { position: { x: 20, y: 20 } });
    ok(!(await p.$('.cal-back')), 'tapping outside the sheet closes it');
    ok(!p.errs.length, `no page errors (phone ${theme}/${lang}) ` + p.errs.join(' | '));
    await p.context().close();
  }
  // phone: choose a date beyond the strip, label beside the icon
  p = await open(devices['Pixel 7'], { theme: 'light' });
  await p.goto(base + '/availability.html'); await board(p);
  await openCal(p); await p.click('.cal-nav [data-step="1"]'); await p.click('.cal-d[data-d="2027-01-02"]');
  await p.waitForFunction(() => !document.querySelector('.cal-back')); await board(p);
  ok(/02\/01\/27/.test(await p.textContent('#calLbl')), 'phone: 02/01/27 shown beside the calendar icon');
  await p.$eval('#days', (x) => { x.scrollLeft = x.scrollWidth; }); await wait(300);
  await p.screenshot({ path: path.join(SHOTS, 'phone-light-strip-with-date.png'), clip: await p.$eval('.days-row', (x) => { const r = x.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top - 12), width: innerWidth, height: r.height + 24 }; }) });
  await p.context().close();

  await b.close(); srv.close();
  console.log('screenshots: ' + SHOTS);
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
