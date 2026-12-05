# DATABASE_MIGRATION_PLAN — better-sqlite3 → Cloudflare D1

> **Update 2026-12-05 (owner's decision):** the database is a **SQLite Durable Object** instead of D1. D1 has no
> interactive transactions and the app relies on 59 of them (bookings, payments, refunds); the Durable Object's SQLite has
> them, so the tested Node code runs inside it unchanged. Where this document says D1, read "the Durable Object's SQLite
> database" (same SQL, same schema; data import goes through an admin-only import endpoint instead of `wrangler d1`).
> See `cloudflare/README.md`.

## 1. Schema: SQLite → D1 (both SQLite)

- The 36 JS migrations in `db/migrations/` are flattened into numbered **D1 SQL migrations** (`cloudflare/migrations/0001_*.sql`)
  that produce exactly the current schema; applied with `wrangler d1 migrations apply`.
- **Kept as is** (SQLite features D1 supports): INTEGER epoch timestamps (no timezone conversion), `ON CONFLICT`,
  `INSERT OR IGNORE`, `RETURNING`, the **12 partial unique indexes** (e.g. `uq_payments_ntrx_active` = duplicate-TrxID guard),
  all 117 indexes, all 130 foreign keys (D1 enforces FKs by default; the importer uses `PRAGMA defer_foreign_keys`).
- **29 append-only triggers** (payments, audit, stock, sales, refunds, reviews, session events …) are created in D1 as well.
  Phase 6 runs a test that every trigger fires on D1 (UPDATE/DELETE refused). If any is refused by D1, the same guard is
  enforced in the data layer and the report says so — never silently dropped.
- **Removed from the DB:** the BLOB column `payment_proofs.data` → files go to **R2**; the row keeps `r2_key`, size, type,
  sha256. Base64 chat attachments (if any) → R2 the same way.
- Row/statement limits on D1 (max row ~2 MB, bound parameters per query, statement length) are respected by batching.

Full table inventory (columns, FKs, indexes, BLOB columns) is in the appendix.

## 2. Code: synchronous → asynchronous

886 `prepare()` calls become `env.DB.prepare(sql).bind(...).first() / .all() / .run()`; multi-statement writes use
`env.DB.batch([...])` (one atomic unit). A thin typed data layer (`db.ts`) keeps the SQL text identical to today where possible,
so behaviour is diffable line by line against the Node version.

## 3. Transactions (the hard part)

Today 59 blocks use `BEGIN IMMEDIATE` and **read → decide in JS → write** inside one lock. D1 has no interactive
transactions: `batch()` is atomic but cannot branch on a value read in the same batch. Each block is rewritten with one of:

1. **Single conditional statement** — the check lives inside the SQL, so the database itself decides atomically
   (D1 executes writes one at a time per database). Example — reserve a unit only if capacity is still free:
   ```sql
   INSERT INTO reservation_units (reservation_id, unit_id, quantity, start_at, end_at)
   SELECT ?1, ?2, ?3, ?4, ?5
   WHERE (SELECT COALESCE(SUM(quantity),0) FROM reservation_units ru JOIN reservations r ON r.id = ru.reservation_id
          WHERE ru.unit_id = ?2 AND r.status IN ('held','confirmed') AND ru.start_at < ?5 AND ru.end_at > ?4) + ?3
         <= (SELECT capacity FROM resources WHERE id = ?2);
   ```
   `meta.changes = 0` → "slot taken" (409). Then the rest of the booking is written in a `batch()`.
2. **Unique constraint as the lock** — e.g. duplicate TrxID, one open POS shift per staff, one refund per booking (partial
   unique indexes already exist): insert, and a constraint error is the answer.
3. **Optimistic version check** — `UPDATE … SET …, version = version + 1 WHERE id = ? AND version = ?`; 0 changes → re-read and
   retry (max 3) or 409.
4. **Fallback (needs owner approval): one Durable Object as write coordinator** for the few blocks that cannot be expressed
   as 1–3 (e.g. multi-table recurring generation). The DO runs them one at a time.

Every rewritten block gets a concurrency test (two parallel requests for the last free slot → exactly one wins), replacing
today's `tests/helpers/race-worker.js`.

## 4. Data migration (repeatable, original never modified)

`cloudflare/tools/sqlite-to-d1.mjs` (Node, run once on the computer that has the production `data/nexus7.db`):

1. Opens the SQLite file **read-only** (`{ readonly: true }`), takes a consistent snapshot (`VACUUM INTO` a temp copy).
2. Exports every table in FK order as batched `INSERT` SQL files (≤ D1 file/statement limits) — values converted:
   BLOB → uploaded to R2 + `r2_key`; booleans/ints/epochs unchanged; text normalised to UTF-8.
3. Uploads screenshot/media files from `storage/` and `public/images/uploads/` to R2 (same relative keys).
4. Imports into D1 with `wrangler d1 execute <db> --remote --file=…` (triggers are created **after** the import).
5. **Verifies**: row count per table; checksums of key columns (`payments.trx_id`, `bookings.reference`, `vouchers.token`,
   `staff.email`, `customers.mobile`); `PRAGMA foreign_key_check`; every unique index re-checked; R2 object count + sha256
   = DB metadata.
6. Writes `migration-report-<date>.md` (counts old vs new, mismatches = 0 required). The report contains **no personal data**.

The export files contain customer data: they stay on that computer / private R2, **never in the public GitHub repo**.

## 5. Passwords

Existing hashes are bcrypt cost 12; verifying one takes ~257 ms CPU (measured) — too much for Workers Free (10 ms).
Plan (owner to approve, HOSTING_COMPATIBILITY §3):
- **Before cut-over (on today's Node server):** at every successful login also store a second hash in a Workers-friendly
  format (PBKDF2-SHA256 via WebCrypto) → users who log in during the window move over invisibly.
- **After cut-over:** accounts without the new hash sign in with an **e-mail/OTP reset** (Brevo; spread over days because
  of the 300/day quota). Staff are moved first.
- No password is ever stored or exported in plain text.

## 6. Cut-over and rollback

1. Freeze: maintenance page on the old site (no writes) → final export → import → verify report = 0 mismatches.
2. Switch: Pages custom domain + `/api` route go live.
3. **Rollback:** the old SQLite file and the Node app are untouched; switching the DNS/Pages domain back restores the old
   site. Writes made on Cloudflare after the switch can be exported back with the same tool in reverse (D1 export → SQLite).
4. Sessions are not migrated (everyone signs in again).

## Appendix — table inventory (v8.5.1 schema)

| Table | Columns | FKs | Indexes | BLOB columns |
|---|---|---|---|---|
| activities | 27 | 0 | 1 |  |
| audit_logs | 11 | 0 | 1 |  |
| booking_cancellations | 15 | 1 | 3 |  |
| booking_groups | 19 | 3 | 3 |  |
| booking_team_members | 4 | 3 | 2 |  |
| bookings | 48 | 7 | 8 |  |
| chat_blobs | 4 | 1 | 1 |  |
| chat_devices | 9 | 1 | 2 |  |
| chat_messages | 13 | 4 | 3 |  |
| chat_mutes | 3 | 2 | 1 |  |
| chat_prefs | 9 | 1 | 0 |  |
| chat_reactions | 5 | 2 | 1 |  |
| chat_threads | 4 | 1 | 1 |  |
| community_post_comments | 6 | 2 | 1 |  |
| community_post_likes | 3 | 2 | 1 |  |
| community_posts | 14 | 3 | 2 |  |
| community_reports | 10 | 4 | 1 |  |
| coupon_redemptions | 8 | 3 | 1 |  |
| coupons | 17 | 0 | 1 |  |
| customers | 20 | 0 | 3 |  |
| discounts | 16 | 2 | 0 |  |
| expenses | 13 | 1 | 1 |  |
| friendships | 7 | 2 | 3 |  |
| gateway_checkouts | 16 | 2 | 3 |  |
| holidays | 4 | 0 | 1 |  |
| item_categories | 7 | 0 | 1 |  |
| login_events | 6 | 0 | 0 |  |
| loyalty_rewards | 8 | 0 | 0 |  |
| loyalty_transactions | 9 | 3 | 2 |  |
| media_slots | 21 | 1 | 1 |  |
| media_uploads | 9 | 1 | 0 |  |
| notifications | 15 | 1 | 1 |  |
| other_revenue | 11 | 1 | 0 |  |
| otp_codes | 9 | 0 | 1 |  |
| outbox_messages | 11 | 0 | 1 |  |
| password_resets | 8 | 0 | 1 |  |
| payment_cleanup_runs | 6 | 0 | 0 |  |
| payment_idempotency | 4 | 1 | 1 |  |
| payment_methods | 16 | 0 | 1 |  |
| payment_proofs | 11 | 1 | 1 | data |
| payments | 44 | 7 | 14 |  |
| player_profiles | 13 | 1 | 0 |  |
| player_ratings | 8 | 3 | 1 |  |
| player_request_members | 5 | 2 | 1 |  |
| player_requests | 15 | 1 | 0 |  |
| pos_shifts | 12 | 1 | 1 |  |
| pricing_rules | 17 | 2 | 1 |  |
| products | 21 | 1 | 1 |  |
| purchase_items | 5 | 2 | 0 |  |
| purchases | 11 | 2 | 1 |  |
| push_subscriptions | 9 | 1 | 2 |  |
| rate_limits | 3 | 0 | 1 |  |
| received_payments | 18 | 1 | 5 |  |
| recurring_bookings | 27 | 3 | 2 |  |
| refunds | 14 | 5 | 2 |  |
| reservation_units | 7 | 2 | 1 |  |
| reservations | 11 | 2 | 1 |  |
| resources | 10 | 1 | 1 |  |
| reviews | 13 | 3 | 2 |  |
| role_permissions | 2 | 1 | 1 |  |
| roles | 5 | 0 | 1 |  |
| sale_items | 9 | 2 | 0 |  |
| sales | 23 | 4 | 2 |  |
| schema_migrations | 2 | 0 | 1 |  |
| sequences | 2 | 0 | 1 |  |
| session_events | 9 | 2 | 1 |  |
| sessions | 9 | 0 | 2 |  |
| settings | 4 | 0 | 1 |  |
| staff | 23 | 0 | 2 |  |
| staff_email_verifications | 10 | 2 | 2 |  |
| staff_invites | 10 | 2 | 1 |  |
| staff_notification_reads | 3 | 2 | 1 |  |
| staff_permissions | 5 | 2 | 1 |  |
| staff_salaries | 6 | 2 | 0 |  |
| stock_movements | 10 | 2 | 1 |  |
| suppliers | 7 | 0 | 0 |  |
| tournament_matches | 19 | 5 | 1 |  |
| tournament_players | 9 | 2 | 0 |  |
| tournament_teams | 15 | 2 | 1 |  |
| tournaments | 28 | 1 | 1 |  |
| vouchers | 10 | 3 | 3 |  |


**Partial indexes (12):** uq_received_provider_trx(received_payments), uq_received_matched_payment(received_payments), uq_refund_booking_live(refunds), uq_refund_team_live(refunds), uq_loyalty_earn_booking(loyalty_transactions), uq_open_shift_staff(pos_shifts), uq_payments_trx_live(payments), uq_payments_matched_sms(payments), uq_payments_gateway_ref(payments), idx_chat_expiry(chat_messages), uq_payments_ntrx_active(payments), idx_payments_shot_expiry(payments)

**Append-only triggers (29):** audit_no_update(audit_logs), audit_no_delete(audit_logs), gateway_checkouts_no_delete(gateway_checkouts), gateway_checkouts_final(gateway_checkouts), loyalty_no_delete(loyalty_transactions), payment_proofs_no_delete(payment_proofs), payment_proofs_no_update(payment_proofs), payments_no_delete(payments), payments_immutable_facts(payments), payments_decide_once(payments), payments_verification_frozen(payments), payments_v83_facts(payments), payments_v83_shot_once(payments), payments_agent_once(payments), received_no_delete(received_payments), received_immutable_facts(received_payments), received_match_final(received_payments), refunds_no_delete(refunds), reviews_no_delete(reviews), reviews_content_frozen(reviews), sale_items_frozen(sale_items), sale_items_no_delete(sale_items), sales_no_delete(sales), sales_facts_frozen(sales), session_events_no_update(session_events), session_events_no_delete(session_events), staff_email_ver_no_delete(staff_email_verifications), stock_no_update(stock_movements), stock_no_delete(stock_movements)
