'use strict';
// POST /api/sms-webhook — called by the SMS-forwarder app on the business phone.
// Not a browser endpoint: authenticated by a secret token instead of cookies/CSRF.
const express = require('express');
const audit = require('../audit');
const rl = require('../ratelimit');
const token = require('../sms/token');
const smsMatch = require('../sms/match');
const { HttpError } = require('../util');

const router = express.Router();
router.use(express.json({ limit: '16kb' }));
router.use(express.urlencoded({ extended: false, limit: '16kb' }));

/** Accepts epoch seconds/ms or ISO strings from the forwarder; ignores anything implausible. */
function parseHintTime(v) {
  if (v == null || v === '') return null;
  let t = /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v)) / 1000;
  if (t > 1e12) t = Math.floor(t / 1000);
  const now = Date.now() / 1000;
  return Number.isFinite(t) && t > now - 30 * 86400 && t < now + 3600 ? Math.floor(t) : null;
}

router.post('/', rl.perIp('sms_webhook', 120, 60), (req, res, next) => {
  try {
    if (!token.status().configured) {
      audit.log({ type: 'system', id: null }, 'sms.webhook_rejected', 'sms_webhook', null, null, null, 'Webhook token is not configured', req.ip);
      throw new HttpError(503, 'not_configured', 'SMS webhook is not configured.');
    }
    if (!token.check(token.fromRequest(req))) {
      // Count failures separately so a bad caller is blocked quickly without affecting the phone.
      rl.hit(`sms_webhook_fail:ip:${req.ip}`, 10, 900);
      audit.log({ type: 'system', id: null }, 'sms.webhook_rejected', 'sms_webhook', null, null, null, 'Missing or wrong token', req.ip);
      throw new HttpError(401, 'unauthorized', 'Unauthorized.');
    }
    const b = req.body || {};
    const senderId = String(b.sender ?? b.from ?? b.sender_id ?? '').trim();
    const text = String(b.message ?? b.text ?? b.body ?? '');
    if (!senderId || !text.trim() || senderId.length > 40 || text.length > 2000) {
      audit.log({ type: 'system', id: null }, 'sms.webhook_rejected', 'sms_webhook', null, null, { sender_id: senderId.slice(0, 40) }, 'Malformed request (sender/message missing or too long)', req.ip);
      throw new HttpError(400, 'bad_request', 'Send JSON or form fields "sender" and "message".');
    }
    const r = smsMatch.ingest({ senderId, text, receivedAt: parseHintTime(b.received_at ?? b.time), ip: req.ip });
    // Always 200 for accepted calls (even ignored/duplicate) so the forwarder does not retry forever.
    res.json({ ok: true, id: r.id, status: r.status, duplicate: r.duplicate, payment: r.payment_status || null });
  } catch (e) { next(e); }
});

module.exports = router;
