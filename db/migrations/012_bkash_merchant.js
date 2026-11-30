'use strict';
// v5.2 — bKash merchant payments.
//  * Payment accounts get an account type (personal / merchant / agent) and a "Send Money accepted" switch.
//  * bKash becomes the owner's merchant account 01631607484 (only if the number is still the sample or empty),
//    with instructions to use "Payment" — Send Money is not accepted. Everything stays editable in Admin > Payment accounts.
//  * Received SMS remember what kind of transfer they were (payment / send_money / cash_in / unknown).
//  * payments can come from the bKash checkout API (source 'gateway', verified_via 'bkash_api'); every checkout attempt
//    is logged in gateway_checkouts. The API stays OFF until merchant keys are configured and a live test succeeds.
const SAMPLE_BKASH = '01700777007';
const MERCHANT_NO = '01631607484';

function rebuild(d, name, createSql, after) {
  const tmp = `${name}__v52`;
  d.exec(createSql.replace(new RegExp(`CREATE TABLE ${name}\\b`), `CREATE TABLE ${tmp}`));
  const newCols = d.prepare(`PRAGMA table_info(${tmp})`).all().map((c) => c.name);
  const oldCols = new Set(d.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));
  const cols = newCols.filter((c) => oldCols.has(c)).join(', ');
  d.exec(`INSERT INTO ${tmp}(${cols}) SELECT ${cols} FROM ${name}`);
  d.exec(`DROP TABLE ${name}`);
  d.exec(`ALTER TABLE ${tmp} RENAME TO ${name}`);
  d.exec(after);
}

