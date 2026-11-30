'use strict';
// bKash Tokenized Checkout (merchant API): grant token -> create payment -> customer approves on bKash's page ->
// callback -> execute (or query) -> the payment is recorded as verified ONLY when bKash's own server says
// "Completed" for our invoice and the exact amount.
//
// It stays OFF until all of these are true:
//   1. the merchant keys are in .env (BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD) — never in the code or GitHub;
//   2. an admin pressed "Test connection" and bKash accepted the keys (the test is tied to the keys/mode it was run with);
//   3. an admin switched "bKash checkout" on.
// Without it, customers pay with the bKash app ("Payment" to the merchant number) and type the TrxID — that path always works.
// Booking approval stays a separate step (bookings.maybeAutoApprove follows the owner's own setting).
const crypto = require('crypto');
const db = require('./db');
const audit = require('./audit');
const notify = require('./notify');
const settings = require('./settings');
const config = require('./config');
const { fail, makeId, normMobile } = require('./util');
const time = require('./time');

const BASES = {
  sandbox: 'https://tokenized.sandbox.bka.sh/v1.2.0-beta',
  live: 'https://tokenized.pay.bka.sh/v1.2.0-beta',
};
const SYSTEM = { type: 'system', id: null };

function cfg() {
  const e = process.env;
  const mode = e.BKASH_MODE === 'live' ? 'live' : e.BKASH_MODE === 'mock' ? 'mock' : 'sandbox';
  const base = (e.BKASH_BASE_URL || BASES[mode] || '').replace(/\/$/, '');
  const c = { mode, base, appKey: e.BKASH_APP_KEY || '', appSecret: e.BKASH_APP_SECRET || '', username: e.BKASH_USERNAME || '', password: e.BKASH_PASSWORD || '' };
  c.configured = !!(c.base && c.appKey && c.appSecret && c.username && c.password);
  // Identifies WHICH keys were tested without revealing them.
  c.fingerprint = crypto.createHash('sha256').update([c.mode, c.base, c.appKey, c.username].join('|')).digest('hex').slice(0, 16);
  return c;
}

/** What the admin screen shows. Never includes key values. */
function status() {
  const c = cfg();
  const test = settings.get('bkash_api_test') || null;
  const testedOk = !!(test && test.ok && test.fingerprint === c.fingerprint);
  return {
    configured: c.configured, mode: c.mode, base_url: c.base,
    enabled: !!settings.get('bkash_api_enabled'),
    tested_ok: testedOk, last_test: test ? { ok: !!test.ok, at: test.at, message: test.message, same_keys: test.fingerprint === c.fingerprint } : null,
    ready: c.configured && testedOk && !!settings.get('bkash_api_enabled'),
    callback_url: config.publicBaseUrl + '/api/pay/bkash/callback',
  };
}
const ready = () => status().ready;

// ---------------------------------------------------------------- HTTP
async function call(c, path, body, headers) {
  let res, text;
  try {
    res = await fetch(c.base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    text = await res.text();
  } catch (e) {
    const err = new Error('Could not reach bKash: ' + (e.name === 'TimeoutError' ? 'timed out' : e.message));
    err.unreachable = true; throw err;
  }
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!res.ok || !j) { const err = new Error(`bKash answered HTTP ${res.status}`); err.http = res.status; err.body = j; throw err; }
  return j;
}

let tok = null; // { id_token, refresh_token, expires, fp }
async function token(c, { force = false } = {}) {
  const t = Math.floor(Date.now() / 1000);
  if (!force && tok && tok.fp === c.fingerprint && tok.expires - 60 > t) return tok.id_token;
  const hdr = { username: c.username, password: c.password };
  let j = null;
  if (!force && tok && tok.fp === c.fingerprint && tok.refresh_token) {
    try { j = await call(c, '/tokenized/checkout/token/refresh', { app_key: c.appKey, app_secret: c.appSecret, refresh_token: tok.refresh_token }, hdr); } catch { j = null; }
    if (j && !j.id_token) j = null;
  }
  if (!j) j = await call(c, '/tokenized/checkout/token/grant', { app_key: c.appKey, app_secret: c.appSecret }, hdr);
  if (!j.id_token) throw new Error('bKash refused the merchant keys: ' + (j.statusMessage || j.msg || j.errorMessage || 'no token'));
  tok = { id_token: j.id_token, refresh_token: j.refresh_token, expires: t + (parseInt(j.expires_in, 10) || 3600), fp: c.fingerprint };
  return tok.id_token;
}
async function api(c, path, body) {
  const id = await token(c);
  return call(c, path, body, { authorization: id, 'x-app-key': c.appKey });
}

