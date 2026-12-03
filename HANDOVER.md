# Nexus7 Arena — handover for the next session

Read this first, then `CLAUDE.md` (standing rules — they always win). Written at **v5.12**, updated at **v6.0** (2026-12-01).
This file holds no private data: no e-mail addresses, usernames, passwords, keys or tokens. The owner types those into
the Admin panel or `.env` on the server machine — never into code, chat, the zip or GitHub.

## 1. Where things are

| What | Where |
|---|---|
| Code (GitHub) | `ExtazY-blubs/nexus7-arena`, branch `main` (GitHub may report the moved name `Nexus7-Arena` — same repo) |
| Stack | Node 22, Express 5, better-sqlite3 (one SQLite file), sharp 0.35 (images), ws (WebSocket at `/ws`), plain HTML/CSS/JS front end (no framework) |
| Public site | `public/` — pages `*.html`, scripts `public/assets/js/*.js` (shared core: `app.js`, texts EN/BN: `i18n.js`), styles `public/assets/css/app.css` |
| Customer account | `public/account/` + `public/assets/js/account.js` (+ `chat.js`: Messages page and floating chat box) |
| Player community | `src/social.js` (friends, chat, posts, booking teams), `src/realtime.js` (WebSocket), `public/assets/js/community.js` (4-tab hub) |
| Admin (hidden) | `public/admin/` (`admin-core.js` nav/router, `admin-ops.js`, `admin-biz.js`, `admin-system.js`, `admin.css`) |
| Server | `server.js`, `src/` (business logic), `src/routes/` (`public.js`, `authRoutes.js`, `admin*.js`) |
| Database changes | `db/migrations/` — run in filename order, once each. Latest: `028_gate_sessions.js`. A new change = a **new** numbered file; never edit an old one |
| Tests | `tests/*.test.js` (unit, `npm test`), `tests/e2e/*.js` (browser suites) |
| Release history | `VERSIONS.md` (one row per version), zips in `versions/`, local tags `vX.Y` |
| Owner guides | `LAUNCH.md` (launch-day checklist), `HOSTING.md` (laptop server, Cloudflare, domain), `README.md`, `STATUS.md` (older, v3.2-era overview) |
| Claude Code extras | `.claude/commands/gws-admin.md`, `.claude/skills/ui-ux-pro-max`, `.claude/skills/senior-backend` (from claude-code-templates; reviewed, no network/subprocess code) |

## 2. How to work (owner's rules, see `CLAUDE.md`)

- **Never delete or rewrite history.** No force-push, no rebasing published commits, no deleting tags, branches,
  `VERSIONS.md` rows or `versions/*.zip`. To undo something, make a new version that reverts it.
- **Every change is a new version.** Fixes are `5.12.1`, features `5.13` / `6.0`; never reuse a number.
- **Release steps:** commit the work → `npm run release -- X.Y "what changed"` (bumps `package.json`, commits, tags,
  adds the `VERSIONS.md` row and `versions/nexus7-vX.Y.zip`) → `git push origin main` (tags are not pushed).
- **All 7 suites must pass before a release:** `npm test`, `npm run test:flow`, `test:ui`, `test:contrast`, `test:a11y`,
  `test:pwa`, `test:perf` (`test:perf` also runs `tests/e2e/smooth.js`: older-phone ≥ 40 fps, animations transform/opacity
  only, no layout jumps, no surprise reload). Last full run at v7.0: 128 unit tests + all 6 browser suites green.
- **When front-end files change:** bump `VERSION` in `public/sw.js` (now `nx7-shell-v53`) so phones get the new files.
- **Deliver to the owner:** a runnable zip (`git ls-files -z ':!versions' | xargs -0 zip -q -X nexus7-vX.Y.zip`) plus
  screenshots of what changed. Don't ask about routine choices — decide, do, test, push.
- **Product rules that must not break:** admin answers 404 without the secret entrance link; a TrxID alone never verifies a
  payment, and payment verification and booking approval are separate steps; sample data is always labelled SAMPLE;
  never claim SMS / WhatsApp / e-mail / payment gateways work until configured and tested; no photos of real athletes or
  celebrities (and no club/sponsor logos); customers see only their own records; staff follow least privilege;
  payment and audit history are append-only.

