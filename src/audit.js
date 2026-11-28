'use strict';
const db = require('./db');

/** actor: { type: 'staff'|'customer'|'guest'|'system', id } */
function log(actor, action, entity, entityId, oldValues, newValues, reason, ip) {
  db.get().prepare(`INSERT INTO audit_logs(actor_type, actor_id, action, entity, entity_id, old_values, new_values, reason, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    actor?.type || 'system', actor?.id ?? null, action, entity, entityId == null ? null : String(entityId),
    oldValues == null ? null : JSON.stringify(oldValues),
    newValues == null ? null : JSON.stringify(newValues),
    reason || null, ip || null, db.now(),
  );
}

module.exports = { log };
