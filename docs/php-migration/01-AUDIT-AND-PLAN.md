# Nexus7 → PHP/Laravel + MySQL (shared hosting) — Audit & Migration Plan

> **Superseded (2026-12-05):** the owner chose the zero-cost Cloudflare plan — see `docs/cloudflare-migration/`. Kept for history.

Status: **AUDIT ONLY — nothing migrated yet.** Waiting for owner review (section 9).
Audited version: v8.5.1 (main). Date: 2026-12-05.

---

## 1. Size of the job (measured)

| Part | Size | Fate |
|---|---|---|
| Backend `src/` + `server.js` | ~11,700 lines JS, 59 modules | **Rewrite in PHP** (Laravel) |
| API endpoints | **335 routes** (admin 68, adminOps 52, adminSystem 58, customer 65, public 32, adminShop 31, groups 10, sms 9, server 10) | Rewrite, **same URLs + same JSON** |
| Database | SQLite: **81 tables, 130 foreign keys, 117 indexes, 29 triggers**, 36 migration files | Port to MySQL/MariaDB |
| Frontend `public/` | ~8,400 lines vanilla JS + HTML/CSS, PWA, service worker | **Kept as is** (only server-injected bits change) |
| Android `android/` | WebView wrapper; asks for the server address (`setup.html`) | **Kept** — works with any server URL |
| Tests | ~6,300 lines (unit + Playwright e2e) | Unit tests rewritten in PHPUnit; e2e (Playwright) reused against the PHP server |

This is a **full backend rewrite** (~12k lines + schema), not a hosting change. Realistically **6–8 work sessions**, done
in phases (section 7), each phase tested and released separately. The Node version stays in the repo untouched until
the PHP version is verified (owner rule: never delete).

Key design decision: **the PHP backend answers the exact same `/api/...` URLs with the same JSON**, so the existing
frontend, PWA and Android wrapper keep working without a redesign, and the existing Playwright e2e tests can verify the
new backend.

---

## 2. Feature inventory (exists today → plan)

| Feature (from the brief) | Today in Nexus7 | PHP plan |
|---|---|---|
| Multiple bookings per day, 30-min slots, all games | ✅ slot grid per activity (`slot_minutes`), multi-slot baskets | Port |
| >3 slots/day → agent-assisted approval | ✅ `groups.js`: threshold setting `agent_slot_threshold` (default **3**), `pending_agent`, hold minutes; "trigger, never a limit" | Port exactly |
| Double-booking prevention, atomic confirm | ✅ `db.immediate` (SQLite write lock) + capacity re-check at approval | MySQL transaction + `SELECT … FOR UPDATE` on the resource unit rows |
| Server-side prices / times | ✅ `pricing.js`, `resolveInterval` (server only) | Port |
| Gate sessions (server start/end) | ✅ `gate.js`, `session_events` | Port; timers from DB time only |
| Screenshot upload + compression | ✅ `paymentShots.js`: JPG/PNG/WebP sniffing, resized, WebP if smaller | GD (WebP if host GD has it, else JPEG); **plus resize in the browser before upload** to fit shared-host memory limits |
| TrxID OCR + match | ✅ `paymentVerificationAgent.js` (tesseract.js on server) | **Browser OCR (tesseract WASM)** — see section 4.3 |
| Duplicate TrxID | ✅ partial UNIQUE index `uq_payments_ntrx_active` + attempts limit | MySQL has no partial index → generated column `active_ntrx` + UNIQUE |
| Payment verify ≠ booking approval | ✅ separate steps (product rule) | Port unchanged |
| Screenshot delete after 30 days | ✅ `paymentShots.sweep` + `payment_cleanup_runs` log | Cron job, same log |
| Vouchers + QR + PDF | ✅ `vouchers.js`, `voucherView.js`, `qrcode`, `pdfkit` | `chillerlan/php-qrcode` + `dompdf` |
| QR scanning with phone camera | ✅ admin: `BarcodeDetector` → `jsQR` fallback (browser) | Unchanged (frontend) |
| Voucher by e-mail | ⚠️ in-app "voucher ready" notification; SMTP outbox exists — **e-mail attachment of the voucher to be verified** | Laravel Mail via SMTP, voucher link/PDF; not claimed working until configured + tested (product rule) |
| Admin dashboard, roles, permissions | ✅ `roles`, `role_permissions`, `staff_permissions`, least privilege | Port as Laravel Gates/Policies |
| Hidden admin (404 without secret) | ✅ `adminGate.js` | Port (middleware) |
| Payments + audit append-only | ✅ 29 triggers enforce it | MySQL triggers **if the host allows** (see 4.1) + the same rules in code |
| Chat (E2EE), community, friends | ✅ browser-side encryption; WebSocket `ws` + 6-s polling fallback | **Polling only** (no WebSockets on shared PHP) |
| Web push | ✅ `web-push` | `minishlink/web-push` (needs PHP `openssl` + `gmp` or `bcmath`) |
| bKash tokenized checkout | ✅ HTTP API (off until keys) | Laravel HTTP client |
| SMS forwarder webhook | ✅ `/api/sms-webhook` token | Port |
| Shop/POS, stock, expenses, reports, tournaments, loyalty, coupons, recurring | ✅ | Port |
| Auto-update from GitHub | ✅ git-based | **Not possible** without shell → replaced by "upload zip + open the protected *Run updates* page" |
| Nightly check, backups | ✅ timers | cPanel Cron → `php artisan schedule:run`; backups by a pure-PHP SQL dumper |

