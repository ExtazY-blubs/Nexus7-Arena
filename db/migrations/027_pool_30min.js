'use strict';
// v7.0: 8-Ball Pool is a 30-minute game. Every pool booking is exactly one 30-minute session (slot grid 30 min,
// minimum = maximum = 30). Customers book several sessions — back to back or apart — through the booking basket;
// the price per session is the hourly rate × 30 / 60.
module.exports = function pool30(d) {
  d.prepare(`UPDATE activities SET slot_minutes = 30, min_minutes = 30, max_minutes = 30 WHERE code = 'pool_8ball'`).run();
};
