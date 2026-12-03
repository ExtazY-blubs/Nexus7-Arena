'use strict';
// Roles and permissions (Blueprint §21). Every admin API route checks a permission on the server
// (requirePerm in auth.js); hiding a button in the UI is never the security boundary.
// Role -> permission sets live in the database (roles, role_permissions) so the Super Admin can edit them.
// Super Admin always has every permission and cannot be edited or locked out.

const GROUPS = [
  ['Dashboard', ['overview.view']],
  ['Bookings', ['bookings.view', 'bookings.create', 'bookings.edit', 'bookings.approve', 'bookings.cancel', 'bookings.reschedule', 'calendar.view']],
  ['Facilities', ['facilities.view', 'facilities.edit', 'maintenance.manage', 'pricing.view', 'pricing.edit']],
  ['Customers', ['customers.view', 'customers.edit', 'customers.block']],
  ['Payments', ['payments.view', 'payments.verify', 'payments.reject', 'payments.record', 'payment_methods.edit', 'refunds.request', 'refunds.approve']],
  ['Recurring', ['recurring.view', 'recurring.manage']],
  ['Vouchers', ['vouchers.view', 'vouchers.manage', 'vouchers.checkin']],
  ['Gate', ['gate_checker_access']], // v8.2 Gate Checker Dashboard (Super Admin switches it on per staff member)
  ['Additional items', ['products.view', 'products.edit', 'pos.sell', 'orders.cancel', 'sales.view', 'sales.void', 'inventory.manage', 'purchases.manage', 'shifts.view_all']],
  ['Tournaments', ['tournaments.view', 'tournaments.manage']],
  ['Community', ['community.view', 'community.moderate']],
  ['Discounts & loyalty', ['discounts.view', 'discounts.manage', 'loyalty.manage']],
  ['Finance', ['finance.view', 'expenses.view', 'expenses.edit']],
  ['Staff & roles', ['staff.view', 'staff.edit', 'staff.salary', 'roles.manage']],
  ['Notifications', ['notifications.view', 'notifications.manage']],
  ['Reports', ['reports.view', 'reports.export']],
  ['Security & settings', ['settings.view', 'settings.edit', 'security.manage', 'audit.view', 'backup.manage', 'brand.manage', 'media.manage']],
  ['Reviews', ['reviews.manage']],
  ['SMS inbox', ['sms.view', 'sms.raw', 'sms.manage', 'sms.settings']],
];
const ALL = GROUPS.flatMap(([, p]) => p);

const VIEW_ONLY = ALL.filter((p) => /\.view$/.test(p) && !['staff.view', 'audit.view', 'settings.view'].includes(p));

const DEFAULT_ROLES = {
  super_admin: { name: 'Super Admin', description: 'Controls everything, including roles, security and brand.', perms: ALL },
  admin: { name: 'Admin', description: 'Runs every approved module. Cannot edit roles, security, salaries or backups.',
    perms: ALL.filter((p) => !['staff.salary', 'roles.manage', 'security.manage', 'backup.manage'].includes(p)) },
  manager: { name: 'Manager', description: 'Daily operations: bookings, facilities, customers, vouchers, POS, tournaments.',
    perms: ['overview.view', 'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.approve', 'bookings.cancel', 'bookings.reschedule',
      'calendar.view', 'facilities.view', 'maintenance.manage', 'pricing.view', 'customers.view', 'customers.edit', 'customers.block',
      'payments.view', 'payments.record', 'refunds.request', 'recurring.view', 'recurring.manage', 'vouchers.view', 'vouchers.manage', 'vouchers.checkin',
      'products.view', 'products.edit', 'pos.sell', 'sales.view', 'inventory.manage', 'purchases.manage', 'shifts.view_all',
      'tournaments.view', 'tournaments.manage', 'community.view', 'community.moderate', 'discounts.view', 'expenses.view',
      'staff.view', 'notifications.view', 'reports.view', 'reviews.manage', 'sms.view'] },
  accountant: { name: 'Accountant', description: 'Payments, refunds, revenue and expenses.',
    perms: ['overview.view', 'bookings.view', 'calendar.view', 'customers.view', 'payments.view', 'payments.verify', 'payments.reject', 'payments.record',
      'refunds.request', 'refunds.approve', 'recurring.view', 'vouchers.view', 'products.view', 'sales.view', 'sales.void', 'shifts.view_all',
      'purchases.manage', 'tournaments.view', 'discounts.view', 'finance.view', 'expenses.view', 'expenses.edit', 'notifications.view',
      'reports.view', 'reports.export', 'pricing.view', 'sms.view', 'sms.raw', 'sms.manage'] },
  booking_staff: { name: 'Booking Staff', description: 'Bookings and customers.',
    perms: ['overview.view', 'bookings.view', 'bookings.create', 'bookings.edit', 'calendar.view', 'facilities.view', 'pricing.view',
      'customers.view', 'customers.edit', 'payments.view', 'payments.record', 'recurring.view', 'vouchers.view', 'vouchers.checkin',
      'tournaments.view', 'notifications.view'] },
  sales_staff: { name: 'Sales Staff', description: 'Additional items and POS.',
    perms: ['overview.view', 'products.view', 'pos.sell', 'orders.cancel', 'sales.view', 'inventory.manage', 'notifications.view'] },
  counter_staff: { name: 'Counter Staff', description: 'Takes Food & Drinks and Sports Gear orders and cancels their own orders. Nothing else.',
    perms: ['pos.sell', 'orders.cancel'] },
  gate_checker: { name: 'Gate Checker', description: 'Scans vouchers at the gate and checks players in. Lands on the Gate dashboard.',
    perms: ['gate_checker_access', 'vouchers.checkin'] },
  viewer: { name: 'Viewer', description: 'Read-only access to approved information.', perms: VIEW_ONLY },
};

