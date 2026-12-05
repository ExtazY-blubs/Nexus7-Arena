# API_MIGRATION_MAP — Express → Hono (Cloudflare Workers)

Generated from the route files of v8.5.1 (read-only scan). **359 routes.** Target: the **same method + path + JSON**
in Hono, so the existing frontend, PWA and Android wrapper need no change (see HOSTING_COMPATIBILITY.md for why the API is
served on the same origin under `/api/*`).

Columns: *Guards* = what the Express route enforces today (auth / permission / rate limit) and must keep.
*Notes*: **R2** file goes to R2 instead of disk/DB blob · **CPU⚠** may exceed the 10 ms free CPU budget → batch, stream or
move to browser · **hash⚠** password hashing (see HOSTING_COMPATIBILITY §3) · **Brevo** mail goes through Brevo ·
**OCR→browser** OCR moves to the browser · **realtime** WebSocket/live · **replaced** PC-only feature replaced (see FEATURE_INVENTORY).

Every route also keeps the global middleware of today: CSRF check (`auth.csrfProtect`), `Cache-Control: no-store`, JSON
errors `{ error, message }`, security headers, hidden-admin 404.

## Public API (33)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| ALL | `/api/cron` | server.js:90 |  |  |
| GET | `/api/csrf` | src/routes/public.js:56 |  |  |
| GET | `/api/public/reviews` | src/routes/public.js:59 |  | realtime |
| GET | `/api/public/info` | src/routes/public.js:61 |  |  |
| GET | `/api/public/home` | src/routes/public.js:76 |  |  |
| GET | `/api/public/days` | src/routes/public.js:91 |  |  |
| GET | `/api/public/availability` | src/routes/public.js:119 |  |  |
| GET | `/api/public/board` | src/routes/public.js:131 |  |  |
| GET | `/api/public/next-free` | src/routes/public.js:154 |  |  |
| POST | `/api/public/quote` | src/routes/public.js:166 |  |  |
| POST | `/api/bookings` | src/routes/public.js:218 | rate-limited |  |
| POST | `/api/booking-groups/check` | src/routes/public.js:245 | rate-limited |  |
| POST | `/api/booking-groups` | src/routes/public.js:252 | rate-limited |  |
| GET | `/api/booking-groups/:code` | src/routes/public.js:262 |  |  |
| GET | `/api/public/agent` | src/routes/public.js:272 | rate-limited |  |
| GET | `/api/bookings/:ref` | src/routes/public.js:276 |  |  |
| POST | `/api/bookings/:ref/payments` | src/routes/public.js:299 | rate-limited | R2 |
| POST | `/api/bookings/:ref/bkash` | src/routes/public.js:309 | rate-limited |  |
| GET | `/api/pay/bkash/callback` | src/routes/public.js:317 | rate-limited |  |
| POST | `/api/bookings/:ref/hand-cash` | src/routes/public.js:322 | rate-limited |  |
| POST | `/api/bookings/:ref/refund-request` | src/routes/public.js:327 | rate-limited |  |
| POST | `/api/bookings/:ref/cancel` | src/routes/public.js:333 |  |  |
| POST | `/api/guest/track` | src/routes/public.js:341 | rate-limited |  |
| GET | `/api/guest/bookings` | src/routes/public.js:351 |  |  |
| GET | `/api/vouchers/:ref` | src/routes/public.js:359 |  |  |
| GET | `/api/vouchers/:ref/pdf` | src/routes/public.js:366 |  | CPU⚠ |
| GET | `/api/public/products` | src/routes/public.js:374 |  |  |
| GET | `/api/public/tournaments` | src/routes/public.js:377 |  |  |
| GET | `/api/public/tournaments/:code` | src/routes/public.js:378 |  | hash⚠ |
| GET | `/api/public/community` | src/routes/public.js:388 |  |  |
| GET | `/api/public/push-key` | src/routes/public.js:394 |  |  |
| GET | `/api/public/community/posts/:id/comments` | src/routes/public.js:395 |  |  |
| POST | `/api/recurring/preview` | src/routes/public.js:398 | customer |  |

## Customer auth (17)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| GET | `/api/auth/human-check` | src/routes/authRoutes.js:26 |  |  |
| GET | `/api/auth/captcha` | src/routes/authRoutes.js:29 | rate-limited | hash⚠ |
| POST | `/api/auth/register` | src/routes/authRoutes.js:31 | rate-limited | hash⚠ |
| POST | `/api/auth/login` | src/routes/authRoutes.js:72 | rate-limited | hash⚠ |
| POST | `/api/auth/google` | src/routes/authRoutes.js:91 | rate-limited | hash⚠ |
| POST | `/api/auth/logout` | src/routes/authRoutes.js:118 |  | R2 |
| GET | `/api/auth/me` | src/routes/authRoutes.js:120 |  |  |
| POST | `/api/auth/password` | src/routes/authRoutes.js:126 | customer | hash⚠ |
| POST | `/api/auth/forgot` | src/routes/authRoutes.js:140 | rate-limited |  |
| POST | `/api/auth/reset` | src/routes/authRoutes.js:158 | rate-limited | hash⚠ |
| POST | `/api/auth/verify/start` | src/routes/authRoutes.js:184 | customer; rate-limited |  |
| POST | `/api/auth/verify/confirm` | src/routes/authRoutes.js:190 | customer |  |
| POST | `/api/auth/guest/start` | src/routes/authRoutes.js:199 | rate-limited | hash⚠ |
| POST | `/api/auth/guest/verify` | src/routes/authRoutes.js:217 | rate-limited |  |
| POST | `/api/auth/guest/quick` | src/routes/authRoutes.js:235 | rate-limited | hash⚠ |
| POST | `/api/auth/guest/end` | src/routes/authRoutes.js:249 |  |  |
| POST | `/api/auth/link-guest-bookings` | src/routes/authRoutes.js:252 | customer |  |

