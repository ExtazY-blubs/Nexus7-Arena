'use strict';
// Child process for SMS race tests: opens its own connection to the shared test database,
// waits for a common start instant, then either ingests an SMS or submits a payment.
const [, , dbPath, goAt, mode, json] = process.argv;
process.env.DB_PATH = dbPath;
process.env.NX7_ENV_FILE = dbPath + '.none';
process.env.SESSION_SECRET = 'test-secret-'.padEnd(64, 'x');
const smsMatch = require('../../src/sms/match');
const payments = require('../../src/payments');
const bookings = require('../../src/bookings');
const input = JSON.parse(json);
const wait = () => new Promise((r) => { const t = () => (Date.now() >= +goAt ? r() : setImmediate(t)); t(); });
(async () => {
  await wait();
  try {
    if (mode === 'ingest') {
      const r = smsMatch.ingest({ senderId: input.sender, text: input.text });
      process.stdout.write(JSON.stringify({ ok: true, ...r }));
    } else {
      const p = payments.submit(bookings.byRef(input.ref), input.payment, { actor: { type: 'guest', id: null }, source: 'guest' });
      process.stdout.write(JSON.stringify({ ok: true, status: p.status }));
    }
  } catch (e) { process.stdout.write(JSON.stringify({ ok: false, code: e.code || e.message })); }
})();
