'use strict';
// The Express API of server.js, mounted the same way, minus what Cloudflare Pages does itself (static files, fonts,
// vendor libraries, sw.js). Runs inside the Durable Object (index.js). Keep in step with server.js createApp().
const express = require('express');
const auth = require('../../src/auth');
const rl = require('../../src/ratelimit');
const { HttpError } = require('../../src/util');

const PERMISSIONS = 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=(), interest-cohort=()';

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // only the Pages Function can reach the Durable Object; it sets X-Forwarded-For from cf-connecting-ip
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    // Files of the static site: the Pages Function serves them (X-NX7-Asset) with this response's status and headers.
    res.sendFile = function sendFile(p) {
      const rel = String(p).replace(/\\/g, '/').replace(/^.*?\/public\//, '/');
      this.setHeader('X-NX7-Asset', rel);
      this.end();
    };
    next();
  });
  app.use(express.json({ limit: '256kb' }));
  app.use(auth.attach);
  app.use(require('../../src/adminGate').middleware('/public'));

  app.use('/api/sms-webhook', require('../../src/routes/smsWebhook'));

  const api = express.Router();
  api.use(auth.csrfProtect);
  api.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use('/auth', require('../../src/routes/authRoutes').customer);
  api.use('/admin/auth', require('../../src/routes/authRoutes').staff);
  api.use('/admin', require('../../src/routes/admin'));
  api.use('/me', require('../../src/routes/customer'));
  api.use('/', require('../../src/routes/public').router);
  api.use((req, res) => res.status(404).json({ error: 'not_found', message: 'Not found.' }));
  app.use('/api', api);

  // /admin pages that passed the gate: served by Pages from the static files
  app.get(/^\/admin(\/.*)?$/, (req, res) => {
    const f = req.path === '/admin' || req.path === '/admin/' ? '/admin/index.html' : req.path;
    res.sendFile('/public' + f);
  });
  app.use((req, res) => res.status(404).sendFile('/public/404.html'));

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof HttpError) {
      if (err.status === 429 && err.extra?.retry_after) res.setHeader('Retry-After', err.extra.retry_after);
      return res.status(err.status).json({ error: err.code, message: err.message, ...(err.extra || {}) });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json', message: 'Invalid request.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: 'Request too large.' });
    console.error(new Date().toISOString(), req.method, req.originalUrl, err && err.stack || err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
  });
  return app;
}

/** Once-a-minute housekeeping (server.js runMaintenance) — run by the Durable Object alarm. */
function runMaintenance() {
  const bookings = require('../../src/bookings');
  try { require('../../src/gate').sweep(); } catch (e) { console.error('session sweep', e.message); }
  for (const [name, fn] of [
    ['expire', () => bookings.expireStale()], ['complete', () => bookings.autoComplete()], ['automations', () => require('../../src/notify').runAutomations()],
    ['recurring', () => require('../../src/recurring').sweep()], ['sessions', () => auth.sweepSessions()], ['ratelimit', () => rl.sweep()],
    ['social', () => require('../../src/social').sweepExpired()],
  ]) { try { fn(); } catch (e) { console.error('maintenance', name, e && e.message); } }
}

module.exports = { createApp, runMaintenance };
