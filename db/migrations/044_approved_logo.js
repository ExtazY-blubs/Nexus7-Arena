'use strict';
// v8.20 The owner approved a final static N7 logo. Installs still on the default traced style (shield) switch to it;
// another style the staff picked on purpose stays (they can choose 'Approved N7 logo' in Admin > Brand). The brand files
// are rewritten at start-up by src/brand.js ensure(); an uploaded logo is never replaced automatically.
module.exports = function approvedLogo(d) {
  const row = d.prepare("SELECT value FROM settings WHERE key = 'brand_logo_variant'").get();
  const cur = row ? (() => { try { return JSON.parse(row.value); } catch { return row.value; } })() : null;
  if (row && cur !== 'shield') return;
  if (row) d.prepare("UPDATE settings SET value = ? WHERE key = 'brand_logo_variant'").run(JSON.stringify('approved'));
};
