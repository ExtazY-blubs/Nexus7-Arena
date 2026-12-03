'use strict';
// v8.4 Payment methods side by side + Admin gateway toggles. Every method's on/off, number, account type and EN/BN
// instructions live in payment_methods (DB). Defaults: Cash at Counter ON, bKash ON, Rocket / Nagad / Card OFF.
// Existing choices of the owner are kept (only names are refreshed and the new Card method is added, switched off).
module.exports = function paymentMethodToggles(d) {
  const now = Math.floor(Date.now() / 1000);
  d.prepare(`UPDATE payment_methods SET name_en = 'Cash at Counter', name_bn = 'কাউন্টারে ক্যাশ পেমেন্ট', sort = 1, updated_at = ? WHERE code = 'cash'`).run(now);
  d.prepare(`UPDATE payment_methods SET sort = 2 WHERE code = 'bkash'`).run();
  d.prepare(`UPDATE payment_methods SET sort = 3 WHERE code = 'rocket'`).run();
  d.prepare(`UPDATE payment_methods SET sort = 4 WHERE code = 'nagad'`).run();
  d.prepare(`UPDATE payment_methods SET sort = 6 WHERE code = 'bank'`).run();
  if (!d.prepare(`SELECT 1 FROM payment_methods WHERE code = 'card'`).get()) {
    d.prepare(`INSERT INTO payment_methods(code, name_en, name_bn, enabled, receiving_number, instructions_en, instructions_bn, min_amount, max_amount, recommended, needs_trx_id, sort, updated_at)
      VALUES ('card', 'Card (Visa & Mastercard)', 'কার্ড / Visa & Mastercard', 0, NULL,
      'Pay by Visa or Mastercard on the card machine at the Nexus7 counter. Staff record the payment and give you a receipt.',
      'Nexus7 কাউন্টারের কার্ড মেশিনে Visa বা Mastercard দিয়ে পরিশোধ করুন। স্টাফ পেমেন্ট লিখে রাখবেন এবং রসিদ দেবেন।', 1, NULL, 0, 0, 5, ?)`).run(now);
  }
};
