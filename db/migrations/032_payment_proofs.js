'use strict';
// v8.2: optional payment screenshot next to the TrxID. Evidence for staff only — it never verifies a payment by itself.
// Stored inside the database (private, included in backups), append-only like payments.
module.exports = function paymentProofs(d) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS payment_proofs (
      id INTEGER PRIMARY KEY,
      payment_id INTEGER NOT NULL REFERENCES payments(id),
      mime TEXT NOT NULL,
      width INTEGER, height INTEGER, bytes INTEGER NOT NULL,
      data BLOB NOT NULL,
      uploaded_by_type TEXT NOT NULL,
      uploaded_by_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payment_proofs_payment ON payment_proofs(payment_id);
    CREATE TRIGGER IF NOT EXISTS payment_proofs_no_delete BEFORE DELETE ON payment_proofs
      BEGIN SELECT RAISE(ABORT, 'payment proofs are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS payment_proofs_no_update BEFORE UPDATE ON payment_proofs
      BEGIN SELECT RAISE(ABORT, 'payment proofs are append-only'); END;
  `);
};
