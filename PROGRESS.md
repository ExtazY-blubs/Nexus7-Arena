# Nexus7 v2 — build progress

Sources: `NEXUS 7 – Complete Website & Facility Management System Blueprint` (30 pages, incl. §32 enhancements) wins for
features/layout; Build Instructions 1 & 2 win for rules (security, payments, one reservation system). Base: v1.3 code.

Legend: [x] done · [~] in progress · [ ] next

**STATUS: 100% — all checklist items done (session 5).** See STATUS.md for the page/menu table, assumptions and what the owner must provide.

## 0. Foundations
- [x] PROGRESS.md checklist (this file)
- [x] Migration 005: facility model (Mini Bar 01/02, Badminton Court 01, Board 01/02, pool capacity), 6:00–03:00 business day
- [x] Roles table + editable role permissions (Super Admin), roles: super_admin, admin, manager, accountant, booking_staff, sales_staff, viewer
- [x] ID formats N7-CUS/BKG/VCH/PAY/INV/TUR-YYYYMMDD-XXXX (server-side, unique)
- [x] 15-minute temporary hold; TrxID submit stops the timer (§32.1)
- [x] Booking statuses incl. No Show; payment status separate
- [x] Sample data seed (labelled SAMPLE) + one-command reset (`npm run sample:reset`, `npm run reset:clean`)

## 1. Design system
- [x] Tokens: forest #102D25, lime #B7F34A, midnight #101713, ivory #F4F6F2; dark + light; glass + solid fallback (lite)
- [x] Brand in ONE place: /public/brand (logo-mark.svg, logo-lockup-dark.svg, logo-lockup-light.svg, favicon, icon-192/512, share image) + Logo component
- [x] Motion: transform/opacity only, reduced-motion + "Reduce animations" switch, sliding nav pill, bouncy slots, confetti, counters
- [x] Icons, illustrations, empty-state artwork, charts (SVG)
- [x] /styleguide (hidden) with all components and states in both themes

## 2. Public website (EN/BN, 360–1440+)
- [x] Home: hero slideshow, logo, facility overview, sports, featured services, booking CTA, upcoming tournaments, shop & refreshments, player community, contact, location & map, social links, footer
- [x] Facilities list + facility details (images, description, pricing, available time, rules, features, Book Now)
- [x] Public availability board (available / booked / pending-hold, pricing, products, events; no personal data)
- [x] Shop & Refreshments (products, availability: available / low stock / sold out / unavailable)
- [x] Tournaments list + detail (fixtures, points table, teams, leaderboard, registration)
- [x] Player community (requests public; create/join for customers)
- [x] About / contact / location & directions
- [x] Onboarding, PWA install, offline page, 404
- [x] Customer login, register (name, mobile, email, password, confirm, photo), forgot/reset password, mobile OTP & email verification
- [x] Guest mode: name + mobile → OTP → book → track with booking ID + verified mobile; claim to account later (§8)
- [x] OTP rate limiting + human check (§32.4)

## 3. Booking flow
- [x] All activities: Football, Cricket, Mini Bar (01/02), Badminton, 8-Ball Pool (Board 01/02), Swimming (capacity)
- [x] Shared-turf rules enforced in one reserve() (DB level, BEGIN IMMEDIATE)
- [x] Steps: facility → date → slot → resource → details → summary → advance payment → verification → approval → voucher
- [x] Coupons, automatic discounts, loyalty redemption in server quote
- [x] Recurring booking: daily / weekly / every 15 days / monthly / custom; per-occurrence rows; min advance = 3 slots
- [x] Success animation (confetti/check)

## 4. Payments
- [x] Manual TrxID flow (never auto-verified by TrxID alone), partial payments, due tracking
- [x] SMS auto-match kept (exact TrxID+provider+amount)
- [x] Refunds: 72-hour rule, admin approval, one refund per booking (DB), recurring per occurrence
- [x] Vouchers: all §14 fields, PDF + print + QR; only after approval

