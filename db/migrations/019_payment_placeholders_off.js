'use strict';
// v5.10.1 — launch safety. Nagad, Rocket and Bank were switched on with made-up placeholder numbers (from the early demo
// menu, migration 007). A customer could send real money to a stranger. They are switched off and cleared here — only
// while they still hold exactly those placeholder values, so a real number the owner typed in Admin is never touched.
// The owner turns each one on with the real number in Admin > Payment accounts. bKash (the real merchant number) stays.
module.exports = function paymentPlaceholdersOff(d, now) {
  const placeholders = [['nagad', '01800777007'], ['rocket', '01900777007'], ['bank', '1041070098211']];
  const fix = d.prepare(`UPDATE payment_methods SET enabled = 0, receiving_number = NULL, account_name = NULL, updated_at = ? WHERE code = ? AND receiving_number = ?`);
  const log = d.prepare(`INSERT INTO audit_logs(actor_type, actor_id, action, entity, entity_id, old_values, new_values, reason, ip, created_at)
    VALUES ('system', NULL, 'payment_method.placeholder_off', 'payment_method', ?, ?, ?, ?, NULL, ?)`);
  for (const [code, num] of placeholders) {
    if (fix.run(now, code, num).changes) log.run(code, JSON.stringify({ enabled: 1, receiving_number: num }), JSON.stringify({ enabled: 0, receiving_number: null }), 'Placeholder number switched off before launch (not the venue\'s real account).', now);
  }
};
