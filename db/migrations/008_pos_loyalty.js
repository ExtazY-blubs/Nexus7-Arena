'use strict';
// POS loyalty (from the owner's AI Studio admin): a member's points can pay part of a counter sale (1 pt = ৳1 by default)
// and every member sale earns points. The points used / earned are kept on the sale so a void can reverse them exactly.
module.exports = function posLoyalty(d) {
  const cols = d.prepare('PRAGMA table_info(sales)').all().map((c) => c.name);
  if (!cols.includes('loyalty_points_used')) d.exec('ALTER TABLE sales ADD COLUMN loyalty_points_used INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('loyalty_points_earned')) d.exec('ALTER TABLE sales ADD COLUMN loyalty_points_earned INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('cash_tendered')) d.exec('ALTER TABLE sales ADD COLUMN cash_tendered INTEGER');
};