## 5. Customer panel
- [x] Dashboard (welcome, info, upcoming, active, pending payment, history, vouchers, loyalty, tournaments, notifications, quick book)
- [x] My Bookings · Recurring · My Payments · My Vouchers · Notifications · Player Profile · My Tournament · Loyalty · Settings · Logout
- [x] Mobile bottom nav with central Book Now

## 6. Admin panel (A–P)
- [x] A Dashboard: overview KPIs + quick actions + charts
- [x] B Booking mgmt: all, new, calendar, slot mgmt, approval, history, cancellation
- [x] C Facility mgmt: per facility, resources, maintenance schedule, hours, closures, holidays/events
- [x] D Customers: all, guests, details, history, verification, status (block/unblock), reset link
- [x] E Payments: all, verification, pending, due, refunds, reports
- [x] F Recurring: list, schedule mgmt, advance payment, reports
- [x] G Vouchers: all, approval, search, print/download, QR check-in
- [x] H Additional items: categories, products, POS, sales history, inventory, purchases, sales reports, P&L, shifts & cash drawer (§32.5)
- [x] I Tournaments: create, teams, players, fixtures (generator, group + knockout), results, points table, winner
- [x] J Player community: profiles, requests, moderation, rating & review (disabled by default)
- [x] K Discount & loyalty: discounts, coupons, loyalty points, rewards
- [x] L Financial: revenue, expenses, booking/product/tournament revenue, financial reports
- [x] M Staff & roles: staff, roles, permissions matrix, staff activity, invites
- [x] N Notifications: customer, payment, reminders, system; providers (honest "not connected")
- [x] O Reports & analytics with CSV export
- [x] P Security & settings: general, facility, pricing, payment, notification, security (2FA optional, sessions), audit logs, backup & recovery, Brand (logo/favicon/colors live preview)
- [x] SMS Inbox (kept), Media manager (upload / crop / replace / restore; placeholders flagged)

## 7. Images
- [x] Unsplash (then Adobe/Canva) photos → /public/images, WebP, 3 sizes, width/height, lazy, EN/BN alt
- [x] CREDITS.md

## 8. Tests & QA
- [x] Unit/API: overlap & concurrency, half-turf rules, pricing, permissions, isolation, guest tracking, payments, SMS, refunds, recurring, POS stock, tournaments
- [x] Crawler: every route + menu at 360/768/1440, no console errors / broken links
- [x] Clean-folder install test from README

## 9. Packaging
- [x] README (install, run, super admin, backup, Wi-Fi, Cloudflare Tunnel, swap logo)
- [x] nexus7-v2.zip + standalone preview zip

## Notes / decisions log
- Backend modules written (session 1): migrations 005/006, permissions (DB roles), media, brand, messaging (honest outbox),
  otp (+built-in human check, optional Turnstile), discounts/loyalty, bookings v2 (72h cancel, no-show, display status),
  payments v2 (payables: booking | recurring | team; refunds one-live-per-booking), recurring, tournaments, shop/POS/shifts,
  community, reports/finance/CSV, totp; routes: public, auth (customer+guest OTP+staff 2FA/invite), customer panel,
  admin (+adminOps, adminShop, adminSystem). Server boots on a fresh DB. OLD TESTS NEED UPDATING (API changes).
