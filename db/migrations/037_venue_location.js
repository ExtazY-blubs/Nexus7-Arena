'use strict';
// v8.18 Venue location: the address, Plus Code, coordinates and map links now live in ONE shared config
// (public/assets/js/venue.js). The old stored values are replaced so nothing anywhere can point at another place.
module.exports = function venueLocation(d) {
  const { VENUE } = require('../../public/assets/js/venue.js');
  const now = Math.floor(Date.now() / 1000);
  const put = (k, v) => d.prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES (?, ?, ?, NULL)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, JSON.stringify(v), now);
  put('venue_lat', String(VENUE.lat));
  put('venue_lng', String(VENUE.lng));
  put('map_url', VENUE.google.place);
};
