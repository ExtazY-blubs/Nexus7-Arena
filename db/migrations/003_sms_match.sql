-- Step 9: SMS auto-match.
-- received_payments is rebuilt (it was unused before step 9) with per-provider TrxID uniqueness,
-- a message hash for idempotency, and a status. Payments gain "how it was verified" columns.

-- ---------------------------------------------------------------- received_payments (rebuild)
CREATE TABLE received_payments_v2 (
  id                 INTEGER PRIMARY KEY,
  provider           TEXT CHECK (provider IS NULL OR provider IN ('bkash','nagad','rocket')),
  sender_id          TEXT NOT NULL,                 -- SMS sender header as received, e.g. "bKash"
  trx_id             TEXT,                          -- normalised upper-case; NULL if unparsed/ignored
  amount             INTEGER,                       -- whole taka; NULL if unparsed
  sender_number      TEXT,                          -- payer's number from the SMS, if present
  received_at        INTEGER NOT NULL,              -- time from the SMS (or forwarder/server time)
  raw_sms            TEXT NOT NULL,                 -- restricted: only roles with sms.raw can read it
  msg_hash           TEXT NOT NULL UNIQUE,          -- sha256(sender_id + text): the same SMS twice = one row
  status             TEXT NOT NULL CHECK (status IN ('unmatched','matched','needs_review','ignored')),
  status_reason      TEXT,
  matched_payment_id INTEGER REFERENCES payments(id),
  matched_by         TEXT,                          -- 'system:sms-match' or 'staff:<id>'
  matched_at         INTEGER,
  source_ip          TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
INSERT INTO received_payments_v2(id, provider, sender_id, trx_id, amount, sender_number, received_at, raw_sms, msg_hash, status, matched_payment_id, created_at, updated_at)
  SELECT id, lower(provider), provider, upper(trx_id), amount, sender_number, received_at, raw_text, 'legacy-' || id,
         CASE WHEN matched_payment_id IS NULL THEN 'unmatched' ELSE 'matched' END, matched_payment_id, created_at, created_at
  FROM received_payments;
DROP TABLE received_payments;
ALTER TABLE received_payments_v2 RENAME TO received_payments;

CREATE UNIQUE INDEX uq_received_provider_trx ON received_payments(provider, trx_id) WHERE trx_id IS NOT NULL;
CREATE UNIQUE INDEX uq_received_matched_payment ON received_payments(matched_payment_id) WHERE matched_payment_id IS NOT NULL;
CREATE INDEX idx_received_status ON received_payments(status, received_at);
CREATE INDEX idx_received_trx ON received_payments(trx_id);

-- Received SMS are evidence: never deleted, facts never edited, a match is final.
CREATE TRIGGER received_no_delete BEFORE DELETE ON received_payments
BEGIN SELECT RAISE(ABORT, 'received payments are append-only'); END;
CREATE TRIGGER received_immutable_facts BEFORE UPDATE OF provider, sender_id, trx_id, amount, sender_number, received_at, raw_sms, msg_hash ON received_payments
BEGIN SELECT RAISE(ABORT, 'received SMS facts are immutable'); END;
CREATE TRIGGER received_match_final BEFORE UPDATE OF status, matched_payment_id ON received_payments
WHEN OLD.status = 'matched'
BEGIN SELECT RAISE(ABORT, 'SMS already matched'); END;

-- ---------------------------------------------------------------- payments: how it was verified
ALTER TABLE payments ADD COLUMN verified_via TEXT CHECK (verified_via IS NULL OR verified_via IN ('staff','staff_record','sms_auto','sms_manual'));
ALTER TABLE payments ADD COLUMN matched_sms_id INTEGER REFERENCES received_payments(id);
ALTER TABLE payments ADD COLUMN review_status TEXT CHECK (review_status IS NULL OR review_status = 'needs_review');
ALTER TABLE payments ADD COLUMN review_reason TEXT;

UPDATE payments SET verified_via = CASE WHEN source = 'staff' THEN 'staff_record' ELSE 'staff' END WHERE status = 'verified';

-- One SMS can back at most one payment (database-level guarantee, on top of the transaction).
CREATE UNIQUE INDEX uq_payments_matched_sms ON payments(matched_sms_id) WHERE matched_sms_id IS NOT NULL;

-- Once decided, the verification method and SMS link are frozen like the decision itself.
CREATE TRIGGER payments_verification_frozen BEFORE UPDATE OF verified_via, matched_sms_id ON payments
WHEN OLD.status <> 'pending_verification'
BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;
