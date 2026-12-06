'use strict';
// v8.19 Admin catalog controls: products get "New arrival", a manual order and optional specs / nutrition (EN + BN);
// facilities get "Show on home page". Defaults keep today's look (no item is "new", every facility shows on home).
module.exports = function catalogControls(d) {
  const cols = (t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const p = cols('products');
  if (!p.includes('is_new')) d.exec('ALTER TABLE products ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0');
  if (!p.includes('sort_order')) d.exec('ALTER TABLE products ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
  if (!p.includes('specs_en')) d.exec('ALTER TABLE products ADD COLUMN specs_en TEXT');
  if (!p.includes('specs_bn')) d.exec('ALTER TABLE products ADD COLUMN specs_bn TEXT');
  if (!cols('activities').includes('show_home')) d.exec('ALTER TABLE activities ADD COLUMN show_home INTEGER NOT NULL DEFAULT 1');
};
