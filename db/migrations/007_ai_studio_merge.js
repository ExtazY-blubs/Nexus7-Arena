'use strict';
// Merge of the owner's "final" NEXUS 7 site (built in Google AI Studio; full source kept in reference/ai-studio/).
// Brings its venue content into this platform as the real configuration:
//   facility names, descriptions, rules and features (EN/BN) · normal / peak / weekend rates and peak hours for all six
//   facilities · swimming capacity 25 · contact details and address · payment receiving accounts · refreshment menu ·
//   promo codes NEXUS10 / NIGHT200 / TOURNEY15 · loyalty tiers (Bronze Member / Silver Squad / Gold Captain).
// Weekend = Friday and Saturday (Bangladesh): off-peak hours use the weekend rate, peak hours always use the peak rate.
module.exports = function aiStudioMerge(d, now) {
  const cols = (t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('coupons').includes('show_public')) d.exec('ALTER TABLE coupons ADD COLUMN show_public INTEGER NOT NULL DEFAULT 0');
  if (!cols('products').includes('source')) d.exec("ALTER TABLE products ADD COLUMN source TEXT");

  // ---------------------------------------------------------------- facilities (activities)
  const F = [
    ['football', 'Football Arena', 'ফুটবল অ্যারেনা',
      'FIFA-grade synthetic grass turf illuminated by glare-free stadium LED floodlights. Ideal for 5v5, 6v6, and 7v7 competitive play.',
      'আধুনিক স্টেডিয়াম ফ্লাডলাইট সমৃদ্ধ প্রিমিয়াম সিন্থেটিক গ্রাস টার্ফ। ৫v৫, ৬v৬ এবং ৭v৭ খেলার জন্য উপযুক্ত।',
      'Uses Shared Main Turf. No metal studs permitted. Cancel at least 72 hours prior to kickoff for refund eligibility.',
      'মূল শেয়ার্ড টার্ফ ব্যবহার করে। মেটাল বুট নিষিদ্ধ। রিফান্ডের জন্য খেলার অন্তত ৭২ ঘণ্টা আগে বাতিল করতে হবে।',
      'FIFA-Grade Turf · LED Floodlights · Locker & Shower · Match Bibs & Ball', 'ফিফা-মানের টার্ফ · এলইডি ফ্লাডলাইট · লকার ও শাওয়ার · ম্যাচ বিব ও বল',
      1500, 1800, 1800, 19, 23],
    ['cricket', 'Box Cricket Turf', 'বক্স ক্রিকেট টার্ফ',
      'Full-enclosure high-netting box cricket pitch built on the main shared turf with bowling crease markings and night visibility.',
      'মূল শেয়ার্ড টার্ফে সম্পূর্ণ নেট-ঘেরা বক্স ক্রিকেট পিচ, যেখানে দিনে ও রাতে সমান স্বাচ্ছন্দ্যে খেলা যায়।',
      'Shares main turf with Football and Mini Bar. Soft/tape tennis ball play only. Arrive 10 minutes before slot.',
      'ফুটবল ও মিনি বারের সাথে মূল মাঠ শেয়ার করে। শুধুমাত্র সফট বা টেপ টেনিস বল অনুমোদিত।',
      'High Perimeter Netting · Marked Crease · Stumps Provided · Night Floodlights', 'উঁচু চারপাশের নেট · ক্রিজ মার্কিং · স্টাম্প সরবরাহ · রাতের ফ্লাডলাইট',
      1200, 1500, 1500, 14, 19],
    ['mini_bar_football', 'Mini Bar Game', 'মিনি বার গেম',
      'Fast-paced small-goal football played on twin zones (Mini Bar 01 & Mini Bar 02) on the main turf. Two independent games run simultaneously.',
      'ছোট গোলবারে দ্রুতগতির মিনি বার খেলা। একই সময়ে Mini Bar 01 ও Mini Bar 02-এ দুটি আলাদা খেলা পরিচালনা করা যায়।',
      'Two separate zones (Mini Bar 01 & 02) can run concurrently. Blocked whenever full-turf Football or Cricket is booked.',
      'Mini Bar 01 ও 02 একই সময়ে বুক করা যাবে। ফুল-টার্ফ ফুটবল বা ক্রিকেট চলাকালে মিনি বার বুকিং বন্ধ থাকবে।',
      '2 Simultaneous Zones · Precision Mini Goals · Fast 3v3 / 4v4 Pace · Admin-Configurable Pricing', '২টি একসাথে জোন · মিনি গোলপোস্ট · দ্রুত ৩v৩ / ৪v৪ · অ্যাডমিন-নির্ধারিত মূল্য',
      800, 1000, 1000, 19, 23],
    ['swimming', 'Swimming Pool', 'সুইমিং পুল',
      'Temperature-balanced architectural lap & leisure pool open to all visitors with capacity-controlled hourly sessions and poolside deck.',
      'সবার জন্য উন্মুক্ত আধুনিক সুইমিং পুল। অ্যাকাউন্ট ছাড়াই নির্ধারিত ফি ও সেশন অনুযায়ী একক বা গ্রুপ বুকিং করা যাবে।',
      'Open to all visitors (no account mandatory). Proper swimwear required. Capacity-controlled per session; Individual & Group bookings supported.',
      'সবার জন্য উন্মুক্ত। উপযুক্ত সুইমওয়্যার বাধ্যতামূলক। প্রতি সেশনে ক্যাপাসিটি অনুযায়ী একক ও গ্রুপ বুকিং।',
      'Filtered Crystal Water · Open to All Visitors · Capacity-Managed Slots · Shower & Changing Rooms', 'পরিশোধিত পানি · সবার জন্য উন্মুক্ত · ক্যাপাসিটি-নিয়ন্ত্রিত স্লট · শাওয়ার ও চেঞ্জিং রুম',
      400, 500, 500, 16, 21],
    ['badminton', 'Badminton Court', 'ব্যাডমিন্টন কোর্ট',
      'Dedicated indoor BWF-style matte PVC badminton court with glare-free linear overhead LED lighting and zero wind drift.',
      'আলাদা ইনডোর ম্যাট পিভিসি ব্যাডমিন্টন কোর্ট ও গ্লেয়ার-ফ্রি এলইডি লাইটিং ব্যবস্থা।',
      'Non-marking indoor court shoes strictly required. Exclusive 1-booking-per-slot court reservation.',
      'নন-মার্কিং ইনডোর জুতা বাধ্যতামূলক। একই সময়ে শুধুমাত্র একটি বুকিং অনুমোদিত।',
      'Dedicated Court 01 · Anti-Slip PVC Mat · Anti-Glare LED · Acoustic Enclosure', 'আলাদা কোর্ট ০১ · অ্যান্টি-স্লিপ পিভিসি ম্যাট · গ্লেয়ার-ফ্রি এলইডি · শব্দনিরোধী ঘের',
      600, 800, 800, 19, 23],
    ['pool_8ball', '8-Ball Pool Lounge', '৮-বল পুল লাউঞ্জ',
      'Upscale dark-slate billiards lounge equipped with two tournament-grade slate tables (Board 01 & Board 02) and precision cues.',
      'দুটি আলাদা টুর্নামেন্ট-গ্রেড স্লেট পুল বোর্ড (Board 01 ও Board 02) সমৃদ্ধ প্রিমিয়াম ৮-বল পুল লাউঞ্জ।',
      'Two independent boards (Board 01 & Board 02) can be reserved simultaneously. Refreshments served tableside.',
      'Board 01 এবং Board 02 আলাদাভাবে এবং একই সময়ে বুক করা যাবে।',
      'Board 01 & Board 02 · Slate Tournament Felt · Pro Maple Cues · Lounge Seating', 'বোর্ড ০১ ও বোর্ড ০২ · টুর্নামেন্ট স্লেট ফেল্ট · প্রো ম্যাপল কিউ · লাউঞ্জ বসার ব্যবস্থা',
      450, 600, 600, 19, 24],
  ];
  const upd = d.prepare(`UPDATE activities SET name_en = ?, name_bn = ?, description_en = ?, description_bn = ?, rules_en = ?, rules_bn = ?, features_en = ?, features_bn = ? WHERE code = ?`);
  const hasAct = d.prepare('SELECT 1 FROM activities WHERE code = ?');
  // Rates: replace sample/default rules with the owner's normal, peak and weekend rates.
  const del = d.prepare('UPDATE pricing_rules SET active = 0, updated_at = ? WHERE activity = ? AND active = 1');
  const ins = d.prepare(`INSERT INTO pricing_rules(activity, unit_id, label, name, rate_per_hour, start_minute, end_minute, days_mask, holiday_only, priority, active, is_sample, created_at, updated_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 0, ?, 1, 0, ?, ?)`);
  const FRI_SAT = (1 << 5) | (1 << 6), SAT_SUN = (1 << 6) | (1 << 0);
  for (const [code, en, bn, dEn, dBn, rEn, rBn, fEn, fBn, normal, peak, weekend, ps, pe] of F) {
    if (!hasAct.get(code)) continue;
    upd.run(en, bn, dEn, dBn, rEn, rBn, fEn, fBn, code);
    del.run(now, code);
    ins.run(code, 'normal', 'Normal rate', normal, 0, 1440, 127, 0, now, now);
    // Weekend (Fri & Sat business days): 06:00–24:00 on Fri/Sat, plus 00:00–03:00 after midnight (calendar Sat/Sun).
    ins.run(code, 'weekend', 'Weekend rate (Fri & Sat)', weekend, 360, 1440, FRI_SAT, 5, now, now);
    ins.run(code, 'weekend', 'Weekend rate (after midnight)', weekend, 0, 180, SAT_SUN, 5, now, now);
    ins.run(code, 'peak', `Peak ${ps}:00–${pe === 24 ? '00' : pe}:00`, peak, ps * 60, pe * 60, 127, 10, now, now);
  }
  d.prepare(`UPDATE resources SET capacity = 25 WHERE code = 'swimming_pool'`).run();

  // ---------------------------------------------------------------- contact, location, payments
  const set = (k, v) => d.prepare(`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, JSON.stringify(v), now);
  const get = (k) => { const r = d.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : undefined; };
  const setIfEmpty = (k, v) => { if (!get(k)) set(k, v); };
  setIfEmpty('business_phone', '+880 1700-777007');
  setIfEmpty('business_email', 'hello@nexus7arena.com');
  setIfEmpty('whatsapp_number', '+8801700777007');
  setIfEmpty('business_address_en', 'Plot 14, Sector 7 Athletic Avenue, Uttara, Dhaka 1230');
  setIfEmpty('business_address_bn', 'প্লট ১৪, সেক্টর ৭ অ্যাথলেটিক অ্যাভিনিউ, উত্তরা, ঢাকা ১২৩০');
  setIfEmpty('business_area_en', 'Uttara'); setIfEmpty('business_area_bn', 'উত্তরা');
  setIfEmpty('business_city_en', 'Dhaka'); setIfEmpty('business_city_bn', 'ঢাকা');
  setIfEmpty('map_url', 'https://maps.google.com/?q=Uttara,Dhaka');
  setIfEmpty('venue_lat', '23.8759'); setIfEmpty('venue_lng', '90.3795'); // Uttara (approximate — set the exact pin in Settings)
  set('loyalty_tiers', [
    { code: 'bronze', name_en: 'Bronze Member', name_bn: 'ব্রোঞ্জ মেম্বার', min: 0, perk_en: 'Instant QR vouchers · Booking history · Community match join', perk_bn: 'তাৎক্ষণিক QR ভাউচার · বুকিং ইতিহাস · কমিউনিটি ম্যাচে যোগদান' },
    { code: 'silver', name_en: 'Silver Squad', name_bn: 'সিলভার স্কোয়াড', min: 250, perk_en: 'Weekly recurring slot priority · Off-peak bundle discounts', perk_bn: 'সাপ্তাহিক রিকারিং স্লটে অগ্রাধিকার · অফ-পিক বান্ডেল ছাড়' },
    { code: 'gold', name_en: 'Gold Captain', name_bn: 'গোল্ড ক্যাপ্টেন', min: 500, perk_en: 'Priority tournament invites · Complimentary Mini Bar drink voucher', perk_bn: 'টুর্নামেন্টে অগ্রাধিকার আমন্ত্রণ · মিনি বারে ফ্রি ড্রিংক ভাউচার' },
  ]);
  const pm = d.prepare(`UPDATE payment_methods SET receiving_number = ?, account_name = ?, enabled = 1, updated_at = ? WHERE code = ? AND (receiving_number IS NULL OR receiving_number = '')`);
  pm.run('01700777007', 'NEXUS 7 (Merchant)', now, 'bkash');
  pm.run('01800777007', 'NEXUS 7 (Merchant)', now, 'nagad');
  pm.run('01900777007', 'NEXUS 7 (Personal)', now, 'rocket');
  pm.run('1041070098211', 'NEXUS 7 Sports Ltd · Eastern Bank · A/C 1041070098211', now, 'bank');

  // ---------------------------------------------------------------- refreshment menu
  const catId = (name) => d.prepare('SELECT id FROM item_categories WHERE name_en = ?').get(name)?.id || null;
  const P = [
    ['Coffee Station', 'Signature Iced Americano', 'সিগনেচার আইসড আমেরিকানো', 'Double-shot dark roast espresso poured over crystal ice for pre-match focus.', 85, 180, 42, 'cup', 1],
    ['Coffee Station', 'Velvet Flat White', 'ভেলভেট ফ্ল্যাট হোয়াইট', 'Micro-foamed steamed milk paired with single-origin arabica espresso.', 95, 220, 28, 'cup', 0],
    ['Juice Bar', 'Cold-Pressed Emerald Detox', 'কোল্ড-প্রেসড এমারেল্ড ডিটক্স', 'Green apple, cucumber, mint, and lime pressed fresh post-session.', 90, 200, 18, 'bottle', 1],
    ['Juice Bar', 'Fresh Watermelon Electrolyte', 'ফ্রেশ ওয়াটারমেলন ইলেক্ট্রোলাইট', 'Chilled watermelon juice with Himalayan pink salt and fresh lime.', 70, 160, 4, 'glass', 0],
    ['Drinks', 'Isotonic Sports Hydration (500ml)', 'আইসোটনিক স্পোর্টস ড্রিংক', 'Rapid hydration electrolyte sports beverage chilled to 4°C.', 55, 110, 64, 'bottle', 0],
    ['Snacks', 'High-Protein Oat & Date Bar', 'হাই-প্রোটিন ওট ও খেজুর বার', 'Clean energy snack crafted with roasted almonds, oats, and dark cocoa.', 65, 130, 0, 'pcs', 0],
    ['Food', 'Grilled Chicken Turf Wrap', 'গ্রিল্ড চিকেন টার্ফ র‍্যাপ', 'Herb-marinated chicken breast, crisp greens, and garlic yogurt in whole-wheat wrap.', 140, 280, 22, 'pcs', 1],
    ['Others', 'Pro Grip Socks (Pair)', 'প্রো গ্রিপ মোজা (জোড়া)', 'Anti-slip silicone turf grip socks suitable for Football, Cricket, and Badminton.', 180, 350, 15, 'pair', 0],
  ];
  const insP = d.prepare(`INSERT INTO products(name_en, name_bn, category_id, description_en, purchase_price, selling_price, stock_qty, unit, low_stock_level, track_stock, status, featured, is_sample, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, 5, 1, 'available', ?, 0, 'ai_studio', ?, ?)`);
  const mv = d.prepare(`INSERT INTO stock_movements(product_id, kind, qty, balance, unit_cost, ref, note, created_at) VALUES (?, 'opening', ?, ?, ?, NULL, 'Opening stock (owner menu)', ?)`);
  for (const [cat, en, bn, desc, buy, sell, stock, unit, feat] of P) {
    if (d.prepare('SELECT 1 FROM products WHERE name_en = ? AND deleted_at IS NULL').get(en)) continue;
    const id = Number(insP.run(en, bn, catId(cat), desc, buy, sell, unit, feat, now, now).lastInsertRowid);
    if (stock > 0) { d.prepare('UPDATE products SET stock_qty = ? WHERE id = ?').run(stock, id); mv.run(id, stock, stock, buy, now); }
  }

  // ---------------------------------------------------------------- promo codes (shown in the public Offers section)
  const insC = d.prepare(`INSERT OR IGNORE INTO coupons(code, description, value_type, value, activity, min_amount, max_discount, max_uses, per_customer_limit, valid_from, valid_to, active, is_sample, show_public, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, 0, NULL, NULL, 1, NULL, ?, 1, 0, 1, ?, ?)`);
  insC.run('NEXUS10', 'Welcome 10% Off Turf & Courts', 'percent', 10, '2027-06-30', now, now);
  insC.run('NIGHT200', 'Late Night Match Flat ৳200 Off', 'fixed', 200, '2027-03-31', now, now);
  insC.run('TOURNEY15', 'Tournament Squad Practice 15% Off', 'percent', 15, '2027-12-31', now, now);
};
