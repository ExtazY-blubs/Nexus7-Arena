'use strict';
// v5.6.1 — the owner's final bKash merchant number. Replaces the earlier merchant number (01631607484) or a sample/empty
// value; a number typed in Admin > Payment accounts is kept. Merchant, "Payment only" (Send Money not accepted) stays.
const FINAL = '01989388088';
module.exports = function bkashFinalNumber(d, now) {
  d.prepare(`UPDATE payment_methods SET receiving_number = ?, account_type = 'merchant', accept_send_money = 0, enabled = 1, updated_at = ?
    WHERE code = 'bkash' AND (receiving_number IS NULL OR receiving_number IN ('', '01631607484', '01700777007', '01700000000'))`).run(FINAL, now);
};
