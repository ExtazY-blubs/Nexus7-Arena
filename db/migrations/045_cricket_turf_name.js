'use strict';
// v8.20.2 Owner: the facility is called "Cricket Turf" (not "Box Cricket Turf"). Renames the name and the description
// wording in both languages wherever the old words are still there (a name staff changed to something else stays),
// and the SAMPLE community post that mentions it.
module.exports = function cricketTurfName(d) {
  d.prepare(`UPDATE activities SET
      name_en = replace(replace(name_en, 'Box Cricket', 'Cricket'), 'box cricket', 'cricket'),
      name_bn = replace(name_bn, 'বক্স ক্রিকেট', 'ক্রিকেট'),
      description_en = replace(replace(description_en, 'Box cricket', 'Cricket'), 'box cricket', 'cricket'),
      description_bn = replace(description_bn, 'বক্স ক্রিকেট', 'ক্রিকেট')
    WHERE name_en LIKE '%box cricket%' OR name_bn LIKE '%বক্স ক্রিকেট%' OR description_en LIKE '%box cricket%' OR description_bn LIKE '%বক্স ক্রিকেট%'`).run();
  const t = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'community_posts'").get();
  if (t) d.prepare("UPDATE community_posts SET body = replace(body, 'box cricket', 'cricket') WHERE body LIKE 'SAMPLE post:%box cricket%'").run();
};