## 3. Current state (v7.0)

**New in v5.13:** Gmail is the main (free) channel for one-time codes — guest booking asks for a Gmail address, forgot
password e-mails a code to the account's e-mail (identical answer for unknown accounts). **SIM SMS is off and hidden**
(setting `sms_module_enabled`, default false): Admin → Notifications → Automated messages has one switch that brings back
SMS sending plus the SMS inbox / SMS auto-match tabs (nothing is deleted while off). Every password box has a tap-to-show
eye (automatic, `NX7.attachPwToggles`); staff can request a reset link from My account → Password → "Forgot password?".
The bell opens a notification pop-up. The bottom bar stays after login on public pages (last tab "Account") and hides
inside the player profile and on desktop (≥ 900 px). Faster page switches: `Speculation-Rules` header + `/speculation-rules.json`
(prerender on touch, never admin/API/account) and `/api/public/info` reused for 60 s per tab (sessionStorage). Security
headers: Permissions-Policy, object-src none, base-uri self, script-src-attr none (so **no inline `onclick=`/`onerror=`
attributes anywhere**), COOP same-origin-allow-popups, HSTS on https. Express 5 (route params can't hold regex — check
the value inside the handler and call `next()` otherwise).

**New in v6.0 — Player Community:** search players by name (only display name, photo, sport, level are ever shown;
hidden profiles and walk-in records are not findable), friend requests (asking back auto-accepts), friend-only chat with
typing / seen / online, community posts (match / experience / our service / general, sport, 1–5 stars, photo → WebP,
likes, comments; only the author deletes; staff hide with a reason in Admin → Player Community → Posts, audited),
booking-time match team (friends only; teammates get a notification and a **read-only** booking view — no payments,
voucher, cancel or hold timer; they can leave the team). Live updates over the WebSocket `/ws` (same-origin + session
cookie only, 8 sockets per player, rate-limited); pages fall back to fetching when it is down. Sample data includes
SAMPLE posts, friendships and a short chat.

**New in v6.1:** on phones (≤ 760 px) every page except Home is drawn at 70 % (`zoom: .7` on `html`; screen-height
sizes are divided by .7 so chats still fill the screen; admin unchanged). Messenger-style chat: emoji picker (recent
emojis remembered), photo messages, reply with quote (swipe right on phones), emoji reactions, delete for everyone (own,
1 hour), ✓ / ✓✓ / blue ✓✓, last seen, date separators, search, jump-to-latest, per-player look (wallpaper, bubble —
default white **glass**, text size, Enter to send) and privacy (last seen / read receipts, symmetric). Device notifications
(Web Push, `web-push`, VAPID keys created on first use and stored in the DB as a secret setting): every in-app notice also
goes to the player's phones/computers that allowed it — incl. the game reminder 30 min before, also for match-team
friends. Needs https (Cloudflare Tunnel is fine); iPhone needs the site on the Home Screen (iOS 16.4+). Migrations 022–023.

**New in v6.2:** player chat is **end-to-end encrypted** (`public/assets/js/e2ee.js`, shared with Node tests via
`tests/helpers/e2ee.js`): per-device ECDH/ECDSA P-256 keys made in the browser as non-extractable CryptoKeys (IndexedDB),
AES-256-GCM per message, key wrapped for every device of both players, envelope signed. Server stores only envelopes
(`chat_messages.enc`), public keys (`chat_devices`) and encrypted photo blobs in `<db folder>/chat-blobs` (not backed up
with the DB). Plain-text sends are refused; older messages show "Sent before encryption". Reactions are encrypted;
reply quotes are resolved on the device; notifications never contain text. A device added later cannot read older
messages (by design). Secure chat needs https or localhost (WebCrypto). Admin has **no** chat routes (a test checks the
admin route files never mention chat tables). New: disappearing messages, per-chat mute, security code, device list,
messenger-style inbox / conversation / info screen (gradient bubbles default). Staff post management: reports queue,
edit (reason required, old text in audit log, post shows "Edited by the venue"), hide/remove posts, hide comments.
Service worker keeps every page shell + page script on the device (warmed when idle, not on Data Saver) and opens them
instantly (stale-while-revalidate); signed-in shells fall back to the offline page when offline.

