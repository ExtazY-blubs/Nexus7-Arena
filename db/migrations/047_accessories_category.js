'use strict';
// v8.23 Shop: an "Accessories" category (gear section) for the new Accessories card. The items the system seeded that are
// clearly accessories (goalkeeper gloves, shuttlecocks) move into it, keeping every category an even count — but only while they are
// still in the category they were seeded in ("Equipment"), so anything the owner re-filed stays where it is.
// The owner can move any item in Admin. If an "Accessories" category already exists, it is reused.
module.exports = function accessoriesCategory(d) {
  let cat = d.prepare(`SELECT id FROM item_categories WHERE lower(name_en) = 'accessories'`).get();
  if (!cat) {
    d.prepare(`INSERT INTO item_categories(name_en, name_bn, icon, sort, active, section) VALUES ('Accessories', 'আনুষঙ্গিক', 'box', 23, 1, 'gear')`).run();
    cat = d.prepare(`SELECT id FROM item_categories WHERE lower(name_en) = 'accessories'`).get();
  }
  const seeded = [['Goalkeeper Gloves', 'Equipment'], ['Shuttlecocks (Tube of 6)', 'Equipment']];
  const move = d.prepare(`UPDATE products SET category_id = ? WHERE deleted_at IS NULL AND name_en = ?
    AND category_id = (SELECT id FROM item_categories WHERE name_en = ?)`);
  for (const [n, from] of seeded) move.run(cat.id, n, from);
};
