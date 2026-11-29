'use strict';
// Owner's choice (v4.3): no "Stock photo" / "AI image" tags on pictures. Admin > Settings can switch them back on.
module.exports = function noPhotoTags(d) {
  d.prepare("UPDATE settings SET value = 'false' WHERE key = 'photos_are_stock'").run();
};
