'use strict';
// v8.1: a staff member's own profile — department, branch and a photo (all optional, edited by the staff member).
module.exports = function staffProfile(d) {
  const cols = d.prepare('PRAGMA table_info(staff)').all().map((c) => c.name);
  if (!cols.includes('department')) d.prepare('ALTER TABLE staff ADD COLUMN department TEXT').run();
  if (!cols.includes('branch')) d.prepare('ALTER TABLE staff ADD COLUMN branch TEXT').run();
  if (!cols.includes('photo')) d.prepare('ALTER TABLE staff ADD COLUMN photo TEXT').run();
};
