-- Nexus7 initial schema
-- Conventions:
--   * All money is INTEGER taka (BDT). Never floats.
--   * All timestamps are INTEGER Unix seconds (UTC). Business time is Asia/Dhaka (UTC+6, no DST).
--   * Reservation intervals are start-inclusive / end-exclusive: [start_at, end_at).

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- settings
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,           -- JSON-encoded value
  updated_at INTEGER NOT NULL,
  updated_by INTEGER
);

CREATE TABLE sequences (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

-- ---------------------------------------------------------------- people
CREATE TABLE customers (
  id            INTEGER PRIMARY KEY,
  customer_code TEXT NOT NULL UNIQUE,          -- NX7-CUS-000001
  full_name     TEXT NOT NULL,
  mobile        TEXT NOT NULL UNIQUE,          -- normalised 01XXXXXXXXX
  email         TEXT UNIQUE,
  password_hash TEXT,                          -- NULL for walk-in customers created by staff
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')),
  language      TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','bn')),
  created_at    INTEGER NOT NULL,
  created_by_staff INTEGER
);

CREATE TABLE staff (
  id            INTEGER PRIMARY KEY,
  full_name     TEXT NOT NULL,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT UNIQUE,
  mobile        TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('super_admin','admin','manager','accountant','staff','viewer')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  joined_at     INTEGER,
  last_login_at INTEGER,
  created_at    INTEGER NOT NULL
);

-- Salary data lives in its own table so it can be restricted independently.
CREATE TABLE staff_salaries (
  id         INTEGER PRIMARY KEY,
  staff_id   INTEGER NOT NULL REFERENCES staff(id),
  amount     INTEGER NOT NULL CHECK (amount >= 0),
  effective_from TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by INTEGER REFERENCES staff(id)
);

CREATE TABLE sessions (
  id_hash      TEXT PRIMARY KEY,            -- sha256 of the cookie token
  subject_type TEXT NOT NULL CHECK (subject_type IN ('customer','staff','guest')),
  subject_id   INTEGER,                     -- customer.id / staff.id; NULL for guest
  data         TEXT NOT NULL DEFAULT '{}',  -- JSON (guest: {"bookings":[ids]})
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX idx_sessions_subject ON sessions(subject_type, subject_id);

CREATE TABLE login_events (
  id           INTEGER PRIMARY KEY,
  subject_type TEXT NOT NULL,
  identifier   TEXT NOT NULL,
  success      INTEGER NOT NULL,
  ip           TEXT,
  created_at   INTEGER NOT NULL
);

-- Persistent counters for rate limiting sensitive endpoints (guest tracking, login).
CREATE TABLE rate_limits (
  bucket      TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- ---------------------------------------------------------------- facility
CREATE TABLE resources (
  id        INTEGER PRIMARY KEY,
  code      TEXT NOT NULL UNIQUE,            -- turf, turf_half_a, pool_table_1, swimming_pool
  name_en   TEXT NOT NULL,
  name_bn   TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('turf','turf_half','pool_table','swimming_pool')),
  parent_id INTEGER REFERENCES resources(id),
  capacity  INTEGER NOT NULL DEFAULT 1 CHECK (capacity >= 1),
  bookable  INTEGER NOT NULL DEFAULT 1,      -- 0 for grouping records like the full turf
  active    INTEGER NOT NULL DEFAULT 1,
  sort      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE activities (
  code          TEXT PRIMARY KEY,            -- football, cricket, mini_bar_football, pool_8ball, swimming
  name_en       TEXT NOT NULL,
  name_bn       TEXT NOT NULL,
  unit_mode     TEXT NOT NULL CHECK (unit_mode IN ('full_turf','one_unit','capacity')),
  unit_kind     TEXT NOT NULL,               -- resource kind the activity draws from
  players_min   INTEGER,
  players_max   INTEGER,
  open_minute   INTEGER NOT NULL,            -- minutes after local midnight
  close_minute  INTEGER NOT NULL,            -- may exceed 1440 (past midnight)
  slot_minutes  INTEGER NOT NULL DEFAULT 60,
  min_minutes   INTEGER NOT NULL DEFAULT 60,
  max_minutes   INTEGER NOT NULL DEFAULT 240,
  field_info_en TEXT,
  field_info_bn TEXT,
  description_en TEXT,
  description_bn TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- pricing
CREATE TABLE pricing_rules (
  id            INTEGER PRIMARY KEY,
  activity      TEXT NOT NULL REFERENCES activities(code),
  unit_id       INTEGER REFERENCES resources(id),   -- optional unit scope
  label         TEXT NOT NULL CHECK (label IN ('normal','peak','holiday','offer')),
  rate_per_hour INTEGER NOT NULL CHECK (rate_per_hour >= 0),
  start_minute  INTEGER NOT NULL DEFAULT 0,         -- window within the local day; start>end wraps midnight
  end_minute    INTEGER NOT NULL DEFAULT 1440,
  days_mask     INTEGER NOT NULL DEFAULT 127,       -- bit0=Sunday ... bit6=Saturday
  holiday_only  INTEGER NOT NULL DEFAULT 0,
  valid_from    TEXT,                               -- YYYY-MM-DD (inclusive), optional
  valid_to      TEXT,                               -- YYYY-MM-DD (inclusive), optional
  priority      INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_pricing_activity ON pricing_rules(activity, active);

CREATE TABLE holidays (
  date    TEXT PRIMARY KEY,          -- YYYY-MM-DD local
  name_en TEXT NOT NULL,
  name_bn TEXT
);

-- ---------------------------------------------------------------- bookings
CREATE TABLE bookings (
  id               INTEGER PRIMARY KEY,
  reference        TEXT NOT NULL UNIQUE,            -- NX7-YYYYMMDD-000125-XXXXXX
  customer_id      INTEGER REFERENCES customers(id),
  guest_name       TEXT,
  guest_mobile     TEXT,
  guest_email      TEXT,
  guest_pin_hash   TEXT,                            -- tracking PIN for guests (bcrypt)
  activity         TEXT NOT NULL REFERENCES activities(code),
  booking_date     TEXT NOT NULL,                   -- local business date YYYY-MM-DD
  start_at         INTEGER NOT NULL,
  end_at           INTEGER NOT NULL,
  players          INTEGER,
  quantity         INTEGER NOT NULL DEFAULT 1,      -- swimmers for capacity activities
  unit_labels      TEXT NOT NULL DEFAULT '',        -- e.g. "Half B" (display copy of reserved units)
  price_snapshot   TEXT NOT NULL,                   -- JSON
  total_amount     INTEGER NOT NULL CHECK (total_amount >= 0),
  discount_amount  INTEGER NOT NULL DEFAULT 0,
  advance_amount   INTEGER NOT NULL CHECK (advance_amount >= 0),
  paid_amount      INTEGER NOT NULL DEFAULT 0,      -- verified payments minus refunds (derived)
  due_amount       INTEGER NOT NULL,                -- derived
  booking_status   TEXT NOT NULL CHECK (booking_status IN ('pending','on_hold','approved','rejected','cancelled','completed','expired')),
  payment_status   TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','pending_verification','partially_paid','paid','rejected','partially_refunded','refunded')),
  source           TEXT NOT NULL CHECK (source IN ('online','guest','admin','phone','walk_in','recurring','tournament')),
  status_reason    TEXT,
  hold_expires_at  INTEGER,                         -- unpaid pending bookings expire after this
  customer_note    TEXT,
  internal_note    TEXT,                            -- staff only
  created_by_staff INTEGER REFERENCES staff(id),
  approved_by      INTEGER REFERENCES staff(id),
  approved_at      INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (end_at > start_at),
  CHECK (customer_id IS NOT NULL OR (guest_name IS NOT NULL AND guest_mobile IS NOT NULL))
);
CREATE INDEX idx_bookings_customer ON bookings(customer_id);
CREATE INDEX idx_bookings_date ON bookings(booking_date);
CREATE INDEX idx_bookings_status ON bookings(booking_status);

-- ---------------------------------------------------------------- reservations (single conflict mechanism)
CREATE TABLE reservations (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('booking','maintenance','tournament_match','closure')),
  booking_id  INTEGER REFERENCES bookings(id),
  activity    TEXT,
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  note        TEXT,
  created_by  INTEGER REFERENCES staff(id),
  created_at  INTEGER NOT NULL,
  released_at INTEGER,
  CHECK (end_at > start_at)
);
CREATE INDEX idx_reservations_booking ON reservations(booking_id);

CREATE TABLE reservation_units (
  id             INTEGER PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  unit_id        INTEGER NOT NULL REFERENCES resources(id),
  start_at       INTEGER NOT NULL,
  end_at         INTEGER NOT NULL,
  quantity       INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  active         INTEGER NOT NULL DEFAULT 1,
  CHECK (end_at > start_at)
);
CREATE INDEX idx_ru_unit_time ON reservation_units(unit_id, active, start_at, end_at);

-- ---------------------------------------------------------------- payments (append-only)
CREATE TABLE payment_methods (
  code             TEXT PRIMARY KEY,               -- cash, bkash, nagad, rocket, bank
  name_en          TEXT NOT NULL,
  name_bn          TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 0,
  receiving_number TEXT,                           -- wallet number / bank account
  account_name     TEXT,
  instructions_en  TEXT,
  instructions_bn  TEXT,
  min_amount       INTEGER NOT NULL DEFAULT 1,
  max_amount       INTEGER,
  recommended      INTEGER NOT NULL DEFAULT 0,
  needs_trx_id     INTEGER NOT NULL DEFAULT 1,
  sort             INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER
);

CREATE TABLE payments (
  id                INTEGER PRIMARY KEY,
  booking_id        INTEGER NOT NULL REFERENCES bookings(id),
  method            TEXT NOT NULL REFERENCES payment_methods(code),
  amount            INTEGER NOT NULL CHECK (amount > 0),
  trx_id            TEXT,                          -- normalised upper-case
  sender_number     TEXT,
  status            TEXT NOT NULL CHECK (status IN ('pending_verification','verified','rejected')),
  source            TEXT NOT NULL CHECK (source IN ('customer','guest','staff','sms_auto')),
  submitted_by_type TEXT NOT NULL,
  submitted_by_id   INTEGER,
  submitted_at      INTEGER NOT NULL,
  decided_by        INTEGER REFERENCES staff(id),
  decided_at        INTEGER,
  decision_reason   TEXT,
  receipt_no        TEXT UNIQUE
);
CREATE INDEX idx_payments_booking ON payments(booking_id);
CREATE INDEX idx_payments_status ON payments(status);
-- A TrxID can only back one live (pending or verified) payment, across all methods.
CREATE UNIQUE INDEX uq_payments_trx_live ON payments(trx_id) WHERE trx_id IS NOT NULL AND status <> 'rejected';

-- Payments are append-only: core facts never change, decisions are made once, rows are never deleted.
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are append-only'); END;

CREATE TRIGGER payments_immutable_facts BEFORE UPDATE OF booking_id, method, amount, trx_id, sender_number, source, submitted_at ON payments
BEGIN SELECT RAISE(ABORT, 'payment facts are immutable'); END;

CREATE TRIGGER payments_decide_once BEFORE UPDATE OF status ON payments
WHEN OLD.status <> 'pending_verification'
BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;

-- Messages received from the business phone (SMS auto-match, step 9). trx_id UNIQUE.
CREATE TABLE received_payments (
  id            INTEGER PRIMARY KEY,
  provider      TEXT NOT NULL,
  trx_id        TEXT NOT NULL UNIQUE,
  amount        INTEGER NOT NULL,
  sender_number TEXT,
  received_at   INTEGER NOT NULL,
  raw_text      TEXT NOT NULL,
  matched_payment_id INTEGER REFERENCES payments(id),
  created_at    INTEGER NOT NULL
);

CREATE TABLE refunds (
  id           INTEGER PRIMARY KEY,
  booking_id   INTEGER NOT NULL REFERENCES bookings(id),
  payment_id   INTEGER REFERENCES payments(id),
  amount       INTEGER NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('requested','approved','paid','rejected')),
  requested_by INTEGER REFERENCES staff(id),
  approved_by  INTEGER REFERENCES staff(id),
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER
);
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds
BEGIN SELECT RAISE(ABORT, 'refunds are append-only'); END;

-- ---------------------------------------------------------------- vouchers
CREATE TABLE vouchers (
  id          INTEGER PRIMARY KEY,
  voucher_no  TEXT NOT NULL UNIQUE,                -- NX7-VCH-000001
  booking_id  INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  qr_token    TEXT NOT NULL UNIQUE,                -- random, carries no data
  status      TEXT NOT NULL CHECK (status IN ('draft','generated','approved','cancelled','used','expired')),
  issued_by   INTEGER REFERENCES staff(id),
  issued_at   INTEGER NOT NULL,
  used_at     INTEGER,
  used_by     INTEGER REFERENCES staff(id),
  updated_at  INTEGER NOT NULL
);

-- ---------------------------------------------------------------- notifications
CREATE TABLE notifications (
  id             INTEGER PRIMARY KEY,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('customer','staff','staff_all')),
  recipient_id   INTEGER,
  event          TEXT NOT NULL,
  title_en       TEXT NOT NULL,
  title_bn       TEXT NOT NULL,
  body_en        TEXT,
  body_bn        TEXT,
  link           TEXT,
  booking_id     INTEGER REFERENCES bookings(id),
  channel        TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','email','sms','whatsapp')),
  delivery_status TEXT NOT NULL DEFAULT 'delivered' CHECK (delivery_status IN ('queued','sent','delivered','failed','not_configured')),
  read_at        INTEGER,
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_notifications_recipient ON notifications(recipient_type, recipient_id, read_at);

CREATE TABLE staff_notification_reads (
  notification_id INTEGER NOT NULL REFERENCES notifications(id),
  staff_id        INTEGER NOT NULL REFERENCES staff(id),
  read_at         INTEGER NOT NULL,
  PRIMARY KEY (notification_id, staff_id)
);

-- ---------------------------------------------------------------- audit (append-only)
CREATE TABLE audit_logs (
  id         INTEGER PRIMARY KEY,
  actor_type TEXT NOT NULL,               -- staff, customer, guest, system
  actor_id   INTEGER,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  old_values TEXT,
  new_values TEXT,
  reason     TEXT,
  ip         TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_logs(entity, entity_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
