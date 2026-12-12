'use strict';
const db = require('./db');

// Defaults are used when a key is missing. Values marked "confirm" are placeholders
// the owner must review in Admin > Settings before going live (Blueprint §31: nothing undecided is hardcoded).
const DEFAULTS = {
  // ---- general / brand
  business_name: 'Nexus7 Arena',
  tagline_en: 'Play More. Connect More. Enjoy More.',
  tagline_bn: 'আরও খেলুন। আরও যুক্ত হোন। আরও উপভোগ করুন।',
  business_area_en: '', business_area_bn: '',           // confirm
  business_address_en: '', business_address_bn: '',     // confirm
  business_city_en: '', business_city_bn: '',
  business_phone: '', business_email: '', whatsapp_number: '',
  google_client_id: '',            // Google OAuth Client ID for "Continue with Google" (empty = off)
  map_url: '', venue_lat: '', venue_lng: '',
  social_facebook: '', social_instagram: '', social_youtube: '', social_tiktok: '',
  brand_primary: '#24170F',        // espresso (floodlight theme)
  brand_accent: '#FF6A2B',         // floodlight orange
  brand_dark: '#0F0C0A',           // warm black
  brand_light: '#F3EDE4',          // cream
  brand_logo_tint: 'accent',       // logo colours: 'accent' = follow the brand accent (lime parts recoloured) | 'original'
  brand_logo_variant: 'approved',  // owner's logo style: approved (v8.20 static N7 artwork) | shield | circle | hex | frame (Admin > Brand)
  brand_version: 1,                // bumped when logo/favicon/colours change (cache-busting)
  go_live: false,                  // false = test-mode banner, no real money
  // ---- booking & payment
  advance_type: 'percent',         // 'percent' | 'fixed'   (confirm)
  advance_value: 50,               // confirm
  pending_hold_minutes: 15,        // Blueprint §9.3: 15-minute temporary hold
  allow_pay_at_venue: false,
  booking_window_days: 14,
  guest_booking_enabled: true,
  recurring_enabled: true,
  recurring_min_advance_slots: 3,  // Blueprint §10: minimum advance = price of 3 slots
  recurring_max_occurrences: 60,
  refund_window_hours: 72,         // Blueprint §13
  auto_complete_after_hours: 2,    // approved bookings become "completed" this long after they end
  cancellation_policy_en: 'Cancel at least 72 hours before your start time to be eligible for a refund. Cancellations within 72 hours are not refunded. Refunds are checked and approved by the venue.',
  cancellation_policy_bn: 'রিফান্ড পেতে শুরুর সময়ের অন্তত ৭২ ঘণ্টা আগে বাতিল করুন। ৭২ ঘণ্টার কম সময়ে বাতিল করলে রিফান্ড হবে না। রিফান্ড ভেন্যু যাচাই ও অনুমোদন করবে।',
  floodlights_included: true,
  taxes_note_en: 'Prices shown are the full hourly rate. No tax or service fee is added.',
  taxes_note_bn: 'দেখানো দামই পূর্ণ ঘণ্টাভিত্তিক রেট। কোনো ট্যাক্স বা সার্ভিস ফি যোগ হয় না।',
  swimming_mode: 'per_person',     // 'per_person' (capacity) | 'hire' (whole pool per slot)
  voucher_terms_en: 'Show this voucher at the counter. Arrive 10 minutes early. The balance is payable at the venue before play.',
  voucher_terms_bn: 'কাউন্টারে এই ভাউচার দেখান। ১০ মিনিট আগে আসুন। খেলার আগে বাকি টাকা ভেন্যুতে পরিশোধ করুন।',
  // ---- SMS auto-match (step 9)
  sms_auto_match_enabled: false,
  sms_sender_allowlist: ['bKash', 'NAGAD', 'Rocket'],
  sms_auto_verify_limit: 5000,
  auto_approve_after_verified: false,
  sms_webhook_token_hash: '',
  // ---- bKash checkout API (v5.2): off until keys are in .env, a live test passed and an admin switches it on
  // ---- staff sign-in alerts (v5.6): every staff sign-in e-mails this private address (Super Admin only; never public)
  staff_login_alert_email: '',
  bkash_api_enabled: false,
  bkash_api_test: null,
  // ---- reviews & community
  reviews_min_count: 5,
  show_staff_login: true,         // small "Staff login" link at the bottom of every public page (/staff-login = staff sign-in, never the Super Admin, v8.15)
  photos_are_stock: false,        // true = show a small "Stock photo" / "AI image" tag on default pictures (owner's choice: off)
  player_ratings_enabled: false,   // Blueprint §15: disabled in the first version
  community_requires_approval: false,
  // ---- loyalty (confirm policy)
  loyalty_enabled: true,
  loyalty_points_per_100: 5,       // points earned per ৳100 paid on a completed booking
  loyalty_tier_silver_min: 250,    // Bronze Member 0+ · Silver Squad · Gold Captain (owner's AI Studio tiers)
  loyalty_tier_gold_min: 500,
  loyalty_point_value: 1,          // taka per point when redeemed
  loyalty_min_redeem: 50,
  loyalty_max_redeem_percent: 50,  // at most this % of a booking can be paid with points
  loyalty_expiry_days: 365,
  // ---- POS / shop
  shop_public: true,
  low_stock_alerts: true,
  online_ordering_enabled: false,  // Blueprint §18.9: architecture ready, off in v1
  // ---- notifications & providers (honest: nothing is "sent" until a provider is connected and tested)
  sms_provider: 'none',            // 'none' | 'http'
  sms_http_url: '',                // e.g. https://api.example-sms.com/send?api_key={key}&to={to}&msg={message}
  sms_http_method: 'GET',
  sms_http_body: '',
  sms_api_key_set: false,          // the key itself lives in secret setting sms_api_key
  sms_sender_id: '',
  sms_last_test: null,             // { at, ok, detail }
  email_provider: 'none',          // 'none' | 'http' | 'smtp' (Gmail: smtp.gmail.com + App Password)
  email_smtp_host: 'smtp.gmail.com',
  email_smtp_port: 465,
  email_smtp_user: '',            // the sending Gmail address (its App Password is the secret email_smtp_pass)
  email_from_name: 'Nexus7 Arena',
  // ---- staff e-mail verification (v5.7): staff confirm their Google (Gmail) address from a link the Super Admin's Gmail sends
  staff_email_verification_required: false,
  staff_default_email: '',        // private: where links go for staff who have no Gmail of their own (Super Admin only)
  email_http_url: '',
  email_from: '',
  email_last_test: null,
  whatsapp_provider: 'none',
  reminder_minutes_before: 30,
  notify_events: {},               // { event: false } turns an event off
  agent_slot_threshold: 3,         // v7.0: more than this many slots on one day (all games) needs a booking agent — a trigger, not a limit
  agent_hold_minutes: 120,         // slots of such a request stay reserved this long while the customer calls the agent
  hand_cash_hold_minutes: 120,     // a customer who chooses Hand Cash keeps the slot this long for staff to record the cash
  sms_module_enabled: false,       // SIM SMS (sending codes/messages by SMS + SMS inbox & auto-match) stays hidden until the owner switches it on
  otp_test_mode: true,             // until an SMS provider is connected, codes are shown on screen in test mode only
  otp_per_hour_per_number: 5,
  otp_per_hour_per_ip: 15,
  human_check: 'builtin',          // 'builtin' | 'turnstile' | 'off'
  turnstile_site_key: '',
  // ---- security
  staff_session_hours: 12,
  customer_session_days: 30,
  staff_2fa_required: false,
  password_min_length: 8,
  login_attempts_limit: 8,
};

