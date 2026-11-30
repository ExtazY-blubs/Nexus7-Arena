'use strict';
// Default menu photos (free Unsplash licence, credits in public/assets/menu/CREDITS.md).
// Only products WITHOUT a photo get one, so a photo the venue uploads is never replaced.
const PHOTOS = {
  "Signature Iced Americano": '/assets/menu/iced-americano.webp',
  "Cold Coffee": '/assets/menu/cold-coffee.webp',
  "Velvet Flat White": '/assets/menu/flat-white.webp',
  "Hot Coffee": '/assets/menu/hot-coffee.webp',
  "Fresh Lemon Juice": '/assets/menu/lemon-juice.webp',
  "Seasonal Fruit Juice": '/assets/menu/fruit-juice.webp',
  "Cold-Pressed Emerald Detox": '/assets/menu/green-detox.webp',
  "Fresh Watermelon Electrolyte": '/assets/menu/watermelon.webp',
  "Isotonic Sports Hydration (500ml)": '/assets/menu/isotonic.webp',
  "Mineral Water 500ml": '/assets/menu/water.webp',
  "Soft Drink Can": '/assets/menu/soft-drink.webp',
  "Energy Drink": '/assets/menu/energy-drink.webp',
  "Chips": '/assets/menu/chips.webp',
  "High-Protein Oat & Date Bar": '/assets/menu/oat-bar.webp',
  "Chicken Sandwich": '/assets/menu/chicken-sandwich.webp',
  "Grilled Chicken Turf Wrap": '/assets/menu/chicken-wrap.webp',
  "Pro Grip Socks (Pair)": '/assets/menu/gear-socks.webp',
  "Football Socks (pair)": '/assets/menu/gear-socks.webp',
};
function apply(d) {
  const up = d.prepare("UPDATE products SET image = ? WHERE name_en = ? AND (image IS NULL OR image = '')");
  let n = 0;
  for (const [name, src] of Object.entries(PHOTOS)) n += up.run(src, name).changes;
  return n;
}
module.exports = { PHOTOS, apply };
