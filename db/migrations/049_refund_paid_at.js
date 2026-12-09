'use strict';
// v8.26.2 A refund counts in the financial reports on the business day it was approved (decided_at). Marking it paid
// later ("Refund Completed" / "Mark paid") used to overwrite decided_at with the payout time, so a closed day's revenue
// changed afterwards. The payout time now has its own column; decided_at is no longer touched by the payout.
// Refunds that are already paid keep their stored decided_at (past reports do not change) and get it as payout time.
module.exports = function refundPaidAt(d) {
  const cols = d.prepare('PRAGMA table_info(refunds)').all().map((c) => c.name);
  if (!cols.includes('paid_at')) d.exec('ALTER TABLE refunds ADD COLUMN paid_at INTEGER');
  d.prepare(`UPDATE refunds SET paid_at = decided_at WHERE status = 'paid' AND paid_at IS NULL`).run();
};
