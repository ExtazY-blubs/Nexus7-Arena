'use strict';
// v5.11 — publishable defaults.
// (1) Sports Gear items become a real catalogue (no longer SAMPLE): same photos and names, price 0 = "Price at the
//     counter" until the owner sets one (the counter cannot sell an item without a price). Only items never sold.
// (2) A new installation starts LIVE (no test-mode banner, codes never shown on screen). A database that still holds
//     SAMPLE bookings or SAMPLE customers keeps test mode until the owner presses Go live. Tests keep test mode.
module.exports = function publishDefaults(d, now) {
  const gear = d.prepare(`SELECT id FROM products WHERE sku LIKE 'GEAR-%' AND is_sample = 1 AND deleted_at IS NULL
    AND id NOT IN (SELECT product_id FROM sale_items WHERE product_id IS NOT NULL)`).all();
  const up = d.prepare(`UPDATE products SET is_sample = 0, selling_price = 0, description_en = REPLACE(REPLACE(description_en, 'SAMPLE item – ', ''), ' Set your real price in Admin.', ''), updated_at = ? WHERE id = ?`);
  for (const { id } of gear) up.run(now, id);

  if (process.env.NODE_ENV === 'test') return;
  const sample = d.prepare('SELECT 1 FROM bookings WHERE is_sample = 1 UNION SELECT 1 FROM customers WHERE is_sample = 1 LIMIT 1').get();
  const has = d.prepare(`SELECT value FROM settings WHERE key = 'go_live'`).get();
  if (!sample && !has) {
    d.prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES ('go_live', 'true', ?, NULL)`).run(now);
    d.prepare(`INSERT INTO audit_logs(actor_type, actor_id, action, entity, entity_id, old_values, new_values, reason, ip, created_at)
      VALUES ('system', NULL, 'settings.go_live', 'settings', 'go_live', '{"go_live":false}', '{"go_live":true}', 'New installation starts live (publishable version).', NULL, ?)`).run(now);
  }
};
