'use strict';
// v5.7 — staff e-mail verification. The Super Admin creates staff with a username + password and their Google (Gmail)
// address; a single-use link (24 h) is e-mailed from the venue's Gmail. Staff without a Gmail of their own can use the
// Super Admin's default Gmail: the link then goes there and the Super Admin confirms them.
// Verification records are kept (append-only history); a link works once.
module.exports = function staffEmailVerification(d) {
  d.exec(`
    ALTER TABLE staff ADD COLUMN email_verified_at INTEGER;
    ALTER TABLE staff ADD COLUMN email_verified_to TEXT;      -- address that confirmed it (own Gmail or the default one)
    CREATE TABLE staff_email_verifications (
      id          INTEGER PRIMARY KEY,
      staff_id    INTEGER NOT NULL REFERENCES staff(id),
      sent_to     TEXT NOT NULL,
      uses_default INTEGER NOT NULL DEFAULT 0,
      token_hash  TEXT NOT NULL UNIQUE,
      created_by  INTEGER REFERENCES staff(id),
      created_at  INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL,
      used_at     INTEGER,
      outbox_id   INTEGER
    );
    CREATE INDEX idx_staff_email_ver ON staff_email_verifications(staff_id);
    CREATE TRIGGER staff_email_ver_no_delete BEFORE DELETE ON staff_email_verifications
    BEGIN SELECT RAISE(ABORT, 'verification history is append-only'); END;
  `);
};