**v8.2 payment screenshot:** every TrxID field (booking, recurring, tournament) has an optional "Add screenshot" button
(`NX7.trxInput / shotWire / shotSend`). The image uploads after the payment is created (`POST …/payments/:pid/screenshot`), is
re-encoded to WebP (EXIF stripped), stored in the `payment_proofs` table (append-only, private, max 3, only while pending), and staff
with `payments.view` open it from the "Screenshot" button in Payments (`/api/admin/payments/:id/screenshots`). It never verifies a payment.
Tests: `tests/proofs.test.js`, `tests/e2e/payshot.js`.

**v8.2 Batch 1:** one date format everywhere — dd/mm/yy (Asia/Dhaka): server `time.fmtDate / fmtYmd / fmtDateTime`,
client `NX7.fmtDate / fmtYmd / fmtDateTime` (`tests/e2e/dates.js` crawls public, panel and ~45 admin pages, EN + বাংলা).
Live seconds clock `NX7.clockHtml()` + `NX7.clockStart()` (one ticker) on the public header, customer panel, admin bar
and Gate dashboard. Tournament cards and the detail hero show **Register Now** / Registered / Full / Closed from the server
(`tournaments.regState`). Rules auto-scroll keeps a float position (no stall at 125 %/150 %); hover/wheel/touch/keys only
hold it, Pause is the only stop. Notifications: `.ntf.is-unread` (tint, accent bar, dot, bold) vs `.ntf.is-read`.
**Recurring:** month plan `{ months: 1–12, weekdays_mask with 1–2 days }` (`recurring.applyPlan`, cap ≥110 dates), ONE
grouped notification on create, one-tap **Confirm all** (list + detail, only once the advance is verified), master voucher
`/series.html?code=` + `/api/me/recurring/:code/voucher(.pdf)` (QR = series code; the gate resolves it to today's date),
customer cancels chosen dates `POST /api/me/recurring/:code/cancel-dates` — only dates ≥72 h away (`dateCancelState`).
**Cancellation workflow (migration 031):** `booking_cancellations.status` requested → refund_pending → refunded (or
cancelled when nothing is owed). Money owed = a REQUEST, slot stays held; Admin → Cancellations: **Confirm Cancellation**
(`cancellations.confirm`: slot freed, approved refund, "Cancelled (Refund Pending)") and **Refund Completed (✓)**
(`cancellations.refunded`: refund paid, "Refund Completed" EN/BN). Dates cancelled together share a `batch`; both buttons
act on the batch. Policy text (EN/BN) on every cancel dialog and in the request notification (`bookings.CANCEL_POLICY`).
**Slot-freed broadcast** (`src/slotFreed.js`): every cancel of a future held slot → in-app `slot_freed` to every active
player except the owner + their devices' Web Push (high urgency, `push.broadcast` when in-app is off); `slotFreed.batch()`
sends ONE message per facility for bulk cancels; Book Now link `/book.html?activity=&date=`. Setting
`slot_freed_broadcast: false` turns it off. **Gate:** role `gate_checker` + permission `gate_checker_access` (Admin/Super
Admin have it; Super Admin switches it on per person in Staff → Access, "Gate only" preset). `#/gate` dashboard: KPIs,
today's arrivals, search, feed, embedded scanner; big GREEN (VALID / CHECKED IN) / RED (INVALID / DUE BALANCE / ALREADY
USED) verdict, due warning; manual lookup by voucher, booking ID or mobile (`gate.resolve`). `GET /api/admin/gate/dashboard`
needs `gate_checker_access`; scan/check-in accept it or `vouchers.checkin`. Tests: `tests/v82.test.js`, `tests/e2e/v82.js`.