// Keys safe to expose on public pages.
const PUBLIC_KEYS = [
  'business_name', 'tagline_en', 'tagline_bn', 'business_area_en', 'business_area_bn',
  'business_address_en', 'business_address_bn', 'business_phone', 'business_email', 'whatsapp_number', 'map_url', 'google_client_id',
  'social_facebook', 'social_instagram', 'social_youtube', 'social_tiktok',
  'brand_primary', 'brand_accent', 'brand_dark', 'brand_light', 'brand_version',
  'go_live', 'allow_pay_at_venue', 'advance_type', 'advance_value', 'pending_hold_minutes', 'booking_window_days',
  'guest_booking_enabled', 'recurring_enabled', 'recurring_min_advance_slots', 'refund_window_hours',
  'cancellation_policy_en', 'cancellation_policy_bn', 'floodlights_included', 'taxes_note_en', 'taxes_note_bn', 'swimming_mode',
  'business_city_en', 'business_city_bn', 'venue_lat', 'venue_lng', 'photos_are_stock', 'show_staff_login',
  'player_ratings_enabled', 'loyalty_enabled', 'loyalty_tier_silver_min', 'loyalty_tier_gold_min', 'loyalty_point_value', 'loyalty_min_redeem', 'loyalty_max_redeem_percent', 'loyalty_points_per_100',
  'shop_public', 'online_ordering_enabled', 'otp_test_mode', 'human_check', 'turnstile_site_key', 'agent_slot_threshold', 'agent_hold_minutes',
];

function getAll() {
  const rows = db.get().prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULTS };
  for (const r of rows) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* ignore corrupt */ }
  }
  return out;
}

function get(key) {
  const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!r) return DEFAULTS[key];
  return JSON.parse(r.value);
}

function set(key, value, staffId = null) {
  db.get().prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(key, JSON.stringify(value), db.now(), staffId);
}

// Keys never returned by the generic settings API and never editable through it.
const SECRET_KEYS = ['push_vapid_private', 'admin_path', 'staff_path', 'nightly_last', 'sms_webhook_token_hash', 'sms_api_key', 'email_api_key', 'turnstile_secret', 'staff_login_alert_email', 'email_smtp_pass', 'staff_default_email', 'gdrive', 'gdrive_client_id', 'gdrive_client_secret', 'gdrive_refresh_token'];
const SMS_KEYS = ['sms_auto_match_enabled', 'sms_sender_allowlist', 'sms_auto_verify_limit', 'auto_approve_after_verified', 'sms_webhook_token_hash'];
// Keys only the Super Admin (security.manage / brand.manage) may change through dedicated screens.
const RESTRICTED_KEYS = ['go_live', 'staff_2fa_required', 'staff_session_hours', 'customer_session_days', 'password_min_length', 'login_attempts_limit',
  'otp_test_mode', 'otp_per_hour_per_number', 'otp_per_hour_per_ip', 'human_check', 'turnstile_site_key',
  'brand_primary', 'brand_accent', 'brand_dark', 'brand_light', 'brand_version', 'brand_logo_variant', 'brand_logo_tint', 'sms_last_test', 'email_last_test', 'sms_api_key_set', 'bkash_api_enabled', 'bkash_api_test'];

function adminSettings() {
  const all = getAll();
  for (const k of SECRET_KEYS) delete all[k];
  return all;
}

function publicSettings() {
  const all = getAll();
  const out = {};
  for (const k of PUBLIC_KEYS) out[k] = all[k];
  return out;
}

module.exports = { DEFAULTS, PUBLIC_KEYS, SECRET_KEYS, SMS_KEYS, RESTRICTED_KEYS, getAll, get, set, publicSettings, adminSettings };