- Brand name: business_name default "Nexus7 Arena" (user's earlier rename); placeholder logo text "Nexus7" as instructed.
- Guest tracking now requires mobile OTP (blueprint rule 18); the old 6-digit PIN is no longer issued.
- POS sales require an open shift (cash drawer reconciliation, §32.5).
- Session 2: images done (30 photos -> 32 slots, WebP 3 sizes, CREDITS.md; images.unsplash.com allowed in env). Design system written
  (tokens.css, app.css, boot.js, app.js core). Public pages written: home, facilities, facility, availability, book, booking,
  track, voucher, login, shop, tournaments, tournament, community, about, 404, offline (HTML generated from one template).
- Session 3: account.js (customer panel) done; admin: login, core (router/nav A–P/forms/crop upload), admin-ops.js (A–G) done.
- Session 4: admin-biz, admin-system, i18n, styleguide, sw.js done; create-admin uses DB roles; scripts/sample-data.js + reset.js (verified on fresh DB).
- NEXT: crawler + fixes, tests rewrite, README, packaging.
- DONE EARLIER: admin-biz.js (H–L), admin-system.js (M–P, SMS, media, brand), i18n.js (all keys EN/BN), styleguide.js, sw.js, server route cleanup
  (/sport/:code), sample data + reset scripts, tests, crawler, README, packaging.
- OLD NEXT: images (Unsplash) -> design system -> public pages -> booking -> customer panel -> admin SPA -> sample data -> tests -> crawler -> packaging.
- Session 5: sample-data.js + reset.js (`sample:reset`, `reset:clean`); UI crawler tests/e2e/crawl.js (`npm run test:ui`);
  fixes found by the crawl: shadowed `h` in art() (every page crashed), photos loaded before info() (now awaited), grid blowout on
  /book at 360/768 (min-width:0), header overflow on phones (public + admin), "coming soon" strings, disabled slots as <span>,
  styleguide frame-src, SQL ambiguity in financial report + media list, product placeholder art, hero padding/eyebrow contrast,
  icon default size (testbar icon blew up). Tests rewritten for v2 (guest OTP, IDs, unit names, roles) + tests/v2.test.js (12 new).
  Results: npm test 52/52; test:ui 381 page views, 0 problems. README rewritten; STATUS.md; offline preview regenerated from the
  real pages (scripts/build-preview.js -> standalone/); SW cache v6; package 2.0.0.
- Connector note: Canva/Adobe were used only for stock licensing (session 2); no extra graphics needed — illustrations are SVG.
- Clean-folder install test (session 5): unzipped dist/nexus7-v2.zip into an empty folder, followed README only:
  `npm install` (126 packages) → `.env` from example + secret → `npm run migrate` (6 migrations) → `npm run create-admin` →
  `npm start`: /, /book.html, /admin/, /api/public/info, manifest, brand theme, stock images, /styleguide, /sw.js all 200;
  Super Admin login 200; overview, media, brand and financial report APIs 200.

## v2.1 (owner request: logo, one-click photo change, premium iOS-style glass)
- [x] Owner's logo sheet traced to vector SVG (potrace, colour layers) in 4 styles: public/brand/variants/{shield,circle,hex,frame}-{mark,lockup-dark,lockup-light}.svg
- [x] Shield applied as default; Admin → Brand "Logo style" picker (POST /api/admin/brand/variant/:name, brand.manage, audited); app icons on dark glass tiles; share image uses the wordmark
- [x] Old N7 placeholder installs auto-upgrade to the owner's logo on start (uploaded logos are never touched)
- [x] On-site "Edit photos" for staff with media.manage (info.photo_editor): per-photo Change button + page photo panel, upload -> auto-crop -> live
- [x] Admin → Media "Upload & replace" one click (auto-crop) next to "Crop & replace"
- [x] Liquid-glass layer: material tokens, specular sheen, pointer light, liquid press, floating capsule header over photo heroes, glass tab bar/drawer/sheets/toasts/inputs/tiles, ambient drift; fallbacks (.lite, no backdrop-filter, reduced transparency, reduced motion)
- [x] Tests: 54/54 (2 new); UI crawl clean at 360/768/1440; e2e browser check of Edit photos (changed + persists after reload, 0 console errors)

## v2.2 (owner request: check everything, start after restart, hide admin)
- [x] Hidden admin: src/adminGate.js — secret entrance /manage-xxxxxxxxxxxx (or ADMIN_PATH), HttpOnly gate cookie (HMAC of the path), /admin + /api/admin = 404 otherwise; public footer "Staff login" link removed; robots.txt; invite/reset links use the secret path; Security page shows/copies it, Super Admin can rotate; reset keeps the address
- [x] Autostart: scripts/autostart.js (Windows Startup + hidden restart loop, macOS LaunchAgent KeepAlive, Linux systemd Restart=always + linger), npm run autostart:on|off|status, double-click .bat files
- [x] Fixed duplicate id="hc" in the human check (label now targets the input)
- [x] Checks: npm test 55/55 · test:flow 11/11 real-browser journeys · test:ui 384 views + 208 links/assets, 0 problems

## v2.3 (owner request: glass/animation quality, lag, colours; GitHub)
- [x] tests/e2e/perf.js: before — up to 100 % dropped frames (Book, desktop), 22 hidden sections after a fast scroll; after — 0 % / 0
- [x] Blur only on floating chrome; cards/tiles use translucent fill + sheen (same look, no per-frame blur); still ambient layer;
      transform-only hover; reveal-on-scroll rewritten (rAF scroll check, nothing skipped by fast flicks, page-end rule)
- [x] tests/e2e/contrast.js (pixel-accurate WCAG): fixed 20 combinations — muted/bad tokens (dark), badges on photo heroes,
      header tint over bright photos; scoping bug (:root override leaking into light theme) caught and fixed
- [x] Found & fixed: bottom tab bar pushed off-centre by a transform override (crawler now checks floating chrome position);
      seam under the home hero (now dissolves into the page)
- [x] git repository initialised (main); .gitignore excludes .env, data, backups, logs, uploads, dist, node_modules
- [x] tests/e2e/a11y.js (axe-core): fixed 5 critical/serious + 5 moderate rules -> 0 findings on 30 pages
- [x] Home hero seam fixed without a mask (mask on the moving slideshow cost 17 % frames); stock-photo tag readable again
- [x] Nightly self-check at 02:05 Dhaka (src/nightly.js): integrity + FK check, verified backup, tidy-up, brand/photo/page self-test, disk space; results in Admin → Backup & recovery + staff notification; manual "Run check now"; never touches bookings
- [x] Fixed: hidden table-header label widened the admin bookings page at 768px (sr-only escaped the scroll box)
- [ ] Push to GitHub — waiting for the owner to connect GitHub (no repository access in this session)

## v3.0 — merge with the owner's Google AI Studio site
- [x] Their full source archived unchanged in reference/ai-studio/ (30 files) + feature map README
- [x] Migration 007: facility texts EN/BN, normal/peak/weekend (Fri+Sat) rates + peak hours for all 6, swimming cap 25,
      contact/address/map, payment accounts, 8-item menu with stock, promo codes (public), loyalty tiers
- [x] Loyalty tiers (Bronze Member / Silver Squad / Gold Captain, thresholds editable) in customer panel, home, admin filter
- [x] Home: Offers & promo codes section + loyalty tiers band; hero copy from their site
- [x] Continue with Google (GIS + server-side tokeninfo verification; hidden until a Client ID is set)
- [x] Super Admin exports: database JSON (secrets removed), codebase Markdown
- [x] Booking detail: one-click "Collect full due (cash)"
- [x] Typography: Outfit + Plus Jakarta Sans (self-hosted), voucher PDF font updated
- [x] Tests: weekend pricing isolated in test setup; 3 new tests (merge, Google, exports)

## v3.1 — installable mobile app (PWA), gradient glass
- [x] Full manifest: id, display_override, categories, launch_handler, 4 shortcuts, screenshots (3 narrow @2x + 1 wide)
- [x] iOS/Android head tags on all pages (standalone, black-translucent status bar, per-theme theme-color)
- [x] App mode (display-mode standalone / iOS navigator.standalone): safe-area aware gradient-glass app bar + tab bar,
      no overscroll bounce, website-only parts hidden; page-to-page view transitions (reduced-motion aware)
- [x] Gradient-glass install sheet (Android one-tap, iPhone Share → Add to Home Screen steps), 14-day snooze, appinstalled toast
- [x] Service worker waits for "Update" instead of silently swapping; update bar in the app
- [x] scripts/pwa-screenshots.js; tests/e2e/pwa.js — 19/19 (Chrome reports installable, assets sized correctly, offline, app mode)

## v3.2 — clean admin redesign + owner's AI Studio admin merged
- [x] Flat, minimal admin shell: 16-module sidebar (no A–Z grouping), per-module tabs, live pending badges (30 s),
      header with role badge, business clock, Sync, Backup DB / Download code (Super Admin & Admin), theme, public site, user menu
- [x] Dashboard like the owner's design: 12 KPI tiles, booking trend (7D/14D/30D), facility revenue bars, revenue streams & net
      position, quick operations, coming up, live right now
- [x] Facility "Rates & capacity" quick modal (normal / peak window past midnight / weekend Fri–Sat / capacity / open-closed)
- [x] POS: member lookup by mobile (tier & points), redeem points, cash tendered + change; void reverses points (append-only)
- [x] Products: +10 restock, −1 damaged, show/hide on website in one click
- [x] Customers: loyalty KPI cards (registered, points pool, per-tier counts), award/redeem points, Loyalty CSV
- [x] Reports: All time / Today / 7D / 30D presets, JSON download, Print / Save as PDF; new Customer loyalty report
- [x] Fixes found while testing: closed mobile drawer was still keyboard-focusable; POS member lookup error; light-theme chip contrast;
      dashboard heading order
- [x] Tests: new merged-admin test (60 unit tests); crawler follows the new flat menu
- [x] Food & drink photos for 16 menu items (free Unsplash licence, credits in public/assets/menu/CREDITS.md), tagged "Stock photo";
      migration 009 fills only items without a photo, so uploaded photos are never replaced

## v3.3 — minimal classic design
- [x] Liquid-glass look replaced by a calm classic layer: solid surfaces, hairline borders, no glow/gradients/sheen/drifting colour,
      flat buttons, Playfair Display serif headlines (self-hosted), pitch mark (halfway line + centre spot) on section labels
- [x] Installed app uses the same design as the website (only safe-area spacing differs); install screenshots regenerated
- [x] Menu photos replaced with a dark, classic set (16 items, one shared colour grade, Unsplash licence, credited)
- [x] Admin "Menu & products": Add menu item (asks for a photo right after), description shown per item with quick "Edit description" (EN + BN)

## v3.4 — photo backgrounds, wider desktop
- [x] Every public page sits on a ~50 % blurred venue photo (sports-brand look) under a theme tint; made on the server from the
      current photo in that slot (/bg/<slot>.webp, cached), so Admin → Media changes carry through. Page → photo: turf, booking, café,
      tournaments, community, location
- [x] Desktop: content up to 1360 / 1520 / 1680 px wide (1280 / 1600 / 1920 screens) and slightly larger type on big screens;
      facilities always 3 + 3
- [x] Tabs, switches and the test-mode bar get solid backing over photos; all text still WCAG AA in both themes
- [x] v3.4.1 fix: "session security token expired" — a token left from an older install/secret is now replaced automatically
      (every page read refreshes it, a refusal carries a fresh one and the page retries once silently); COOKIE_SECURE cookies are
      only marked Secure on HTTPS visits, so the Wi-Fi/localhost address keeps working after go-live

## v3.5 — bigger, professional facility layout
- [x] One shared facility card (home + facilities page): large photo with name + rates (mono) over it, description, hours/peak line,
      footer "View rules & details · Next free · Book Now"; layout 2 wide feature cards + 4 (or 3 across when filtered)
- [x] Section headers: big title left, lead text + action right; larger headings, roomier bands, 4-across menu cards on desktop

## v4.0 — "Floodlight" redesign (inspired by the owner's two reference sites)
- [x] Palette: warm black #0F0C0A, cream #F3EDE4, espresso #24170F, floodlight orange #FF6A2B (migration 010 moves installs still on
      the old default colours; colours changed in Admin → Brand are kept); text accents lighter on dark/photos, burnt orange on cream
