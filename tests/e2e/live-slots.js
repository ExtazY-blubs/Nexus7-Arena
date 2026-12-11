// v8.28 Live slots across screens (SAMPLE data, local test server): with the Availability board, the booking page and
// the admin "New booking" form open, staff book a slot for an offline (walk-in) customer, a block is added and released,
// and the booking is cancelled. Every open screen must follow within a few seconds — no reload, nothing typed lost —
// and the board must never flash empty while it refreshes.  Run: node tests/e2e/live-slots.js
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.resolve(__dirname, '../..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-live-'));
const SHOTS = process.env.SHOTS || path.join(dir, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
const LIMIT = 9000; // 4 s check + the read itself, with room for a slow test machine

(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const time = require(R + 'src/time');
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const b = await chromium.launch();
  const ctx = async (opt, staff) => {
    const c = await b.newContext({ ...opt, serviceWorkers: 'block' });
    await c.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', 'en'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch { /* */ } });
    if (staff) await c.request.get(base + require(R + 'src/adminGate').adminPath() + '/', { maxRedirects: 0 });
    await c.request.get(base + '/api/csrf');
    c.csrf = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    if (staff) { const r = await c.request.post(base + '/api/admin/auth/login', { data: { username: 'sample.owner', password: sample.password }, headers: { 'x-csrf-token': c.csrf } }); ok(r.ok(), 'SAMPLE owner signed in'); }
    return c;
  };
  const staff = await ctx({ viewport: { width: 1366, height: 900 } }, true);
  const api = async (m, u, data) => { const r = await staff.request.fetch(base + u, { method: m, data, headers: { 'x-csrf-token': staff.csrf } }); return { status: r.status(), data: await r.json().catch(() => ({})) }; };
  // a free future football hour (business date + 3, 10:00 when free)
  const date = time.addDays(time.businessDate(), 3);
  const board0 = (await api('GET', '/api/public/board?date=' + date)).data;
  const slot = board0.facilities.find((f) => f.code === 'football').slots.find((s) => s.state === 'open' && s.minute >= 600);
  const m = slot.minute;
  console.log(`using football ${date} minute ${m}`);

  // screen 1: a guest phone on Availability for that date
  const g = await (await ctx(devices['Pixel 7'])).newPage(); const gErr = []; g.on('pageerror', (e) => gErr.push(e.message));
  await g.goto(`${base}/availability.html?date=${date}&activity=football`);
  await g.waitForSelector(`#f-football a.slot[href$="minute=${m}"]`, { timeout: 15000 });
  // watch for the board ever being blanked / skeletoned during a live refresh
  await g.evaluate(() => { window.__flash = 0; new MutationObserver(() => { if (document.querySelector('#board .skel') || !document.querySelector('#board .card')) window.__flash++; }).observe(document.querySelector('#board'), { childList: true, subtree: true }); });
  // screen 2: a signed-in-less booking page on that slot (desktop)
  const bk = await (await ctx({ viewport: { width: 1280, height: 860 } })).newPage(); const bErr = []; bk.on('pageerror', (e) => bErr.push(e.message));
  await bk.goto(`${base}/book.html?activity=football&date=${date}&minute=${m + 60}`);
  await bk.waitForSelector(`#slots [data-m="${m}"]`, { timeout: 15000 });
  // screen 3: another staff member's "New booking" form, same facility and date, with a name typed in
  const ad = await staff.newPage(); const aErr = []; ad.on('pageerror', (e) => aErr.push(e.message));
  await ad.goto(base + '/admin/#/bookings/new'); await ad.waitForSelector('#slotPick .slot');
  await ad.selectOption('#ac', 'football'); await ad.fill('#dt', date); await ad.dispatchEvent('#dt', 'change');
  await ad.waitForFunction((x) => !!document.querySelector(`#slotPick .slot[data-m="${x}"]:not([disabled])`), m, { timeout: 10000 });
  await ad.fill('#cn', 'SAMPLE typed name');
  await new Promise((r) => setTimeout(r, 1500)); // every screen has its first "slots version"

  const gTaken = () => g.waitForFunction((x) => !!document.querySelector('#f-football .slot') && !document.querySelector(`#f-football a.slot[href$="minute=${x}"]`), m, { timeout: LIMIT });
  const gFree = () => g.waitForFunction((x) => !!document.querySelector(`#f-football a.slot[href$="minute=${x}"]`), m, { timeout: LIMIT });
  const bkTaken = () => bk.waitForFunction((x) => document.querySelector(`#slots [data-m="${x}"]`)?.disabled === true, m, { timeout: LIMIT });
  const bkFree = () => bk.waitForFunction((x) => document.querySelector(`#slots [data-m="${x}"]`)?.disabled === false, m, { timeout: LIMIT });
  const adTaken = () => ad.waitForFunction((x) => document.querySelector(`#slotPick .slot[data-m="${x}"]`)?.disabled === true, m, { timeout: LIMIT });
  const adFree = () => ad.waitForFunction((x) => document.querySelector(`#slotPick .slot[data-m="${x}"]`)?.disabled === false, m, { timeout: LIMIT });
  const timed = async (label, fns) => { const t0 = Date.now(); const res = await Promise.all(fns.map((f) => f().then(() => Date.now() - t0, () => null))); ok(res.every((x) => x != null), `${label}: ${res.map((x) => (x == null ? 'not updated' : (x / 1000).toFixed(1) + ' s')).join(' / ')} (board / booking page / staff form)`); };

  // 1. staff reserve it for an offline walk-in customer
  const w = await api('POST', '/api/admin/bookings', { activity: 'football', date, start_minute: m, duration_minutes: 60, customer_name: 'Sample Walk-in', customer_mobile: '01955555555', source: 'walk_in', approve: false });
  ok(w.status === 201, 'staff booked the slot for an offline customer');
  await timed('walk-in booking shows as taken on every open screen without reload', [gTaken, bkTaken, adTaken]);
  ok(await ad.inputValue('#cn') === 'SAMPLE typed name', 'the other staff member\'s typing is kept');
  await g.screenshot({ path: path.join(SHOTS, 'live-taken-phone.png') });
  // the next hour is untouched everywhere
  ok(await bk.$eval(`#slots [data-m="${m + 60}"]`, (x) => !x.disabled), 'the next hour stays free (booking page)');

  // 2. cancel it -> free again everywhere
  const c = await api('POST', `/api/admin/bookings/${w.data.booking.id}/status`, { to: 'cancelled', reason: 'SAMPLE: customer phoned to cancel' });
  ok(c.status === 200, 'staff cancelled the booking');
  await timed('cancellation frees the slot on every open screen', [gFree, bkFree, adFree]);
  await g.screenshot({ path: path.join(SHOTS, 'live-free-again-phone.png') });

  // 3. a maintenance block and its release
  const mb = await api('POST', '/api/admin/maintenance', { unit_code: 'turf', date, start_minute: m, end_minute: m + 60, note: 'SAMPLE: net repair' });
  ok(mb.status === 201, 'maintenance block added');
  await timed('a maintenance block shows as unavailable everywhere', [gTaken, bkTaken, adTaken]);
  await api('DELETE', '/api/admin/maintenance/' + mb.data.id, { reason: 'SAMPLE: done' });
  await timed('releasing the block frees it everywhere', [gFree, bkFree, adFree]);

  ok(await g.evaluate(() => window.__flash) === 0, 'the board never went blank or showed a loading skeleton while refreshing');
  ok(!gErr.length && !bErr.length && !aErr.length, 'no page errors ' + [...gErr, ...bErr, ...aErr].join(' | '));
  // the check itself is tiny
  const sz = (await (await g.context().request.get(base + '/api/public/slots-rev')).body()).length;
  ok(sz < 64, `slots check is ${sz} bytes`);
  await b.close(); srv.close();
  console.log('screenshots: ' + SHOTS);
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
