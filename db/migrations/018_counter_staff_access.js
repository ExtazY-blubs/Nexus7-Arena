'use strict';
// v5.9 — (1) "Counter Staff": takes Food & Sports Gear orders and cancels their own orders (same day), nothing else.
// (2) Per-staff access: the Super Admin can switch single permissions on or off for one staff member on top of their
// role. Every change is kept (set_by / set_at here, and the audit log keeps the history).
module.exports = function counterStaffAccess(d, now) {
  d.exec(`
    CREATE TABLE staff_permissions (
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      perm     TEXT NOT NULL,
      allow    INTEGER NOT NULL CHECK (allow IN (0, 1)),
      set_by   INTEGER REFERENCES staff(id),
      set_at   INTEGER NOT NULL,
      PRIMARY KEY (staff_id, perm)
    );
  `);
  d.prepare(`INSERT OR IGNORE INTO roles(code, name, description, system, created_at)
    VALUES ('counter_staff', 'Counter Staff', 'Takes Food & Drinks and Sports Gear orders and cancels their own orders. Nothing else.', 1, ?)`).run(now);
  const add = d.prepare('INSERT OR IGNORE INTO role_permissions(role, perm) VALUES (?, ?)');
  for (const p of ['pos.sell', 'orders.cancel']) add.run('counter_staff', p);
  // The new "cancel own order" permission goes to the roles that already sell at the counter.
  for (const r of ['admin', 'manager', 'sales_staff']) add.run(r, 'orders.cancel');
  require('../../src/permissions').invalidate();
};