---

## 3. Dependency migration (verified against shared-hosting limits)

| Node | PHP replacement | Shared-hosting check |
|---|---|---|
| Node 22 + Express 5 | **Laravel 11** (PHP 8.2+) | `vendor/` is built here and shipped inside the zip — **no Composer/SSH on the host** |
| better-sqlite3 | MySQL/MariaDB via PDO | Standard on cPanel |
| bcryptjs | `password_verify()` | Node `$2a$/$2b$` bcrypt hashes verify in PHP → **no password reset needed** (to be proven by a test on real hashes) |
| sharp | GD (+ Intervention Image) | GD is standard; WebP only if compiled in → detect, else JPEG |
| tesseract.js (server) | tesseract.js **in the browser** (WASM) | Nothing runs on the host |
| qrcode / pdfkit | chillerlan/php-qrcode / dompdf | Pure PHP |
| web-push | minishlink/web-push | Needs `gmp` or `bcmath` → detect; push off if missing (shown in admin) |
| ws (WebSockets) | polling | WebSockets need a long-running process → not on shared hosting |
| custom SMTP client | Laravel Mail (SMTP) | Standard |
| child_process (updater) | removed | Shell functions are disabled on most shared hosts |
| node:test | PHPUnit | Run here, not on the host |

Host minimum (to ask before buying): **PHP 8.2+** with `pdo_mysql, mbstring, openssl, gd, fileinfo, curl, zip, intl`
(+ `gmp` or `bcmath` for push), MySQL 8 / MariaDB 10.6+, **Cron Jobs**, `memory_limit` ≥ 128 MB, upload ≥ 8 MB.

---

## 4. Hard spots (honest)

### 4.1 Database triggers
29 SQLite triggers guard append-only payment/audit history. MySQL can run them, but some shared hosts refuse
`CREATE TRIGGER` (binary logging without SUPER). Plan: try triggers in the installer; if refused, the same guards live
in the PHP model layer and the installer **says clearly** "database-level guard unavailable on this host".

### 4.2 Partial unique index (duplicate TrxID)
MySQL has no `CREATE UNIQUE INDEX … WHERE`. Replace with a stored generated column
`active_ntrx = IF(status is active, normalized_trx, NULL)` + `UNIQUE(active_ntrx)` (NULLs don't collide). Same behaviour.

### 4.3 OCR (most important decision)
Running OCR in the browser means the **customer's device** produces the result — a tampered browser could fake a "match".
So the browser result cannot be trusted on its own. Proposed design:
1. **Customer side (UX):** OCR in the browser before submitting → instant "TrxID mismatch / unreadable" message, as today.
2. **Staff side (trusted):** when staff open the payment queue, the admin page runs the same OCR on the *stored*
   screenshot inside the staff browser; the result is stamped by the staff session → "✓ Agent Verified" badge.
3. Manual review always stays; a TrxID alone never verifies a payment (product rule).
Effect: same badge and same checks, nothing heavy on the server, no paid OCR service.

### 4.4 Realtime
Chat, live booking board and notifications already fall back to polling every 6 s. On shared hosting that becomes the
only mode. Many shared plans cap simultaneous PHP processes ("entry processes" ~20–30) → polling is slowed when the tab
is hidden and backs off when idle.

### 4.5 Long jobs
Shared hosts kill requests after ~30–60 s. Backups, report exports and screenshot cleanup run in **small batches** from
cron, never in one long request.

### 4.6 Brief vs. owner rules (needs a decision)
The brief says "retain TrxID until **authorized admin deletion**". CLAUDE.md says "**Payment and audit history are
append-only**". Plan keeps append-only (no deletion of payment records; only the screenshot file is deleted after 30
days, as today) unless the owner changes the rule.

