'use strict';
const db = require('../db');
// Admin: Additional Items (§18) — categories, products, inventory, suppliers, purchases, POS, sales, shifts.
const express = require('express');
const auth = require('../auth');
const shop = require('../shop');
const media = require('../media');
const voucherView = require('../voucherView');
const { fail, str, int, asyncH } = require('../util');

const router = express.Router();
const P = auth.requirePerm;
const raw = express.raw({ type: () => true, limit: '16mb' });

router.get('/items/categories', P('products.view'), (req, res) => res.json({ categories: shop.categories({ all: true }) }));
router.post('/items/categories', P('products.edit'), (req, res) => res.status(201).json({ category: shop.saveCategory(null, req.body || {}, req.staff, req.ip) }));
router.patch('/items/categories/:id', P('products.edit'), (req, res) => res.json({ category: shop.saveCategory(int(req.params.id), req.body || {}, req.staff, req.ip) }));
router.delete('/items/categories/:id', P('products.edit'), (req, res) => { shop.deleteCategory(int(req.params.id), req.staff, req.ip); res.json({ ok: true }); });

router.get('/items/products', P('products.view'), (req, res) => res.json({ products: shop.listProducts(req.query) }));
router.post('/items/products', P('products.edit'), (req, res) => res.status(201).json({ product: shop.saveProduct(null, req.body || {}, req.staff, req.ip) }));
router.patch('/items/products/:id', P('products.edit'), (req, res) => res.json({ product: shop.saveProduct(int(req.params.id), req.body || {}, req.staff, req.ip) }));
router.post('/items/products/remove-sample', P('products.edit'), (req, res) => {
  const ids = db.get().prepare('SELECT id FROM products WHERE is_sample = 1 AND deleted_at IS NULL').all().map((r) => r.id);
  db.immediate(() => ids.forEach((id) => shop.deleteProduct(id, req.staff, req.ip)));
  res.json({ removed: ids.length });
});
router.post('/items/products/:id/move', P('products.edit'), (req, res) => res.json({ product: shop.moveProduct(int(req.params.id), req.body?.dir === 'up' ? 'up' : 'down', req.staff, req.ip) }));
router.post('/items/products/:id/sold-out', P('products.edit'), (req, res) => res.json({ product: shop.setSoldOut(int(req.params.id), !!req.body?.sold_out, req.staff, req.ip) }));
router.get('/items/balance', P('products.view'), (req, res) => res.json(shop.layoutBalance()));
router.delete('/items/products/:id', P('products.edit'), (req, res) => { shop.deleteProduct(int(req.params.id), req.staff, req.ip); res.json({ ok: true }); });
/** Product image: raw image body, optional crop in headers. Stored as WebP sizes under /images/uploads. */
router.post('/items/products/:id/image', P('products.edit'), raw, asyncH(async (req, res) => {
  const p = shop.product(int(req.params.id));
  if (!p) fail(404, 'not_found', 'Product not found.');
  let crop = null; try { crop = req.headers['x-crop'] ? JSON.parse(req.headers['x-crop']) : null; } catch { crop = null; }
  if (!require('../paymentShots').sniff(req.body)) fail(400, 'bad_type', 'Only JPG, JPEG, PNG or WEBP photos can be uploaded.'); // v8.19: real file type, not the name
  const out = await media.processImage(req.body, { crop, aspect: '1:1', maxWidth: 960, prefix: 'product' });
  const src = `${out.base}-${out.sizes[out.sizes.length - 1]}.webp`;
  shop.saveProduct(p.id, { ...p, image: src, track_stock: p.track_stock, featured: p.featured }, req.staff, req.ip);
  res.json({ image: src });
}));

router.get('/items/inventory', P('products.view'), (req, res) => res.json({ products: shop.listProducts({ status: req.query.status || '' }), movements: shop.movements(int(req.query.product_id) || null, 300) }));
router.post('/items/inventory/adjust', P('inventory.manage'), (req, res) => res.json({ product: shop.adjust(req.body || {}, req.staff, req.ip) }));

router.get('/items/suppliers', P('products.view'), (req, res) => res.json({ suppliers: shop.suppliers() }));
router.post('/items/suppliers', P('purchases.manage'), (req, res) => res.status(201).json({ id: shop.saveSupplier(null, req.body || {}, req.staff, req.ip) }));
router.patch('/items/suppliers/:id', P('purchases.manage'), (req, res) => res.json({ id: shop.saveSupplier(int(req.params.id), req.body || {}, req.staff, req.ip) }));
router.get('/items/purchases', P('products.view'), (req, res) => res.json({ purchases: shop.purchases(req.query) }));
router.get('/items/purchases/:id', P('products.view'), (req, res) => { const p = shop.purchase(int(req.params.id)); if (!p) fail(404, 'not_found', 'Purchase not found.'); res.json({ purchase: p }); });
router.post('/items/purchases', P('purchases.manage'), (req, res) => res.status(201).json({ purchase: shop.createPurchase(req.body || {}, req.staff, req.ip) }));
router.post('/items/purchases/:id/pay', P('purchases.manage'), (req, res) => res.json({ purchase: shop.payPurchase(int(req.params.id), req.body?.amount, req.staff, req.ip) }));