- [x] Condensed uppercase headlines (Barlow Condensed), monospace HUD labels numbered 01 / 02 / … on the home page
- [x] Hero: golden spotlight, warm cinematic grade, orange second line, mono CTAs, "Scroll to explore" cue
- [x] Popular sports strip (tall photo tiles → booking), warm amber-graded blurred page backgrounds, orange-edged hover

## v4.1 — header & dock, logo in brand colours, new banners
- [x] Edge-to-edge header (transparent over photos, solid when scrolled), bigger logo, centred mono nav with sliding orange underline,
      quiet icon buttons + one strong Book button; phone dock with orange active marker and square Book button
- [x] Logo follows the brand colours (lime → accent, deep greens → brand dark); favicon/app icons re-rendered; Admin → Brand switch
      "Logo uses the brand accent colour" (off = original lime); recolours again whenever brand colours change
- [x] New banner photos (5 home slides + booking, tournaments, community, location) — floodlit night scenes, Unsplash licence,
      warm grade; registered as v4 stock (owner uploads untouched)
- [x] v4.2 bigger: base text 17 / 18 / 19 / 20 px (phone / laptop / large / full HD), content up to 1440 / 1600 / 1760 px wide,
      larger header (84 px), logo, buttons, inputs, chips, sport tiles, facility cards and phone dock; compact header variants so a
      signed-in customer's extra icons still fit at 360 px and 1440 px
