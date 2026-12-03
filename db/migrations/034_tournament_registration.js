'use strict';
// v8.4 Tournament "Booking closed" fix: registration deadlines saved as dd/mm/yy (or dd/mm/yyyy) become YYYY-MM-DD, so
// deadline checks never compare a display string. Statuses and limits are read through one rule in src/tournaments.js.
module.exports = function tournamentRegistration(d) {
  const rows = d.prepare(`SELECT id, registration_deadline AS dl FROM tournaments WHERE registration_deadline IS NOT NULL AND registration_deadline NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`).all();
  const up = d.prepare('UPDATE tournaments SET registration_deadline = ? WHERE id = ?');
  for (const r of rows) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(String(r.dl).trim());
    const iso = m ? `${m[3].length === 2 ? 2000 + Number(m[3]) : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
    up.run(iso, r.id); // unreadable -> no deadline (never silently closed)
  }
};
