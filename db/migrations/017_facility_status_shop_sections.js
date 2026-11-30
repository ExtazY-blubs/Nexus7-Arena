'use strict';
// v5.8 — (1) every facility has a status the admin can switch: available / on_hold / coming_soon. "active" stays the
// switch the booking engine reads (only "available" is bookable), so nothing else changes. (2) The shop is split into
// two sections: Food & Drinks and Sports Gear. Existing categories become Food & Drinks, except "Others" (socks)
// which is gear. Three gear categories and SAMPLE gear items with photos are added; the owner sets real prices/stock.
module.exports = function facilityStatusShopSections(d, now) {
  d.exec(`
    ALTER TABLE activities ADD COLUMN status TEXT NOT NULL DEFAULT 'available';
    ALTER TABLE item_categories ADD COLUMN section TEXT NOT NULL DEFAULT 'food';
  `);
  d.prepare(`UPDATE activities SET status = CASE WHEN active = 1 THEN 'available' ELSE 'on_hold' END`).run();
  d.prepare(`UPDATE item_categories SET section = 'gear' WHERE name_en = 'Others'`).run();

  const cat = d.prepare('INSERT OR IGNORE INTO item_categories(name_en, name_bn, icon, sort, active, section) VALUES (?, ?, ?, ?, 1, ?)');
  cat.run('Footwear', 'জুতা ও মোজা', 'box', 20, 'gear');
  cat.run('Equipment', 'খেলার সরঞ্জাম', 'box', 21, 'gear');
  cat.run('Sportswear', 'জার্সি ও শর্টস', 'box', 22, 'gear');
  const catId = (name) => d.prepare('SELECT id FROM item_categories WHERE name_en = ?').get(name)?.id || null;

  // [category, name_en, name_bn, description, price, unit, image]  — SAMPLE prices, no stock (track_stock off: "ask at the counter").
  const G = [
    ['Footwear', 'Turf Football Boots', 'টার্ফ ফুটবল বুট', 'Studded turf boots, sizes 39–44.', 2800, 'pair', 'gear-boots'],
    ['Equipment', 'Training Football (Size 5)', 'ট্রেনিং ফুটবল (সাইজ ৫)', 'Match-weight training ball for turf.', 1200, 'pcs', 'gear-football'],
    ['Equipment', 'Goalkeeper Gloves', 'গোলকিপার গ্লাভস', 'Latex-palm keeper gloves with wrist strap.', 1100, 'pair', 'gear-gk-gloves'],
    ['Equipment', 'Cricket Bat', 'ক্রিকেট ব্যাট', 'Willow bat for tape-ball and leather-ball games.', 2500, 'pcs', 'gear-cricket-bat'],
    ['Equipment', 'Cricket Ball', 'ক্রিকেট বল', 'Leather cricket ball.', 450, 'pcs', 'gear-cricket-ball'],
    ['Equipment', 'Badminton Racket', 'ব্যাডমিন্টন র‍্যাকেট', 'Lightweight racket with cover.', 1500, 'pcs', 'gear-badminton-racket'],
    ['Equipment', 'Shuttlecocks (Tube of 6)', 'শাটলকক (৬টি)', 'Feather shuttlecocks.', 600, 'tube', 'gear-shuttlecock'],
    ['Sportswear', 'Training Jersey & Shorts Set', 'ট্রেনিং জার্সি ও শর্টস সেট', 'Breathable jersey and shorts, S–XXL.', 950, 'set', 'gear-jersey'],
    ['Sportswear', 'Team T-shirt (name & number on order)', 'টিম টি-শার্ট (নাম ও নম্বর অর্ডারে)', 'Plain team shirts; printing on order.', 550, 'pcs', 'gear-team-kit'],
  ];
  const ins = d.prepare(`INSERT INTO products(sku, name_en, name_bn, category_id, description_en, image, purchase_price, selling_price, stock_qty, unit, low_stock_level, track_stock,
      status, featured, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 5, 0, 'available', 0, 1, ?, ?)`);
  G.forEach(([c, en, bn, desc, price, unit, img], i) => {
    if (d.prepare('SELECT 1 FROM products WHERE name_en = ? AND deleted_at IS NULL').get(en)) return;
    ins.run(`GEAR-${String(i + 1).padStart(3, '0')}`, en, bn, catId(c), `SAMPLE item – ${desc} Set your real price in Admin.`, `/assets/menu/${img}.webp`, price, unit, now, now);
  });
  require('../../src/menuPhotos').apply(d); // socks get their photo
};
