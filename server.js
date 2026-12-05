'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const config = require('./src/config');
const db = require('./src/db');
const auth = require('./src/auth');
const perms = require('./src/permissions');
const bookings = require('./src/bookings');
const voucherView = require('./src/voucherView');
const rl = require('./src/ratelimit');
const { HttpError } = require('./src/util');

function createApp() {
  // Stock photos ship in public/images/stock; make sure every media slot knows its default (idempotent, cheap).
  try { require('./scripts/import-stock').ensureRegistered(); } catch (e) { console.error('stock images:', e.message); }
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", 'https://challenges.cloudflare.com', 'https://accounts.google.com/gsi/client'],
        'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'frame-src': ['https://www.google.com', 'https://maps.google.com', 'https://challenges.cloudflare.com', 'https://accounts.google.com/gsi/'],
        'font-src': ["'self'"],
        'connect-src': ["'self'", 'https://accounts.google.com/gsi/', ...(config.cookieSecure ? ['wss:'] : ['ws:', 'wss:'])],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'script-src-attr': ["'none'"],
        'worker-src': ["'self'"],
        'manifest-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': config.cookieSecure ? [] : null,
      },
    },
    strictTransportSecurity: config.cookieSecure ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
    // Google sign-in opens a pop-up that must be able to answer this page.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  // Browser features the site never uses are switched off (camera stays on for the staff QR gate check-in).
  const PERMISSIONS = 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=(), interest-cohort=()';
  app.use((req, res, next) => { res.setHeader('Permissions-Policy', PERMISSIONS); next(); });

  // Instant page switches: the browser prepares a public page as soon as a finger touches (or a mouse rests on) a link.
  // Same pages, same animations — they are just ready before the tap ends. Never for admin, API, account or logout.
  const SPEC_RULES = JSON.stringify({
    prerender: [{ source: 'document', where: { and: [{ href_matches: '/*' }, { not: { href_matches: ['/admin*', '/api/*', '/account*', '/v/*', '/voucher*', '/booking*', '/*\\?*logout*'] } }, { not: { selector_matches: '[data-logout], [target=_blank], [download], [rel~=nofollow]' } }] }, eagerness: 'moderate' }],
    prefetch: [{ source: 'document', where: { and: [{ href_matches: '/*' }, { not: { href_matches: ['/admin*', '/api/*', '/v/*'] } }, { not: { selector_matches: '[data-logout]' } }] }, eagerness: 'moderate' }],
  });
  app.get('/speculation-rules.json', (req, res) => { res.type('application/speculationrules+json'); res.setHeader('Cache-Control', 'public, max-age=3600'); res.send(SPEC_RULES); });
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/admin') && (req.path === '/' || /\.html$|^\/[a-z-]+$/.test(req.path) || req.path.startsWith('/account'))) res.setHeader('Speculation-Rules', '"/speculation-rules.json"');
    next();
  });

  app.use(express.json({ limit: '256kb' }));
  app.use(auth.attach);

  // Self-hosted fonts (no third-party requests).
  const fontRoot = path.join(__dirname, 'node_modules', '@fontsource');
  app.use('/fonts', express.static(fontRoot, { maxAge: '30d', immutable: true, fallthrough: false, index: false }));
  // Motion libraries (GSAP + ScrollTrigger, Lenis), self-hosted — no third-party script requests.
  const { compressed } = require('./src/staticCompress');
  const D30 = 30 * 86400 * 1000;
  app.use('/vendor/gsap', compressed(path.join(__dirname, 'node_modules', 'gsap', 'dist'), { maxAge: D30 }));
  app.use('/vendor/lenis', compressed(path.join(__dirname, 'node_modules', 'lenis', 'dist'), { maxAge: D30 }));
  app.use('/vendor/gsap', express.static(path.join(__dirname, 'node_modules', 'gsap', 'dist'), { maxAge: '30d', fallthrough: false, index: false }));
  app.use('/vendor/lenis', express.static(path.join(__dirname, 'node_modules', 'lenis', 'dist'), { maxAge: '30d', fallthrough: false, index: false }));
  app.use('/vendor/jsqr', express.static(path.join(__dirname, 'node_modules', 'jsqr', 'dist'), { maxAge: '30d', fallthrough: false, index: false })); // QR reading for the gate scanner (iPhone fallback)

  // ------------------------------------------------------------ hidden admin panel
  // /admin and /api/admin answer 404 unless the visitor came through the secret admin address or is signed-in staff.
  const pubDir = path.join(__dirname, 'public');
  app.use(require('./src/adminGate').middleware(pubDir));

  // ------------------------------------------------------------ API
  // SMS forwarder webhook: token-authenticated server-to-server call, so it sits before the CSRF check.
  app.use('/api/sms-webhook', require('./src/routes/smsWebhook'));
  // v8.5 scheduler hook for shared hosting: the host's cron calls this every few minutes with the header X-Cron-Token.
  // Answers 404 unless CRON_TOKEN (24+ characters) is set and matches, like the hidden admin.
  app.all('/api/cron', (req, res) => {
    const want = Buffer.from(config.cronToken || ''), got = Buffer.from(String(req.get('x-cron-token') || ''));
    if (want.length < 24 || want.length !== got.length || !require('crypto').timingSafeEqual(want, got)) return res.status(404).json({ error: 'not_found', message: 'Not found.' });
    runMaintenance();
    try { require('./src/discounts').expirePoints(); } catch (e) { console.error('points expiry failed', e); }
    const nightly = require('./src/nightly').runIfDue();
    res.json({ ok: true, nightly });
  });

  const api = express.Router();
  api.use(require('./src/staticCompress').jsonCompress);
  api.use(auth.csrfProtect);
  api.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use('/auth', require('./src/routes/authRoutes').customer);
  api.use('/admin/auth', require('./src/routes/authRoutes').staff);
  api.use('/admin', require('./src/routes/admin'));
  api.use('/me', require('./src/routes/customer'));
  api.use('/', require('./src/routes/public').router);
  api.use((req, res) => res.status(404).json({ error: 'not_found', message: 'Not found.' }));
  app.use('/api', api);

  // ------------------------------------------------------------ voucher QR validation (minimal info only)
  // Staff e-mail confirmation link (sent from the venue's Gmail). Minimal page: no staff details beyond the first name.
  app.get('/verify-email', rl.perIp('staff_email_verify', 30, 600), (req, res) => {
    const r = require('./src/staffVerify').confirm(String(req.query.t || ''), { ip: req.ip });
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const msg = r.ok ? ['E-mail confirmed', `Thank you, ${esc(String(r.name).split(' ')[0])}. Your staff account is confirmed. You can sign in now.`]
      : r.reason === 'used' ? ['Already confirmed', 'This link was already used. Nothing else to do.']
      : r.reason === 'expired' ? ['Link expired', 'Ask the Super Admin to send a new confirmation link.']
      : ['Link not valid', 'This link is not valid any more. Ask the Super Admin to send a new one.'];
    res.setHeader('Cache-Control', 'no-store');
    res.status(r.ok || r.reason === 'used' ? 200 : 400).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${msg[0]} · Nexus7 Arena</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0F0C0A;color:#F3EDE4;font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:440px;margin:24px;padding:32px;border-radius:24px;background:#16120F;border:1px solid rgba(243,237,228,.12);text-align:center}
h1{margin:0 0 8px;font-size:1.6rem}p{margin:0;color:#DDD3C6}.dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;display:grid;place-items:center;font-size:28px;background:${r.ok || r.reason === 'used' ? '#FF6A2B' : '#3A2A20'};color:#1A0D06}</style></head>
<body><main><div class="dot">${r.ok || r.reason === 'used' ? '&#10003;' : '!'}</div><h1>${msg[0]}</h1><p>${msg[1]}</p></main></body></html>`);
  });

  app.get('/v/:token', rl.perIp('voucher_validate', 60, 600), (req, res) => {
    const info = voucherView.validation(req.params.token);
    const canCheckin = !!req.staff && perms.has(req.staff.role, 'vouchers.checkin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const body = !info.voucher_status
      ? `<div class="vres bad"><h1>Not a valid voucher</h1><p>This code does not match any ${esc(require('./src/settings').get('business_name'))} voucher.</p></div>`
      : `<div class="vres ${info.valid ? 'ok' : 'bad'}">
          <h1>${info.valid ? 'Valid voucher' : 'Voucher ' + esc(info.voucher_status)}</h1>
          <dl>
            <dt>Voucher</dt><dd>…${esc(info.voucher_no_tail)}</dd>
            <dt>Activity</dt><dd>${esc(info.activity_en)}</dd>
            <dt>Area</dt><dd>${esc(info.area)}</dd>
            <dt>Date</dt><dd>${esc(info.date_label)}</dd>
            <dt>Time</dt><dd class="num">${esc(info.time_label)}</dd>
          </dl>
          ${info.valid && canCheckin ? `<button class="btn btn-primary" id="checkin" data-token="${esc(req.params.token)}">Check in now</button><p id="checkin-msg" role="status"></p>` : ''}
        </div>`;
    res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Voucher check · ${esc(require('./src/settings').get('business_name'))}</title><link rel="icon" href="/brand/favicon.svg"><link rel="stylesheet" href="/assets/css/tokens.css"><link rel="stylesheet" href="/brand/theme.css"><link rel="stylesheet" href="/assets/css/app.css"></head>
      <body class="vpage"><main class="wrap narrow"><a class="brand" href="/" data-logo></a>${body}
      <p class="muted small">Only minimum details are shown here. Times are Asia/Dhaka.</p></main>
      <script src="/assets/js/app.js"></script><script src="/assets/js/vcheck.js"></script></body></html>`);
  });

  // ------------------------------------------------------------ pages
  const pub = path.join(__dirname, 'public');
  const page = (f) => (req, res) => res.sendFile(path.join(pub, f));
  // Old v1 links.
  app.get('/sport/:code', (req, res) => res.redirect(301, '/facility.html?code=' + encodeURIComponent(req.params.code)));
  app.get('/pricing.html', (req, res) => res.redirect(301, '/facilities.html'));
  // Blurred page backgrounds made from the current venue photos.
  require('./src/pageBackground').route(app);
  // PWA: the service worker must always be fresh, and is limited to this site.
  // v8.4.1 the offline cache is named after the installed version, so every update (manual or automatic) gives browsers a
  // new service worker that drops the old cached pages, scripts and styles (before, a new app.js could stay hidden).
  app.get('/sw.js', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache'); res.setHeader('Service-Worker-Allowed', '/'); res.type('application/javascript');
    const v = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version; } catch { return '0'; } })();
    res.send(fs.readFileSync(path.join(pub, 'sw.js'), 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = 'nx7-shell-${v}';`));
  });
  // Brand: manifest and theme colours are generated from Admin > Settings > Brand (files in /public/brand).
  app.get('/manifest.webmanifest', (req, res) => { res.type('application/manifest+json'); res.setHeader('Cache-Control', 'no-cache'); res.send(JSON.stringify(require('./src/brand').manifest())); });
  app.get('/brand/theme.css', (req, res) => { res.type('text/css'); res.setHeader('Cache-Control', 'no-cache'); res.send(require('./src/brand').themeCss()); });
  // Uploaded files are images only; never let a browser treat them as anything else.
  app.use(['/images', '/brand'], (req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"); next(); });
  // Hidden design-system page (not linked, not indexed).
  app.get('/styleguide', (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    // Only this page may be framed, and only by itself (it shows the dark and light themes side by side).
    const csp = String(res.getHeader('Content-Security-Policy') || '').replace("frame-ancestors 'none'", "frame-ancestors 'self'").replace('frame-src ', "frame-src 'self' ");
    res.setHeader('Content-Security-Policy', csp); res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.sendFile(path.join(pub, 'styleguide.html'));
  });
  // Photos whose address carries a version (?v=…) never change under that address: let browsers keep them for 30 days
  // (a new photo gets a new ?v=, so changes still show at once). Saves a round trip per photo on every visit.
  const imgStatic = express.static(path.join(pub, 'images'), { maxAge: '30d', immutable: true, index: false });
  app.use('/images', (req, res, next) => (req.query.v ? imgStatic(req, res, next) : next()));
  // Text files (CSS/JS/SVG/HTML…) compressed with Brotli/gzip: about 4–5× fewer bytes, same files.
  app.use(compressed(pub, { maxAge: config.env === 'production' ? 3600 * 1000 : 0, html: true }));
  app.use(express.static(pub, { extensions: ['html'], maxAge: config.env === 'production' ? '1h' : 0,
    setHeaders: (res, p) => { if (['.js', '.css', '.html', '.webmanifest', '.json'].includes(path.extname(p).toLowerCase())) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.use((req, res) => res.status(404).sendFile(path.join(pub, '404.html')));

  // ------------------------------------------------------------ errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      if (err.status === 429 && err.extra?.retry_after) res.setHeader('Retry-After', err.extra.retry_after);
      return res.status(err.status).json({ error: err.code, message: err.message, ...(err.extra || {}) });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json', message: 'Invalid request.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: 'Request too large.' });
    if (err.code === 'SQLITE_BUSY') return res.status(503).json({ error: 'busy', message: 'The system is busy. Please try again.' });
    console.error(new Date().toISOString(), req.method, req.originalUrl, err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
  });
  // app.listen() → plain HTTP server with the live (WebSocket) endpoint /ws attached.
  app.listen = function listen(...args) { const s = require('http').createServer(app); require('./src/realtime').attach(s); return s.listen(...args); };
  return app;
}

/** The once-a-minute housekeeping (also run by the host's scheduler on shared hosting, see /api/cron). */
function runMaintenance() {
  try { require('./src/gate').sweep(); } catch (e) { console.error('session sweep', e.message); }
  try {
    bookings.expireStale(); bookings.autoComplete(); require('./src/notify').runAutomations();
    require('./src/recurring').sweep(); auth.sweepSessions(); rl.sweep(); require('./src/social').sweepExpired();
    const upd = require('./src/updater'); upd.checkRestart(); upd.autoTick(); // restart after update-windows.bat; auto-update every hour
  } catch (e) { console.error('sweep failed', e); }
}
function startMaintenanceTimers() {
  const tick = runMaintenance;
  setInterval(() => { try { require('./src/discounts').expirePoints(); } catch (e) { console.error('points expiry failed', e); } }, 6 * 3600 * 1000).unref();
  setInterval(tick, 60 * 1000).unref();
  // Nightly self-check just after 02:00 (Dhaka): integrity check, verified backup, tidy-up, file self-test (src/nightly.js).
  require('./src/nightly').schedule();
}

if (require.main === module) {
  require('./scripts/migrate')({ quiet: true });
  db.get();
  require('./src/brand').ensure().catch((e) => console.error('brand files:', e.message));
  require('./scripts/import-stock').ensureRegistered();
  const app = createApp();
  startMaintenanceTimers();
  const httpServer = app.listen(config.port, config.host, () => {
    console.log(`${require('./src/settings').get('business_name') || 'Nexus7'} running.`);
    console.log(`  On this PC:        http://localhost:${config.port}`);
    if (config.host === '0.0.0.0') {
      const lan = require('./src/lan');
      const list = lan.addresses();
      const best = list.find((a) => !a.virtual);
      if (best) {
        console.log(`  Phone on same Wi-Fi: http://${best.ip}:${config.port}   <- type this on the phone (or scan the QR code below)`);
        for (const a of list.filter((x) => x !== best)) console.log(`  (other adapter "${a.name}"${a.virtual ? ', virtual — will not work from a phone' : ''}: http://${a.ip}:${config.port})`);
        lan.qr(`http://${best.ip}:${config.port}`).then((q) => { if (q) console.log(q); });
        if (process.platform === 'win32') console.log('  Phone cannot connect? Double-click "allow-phone-windows.bat" once (Windows firewall).');
      } else console.log('  No Wi-Fi/network address found — connect this PC to the same Wi-Fi as the phone.');
    } else console.log(`  Only reachable from this PC (HOST=${config.host}). Set HOST=0.0.0.0 in .env to allow phones on the Wi-Fi.`);
    // The admin address is secret: printed here (on the PC running the server) and shown in Admin > Security only.
    console.log(`  Admin (keep secret): http://localhost:${config.port}${require('./src/adminGate').adminPath()}/`);
    const tok = require('./src/sms/token').status();
    console.log(`  SMS webhook:        ${tok.configured ? 'token set' : 'no token set (webhook refuses calls)'}`);
  });
}

module.exports = { createApp, runMaintenance, startMaintenanceTimers };