---

## 5. Database migration plan (SQLite → MySQL)

1. Generate Laravel migrations from the live SQLite schema (81 tables): INTEGER epoch times stay INTEGER (no timezone
   conversion risk), TEXT → VARCHAR/TEXT, BLOB → LONGBLOB, all 130 FKs and 117 indexes recreated, utf8mb4.
2. **Export tool** (runs on the PC, read-only on the original DB): writes `nexus7-export.sql` (INSERTs in FK order, in
   batches) + `counts.json` (rows per table + checksums of key columns: payments.trx_id, bookings.reference).
3. Import with phpMyAdmin (or the installer page, in chunks for large files).
4. **Verify page** compares MySQL row counts/checksums with `counts.json` → must be 100 % equal before going live.
5. Passwords: same bcrypt hashes, verified by `password_verify` (no reset). Sessions are not migrated (everyone logs in again).
6. Uploads (`storage/uploads`) copied as files to the private storage folder.
7. **Rollback:** the original SQLite DB and Node app are never modified; going back = point the domain back to the
   Node app/PC copy. During the switch, bookings are frozen (maintenance page) so no data is written to both.

---

## 6. Deployment shape (no SSH)

```
/home/USER/nexus7/          ← Laravel app, .env, storage (private), vendor  — NOT web-reachable
/home/USER/public_html/     ← only Laravel's public/ files (index.php, assets, sw.js, manifest)
```
- Installer page (one-time, protected by a token in `.env`): checks PHP extensions, writes the DB tables, tries the
  triggers, creates the first Super Admin, then locks itself.
- Cron (cPanel): `* * * * * php /home/USER/nexus7/artisan schedule:run` (every 5 min if the host limits it).
- Screenshots and backups in `storage/` (private), served only through permission-checked routes.
- Updates: upload the new zip → extract → open *Admin → System → Run updates* (runs pending migrations).

---

## 7. Phases (each one: build → test only that part → release → zip)

| Phase | Content | Release |
|---|---|---|
| P0 | This audit + owner decisions | — |
| P1 | Laravel skeleton in `php/`, MySQL schema (81 tables, FKs, indexes, triggers), installer, auth (customers + staff + 2FA + hidden admin), sessions/CSRF/rate limits | v9.0-alpha1 |
| P2 | Bookings: activities, slots, pricing, reservations, multi-slot + agent approval, cancellations/refunds, recurring, gate sessions | alpha2 |
| P3 | Payments: upload + GD compression, browser OCR (customer + staff), duplicate TrxID, verification ≠ approval, bKash checkout, SMS webhook, 30-day cleanup | alpha3 |
| P4 | Vouchers (QR, PDF, e-mail), notifications, web push, admin dashboard APIs, reports, shop/POS, tournaments, loyalty, community/chat (polling) | alpha4 |
| P5 | SQLite → MySQL export/import/verify tools, backups/restore, cron scheduler, deployment zip + `CPANEL-PHP.md` | beta |
| P6 | Full acceptance (the 20 checks of the brief) with the existing Playwright e2e suite against PHP + MariaDB here | **v9.0** |

Testing here: PHP 8.3 is installed in this workspace; MariaDB must be installed for tests (package mirror). A real
cPanel host can only be tested by the owner (30-day refund window).

---

## 8. Risks

- Size: 335 endpoints must match the old JSON exactly; mismatches break the frontend → contract tests per route group.
- Hosts differ (triggers, GD WebP, gmp, cron frequency, entry-process limits) → the installer reports each one.
- Polling chat is heavier than WebSockets on a busy site.
- Until P6 passes, the Node version stays the production version.

## 9. Decisions needed from the owner before P1

1. **OCR:** customer-browser pre-check + staff-browser verification (4.3) — OK?
2. **Append-only:** keep "payment records are never deleted" (4.6) — OK?
3. **Chat/live updates by polling** (4.4) — OK?
4. **Host check:** confirm the planned host offers PHP 8.2+, MySQL, Cron, and the extensions in section 3.
