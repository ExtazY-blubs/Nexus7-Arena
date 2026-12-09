'use strict';
// v8.20.3 "Cricket Turf" rename, part 2: photo captions (alt text) stored in media_slots still said "Box cricket".
// Only the old words change; a caption staff wrote differently stays as it is.
module.exports = function cricketPhotoCaption(d) {
  const sub = (c) => `${c} = replace(replace(replace(${c}, 'Box cricket', 'Cricket'), 'box cricket', 'cricket'), 'বক্স ক্রিকেট', 'ক্রিকেট')`;
  d.prepare(`UPDATE media_slots SET ${['alt_en', 'alt_bn', 'default_alt_en', 'default_alt_bn'].map(sub).join(', ')}
    WHERE lower(coalesce(alt_en, '') || coalesce(default_alt_en, '')) LIKE '%box cricket%' OR coalesce(alt_bn, '') || coalesce(default_alt_bn, '') LIKE '%বক্স ক্রিকেট%'`).run();
};
