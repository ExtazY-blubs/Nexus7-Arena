'use strict';
// v7.8: more personal details on the player's own profile (all optional): date of birth (YYYY-MM-DD), address and a
// short bio. Only the player and staff with customer access see them; nothing here is shown publicly.
module.exports = function profileDetails(d) {
  const cols = d.prepare('PRAGMA table_info(customers)').all().map((c) => c.name);
  if (!cols.includes('date_of_birth')) d.prepare('ALTER TABLE customers ADD COLUMN date_of_birth TEXT').run();
  if (!cols.includes('address')) d.prepare('ALTER TABLE customers ADD COLUMN address TEXT').run();
  if (!cols.includes('bio')) d.prepare('ALTER TABLE customers ADD COLUMN bio TEXT').run();
};
