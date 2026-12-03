'use strict';
// v8.4 In-app screenshot verification agent: what the agent read and when. Stamped once, at submission, never updated
// (payment history is append-only). agent_verified = 1 only when the TrxID read from the screenshot equals the TrxID entered.
module.exports = function paymentAgent(d) {
  const cols = d.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
  if (!cols.includes('agent_verified')) d.exec('ALTER TABLE payments ADD COLUMN agent_verified INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('agent_extracted_trx_id')) d.exec('ALTER TABLE payments ADD COLUMN agent_extracted_trx_id TEXT');
  if (!cols.includes('agent_verified_at')) d.exec('ALTER TABLE payments ADD COLUMN agent_verified_at INTEGER');
  d.exec(`DROP TRIGGER IF EXISTS payments_agent_once;
    CREATE TRIGGER payments_agent_once BEFORE UPDATE OF agent_verified, agent_extracted_trx_id, agent_verified_at ON payments
      BEGIN SELECT RAISE(ABORT, 'agent verification is recorded once'); END;`);
};