## Customer API (/api/me) (65)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| GET | `/api/me/overview` | src/routes/customer.js:27 | customer |  |
| GET | `/api/me/bookings` | src/routes/customer.js:56 | customer |  |
| GET | `/api/me/payments` | src/routes/customer.js:80 | customer |  |
| GET | `/api/me/vouchers` | src/routes/customer.js:89 | customer |  |
| GET | `/api/me/notifications` | src/routes/customer.js:94 | customer |  |
| POST | `/api/me/notifications/read` | src/routes/customer.js:99 | customer |  |
| POST | `/api/me/reviews` | src/routes/customer.js:106 | customer | realtime |
| PATCH | `/api/me/profile` | src/routes/customer.js:111 | customer |  |
| POST | `/api/me/profile/photo` | src/routes/customer.js:139 | customer | R2 |
| DELETE | `/api/me/profile/photo` | src/routes/customer.js:147 | customer | R2 |
| GET | `/api/me/summary` | src/routes/customer.js:152 | customer |  |
| GET | `/api/me/recurring` | src/routes/customer.js:161 | customer |  |
| GET | `/api/me/recurring/:code` | src/routes/customer.js:165 | customer |  |
| POST | `/api/me/recurring` | src/routes/customer.js:170 | customer |  |
| POST | `/api/me/recurring/:code/payments` | src/routes/customer.js:175 | customer | R2 |
| POST | `/api/me/recurring/:code/cancel` | src/routes/customer.js:182 | customer |  |
| POST | `/api/me/recurring/:code/cancel-dates` | src/routes/customer.js:188 | customer |  |
| GET | `/api/me/recurring/:code/voucher` | src/routes/customer.js:194 | customer |  |
| GET | `/api/me/recurring/:code/voucher.pdf` | src/routes/customer.js:199 | customer | CPU⚠ |
| POST | `/api/me/recurring/:code/change` | src/routes/customer.js:206 | customer |  |
| GET | `/api/me/players/search` | src/routes/customer.js:216 | customer |  |
| GET | `/api/me/friends` | src/routes/customer.js:217 | customer |  |
| POST | `/api/me/friends/request` | src/routes/customer.js:218 | customer |  |
| POST | `/api/me/friends/:id/respond` | src/routes/customer.js:219 | customer |  |
| DELETE | `/api/me/friends/:id` | src/routes/customer.js:220 | customer |  |
| GET | `/api/me/chat/:friendId` | src/routes/customer.js:221 | customer |  |
| POST | `/api/me/chat/:friendId` | src/routes/customer.js:222 | customer |  |
| POST | `/api/me/chat/:friendId/read` | src/routes/customer.js:223 | customer |  |
| GET | `/api/me/push` | src/routes/customer.js:226 | customer |  |
| POST | `/api/me/push/subscribe` | src/routes/customer.js:227 | customer |  |
| POST | `/api/me/push/unsubscribe` | src/routes/customer.js:228 | customer |  |
| POST | `/api/me/push/test` | src/routes/customer.js:229 | customer |  |
| GET | `/api/me/chat-prefs` | src/routes/customer.js:230 | customer |  |
| PUT | `/api/me/chat-prefs` | src/routes/customer.js:231 | customer |  |
| GET | `/api/me/e2ee/devices` | src/routes/customer.js:233 | customer | hash⚠ |
| POST | `/api/me/e2ee/devices` | src/routes/customer.js:234 | customer | hash⚠ |
| DELETE | `/api/me/e2ee/devices/:deviceId` | src/routes/customer.js:235 | customer |  |
| GET | `/api/me/e2ee/keys/:friendId` | src/routes/customer.js:236 | customer |  |
| POST | `/api/me/chat-blob` | src/routes/customer.js:237 | customer | R2 |
| GET | `/api/me/chat-blob/:id` | src/routes/customer.js:238 | customer | R2 |
| POST | `/api/me/chat/messages/:id/react` | src/routes/customer.js:239 | customer |  |
| DELETE | `/api/me/chat/messages/:id` | src/routes/customer.js:240 | customer |  |
| PUT | `/api/me/chat/:friendId/disappearing` | src/routes/customer.js:241 | customer |  |
| PUT | `/api/me/chat/:friendId/mute` | src/routes/customer.js:242 | customer |  |
| GET | `/api/me/posts` | src/routes/customer.js:243 | customer |  |
| POST | `/api/me/posts` | src/routes/customer.js:244 | customer |  |
| POST | `/api/me/posts/image` | src/routes/customer.js:245 | customer | R2 |
| POST | `/api/me/report` | src/routes/customer.js:249 | customer | CPU⚠ |
| DELETE | `/api/me/posts/:id` | src/routes/customer.js:250 | customer |  |
| POST | `/api/me/posts/:id/like` | src/routes/customer.js:251 | customer |  |
| POST | `/api/me/posts/:id/comments` | src/routes/customer.js:252 | customer |  |
| DELETE | `/api/me/bookings/:ref/team/:memberId` | src/routes/customer.js:253 | customer |  |
| POST | `/api/me/bookings/:ref/team` | src/routes/customer.js:258 | customer |  |
| GET | `/api/me/player` | src/routes/customer.js:264 | customer |  |
| PUT | `/api/me/player` | src/routes/customer.js:265 | customer |  |
| GET | `/api/me/community` | src/routes/customer.js:266 | customer |  |
| POST | `/api/me/community` | src/routes/customer.js:271 | customer |  |
| POST | `/api/me/community/:id/join` | src/routes/customer.js:272 | customer |  |
| POST | `/api/me/community/:id/leave` | src/routes/customer.js:273 | customer |  |
| POST | `/api/me/community/:id/close` | src/routes/customer.js:274 | customer |  |
| POST | `/api/me/community/rate` | src/routes/customer.js:275 | customer |  |
| GET | `/api/me/tournaments` | src/routes/customer.js:278 | customer |  |
| POST | `/api/me/tournaments/:code/register` | src/routes/customer.js:284 | customer | hash⚠ |
| POST | `/api/me/tournaments/teams/:id/payments` | src/routes/customer.js:289 | customer | R2 |
| GET | `/api/me/loyalty` | src/routes/customer.js:298 | customer |  |