// ---------------------------------------------------------------- admin
async function testConnection(staff, ip) {
  const c = cfg();
  if (!c.configured) fail(400, 'not_configured', 'bKash merchant keys are not in the server .env file yet (BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD).');
  let ok = false, message;
  try { await token(c, { force: true }); ok = true; message = `bKash accepted the merchant keys (${c.mode}).`; }
  catch (e) { message = e.message; }
  settings.set('bkash_api_test', { ok, at: db.now(), message, fingerprint: c.fingerprint, mode: c.mode }, staff.id);
  if (!ok) settings.set('bkash_api_enabled', false, staff.id);
  audit.log({ type: 'staff', id: staff.id }, 'bkash.test', 'setting', 'bkash_api', null, { ok, mode: c.mode }, message, ip);
  return status();
}

function setEnabled(on, staff, ip) {
  const s = status();
  if (on && !s.configured) fail(400, 'not_configured', 'Add the bKash merchant keys to the server .env file first.');
  if (on && !s.tested_ok) fail(400, 'not_tested', 'Run "Test connection" successfully with the current keys first.');
  settings.set('bkash_api_enabled', !!on, staff.id);
  audit.log({ type: 'staff', id: staff.id }, on ? 'bkash.enable' : 'bkash.disable', 'setting', 'bkash_api', { enabled: s.enabled }, { enabled: !!on }, null, ip);
  return status();
}

// ---------------------------------------------------------------- checkout
const checkoutBy = (col, v) => db.get().prepare(`SELECT * FROM gateway_checkouts WHERE ${col} = ?`).get(v);

/** Start a bKash checkout for a booking. Returns { url } — the bKash page to send the customer to. */
async function createCheckout(booking, input, { actor, ip }) {
  if (!ready()) fail(400, 'gateway_off', 'bKash checkout is not available. Pay with the bKash app and enter the TrxID instead.');
  const payments = require('./payments');
  const m = payments.method('bkash');
  if (!m || !payments.onlineUsable(m)) fail(400, 'method_unavailable', 'bKash is not available.');
  const amount = parseInt(input.amount, 10);
  if (!amount || amount <= 0) fail(400, 'bad_amount', 'Enter the amount to pay.');
  if (amount < m.min_amount) fail(400, 'bad_amount', `Minimum for bKash is ৳${m.min_amount}.`);
  if (m.max_amount && amount > m.max_amount) fail(400, 'bad_amount', `Maximum for bKash is ৳${m.max_amount}.`);
  const pa = payments.payable('booking', booking.id);
  if (!pa || !pa.open) fail(409, 'booking_closed', 'This booking can no longer take payments.');
  const open = pa.total - payments.verifiedSum(pa) - pendingOf(pa) + payments.refundedSum(pa);
  if (amount > open) fail(400, 'over_amount', `The amount is more than what is still due (৳${Math.max(0, open)}).`);

  const c = cfg();
  const invoice = makeId('NXB', time.businessDate());
  const t = db.now();
  const rowId = Number(db.get().prepare(`INSERT INTO gateway_checkouts(provider, mode, invoice, booking_id, amount, actor_type, actor_id, status, created_at, updated_at)
    VALUES ('bkash', ?, ?, ?, ?, ?, ?, 'created', ?, ?)`).run(c.mode, invoice, booking.id, amount, actor.type, actor.id, t, t).lastInsertRowid);
  let j;
  try {
    j = await api(c, '/tokenized/checkout/create', {
      mode: '0011', payerReference: booking.reference, callbackURL: config.publicBaseUrl + '/api/pay/bkash/callback',
      amount: String(amount), currency: 'BDT', intent: 'sale', merchantInvoiceNumber: invoice,
    });
  } catch (e) { finish(rowId, 'error', e.message); fail(502, 'gateway_error', 'bKash could not start the payment. Please try again or pay with the bKash app.'); }
  if (j.statusCode !== '0000' || !j.paymentID || !j.bkashURL) {
    finish(rowId, 'error', `create: ${j.statusCode} ${j.statusMessage || ''}`.trim());
    fail(502, 'gateway_error', 'bKash could not start the payment: ' + (j.statusMessage || 'unknown error'));
  }
  db.get().prepare('UPDATE gateway_checkouts SET gateway_ref = ?, updated_at = ? WHERE id = ?').run(j.paymentID, db.now(), rowId);
  audit.log(actor, 'bkash.checkout_start', 'booking', booking.id, null, { invoice, amount, payment_ref: j.paymentID, mode: c.mode }, null, ip);
  return { url: j.bkashURL, invoice };
}