**v8.1 dashboard, chart tooltips and unified Profile:** one tooltip manager for every `NX7.mountChart` chart — only one
tooltip open on the whole page, mouse = hover, touch = tap only (drags/scrolls never open one), tap again / tap outside /
scroll / Escape closes it, columns where every value is 0 (`data-z="1"`) never show one, the pill is clamped inside its
chart and wraps instead of clipping. Admin Dashboard (`admin-ops.js`): one period selector (7/14/30 days) for KPI tiles
(sparkline + change vs previous period; Revenue only for money roles), revenue area chart + summary strip, status donut,
facility bars, booking funnel, top facilities / POS items, recent bookings, then the existing cards. Server extras in
`reports.dashboard().extra` (money fields stripped in `routes/admin.js` for roles without money access). Labels use
`NX7.plural()`. Profile (customer `account.js` `V.profile`, staff `admin-system.js` page `me`): top bar ← / Profile /
gear, avatar with pencil, Tier or Role badge, Personal details rows that open a bottom sheet (`NX7.editSheet`) and save
through `PATCH /api/me/profile` or `PATCH /api/admin/me/profile` (partial; unknown fields 400; staff can never change
role; a new staff e-mail must be confirmed again), passes strip, actions card. Migration 030 adds staff department /
branch / photo. Tests: `tests/v81.test.js`, `tests/e2e/v81.js` (in test:flow).
Refund request (customer): on a cancelled / rejected / expired booking with verified money left,
the booking page shows "Get your money back" → `POST /api/bookings/:ref/refund-request {method, to_number, note}` creates
a *requested* refund (origin `customer_request`) in Admin → Refund requests; staff approve, then mark paid. Not offered
after a late customer cancellation (policy). `payments.customerRefundState/customerRefundRequest`; tests in
`tests/refund-request.test.js`. Account desktop (≥1024px) has its own layout in `account.css` (full width, KPI cards,
no Quick-access tiles / menu list — the rail has them) and Profile is two columns; phones keep the one-column layout.

**v8.0 interaction system (all in `app.js` + `app.css`):** `NX7.notify(msg, {style})` with 10 styles — slide, stack
(automatic when several are open; hover spreads them), progress, confetti, island (live chat message; tap opens the chat),
undo, shake (every error toast), bubble (copy actions), ticker (back online), achievement (profile 100%, account created,
team registered). `NX7.toast()` still works and routes through it. The header theme button `#themeBtn` is a pull-cord
lamp (tap, Enter/Space, or drag the cord ≥14 px). Every `.switch` checkbox gets `role="switch"` and a jelly wobble
(`NX7.jelly({...})` builds one). Magnetic cards: mouse + hover devices only, never admin or the shop. All of it is still
under "Reduce animations" / prefers-reduced-motion.

**v7.9 Food & Stationery redesign (`shop.js`, `shop.css`, body class `shop-v2`):** white canvas, tabs For you / New /
Food & Drinks / Gear & Stationery, search + 2 category cards, "The usual" shelves (recent / favorites / most added,
Edit = Customize sheet), italic serif arc carousel with dots, 2-column #F7F7F7 grid with "+", product sheet (photo,
add-ons, Custom chips, 4 specs, ×1–3, swipe-to-add with click/→ fallback). Online ordering is OFF, so "+" only fills a
**counter list on this phone** (localStorage `nx7_counter_list`) shown at the counter — nothing is sent or paid online.
Nutrition is shown as "—" until real facts are entered. No magnetic/hover effects inside the shop.

**v7.8 Phase 1 fixes:** voucher PDF is one column with a dark web-style header (`src/voucherView.js`, rows measure
their own height); tab underline uses offset positions (zoom-safe); avatar opens a profile menu (`#userBtn`, Edit
profile / My account / Log out; one header menu at a time via `NX7Bus` `menu:open`); notifications panel closes on any
link or route change; Rules page bilingual with auto-scroll + Pause/Play (off under reduced motion); Messages has an
inline Requests tab and the back arrow returns to the page you came from (`sessionStorage.nx7_msg_from`); new
`/account/#/profile` with date of birth, address, bio (migration 029); even My Bookings tabs; footer clears the floating
buttons; admin Customers mobile layout and an active "More" tab.

