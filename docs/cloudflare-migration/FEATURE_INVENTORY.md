# FEATURE_INVENTORY — every feature of v8.5.1 and its Cloudflare plan

Legend: **Port** = same behaviour, re-implemented · **Port*** = same behaviour, mechanism changes (explained) ·
**Replaced** = PC/server-only mechanism replaced by an equivalent · **Limited** = works with a documented free-tier limit.
Source = where it lives today.

## A. Public website (Pages + public API)
| Feature | Source | Plan |
|---|---|---|
| Home, about, rules, facilities, facility detail, availability, pricing, series, tournaments, shop, track, 404, offline pages (20 HTML pages) | `public/*.html`, `routes/public.js` | Port (static on Pages + `/api` JSON) |
| Bangla/English UI, dd/mm/yy dates, Dhaka-time pill clock | `i18n.js`, `app.js` | unchanged (frontend) |
| Media slots (owner-uploaded photos), blurred page backgrounds `/bg/<slot>.webp` | `media.js`, `pageBackground.js` | Port*: files in **R2**; blurred copy made in the admin's browser at upload |
| Brand files (logo, icons, manifest colours) | `brand.js` writes `/public/brand` at start | Port*: generated at **build time** / stored in R2 |
| Reviews (one per completed booking, real only) | `reviews.js` | Port |
| PWA: manifest, service worker (version injected), offline page, install | `sw.js`, `server.js` | Port* (version injected at build) |

## B. Customer accounts
| Feature | Source | Plan |
|---|---|---|
| Register / login (mobile or e-mail + password), Google sign-in | `routes/authRoutes.js`, `googleAuth.js` | Port* (password hashing — HOSTING_COMPATIBILITY §3) |
| Picture captcha / Turnstile human check | `captcha.js` | Port (Turnstile is free) |
| OTP codes (e-mail first), guest booking & tracking | `otp.js` | Port* (e-mail via **Brevo**, counts toward 300/day) |
| Password reset | `password_resets` | Port* (Brevo) |
| Customer panel: bookings, payments, vouchers, notifications, profile | `routes/customer.js`, `account.js` | Port (scoped to own id) |

## C. Booking engine
| Feature | Source | Plan |
|---|---|---|
| Activities/games with slot grid (`slot_minutes`, 30-min pool etc.), opening hours, holidays | `bookings.js`, `pricing_rules`, `holidays` | Port |
| Server-side pricing & quotes (browser never sends a price) | `pricing.js` | Port |
| Single conflict mechanism for online/manual/recurring/tournament/maintenance (capacity per unit) | `reservations.js` | **Port*** — atomic capacity check rewritten for D1 (DATABASE_MIGRATION_PLAN §4) |
| Multi-slot baskets; **> threshold (default 3) slots/day → agent-assisted approval**, hold minutes, agent contact shown | `groups.js`, `routes/adminGroups.js` | Port (threshold stays a trigger, never a limit) |
| Status transitions (pending → approved/rejected/on hold/cancelled/completed/no-show), reasons required | `bookings.js` TRANSITIONS | Port |
| Unpaid hold expiry, auto-complete | `bookings.expireStale/autoComplete` | Port* (Cron) |
| Recurring bookings (series) | `recurring.js` | Port* (generation in batches) |
| Cancellation requests, refunds, slot-freed broadcast | `cancellations.js`, `slotFreed.js` | Port |
| Reschedule with re-pricing | `bookings.reschedule` | Port |

## D. Gate & game sessions (server-timed)
| Feature | Source | Plan |
|---|---|---|
| Check-in by voucher QR, session start/end from server time, late arrival, extension, admin intervention, expiry sweep | `gate.js`, `session_events` (append-only) | Port* (sweep by Cron, times only from server) |
| Gate dashboard + pill clock | `admin-ops.js` | unchanged (frontend) |

## E. Payments
| Feature | Source | Plan |
|---|---|---|
| Methods grid + admin toggles (bKash/Nagad/Rocket/cash…) | `payment_methods` | Port |
| Online submission: TrxID (bKash 10 chars) + mandatory screenshot, multipart | `payments.js`, `multipart.js`, `paymentShots.js` | Port*: screenshot **compressed in browser**, stored in **private R2** |
| Screenshot type sniffing (JPG/PNG/WebP), size limits | `paymentShots.js` | Port (magic bytes checked in Worker) |
| OCR agent: TrxID read from screenshot, mismatch/unreadable → 422, "✓ Agent Verified" badge | `paymentVerificationAgent.js` | **Port***: tesseract.js **in browser**; customer pre-check + **staff-side verification** (trusted) |
| Duplicate TrxID prevention (partial unique index + attempt limit) | `payments.js`, `uq_payments_ntrx_active` | Port (D1 supports partial indexes) |
| Verification ≠ approval; TrxID alone never verifies | `payments.js` | Port |
| Extra proofs (up to MAX screenshots per payment) | `paymentProofs.js` (BLOB in DB) | Port*: **BLOB → R2** |
| 30-day screenshot deletion, cleanup runs log | `paymentShots.sweep`, `payment_cleanup_runs` | Port* (Cron, batches, retryable, logged) |
| bKash Tokenized Checkout (off until keys) | `bkash.js`, `gateway_checkouts` | Port (fetch subrequests) |
| SMS auto-match: forwarder app → webhook → parse → match | `sms/*`, `routes/smsWebhook.js` | Port |
| Append-only payment history (8 triggers) | migrations | Port (triggers in D1 — verified in Phase 6) |