const pendingOf = (pa) => db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE ${pa.col} = ? AND status = 'pending_verification'`).get(pa.id).s;

function finish(id, st, detail, extra = {}) {
  db.get().prepare(`UPDATE gateway_checkouts SET status = ?, status_detail = ?, trx_id = COALESCE(?, trx_id), payer_number = COALESCE(?, payer_number),
      payment_id = COALESCE(?, payment_id), updated_at = ? WHERE id = ? AND status = 'created'`)
    .run(st, String(detail || '').slice(0, 300), extra.trx_id || null, extra.payer || null, extra.payment_id || null, db.now(), id);
}

/**
 * bKash sends the customer back here (?paymentID=…&status=success|failure|cancel).
 * The status in the URL is never trusted on its own: success is confirmed with execute, then query.
 * Returns { booking_ref, result: 'paid' | 'cancelled' | 'failed' | 'pending' }.
 */
async function handleCallback(q, { ip } = {}) {
  const ref = String(q.paymentID || '').slice(0, 100);
  const row = ref && checkoutBy('gateway_ref', ref);
  if (!row) return { booking_ref: null, result: 'failed' };
  const bRef = db.get().prepare('SELECT reference FROM bookings WHERE id = ?').get(row.booking_id).reference;
  if (row.status === 'completed') return { booking_ref: bRef, result: 'paid' };
  if (row.status !== 'created') return { booking_ref: bRef, result: row.status === 'cancelled' ? 'cancelled' : 'failed' };
  const s = String(q.status || '').toLowerCase();
  if (s === 'cancel' || s === 'failure') {
    finish(row.id, s === 'cancel' ? 'cancelled' : 'failed', 'Customer returned from bKash: ' + s);
    audit.log(SYSTEM, 'bkash.checkout_' + (s === 'cancel' ? 'cancelled' : 'failed'), 'booking', row.booking_id, null, { invoice: row.invoice }, null, ip);
    return { booking_ref: bRef, result: s === 'cancel' ? 'cancelled' : 'failed' };
  }
  const c = cfg();
  let j = null;
  try { j = await api(c, '/tokenized/checkout/execute', { paymentID: ref }); } catch { j = null; }
  // execute can time out or report "already completed": ask bKash for the real state.
  if (!j || j.transactionStatus !== 'Completed') {
    try { const qj = await api(c, '/tokenized/checkout/payment/status', { paymentID: ref }); if (qj && qj.transactionStatus) j = qj; } catch { /* keep j */ }
  }
  if (!j) return { booking_ref: bRef, result: 'pending' }; // bKash unreachable: left as 'created' so staff can re-check
  return { booking_ref: bRef, result: settle(row, j, ip) };
}

/** Record the result bKash's server reported. Only "Completed" + our invoice + exact amount becomes a verified payment. */
function settle(row, j, ip) {
  return db.immediate(() => {
    const cur = checkoutBy('id', row.id);
    if (cur.status === 'completed') return 'paid';
    if (cur.status !== 'created') return 'failed';
    const amt = Math.round(parseFloat(j.amount));
    const problems = [];
    if (j.transactionStatus !== 'Completed') problems.push('status ' + (j.transactionStatus || j.statusCode || 'unknown'));
    if (j.merchantInvoiceNumber && j.merchantInvoiceNumber !== row.invoice) problems.push('invoice differs');
    if (amt !== row.amount) problems.push(`amount differs (bKash ৳${j.amount}, expected ৳${row.amount})`);
    if (!j.trxID) problems.push('no TrxID');
    if (problems.length) {
      finish(row.id, j.transactionStatus === 'Completed' ? 'error' : 'failed', problems.join('; '));
      audit.log(SYSTEM, 'bkash.checkout_failed', 'booking', row.booking_id, null, { invoice: row.invoice, payment_ref: row.gateway_ref }, problems.join('; '), ip);
      if (j.transactionStatus === 'Completed') notify.staffAlert('payment_submitted', 'bKash payment needs a check', `Invoice ${row.invoice}: ${problems.join('; ')}`, '/admin/#/payments');
      return 'failed';
    }
    const payments = require('./payments');
    const bookings = require('./bookings');
    const pa = payments.payable('booking', row.booking_id);
    const trx = String(j.trxID).toUpperCase();
    const payer = normMobile(j.customerMsisdn || '') || null;
    const t = db.now();
    const receipt = payments.receiptNo();
    const reason = `Confirmed by bKash checkout (${row.mode}): paymentID ${row.gateway_ref}, invoice ${row.invoice}`;
    const pid = Number(db.get().prepare(`INSERT INTO payments(booking_id, method, amount, trx_id, sender_number, status, source, submitted_by_type, submitted_by_id, submitted_at,
        decided_at, decision_reason, receipt_no, verified_via, gateway_ref)
      VALUES (?, 'bkash', ?, ?, ?, 'verified', 'gateway', ?, ?, ?, ?, ?, ?, 'bkash_api', ?)`)
      .run(row.booking_id, row.amount, trx, payer, row.actor_type, row.actor_id, row.created_at, t, reason, receipt, row.gateway_ref).lastInsertRowid);
    db.get().prepare('UPDATE bookings SET hold_expires_at = NULL WHERE id = ?').run(row.booking_id);
    finish(row.id, 'completed', 'Completed', { trx_id: trx, payer, payment_id: pid });
    pa.recalc();
    audit.log(SYSTEM, 'payment.verified', 'payment', pid, null, { status: 'verified', verified_via: 'bkash_api', trx_id: trx, amount: row.amount, receipt_no: receipt }, reason, ip);
    notify.customer('payment_verified', bookings.byId(row.booking_id));
    bookings.maybeAutoApprove(row.booking_id);
    return 'paid';
  });
}

/** Staff: list recent checkouts (newest first). */
function recent(limit = 50) {
  return db.get().prepare(`SELECT g.id, g.mode, g.invoice, g.amount, g.status, g.status_detail, g.trx_id, g.created_at, g.updated_at, b.reference
    FROM gateway_checkouts g JOIN bookings b ON b.id = g.booking_id ORDER BY g.id DESC LIMIT ?`).all(limit);
}

/** Staff: re-ask bKash about a checkout that never came back (e.g. the customer closed the browser). */
async function recheck(id, ip) {
  const row = checkoutBy('id', id);
  if (!row) fail(404, 'not_found', 'Checkout not found.');
  if (row.status !== 'created' || !row.gateway_ref) return { status: row.status };
  let j;
  try { j = await api(cfg(), '/tokenized/checkout/payment/status', { paymentID: row.gateway_ref }); }
  catch (e) { fail(502, 'gateway_error', e.message); }
  if (j.transactionStatus === 'Completed') settle(row, j, ip);
  else if (['Cancelled', 'Failed', 'Expired'].includes(j.transactionStatus)) finish(row.id, j.transactionStatus === 'Cancelled' ? 'cancelled' : 'failed', 'bKash status: ' + j.transactionStatus);
  return { status: checkoutBy('id', id).status, bkash_status: j.transactionStatus || null };
}

const _resetToken = () => { tok = null; };
module.exports = { cfg, status, ready, testConnection, setEnabled, createCheckout, handleCallback, recent, recheck, _resetToken };
