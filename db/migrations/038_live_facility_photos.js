'use strict';
// v8.18 Live Facility Snapshots: photos staff upload in Admin > Live snapshots, shown on the home page beside the
// Arena Gallery. image_path is the WebP base ('/images/uploads/live-…'); files are `${image_path}-${width}.webp`.
module.exports = function liveFacilityPhotos(d) {
  d.exec(`CREATE TABLE IF NOT EXISTS live_facility_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    facility_tag TEXT NOT NULL DEFAULT 'general',
    image_path TEXT NOT NULL,
    sizes TEXT NOT NULL DEFAULT '[]',
    width INTEGER, height INTEGER,
    caption_en TEXT, caption_bn TEXT,
    uploaded_by_admin_id INTEGER REFERENCES staff(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_live_photos_active ON live_facility_photos(is_active, sort_order, created_at);`);
};
