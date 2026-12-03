'use strict';
// v8.2 Batch 1:
// - Cancellation workflow: a customer cancellation that is owed money is a REQUEST (the slot stays held) until staff press
//   "Confirm Cancellation" (slot freed, status Cancelled (Refund Pending)) and later "Refund Completed (✓)".
//   status: cancelled (done at once, nothing owed) | requested | refund_pending | refunded. `batch` groups dates cancelled together.
// - Gate Checker role + the gate_checker_access permission (Super Admin can switch it on for anyone else).
module.exports = function cancelGate(d) {
  const cols = d.prepare('PRAGMA table_info(booking_cancellations)').all().map((c) => c.name);
  const add = (c, t) => { if (!cols.includes(c)) d.prepare(`ALTER TABLE booking_cancellations ADD COLUMN ${c} ${t}`).run(); };
  add('status', "TEXT NOT NULL DEFAULT 'cancelled'");
  add('batch', 'TEXT');
  add('confirmed_by', 'INTEGER');
  add('confirmed_at', 'INTEGER');
  add('refunded_by', 'INTEGER');
  add('refunded_at', 'INTEGER');
  d.prepare('CREATE INDEX IF NOT EXISTS idx_cancellations_status ON booking_cancellations(status)').run();
  d.prepare('CREATE INDEX IF NOT EXISTS idx_cancellations_batch ON booking_cancellations(batch)').run();
  const now = Math.floor(Date.now() / 1000);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'roles'").get()) {
    d.prepare(`INSERT OR IGNORE INTO roles(code, name, description, system, created_at) VALUES ('gate_checker', 'Gate Checker', 'Scans vouchers at the gate and checks players in. Lands on the Gate dashboard.', 1, ?)`).run(now);
    for (const p of ['gate_checker_access', 'vouchers.checkin']) d.prepare('INSERT OR IGNORE INTO role_permissions(role, perm) VALUES (?, ?)').run('gate_checker', p);
    // Admin runs every module (roles.manage stays Super Admin only), so it gets the new switch too.
    if (d.prepare("SELECT 1 FROM roles WHERE code = 'admin'").get()) d.prepare("INSERT OR IGNORE INTO role_permissions(role, perm) VALUES ('admin', 'gate_checker_access')").run();
  }
};
