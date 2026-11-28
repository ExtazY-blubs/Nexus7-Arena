'use strict';
// Child process used by the concurrency tests. Opens its own SQLite connection to the
// same database file, waits for a shared start instant, then tries to reserve.
const [, , dbPath, goAt, json] = process.argv;
process.env.DB_PATH = dbPath;
process.env.NX7_ENV_FILE = dbPath + '.none';
process.env.SESSION_SECRET = 'test-secret-'.padEnd(64, 'x');
const bookings = require('../../src/bookings');
const input = JSON.parse(json);

const wait = () => new Promise((r) => { const t = () => (Date.now() >= +goAt ? r() : setImmediate(t)); t(); });
(async () => {
  // Warm up module + statement caches before the gate so all workers fire together.
  bookings.getActivity(input.activity);
  await wait();
  try {
    const booking = bookings.create(input, { customerId: input.customer_id, source: 'online', isStaff: false, actor: { type: 'customer', id: input.customer_id } });
    process.stdout.write(JSON.stringify({ ok: true, units: booking.unit_labels }));
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, code: e.code || e.message }));
  }
})();
