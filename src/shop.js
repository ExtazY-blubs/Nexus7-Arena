'use strict';
// Additional Items (Blueprint §18–19): categories, products, inventory (append-only stock movements),
// purchases, POS sales with invoices, shift handover & cash reconciliation (§32.5).
// Stock drops automatically on sale and returns on void. Every change is audited.
const db = require('./db');
const time = require('./time');
const audit = require('./audit');
const notify = require('./notify');
const settings = require('./settings');
const { fail, int, str, normMobile, makeId } = require('./util');

const product = (id) => db.get().prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(id);
const category = (id) => db.get().prepare('SELECT * FROM item_categories WHERE id = ?').get(id);
const A = (staff) => ({ type: 'staff', id: staff.id });

/** Availability shown on the website (§19): available / low_stock / sold_out / unavailable. */
function availability(p) {
  if (p.status === 'unavailable') return 'unavailable';
  if (!p.track_stock) return 'available';
  if (p.stock_qty <= 0) return 'sold_out';
  if (p.stock_qty <= p.low_stock_level) return 'low_stock';
  return 'available';
}

// ------------------------------------------------------------ categories
function categories({ all = false } = {}) {
  return db.get().prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS products FROM item_categories c ${all ? '' : 'WHERE active = 1'} ORDER BY sort, name_en`).all();
}
function saveCategory(id, b, staff, ip) {
  const v = { name_en: str(b.name_en, 60), name_bn: str(b.name_bn, 60) || null, icon: str(b.icon, 20) || 'box', sort: int(b.sort) ?? 0, active: b.active === false || b.active === 0 ? 0 : 1,
    section: ['food', 'gear'].includes(b.section) ? b.section : null };
  if (v.name_en.length < 2) fail(400, 'validation', 'Enter a category name.', { fields: { name_en: 'Required.' } });
  try {
    if (id) {
      const old = category(id);
      if (!old) fail(404, 'not_found', 'Category not found.');
      v.section = v.section || old.section || 'food';
      db.get().prepare('UPDATE item_categories SET name_en=@name_en, name_bn=@name_bn, icon=@icon, sort=@sort, active=@active, section=@section WHERE id=@id').run({ ...v, id });
      audit.log(A(staff), 'category.update', 'item_category', id, old, v, null, ip);
      return category(id);
    }
    v.section = v.section || 'food';
    const nid = db.get().prepare('INSERT INTO item_categories(name_en, name_bn, icon, sort, active, section) VALUES (@name_en, @name_bn, @icon, @sort, @active, @section)').run(v).lastInsertRowid;
    audit.log(A(staff), 'category.create', 'item_category', nid, null, v, null, ip);
    return category(nid);
  } catch (e) { if (String(e.message).includes('UNIQUE')) fail(409, 'validation', 'A category with that name exists.', { fields: { name_en: 'Already exists.' } }); throw e; }
}
function deleteCategory(id, staff, ip) {
  const c = category(id);
  if (!c) fail(404, 'not_found', 'Category not found.');
  const used = db.get().prepare('SELECT COUNT(*) n FROM products WHERE category_id = ? AND deleted_at IS NULL').get(id).n;
  if (used) fail(409, 'in_use', `Move or delete its ${used} product(s) first.`);
  db.get().prepare('UPDATE products SET category_id = NULL WHERE category_id = ?').run(id);
  db.get().prepare('DELETE FROM item_categories WHERE id = ?').run(id);
  audit.log(A(staff), 'category.delete', 'item_category', id, c, null, null, ip);
}

// ------------------------------------------------------------ products
function productView(p, { staff = false } = {}) {
  const c = p.category_id ? category(p.category_id) : null;
  const base = { id: p.id, sku: p.sku, name_en: p.name_en, name_bn: p.name_bn, category_id: p.category_id, category_en: c?.name_en, category_bn: c?.name_bn, section: c?.section || 'food',
    description_en: p.description_en, description_bn: p.description_bn, image: p.image, selling_price: p.selling_price, unit: p.unit, featured: !!p.featured,
    price_at_counter: !p.selling_price, is_new: !!p.is_new, sort_order: p.sort_order || 0, specs_en: p.specs_en || null, specs_bn: p.specs_bn || null,
    availability: availability(p), is_sample: !!p.is_sample };
  if (!staff) return base;
  return { ...base, purchase_price: p.purchase_price, stock_qty: p.stock_qty, low_stock_level: p.low_stock_level, track_stock: !!p.track_stock, status: p.status,
    margin: p.selling_price - p.purchase_price, created_at: p.created_at, updated_at: p.updated_at };
}
function publicProducts() {
  if (!settings.get('shop_public')) return [];
  return db.get().prepare(`SELECT * FROM products WHERE deleted_at IS NULL AND status <> 'hidden' ORDER BY featured DESC, sort_order, name_en`).all().map((p) => productView(p));
}
/** Home "Refuel between games" (v8.19): featured items first, topped up with other available items, then cut to a
 *  balanced count (8, 4 or 2) so the grid (2 columns on phones, 4 on desktop) never ends with a hole. */
function homeFeatured(max = 8) {
  const all = publicProducts();
  const ok = (p) => !['sold_out', 'unavailable'].includes(p.availability);
  const list = [...all.filter((p) => p.featured), ...all.filter((p) => !p.featured && ok(p)), ...all.filter((p) => !p.featured && !ok(p))];
  const n = Math.min(list.length, max);
  const keep = n >= 8 ? 8 : n >= 4 ? 4 : n >= 2 ? 2 : n;
  return list.slice(0, keep);
}
function listProducts({ q = '', category_id = null, status = '' } = {}) {
  let rows = db.get().prepare('SELECT * FROM products WHERE deleted_at IS NULL ORDER BY category_id, sort_order, name_en').all();
  if (q) { const s = q.toLowerCase(); rows = rows.filter((p) => `${p.name_en} ${p.name_bn || ''} ${p.sku || ''}`.toLowerCase().includes(s)); }
  if (category_id) rows = rows.filter((p) => p.category_id === int(category_id));
  if (status === 'low') rows = rows.filter((p) => ['low_stock', 'sold_out'].includes(availability(p)));
  else if (status) rows = rows.filter((p) => p.status === status || availability(p) === status);
  return rows.map((p) => productView(p, { staff: true }));
}

function saveProduct(id, b, staff, ip) {
  const v = {
    sku: str(b.sku, 40) || null, name_en: str(b.name_en, 80), name_bn: str(b.name_bn, 80) || null, category_id: int(b.category_id) || null,
    description_en: str(b.description_en, 500) || null, description_bn: str(b.description_bn, 500) || null, image: str(b.image, 300) || null,
    purchase_price: int(b.purchase_price) ?? 0, selling_price: int(b.selling_price), unit: str(b.unit, 20) || 'pcs',
    low_stock_level: int(b.low_stock_level) ?? 5, track_stock: b.track_stock === false || b.track_stock === 0 ? 0 : 1,
    status: ['available', 'unavailable', 'hidden'].includes(b.status) ? b.status : 'available', featured: b.featured ? 1 : 0,
    specs_en: str(b.specs_en, 500) || null, specs_bn: str(b.specs_bn, 500) || null,
  };
  const prev = id ? product(id) : null;
  v.is_new = b.is_new === undefined ? (prev ? prev.is_new : 0) : (b.is_new ? 1 : 0);
  if (b.specs_en === undefined && prev) v.specs_en = prev.specs_en;
  if (b.specs_bn === undefined && prev) v.specs_bn = prev.specs_bn;
  // "Price at the counter": no fixed price on the website (stored as 0).
  if (b.price_at_counter === true || b.price_at_counter === 1 || b.price_at_counter === 'on') v.selling_price = 0;
  // Create a new subcategory on the fly (admin product form).
  if (!v.category_id && str(b.new_category_en, 60)) v.category_id = saveCategory(null, { name_en: b.new_category_en, name_bn: b.new_category_bn, section: b.new_category_section || 'food' }, staff, ip).id;
  const errors = {};
  if (v.name_en.length < 2) errors.name_en = 'Enter a product name.';
  if (v.selling_price == null || v.selling_price < 0) errors.selling_price = 'Enter the selling price.';
  if (v.purchase_price < 0) errors.purchase_price = 'Cannot be negative.';
  if (v.category_id && !category(v.category_id)) errors.category_id = 'Unknown category.';
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });
  const t = db.now();
  return db.immediate(() => {
    try {
      if (id) {
        const old = product(id);
        if (!old) fail(404, 'not_found', 'Product not found.');
        db.get().prepare(`UPDATE products SET sku=@sku, name_en=@name_en, name_bn=@name_bn, category_id=@category_id, description_en=@description_en, description_bn=@description_bn,
          image=@image, purchase_price=@purchase_price, selling_price=@selling_price, unit=@unit, low_stock_level=@low_stock_level, track_stock=@track_stock,
          status=@status, featured=@featured, is_new=@is_new, specs_en=@specs_en, specs_bn=@specs_bn, updated_at=@t WHERE id=@id`).run({ ...v, t, id });
        audit.log(A(staff), 'product.update', 'product', id, { selling_price: old.selling_price, purchase_price: old.purchase_price, status: old.status }, v, null, ip);
        return productView(product(id), { staff: true });
      }
      const opening = Math.max(0, int(b.opening_stock) || 0);
      const nid = Number(db.get().prepare(`INSERT INTO products(sku, name_en, name_bn, category_id, description_en, description_bn, image, purchase_price, selling_price, stock_qty, unit,
        low_stock_level, track_stock, status, featured, is_new, specs_en, specs_bn, sort_order, is_sample, created_at, updated_at) VALUES (@sku, @name_en, @name_bn, @category_id, @description_en, @description_bn, @image,
        @purchase_price, @selling_price, 0, @unit, @low_stock_level, @track_stock, @status, @featured, @is_new, @specs_en, @specs_bn,
        (SELECT IFNULL(MAX(sort_order), 0) + 1 FROM products WHERE category_id IS @category_id), @is_sample, @t, @t)`).run({ ...v, is_sample: b.is_sample ? 1 : 0, t }).lastInsertRowid);
      if (opening) move(nid, 'opening', opening, { unitCost: v.purchase_price, note: 'Opening stock', staffId: staff.id });
      audit.log(A(staff), 'product.create', 'product', nid, null, { ...v, opening_stock: opening }, null, ip);
      return productView(product(nid), { staff: true });
    } catch (e) { if (String(e.message).includes('UNIQUE')) fail(409, 'validation', 'That SKU is already used.', { fields: { sku: 'Already used.' } }); throw e; }
  });
}
/** Move a product one place up / down inside its subcategory (website + POS order). */
function moveProduct(id, dir, staff, ip) {
  const p = product(id);
  if (!p || p.deleted_at) fail(404, 'not_found', 'Product not found.');
  const list = db.get().prepare('SELECT id FROM products WHERE deleted_at IS NULL AND category_id IS ? ORDER BY sort_order, name_en').all(p.category_id).map((x) => x.id);
  const i = list.indexOf(p.id), j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= list.length) return productView(product(id), { staff: true });
  [list[i], list[j]] = [list[j], list[i]];
  const set = db.get().prepare('UPDATE products SET sort_order = ?, updated_at = ? WHERE id = ?'), t = db.now();
  db.immediate(() => list.forEach((pid, k) => set.run(k + 1, t, pid)));
  audit.log(A(staff), 'product.move', 'product', id, null, { dir }, null, ip);
  return productView(product(id), { staff: true });
}
/** Quick website availability: sold out (status "unavailable") or available again. */
function setSoldOut(id, soldOut, staff, ip) {
  const p = product(id);
  if (!p || p.deleted_at) fail(404, 'not_found', 'Product not found.');
  const status = soldOut ? 'unavailable' : 'available';
  db.get().prepare('UPDATE products SET status = ?, updated_at = ? WHERE id = ?').run(status, db.now(), id);
  audit.log(A(staff), 'product.availability', 'product', id, { status: p.status }, { status }, null, ip);
  return productView(product(id), { staff: true });
}
/** Layout balance for Admin: how many items each website section shows and whether its grid ends with an odd row. */
function layoutBalance() {
  const vis = publicProducts();
  const home = homeFeatured();
  const one = (label, n) => ({ label, count: n, balanced: n > 0 && n % 2 === 0, text: n === 0 ? 'Empty' : n % 2 === 0 ? `${n} items · Balanced` : `${n} item${n === 1 ? '' : 's'} · Odd row — add 1 item or auto-span active` });
  return {
    home: { ...one('Home · Refuel between games', home.length), featured_flagged: vis.filter((p) => p.featured).length },
    categories: categories().map((c) => ({ id: c.id, section: c.section, ...one(c.name_en, vis.filter((p) => p.category_id === c.id).length) })),
  };
}
function deleteProduct(id, staff, ip) {
  const p = product(id);
  if (!p) fail(404, 'not_found', 'Product not found.');
  db.get().prepare(`UPDATE products SET deleted_at = ?, status = 'hidden', updated_at = ? WHERE id = ?`).run(db.now(), db.now(), id);
  audit.log(A(staff), 'product.delete', 'product', id, { name: p.name_en }, null, 'Soft delete (sales history kept)', ip);
}

// ------------------------------------------------------------ inventory
/** The only way stock changes. Records a movement with the running balance. Call inside a transaction. */
function move(productId, kind, qty, { unitCost = null, ref = null, note = null, staffId = null, allowNegative = false } = {}) {
  const p = db.get().prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!p) fail(404, 'not_found', 'Product not found.');
  const bal = p.stock_qty + qty;
  if (p.track_stock && bal < 0 && !allowNegative) fail(409, 'out_of_stock', `Not enough stock for ${p.name_en} (in stock: ${p.stock_qty}).`);
  db.get().prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?').run(bal, db.now(), productId);
  db.get().prepare('INSERT INTO stock_movements(product_id, kind, qty, balance, unit_cost, ref, note, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(productId, kind, qty, bal, unitCost, ref, note, staffId, db.now());
  if (p.track_stock && settings.get('low_stock_alerts') && qty < 0 && p.stock_qty > p.low_stock_level && bal <= p.low_stock_level) {
    notify.staffAlert('low_stock', 'Low stock', `${p.name_en}: ${bal} ${p.unit} left.`, '/admin/#/items/inventory');
  }
  return bal;
}
function adjust(b, staff, ip) {
  const id = int(b.product_id), qty = int(b.qty);
  const kind = ['adjust', 'damage', 'return'].includes(b.kind) ? b.kind : 'adjust';
  const note = str(b.note, 200);
  if (!qty) fail(400, 'validation', 'Enter a quantity.', { fields: { qty: 'Required.' } });
  if (!note) fail(400, 'validation', 'Give a reason.', { fields: { note: 'Required.' } });
  const signed = kind === 'damage' ? -Math.abs(qty) : kind === 'return' ? Math.abs(qty) : qty;
  return db.immediate(() => {
    const bal = move(id, kind, signed, { note, staffId: staff.id });
    audit.log(A(staff), `stock.${kind}`, 'product', id, null, { qty: signed, balance: bal }, note, ip);
    return productView(product(id), { staff: true });
  });
}
function movements(productId, limit = 200) {
  return db.get().prepare(`SELECT m.*, p.name_en, s.full_name AS staff_name FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN staff s ON s.id = m.staff_id
    ${productId ? 'WHERE m.product_id = ?' : ''} ORDER BY m.id DESC LIMIT ${int(limit) || 200}`).all(...(productId ? [productId] : []));
}

// ------------------------------------------------------------ suppliers & purchases
function suppliers() { return db.get().prepare(`SELECT s.*, (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = s.id) AS purchases FROM suppliers s ORDER BY active DESC, name`).all(); }
function saveSupplier(id, b, staff, ip) {
  const v = { name: str(b.name, 80), phone: str(b.phone, 30) || null, address: str(b.address, 200) || null, note: str(b.note, 300) || null, active: b.active === false ? 0 : 1 };
  if (v.name.length < 2) fail(400, 'validation', 'Enter the supplier name.', { fields: { name: 'Required.' } });
  if (id) { db.get().prepare('UPDATE suppliers SET name=@name, phone=@phone, address=@address, note=@note, active=@active WHERE id=@id').run({ ...v, id }); audit.log(A(staff), 'supplier.update', 'supplier', id, null, v, null, ip); return id; }
  const nid = db.get().prepare('INSERT INTO suppliers(name, phone, address, note, active, created_at) VALUES (@name, @phone, @address, @note, @active, @t)').run({ ...v, t: db.now() }).lastInsertRowid;
  audit.log(A(staff), 'supplier.create', 'supplier', nid, null, v, null, ip);
  return nid;
}
function createPurchase(b, staff, ip) {
  const items = (Array.isArray(b.items) ? b.items : []).map((i) => ({ product_id: int(i.product_id), qty: int(i.qty), unit_cost: int(i.unit_cost) })).filter((i) => i.product_id && i.qty > 0 && i.unit_cost >= 0);
  if (!items.length) fail(400, 'validation', 'Add at least one product line.');
  const date = time.isValidDate(b.purchase_date) ? b.purchase_date : time.businessDate();
  const total = items.reduce((a, i) => a + i.qty * i.unit_cost, 0);
  const paid = Math.min(total, Math.max(0, int(b.paid_amount) ?? total));
  return db.immediate(() => {
    const code = makeId('PUR', date);
    const pid = Number(db.get().prepare(`INSERT INTO purchases(code, supplier_id, purchase_date, total_cost, paid_amount, payment_status, note, staff_id, is_sample, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(code, int(b.supplier_id) || null, date, total, paid, paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid', str(b.note, 300) || null, staff.id, b.is_sample ? 1 : 0, db.now()).lastInsertRowid);
    for (const i of items) {
      if (!product(i.product_id)) fail(400, 'validation', 'Unknown product in the list.');
      db.get().prepare('INSERT INTO purchase_items(purchase_id, product_id, qty, unit_cost) VALUES (?, ?, ?, ?)').run(pid, i.product_id, i.qty, i.unit_cost);
      move(i.product_id, 'purchase', i.qty, { unitCost: i.unit_cost, ref: code, staffId: staff.id });
      if (b.update_cost !== false) db.get().prepare('UPDATE products SET purchase_price = ? WHERE id = ?').run(i.unit_cost, i.product_id);
    }
    audit.log(A(staff), 'purchase.create', 'purchase', pid, null, { code, total, items: items.length }, null, ip);
    return purchase(pid);
  });
}
function payPurchase(id, amount, staff, ip) {
  const p = db.get().prepare('SELECT * FROM purchases WHERE id = ?').get(id);
  if (!p) fail(404, 'not_found', 'Purchase not found.');
  const a = int(amount);
  if (!a || a <= 0 || p.paid_amount + a > p.total_cost) fail(400, 'bad_amount', `Enter up to ৳${p.total_cost - p.paid_amount}.`);
  const paid = p.paid_amount + a;
  db.get().prepare('UPDATE purchases SET paid_amount = ?, payment_status = ? WHERE id = ?').run(paid, paid >= p.total_cost ? 'paid' : 'partial', id);
  audit.log(A(staff), 'purchase.pay', 'purchase', id, { paid: p.paid_amount }, { paid }, null, ip);
  return purchase(id);
}
function purchase(id) {
  const p = db.get().prepare('SELECT p.*, s.name AS supplier_name, st.full_name AS staff_name FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN staff st ON st.id = p.staff_id WHERE p.id = ?').get(id);
  if (!p) return null;
  p.items = db.get().prepare('SELECT i.*, pr.name_en FROM purchase_items i JOIN products pr ON pr.id = i.product_id WHERE purchase_id = ?').all(id);
  return p;
}
function purchases({ from, to } = {}) {
  return db.get().prepare(`SELECT p.*, s.name AS supplier_name, (SELECT COUNT(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS lines FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.purchase_date BETWEEN ? AND ? ORDER BY p.id DESC LIMIT 300`).all(from || '0000-00-00', to || '9999-12-31');
}