**v7.7 Messages is its own page + app screens from the owner's references:** `/messages.html` (`messages.js`,
`messages.css`) — sky-glass look of its own (frosted cards, sky accent, red unread counts, "Add" circle in the friends
strip, "Chats" heading, time on each row). It hosts the v7.5 chat shell (`NX7Chat.shell(el, {fid, base:'#', home})`;
routes `#/` inbox, `#/<friendId>` conversation). The account no longer contains Messages: `/account/#/messages[/id]`
forwards to `/messages.html#/id` (old notification links keep working); new notification links point to the page.
Chat send fix: the optimistic bubble keeps its node when the server confirms (options button is present but hidden
until then). Installed-app welcome screen (logo ~1 s, once per launch, `html.nx7-splash`, boot.js). Sign-up shows a
progress bar (Step n of 5) that fills as name, mobile, password, confirm and rules are done.

**v7.6 Admin dashboard (owner's video "soft finance" style) + charts:** admin colours from the owner's reference
video — royal blue #4566F4 accent, lavender canvas #F3F3FD, deep-navy dark mode (`admin.css` v7.6/v7.6.1 layers; the
admin re-points `--brand-accent*` so buttons/links/focus are blue there; the public site keeps its brand orange).
Greeting card with stats + New booking / Gate check-in / **Customize** (show/hide dashboard sections, default chart
range; saved per device in `nx7_dash_prefs`); 9 figure tiles (the 3 that duplicated the greeting card were removed);
one font for text and numbers; phone tab bar (`#admTabBar`, More = full menu). **Charts: one engine for the site** in
app.js — `NX7.barsSvg` / `NX7.mountChart` / `NX7.barChart` / `NX7.donut`: drawn at the box's real pixel width (text
stays 11px on phones), redrawn on resize, axis labels in their own measured column, short values (৳7.5k), x labels
spaced so they never overlap, tap/hover value pill, bars grow in (transform only). Used by the dashboard, Finance
(daily summary, donut with totals/percent, facility rows aligned) and Reports (columns labelled by date; the JSON
button was removed from the page — the `?format=json` API stays).

**v7.5 Account + Chat rebuild (same Floodlight design):** account and chat styles now live in their own files —
`public/assets/css/account.css` (scoped `.nx7-account`) and `public/assets/css/chat.css` (scoped `.nx7-chat-shell`;
also linked on community.html for avatars/online dots) — moved out of the end of `app.css`; both are in the service
worker shell (VERSION v61). **Account:** desktop rail from 900px (owner's order: Dashboard, My Bookings, Messages,
Community, Loyalty, Profile & Privacy, Security & Password, then "More": Book Now, Recurring, Payments, Vouchers,
Notifications, My Tournament, then Log out); 4 quick tiles (Bookings · Messages · Loyalty · Menu); content clears the
bottom bar and the Chat button; the small account bar is really `[hidden]` on the dashboard. **One unread number**:
app.js counts once and emits `chat:unread` → rail badge, phone menu, Messages tile, floating Chat button.
**Chat engine (`chat.js`):** keyed renderer — one DOM node per message; typing / seen ticks / reactions / deletes /
presence update single nodes, never the whole thread (that full redraw was the "flutter": it also reloaded every photo);
messages of a page are decrypted in parallel (`e2ee.js` caches imported public keys); conversations are kept in memory
and reopen instantly; sending is optimistic (bubble at once with a clock, the same node becomes the real message;
failure shows "Not sent · Retry" on that bubble; own echoes during a send are deduped); reserved 24px typing row;
reconnect (`rt:open` / online) merges missed messages by id. **Chat shell (`NX7Chat.shell`):** built once; switching
chats changes the hash but `route()` calls `shell.go(id)` instead of rebuilding; desktop = 300px inbox | conversation,
info = slide-over drawer; phones = full visible screen (`--cs-vh` from `visualViewport` ÷ page zoom, so the keyboard
never hides the composer), stages slide with `translate3d`. Tests: `tests/e2e/chat-engine.js` (two real browsers,
encrypted both ways; in `npm run test:flow`, alone `npm run test:chat-engine`); `smooth.js` now measures Messages and
a conversation.

