'use strict';
// v7.0 — several slots in one request (any game, any day) + booking agents.
// A booking group ties the chosen slots together. Every slot is still a normal booking with its own reservation (so
// conflicts, payments and vouchers work as before). When a customer would have MORE THAN 3 slots on one day, the group
// needs a booking agent: the slots stay reserved while the customer calls, the agent records the advance and approves.
module.exports = function bookingGroupsAgents(d) {
  d.exec(`
  CREATE TABLE booking_groups (
    id              INTEGER PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,                     -- N7-GRP-YYYYMMDD-0001
    customer_id     INTEGER REFERENCES customers(id),
    guest_name      TEXT,
    guest_mobile    TEXT,
    needs_agent     INTEGER NOT NULL DEFAULT 0,
    agent_reason    TEXT,                                     -- e.g. "5 slots on Sat, 5 Dec"
    status          TEXT NOT NULL DEFAULT 'pending_agent' CHECK (status IN ('open','pending_agent','advance_confirmed','approved','rejected','cancelled','expired')),
    total_amount    INTEGER NOT NULL DEFAULT 0,
    advance_amount  INTEGER NOT NULL DEFAULT 0,
    hold_until      INTEGER,
    agent_staff_id  INTEGER REFERENCES staff(id),             -- agent shown to the customer when the request was made
    decided_by      INTEGER REFERENCES staff(id),
    decided_at      INTEGER,
    decision_reason TEXT,
    customer_note   TEXT,
    is_sample       INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    CHECK (customer_id IS NOT NULL OR (guest_name IS NOT NULL AND guest_mobile IS NOT NULL))
  );
  CREATE INDEX idx_groups_status ON booking_groups(status, id);
  CREATE INDEX idx_groups_customer ON booking_groups(customer_id);
  ALTER TABLE bookings ADD COLUMN group_id INTEGER REFERENCES booking_groups(id);
  CREATE INDEX idx_bookings_group ON bookings(group_id);

  ALTER TABLE staff ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0;        -- takes booking calls
  ALTER TABLE staff ADD COLUMN agent_phone TEXT;                            -- number customers call
  ALTER TABLE staff ADD COLUMN agent_available INTEGER NOT NULL DEFAULT 0;  -- the agent's own "online for calls" switch
  ALTER TABLE staff ADD COLUMN agent_last_shown INTEGER;                    -- fair rotation between online agents
  `);
};
