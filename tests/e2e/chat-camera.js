const fs = require('fs'), os = require('os'), path = require('path');
// Chat camera (desktop: real camera, never the file picker; denied -> clear message), gallery button, floating Chat
// button, Messages screen without the bottom bar, chat list online ring. Run: npm run test:chat (also in test:flow).
const R = path.resolve(__dirname, '../..') + '/';
const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-chat-shots-')); fs.mkdirSync(OUT, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-c74-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const errs = [];
  require(R + 'src/db').get().prepare("UPDATE customers SET photo = '/brand/icon-192.png'").run(); require(R + 'src/db').get().prepare("UPDATE customers SET full_name = '30-SE-Bizli-Chandpur -Torik' WHERE full_name LIKE 'Karim%'").run();
  const login = async (ctx) => {
    await ctx.request.get(base + '/api/csrf'); const cc = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
    await ctx.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': cc } });
  };
  const init = () => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', 'dark'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); };
  // ---------- desktop: camera button opens the camera, not the file picker
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const d = await b.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block', permissions: ['camera'] }); await d.addInitScript(init); await login(d);
  const p = await d.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  let chooser = false; p.on('filechooser', () => { chooser = true; });
  await p.goto(base + '/account/#/messages'); await p.waitForTimeout(2500);
  await p.evaluate(() => { const r = document.querySelector('[data-f]'); r && r.click(); }); await p.waitForTimeout(2000);
  await p.evaluate(() => document.querySelectorAll('.ib-act .ch-av').forEach((a) => a.classList.add('ring')));
  ok(await p.evaluate(() => [...document.querySelectorAll('.ib-act')].every((b) => { const a = b.querySelector('.ch-av').getBoundingClientRect(), l = b.querySelector('small').getBoundingClientRect(); return a.bottom <= l.top + 1; })), 'online ring never covers the name');
  await p.screenshot({ path: `${OUT}/0-desktop-list.png`, clip: { x: 0, y: 0, width: 700, height: 500 } });
  const cam = await p.$('.ch-cam');
  ok(!!cam, 'chat has a camera button');
  if (cam) {
    await cam.click(); await p.waitForTimeout(2000);
    ok(!chooser, 'desktop camera button does NOT open the file picker');
    ok(!!(await p.$('.cam-sheet.in')), 'camera sheet is open');
    ok(await p.evaluate(() => { const v = document.querySelector('.cam-v'); return !!v && v.videoWidth > 0; }), 'live camera video is playing');
    await p.screenshot({ path: `${OUT}/1-desktop-camera.png` });
    await p.click('.cam-shoot'); await p.waitForTimeout(600);
    ok(!!(await p.$('.cam-use:not([hidden])')), 'photo taken: Retake / Send shown');
    await p.screenshot({ path: `${OUT}/2-desktop-photo-taken.png` });
    await p.click('.cam-x'); await p.waitForTimeout(400);
    ok(!(await p.$('.cam-sheet')), 'closing removes the camera (no stuck popup)');
    ok(await p.evaluate(() => !document.querySelector('.cam-sheet') && !!document.querySelector('.ch-cam')), 'chat still works after closing');
  }
  // gallery button stays a file picker
  chooser = false; const gal = await p.$('.ch-tool input[type="file"]');
  if (gal) { const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null), p.evaluate(() => document.querySelector('.ch-tool input[type="file"]').click())]); ok(!!fc, 'photo (gallery) button still opens the file picker'); }
  await b.close();
  // ---------- desktop: camera permission denied -> clear message, closes cleanly
  const b2 = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--deny-permission-prompts'] });
  const d2 = await b2.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' }); await d2.addInitScript(init); await login(d2);
  const p2 = await d2.newPage(); p2.on('pageerror', (e) => errs.push(e.message));
  await p2.goto(base + '/account/#/messages'); await p2.waitForTimeout(2500);
  await p2.evaluate(() => { const r = document.querySelector('[data-f]'); r && r.click(); }); await p2.waitForTimeout(2000);
  if (await p2.$('.ch-cam')) {
    await p2.click('.ch-cam'); await p2.waitForTimeout(2500);
    const txt = await p2.textContent('.cam-msg').catch(() => '');
    ok(/permission|Camera/i.test(txt), 'denied permission shows a clear message: ' + txt.replace(/\s+/g, ' ').slice(0, 60));
    await p2.screenshot({ path: `${OUT}/3-desktop-denied.png` });
    await p2.click('.cam-x'); await p2.waitForTimeout(400); ok(!(await p2.$('.cam-sheet')), 'denied popup closes');
  }
  await b2.close();
  // ---------- phone: floating Chat button; Messages screen has no bottom bar over the composer
  const b3 = await chromium.launch();
  const m = await b3.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' }); await m.addInitScript(init); await login(m);
  const q = await m.newPage(); q.on('pageerror', (e) => errs.push(e.message));
  await q.goto(base + '/facilities.html'); await q.waitForTimeout(2000);
  ok(!!(await q.$('#chatFloat:not([hidden])')), 'floating Chat button on public pages after login');
  await q.screenshot({ path: `${OUT}/4-phone-chat-button.png` });
  const boxes = await q.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; return { cf: r('#chatFloat'), bn: r('.bnav') }; });
  ok(!boxes.bn || boxes.cf[3] <= boxes.bn[1], 'chat button sits above the bottom bar (no overlap)');
  await q.click('#chatFloat'); await q.waitForTimeout(2500);
  ok(/\/account\/#\/messages/.test(q.url()), 'tapping it opens Messages directly');
  ok(await q.evaluate(() => { const b = document.querySelector('.bnav'); return !b || getComputedStyle(b).display === 'none'; }), 'Messages screen: bottom bar hidden');
  ok(await q.evaluate(() => document.getElementById('chatFloat').hidden), 'Messages screen: chat button hidden');
  await q.evaluate(() => { const r = document.querySelector('[data-f]'); r && r.click(); }); await q.waitForTimeout(2000);
  await q.screenshot({ path: `${OUT}/5-phone-messages.png` });
  const form = await q.evaluate(() => { const f = document.querySelector('.ch-form'); if (!f) return null; const r = f.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 20, r.top + r.height / 2); return !!el && !!el.closest('.ch-form'); });
  ok(form !== false, 'composer is not covered by anything');
  await q.goto(base + '/account/'); await q.waitForTimeout(2000);
  ok(!!(await q.$('#chatFloat:not([hidden])')) && !(await q.$('#chatFab')), 'account dashboard: one chat button (the new one)');
  await q.screenshot({ path: `${OUT}/6-phone-account.png` });
  const dk = await b3.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' }); await dk.addInitScript(init); await login(dk);
  const w = await dk.newPage(); await w.goto(base + '/'); await w.waitForTimeout(2000);
  await w.screenshot({ path: `${OUT}/7-desktop-chat-button.png` });
  ok(!!(await w.$('#chatFloat:not([hidden])')), 'desktop shows the chat button (right side)');
  await b3.close();
  ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  srv.close(); process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