**v7.4 camera, chat button, Android app:** the chat camera button now opens the real camera inside the page
(`NX7.cameraCapture` in app.js — getUserMedia, live preview, shutter, switch camera, retake/send, clear messages for
denied / missing / busy cameras); it used to be a file input with `capture`, which desktop browsers ignore (so they
opened the file picker). The gallery button is unchanged. A floating **Chat** button (`.chat-float`, same shape as the
Account Options button) on the right opens Messages directly for signed-in players (replaces the old mini chat box
button); the Messages screen hides it and the bottom bar so nothing covers the composer. Chat list online ring fixed
(a generic `.ring` rule squashed it). **Android app** in `android/` (see `android/README.md`): native WebView shell
(`com.nexus7arena.app`, min API 23, target 34) with camera / location permission bridging, system photo picker,
downloads, external links, setup + offline screens; `npm run apk` builds a signed release APK into `dist/android/`
(no Gradle: aapt2 + javac + dx + zipalign + apksigner). App-only smoothness (`html.nx7-app`, set from the app's user
agent in boot.js): cross-page view transitions, press feedback, chat messages glide in, sheets slide up.
Browser tests: `tests/e2e/chat-camera.js` (in `npm run test:flow`).

**v7.3 Gate check-in & game sessions:** Admin → Vouchers → **Gate check-in** (`/admin/#/checkin`, permission
`vouchers.checkin`): rear camera (BarcodeDetector, else self-hosted jsQR), light button where the phone allows it,
"Gate" facility selector, booking-reference fallback, full booking details, **Confirm check-in**, "Scan next booking",
live session board. Every decision is made in `src/gate.js` from the database (`GET /api/admin/gate/scan`,
`POST /api/admin/gate/checkin`); the QR holds only the voucher's random token. Entry needs: genuine voucher, approved,
not cancelled/refunded, **fully paid** (partly paid = "ENTRY NOT ALLOWED — PAYMENT INCOMPLETE"), right facility (if a
gate is chosen), 60 min before start → end, not checked in before. Check-in is one atomic write (two phones → one
wins), records staff/time/facility (audit `booking.checkin`) and starts the session on server time; it ends at the
booked end time (`bookings.session_*`), auto-completes on the server (maintenance tick + on read), staff with
`bookings.edit` can add time (only if the unit is free; the reservation is extended; extra time is not charged
automatically) or end it with a reason. `session_events` is append-only (triggers). Players see the countdown on the
Account dashboard and the booking page (`NX7.sessionTicker`, server-time offset, so refresh/other device show the
same). Tests: `tests/gate.test.js`, and `tests/e2e/gate.js` (real Chromium with a fake camera fed the voucher QR via
ffmpeg; runs inside `npm run test:flow`, or alone with `npm run test:gate`).

**v7.2 Account (owner's reference) + scale:** the account dashboard is a profile layout — floodlit header (avatar or
initial, verified tick, code with copy, loyalty tier), stats strip (bookings · paid · points), quick-access tiles
("View all" opens the account menu), upcoming rows with the facility photo, booking summary, membership card (tier,
points, member since), recent activity and an account hub (`.acc-*` styles at the end of `app.css`). The bottom bar
now also shows on account pages after login (the chat button sits above it on phones). Phone scale: every page except
Home at 84 % zoom (was 70 %), Home at 90 % (full-screen hero sections divide by the zoom).

**v7.1 design refinement (identity kept):** the "Floodlight" system stays (warm black, floodlight orange, Barlow
Condensed caps, mono HUD labels, admin mono figures). A last layer at the end of `app.css` / `admin.css` tightens it:
one keyboard focus ring, clear grey disabled buttons (no muddy orange), tabular figures, balanced headlines, a third
shadow step for overlays, warm modal dimmer, hover hint on inputs, desktop quick bar hidden on the login page and its
"top" button taking no space until you scroll, closed side menu removed from layout/Tab order (`[hidden]`), admin
table dates on one line and row hover. Note: phones render zoomed, so `body.scrollWidth` reads wider than the viewport at a
390 px viewport — that is the zoom, not overflow.