## Staff auth (7)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| POST | `/api/admin/auth/login` | src/routes/authRoutes.js:279 | rate-limited | hash⚠ |
| POST | `/api/admin/auth/logout` | src/routes/authRoutes.js:310 |  | R2 |
| GET | `/api/admin/auth/me` | src/routes/authRoutes.js:316 |  | hash⚠ |
| POST | `/api/admin/auth/forgot` | src/routes/authRoutes.js:323 | rate-limited |  |
| POST | `/api/admin/auth/reset` | src/routes/authRoutes.js:336 | rate-limited | hash⚠ |
| GET | `/api/admin/auth/invite/:token` | src/routes/authRoutes.js:349 |  |  |
| POST | `/api/admin/auth/invite/:token` | src/routes/authRoutes.js:354 | rate-limited |  |

## Admin API (227)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| GET | `/api/admin/overview` | src/routes/admin.js:46 | staff; perm: overview.view |  |
| GET | `/api/admin/facilities/:code/quick-rates` | src/routes/admin.js:87 | staff; perm: pricing.view |  |
| POST | `/api/admin/facilities/:code/quick-rates` | src/routes/admin.js:99 | staff; perm: pricing.edit |  |
| GET | `/api/admin/badges` | src/routes/admin.js:129 | staff |  |
| GET | `/api/admin/bookings` | src/routes/admin.js:140 | staff; perm: bookings.view |  |
| GET | `/api/admin/bookings/:id` | src/routes/admin.js:166 | staff; perm: bookings.view |  |
| POST | `/api/admin/bookings` | src/routes/admin.js:205 | staff; perm: bookings.create |  |
| POST | `/api/admin/bookings/:id/status` | src/routes/admin.js:225 | staff |  |
| POST | `/api/admin/bookings/:id/reschedule` | src/routes/admin.js:238 | staff; perm: bookings.reschedule |  |
| POST | `/api/admin/bookings/:id/note` | src/routes/admin.js:245 | staff; perm: bookings.edit |  |
| GET | `/api/admin/approvals` | src/routes/admin.js:255 | staff; perm: bookings.view |  |
| GET | `/api/admin/calendar` | src/routes/admin.js:281 | staff; perm: calendar.view |  |
| GET | `/api/admin/availability` | src/routes/admin.js:299 | staff; perm: calendar.view |  |
| POST | `/api/admin/quote` | src/routes/admin.js:309 | staff; perm: bookings.create |  |
| GET | `/api/admin/payments/stats` | src/routes/admin.js:358 | staff; perm: payments.view |  |
| GET | `/api/admin/payments` | src/routes/admin.js:368 | staff; perm: payments.view |  |
| GET | `/api/admin/payments/:id` | src/routes/admin.js:384 | staff; perm: payments.view |  |
| GET | `/api/admin/payments/:id/screenshot` | src/routes/admin.js:401 | staff; perm: payments.view | R2 |
| GET | `/api/admin/payments/:id/screenshots` | src/routes/admin.js:414 | staff; perm: payments.view | R2 |
| GET | `/api/admin/payments/:id/screenshots/:sid` | src/routes/admin.js:415 | staff; perm: payments.view | R2 |
| POST | `/api/admin/payments/:id/decide` | src/routes/admin.js:424 | staff; perm: payments.view |  |
| POST | `/api/admin/bookings/:id/payments` | src/routes/admin.js:434 | staff; perm: payments.record |  |
| POST | `/api/admin/bookings/:id/refunds` | src/routes/admin.js:441 | staff; perm: refunds.request |  |
| GET | `/api/admin/payment-methods` | src/routes/admin.js:448 | staff; perm: payments.view |  |
| GET | `/api/admin/bkash` | src/routes/admin.js:451 | staff; perm: payments.view |  |
| POST | `/api/admin/bkash/test` | src/routes/admin.js:452 | staff; perm: payment_methods.edit |  |
| POST | `/api/admin/bkash/enabled` | src/routes/admin.js:453 | staff; perm: payment_methods.edit |  |
| POST | `/api/admin/bkash/checkouts/:id/recheck` | src/routes/admin.js:454 | staff; perm: payments.verify |  |
| PATCH | `/api/admin/payment-methods/:code` | src/routes/admin.js:456 | staff; perm: payment_methods.edit |  |
| GET | `/api/admin/customers` | src/routes/admin.js:484 | staff; perm: customers.view |  |
| GET | `/api/admin/pricing/:activity` | src/routes/admin.js:492 | staff; perm: pricing.view |  |
| POST | `/api/admin/pricing/:activity/rules` | src/routes/admin.js:526 | staff; perm: pricing.edit |  |
| PATCH | `/api/admin/pricing/rules/:id` | src/routes/admin.js:537 | staff; perm: pricing.edit |  |
| GET | `/api/admin/holidays` | src/routes/admin.js:547 | staff; perm: facilities.view |  |
| DELETE | `/api/admin/pricing/rules/:id` | src/routes/admin.js:548 | staff; perm: pricing.edit |  |
| POST | `/api/admin/holidays` | src/routes/admin.js:556 | staff; perm: pricing.edit |  |
| DELETE | `/api/admin/holidays/:date` | src/routes/admin.js:565 | staff; perm: pricing.edit |  |
| GET | `/api/admin/facilities` | src/routes/admin.js:574 | staff; perm: facilities.view |  |
| POST | `/api/admin/maintenance` | src/routes/admin.js:587 | staff; perm: maintenance.manage |  |
| DELETE | `/api/admin/maintenance/:id` | src/routes/admin.js:606 | staff; perm: maintenance.manage |  |
| PATCH | `/api/admin/resources/:code` | src/routes/admin.js:613 | staff; perm: facilities.edit |  |
| POST | `/api/admin/activities` | src/routes/admin.js:631 | staff; perm: facilities.edit |  |
| PATCH | `/api/admin/activities/:code` | src/routes/admin.js:665 | staff; perm: facilities.edit |  |
| GET | `/api/admin/vouchers` | src/routes/admin.js:696 | staff; perm: vouchers.view |  |
| GET | `/api/admin/vouchers/:bookingId` | src/routes/admin.js:723 | staff; perm: vouchers.view |  |
| GET | `/api/admin/vouchers/:bookingId/pdf` | src/routes/admin.js:730 | staff; perm: vouchers.view | CPU⚠ |
| GET | `/api/admin/vouchers/scan/:token` | src/routes/admin.js:748 | staff; perm: vouchers.checkin |  |
| POST | `/api/admin/vouchers/checkin/:token` | src/routes/admin.js:749 | staff; perm: vouchers.checkin |  |
| GET | `/api/admin/gate/dashboard` | src/routes/admin.js:756 | staff; perm: gate_checker_access |  |
| GET | `/api/admin/gate/scan` | src/routes/admin.js:758 | staff; perm: vouchers.checkin |  |
| POST | `/api/admin/gate/checkin` | src/routes/admin.js:765 | staff; perm: vouchers.checkin |  |
| GET | `/api/admin/gate/sessions` | src/routes/admin.js:770 | staff; perm: vouchers.checkin |  |
| POST | `/api/admin/gate/sessions/:id/extend` | src/routes/admin.js:771 | staff; perm: bookings.edit |  |
| POST | `/api/admin/gate/sessions/:id/end` | src/routes/admin.js:775 | staff; perm: bookings.edit |  |
| GET | `/api/admin/notifications` | src/routes/admin.js:781 | staff; perm: notifications.view |  |
| POST | `/api/admin/notifications/read` | src/routes/admin.js:788 | staff; perm: notifications.view |  |
| GET | `/api/admin/audit` | src/routes/admin.js:795 | staff; perm: audit.view |  |
| GET | `/api/admin/settings` | src/routes/admin.js:806 | staff; perm: settings.view |  |
| PATCH | `/api/admin/settings` | src/routes/admin.js:808 | staff; perm: settings.edit |  |
| GET | `/api/admin/refunds` | src/routes/admin.js:841 | staff; perm: payments.view |  |
| POST | `/api/admin/refunds/:id/:action` | src/routes/admin.js:850 | staff; perm: refunds.approve |  |
| GET | `/api/admin/cancellations` | src/routes/admin.js:853 | staff; perm: bookings.view |  |
| POST | `/api/admin/cancellations/:id/confirm` | src/routes/admin.js:858 | staff; perm: bookings.cancel |  |
| POST | `/api/admin/cancellations/:id/refunded` | src/routes/admin.js:859 | staff; perm: refunds.approve |  |
| GET | `/api/admin/dues` | src/routes/admin.js:860 | staff; perm: payments.view |  |
| GET | `/api/admin/reviews` | src/routes/admin.js:871 | staff; perm: customers.view | realtime |
| POST | `/api/admin/reviews/:id/status` | src/routes/admin.js:882 | staff; perm: reviews.manage | realtime |
| GET | `/api/admin/meta` | src/routes/admin.js:887 | staff |  |
| GET | `/api/admin/customers/all` | src/routes/adminOps.js:23 | staff; perm: customers.view | hash⚠ |
| GET | `/api/admin/customers/guests` | src/routes/adminOps.js:41 | staff; perm: customers.view |  |
| GET | `/api/admin/customers/:id` | src/routes/adminOps.js:48 | staff; perm: customers.view | hash⚠ |
| PATCH | `/api/admin/customers/:id` | src/routes/adminOps.js:66 | staff; perm: customers.edit |  |
| POST | `/api/admin/customers/:id/status` | src/routes/adminOps.js:83 | staff; perm: customers.block |  |
| POST | `/api/admin/customers/:id/verify` | src/routes/adminOps.js:95 | staff; perm: customers.edit |  |
| POST | `/api/admin/customers/:id/reset-link` | src/routes/adminOps.js:106 | staff; perm: customers.edit | hash⚠ |
| POST | `/api/admin/customers/:id/points` | src/routes/adminOps.js:116 | staff; perm: loyalty.manage |  |
| GET | `/api/admin/recurring` | src/routes/adminOps.js:130 | staff; perm: recurring.view |  |
| GET | `/api/admin/recurring/:id` | src/routes/adminOps.js:136 | staff; perm: recurring.view |  |
| POST | `/api/admin/recurring/preview` | src/routes/adminOps.js:142 | staff; perm: recurring.manage |  |
| POST | `/api/admin/recurring` | src/routes/adminOps.js:143 | staff; perm: recurring.manage |  |
| POST | `/api/admin/recurring/:id/:action` | src/routes/adminOps.js:149 | staff; perm: recurring.manage |  |
| POST | `/api/admin/recurring/:id/advance` | src/routes/adminOps.js:153 | staff; perm: recurring.manage |  |
| POST | `/api/admin/recurring/:id/clear-request` | src/routes/adminOps.js:154 | staff; perm: recurring.manage |  |
| POST | `/api/admin/recurring/:id/payments` | src/routes/adminOps.js:159 | staff; perm: payments.record |  |
| GET | `/api/admin/tournaments` | src/routes/adminOps.js:165 | staff; perm: tournaments.view |  |
| GET | `/api/admin/tournaments/:id` | src/routes/adminOps.js:166 | staff; perm: tournaments.view |  |
| POST | `/api/admin/tournaments` | src/routes/adminOps.js:173 | staff; perm: tournaments.manage |  |
| PATCH | `/api/admin/tournaments/:id` | src/routes/adminOps.js:174 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/:id/status` | src/routes/adminOps.js:175 | staff; perm: tournaments.manage | hash⚠ |
| POST | `/api/admin/tournaments/:id/teams` | src/routes/adminOps.js:176 | staff; perm: tournaments.manage | hash⚠ |
| POST | `/api/admin/tournaments/teams/:teamId/status` | src/routes/adminOps.js:177 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/teams/:teamId/payments` | src/routes/adminOps.js:178 | staff; perm: payments.record |  |
| POST | `/api/admin/tournaments/teams/:teamId/refund` | src/routes/adminOps.js:179 | staff; perm: refunds.request |  |
| POST | `/api/admin/tournaments/players/:pid/goals` | src/routes/adminOps.js:180 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/:id/fixtures` | src/routes/adminOps.js:181 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/matches/:mid/schedule` | src/routes/adminOps.js:182 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/matches/:mid/result` | src/routes/adminOps.js:183 | staff; perm: tournaments.manage |  |
| POST | `/api/admin/tournaments/:id/winner` | src/routes/adminOps.js:184 | staff; perm: tournaments.manage |  |
| GET | `/api/admin/community/requests` | src/routes/adminOps.js:187 | staff; perm: community.view |  |
| POST | `/api/admin/community/requests/:id/:action` | src/routes/adminOps.js:188 | staff; perm: community.moderate |  |
| GET | `/api/admin/community/posts` | src/routes/adminOps.js:190 | staff; perm: community.view |  |
| PATCH | `/api/admin/community/posts/:id` | src/routes/adminOps.js:191 | staff; perm: community.moderate |  |
| GET | `/api/admin/community/comments` | src/routes/adminOps.js:192 | staff; perm: community.view |  |
| POST | `/api/admin/community/comments/:id/moderate` | src/routes/adminOps.js:193 | staff; perm: community.moderate |  |
| GET | `/api/admin/community/reports` | src/routes/adminOps.js:194 | staff; perm: community.view | CPU⚠ |
| POST | `/api/admin/community/reports/:id` | src/routes/adminOps.js:195 | staff; perm: community.moderate | CPU⚠ |
| POST | `/api/admin/community/posts/:id/moderate` | src/routes/adminOps.js:196 | staff; perm: community.moderate |  |
| GET | `/api/admin/community/profiles` | src/routes/adminOps.js:197 | staff; perm: community.view |  |
| POST | `/api/admin/community/profiles/:cid/visibility` | src/routes/adminOps.js:198 | staff; perm: community.moderate |  |
| GET | `/api/admin/community/ratings` | src/routes/adminOps.js:199 | staff; perm: community.view |  |
| POST | `/api/admin/community/ratings/:id/status` | src/routes/adminOps.js:200 | staff; perm: community.moderate |  |
| GET | `/api/admin/discounts` | src/routes/adminOps.js:219 | staff; perm: discounts.view |  |
| POST | `/api/admin/discounts` | src/routes/adminOps.js:226 | staff; perm: discounts.manage |  |
| PATCH | `/api/admin/discounts/:id` | src/routes/adminOps.js:233 | staff; perm: discounts.manage |  |
| POST | `/api/admin/coupons` | src/routes/adminOps.js:252 | staff; perm: discounts.manage |  |
| PATCH | `/api/admin/coupons/:id` | src/routes/adminOps.js:261 | staff; perm: discounts.manage |  |
| POST | `/api/admin/rewards` | src/routes/adminOps.js:270 | staff; perm: loyalty.manage |  |
| POST | `/api/admin/rewards/:id/redeem` | src/routes/adminOps.js:280 | staff; perm: loyalty.manage |  |
| POST | `/api/admin/vouchers/:bookingId/:action` | src/routes/adminOps.js:292 | staff; perm: vouchers.manage |  |
| POST | `/api/admin/notifications/broadcast` | src/routes/adminOps.js:312 | staff; perm: notifications.manage |  |
| GET | `/api/admin/staff` | src/routes/adminSystem.js:29 | staff; perm: staff.view |  |
| POST | `/api/admin/staff` | src/routes/adminSystem.js:45 | staff; perm: staff.edit |  |
| PATCH | `/api/admin/staff/:id` | src/routes/adminSystem.js:68 | staff; perm: staff.edit |  |
| POST | `/api/admin/staff/:id/verify-email` | src/routes/adminSystem.js:90 | staff; perm: staff.edit | Brevo |
| POST | `/api/admin/staff/:id/reset-link` | src/routes/adminSystem.js:96 | staff; perm: staff.edit | hash⚠ |
| POST | `/api/admin/staff/:id/reset-2fa` | src/routes/adminSystem.js:105 | staff; perm: security.manage |  |
| POST | `/api/admin/staff/:id/salary` | src/routes/adminSystem.js:110 | staff; perm: staff.salary |  |
| POST | `/api/admin/staff/invites` | src/routes/adminSystem.js:119 | staff; perm: staff.edit |  |
| DELETE | `/api/admin/staff/invites/:id` | src/routes/adminSystem.js:134 | staff; perm: staff.edit |  |
| GET | `/api/admin/staff/activity` | src/routes/adminSystem.js:139 | staff; perm: staff.view |  |
| GET | `/api/admin/roles` | src/routes/adminSystem.js:150 | staff; perm: staff.view |  |
| POST | `/api/admin/roles` | src/routes/adminSystem.js:151 | staff; perm: roles.manage |  |
| PUT | `/api/admin/roles/:code/permissions` | src/routes/adminSystem.js:161 | staff; perm: roles.manage |  |
| GET | `/api/admin/staff/:id/access` | src/routes/adminSystem.js:178 | staff; perm: roles.manage |  |
| PUT | `/api/admin/staff/:id/access` | src/routes/adminSystem.js:185 | staff; perm: roles.manage |  |
| DELETE | `/api/admin/roles/:code` | src/routes/adminSystem.js:204 | staff; perm: roles.manage |  |
| GET | `/api/admin/finance/summary` | src/routes/adminSystem.js:217 | staff; perm: finance.view |  |
| GET | `/api/admin/expenses` | src/routes/adminSystem.js:219 | staff; perm: expenses.view |  |
| POST | `/api/admin/expenses` | src/routes/adminSystem.js:236 | staff; perm: expenses.edit |  |
| PATCH | `/api/admin/expenses/:id` | src/routes/adminSystem.js:243 | staff; perm: expenses.edit |  |
| POST | `/api/admin/expenses/:id/void` | src/routes/adminSystem.js:252 | staff; perm: expenses.edit |  |
| POST | `/api/admin/other-revenue` | src/routes/adminSystem.js:260 | staff; perm: expenses.edit |  |
| POST | `/api/admin/other-revenue/:id/void` | src/routes/adminSystem.js:268 | staff; perm: expenses.edit |  |
| GET | `/api/admin/reports/:type` | src/routes/adminSystem.js:279 | staff; perm: reports.view | CPU⚠ |
| GET | `/api/admin/messaging` | src/routes/adminSystem.js:301 | staff; perm: notifications.view |  |
| PATCH | `/api/admin/messaging` | src/routes/adminSystem.js:314 | staff; perm: notifications.manage |  |
| POST | `/api/admin/messaging/test` | src/routes/adminSystem.js:341 | staff; perm: notifications.manage |  |
| POST | `/api/admin/security/admin-path/rotate` | src/routes/adminSystem.js:352 | staff; perm: security.manage |  |
| GET | `/api/admin/security` | src/routes/adminSystem.js:359 | staff; perm: security.manage | hash⚠ |
| PATCH | `/api/admin/security` | src/routes/adminSystem.js:378 | staff; perm: security.manage |  |
| POST | `/api/admin/security/sessions/revoke` | src/routes/adminSystem.js:422 | staff; perm: security.manage |  |
| PATCH | `/api/admin/me/profile` | src/routes/adminSystem.js:434 | staff |  |
| POST | `/api/admin/me/photo` | src/routes/adminSystem.js:460 | staff | R2 |
| DELETE | `/api/admin/me/photo` | src/routes/adminSystem.js:468 | staff | R2 |
| GET | `/api/admin/me/records` | src/routes/adminSystem.js:473 | staff |  |
| POST | `/api/admin/me/2fa/setup` | src/routes/adminSystem.js:484 | staff |  |
| POST | `/api/admin/me/2fa/enable` | src/routes/adminSystem.js:490 | staff |  |
| POST | `/api/admin/me/2fa/disable` | src/routes/adminSystem.js:497 | staff | hash⚠ |
| POST | `/api/admin/me/password` | src/routes/adminSystem.js:505 | staff | hash⚠ |
| POST | `/api/admin/me/forgot-password` | src/routes/adminSystem.js:520 | staff | hash⚠ |
| GET | `/api/admin/backups` | src/routes/adminSystem.js:542 | staff; perm: backup.manage | CPU⚠ |
| GET | `/api/admin/system/update` | src/routes/adminSystem.js:544 | staff; perm: backup.manage | replaced |
| POST | `/api/admin/system/update` | src/routes/adminSystem.js:545 | staff; perm: security.manage | replaced |
| POST | `/api/admin/system/nightly-check` | src/routes/adminSystem.js:559 | staff; perm: backup.manage |  |
| POST | `/api/admin/backups` | src/routes/adminSystem.js:563 | staff; perm: backup.manage | CPU⚠ |
| GET | `/api/admin/export/database` | src/routes/adminSystem.js:570 | staff; perm: backup.manage | CPU⚠ |
| GET | `/api/admin/export/codebase` | src/routes/adminSystem.js:577 | staff; perm: backup.manage | CPU⚠ |
| GET | `/api/admin/backups/:file` | src/routes/adminSystem.js:584 | staff; perm: backup.manage | CPU⚠ |
| GET | `/api/admin/brand` | src/routes/adminSystem.js:592 | staff; perm: settings.view |  |
| POST | `/api/admin/brand/upload/:kind` | src/routes/adminSystem.js:593 | staff; perm: brand.manage | R2 |
| PATCH | `/api/admin/brand/colors` | src/routes/adminSystem.js:594 | staff; perm: brand.manage |  |
| POST | `/api/admin/brand/variant/:name` | src/routes/adminSystem.js:595 | staff; perm: brand.manage |  |
| POST | `/api/admin/brand/reset` | src/routes/adminSystem.js:596 | staff; perm: brand.manage |  |
| GET | `/api/admin/media` | src/routes/adminSystem.js:599 | staff; perm: settings.view | R2 |
| POST | `/api/admin/media/:slot` | src/routes/adminSystem.js:600 | staff; perm: media.manage | R2 |
| POST | `/api/admin/uploads/image` | src/routes/adminSystem.js:608 | staff; perm: media.manage | R2 |
| PATCH | `/api/admin/media/:slot` | src/routes/adminSystem.js:614 | staff; perm: media.manage | R2 |
| POST | `/api/admin/media/:slot/:action` | src/routes/adminSystem.js:619 | staff; perm: media.manage | R2 |
| GET | `/api/admin/items/categories` | src/routes/adminShop.js:15 | staff; perm: products.view |  |
| POST | `/api/admin/items/categories` | src/routes/adminShop.js:16 | staff; perm: products.edit |  |
| PATCH | `/api/admin/items/categories/:id` | src/routes/adminShop.js:17 | staff; perm: products.edit |  |
| DELETE | `/api/admin/items/categories/:id` | src/routes/adminShop.js:18 | staff; perm: products.edit |  |
| GET | `/api/admin/items/products` | src/routes/adminShop.js:20 | staff; perm: products.view |  |
| POST | `/api/admin/items/products` | src/routes/adminShop.js:21 | staff; perm: products.edit |  |
| PATCH | `/api/admin/items/products/:id` | src/routes/adminShop.js:22 | staff; perm: products.edit |  |
| POST | `/api/admin/items/products/remove-sample` | src/routes/adminShop.js:23 | staff; perm: products.edit |  |
| DELETE | `/api/admin/items/products/:id` | src/routes/adminShop.js:28 | staff; perm: products.edit |  |
| POST | `/api/admin/items/products/:id/image` | src/routes/adminShop.js:30 | staff; perm: products.edit | R2 |
| GET | `/api/admin/items/inventory` | src/routes/adminShop.js:40 | staff; perm: products.view |  |
| POST | `/api/admin/items/inventory/adjust` | src/routes/adminShop.js:41 | staff; perm: inventory.manage |  |
| GET | `/api/admin/items/suppliers` | src/routes/adminShop.js:43 | staff; perm: products.view |  |
| POST | `/api/admin/items/suppliers` | src/routes/adminShop.js:44 | staff; perm: purchases.manage |  |
| PATCH | `/api/admin/items/suppliers/:id` | src/routes/adminShop.js:45 | staff; perm: purchases.manage |  |
| GET | `/api/admin/items/purchases` | src/routes/adminShop.js:46 | staff; perm: products.view |  |
| GET | `/api/admin/items/purchases/:id` | src/routes/adminShop.js:47 | staff; perm: products.view |  |
| POST | `/api/admin/items/purchases` | src/routes/adminShop.js:48 | staff; perm: purchases.manage |  |
| POST | `/api/admin/items/purchases/:id/pay` | src/routes/adminShop.js:49 | staff; perm: purchases.manage |  |
| GET | `/api/admin/pos` | src/routes/adminShop.js:52 | staff; perm: pos.sell |  |
| GET | `/api/admin/pos/member` | src/routes/adminShop.js:57 | staff; perm: pos.sell |  |
| POST | `/api/admin/pos/sell` | src/routes/adminShop.js:66 | staff; perm: pos.sell |  |
| POST | `/api/admin/pos/shift/open` | src/routes/adminShop.js:67 | staff; perm: pos.sell |  |
| POST | `/api/admin/pos/shift/close` | src/routes/adminShop.js:68 | staff; perm: pos.sell |  |
| GET | `/api/admin/pos/shifts` | src/routes/adminShop.js:69 | staff; perm: pos.sell |  |
| GET | `/api/admin/orders` | src/routes/adminShop.js:73 | staff; perm: pos.sell |  |
| POST | `/api/admin/orders/:id/cancel` | src/routes/adminShop.js:84 | staff; perm: orders.cancel |  |
| GET | `/api/admin/items/sales` | src/routes/adminShop.js:93 | staff; perm: sales.view |  |
| GET | `/api/admin/items/sales/:id` | src/routes/adminShop.js:94 | staff; perm: sales.view |  |
| GET | `/api/admin/items/sales/:id/invoice` | src/routes/adminShop.js:95 | staff; perm: sales.view |  |
| POST | `/api/admin/items/sales/:id/void` | src/routes/adminShop.js:96 | staff; perm: sales.void |  |
| GET | `/api/admin/sms` | src/routes/adminSms.js:31 | staff; perm: sms.view |  |
| GET | `/api/admin/sms/:id` | src/routes/adminSms.js:46 | staff; perm: sms.view |  |
| POST | `/api/admin/sms/:id/match` | src/routes/adminSms.js:63 | staff; perm: sms.manage |  |
| POST | `/api/admin/sms/:id/ignore` | src/routes/adminSms.js:68 | staff; perm: sms.manage |  |
| GET | `/api/admin/sms-settings` | src/routes/adminSms.js:82 | staff; perm: sms.view |  |
| PATCH | `/api/admin/sms-settings` | src/routes/adminSms.js:99 | staff; perm: sms.settings |  |
| POST | `/api/admin/sms-settings/rotate-token` | src/routes/adminSms.js:120 | staff; perm: sms.settings |  |
| POST | `/api/admin/sms-settings/test-parse` | src/routes/adminSms.js:127 | staff; perm: sms.raw |  |
| GET | `/api/admin/agents` | src/routes/adminGroups.js:18 | staff |  |
| PATCH | `/api/admin/agents/me` | src/routes/adminGroups.js:26 | staff |  |
| PATCH | `/api/admin/agents/:id` | src/routes/adminGroups.js:31 | staff; perm: staff.edit |  |
| GET | `/api/admin/agents/staff` | src/routes/adminGroups.js:36 | staff; perm: staff.edit |  |
| GET | `/api/admin/booking-groups` | src/routes/adminGroups.js:41 | staff; perm: bookings.view |  |
| GET | `/api/admin/booking-groups/:id` | src/routes/adminGroups.js:46 | staff; perm: bookings.view |  |
| POST | `/api/admin/booking-groups/:id/advance` | src/routes/adminGroups.js:57 | staff; perm: payments.record |  |
| POST | `/api/admin/booking-groups/:id/approve` | src/routes/adminGroups.js:63 | staff; perm: bookings.approve |  |
| POST | `/api/admin/booking-groups/:id/reject` | src/routes/adminGroups.js:67 | staff; perm: bookings.approve |  |
| POST | `/api/admin/booking-groups/:id/extend` | src/routes/adminGroups.js:71 | staff; perm: bookings.edit |  |

## SMS webhook (1)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| POST | `/api/sms-webhook` | src/routes/smsWebhook.js:24 | rate-limited |  |

## Pages / server routes (9)

| Method | Path | Express source | Guards | Notes |
|---|---|---|---|---|
| GET | `/speculation-rules.json` | server.js:59 |  |  |
| GET | `/verify-email` | server.js:113 | rate-limited | Brevo |
| GET | `/v/:token` | server.js:127 | rate-limited |  |
| GET | `/sport/:code` | server.js:157 |  |  |
| GET | `/pricing.html` | server.js:158 |  |  |
| GET | `/sw.js` | server.js:164 |  |  |
| GET | `/manifest.webmanifest` | server.js:170 |  |  |
| GET | `/brand/theme.css` | server.js:171 |  |  |
| GET | `/styleguide` | server.js:175 |  |  |

