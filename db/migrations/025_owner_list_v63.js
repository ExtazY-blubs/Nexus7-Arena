'use strict';
// v6.3 — owner's list:
// - Advance per sport (fixed amount): Football ৳500, Cricket ৳500, Mini Bar ৳300 (others keep the general rule).
// - 8-Ball Pool: 2, 3 or 4 players must be chosen.
// - Swimming pool: 20 swimmers per hour by default (only if the old default 25 was never changed).
// - "Cash at venue" is called "Hand Cash" (advance paid in cash to staff, recorded by staff).
module.exports = function ownerListV63(d) {
  d.exec('ALTER TABLE activities ADD COLUMN advance_amount INTEGER');
  const adv = d.prepare('UPDATE activities SET advance_amount = ? WHERE code = ?');
  adv.run(500, 'football'); adv.run(500, 'cricket'); adv.run(300, 'mini_bar_football');
  d.prepare(`UPDATE activities SET players_min = 2, players_max = 4 WHERE code = 'pool_8ball'`).run();
  d.prepare(`UPDATE resources SET capacity = 20 WHERE code = 'swimming_pool' AND capacity = 25`).run();
  d.exec('ALTER TABLE bookings ADD COLUMN hand_cash_at INTEGER'); // customer chose to pay the advance in hand cash
  d.prepare(`UPDATE payment_methods SET name_en = 'Hand Cash', name_bn = 'হাতে নগদ' WHERE code = 'cash'`).run();
};