let cache = null, staffCache = null;
function load() {
  if (cache) return cache;
  const db = require('./db').get();
  cache = {};
  for (const r of db.prepare('SELECT code FROM roles').all()) cache[r.code] = new Set();
  for (const rp of db.prepare('SELECT role, perm FROM role_permissions').all()) (cache[rp.role] ||= new Set()).add(rp.perm);
  return cache;
}
const invalidate = () => { cache = null; staffCache = null; };

// Per-staff switches set by the Super Admin on top of the role: { staffId: Map(perm -> 0|1) }.
function overrides(staffId) {
  if (!staffCache) {
    staffCache = new Map();
    try { for (const r of require('./db').get().prepare('SELECT staff_id, perm, allow FROM staff_permissions').all()) {
      if (!staffCache.has(r.staff_id)) staffCache.set(r.staff_id, new Map()); staffCache.get(r.staff_id).set(r.perm, r.allow); } } catch { /* before migration 018 */ }
  }
  return staffCache.get(staffId) || new Map();
}
/** Does this staff member (role + their own switches) have the permission? */
function staffHas(staff, perm) {
  if (!staff) return false;
  if (staff.role === 'super_admin') return true;
  const o = overrides(staff.id);
  if (o.has(perm)) return o.get(perm) === 1;
  return has(staff.role, perm);
}
function permsOfStaff(staff) {
  if (staff.role === 'super_admin') return ALL.slice();
  const set = new Set(permsOf(staff.role));
  for (const [p, a] of overrides(staff.id)) { if (a) set.add(p); else set.delete(p); }
  return [...set].filter((p) => ALL.includes(p));
}

function has(role, perm) {
  if (role === 'super_admin') return true;
  const c = load();
  return !!c[role] && c[role].has(perm);
}
function permsOf(role) { return role === 'super_admin' ? ALL.slice() : [...(load()[role] || [])]; }
function roles() {
  const db = require('./db').get();
  return db.prepare('SELECT r.*, (SELECT COUNT(*) FROM staff s WHERE s.role = r.code) AS staff_count FROM roles r ORDER BY system DESC, name').all()
    .map((r) => ({ ...r, perms: permsOf(r.code) }));
}
function roleLabel(code) {
  const r = require('./db').get().prepare('SELECT name FROM roles WHERE code = ?').get(code);
  return r ? r.name : code;
}
function exists(code) { return !!require('./db').get().prepare('SELECT 1 FROM roles WHERE code = ?').get(code); }

/** Seed the built-in roles (used by the migration and by a fresh database). Existing roles are left alone. */
function seed(d, now) {
  const insR = d.prepare('INSERT OR IGNORE INTO roles(code, name, description, system, created_at) VALUES (?, ?, ?, 1, ?)');
  const insP = d.prepare('INSERT OR IGNORE INTO role_permissions(role, perm) VALUES (?, ?)');
  for (const [code, r] of Object.entries(DEFAULT_ROLES)) {
    const fresh = insR.run(code, r.name, r.description, now).changes > 0;
    if (fresh) for (const p of r.perms) insP.run(code, p);
  }
  invalidate();
}

// Compatibility: some older code reads ROLE_LABELS.
const ROLE_LABELS = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? roleLabel(k) : undefined) });

module.exports = { ALL, GROUPS, DEFAULT_ROLES, has, staffHas, permsOfStaff, overrides, permsOf, roles, roleLabel, exists, seed, invalidate, ROLE_LABELS };
