'use strict';
// v2 defaults that every installation needs (no sample data here; see scripts/sample-data.js).
module.exports = function seedV2(d, now) {
  require('../../src/permissions').seed(d, now);
  require('../../src/media').seedSlots(d, now);

  const cat = d.prepare('INSERT OR IGNORE INTO item_categories(name_en, name_bn, icon, sort) VALUES (?, ?, ?, ?)');
  [['Coffee Station', 'কফি স্টেশন', 'coffee'], ['Juice Bar', 'জুস বার', 'juice'], ['Drinks', 'পানীয়', 'drink'],
    ['Snacks', 'স্ন্যাকস', 'snack'], ['Food', 'খাবার', 'food'], ['Others', 'অন্যান্য', 'box']].forEach((c, i) => cat.run(c[0], c[1], c[2], i + 1));

  // Default loyalty reward (points value only; the owner sets the real policy in Admin > Discount & Loyalty).
  d.prepare(`INSERT INTO loyalty_rewards(name_en, name_bn, points_cost, reward_type, value, active, created_at)
    VALUES ('৳100 off a booking', 'বুকিংয়ে ৳১০০ ছাড়', 100, 'booking_credit', 100, 1, ?)`).run(now);

  // Business-day hours and 15-minute hold become the defaults for installations that never changed them.
  const has = (k) => !!d.prepare('SELECT 1 FROM settings WHERE key = ?').get(k);
  if (!has('pending_hold_minutes')) d.prepare('INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)').run('pending_hold_minutes', '15', now);
  else d.prepare(`UPDATE settings SET value = '15' WHERE key = 'pending_hold_minutes' AND value = '30'`).run();
  // Re-point the old cash-desk instructions to the new brand name.
  d.prepare(`UPDATE payment_methods SET instructions_en = 'Pay at the Nexus7 counter. Staff record the payment and give you a receipt.',
    instructions_bn = 'Nexus7 কাউন্টারে পরিশোধ করুন। স্টাফ পেমেন্ট লিখে রাখবেন এবং রসিদ দেবেন।' WHERE code = 'cash'`).run();
};