- [x] v4.3: owner's Gemini-made banners (10: 5 home slides + booking, tournaments, community, location, shop) installed as v5 defaults
      (WebP 480/960/1376, owner uploads untouched); no picture tags on the site (photos_are_stock off by default, migration 011;
      Admin → Settings can switch "Stock photo" / "AI image" tags back on); old v4 banner files removed
- [x] v4.4: small "Staff login" link at the bottom of every public page → /staff-login → admin login (staff still sign in with
      password/2FA; /admin alone still 404s); Admin → Settings switch "Show Staff login link" (on)

## v5.0 — cinematic website + studio admin (owner's references)
- [x] Motion layer (assets/js/motion.js): GSAP + ScrollTrigger + Lenis self-hosted under /vendor (CSP-safe); loaded only on the
      public site and only when motion is allowed (not for reduced motion / lite devices)
- [x] Lenis smooth scroll (slow, weighted; paused while menus/dialogs are open), fullscreen hero with intro and parallax depth
      layers, page-banner parallax, slow heading/photo reveals, "Under the lights" image-expansion section (framed → full screen),
      cursor follower (VIEW/BOOK on photos) and magnetic primary buttons on desktop
- [x] Admin "studio" look from the owner's dashboard references: light warm-grey canvas, white rounded cards, dark hero KPI card,
      big numbers, floating rail with black active pill, pill tabs, black pill buttons, greyscale charts; dark studio variant;
      admin remembers its own theme (light by default); admin keeps its data-dense text size
- [x] Contrast test now also covers the admin's dark studio theme
- [x] v5.1 colourful + richer motion: word-by-word masked headline reveals (hero, page banners, section titles), photo wipes
      (composited cover, not clip-path), layered floating "Live booking" card in the hero, near-fullscreen page banners,
      colourful outlined sports marquee (scroll-velocity speed + lean on desktop, CSS on touch); admin studio now colourful
      (orange hero tile + active pill, multi-colour charts, colour dots on KPI tiles); perf 0–1% dropped frames
- [x] v5.1.1 fix: "Staff login" now goes straight to /admin/login.html (one hop). Before, it went to /admin/, whose script
      redirected to the login page a moment later — that late redirect could override a visitor's next click (found by the
      crawler: after visiting the footer links, opening Home landed on the admin login). Crawler prints page state on failure.

## v5.1.2 — keep every version
- [x] CLAUDE.md: standing rule — never delete or rewrite history; every release recorded in VERSIONS.md
- [x] `npm run release -- X.Y "what changed"`: bumps version, commits, tags, adds a VERSIONS.md row (download zip / view code)
- [x] VERSIONS.md: all 19 earlier versions with links to their exact commits, newest first
