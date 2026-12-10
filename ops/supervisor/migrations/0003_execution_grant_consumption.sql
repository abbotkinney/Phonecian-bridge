-- Add atomic one-time consumption for execution grants created by migration 0002.
ALTER TABLE supervisor_execution_grants ADD COLUMN consumed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_execution_grants_consumed
  ON supervisor_execution_grants(worker_id, consumed_at, expires_at);