module.exports = function bkashMerchant(d, now) {
  d.exec(`
    ALTER TABLE payment_methods ADD COLUMN account_type TEXT NOT NULL DEFAULT 'personal' CHECK (account_type IN ('personal','merchant','agent'));
    ALTER TABLE payment_methods ADD COLUMN accept_send_money INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE received_payments ADD COLUMN kind TEXT;
  `);
  const bk = d.prepare(`SELECT * FROM payment_methods WHERE code = 'bkash'`).get();
  if (bk) {
    const isSample = !bk.receiving_number || bk.receiving_number === SAMPLE_BKASH;
    d.prepare(`UPDATE payment_methods SET account_type = 'merchant', accept_send_money = 0, instructions_en = ?, instructions_bn = ?, updated_at = ? WHERE code = 'bkash'`).run(
      `Open the bKash app, tap "Payment" (not Send Money), enter the merchant number shown, the amount and your PIN. Then type the TrxID from bKash's confirmation SMS here. Send Money to this number is not accepted.`,
      `বিকাশ অ্যাপে "পেমেন্ট" (সেন্ড মানি নয়) বেছে নিন, দেখানো মার্চেন্ট নম্বর, টাকার পরিমাণ ও পিন দিন। তারপর বিকাশের কনফার্মেশন SMS থেকে TrxID এখানে লিখুন। এই নম্বরে সেন্ড মানি গ্রহণ করা হয় না।`,
      now);
    if (isSample) d.prepare(`UPDATE payment_methods SET receiving_number = ?, account_name = 'NEXUS 7 Arena (bKash Merchant)', enabled = 1, updated_at = ? WHERE code = 'bkash'`).run(MERCHANT_NO, now);
  }

  rebuild(d, 'payments', `CREATE TABLE payments (
    id                INTEGER PRIMARY KEY,
    booking_id        INTEGER REFERENCES bookings(id),
    recurring_id      INTEGER REFERENCES recurring_bookings(id),
    team_id           INTEGER REFERENCES tournament_teams(id),
    method            TEXT NOT NULL REFERENCES payment_methods(code),
    amount            INTEGER NOT NULL CHECK (amount > 0),
    trx_id            TEXT,
    sender_number     TEXT,
    status            TEXT NOT NULL CHECK (status IN ('pending_verification','verified','rejected')),
    source            TEXT NOT NULL CHECK (source IN ('customer','guest','staff','sms_auto','gateway')),
    submitted_by_type TEXT NOT NULL,
    submitted_by_id   INTEGER,
    submitted_at      INTEGER NOT NULL,
    decided_by        INTEGER REFERENCES staff(id),
    decided_at        INTEGER,
    decision_reason   TEXT,
    receipt_no        TEXT UNIQUE,
    verified_via      TEXT CHECK (verified_via IS NULL OR verified_via IN ('staff','staff_record','sms_auto','sms_manual','bkash_api')),
    matched_sms_id    INTEGER REFERENCES received_payments(id),
    review_status     TEXT CHECK (review_status IS NULL OR review_status = 'needs_review'),
    review_reason     TEXT,
    shift_id          INTEGER,
    gateway_ref       TEXT,
    CHECK ((booking_id IS NOT NULL) + (recurring_id IS NOT NULL) + (team_id IS NOT NULL) = 1)
  )`, `
    CREATE INDEX idx_payments_booking ON payments(booking_id);
    CREATE INDEX idx_payments_recurring ON payments(recurring_id);
    CREATE INDEX idx_payments_team ON payments(team_id);
    CREATE INDEX idx_payments_status ON payments(status);
    CREATE UNIQUE INDEX uq_payments_trx_live ON payments(trx_id) WHERE trx_id IS NOT NULL AND status <> 'rejected';
    CREATE UNIQUE INDEX uq_payments_matched_sms ON payments(matched_sms_id) WHERE matched_sms_id IS NOT NULL;
    CREATE UNIQUE INDEX uq_payments_gateway_ref ON payments(gateway_ref) WHERE gateway_ref IS NOT NULL;
    CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
    BEGIN SELECT RAISE(ABORT, 'payments are append-only'); END;
    CREATE TRIGGER payments_immutable_facts BEFORE UPDATE OF booking_id, recurring_id, team_id, method, amount, trx_id, sender_number, source, submitted_at, gateway_ref ON payments
    BEGIN SELECT RAISE(ABORT, 'payment facts are immutable'); END;
    CREATE TRIGGER payments_decide_once BEFORE UPDATE OF status ON payments
    WHEN OLD.status <> 'pending_verification'
    BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;
    CREATE TRIGGER payments_verification_frozen BEFORE UPDATE OF verified_via, matched_sms_id ON payments
    WHEN OLD.status <> 'pending_verification'
    BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;`);

  d.exec(`
    CREATE TABLE gateway_checkouts (
      id             INTEGER PRIMARY KEY,
      provider       TEXT NOT NULL CHECK (provider IN ('bkash')),
      mode           TEXT NOT NULL CHECK (mode IN ('sandbox','live','mock')),
      invoice        TEXT NOT NULL UNIQUE,
      booking_id     INTEGER NOT NULL REFERENCES bookings(id),
      amount         INTEGER NOT NULL CHECK (amount > 0),
      actor_type     TEXT NOT NULL,
      actor_id       INTEGER,
      gateway_ref    TEXT UNIQUE,                 -- bKash paymentID
      status         TEXT NOT NULL CHECK (status IN ('created','completed','cancelled','failed','error')),
      status_detail  TEXT,
      trx_id         TEXT,
      payer_number   TEXT,
      payment_id     INTEGER REFERENCES payments(id),
      created_at     INTEGER NOT NULL,
      updated_at     INTEGER NOT NULL
    );
    CREATE INDEX idx_gateway_booking ON gateway_checkouts(booking_id);
    CREATE TRIGGER gateway_checkouts_no_delete BEFORE DELETE ON gateway_checkouts
    BEGIN SELECT RAISE(ABORT, 'checkout history is append-only'); END;
    CREATE TRIGGER gateway_checkouts_final BEFORE UPDATE OF status ON gateway_checkouts
    WHEN OLD.status <> 'created'
    BEGIN SELECT RAISE(ABORT, 'checkout already finished'); END;
  `);
};
module.exports.rebuildsTables = true;
