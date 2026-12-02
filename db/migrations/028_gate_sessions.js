'use strict';
// v7.3 gate check-in + game sessions. Check-in starts the session on server time; it ends at the booked end time
// (plus any staff extension). Session history is append-only (session_events) and every action is in the audit log.
module.exports = function gateSessions(d) {
  d.exec(`
  ALTER TABLE bookings ADD COLUMN checked_in_at INTEGER;
  ALTER TABLE bookings ADD COLUMN checked_in_by INTEGER REFERENCES staff(id);
  ALTER TABLE bookings ADD COLUMN session_status TEXT CHECK (session_status IN ('running','completed','terminated'));
  ALTER TABLE bookings ADD COLUMN session_started_at INTEGER;
  ALTER TABLE bookings ADD COLUMN session_ends_at INTEGER;
  ALTER TABLE bookings ADD COLUMN session_ended_at INTEGER;
  CREATE INDEX idx_bookings_session ON bookings(session_status, session_ends_at);
  CREATE TABLE session_events (
    id         INTEGER PRIMARY KEY,
    booking_id INTEGER NOT NULL REFERENCES bookings(id),
    kind       TEXT NOT NULL CHECK (kind IN ('start','extend','terminate','complete')),
    minutes    INTEGER,
    ends_at    INTEGER,
    staff_id   INTEGER REFERENCES staff(id),
    facility   TEXT,
    reason     TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_session_events_booking ON session_events(booking_id, id);
  CREATE TRIGGER session_events_no_update BEFORE UPDATE ON session_events BEGIN SELECT RAISE(ABORT, 'session history is append-only'); END;
  CREATE TRIGGER session_events_no_delete BEFORE DELETE ON session_events BEGIN SELECT RAISE(ABORT, 'session history is append-only'); END;
  `);
};