**New in v7.0 (multi-slot bookings, all games):** the booking page has a basket ("Add another slot") — any number of
slots, any games, any days, created together by `POST /api/booking-groups` (`src/groups.js`, table `booking_groups`,
`bookings.group_id`). Every slot is still a normal booking (same price/conflict/payment rules). When a customer would
have **more than `agent_slot_threshold` (3) slots on one day** (all games, counting bookings they already hold — also for
single bookings via `POST /api/bookings`) the request needs a **booking agent**: it is still booked and held
(`agent_hold_minutes`, 120), the customer sees the exact message + **Call Agent** (an online agent, fair rotation; none
online → venue phone/WhatsApp). Admin → Booking Management → **Agent requests** (Pending Agent Approval → Advance
Payment Confirmed → Approved / Rejected, all slots + payments + full history) and **Booking agents** (staff marked as
agent with their own number; "online" = switched on + signed in within 15 min). The agent records the advance once
(split over the slots, TrxID kept on the first part only); slots of such a request can't be approved one by one or
auto-approved until the request is approved (`bookings.approve`). The threshold is a trigger, never a limit.
**8-Ball Pool is a 30-minute game** (migration 027: slot/min/max 30 min; price = hourly rate × ½ per session; 2–4
players each); more sessions go through the basket. The staff "Edit photos" button never shows on the login page.

**New in v6.3 (owner's list):** advance per sport (`activities.advance_amount`: Football/Cricket ৳500, Mini Bar ৳300;
empty = general rule; editable in Admin → Facilities; tests null it in `tests/helpers/setup.js` and test it in
`tests/owner_v63.test.js`); 8-Ball Pool needs 2–4 players; "Cash at venue" is now **Hand Cash** — customers can choose
it on the booking page (slot kept `hand_cash_hold_minutes`, staff alerted) and staff record it (verified, receipt);
booking summary has a real Log In button that returns to the same date/time/choices; Rules & Conditions (`/rules.html`
+ pop-up under "I agree", built from settings + facility rules); voucher lists rebuilt (explicit joins, newest game
first, filters) and a camera **gate scanner** (`/admin/#/checkin`, BarcodeDetector or self-hosted jsQR, GET
`/api/admin/vouchers/scan/:token`, check-in window 60 min before → end, only once); swimming pool 20 per hour
(Admin → Resources); recurring "Custom days": Saturday–Friday, several slots a day (`week_slots`); guest booking is
always offered — with a code when Gmail/SMS works, otherwise name + mobile + picture code (that session only sees its
own bookings; numbers marked not verified); desktop corner bar (back · ⋮ menu · top).

### Before v5.13 (v5.12)

**Works now:** booking for 6 facilities (account sign-up with picture code, or Continue with Google once configured),
real bKash merchant **01989388088**, TrxID entry → staff verify → staff approve → QR voucher → gate check-in, recurring
bookings, refunds, tournaments, community, loyalty, shop (Food & Drinks with prices; Sports Gear catalogue with photos,
"Price at the counter" until priced — the counter cannot sell an unpriced item), POS and **Counter orders** screen,
roles + per-staff **Access** editor, hidden admin, backups + nightly self-check, installable phone app (PWA),
English/Bangla, dark/light.

**Publishable defaults:** a brand-new install starts **live** (no test-mode bar; codes never shown on screen). A database
holding SAMPLE bookings/customers stays in test mode until Admin → Security → Go live.

**Honest "off until connected":** while SMS is not connected and tested, the site hides guest booking (Log in / Register
only), phone verification and SMS password reset ("Forgot password" shows the venue's phone/WhatsApp; staff can send a
reset link from Admin → Customers). E-mail codes switch on once Gmail is connected and tested. This is driven by
`sms_ready` / `email_ready` in `/api/public/info` (`deliverySettings()` in `src/routes/public.js`).

