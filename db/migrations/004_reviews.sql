-- Section 11: real ratings and reviews.
-- One review per booking, only for completed bookings (enforced in src/reviews.js), never deleted.
CREATE TABLE reviews (
  id            INTEGER PRIMARY KEY,
  booking_id    INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  activity      TEXT NOT NULL,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment       TEXT CHECK (comment IS NULL OR length(comment) <= 600),
  status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
  status_reason TEXT,
  moderated_by  INTEGER REFERENCES staff(id),
  moderated_at  INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_reviews_status ON reviews(status, created_at);

CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews
BEGIN SELECT RAISE(ABORT, 'reviews are kept; hide them instead'); END;
CREATE TRIGGER reviews_content_frozen BEFORE UPDATE OF booking_id, customer_id, rating, comment, created_at ON reviews
BEGIN SELECT RAISE(ABORT, 'review content cannot be edited'); END;
