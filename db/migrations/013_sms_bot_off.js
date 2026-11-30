'use strict';
// v5.3 — owner's decision: the SMS bot (auto-confirming payments from forwarded bKash/Nagad/Rocket SMS) is switched OFF.
// Payments are confirmed by (1) the bKash checkout API, when connected and tested, or (2) staff checking the TrxID by hand.
// Forwarded SMS are still stored as evidence for staff; Admin > SMS settings can switch the bot back on later.
module.exports = function smsBotOff(d, now) {
  d.prepare(`INSERT INTO settings(key, value, updated_at, updated_by) VALUES ('sms_auto_match_enabled', 'false', ?, NULL)
    ON CONFLICT(key) DO UPDATE SET value = 'false', updated_at = excluded.updated_at`).run(now);
  d.prepare(`INSERT INTO audit_logs(actor_type, actor_id, action, entity, entity_id, old_values, new_values, reason, ip, created_at)
    VALUES ('system', NULL, 'setting.update', 'setting', 'sms_auto_match_enabled', NULL, '{"sms_auto_match_enabled":false}', 'Owner turned off SMS auto-confirmation (v5.3)', NULL, ?)`).run(now);
};
