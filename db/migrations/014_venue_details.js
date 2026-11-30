'use strict';
// v5.6 — the venue's real details from its Facebook page (NEXUS 7 ARENA, Joydebpur, Gazipur) replace the sample
// Uttara/Dhaka values. Each value is only replaced while it is still the old sample (or empty), so anything the owner
// typed in Admin > Settings is kept. The map pin is approximate (Joydebpur) until the exact pin is set in Settings.
// The sample e-mail address is removed (no public e-mail yet); the footer simply hides it.
module.exports = function venueDetails(d, now) {
  const get = (k) => { const r = d.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : ''; };
  const put = (k, v) => d.prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES (?, ?, ?, NULL)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, JSON.stringify(v), now);
  const swap = (k, samples, v) => { const cur = String(get(k) ?? ''); if (cur === '' || samples.some((s) => (s instanceof RegExp ? s.test(cur) : cur === s))) put(k, v); };
  swap('business_phone', ['+880 1700-777007'], '+880 1518-974500');
  swap('whatsapp_number', ['+8801700777007'], '+8801518974500');
  swap('business_email', ['hello@nexus7arena.com'], '');
  swap('business_address_en', [/^Plot 14, Sector 7 Athletic Avenue/], 'Banggal Gach, Joydebpur, Gazipur 1700, Bangladesh');
  swap('business_address_bn', [/^প্লট ১৪/], 'বাঙ্গাল গাছ, জয়দেবপুর, গাজীপুর ১৭০০, বাংলাদেশ');
  swap('business_area_en', ['Uttara'], 'Joydebpur'); swap('business_area_bn', ['উত্তরা'], 'জয়দেবপুর');
  swap('business_city_en', ['Dhaka'], 'Gazipur'); swap('business_city_bn', ['ঢাকা'], 'গাজীপুর');
  swap('map_url', ['https://maps.google.com/?q=Uttara,Dhaka'], 'https://www.google.com/maps/search/?api=1&query=Banggal+Gach%2C+Joydebpur%2C+Gazipur+1700');
  swap('social_facebook', [], 'https://www.facebook.com/share/1KcKYZbKxt/');
  swap('venue_lat', ['23.8759'], '23.9999'); swap('venue_lng', ['90.3795'], '90.4203'); // Joydebpur (approximate)
};
