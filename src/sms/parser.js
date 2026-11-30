'use strict';
// Turns a forwarded SMS into { provider, trx_id, amount, sender_number, received_at }.
// All message-specific knowledge lives in config/sms-parsers.json, not in this file.
const fs = require('fs');
const path = require('path');
const time = require('../time');
const { normMobile } = require('../util');

const FILE = process.env.NX7_SMS_PARSERS || path.join(__dirname, '..', '..', 'config', 'sms-parsers.json');
let cache = null, cacheMtime = 0;

/** Load and compile the parser file. Reloads automatically when the file changes. */
function load() {
  const st = fs.statSync(FILE);
  if (cache && st.mtimeMs === cacheMtime) return cache;
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const providers = {};
  for (const [code, p] of Object.entries(raw.providers || {})) {
    if (!['bkash', 'nagad', 'rocket'].includes(code)) throw new Error(`sms-parsers.json: unknown provider "${code}"`);
    const rx = (k) => (p[k] ? new RegExp(p[k], 'i') : null);
    providers[code] = {
      code,
      senders: (p.senders || []).map((s) => String(s).toLowerCase()),
      verified: !!p.verified_with_real_samples,
      incoming: rx('incoming'), trx_id: rx('trx_id'), amount: rx('amount'), sender_number: rx('sender_number'), time: rx('time'),
      time_formats: p.time_formats || [],
      // Which kind of transfer a message is (first match wins). Merchant accounts that refuse Send Money rely on this.
      kinds: Object.entries(p.kinds || {}).map(([k, v]) => [k, new RegExp(v, 'i')]),
    };
  }
  cache = { providers }; cacheMtime = st.mtimeMs;
  return cache;
}

function providerForSender(senderId) {
  const s = String(senderId || '').trim().toLowerCase();
  for (const p of Object.values(load().providers)) if (p.senders.includes(s)) return p;
  return null;
}

/** Parse "28/11/2026 7:05 PM" style strings with the configured formats, as Asia/Dhaka time. */
function parseTime(str, formats) {
  for (const f of formats) {
    const order = [];
    const re = new RegExp('^' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/YYYY|YY|DD|MM|HH|hh|mm|A/g, (tok) => { order.push(tok); return tok === 'A' ? '([AP]M)' : tok === 'YYYY' ? '(\\d{4})' : '(\\d{1,2})'; })
      .replace(/\s+/g, '\\s+') + '$', 'i');
    const m = re.exec(String(str).trim());
    if (!m) continue;
    const v = {};
    order.forEach((tok, i) => { v[tok] = m[i + 1]; });
    const y = v.YYYY ? +v.YYYY : 2000 + +v.YY;
    let hh = v.HH != null ? +v.HH : +v.hh;
    if (v.A) { const pm = /p/i.test(v.A); if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
    const date = `${y}-${time.pad(+v.MM)}-${time.pad(+v.DD)}`;
    if (!time.isValidDate(date) || hh > 23 || +v.mm > 59) continue;
    return time.toEpoch(date, hh * 60 + +v.mm);
  }
  return null;
}

/**
 * Parse a message. Never throws on bad input.
 * Returns { ok, provider, reason, trx_id, amount, sender_number, received_at, incoming }.
 */
function parse(senderId, text, { fallbackTime } = {}) {
  const p = providerForSender(senderId);
  if (!p) return { ok: false, provider: null, reason: 'unknown_sender' };
  const msg = String(text || '');
  const out = { ok: false, provider: p.code, verified_parser: p.verified, trx_id: null, amount: null, sender_number: null, received_at: fallbackTime };
  if (p.incoming && !p.incoming.test(msg)) return { ...out, reason: 'not_incoming' };
  out.kind = (p.kinds.find(([, rx]) => rx.test(msg)) || ['unknown'])[0];
  const trx = p.trx_id && p.trx_id.exec(msg);
  if (trx) out.trx_id = trx[1].toUpperCase();
  const amt = p.amount && p.amount.exec(msg);
  if (amt) {
    const [whole, frac = ''] = amt[1].replace(/,/g, '').split('.');
    if (/^[1-9]\d{0,7}$/.test(whole) && (!frac || /^0+$/.test(frac))) out.amount = parseInt(whole, 10);
    else out.amount_problem = 'Amount has paisa or is out of range: ' + amt[1];
  }
  const sn = p.sender_number && p.sender_number.exec(msg);
  if (sn) out.sender_number = normMobile(sn[1]) || sn[1];
  const tm = p.time && p.time.exec(msg);
  if (tm) { const e = parseTime(tm[1], p.time_formats); if (e) out.received_at = e; }
  if (!out.trx_id) return { ...out, reason: 'no_trx_id' };
  if (out.amount == null) return { ...out, reason: out.amount_problem ? 'bad_amount' : 'no_amount' };
  return { ...out, ok: true, reason: null };
}

function summary() {
  return Object.values(load().providers).map((p) => ({ provider: p.code, senders: p.senders, verified_with_real_samples: p.verified }));
}

module.exports = { load, parse, parseTime, providerForSender, summary, FILE };
