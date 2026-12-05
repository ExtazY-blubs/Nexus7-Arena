// Port of src/messaging.js. Nothing is ever reported as sent unless a provider is configured AND the request succeeded.
// With no provider the message is stored with status 'not_configured' so staff can see exactly what was not sent.
// Cloudflare difference: Workers cannot use the built-in SMTP client (Gmail SMTP) — e-mail on Cloudflare goes through
// an HTTP API (Brevo, Phase 9). Until that is set up and tested, e-mail counts as NOT configured here.
import { first, now, run } from './db';
import * as settings from './settings';

type Channel = 'sms' | 'email' | 'whatsapp';
type Test = { at: number; ok: boolean; detail: string } | null;

export async function secret(db: D1Database, key: string): Promise<string> {
  const r = await first<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key);
  return r ? (JSON.parse(r.value) as string) : '';
}

export async function providerStatus(db: D1Database) {
  const s = await settings.getAll(db);
  const smsModule = s.sms_module_enabled === true;
  const smsConfigured = smsModule && s.sms_provider === 'http' && !!s.sms_http_url;
  const emailConfigured = s.email_provider === 'http' && !!s.email_http_url;
  const last = (k: string) => (s[k] as Test) || null;
  return {
    sms: { module_enabled: smsModule, configured: smsConfigured, tested_ok: !!last('sms_last_test')?.ok, last_test: last('sms_last_test') },
    email: { configured: emailConfigured, tested_ok: !!last('email_last_test')?.ok, last_test: last('email_last_test') },
    whatsapp: { configured: false, tested_ok: false, last_test: null },
  };
}

const fill = (tpl: string, v: Record<string, string>) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? encodeURIComponent(v[k]) : m));
const fillRaw = (tpl: string, v: Record<string, string>) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? JSON.stringify(String(v[k])).slice(1, -1) : m));

async function httpSend(db: D1Database, channel: Channel, to: string, subject: string | null, body: string): Promise<string> {
  const s = await settings.getAll(db);
  const key = await secret(db, channel === 'sms' ? 'sms_api_key' : 'email_api_key');
  const vars = { to, message: body, subject: subject || '', key, sender: String(s.sms_sender_id || ''), from: String(s.email_from || '') };
  const url = fill(String(channel === 'sms' ? s.sms_http_url : s.email_http_url), vars);
  const method = channel === 'sms' ? String(s.sms_http_method || 'GET') : 'POST';
  const init: RequestInit = { method, signal: AbortSignal.timeout(10000) };
  if (method === 'POST') {
    const tpl = channel === 'sms' ? String(s.sms_http_body || '{"to":"{to}","message":"{message}"}') : '{"to":"{to}","from":"{from}","subject":"{subject}","text":"{message}"}';
    init.body = fillRaw(tpl, vars);
    init.headers = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
  }
  const res = await fetch(url, init);
  const text = (await res.text()).slice(0, 300);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return text;
}

/** Queue and (when configured) send in the background. Returns the outbox row status. Tests never call providers. */
export async function send(db: D1Database, ctx: { waitUntil(p: Promise<unknown>): void } | null, channel: Channel, recipient: string, body: string,
  { subject = null, purpose = null, sensitive = false, test = false }: { subject?: string | null; purpose?: string | null; sensitive?: boolean; test?: boolean } = {}) {
  const st = (await providerStatus(db))[channel];
  const status = st.configured ? 'queued' : 'not_configured';
  const r = await first<{ id: number }>(db, `INSERT INTO outbox_messages(channel, recipient, subject, body, purpose, status, sensitive, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, channel, recipient, subject, body, purpose, status, sensitive ? 1 : 0, now());
  const id = r!.id;
  if (st.configured && !test && ctx) {
    ctx.waitUntil(httpSend(db, channel, recipient, subject, body)
      .then(() => run(db, `UPDATE outbox_messages SET status = 'sent', sent_at = ? WHERE id = ?`, now(), id))
      .catch((e: Error) => run(db, `UPDATE outbox_messages SET status = 'failed', error = ? WHERE id = ?`, String(e.message).slice(0, 300), id)));
  }
  return { id, status };
}