// ------------------------------------------------------------ shifts (§32.5)
function openShift(staff, openingCash, ip) {
  const c = int(openingCash);
  if (c == null || c < 0) fail(400, 'validation', 'Enter the opening cash in the drawer.', { fields: { opening_cash: 'Required.' } });
  try {
    const id = db.get().prepare(`INSERT INTO pos_shifts(staff_id, business_date, opened_at, opening_cash, status) VALUES (?, ?, ?, ?, 'open')`).run(staff.id, time.businessDate(), db.now(), c).lastInsertRowid;
    audit.log(A(staff), 'shift.open', 'pos_shift', id, null, { opening_cash: c }, null, ip);
    return shift(id);
  } catch (e) { if (String(e.message).includes('UNIQUE')) fail(409, 'shift_open', 'You already have an open shift.'); throw e; }
}
function expectedCash(s) {
  const sales = db.get().prepare(`SELECT COALESCE(SUM(total),0) s FROM sales WHERE shift_id = ? AND status = 'completed' AND method = 'cash'`).get(s.id).s;
  const pays = db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE shift_id = ? AND method = 'cash' AND status = 'verified'`).get(s.id).s;
  return { cash_sales: sales, cash_payments: pays, expected: s.opening_cash + sales + pays };
}
function closeShift(staff, b, { canAll = false, ip } = {}) {
  const s = b.shift_id ? db.get().prepare('SELECT * FROM pos_shifts WHERE id = ?').get(int(b.shift_id)) : db.get().prepare(`SELECT * FROM pos_shifts WHERE staff_id = ? AND status = 'open'`).get(staff.id);
  if (!s || s.status !== 'open') fail(404, 'no_shift', 'No open shift.');
  if (s.staff_id !== staff.id && !canAll) fail(403, 'forbidden', 'You can only close your own shift.');
  const counted = int(b.counted_cash);
  if (counted == null || counted < 0) fail(400, 'validation', 'Count the cash in the drawer.', { fields: { counted_cash: 'Required.' } });
  const ex = expectedCash(s);
  db.get().prepare(`UPDATE pos_shifts SET closed_at = ?, expected_cash = ?, counted_cash = ?, difference = ?, note = ?, handed_to = ?, status = 'closed' WHERE id = ?`)
    .run(db.now(), ex.expected, counted, counted - ex.expected, str(b.note, 300) || null, str(b.handed_to, 80) || null, s.id);
  audit.log(A(staff), 'shift.close', 'pos_shift', s.id, null, { expected: ex.expected, counted, difference: counted - ex.expected }, b.note, ip);
  if (counted !== ex.expected) notify.staffAlert('system', 'Cash difference at shift close', `Shift #${s.id}: expected ৳${ex.expected}, counted ৳${counted}.`, '/admin/#/items/shifts');
  return shift(s.id);
}
function shift(id) {
  const s = db.get().prepare('SELECT p.*, st.full_name AS staff_name FROM pos_shifts p JOIN staff st ON st.id = p.staff_id WHERE p.id = ?').get(id);
  if (!s) return null;
  const sales = db.get().prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM sales WHERE shift_id = ? AND status = 'completed'`).get(id);
  return { ...s, ...(s.status === 'open' ? expectedCash(s) : {}), sales_count: sales.n, sales_total: sales.t };
}
const currentShift = (staffId) => { const r = db.get().prepare(`SELECT id FROM pos_shifts WHERE staff_id = ? AND status = 'open'`).get(staffId); return r ? shift(r.id) : null; };
function shifts({ staffId = null } = {}) {
  return db.get().prepare(`SELECT id FROM pos_shifts ${staffId ? 'WHERE staff_id = ?' : ''} ORDER BY id DESC LIMIT 100`).all(...(staffId ? [staffId] : [])).map((r) => shift(r.id));
}

// ------------------------------------------------------------ POS sales
function sell(b, staff, ip) {
  const lines = (Array.isArray(b.items) ? b.items : []).map((i) => ({ product_id: int(i.product_id), qty: int(i.qty), discount: Math.max(0, int(i.discount) || 0) })).filter((i) => i.product_id && i.qty > 0);
  if (!lines.length) fail(400, 'validation', 'Add at least one item.');
  const methodCode = str(b.method, 20) || 'cash';
  if (!db.get().prepare('SELECT 1 FROM payment_methods WHERE code = ?').get(methodCode)) fail(400, 'bad_method', 'Choose a payment method.');
  const trx = methodCode === 'cash' ? null : (str(b.trx_id, 30).toUpperCase() || null);
  const orderDiscount = Math.max(0, int(b.discount) || 0);
  return db.immediate(() => {
    const t = db.now();
    const bd = time.businessDate(t);
    const sh = currentShift(staff.id);
    if (!sh) fail(409, 'no_shift', 'Open your shift first (count the opening cash in the drawer).');
    let subtotal = 0, cost = 0;
    const rows = lines.map((l) => {
      const p = product(l.product_id);
      if (!p || p.status === 'hidden') fail(400, 'bad_product', 'A product in the cart is not available.');
      if (p.status === 'unavailable') fail(409, 'unavailable', `${p.name_en} is marked unavailable.`);
      if (!p.selling_price) fail(409, 'no_price', `Set the price of ${p.name_en} first (Products).`);
      const gross = p.selling_price * l.qty;
      const disc = Math.min(gross, l.discount);
      subtotal += gross - disc; cost += p.purchase_price * l.qty;
      return { p, qty: l.qty, disc, line: gross - disc };
    });
    let discount = Math.min(subtotal, orderDiscount);
    // Member loyalty (AI Studio admin): points pay part of the sale (1 pt = point_value taka), checked against the balance.
    const custMobile0 = normMobile(b.customer_mobile || '');
    const member = custMobile0 ? db.get().prepare('SELECT id, full_name FROM customers WHERE mobile = ?').get(custMobile0) : null;
    const discounts = require('./discounts');
    const loyaltyOn = !!settings.get('loyalty_enabled');
    let redeem = Math.max(0, int(b.redeem_points) || 0);
    if (redeem && (!member || !loyaltyOn)) fail(400, 'validation', 'Choose a registered member to redeem points.');
    const pointValue = Math.max(1, Number(settings.get('loyalty_point_value')) || 1);
    if (redeem) {
      if (redeem > discounts.balance(member.id)) fail(409, 'validation', 'The member does not have that many points.');
      redeem = Math.min(redeem, Math.floor((subtotal - discount) / pointValue));
      discount += redeem * pointValue;
    }
    const total = subtotal - discount;
    const tendered = methodCode === 'cash' && b.cash_tendered != null && b.cash_tendered !== '' ? int(b.cash_tendered) : null;
    if (tendered != null && tendered < total) fail(400, 'validation', `Cash tendered (৳${tendered}) is less than the total (৳${total}).`);
    const inv = makeId('INV', bd);
    const custMobile = normMobile(b.customer_mobile || '');
    const cust = custMobile ? db.get().prepare('SELECT id, full_name FROM customers WHERE mobile = ?').get(custMobile) : null;
    const sid = Number(db.get().prepare(`INSERT INTO sales(invoice_no, business_date, customer_id, customer_name, customer_mobile, subtotal, discount, total, cost_total, method, trx_id, status, staff_id, shift_id, is_sample, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)`).run(inv, bd, cust?.id || null, str(b.customer_name, 80) || cust?.full_name || null, custMobile || null,
      subtotal + rows.reduce((a, r) => a + r.disc, 0), discount + rows.reduce((a, r) => a + r.disc, 0), total, cost, methodCode, trx, staff.id, sh?.id || null, b.is_sample ? 1 : 0, t).lastInsertRowid);
    for (const r of rows) {
      db.get().prepare('INSERT INTO sale_items(sale_id, product_id, name, qty, unit_price, unit_cost, discount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(sid, r.p.id, r.p.name_en, r.qty, r.p.selling_price, r.p.purchase_price, r.disc, r.line);
      move(r.p.id, 'sale', -r.qty, { unitCost: r.p.purchase_price, ref: inv, staffId: staff.id });
    }
    if (member && loyaltyOn) {
      if (redeem) discounts.addPoints(member.id, -redeem, 'redeem', { note: `POS ${inv}`, staffId: staff.id });
      const earned = Math.floor(total / 100) * (Number(settings.get('loyalty_points_per_100')) || 0);
      if (earned > 0) discounts.addPoints(member.id, earned, 'earn', { note: `POS ${inv}`, staffId: staff.id });
      db.get().prepare('UPDATE sales SET loyalty_points_used = ?, loyalty_points_earned = ?, cash_tendered = ? WHERE id = ?').run(redeem, Math.max(0, earned), tendered, sid);
    } else if (tendered != null) db.get().prepare('UPDATE sales SET cash_tendered = ? WHERE id = ?').run(tendered, sid);
    audit.log(A(staff), 'sale.create', 'sale', sid, null, { invoice_no: inv, total, method: methodCode, items: rows.length, points_used: redeem }, null, ip);
    notify.staffAlert('new_sale', 'New sale', `${inv}: ৳${total} (${methodCode})`, `/admin/#/items/sales/${sid}`);
    return sale(sid);
  });
}
function voidSale(id, reason, staff, ip) {
  if (!str(reason, 200)) fail(400, 'reason_required', 'Please give a reason.');
  return db.immediate(() => {
    const s = db.get().prepare('SELECT * FROM sales WHERE id = ?').get(id);
    if (!s) fail(404, 'not_found', 'Sale not found.');
    if (s.status === 'void') fail(409, 'already_void', 'This sale is already void.');
    db.get().prepare(`UPDATE sales SET status = 'void', void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?`).run(str(reason, 200), staff.id, db.now(), id);
    for (const it of db.get().prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id)) move(it.product_id, 'sale_void', it.qty, { unitCost: it.unit_cost, ref: s.invoice_no, note: 'Sale voided', staffId: staff.id });
    // Loyalty points follow the sale: earned points are taken back, redeemed points are returned (append-only ledger).
    if (s.customer_id && (s.loyalty_points_earned || s.loyalty_points_used)) {
      const discounts = require('./discounts');
      const net = (s.loyalty_points_used || 0) - (s.loyalty_points_earned || 0);
      if (net) discounts.addPoints(s.customer_id, net, 'reverse', { note: `Void ${s.invoice_no}`, staffId: staff.id });
    }
    audit.log(A(staff), 'sale.void', 'sale', id, { status: 'completed' }, { status: 'void' }, reason, ip);
    return sale(id);
  });
}
function sale(id) {
  const s = db.get().prepare('SELECT s.*, st.full_name AS staff_name, v.full_name AS voided_by_name FROM sales s JOIN staff st ON st.id = s.staff_id LEFT JOIN staff v ON v.id = s.voided_by WHERE s.id = ?').get(id);
  if (!s) return null;
  s.items = db.get().prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(id);
  return s;
}
function sales({ from, to, staffId = null, status = '' } = {}) {
  return db.get().prepare(`SELECT s.*, st.full_name AS staff_name, (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS items FROM sales s JOIN staff st ON st.id = s.staff_id
    WHERE s.business_date BETWEEN ? AND ? ${staffId ? 'AND s.staff_id = ' + int(staffId) : ''} ${status ? "AND s.status = '" + (status === 'void' ? 'void' : 'completed') + "'" : ''} ORDER BY s.id DESC LIMIT 500`).all(from || '0000-00-00', to || '9999-12-31');
}

module.exports = { homeFeatured, moveProduct, setSoldOut, layoutBalance,
  availability, categories, saveCategory, deleteCategory, productView, publicProducts, listProducts, saveProduct, deleteProduct, product,
  move, adjust, movements, suppliers, saveSupplier, createPurchase, payPurchase, purchase, purchases,
  openShift, closeShift, shift, shifts, currentShift, sell, voidSale, sale, sales,
};
