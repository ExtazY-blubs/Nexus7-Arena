// End-to-end gate test in a real phone-sized Chromium with a fake rear camera that "sees" the voucher QR.
// Flow: partly paid -> NOT PERMITTED; pay balance -> PERMITTED -> confirm -> CHECKED IN + live timer; same QR again ->
// already checked in; manual reference fallback; live session board. Screenshots to OUT.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
// Run: npm run test:gate  (also part of npm run test:flow). Needs ffmpeg for the fake camera; skips the camera part without it.
const R = path.resolve(__dirname, '../..') + '/';
const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-gate-shots-')); fs.mkdirSync(OUT, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-gate-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok -', m); };
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((ok) => srv.once('listening', ok));
  const base = `http://localhost:${srv.address().port}`;
  const db = require(R + 'src/db');
  // a booking happening now for football, partly paid
  const b = db.get().prepare(`SELECT b.* FROM bookings b JOIN vouchers v ON v.booking_id = b.id WHERE b.booking_status = 'approved' AND v.status = 'approved' AND b.due_amount > 0 AND b.paid_amount > 0 AND b.recurring_id IS NULL AND b.customer_id IS NOT NULL ORDER BY b.id LIMIT 1`).get();
  const now = db.now(), start = now - 600, end = start + (b.end_at - b.start_at);
  db.get().prepare(`UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?`).run(start, end, b.id);
  db.get().prepare(`UPDATE reservations SET start_at = ?, end_at = ? WHERE booking_id = ?`).run(start, end, b.id);
  db.get().prepare(`UPDATE reservation_units SET start_at = ?, end_at = ? WHERE reservation_id IN (SELECT id FROM reservations WHERE booking_id = ?)`).run(start, end, b.id);
  require(R + 'src/bookings').recalcPayment(b.id);
  const v = db.get().prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(b.id);
  // fake camera: the voucher QR (the same link the customer's voucher shows) as a y4m video
  const png = path.join(dir, 'qr.png'), y4m = path.join(dir, 'qr.y4m');
  await require('qrcode').toFile(png, `${base}/v/${v.qr_token}`, { width: 480, margin: 4 });
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { console.log('skip - ffmpeg not installed (camera test needs it)'); srv.close(); process.exit(0); }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-loop', '1', '-i', png, '-vf', 'pad=640:480:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p', '-t', '2', '-r', '10', y4m]);
  const br = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
  const ctx = await br.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', permissions: ['camera'] });
  await ctx.request.get(base + '/api/csrf'); await ctx.request.get(base + require(R + 'src/adminGate').staffPath() + '/', { maxRedirects: 0 });
  const sc = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
  // a gate staff member (Booking Staff role: may check in)
  const auth = require(R + 'src/auth');
  db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES ('Gate Staff (SAMPLE)', 'gate.sample', ?, 'booking_staff', 'active', ?)`).run(await auth.hashPassword('gate-pass-12345'), now);
  assert((await ctx.request.post(base + '/api/admin/auth/login', { data: { username: 'gate.sample', password: 'gate-pass-12345' }, headers: { 'x-csrf-token': sc } })).ok(), 'gate staff signs in');
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + '/admin/#/checkin'); await p.waitForTimeout(1500);
  await p.screenshot({ path: `${OUT}/1-scanner-idle.png` });
  await p.click('#camOn');
  await p.waitForSelector('.gate-banner', { timeout: 15000 });
  await p.waitForTimeout(500);
  const t1 = await p.textContent('.gate-banner');
  assert(/PAYMENT INCOMPLETE/.test(t1), 'camera scan of a partly paid booking -> ENTRY NOT ALLOWED — PAYMENT INCOMPLETE');
  assert(/PARTIALLY PAID/.test(await p.textContent('.gate-kv')), 'shows PARTIALLY PAID');
  assert(!(await p.$('#ci')), 'no check-in button when not permitted');
  await p.screenshot({ path: `${OUT}/2-partly-paid-refused.png`, fullPage: true });
  // balance paid at the counter (staff record -> verified)
  await require(R + 'src/payments').recordFor('booking', b.id, { method: 'cash', amount: db.get().prepare('SELECT due_amount FROM bookings WHERE id = ?').get(b.id).due_amount }, { staff: { id: 1 }, ip: null });
  await p.click('[data-next]'); await p.waitForTimeout(400);
  await p.waitForSelector('#ci', { timeout: 15000 });
  assert(/FULLY PAID/.test(await p.textContent('.gate-kv')), 'after full payment: FULLY PAID, ৳0 balance');
  await p.screenshot({ path: `${OUT}/3-permitted.png`, fullPage: true });
  await p.click('#ci'); await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/4-confirm.png` });
  await p.getByRole('button', { name: 'Check in', exact: true }).click();
  await p.waitForSelector('#gLeft', { timeout: 10000 });
  assert(/CHECKED IN/.test(await p.textContent('.gate-banner')), 'confirmed -> CHECKED IN — WELCOME');
  const left1 = await p.textContent('#gLeft'); await p.waitForTimeout(2100); const left2 = await p.textContent('#gLeft');
  assert(left1 !== left2, `live countdown ticks (${left1} -> ${left2})`);
  await p.screenshot({ path: `${OUT}/5-checked-in.png`, fullPage: true });
  // same QR again (scan next booking with the same voucher) -> already checked in
  await p.click('[data-next]'); await p.waitForTimeout(6500);
  await p.waitForSelector('.gate-banner', { timeout: 15000 });
  assert(/ALREADY CHECKED IN/.test(await p.textContent('.gate-banner')), 'second scan -> ALREADY CHECKED IN');
  await p.screenshot({ path: `${OUT}/6-duplicate.png` });
  // manual fallback: a different booking by reference (not approved / not today)
  await p.click('#camOff').catch(() => {});
  const other = db.get().prepare(`SELECT reference FROM bookings WHERE booking_status = 'pending' LIMIT 1`).get();
  await p.fill('#refIn', other.reference); await p.click('#refF button');
  await p.waitForTimeout(1200);
  assert(/NOT APPROVED|NO VALID VOUCHER|PAYMENT|TOO EARLY|OVER/.test(await p.textContent('.gate-banner')), 'typed reference works and refuses an unapproved booking');
  // live session board with the countdown; refresh keeps the time (server time)
  await p.reload(); await p.waitForTimeout(2000);
  const liveTxt = await p.textContent('#live');
  assert(liveTxt.includes(b.reference), 'live sessions list shows the running session after a refresh');
  await (await p.$('.gate-live')).screenshot({ path: `${OUT}/7-live-sessions.png` });
  // the player sees the same countdown on their dashboard
  if (b.customer_id) {
    const cust = db.get().prepare('SELECT mobile FROM customers WHERE id = ?').get(b.customer_id);
    const cc = await br.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
    await cc.addInitScript(() => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', 'dark'); });
    await cc.request.get(base + '/api/csrf'); const c2 = decodeURIComponent((await cc.cookies()).find((c) => c.name === 'nx7_csrf').value);
    await cc.request.post(base + '/api/auth/login', { data: { identifier: cust.mobile, password: sample.password }, headers: { 'x-csrf-token': c2 } });
    const cp = await cc.newPage(); await cp.goto(base + '/account/'); await cp.waitForTimeout(2200);
    assert(!!(await cp.$('.acc-live [data-left-until]')), 'player dashboard shows the live session countdown');
    await cp.screenshot({ path: `${OUT}/8-player-live.png` });
  }
  assert(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await br.close(); srv.close(); process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
