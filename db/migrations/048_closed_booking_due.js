'use strict';
// v8.25 Owner's live case N7-BKG-20261209-0002: an unpaid booking cancelled for ৳540 still showed "Due ৳540".
// Cancelling never recalculated the stored due. A closed booking (rejected / cancelled / expired) — or one whose
// customer has asked to cancel — has nothing left to collect, so its stored due becomes ৳0. The original total,
// payments and refunds are untouched (history stays as it was).
module.exports = function closedBookingDue(d) {
  d.prepare(`UPDATE bookings SET due_amount = 0 WHERE due_amount <> 0 AND (booking_status IN ('rejected','cancelled','expired')
    OR id IN (SELECT booking_id FROM booking_cancellations WHERE status = 'requested'))`).run();
};
