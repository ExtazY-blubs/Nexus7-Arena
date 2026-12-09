'use strict';
// Cloudflare replacement for src/config.js: values come from the Worker environment (wrangler.toml vars + secrets).
const config = {
  root: '/', port: 0, host: '0.0.0.0', env: 'production', sessionSecret: '', publicBaseUrl: '', cookieSecure: true, trustProxy: 1,
  // dbPath is not a real file: the folders next to it (/data/payment-screenshots, /data/chat-blobs) are stored files (shim/fs.js)
  dbPath: '/data/nexus7.db', backupDir: '', backupKeep: 30, backupDaily: false, backupCopyDir: '', uploadDir: '/uploads',
  smsWebhookToken: '', sharedHosting: true, cronToken: '', platform: 'cloudflare',
};
config.load = function load(env) {
  config.env = env.ENVIRONMENT === 'test' ? 'test' : 'production';
  config.sessionSecret = env.SESSION_SECRET || '';
  if (env.STAFF_PATH) process.env.STAFF_PATH = String(env.STAFF_PATH); // sign-in address for every role (src/adminGate.js)
  if (env.ADMIN_PATH) process.env.ADMIN_PATH = String(env.ADMIN_PATH); // retired Super Admin address (v8.22: only forwards to the staff sign-in)
  config.publicBaseUrl = String(env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  config.cookieSecure = env.COOKIE_SECURE !== 'false';
  config.smsWebhookToken = env.SMS_WEBHOOK_TOKEN || '';
  config.cronToken = env.CRON_TOKEN || '';
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    if (config.env === 'production') throw new Error('SESSION_SECRET must be set (wrangler secret put SESSION_SECRET)');
    config.sessionSecret = 'dev-only-insecure-secret-' + 'x'.repeat(32);
  }
  process.env.NODE_ENV = config.env;
  globalThis.__nx7NodeEnv = config.env; // read wherever the code says process.env.NODE_ENV (tools/build-worker.mjs)
  process.env.SHARED_HOSTING = '1'; // no server-side OCR on Cloudflare (payments go to manual review; see src/paymentVerificationAgent.js)
  return config;
};
module.exports = config;
