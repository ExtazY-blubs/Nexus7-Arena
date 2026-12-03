'use strict';
// v8.3 Payment verification (Stage 2):
// - raw_trx_id (exactly as typed) + normalized_trx_id (trimmed, upper-case, inner spaces removed). The old trx_id column keeps
//   the normalised value as before (SMS auto-match and older reports read it).
// - contact_number "+8801XXXXXXXXX" (BD mobile, prefixes 013–019).
// - previous_payment_id: a resubmission after a rejection links back to the rejected attempt.
// - One mandatory screenshot per online submission, stored as a FILE in a private folder (never public), with
//   original / optimised SHA-256, size, mime and screenshot_expires_at = submitted_at + 30 days. A daily job deletes the
//   file and sets screenshot_deleted_at. The payment record and its TrxID are never deleted.
// - Active-only uniqueness: one live (pending / verified) payment per normalised TrxID; rejected ones may be resubmitted.
// - Server-side Idempotency-Key store, and a separate payments.reject permission.
// - v8.2 payment_proofs (BLOBs in the database) become legacy: they may only be purged after 30 days, never edited.
module.exports = function paymentVerification(d) {
  const cols = d.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
  const add = (c, t) => { if (!cols.includes(c)) d.prepare(`ALTER TABLE payments ADD COLUMN ${c} ${t}`).run(); };
  add('raw_trx_id', 'TEXT');
  add('normalized_trx_id', 'TEXT');
  add('contact_number', 'TEXT');
  add('previous_payment_id', 'INTEGER REFERENCES payments(id)');
  add('idempotency_key', 'TEXT');
  add('screenshot_path', 'TEXT');
  add('screenshot_mime', 'TEXT');
  add('screenshot_bytes', 'INTEGER');
  add('original_bytes', 'INTEGER');
  add('screenshot_width', 'INTEGER');
  add('screenshot_height', 'INTEGER');
  add('original_sha256', 'TEXT');
  add('optimized_sha256', 'TEXT');
  add('duplicate_screenshot_of', 'INTEGER');
  add('screenshot_expires_at', 'INTEGER');
  add('screenshot_deleted_at', 'INTEGER');
  add('screenshot_cleanup_attempts', 'INTEGER NOT NULL DEFAULT 0');
  add('screenshot_cleanup_error', 'TEXT');

  d.prepare(`UPDATE payments SET normalized_trx_id = UPPER(REPLACE(REPLACE(REPLACE(TRIM(trx_id), ' ', ''), char(9), ''), char(10), ''))
    WHERE trx_id IS NOT NULL AND normalized_trx_id IS NULL`).run();
  d.prepare('UPDATE payments SET raw_trx_id = trx_id WHERE trx_id IS NOT NULL AND raw_trx_id IS NULL').run();

  d.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_ntrx_active ON payments(normalized_trx_id)
      WHERE normalized_trx_id IS NOT NULL AND status IN ('pending_verification', 'verified');
    CREATE INDEX IF NOT EXISTS idx_payments_ntrx ON payments(normalized_trx_id);
    CREATE INDEX IF NOT EXISTS idx_payments_orig_sha ON payments(original_sha256);
    CREATE INDEX IF NOT EXISTS idx_payments_opt_sha ON payments(optimized_sha256);
    CREATE INDEX IF NOT EXISTS idx_payments_shot_expiry ON payments(screenshot_expires_at) WHERE screenshot_path IS NOT NULL AND screenshot_deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_payments_prev ON payments(previous_payment_id);

    -- submission facts are fixed once written (the screenshot may only go from present to deleted)
    DROP TRIGGER IF EXISTS payments_v83_facts;
    CREATE TRIGGER payments_v83_facts BEFORE UPDATE OF raw_trx_id, normalized_trx_id, contact_number, previous_payment_id, idempotency_key,
      original_sha256, optimized_sha256, original_bytes, screenshot_expires_at ON payments
      WHEN OLD.normalized_trx_id IS NOT NULL OR OLD.original_sha256 IS NOT NULL OR OLD.contact_number IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'payment submission facts are immutable'); END;
    DROP TRIGGER IF EXISTS payments_v83_shot_once;
    CREATE TRIGGER payments_v83_shot_once BEFORE UPDATE OF screenshot_deleted_at ON payments
      WHEN OLD.screenshot_deleted_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'screenshot already deleted'); END;

    CREATE TABLE IF NOT EXISTS payment_idempotency (
      key TEXT NOT NULL,
      scope TEXT NOT NULL,
      payment_id INTEGER REFERENCES payments(id),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (scope, key)
    );

    CREATE TABLE IF NOT EXISTS payment_cleanup_runs (
      id INTEGER PRIMARY KEY,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      deleted INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      detail TEXT
    );
  `);

  // legacy v8.2 proofs: append-only stays, except that the image bytes may be purged once (30-day rule)
  const pcols = d.prepare('PRAGMA table_info(payment_proofs)').all().map((c) => c.name);
  if (pcols.length && !pcols.includes('purged_at')) d.prepare('ALTER TABLE payment_proofs ADD COLUMN purged_at INTEGER').run();
  if (pcols.length) {
    d.exec(`
      DROP TRIGGER IF EXISTS payment_proofs_no_update;
      CREATE TRIGGER payment_proofs_no_update BEFORE UPDATE ON payment_proofs
        WHEN NOT (OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND length(NEW.data) = 0
          AND NEW.payment_id = OLD.payment_id AND NEW.mime = OLD.mime AND NEW.bytes = OLD.bytes AND NEW.created_at = OLD.created_at)
        BEGIN SELECT RAISE(ABORT, 'payment proofs are append-only'); END;
    `);
  }

  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'role_permissions'").get()) {
    d.prepare(`INSERT OR IGNORE INTO role_permissions(role, perm) SELECT role, 'payments.reject' FROM role_permissions WHERE perm = 'payments.verify'`).run();
  }
};
