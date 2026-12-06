'use strict';
// v8.19 Shop catalog balance: categories with only one item left half of the shop grid empty. Adds common counter
// items to the thin categories. Idempotent and never touches the owner's edits: an item is added only when no product
// (even a deleted one) has that name, and only to a category that exists. Prices are 0 = "Price at the counter" —
// the owner sets real prices in Admin > Products. No stock is tracked until the owner turns it on.
module.exports = function shopCatalogBalance(d) {
  const now = Math.floor(Date.now() / 1000);
  const catId = (name) => d.prepare('SELECT id FROM item_categories WHERE name_en = ?').get(name)?.id || null;
  // [category, sku, name_en, name_bn, description_en, description_bn, unit, image or null]
  const ITEMS = [
    ['Drinks', 'BAL-DRK-1', 'Mineral Water (500ml)', 'মিনারেল ওয়াটার (৫০০ মিলি)', 'Chilled bottled drinking water.', 'ঠান্ডা বোতলজাত পানি।', 'bottle', 'water'],
    ['Drinks', 'BAL-DRK-2', 'Chilled Soft Drink (250ml)', 'ঠান্ডা কোমল পানীয় (২৫০ মিলি)', 'Cold can of soft drink.', 'ঠান্ডা কোমল পানীয়।', 'can', 'soft-drink'],
    ['Drinks', 'BAL-DRK-3', 'Energy Drink (250ml)', 'এনার্জি ড্রিংক (২৫০ মিলি)', 'Chilled energy drink.', 'ঠান্ডা এনার্জি ড্রিংক।', 'can', 'energy-drink'],
    ['Snacks', 'BAL-SNK-1', 'Potato Chips', 'আলুর চিপস', 'Crispy salted potato chips.', 'মুচমুচে লবণাক্ত চিপস।', 'pack', 'chips'],
    ['Food', 'BAL-FD-1', 'Grilled Chicken Sandwich', 'গ্রিলড চিকেন স্যান্ডউইচ', 'Toasted sandwich with grilled chicken and salad.', 'গ্রিলড চিকেন ও সালাদ দিয়ে টোস্টেড স্যান্ডউইচ।', 'pcs', 'chicken-sandwich'],
    ['Coffee Station', 'BAL-COF-1', 'Hot Coffee', 'গরম কফি', 'Freshly brewed hot coffee.', 'সদ্য বানানো গরম কফি।', 'cup', 'hot-coffee'],
    ['Coffee Station', 'BAL-COF-2', 'Cold Coffee', 'কোল্ড কফি', 'Iced milk coffee.', 'বরফ দেওয়া দুধ কফি।', 'cup', 'cold-coffee'],
    ['Juice Bar', 'BAL-JUI-1', 'Fresh Lemon Juice', 'তাজা লেবুর শরবত', 'Fresh lemon with mint and ice.', 'পুদিনা ও বরফ দিয়ে তাজা লেবুর শরবত।', 'glass', 'lemon-juice'],
    ['Juice Bar', 'BAL-JUI-2', 'Seasonal Fruit Juice', 'মৌসুমি ফলের জুস', 'Fresh juice from the fruit of the season.', 'মৌসুমি ফলের তাজা জুস।', 'glass', 'fruit-juice'],
    ['Others', 'BAL-OTH-1', 'Wrist Sweatbands (Pair)', 'রিস্ট সোয়েটব্যান্ড (জোড়া)', 'Cotton wrist sweatbands.', 'সুতি রিস্ট সোয়েটব্যান্ড।', 'pair', null],
    ['Footwear', 'BAL-FW-1', 'Indoor Court Shoes', 'ইনডোর কোর্ট শু', 'Non-marking shoes for indoor courts.', 'ইনডোর কোর্টের জন্য নন-মার্কিং জুতা।', 'pair', null],
  ];
  const exists = d.prepare('SELECT 1 FROM products WHERE name_en = ? OR sku = ?');
  const ins = d.prepare(`INSERT INTO products(sku, name_en, name_bn, category_id, description_en, description_bn, image, purchase_price, selling_price,
      stock_qty, unit, low_stock_level, track_stock, status, featured, is_sample, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 5, 0, 'available', 0, 0, 'default_catalog', ?, ?)`);
  for (const [cat, sku, en, bn, den, dbn, unit, img] of ITEMS) {
    const c = catId(cat);
    if (!c || exists.get(en, sku)) continue;
    ins.run(sku, en, bn, c, den, dbn, img ? `/assets/menu/${img}.webp` : null, unit, now, now);
  }
};
