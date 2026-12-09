'use strict';
// v8.20 "Mini Bar Game" read like a refreshment bar. Rename it to "Mini Bar Football" — only while the default name is
// unchanged, so a name the owner typed in Admin → Facilities is never overwritten.
module.exports = function miniBarFootballName(d) {
  d.prepare(`UPDATE activities SET name_en = 'Mini Bar Football' WHERE code = 'mini_bar_football' AND name_en = 'Mini Bar Game'`).run();
  d.prepare(`UPDATE activities SET name_bn = 'মিনি বার ফুটবল' WHERE code = 'mini_bar_football' AND name_bn = 'মিনি বার গেম'`).run();
};
