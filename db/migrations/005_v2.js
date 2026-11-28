'use strict';
// v2 (Complete Blueprint): facility model, roles & permissions, IDs, recurring bookings, community, tournaments,
// discounts & loyalty, additional items (POS / inventory / purchases / shifts), finance, OTP, media, brand.
//
// Some CHECK constraints must change, which SQLite can only do by rebuilding the table. Foreign keys are
// switched off for this migration (scripts/migrate.js) and checked with foreign_key_check before commit;
// rows keep their ids, so every child row still points at the same parent.

function rebuild(d, name, createSql, { map = {}, after = '' } = {}) {
  const tmp = `${name}__v2`;
  d.exec(createSql.replace(new RegExp(`CREATE TABLE ${name}\\b`), `CREATE TABLE ${tmp}`));
  const newCols = d.prepare(`PRAGMA table_info(${tmp})`).all().map((c) => c.name);
  const oldCols = new Set(d.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));
  const cols = newCols.filter((c) => oldCols.has(c) || map[c]);
  const sel = cols.map((c) => map[c] || c).join(', ');
  d.exec(`INSERT INTO ${tmp}(${cols.join(', ')}) SELECT ${sel} FROM ${name}`);
  d.exec(`DROP TABLE ${name}`);
  d.exec(`ALTER TABLE ${tmp} RENAME TO ${name}`);
  if (after) d.exec(after);
}