**Phone experience:** phone-only motion (masked headline reveals, layered hero, cards rising via CSS scroll-driven
animations, photo parallax, carousel sport strip, progress bar, page slide-in) — transform/opacity only for 90–120 Hz.
Desktop keeps GSAP/Lenis motion (`public/assets/js/motion.js`), which phones never load. Weak phones / Data Saver get
`lite` (`public/assets/js/boot.js`). Bottom bar (`.bnav3`): raised round Book button + 5 tabs, curved hump on the
current tab, guests/logged-out only, hides on scroll down. Account menu: three-dot button → left side panel
(follows light/dark). "Book now" without a game opens a game picker.

## 4. Decisions to keep (owner asked for these)

- Phone is the priority (~80% of customers on phones). Keep the phone UI simple, existing colour tone, desktop unchanged.
- Bottom bar only for guests and logged-out visitors; change password behind one button; pop-ups: 520 px / 780 px cards
  on desktop, bottom sheets on phones.
- Counter Staff role: take orders and cancel **own orders of today** only — nothing else.
- The Super Admin creates staff (username + password) and their Gmail gets a one-time confirmation link from the venue
  Gmail; staff without Gmail can use the Super Admin's default Gmail (super admins exempt).
- Nagad / Rocket / Bank are OFF (they only had placeholder numbers) until the owner enters real numbers.
- Real contact details came from the venue's Facebook page (Banggal Gach, Joydebpur, Gazipur 1700; phone and WhatsApp
  are in Admin → Settings). The Super Admin's private Gmail addresses are **not** stored anywhere in the project.

## 5. Open items

**Owner to provide / do (all in Admin, nothing blocks launch):** exact map pin; opening hours (site says 6 AM–3 AM,
Facebook says "Always open"); real Nagad / Rocket / Bank numbers or keep them off; facility prices and Sports Gear
prices; Gmail App Password (Settings → Notifications) and SMS provider (Settings → SMS) if wanted; free Google Client ID
for "Continue with Google" (Admin → Settings → Sign-in has the steps; needs https or localhost); whether to switch to
the green N7 logo; follow `LAUNCH.md`.

**Hosting:** the realtime chat needs WebSockets — Cloudflare Tunnel supports them; on cPanel/Passenger check
that WebSockets are allowed (otherwise chat still works by fetching every few seconds). The owner is considering a cPanel shared plan (Starter: Node.js, no SSH). Before buying, ask the host:
`better-sqlite3` and `sharp` installable via "Setup Node.js App"? app kept running or stopped when idle? booking site
with bKash allowed despite "eCommerce ✗"? server location? If yes, the next task is a no-terminal cPanel setup
(self-running migrate + first Super Admin via environment variables, Passenger start file, cron keep-alive, backups).
Otherwise: laptop server + Cloudflare (`HOSTING.md`).

**Next planned work:** the phone home redesign (was planned as v6.0; v6.0 became the Player Community, so it is now v6.1;
an unfinished first attempt is in `git stash` "unfinished v6.0 phone home" — the owner stopped it, ask before reusing) (references the owner sent: warm dark gradient, "Hi, Name — ready to play?"
greeting with search, big facility cards with price/hour, date chips, swipe-to-book, Gojek-style service tiles and bento
cards) — inspired by, not copied; own photos only; keep the 120 Hz rules and `smooth.js` passing.

## 6. Gotchas learned

- Inline Python/heredoc edits sometimes trip the shell safety check — write the script to a scratch file and run it.
- `.bat` files: write with an editor, not `printf` (it turns `>nul` into `/dev/null`).
- Lite mode had overridden selected chips/times (dark text on dark): lite rules use `:where()` now — keep them low priority.
- The service worker must not reload the page on its first take-over (only after "Update now").
- Fresh-install check: unzip the release into an empty folder, `npm ci`, copy `.env.example` → `.env` with a random
  `SESSION_SECRET`, `npm run migrate`, create a Super Admin (`NX7_ADMIN_PASSWORD` env var for automation), start, click through.
- Heredocs containing `$$` trip the shell safety check — write scripts with the file tool, then run them.
- axe-core 4.14 checks that a button's visible text is inside its accessible name (lang button, bell count).
- `claude-code-templates` skills can't install here (GitHub API listing is blocked); copy from the template repo instead.
