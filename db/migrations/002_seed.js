'use strict';
// Seeds the facility model, activities, the blueprint's Football/Cricket rates and payment methods.
// No customers, bookings or payments are seeded: there is no demo data in the live database.

module.exports = function seed(d, now) {
  const res = d.prepare(`INSERT INTO resources(code, name_en, name_bn, kind, parent_id, capacity, bookable, active, sort)
    VALUES (@code, @name_en, @name_bn, @kind, @parent_id, @capacity, @bookable, @active, @sort)`);
  const turf = res.run({ code: 'turf', name_en: 'Full turf', name_bn: 'পূর্ণ টার্ফ', kind: 'turf', parent_id: null, capacity: 1, bookable: 0, active: 1, sort: 0 }).lastInsertRowid;
  res.run({ code: 'turf_half_a', name_en: 'Half A', name_bn: 'হাফ এ', kind: 'turf_half', parent_id: turf, capacity: 1, bookable: 1, active: 1, sort: 1 });
  res.run({ code: 'turf_half_b', name_en: 'Half B', name_bn: 'হাফ বি', kind: 'turf_half', parent_id: turf, capacity: 1, bookable: 1, active: 1, sort: 2 });
  res.run({ code: 'pool_table_1', name_en: 'Table 1', name_bn: 'টেবিল ১', kind: 'pool_table', parent_id: null, capacity: 1, bookable: 1, active: 1, sort: 10 });
  res.run({ code: 'pool_table_2', name_en: 'Table 2', name_bn: 'টেবিল ২', kind: 'pool_table', parent_id: null, capacity: 1, bookable: 1, active: 1, sort: 11 });
  // Capacity is a placeholder until the swimming rules are decided.
  res.run({ code: 'swimming_pool', name_en: 'Swimming pool', name_bn: 'সুইমিং পুল', kind: 'swimming_pool', parent_id: null, capacity: 20, bookable: 1, active: 1, sort: 20 });

  const act = d.prepare(`INSERT INTO activities(code, name_en, name_bn, unit_mode, unit_kind, players_min, players_max,
    open_minute, close_minute, slot_minutes, min_minutes, max_minutes, field_info_en, field_info_bn, description_en, description_bn, active, sort)
    VALUES (@code, @name_en, @name_bn, @unit_mode, @unit_kind, @players_min, @players_max,
    @open_minute, @close_minute, 60, 60, @max_minutes, @field_info_en, @field_info_bn, @description_en, @description_bn, @active, @sort)`);
  const base = { players_min: null, players_max: null, open_minute: 6 * 60, close_minute: 24 * 60, max_minutes: 240, field_info_en: null, field_info_bn: null };
  act.run({ ...base, code: 'football', name_en: 'Football', name_bn: 'ফুটবল', unit_mode: 'full_turf', unit_kind: 'turf_half',
    description_en: 'The full turf with football lines and goals.', description_bn: 'ফুটবল লাইন ও গোলপোস্টসহ পুরো টার্ফ।', active: 1, sort: 1 });
  act.run({ ...base, code: 'cricket', name_en: 'Cricket', name_bn: 'ক্রিকেট', unit_mode: 'full_turf', unit_kind: 'turf_half',
    description_en: 'The full turf with a cricket pitch strip and circle.', description_bn: 'ক্রিকেট পিচ ও সার্কেলসহ পুরো টার্ফ।', active: 1, sort: 2 });
  act.run({ ...base, code: 'mini_bar_football', name_en: 'Mini Bar Football', name_bn: 'মিনি বার ফুটবল', unit_mode: 'one_unit', unit_kind: 'turf_half',
    description_en: 'Half of the turf with a divider net, so two games can run at once.', description_bn: 'ডিভাইডার নেটসহ টার্ফের অর্ধেক, তাই একসাথে দুটি খেলা চলতে পারে।', active: 1, sort: 3 });
  act.run({ ...base, code: 'pool_8ball', name_en: '8-Ball Pool', name_bn: '৮-বল পুল', unit_mode: 'one_unit', unit_kind: 'pool_table',
    description_en: 'One pool table per booking.', description_bn: 'প্রতি বুকিংয়ে একটি পুল টেবিল।', active: 0, sort: 4 });
  act.run({ ...base, code: 'swimming', name_en: 'Swimming', name_bn: 'সাঁতার', unit_mode: 'capacity', unit_kind: 'swimming_pool',
    description_en: 'Swimming pool sessions.', description_bn: 'সুইমিং পুল সেশন।', active: 0, sort: 5 });

  // Blueprint rates. Peak rules outrank normal rules inside their window.
  const rule = d.prepare(`INSERT INTO pricing_rules(activity, label, rate_per_hour, start_minute, end_minute, days_mask, holiday_only, priority, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 127, 0, ?, 1, ?, ?)`);
  rule.run('football', 'normal', 1500, 0, 1440, 0, now, now);
  rule.run('football', 'peak', 1800, 19 * 60, 23 * 60, 10, now, now);
  rule.run('cricket', 'normal', 1200, 0, 1440, 0, now, now);
  rule.run('cricket', 'peak', 1500, 14 * 60, 19 * 60, 10, now, now);
  // Mini Bar Football, 8-Ball Pool and Swimming: intentionally no rules ("price not set").

  const pm = d.prepare(`INSERT INTO payment_methods(code, name_en, name_bn, enabled, receiving_number, instructions_en, instructions_bn, min_amount, max_amount, recommended, needs_trx_id, sort, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`);
  pm.run('cash', 'Cash at venue', 'ভেন্যুতে নগদ', 1,
    'Pay at the Nexus7 Arena counter. Staff record the payment and give you a receipt.',
    'Nexus7 Arena কাউন্টারে পরিশোধ করুন। স্টাফ পেমেন্ট লিখে রাখবেন এবং রসিদ দেবেন।', 1, null, 0, 0, 1, now);
  pm.run('bkash', 'bKash', 'বিকাশ', 0,
    'Open bKash, choose Send Money, send to the number shown, then enter the TrxID from the confirmation SMS.',
    'বিকাশ অ্যাপে Send Money বেছে নিন, দেখানো নম্বরে টাকা পাঠান, তারপর কনফার্মেশন SMS থেকে TrxID লিখুন।', 10, 25000, 1, 1, 2, now);
  pm.run('nagad', 'Nagad', 'নগদ', 0,
    'Open Nagad, choose Send Money, send to the number shown, then enter the transaction ID.',
    'নগদ অ্যাপে Send Money বেছে নিন, দেখানো নম্বরে টাকা পাঠান, তারপর ট্রানজেকশন আইডি লিখুন।', 10, 25000, 0, 1, 3, now);
  pm.run('rocket', 'Rocket', 'রকেট', 0,
    'Send money from Rocket to the number shown, then enter the TxnID.',
    'রকেট থেকে দেখানো নম্বরে টাকা পাঠান, তারপর TxnID লিখুন।', 10, 25000, 0, 1, 4, now);
  pm.run('bank', 'Bank transfer', 'ব্যাংক ট্রান্সফার', 0,
    'Transfer to the account shown and enter the bank reference number.',
    'দেখানো অ্যাকাউন্টে ট্রান্সফার করুন এবং ব্যাংকের রেফারেন্স নম্বর লিখুন।', 100, null, 0, 1, 5, now);
};
