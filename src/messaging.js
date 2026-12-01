'use strict';
// Outgoing SMS / email. Nothing is ever reported as sent unless a provider is configured AND the request succeeded.
// With no provider the message is stored with status 'not_configured' so staff can see exactly what was not sent.
const db = require('./db');
const settings = require('./settings');

function secret(key) {
  const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : '';
}

function providerStatus() {
  const s = settings.getAll();
  const smsModule = s.sms_module_enabled === true;
  const smsConfigured = smsModule && s.sms_provider === 'http' && !!s.sms_http_url;
  const emailConfigured = (s.email_provider === 'http' && !!s.email_http_url)
    || (s.email_provider === 'smtp' && !!s.email_smtp_host && !!s.email_smtp_user && !!secret('email_smtp_pass'));
  return {
    sms: { module_enabled: smsModule, configured: smsConfigured, tested_ok: !!(s.sms_last_test && s.sms_last_test.ok), last_test: s.sms_last_test },
    email: { configured: emailConfigured, tested_ok: !!(s.email_last_test && s.email_last_test.ok), last_test: s.email_last_test },
    whatsapp: { configured: false, tested_ok: false, last_test: null },
  };
}

const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? encodeURIComponent(vars[k]) : m));
const fillRaw = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? JSON.stringify(String(vars[k])).slice(1, -1) : m));

async function httpSend(channel, to, subject, body) {
  const s = settings.getAll();
  // Gmail / any SMTP server: built-in client, no packages.
  if (channel === 'email' && s.email_provider === 'smtp') {
    return require('./smtp').sendMail({ host: s.email_smtp_host, port: s.email_smtp_port, user: s.email_smtp_user, pass: secret('email_smtp_pass'),
      from: s.email_smtp_user, fromName: s.email_from_name || 'Nexus7 Arena', to, subject: subject || 'Nexus7 Arena', text: body,
      plain: process.env.NODE_ENV === 'test' && process.env.NX7_SMTP_PLAIN === '1' });
  }
  const key = secret(channel === 'sms' ? 'sms_api_key' : 'email_api_key');
  const vars = { to, message: body, subject: subject || '', key, sender: s.sms_sender_id || '', from: s.email_from || '' };
  const url = fill(channel === 'sms' ? s.sms_http_url : s.email_http_url, vars);
  const method = channel === 'sms' ? (s.sms_http_method || 'GET') : 'POST';
  const opts = { method, signal: AbortSignal.timeout(10000) };
  if (method === 'POST') {
    const tpl = channel === 'sms' ? (s.sms_http_body || '{"to":"{to}","message":"{message}"}') : '{"to":"{to}","from":"{from}","subject":"{subject}","text":"{message}"}';
    opts.body = fillRaw(tpl, vars);
    opts.headers = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
  }
  const res = await fetch(url, opts);
  const text = (await res.text()).slice(0, 300);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return text;
}

/**
 * Queue and (when configured) send. Returns the outbox row status.
 * In tests (NODE_ENV=test) providers are never called.
 */
function send(channel, recipient, body, { subject = null, purpose = null, sensitive = false } = {}) {
  const st = providerStatus()[channel];
  const t = db.now();
  const id = Number(db.get().prepare(`INSERT INTO outbox_messages(channel, recipient, subject, body, purpose, status, sensitive, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(channel, recipient, subject, body, purpose, st.configured ? 'queued' : 'not_configured', sensitive ? 1 : 0, t).lastInsertRowid);
  if (st.configured && (process.env.NODE_ENV !== 'test' || process.env.NX7_SMTP_PLAIN === '1')) {
    httpSend(channel, recipient, subject, body)
      .then(() => db.get().prepare(`UPDATE outbox_messages SET status = 'sent', sent_at = ? WHERE id = ?`).run(db.now(), id))
      .catch((e) => db.get().prepare(`UPDATE outbox_messages SET status = 'failed', error = ? WHERE id = ?`).run(String(e.message).slice(0, 300), id));
  }
  return { id, status: st.configured ? 'queued' : 'not_configured' };
}

/** Admin "send test" button: real request, result stored so the UI can show tested / failed honestly. */
async function test(channel, recipient, staffId) {
  const key = channel === 'sms' ? 'sms_last_test' : 'email_last_test';
  if (!providerStatus()[channel].configured) {
    const r = { at: db.now(), ok: false, detail: 'No provider is configured.' };
    settings.set(key, r, staffId); return r;
  }
  let r;
  try {
    const out = await httpSend(channel, recipient, 'Nexus7 test', 'Nexus7 test message. If you received this, the provider works.');
    r = { at: db.now(), ok: true, detail: `Provider accepted the request: ${out.slice(0, 120)}` };
  } catch (e) { r = { at: db.now(), ok: false, detail: String(e.message).slice(0, 200) }; }
  settings.set(key, r, staffId);
  db.get().prepare(`INSERT INTO outbox_messages(channel, recipient, subject, body, purpose, status, error, created_at, sent_at) VALUES (?, ?, ?, ?, 'test', ?, ?, ?, ?)`)
    .run(channel, recipient, 'Test', 'Provider test', r.ok ? 'sent' : 'failed', r.ok ? null : r.detail, db.now(), r.ok ? db.now() : null);
  return r;
}

module.exports = { send, test, providerStatus, secret };