## F. Vouchers & QR
| Feature | Source | Plan |
|---|---|---|
| Voucher issued at approval, unguessable token, re-activation | `vouchers.js` | Port |
| Voucher page / PDF / POS invoice with logo | `voucherView.js` (pdfkit) | **Port***: PDF generated **in the browser** (pdfkit too heavy for 10 ms) |
| QR validation page with minimal info | `server.js` voucher route | Port |
| Admin camera scanner (BarcodeDetector → jsQR fallback) | `admin-ops.js` | unchanged |
| Voucher e-mail | ⚠️ today: in-app notification "voucher ready"; e-mail goes through the outbox only if Gmail is configured | **New per brief**: Brevo e-mail with voucher link (queue, retry, quota) — never claimed working until tested |

## G. Notifications & messaging
| Feature | Source | Plan |
|---|---|---|
| In-app notifications, read/unread | `notify.js` | Port |
| Outbox for SMS/e-mail (never reported sent unless provider succeeded) | `messaging.js`, `outbox_messages` | Port* (e-mail via Brevo; SMS provider untouched) |
| Gmail SMTP client | `smtp.js` (net/tls) | **Replaced** by Brevo API (raw TCP SMTP is not used in Workers) |
| Staff login alert e-mails, staff e-mail verification | `loginAlert.js`, `staffVerify.js` | Port* (Brevo) |
| Web Push (VAPID) | `push.js` | Port* (WebCrypto; **Limited** by CPU — measured in Phase 7) |
| Realtime: WebSocket per tab, typing, live updates | `realtime.js` (ws) | Port*: **Durable Object** hibernating WebSockets; 30–60 s polling fallback |

## H. Community
| Feature | Source | Plan |
|---|---|---|
| Player profiles, ratings, player requests, booking teams | `community.js` | Port |
| Friends, friend-only E2EE chat (browser crypto), reactions, mutes, disappearing messages, posts, likes, comments, reports/moderation | `social.js` | Port; chat attachments → R2 |

## I. Shop / POS / finance
| Feature | Source | Plan |
|---|---|---|
| Categories, products, append-only stock movements, suppliers, purchases | `shop.js`, `routes/adminShop.js` | Port |
| POS sales, shifts, invoices | same | Port (invoice PDF in browser) |
| Discounts, coupons, loyalty (server-computed), points expiry | `discounts.js` | Port* (Cron) |
| Expenses, salaries, other revenue, dashboard KPIs, reports + CSV | `reports.js`, `routes/adminSystem.js` | **Limited**: large exports paginated/streamed to stay in CPU budget |

## J. Tournaments
| Feature | Source | Plan |
|---|---|---|
| Create, publish, registration (teams/players), fees, matches, scores, status flow incl. reopen registration | `tournaments.js` | Port |

## K. Admin & staff
| Feature | Source | Plan |
|---|---|---|
| Hidden admin (404 without secret) | `adminGate.js` | Port* (admin HTML served through a Function, not plain static) |
| Staff accounts, invites, roles, per-staff permissions, least privilege | `permissions.js` | Port |
| TOTP 2FA, login events, session events | `totp.js` | Port |
| Audit log (append-only) | `audit.js` | Port |
| Settings (incl. placeholders "confirm") | `settings.js` | Port |
| Media manager | `media.js` | Port* (R2) |
| Backups / restore / downloads | `scripts/backup.js`, adminSystem | **Replaced**: D1 Time Travel + scheduled D1 export to private R2 (DEPLOYMENT_PLAN §6) |
| Data export (JSON) & source export (Markdown) | `exporter.js` | Port* (JSON paginated) / source export dropped (source is on GitHub) |
| Software updates from GitHub, restart | `updater.js` | **Replaced** by GitHub Actions deploy on push to `main` |

## L. PC-only features (not needed in the cloud)
LAN address finder (`lan.js`), Windows/Mac/Linux launchers and autostart, Cloudflare Tunnel launcher (`scripts/online.js`),
shared-hosting mode (`app.js`, `/api/cron`). Kept in the repo (never delete), not deployed.
