'use strict';
// v4 "floodlight" look: move brand colours from the old defaults (forest / lime / midnight / ivory) to warm black, cream and
// floodlight orange. Colours the owner already changed in Admin > Brand are left exactly as they are.
module.exports = function floodlight(d) {
  const swap = [['brand_primary', '#102D25', '#24170F'], ['brand_accent', '#B7F34A', '#FF6A2B'], ['brand_dark', '#101713', '#0F0C0A'], ['brand_light', '#F4F6F2', '#F3EDE4']];
  const t = Math.floor(Date.now() / 1000);
  let changed = 0;
  for (const [key, from, to] of swap) {
    changed += d.prepare('UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND upper(value) = upper(?)').run(JSON.stringify(to), t, key, JSON.stringify(from)).changes;
  }
  if (changed) {
    const v = d.prepare("SELECT value FROM settings WHERE key = 'brand_version'").get();
    if (v) d.prepare("UPDATE settings SET value = ?, updated_at = ? WHERE key = 'brand_version'").run(JSON.stringify((Number(JSON.parse(v.value)) || 1) + 1), t);
  }
};
