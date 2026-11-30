'use strict';
// v5.9: Counter Staff (take + cancel own orders only) and per-staff access set by the Super Admin.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const db = require('../src/db');

before(async () => { await T.start(); });
after(() => T.stop());

const productId = () => db.get().prepare(`SELECT id FROM products WHERE deleted_at IS NULL AND status = 'available' AND selling_price > 0 AND (track_stock = 0 OR stock_qty > 5) LIMIT 1`).get().id;

test('counter staff can take an order and cancel only their own order of today — nothing else', async () => {
  const c = await T.newStaff('counter_staff');
  let r = await c.get('/api/admin/auth/me');
  assert.deepEqual(r.data.staff.permissions.sort(), ['orders.cancel', 'pos.sell']);
  r = await c.post('/api/admin/pos/shift/open', { opening_cash: 0 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await c.post('/api/admin/pos/sell', { items: [{ product_id: productId(), qty: 2 }], method: 'cash', customer_name: 'Table 3' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const mine = r.data.sale.id;
  r = await c.get('/api/admin/orders');
  assert.equal(r.status, 200); assert.equal(r.data.orders[0].id, mine); assert.equal(r.data.orders[0].can_cancel, true);

  // Another counter staff member cannot cancel it.
  const other = await T.newStaff('counter_staff');
  r = await other.post(`/api/admin/orders/${mine}/cancel`, { reason: 'test' });
  assert.equal(r.status, 403);
  // Cancel needs a reason; then it works once.
  r = await c.post(`/api/admin/orders/${mine}/cancel`, {});
  assert.equal(r.status, 400);
  r = await c.post(`/api/admin/orders/${mine}/cancel`, { reason: 'Customer changed mind' });
  assert.equal(r.status, 200); assert.equal(r.data.sale.status, 'void');

  // Nothing else: bookings, products editing, sales history, the general void, customers, overview.
  for (const [m, u, body] of [['get', '/api/admin/bookings'], ['post', '/api/admin/items/products', { name_en: 'X', selling_price: 1 }], ['get', '/api/admin/items/sales'],
    ['post', `/api/admin/items/sales/${mine}/void`, { reason: 'x' }], ['get', '/api/admin/customers/all'], ['get', '/api/admin/overview']]) {
    r = await c[m](u, body);
    assert.equal(r.status, 403, `${m} ${u} -> ${r.status}`);
  }
});

test('the Super Admin switches single permissions on or off for one staff member', async () => {
  const boss = await T.newStaff('super_admin');
  const c = await T.newStaff('counter_staff');
  const id = (await c.get('/api/admin/auth/me')).data.staff.id;
  let r = await boss.get(`/api/admin/staff/${id}/access`);
  assert.equal(r.status, 200); assert.ok(r.data.effective.includes('pos.sell'));
  // Take away "cancel", give "products.view".
  r = await boss.put(`/api/admin/staff/${id}/access`, { perms: ['pos.sell', 'products.view'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await c.get('/api/admin/auth/me');
  assert.deepEqual(r.data.staff.permissions.sort(), ['pos.sell', 'products.view']);
  assert.equal((await c.get('/api/admin/items/products')).status, 200);
  assert.equal((await c.post('/api/admin/orders/1/cancel', { reason: 'x' })).status, 403);
  // Only the Super Admin (roles.manage) may do this, and a Super Admin cannot be limited.
  const mgr = await T.newStaff('manager');
  assert.equal((await mgr.put(`/api/admin/staff/${id}/access`, { perms: [] })).status, 403);
  const bossId = (await boss.get('/api/admin/auth/me')).data.staff.id;
  assert.equal((await boss.put(`/api/admin/staff/${bossId}/access`, { perms: [] })).status, 409);
  // The change is in the audit log.
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'staff.access' AND entity_id = ?`).get(String(id)));
});
