'use strict';
// v8.20 Tournaments: staff can close registration by hand (the event stays visible) and keep a test/rehearsal
// tournament off the public site without deleting it (its teams, payments and audit history stay intact).
module.exports = function tournamentPublicFlags(d) {
  const cols = d.prepare('PRAGMA table_info(tournaments)').all().map((c) => c.name);
  if (!cols.includes('registration_closed')) d.exec('ALTER TABLE tournaments ADD COLUMN registration_closed INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('hide_public')) d.exec('ALTER TABLE tournaments ADD COLUMN hide_public INTEGER NOT NULL DEFAULT 0');
};
