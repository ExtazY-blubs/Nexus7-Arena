'use strict';
const path = require('path');
require('dotenv').config({ path: process.env.NX7_ENV_FILE || path.join(__dirname, '..', '.env'), quiet: true });

const root = path.join(__dirname, '..');
const abs = (p, d) => path.resolve(root, p || d);

const config = {
  root,
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  env: process.env.NODE_ENV || 'development',
  sessionSecret: process.env.SESSION_SECRET || '',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  trustProxy: parseInt(process.env.TRUST_PROXY || '0', 10),
  dbPath: abs(process.env.DB_PATH, './data/nexus7.db'),
  backupDir: abs(process.env.BACKUP_DIR, './backups'),
  backupKeep: parseInt(process.env.BACKUP_KEEP || '30', 10),
  backupDaily: process.env.BACKUP_DAILY === 'true',
  // Optional second copy of every backup, off this machine's disk (e.g. a Google Drive for desktop folder).
  backupCopyDir: process.env.BACKUP_COPY_DIR ? path.resolve(process.env.BACKUP_COPY_DIR) : '',
  uploadDir: abs(process.env.UPLOAD_DIR, './storage/uploads'),
  smsWebhookToken: process.env.SMS_WEBHOOK_TOKEN || '',
  // v8.5 shared hosting (cPanel "Setup Node.js App"): the app may sleep between visits, so the host's scheduler calls
  // /api/cron every few minutes with CRON_TOKEN to run reminders / expiry / the nightly check, and the heavy
  // screenshot reader is switched off (payments go to manual review).
  sharedHosting: process.env.SHARED_HOSTING === '1',
  cronToken: process.env.CRON_TOKEN || '',
};

if (!config.sessionSecret || config.sessionSecret === 'change-me' || config.sessionSecret.length < 32) {
  if (config.env === 'production') {
    throw new Error('SESSION_SECRET must be set to a long random value in .env');
  }
  if (!config.sessionSecret || config.sessionSecret === 'change-me') {
    // Development fallback so tests can run; production refuses to start.
    config.sessionSecret = 'dev-only-insecure-secret-' + 'x'.repeat(32);
  }
}

module.exports = config;