module.exports = function v2(d, now) {

  // ------------------------------------------------------------ roles & permissions (editable by Super Admin)
  d.exec(`
  CREATE TABLE roles (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT,
    system      INTEGER NOT NULL DEFAULT 0,   -- built-in roles cannot be deleted
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE role_permissions (
    role TEXT NOT NULL REFERENCES roles(code),
    perm TEXT NOT NULL,
    PRIMARY KEY (role, perm)
  );`);

  // ------------------------------------------------------------ staff (role no longer a fixed list) + 2FA
  rebuild(d, 'staff', `CREATE TABLE staff (
    id            INTEGER PRIMARY KEY,
    full_name     TEXT NOT NULL,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT UNIQUE,
    mobile        TEXT,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    joined_at     INTEGER,
    last_login_at INTEGER,
    totp_secret   TEXT,
    totp_enabled  INTEGER NOT NULL DEFAULT 0,
    is_sample     INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
  )`, { map: { role: "CASE role WHEN 'staff' THEN 'booking_staff' ELSE role END" } });

  d.exec(`
  CREATE TABLE staff_invites (
    id         INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    full_name  TEXT NOT NULL,
    email      TEXT,
    role       TEXT NOT NULL,
    created_by INTEGER REFERENCES staff(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER,
    used_by    INTEGER REFERENCES staff(id)
  );
  CREATE TABLE password_resets (
    id           INTEGER PRIMARY KEY,
    token_hash   TEXT NOT NULL UNIQUE,
    subject_type TEXT NOT NULL CHECK (subject_type IN ('customer','staff')),
    subject_id   INTEGER NOT NULL,
    created_by   TEXT,                    -- 'self' | 'staff:<id>'
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    used_at      INTEGER
  );
  -- One-time codes (mobile/email verification, guest booking, guest tracking, password reset).
  CREATE TABLE otp_codes (
    id          INTEGER PRIMARY KEY,
    purpose     TEXT NOT NULL,
    target      TEXT NOT NULL,            -- normalised mobile or email
    code_hash   TEXT NOT NULL,
    attempts    INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    consumed_at INTEGER,
    ip          TEXT
  );
  CREATE INDEX idx_otp_target ON otp_codes(target, purpose, created_at);
  -- Every message the system wanted to send. With no provider connected it stays 'not_configured'.
  CREATE TABLE outbox_messages (
    id          INTEGER PRIMARY KEY,
    channel     TEXT NOT NULL CHECK (channel IN ('sms','email','whatsapp')),
    recipient   TEXT NOT NULL,
    subject     TEXT,
    body        TEXT NOT NULL,
    purpose     TEXT,
    status      TEXT NOT NULL CHECK (status IN ('queued','sent','failed','not_configured')),
    error       TEXT,
    sensitive   INTEGER NOT NULL DEFAULT 0, -- OTP/reset bodies are masked for everyone except Super Admin
    created_at  INTEGER NOT NULL,
    sent_at     INTEGER
  );
  CREATE INDEX idx_outbox_created ON outbox_messages(created_at);
  `);

  // ------------------------------------------------------------ customers: profile & verification
  for (const sql of [
    'ALTER TABLE customers ADD COLUMN photo TEXT',
    'ALTER TABLE customers ADD COLUMN email_verified_at INTEGER',
    'ALTER TABLE customers ADD COLUMN mobile_verified_at INTEGER',
    'ALTER TABLE customers ADD COLUMN block_reason TEXT',
    'ALTER TABLE customers ADD COLUMN staff_note TEXT',
    'ALTER TABLE customers ADD COLUMN last_login_at INTEGER',
    'ALTER TABLE customers ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0',
  ]) d.exec(sql);

  // ------------------------------------------------------------ facility model (Blueprint §2–4)
  rebuild(d, 'resources', `CREATE TABLE resources (
    id        INTEGER PRIMARY KEY,
    code      TEXT NOT NULL UNIQUE,
    name_en   TEXT NOT NULL,
    name_bn   TEXT NOT NULL,
    kind      TEXT NOT NULL,
    parent_id INTEGER REFERENCES resources(id),
    capacity  INTEGER NOT NULL DEFAULT 1 CHECK (capacity >= 1),
    bookable  INTEGER NOT NULL DEFAULT 1,
    active    INTEGER NOT NULL DEFAULT 1,
    sort      INTEGER NOT NULL DEFAULT 0
  )`);
  const setRes = d.prepare('UPDATE resources SET name_en = ?, name_bn = ? WHERE code = ?');
  setRes.run('Shared Turf', 'শেয়ার্ড টার্ফ', 'turf');
  setRes.run('Mini Bar 01', 'মিনি বার ০১', 'turf_half_a');
  setRes.run('Mini Bar 02', 'মিনি বার ০২', 'turf_half_b');
  setRes.run('Board 01', 'বোর্ড ০১', 'pool_table_1');
  setRes.run('Board 02', 'বোর্ড ০২', 'pool_table_2');
  setRes.run('Swimming Pool', 'সুইমিং পুল', 'swimming_pool');
  d.prepare(`INSERT INTO resources(code, name_en, name_bn, kind, parent_id, capacity, bookable, active, sort)
    VALUES ('badminton_court_1', 'Court 01', 'কোর্ট ০১', 'badminton_court', NULL, 1, 1, 1, 15)`).run();

  for (const sql of [
    'ALTER TABLE activities ADD COLUMN features_en TEXT',
    'ALTER TABLE activities ADD COLUMN features_bn TEXT',
    'ALTER TABLE activities ADD COLUMN rules_en TEXT',
    'ALTER TABLE activities ADD COLUMN rules_bn TEXT',
    'ALTER TABLE activities ADD COLUMN booking_mode TEXT NOT NULL DEFAULT \'both\'', // both | individual | group (swimming)
    'ALTER TABLE activities ADD COLUMN closed_reason TEXT',
    'ALTER TABLE activities ADD COLUMN icon TEXT',
  ]) d.exec(sql);
  // Operating hours 06:00 – 03:00 next day (21 hours); minutes after local midnight of the business date.
  d.prepare('UPDATE activities SET open_minute = 360, close_minute = 1620').run();
  const upd = d.prepare('UPDATE activities SET name_en = ?, name_bn = ?, description_en = ?, description_bn = ?, features_en = ?, features_bn = ?, rules_en = ?, rules_bn = ?, active = ?, sort = ?, icon = ? WHERE code = ?');
  upd.run('Football', 'ফুটবল', 'Full shared turf with football lines and goals. Normal and peak hour pricing.', 'ফুটবল লাইন ও গোলপোস্টসহ পুরো শেয়ার্ড টার্ফ। নরমাল ও পিক আওয়ার মূল্য।',
    'Floodlights · Goals · Changing room · Drinking water', 'ফ্লাডলাইট · গোলপোস্ট · চেঞ্জিং রুম · খাবার পানি',
    'Uses the whole shared turf. Cricket and Mini Bar cannot run at the same time.', 'পুরো শেয়ার্ড টার্ফ ব্যবহার করে। একই সময়ে ক্রিকেট ও মিনি বার চলবে না।', 1, 1, 'football', 'football');
  upd.run('Cricket', 'ক্রিকেট', 'The same shared turf with a cricket pitch strip. Normal and peak hour pricing.', 'ক্রিকেট পিচসহ একই শেয়ার্ড টার্ফ। নরমাল ও পিক আওয়ার মূল্য।',
    'Floodlights · Pitch strip · Stumps provided', 'ফ্লাডলাইট · পিচ স্ট্রিপ · স্টাম্প সরবরাহ',
    'Uses the whole shared turf. Football and Mini Bar cannot run at the same time.', 'পুরো শেয়ার্ড টার্ফ ব্যবহার করে। একই সময়ে ফুটবল ও মিনি বার চলবে না।', 1, 2, 'cricket', 'cricket');
  upd.run('Mini Bar Football', 'মিনি বার ফুটবল', 'Small-goal games on half of the turf. Two Mini Bar games (Mini Bar 01 and 02) can run at once.', 'টার্ফের অর্ধেকে ছোট গোলবারের খেলা। একসাথে দুটি মিনি বার (০১ ও ০২) চলতে পারে।',
    'Small goals · Divider net · Floodlights', 'ছোট গোলবার · ডিভাইডার নেট · ফ্লাডলাইট',
    'Not available while Football or Cricket uses the full turf. Both Mini Bars booked = no new Mini Bar booking.', 'ফুটবল বা ক্রিকেট চলাকালে বন্ধ। দুটি মিনি বার বুকড থাকলে নতুন মিনি বার বুকিং বন্ধ।', 1, 3, 'minibar', 'mini_bar_football');
  upd.run('8-Ball Pool', '৮-বল পুল', 'Two separate pool boards (Board 01 and Board 02). Both can be booked at the same time.', 'দুটি আলাদা পুল বোর্ড (বোর্ড ০১ ও ০২)। একই সময়ে দুটিই বুক করা যাবে।',
    'Cues and balls provided · Seating', 'কিউ ও বল সরবরাহ · বসার জায়গা', 'One board per booking.', 'প্রতি বুকিংয়ে একটি বোর্ড।', 1, 6, 'pool', 'pool_8ball');
  upd.run('Swimming Pool', 'সুইমিং পুল', 'Open to everyone, no account needed. Book a session; the pool takes a limited number of swimmers per slot.', 'সবার জন্য উন্মুক্ত, অ্যাকাউন্ট বাধ্যতামূলক নয়। সেশন বুক করুন; প্রতি স্লটে নির্দিষ্ট সংখ্যক সাঁতারু।',
    'Changing rooms · Lifeguard on duty · Lockers', 'চেঞ্জিং রুম · লাইফগার্ড · লকার', 'Booking follows pool capacity. Group or individual booking.', 'পুলের ধারণক্ষমতা অনুযায়ী বুকিং। গ্রুপ বা একক বুকিং।', 1, 4, 'swim', 'swimming');
  d.prepare(`INSERT INTO activities(code, name_en, name_bn, unit_mode, unit_kind, open_minute, close_minute, slot_minutes, min_minutes, max_minutes,
      description_en, description_bn, features_en, features_bn, rules_en, rules_bn, active, sort, icon)
    VALUES ('badminton', 'Badminton', 'ব্যাডমিন্টন', 'one_unit', 'badminton_court', 360, 1620, 60, 60, 180,
      'One indoor badminton court. One booking per court at a time.', 'একটি ব্যাডমিন্টন কোর্ট। একই সময়ে একটি বুকিং।',
      'Court lighting · Net · Shuttles on request', 'কোর্ট লাইট · নেট · চাহিদামতো শাটল', 'One booking per court per slot.', 'প্রতি স্লটে একটি বুকিং।', 1, 5, 'badminton')`).run();
  // Swimming: per-person by default (open to all; capacity decides). Capacity placeholder 30 until the owner decides.
  d.prepare(`UPDATE resources SET capacity = 30 WHERE code = 'swimming_pool'`).run();

  rebuild(d, 'pricing_rules', `CREATE TABLE pricing_rules (
    id            INTEGER PRIMARY KEY,
    activity      TEXT NOT NULL REFERENCES activities(code),
    unit_id       INTEGER REFERENCES resources(id),
    label         TEXT NOT NULL CHECK (label IN ('normal','peak','weekend','holiday','event','custom','offer')),
    name          TEXT,
    rate_per_hour INTEGER NOT NULL CHECK (rate_per_hour >= 0),
    start_minute  INTEGER NOT NULL DEFAULT 0,
    end_minute    INTEGER NOT NULL DEFAULT 1440,
    days_mask     INTEGER NOT NULL DEFAULT 127,
    holiday_only  INTEGER NOT NULL DEFAULT 0,
    valid_from    TEXT,
    valid_to      TEXT,
    priority      INTEGER NOT NULL DEFAULT 0,
    active        INTEGER NOT NULL DEFAULT 1,
    is_sample     INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  )`, { after: 'CREATE INDEX idx_pricing_activity ON pricing_rules(activity, active);' });

  d.exec(`ALTER TABLE holidays ADD COLUMN kind TEXT NOT NULL DEFAULT 'holiday';`); // holiday | event | closed

  // ------------------------------------------------------------ recurring series (each occurrence is a normal booking)
  d.exec(`
  CREATE TABLE recurring_bookings (
    id             INTEGER PRIMARY KEY,
    code           TEXT NOT NULL UNIQUE,            -- N7-REC-YYYYMMDD-XXXX
    customer_id    INTEGER NOT NULL REFERENCES customers(id),
    activity       TEXT NOT NULL REFERENCES activities(code),
    unit_code      TEXT,
    pattern        TEXT NOT NULL CHECK (pattern IN ('daily','weekly','every_15_days','monthly','custom')),
    weekdays_mask  INTEGER,
    custom_dates   TEXT,                            -- JSON array for 'custom'
    start_date     TEXT NOT NULL,
    end_date       TEXT NOT NULL,
    start_minute   INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL,
    occurrences    INTEGER NOT NULL,
    skipped_dates  TEXT,                            -- JSON: dates not created (conflicts) with reason
    total_amount   INTEGER NOT NULL,
    advance_amount INTEGER NOT NULL,                -- minimum advance (>= price of 3 slots) or admin override
    paid_amount    INTEGER NOT NULL DEFAULT 0,
    status         TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled','completed')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    status_reason  TEXT,
    change_request TEXT,                            -- customer's schedule change request (admin decides)
    note           TEXT,
    approved_by    INTEGER REFERENCES staff(id),
    approved_at    INTEGER,
    is_sample      INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX idx_recurring_customer ON recurring_bookings(customer_id);
  `);

  // ------------------------------------------------------------ bookings: No Show, recurring link, discounts, loyalty
  rebuild(d, 'bookings', `CREATE TABLE bookings (
    id               INTEGER PRIMARY KEY,
    reference        TEXT NOT NULL UNIQUE,
    customer_id      INTEGER REFERENCES customers(id),
    guest_name       TEXT,
    guest_mobile     TEXT,
    guest_email      TEXT,
    guest_pin_hash   TEXT,
    guest_verified   INTEGER NOT NULL DEFAULT 0,
    activity         TEXT NOT NULL REFERENCES activities(code),
    booking_date     TEXT NOT NULL,
    start_at         INTEGER NOT NULL,
    end_at           INTEGER NOT NULL,
    players          INTEGER,
    quantity         INTEGER NOT NULL DEFAULT 1,
    unit_labels      TEXT NOT NULL DEFAULT '',
    price_snapshot   TEXT NOT NULL,
    total_amount     INTEGER NOT NULL CHECK (total_amount >= 0),
    discount_amount  INTEGER NOT NULL DEFAULT 0,
    coupon_code      TEXT,
    loyalty_points_used INTEGER NOT NULL DEFAULT 0,
    loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
    advance_amount   INTEGER NOT NULL CHECK (advance_amount >= 0),
    paid_amount      INTEGER NOT NULL DEFAULT 0,
    due_amount       INTEGER NOT NULL,
    booking_status   TEXT NOT NULL CHECK (booking_status IN ('pending','on_hold','approved','rejected','cancelled','completed','expired','no_show')),
    payment_status   TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','pending_verification','partially_paid','paid','rejected','partially_refunded','refunded','covered_by_series')),
    source           TEXT NOT NULL CHECK (source IN ('online','guest','admin','phone','walk_in','recurring','tournament')),
    recurring_id     INTEGER REFERENCES recurring_bookings(id),
    status_reason    TEXT,
    hold_expires_at  INTEGER,
    customer_note    TEXT,
    internal_note    TEXT,
    reminder_sent_at INTEGER,
    thanks_sent_at   INTEGER,
    created_by_staff INTEGER REFERENCES staff(id),
    approved_by      INTEGER REFERENCES staff(id),
    approved_at      INTEGER,
    is_sample        INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL,
    CHECK (end_at > start_at),
    CHECK (customer_id IS NOT NULL OR (guest_name IS NOT NULL AND guest_mobile IS NOT NULL))
  )`, { after: `
    CREATE INDEX idx_bookings_customer ON bookings(customer_id);
    CREATE INDEX idx_bookings_date ON bookings(booking_date);
    CREATE INDEX idx_bookings_status ON bookings(booking_status);
    CREATE INDEX idx_bookings_recurring ON bookings(recurring_id);
    CREATE INDEX idx_bookings_guest_mobile ON bookings(guest_mobile);` });

  d.exec(`
  CREATE TABLE booking_cancellations (
    id               INTEGER PRIMARY KEY,
    booking_id       INTEGER NOT NULL REFERENCES bookings(id),
    requested_by_type TEXT NOT NULL,
    requested_by_id  INTEGER,
    reason           TEXT,
    hours_before     REAL NOT NULL,
    refund_eligible  INTEGER NOT NULL,
    refund_id        INTEGER,
    created_at       INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX uq_cancellation_booking ON booking_cancellations(booking_id);
  `);

  // ------------------------------------------------------------ tournaments (before payments: team fees are payable)
  d.exec(`
  CREATE TABLE tournaments (
    id               INTEGER PRIMARY KEY,
    code             TEXT NOT NULL UNIQUE,          -- N7-TUR-YYYYMMDD-XXXX
    name_en          TEXT NOT NULL,
    name_bn          TEXT,
    sport            TEXT NOT NULL,                 -- activity code or 'other'
    format           TEXT NOT NULL CHECK (format IN ('league','knockout','group_knockout')),
    start_date       TEXT NOT NULL,
    end_date         TEXT NOT NULL,
    registration_deadline TEXT,
    registration_fee INTEGER NOT NULL DEFAULT 0,
    prize_money      INTEGER NOT NULL DEFAULT 0,
    prize_note       TEXT,
    max_teams        INTEGER NOT NULL DEFAULT 8,
    team_size_min    INTEGER NOT NULL DEFAULT 5,
    team_size_max    INTEGER NOT NULL DEFAULT 10,
    groups_count     INTEGER NOT NULL DEFAULT 2,
    match_minutes    INTEGER NOT NULL DEFAULT 60,
    description_en   TEXT,
    description_bn   TEXT,
    rules_en         TEXT,
    image            TEXT,
    status           TEXT NOT NULL CHECK (status IN ('draft','registration','ongoing','completed','cancelled')),
    winner_team_id   INTEGER,
    winner_note      TEXT,
    is_sample        INTEGER NOT NULL DEFAULT 0,
    created_by       INTEGER REFERENCES staff(id),
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );
  CREATE TABLE tournament_teams (
    id              INTEGER PRIMARY KEY,
    tournament_id   INTEGER NOT NULL REFERENCES tournaments(id),
    name            TEXT NOT NULL,
    captain_customer_id INTEGER REFERENCES customers(id),
    captain_name    TEXT NOT NULL,
    captain_mobile  TEXT NOT NULL,
    group_name      TEXT,
    status          TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','withdrawn')),
    fee_amount      INTEGER NOT NULL DEFAULT 0,
    paid_amount     INTEGER NOT NULL DEFAULT 0,
    payment_status  TEXT NOT NULL DEFAULT 'unpaid',
    status_reason   TEXT,
    is_sample       INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    UNIQUE (tournament_id, name)
  );
  CREATE TABLE tournament_players (
    id          INTEGER PRIMARY KEY,
    team_id     INTEGER NOT NULL REFERENCES tournament_teams(id),
    name        TEXT NOT NULL,
    mobile      TEXT,
    customer_id INTEGER REFERENCES customers(id),
    position    TEXT,
    jersey_no   INTEGER,
    goals       INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE tournament_matches (
    id             INTEGER PRIMARY KEY,
    tournament_id  INTEGER NOT NULL REFERENCES tournaments(id),
    stage          TEXT NOT NULL,                   -- league | group | r16 | qf | sf | final | third
    group_name     TEXT,
    round          INTEGER NOT NULL DEFAULT 1,
    match_no       INTEGER NOT NULL,
    home_team_id   INTEGER REFERENCES tournament_teams(id),
    away_team_id   INTEGER REFERENCES tournament_teams(id),
    home_source    TEXT,                            -- e.g. "Winner M5" for knockout placeholders
    away_source    TEXT,
    start_at       INTEGER,
    end_at         INTEGER,
    reservation_id INTEGER REFERENCES reservations(id),
    home_score     INTEGER,
    away_score     INTEGER,
    status         TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
    winner_team_id INTEGER REFERENCES tournament_teams(id),
    note           TEXT,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX idx_tmatch_t ON tournament_matches(tournament_id, stage, round);
  `);

  // ------------------------------------------------------------ payments: payable = booking | recurring series | tournament team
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
    source            TEXT NOT NULL CHECK (source IN ('customer','guest','staff','sms_auto')),
    submitted_by_type TEXT NOT NULL,
    submitted_by_id   INTEGER,
    submitted_at      INTEGER NOT NULL,
    decided_by        INTEGER REFERENCES staff(id),
    decided_at        INTEGER,
    decision_reason   TEXT,
    receipt_no        TEXT UNIQUE,
    verified_via      TEXT CHECK (verified_via IS NULL OR verified_via IN ('staff','staff_record','sms_auto','sms_manual')),
    matched_sms_id    INTEGER REFERENCES received_payments(id),
    review_status     TEXT CHECK (review_status IS NULL OR review_status = 'needs_review'),
    review_reason     TEXT,
    shift_id          INTEGER,
    CHECK ((booking_id IS NOT NULL) + (recurring_id IS NOT NULL) + (team_id IS NOT NULL) = 1)
  )`, { after: `
    CREATE INDEX idx_payments_booking ON payments(booking_id);
    CREATE INDEX idx_payments_recurring ON payments(recurring_id);
    CREATE INDEX idx_payments_team ON payments(team_id);
    CREATE INDEX idx_payments_status ON payments(status);
    CREATE UNIQUE INDEX uq_payments_trx_live ON payments(trx_id) WHERE trx_id IS NOT NULL AND status <> 'rejected';
    CREATE UNIQUE INDEX uq_payments_matched_sms ON payments(matched_sms_id) WHERE matched_sms_id IS NOT NULL;
    CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
    BEGIN SELECT RAISE(ABORT, 'payments are append-only'); END;
    CREATE TRIGGER payments_immutable_facts BEFORE UPDATE OF booking_id, recurring_id, team_id, method, amount, trx_id, sender_number, source, submitted_at ON payments
    BEGIN SELECT RAISE(ABORT, 'payment facts are immutable'); END;
    CREATE TRIGGER payments_decide_once BEFORE UPDATE OF status ON payments
    WHEN OLD.status <> 'pending_verification'
    BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;
    CREATE TRIGGER payments_verification_frozen BEFORE UPDATE OF verified_via, matched_sms_id ON payments
    WHEN OLD.status <> 'pending_verification'
    BEGIN SELECT RAISE(ABORT, 'payment decision already recorded'); END;` });

  // ------------------------------------------------------------ refunds: one live refund per booking (DB-enforced)
  rebuild(d, 'refunds', `CREATE TABLE refunds (
    id           INTEGER PRIMARY KEY,
    booking_id   INTEGER REFERENCES bookings(id),
    team_id      INTEGER REFERENCES tournament_teams(id),
    payment_id   INTEGER REFERENCES payments(id),
    amount       INTEGER NOT NULL CHECK (amount > 0),
    method       TEXT NOT NULL,
    reason       TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('requested','approved','paid','rejected')),
    origin       TEXT NOT NULL DEFAULT 'staff',      -- staff | customer_cancellation
    requested_by INTEGER REFERENCES staff(id),
    approved_by  INTEGER REFERENCES staff(id),
    decision_note TEXT,
    created_at   INTEGER NOT NULL,
    decided_at   INTEGER,
    CHECK ((booking_id IS NOT NULL) + (team_id IS NOT NULL) = 1)
  )`, { after: `
    CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds
    BEGIN SELECT RAISE(ABORT, 'refunds are append-only'); END;
    CREATE UNIQUE INDEX uq_refund_booking_live ON refunds(booking_id) WHERE booking_id IS NOT NULL AND status <> 'rejected';
    CREATE UNIQUE INDEX uq_refund_team_live ON refunds(team_id) WHERE team_id IS NOT NULL AND status <> 'rejected';` });

  // ------------------------------------------------------------ player community (§15)
  d.exec(`
  CREATE TABLE player_profiles (
    customer_id     INTEGER PRIMARY KEY REFERENCES customers(id),
    display_name    TEXT NOT NULL,
    photo           TEXT,
    preferred_sport TEXT,
    position        TEXT,
    experience      TEXT,                        -- beginner | intermediate | advanced | pro
    available_time  TEXT,
    location        TEXT,
    contact_pref    TEXT,                        -- in_app | phone | whatsapp
    bio             TEXT,
    visible         INTEGER NOT NULL DEFAULT 1,
    hidden_by_staff INTEGER NOT NULL DEFAULT 0,
    updated_at      INTEGER NOT NULL
  );
  CREATE TABLE player_requests (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id),
    sport         TEXT NOT NULL,
    players_needed INTEGER NOT NULL CHECK (players_needed BETWEEN 1 AND 30),
    play_date     TEXT NOT NULL,
    play_time     TEXT NOT NULL,
    level         TEXT NOT NULL,
    location      TEXT,
    contact       TEXT,
    description   TEXT,
    status        TEXT NOT NULL CHECK (status IN ('open','full','closed','hidden')),
    moderation_reason TEXT,
    is_sample     INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );
  CREATE TABLE player_request_members (
    request_id  INTEGER NOT NULL REFERENCES player_requests(id),
    customer_id INTEGER NOT NULL REFERENCES customers(id),
    message     TEXT,
    status      TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined','left')),
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (request_id, customer_id)
  );
  CREATE TABLE player_ratings (
    id          INTEGER PRIMARY KEY,
    rater_id    INTEGER NOT NULL REFERENCES customers(id),
    player_id   INTEGER NOT NULL REFERENCES customers(id),
    request_id  INTEGER REFERENCES player_requests(id),
    rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment     TEXT,
    status      TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
    created_at  INTEGER NOT NULL,
    UNIQUE (rater_id, player_id, request_id)
  );
  `);

  // ------------------------------------------------------------ discounts, coupons, loyalty (§17)
  d.exec(`
  CREATE TABLE discounts (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('percentage','fixed','occasion','customer','tournament','loyalty_reward')),
    value_type  TEXT NOT NULL CHECK (value_type IN ('percent','fixed')),
    value       INTEGER NOT NULL CHECK (value >= 0),
    activity    TEXT,                           -- NULL = all facilities
    customer_id INTEGER REFERENCES customers(id),
    tournament_id INTEGER REFERENCES tournaments(id),
    min_amount  INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER,
    valid_from  TEXT,
    valid_to    TEXT,
    active      INTEGER NOT NULL DEFAULT 1,
    is_sample   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE coupons (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    description TEXT,
    value_type  TEXT NOT NULL CHECK (value_type IN ('percent','fixed')),
    value       INTEGER NOT NULL CHECK (value > 0),
    activity    TEXT,
    min_amount  INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER,
    max_uses    INTEGER,
    per_customer_limit INTEGER NOT NULL DEFAULT 1,
    valid_from  TEXT,
    valid_to    TEXT,
    active      INTEGER NOT NULL DEFAULT 1,
    is_sample   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE coupon_redemptions (
    id          INTEGER PRIMARY KEY,
    coupon_id   INTEGER NOT NULL REFERENCES coupons(id),
    booking_id  INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
    customer_id INTEGER REFERENCES customers(id),
    guest_mobile TEXT,
    amount      INTEGER NOT NULL,
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','reversed')),
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE loyalty_transactions (
    id          INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers(id),
    points      INTEGER NOT NULL,               -- + earn/adjust, - redeem/expire
    kind        TEXT NOT NULL CHECK (kind IN ('earn','redeem','reverse','adjust','expire','reward')),
    booking_id  INTEGER REFERENCES bookings(id),
    note        TEXT,
    expires_at  INTEGER,
    staff_id    INTEGER REFERENCES staff(id),
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_loyalty_customer ON loyalty_transactions(customer_id);
  CREATE UNIQUE INDEX uq_loyalty_earn_booking ON loyalty_transactions(booking_id) WHERE kind = 'earn';
  CREATE TRIGGER loyalty_no_delete BEFORE DELETE ON loyalty_transactions
  BEGIN SELECT RAISE(ABORT, 'loyalty history is append-only'); END;
  CREATE TABLE loyalty_rewards (
    id          INTEGER PRIMARY KEY,
    name_en     TEXT NOT NULL,
    name_bn     TEXT,
    points_cost INTEGER NOT NULL CHECK (points_cost > 0),
    reward_type TEXT NOT NULL CHECK (reward_type IN ('booking_credit','product','other')),
    value       INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  INTEGER NOT NULL
  );
  `);

  // ------------------------------------------------------------ additional items: catalogue, inventory, purchases, POS (§18)
  d.exec(`
  CREATE TABLE item_categories (
    id      INTEGER PRIMARY KEY,
    name_en TEXT NOT NULL UNIQUE,
    name_bn TEXT,
    icon    TEXT,
    sort    INTEGER NOT NULL DEFAULT 0,
    active  INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE suppliers (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    phone      TEXT,
    address    TEXT,
    note       TEXT,
    active     INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE products (
    id             INTEGER PRIMARY KEY,
    sku            TEXT UNIQUE,
    name_en        TEXT NOT NULL,
    name_bn        TEXT,
    category_id    INTEGER REFERENCES item_categories(id),
    description_en TEXT,
    description_bn TEXT,
    image          TEXT,
    purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
    selling_price  INTEGER NOT NULL CHECK (selling_price >= 0),
    stock_qty      INTEGER NOT NULL DEFAULT 0,
    unit           TEXT NOT NULL DEFAULT 'pcs',
    low_stock_level INTEGER NOT NULL DEFAULT 5,
    track_stock    INTEGER NOT NULL DEFAULT 1,
    status         TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','unavailable','hidden')),
    featured       INTEGER NOT NULL DEFAULT 0,
    deleted_at     INTEGER,
    is_sample      INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE TABLE stock_movements (
    id          INTEGER PRIMARY KEY,
    product_id  INTEGER NOT NULL REFERENCES products(id),
    kind        TEXT NOT NULL CHECK (kind IN ('opening','purchase','sale','sale_void','adjust','damage','return')),
    qty         INTEGER NOT NULL,             -- signed
    balance     INTEGER NOT NULL,             -- stock after this movement
    unit_cost   INTEGER,
    ref         TEXT,
    note        TEXT,
    staff_id    INTEGER REFERENCES staff(id),
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_stock_product ON stock_movements(product_id, id);
  CREATE TRIGGER stock_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock history is append-only'); END;
  CREATE TRIGGER stock_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock history is append-only'); END;
  CREATE TABLE purchases (
    id             INTEGER PRIMARY KEY,
    code           TEXT NOT NULL UNIQUE,
    supplier_id    INTEGER REFERENCES suppliers(id),
    purchase_date  TEXT NOT NULL,
    total_cost     INTEGER NOT NULL,
    paid_amount    INTEGER NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL CHECK (payment_status IN ('paid','partial','unpaid')),
    note           TEXT,
    staff_id       INTEGER REFERENCES staff(id),
    is_sample      INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL
  );
  CREATE TABLE purchase_items (
    id          INTEGER PRIMARY KEY,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    product_id  INTEGER NOT NULL REFERENCES products(id),
    qty         INTEGER NOT NULL CHECK (qty > 0),
    unit_cost   INTEGER NOT NULL CHECK (unit_cost >= 0)
  );
  CREATE TABLE pos_shifts (
    id             INTEGER PRIMARY KEY,
    staff_id       INTEGER NOT NULL REFERENCES staff(id),
    business_date  TEXT NOT NULL,
    opened_at      INTEGER NOT NULL,
    opening_cash   INTEGER NOT NULL CHECK (opening_cash >= 0),
    closed_at      INTEGER,
    expected_cash  INTEGER,
    counted_cash   INTEGER,
    difference     INTEGER,
    note           TEXT,
    handed_to      TEXT,
    status         TEXT NOT NULL CHECK (status IN ('open','closed'))
  );
  CREATE UNIQUE INDEX uq_open_shift_staff ON pos_shifts(staff_id) WHERE status = 'open';
  CREATE TABLE sales (
    id            INTEGER PRIMARY KEY,
    invoice_no    TEXT NOT NULL UNIQUE,          -- N7-INV-YYYYMMDD-XXXX
    business_date TEXT NOT NULL,
    customer_id   INTEGER REFERENCES customers(id),
    customer_name TEXT,
    customer_mobile TEXT,
    subtotal      INTEGER NOT NULL,
    discount      INTEGER NOT NULL DEFAULT 0,
    total         INTEGER NOT NULL CHECK (total >= 0),
    cost_total    INTEGER NOT NULL DEFAULT 0,
    method        TEXT NOT NULL,
    trx_id        TEXT,
    status        TEXT NOT NULL CHECK (status IN ('completed','void')),
    void_reason   TEXT,
    voided_by     INTEGER REFERENCES staff(id),
    voided_at     INTEGER,
    staff_id      INTEGER NOT NULL REFERENCES staff(id),
    shift_id      INTEGER REFERENCES pos_shifts(id),
    is_sample     INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_sales_date ON sales(business_date);
  CREATE TABLE sale_items (
    id          INTEGER PRIMARY KEY,
    sale_id     INTEGER NOT NULL REFERENCES sales(id),
    product_id  INTEGER NOT NULL REFERENCES products(id),
    name        TEXT NOT NULL,
    qty         INTEGER NOT NULL CHECK (qty > 0),
    unit_price  INTEGER NOT NULL,
    unit_cost   INTEGER NOT NULL,
    discount    INTEGER NOT NULL DEFAULT 0,
    line_total  INTEGER NOT NULL
  );
  CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales BEGIN SELECT RAISE(ABORT, 'sales are kept; void them instead'); END;
  CREATE TRIGGER sales_facts_frozen BEFORE UPDATE OF invoice_no, subtotal, discount, total, cost_total, method, staff_id, created_at ON sales
  BEGIN SELECT RAISE(ABORT, 'sale facts are immutable; void and re-enter'); END;
  CREATE TRIGGER sale_items_frozen BEFORE UPDATE ON sale_items BEGIN SELECT RAISE(ABORT, 'sale items are immutable'); END;
  CREATE TRIGGER sale_items_no_delete BEFORE DELETE ON sale_items BEGIN SELECT RAISE(ABORT, 'sale items are immutable'); END;
  `);

  // ------------------------------------------------------------ finance (§22)
  d.exec(`
  CREATE TABLE expenses (
    id           INTEGER PRIMARY KEY,
    category     TEXT NOT NULL CHECK (category IN ('product_purchase','staff_salary','electricity','maintenance','facility','marketing','other')),
    amount       INTEGER NOT NULL CHECK (amount > 0),
    business_date TEXT NOT NULL,
    description  TEXT NOT NULL,
    paid_to      TEXT,
    method       TEXT,
    status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
    void_reason  TEXT,
    staff_id     INTEGER REFERENCES staff(id),
    is_sample    INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );
  CREATE INDEX idx_expenses_date ON expenses(business_date);
  CREATE TABLE other_revenue (
    id           INTEGER PRIMARY KEY,
    category     TEXT NOT NULL CHECK (category IN ('membership','other')),
    amount       INTEGER NOT NULL CHECK (amount > 0),
    business_date TEXT NOT NULL,
    description  TEXT NOT NULL,
    method       TEXT,
    status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
    void_reason  TEXT,
    staff_id     INTEGER REFERENCES staff(id),
    is_sample    INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL
  );
  `);

  // ------------------------------------------------------------ media slots (every site image is replaceable from Admin > Media)
  d.exec(`
  CREATE TABLE media_slots (
    slot         TEXT PRIMARY KEY,
    group_name   TEXT NOT NULL,
    label        TEXT NOT NULL,
    usage        TEXT,
    aspect       TEXT NOT NULL DEFAULT '16:9',
    src          TEXT,                        -- base path without size suffix, e.g. /images/stock/hero-1
    width        INTEGER,
    height       INTEGER,
    sizes        TEXT,                        -- JSON array of widths available
    alt_en       TEXT,
    alt_bn       TEXT,
    is_placeholder INTEGER NOT NULL DEFAULT 1,
    credit       TEXT,
    default_src  TEXT,
    default_width INTEGER,
    default_height INTEGER,
    default_sizes TEXT,
    default_alt_en TEXT,
    default_alt_bn TEXT,
    updated_by   INTEGER REFERENCES staff(id),
    updated_at   INTEGER NOT NULL
  );
  CREATE TABLE media_uploads (
    id          INTEGER PRIMARY KEY,
    path        TEXT NOT NULL,
    original_name TEXT,
    width       INTEGER,
    height      INTEGER,
    sizes       TEXT,
    purpose     TEXT,
    uploaded_by INTEGER REFERENCES staff(id),
    created_at  INTEGER NOT NULL
  );
  `);

  // ------------------------------------------------------------ notification preferences per event
  d.exec(`ALTER TABLE notifications ADD COLUMN tournament_id INTEGER;`);
  d.exec(`ALTER TABLE reviews ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0;`);
};
module.exports.rebuildsTables = true;
