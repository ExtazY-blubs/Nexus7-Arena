'use strict';
// cPanel "Setup Node.js App" / Passenger entry file (set "Application startup file" to app.js).
// Same start-up as `node server.js`, but without choosing a host: Passenger provides the port. See SHARED-HOSTING.md.
require('./scripts/migrate')({ quiet: true });
const db = require('./src/db');
db.get();
require('./src/brand').ensure().catch((e) => console.error('brand files:', e.message));
try { require('./scripts/import-stock').ensureRegistered(); } catch (e) { console.error('stock images:', e.message); }
const { createApp, startMaintenanceTimers } = require('./server');
const app = createApp();
startMaintenanceTimers();
app.listen(process.env.PORT || require('./src/config').port, () => console.log('Nexus7 running (shared hosting).'));