// POS
router.get('/pos', P('pos.sell'), (req, res) => res.json({
  products: shop.listProducts({}).filter((p) => p.status !== 'hidden'), categories: shop.categories(), shift: shop.currentShift(req.staff.id),
  methods: require('../payments').methods().map((m) => ({ code: m.code, name_en: m.name_en })),
}));
// Member lookup for POS loyalty (name, tier, points balance) by mobile.
router.get('/pos/member', P('pos.sell'), (req, res) => {
  const { normMobile } = require('../util');
  const m = normMobile(req.query.mobile || '');
  const c = m ? db.get().prepare('SELECT id, full_name, customer_code FROM customers WHERE mobile = ? AND status = \'active\'').get(m) : null;
  if (!c) return res.json({ member: null });
  const discounts = require('../discounts');
  const bal = discounts.balance(c.id);
  res.json({ member: { ...c, points: bal, tier: discounts.tierOf(bal).name_en, point_value: Number(require('../settings').get('loyalty_point_value')) || 1 } });
});
router.post('/pos/sell', P('pos.sell'), (req, res) => res.status(201).json({ sale: shop.sell(req.body || {}, req.staff, req.ip) }));
router.post('/pos/shift/open', P('pos.sell'), (req, res) => res.status(201).json({ shift: shop.openShift(req.staff, req.body?.opening_cash, req.ip) }));
router.post('/pos/shift/close', P('pos.sell'), (req, res) => res.json({ shift: shop.closeShift(req.staff, req.body || {}, { canAll: auth.can(req, 'shifts.view_all'), ip: req.ip }) }));
router.get('/pos/shifts', P('pos.sell'), (req, res) => res.json({ shifts: shop.shifts({ staffId: auth.can(req, 'shifts.view_all') ? null : req.staff.id }) }));

// Counter orders (v5.9): the simple order screen. Lists this staff member's orders of the business day; a counter
// staff member may cancel only their own orders of today (staff with "sales.void" may cancel any).
router.get('/orders', P('pos.sell'), (req, res) => {
  const bd = require('../time').businessDate();
  const all = auth.can(req, 'sales.void') && req.query.all === '1';
  const rows = db.get().prepare(`SELECT id FROM sales WHERE business_date = ? ${all ? '' : 'AND staff_id = ?'} ORDER BY id DESC LIMIT 200`).all(...(all ? [bd] : [bd, req.staff.id]));
  res.json({
    orders: rows.map((r) => { const s = shop.sale(r.id); return { id: s.id, invoice_no: s.invoice_no, created_at: s.created_at, customer_name: s.customer_name, total: s.total, method: s.method, status: s.status,
      void_reason: s.void_reason, staff_name: s.staff_name, items: s.items.map((i) => ({ name: i.name, qty: i.qty, line_total: i.line_total })),
      can_cancel: s.status !== 'void' && (auth.can(req, 'sales.void') || (auth.can(req, 'orders.cancel') && s.staff_id === req.staff.id && s.business_date === bd)) }; }),
    shift: shop.currentShift(req.staff.id), business_date: bd,
  });
});
router.post('/orders/:id/cancel', P('orders.cancel'), (req, res) => {
  const s = db.get().prepare('SELECT * FROM sales WHERE id = ?').get(int(req.params.id));
  if (!s) fail(404, 'not_found', 'Order not found.');
  const bd = require('../time').businessDate();
  if (!auth.can(req, 'sales.void') && (s.staff_id !== req.staff.id || s.business_date !== bd)) fail(403, 'forbidden', 'You can cancel only your own orders from today. Ask a manager.');
  res.json({ sale: shop.voidSale(s.id, req.body?.reason, req.staff, req.ip) });
});

// Sales
router.get('/items/sales', P('sales.view'), (req, res) => res.json({ sales: shop.sales({ from: req.query.from, to: req.query.to, status: str(req.query.status, 10), staffId: int(req.query.staff_id) || null }) }));
router.get('/items/sales/:id', P('sales.view'), (req, res) => { const s = shop.sale(int(req.params.id)); if (!s) fail(404, 'not_found', 'Sale not found.'); res.json({ sale: s }); });
router.get('/items/sales/:id/invoice', P('sales.view'), (req, res) => { const s = shop.sale(int(req.params.id)); if (!s) fail(404, 'not_found', 'Sale not found.'); voucherView.invoicePdf(res, s); });
router.post('/items/sales/:id/void', P('sales.void'), (req, res) => res.json({ sale: shop.voidSale(int(req.params.id), req.body?.reason, req.staff, req.ip) }));

module.exports = router;
