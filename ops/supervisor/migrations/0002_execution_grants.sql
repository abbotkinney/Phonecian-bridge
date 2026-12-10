-- Additive, disabled-by-default signed execution-grant profile.
-- Apply after the existing Supervisor schema. No grants are issued until an
-- operator enables execution policy and provisions an Ed25519 keypair.
CREATE TABLE IF NOT EXISTS supervisor_execution_policy (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  max_ttl_seconds INTEGER NOT NULL DEFAULT 60 CHECK (max_ttl_seconds BETWEEN 5 AND 300),
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO supervisor_execution_policy(singleton,enabled,max_ttl_seconds,updated_at)
VALUES(1,0,60,datetime('now'));

CREATE TABLE IF NOT EXISTS supervisor_execution_profiles (
  worker_id TEXT NOT NULL REFERENCES supervisor_workers(worker_id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES supervisor_resources(resource_id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  adapter_id TEXT NOT NULL,
  adapter_version TEXT NOT NULL,
  risk_ceiling TEXT NOT NULL DEFAULT 'low' CHECK (risk_ceiling='low'),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(worker_id,resource_id,operation)
);

CREATE TABLE IF NOT EXISTS supervisor_execution_fences (
  resource_id TEXT NOT NULL REFERENCES supervisor_resources(resource_id) ON DELETE CASCADE,
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL CHECK (epoch >= 1),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(resource_id,machine_id)
);

CREATE TABLE IF NOT EXISTS supervisor_execution_grants (
  grant_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES supervisor_workers(worker_id) ON DELETE CASCADE,
  lease_id TEXT NOT NULL REFERENCES supervisor_leases(lease_id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES supervisor_resources(resource_id),
  machine_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  adapter_id TEXT NOT NULL,
  adapter_version TEXT NOT NULL,
  parameters_digest TEXT NOT NULL,
  risk_ceiling TEXT NOT NULL CHECK (risk_ceiling='low'),
  expires_at INTEGER NOT NULL,
  fencing_epoch INTEGER NOT NULL CHECK (fencing_epoch >= 1),
  key_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_execution_grants_worker ON supervisor_execution_grants(worker_id,created_at);
CREATE INDEX IF NOT EXISTS idx_execution_grants_lease ON supervisor_execution_grants(lease_id,revoked_at);

-- Add atomic one-time consumption for execution grants.
ALTER TABLE supervisor_execution_grants ADD COLUMN consumed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_execution_grants_consumed
  ON supervisor_execution_grants(worker_id, consumed_at, expires_at);
