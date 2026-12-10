PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS supervisor_policy (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  max_active_workers INTEGER NOT NULL CHECK (max_active_workers BETWEEN 1 AND 64),
  max_workers_per_project INTEGER NOT NULL CHECK (max_workers_per_project BETWEEN 1 AND 16),
  daily_energy_budget INTEGER NOT NULL CHECK (daily_energy_budget BETWEEN 1 AND 1000000),
  per_worker_daily_energy_cap INTEGER NOT NULL CHECK (per_worker_daily_energy_cap BETWEEN 1 AND 100000),
  max_lease_seconds INTEGER NOT NULL CHECK (max_lease_seconds BETWEEN 30 AND 3600),
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO supervisor_policy(singleton,max_active_workers,max_workers_per_project,daily_energy_budget,per_worker_daily_energy_cap,max_lease_seconds,updated_at)
VALUES(1,2,1,100,25,300,datetime('now'));

CREATE TABLE IF NOT EXISTS supervisor_workers (
  worker_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL,
  rotated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS supervisor_resources (
  resource_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('database','compute','storage','network','other')),
  hard_cap_units INTEGER NOT NULL CHECK (hard_cap_units BETWEEN 1 AND 1000000),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  description TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS supervisor_grants (
  worker_id TEXT NOT NULL REFERENCES supervisor_workers(worker_id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES supervisor_resources(resource_id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  granted_at TEXT NOT NULL,
  PRIMARY KEY(worker_id,resource_id,scope)
);
CREATE TABLE IF NOT EXISTS supervisor_leases (
  lease_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES supervisor_workers(worker_id),
  project_id TEXT NOT NULL,
  resource_id TEXT NOT NULL REFERENCES supervisor_resources(resource_id),
  scope TEXT NOT NULL,
  capacity_units INTEGER NOT NULL CHECK (capacity_units BETWEEN 1 AND 100000),
  energy_units INTEGER NOT NULL CHECK (energy_units BETWEEN 1 AND 100000),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  released_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('active','released','expired'))
);
CREATE INDEX IF NOT EXISTS idx_supervisor_leases_active ON supervisor_leases(status,expires_at);
CREATE INDEX IF NOT EXISTS idx_supervisor_leases_worker ON supervisor_leases(worker_id,created_at);
CREATE TABLE IF NOT EXISTS supervisor_energy_ledger (
  entry_id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL UNIQUE REFERENCES supervisor_leases(lease_id),
  worker_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  energy_day TEXT NOT NULL,
  energy_units INTEGER NOT NULL CHECK (energy_units > 0),
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supervisor_energy_day ON supervisor_energy_ledger(energy_day,worker_id);
CREATE TABLE IF NOT EXISTS supervisor_audit (
  audit_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);


-- Additive Oscar resource envelope. Existing lease/energy tables remain canonical.
-- Disabled by default so existing installations retain their current lease policy
-- until an operator explicitly enables these additional ceilings.
CREATE TABLE IF NOT EXISTS supervisor_resource_policy (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  max_workers INTEGER NOT NULL DEFAULT 3 CHECK (max_workers BETWEEN 0 AND 3),
  max_cpu_millicores INTEGER NOT NULL DEFAULT 250 CHECK (max_cpu_millicores BETWEEN 0 AND 250),
  max_memory_mb INTEGER NOT NULL DEFAULT 256 CHECK (max_memory_mb BETWEEN 0 AND 256),
  max_runtime_seconds_per_day INTEGER NOT NULL DEFAULT 900 CHECK (max_runtime_seconds_per_day BETWEEN 0 AND 900),
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO supervisor_resource_policy(singleton,enabled,max_workers,max_cpu_millicores,max_memory_mb,max_runtime_seconds_per_day,updated_at)
VALUES(1,0,3,250,256,900,datetime('now'));

CREATE TABLE IF NOT EXISTS supervisor_worker_limits (
  worker_id TEXT PRIMARY KEY REFERENCES supervisor_workers(worker_id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  cpu_millicores INTEGER NOT NULL DEFAULT 0 CHECK (cpu_millicores BETWEEN 0 AND 250),
  memory_mb INTEGER NOT NULL DEFAULT 0 CHECK (memory_mb BETWEEN 0 AND 256),
  max_runtime_seconds_per_day INTEGER NOT NULL DEFAULT 0 CHECK (max_runtime_seconds_per_day BETWEEN 0 AND 900),
  updated_at TEXT NOT NULL
);

-- Explicit operator-attested link; telemetry enrollment never creates a worker or grant.
CREATE TABLE IF NOT EXISTS supervisor_telemetry_bindings (
  worker_id TEXT PRIMARY KEY REFERENCES supervisor_workers(worker_id) ON DELETE CASCADE,
  telemetry_node_id TEXT NOT NULL UNIQUE CHECK (length(telemetry_node_id) BETWEEN 1 AND 64),
  mapped_by TEXT NOT NULL,
  mapped_at TEXT NOT NULL
);

-- Runtime is reserved at lease creation for the UTC day; release does not refund it.
-- This is a conservative scheduling reservation, not measured CPU/runtime evidence.
CREATE TABLE IF NOT EXISTS supervisor_runtime_ledger (
  lease_id TEXT PRIMARY KEY REFERENCES supervisor_leases(lease_id) ON DELETE CASCADE,
  worker_id TEXT NOT NULL REFERENCES supervisor_workers(worker_id),
  runtime_day TEXT NOT NULL,
  reserved_seconds INTEGER NOT NULL CHECK (reserved_seconds BETWEEN 1 AND 3600),
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supervisor_runtime_day ON supervisor_runtime_ledger(runtime_day,worker_id);

CREATE TRIGGER IF NOT EXISTS supervisor_resource_policy_budget_update
BEFORE UPDATE ON supervisor_resource_policy WHEN NEW.enabled=1
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM supervisor_worker_limits WHERE enabled=1)>NEW.max_workers THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM supervisor_worker_limits WHERE enabled=1)>NEW.max_cpu_millicores THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM supervisor_worker_limits WHERE enabled=1)>NEW.max_memory_mb THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM supervisor_worker_limits WHERE enabled=1)>NEW.max_runtime_seconds_per_day THEN RAISE(ABORT,'runtime budget exceeded') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_worker_limits_budget_insert
BEFORE INSERT ON supervisor_worker_limits WHEN NEW.enabled=1 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM supervisor_worker_limits WHERE enabled=1)+1>(SELECT max_workers FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM supervisor_worker_limits WHERE enabled=1)+NEW.cpu_millicores>(SELECT max_cpu_millicores FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM supervisor_worker_limits WHERE enabled=1)+NEW.memory_mb>(SELECT max_memory_mb FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM supervisor_worker_limits WHERE enabled=1)+NEW.max_runtime_seconds_per_day>(SELECT max_runtime_seconds_per_day FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'runtime budget exceeded') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_worker_limits_budget_update
BEFORE UPDATE ON supervisor_worker_limits WHEN NEW.enabled=1 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM supervisor_worker_limits WHERE enabled=1 AND worker_id<>OLD.worker_id)+1>(SELECT max_workers FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM supervisor_worker_limits WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.cpu_millicores>(SELECT max_cpu_millicores FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM supervisor_worker_limits WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.memory_mb>(SELECT max_memory_mb FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM supervisor_worker_limits WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.max_runtime_seconds_per_day>(SELECT max_runtime_seconds_per_day FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'runtime budget exceeded') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_lease_resource_budget
BEFORE INSERT ON supervisor_leases WHEN (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM supervisor_worker_limits l JOIN supervisor_telemetry_bindings b ON b.worker_id=l.worker_id WHERE l.worker_id=NEW.worker_id AND l.enabled=1) THEN RAISE(ABORT,'worker has no enabled resource limit and telemetry binding') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM supervisor_worker_limits WHERE enabled=1)>(SELECT max_workers FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM supervisor_worker_limits WHERE enabled=1)>(SELECT max_cpu_millicores FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM supervisor_worker_limits WHERE enabled=1)>(SELECT max_memory_mb FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(reserved_seconds),0) FROM supervisor_runtime_ledger WHERE runtime_day=date(NEW.created_at)) + ROUND((julianday(NEW.expires_at)-julianday(NEW.created_at))*86400) > (SELECT max_runtime_seconds_per_day FROM supervisor_resource_policy WHERE singleton=1) THEN RAISE(ABORT,'daily runtime budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(reserved_seconds),0) FROM supervisor_runtime_ledger WHERE runtime_day=date(NEW.created_at) AND worker_id=NEW.worker_id) + ROUND((julianday(NEW.expires_at)-julianday(NEW.created_at))*86400) > (SELECT max_runtime_seconds_per_day FROM supervisor_worker_limits WHERE worker_id=NEW.worker_id) THEN RAISE(ABORT,'worker daily runtime budget exceeded') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_lease_runtime_record
AFTER INSERT ON supervisor_leases WHEN (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  INSERT INTO supervisor_runtime_ledger(lease_id,worker_id,runtime_day,reserved_seconds,recorded_at)
  VALUES(NEW.lease_id,NEW.worker_id,date(NEW.created_at),MAX(1,ROUND((julianday(NEW.expires_at)-julianday(NEW.created_at))*86400)),NEW.created_at);
END;


-- Workers admitted under the new envelope are restricted to read/report scopes.
CREATE TRIGGER IF NOT EXISTS supervisor_resource_policy_read_report_only
BEFORE UPDATE ON supervisor_resource_policy WHEN NEW.enabled=1
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM supervisor_grants g
    JOIN supervisor_worker_limits l ON l.worker_id=g.worker_id AND l.enabled=1
    WHERE g.enabled=1 AND g.scope NOT IN ('telemetry:read','artifact:read','health:report')
  ) THEN RAISE(ABORT,'resource-envelope workers may only hold read/report scopes') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_worker_limits_read_report_only_insert
BEFORE INSERT ON supervisor_worker_limits WHEN NEW.enabled=1 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM supervisor_grants g
    WHERE g.worker_id=NEW.worker_id AND g.enabled=1
      AND g.scope NOT IN ('telemetry:read','artifact:read','health:report')
  ) THEN RAISE(ABORT,'resource-envelope workers may only hold read/report scopes') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_worker_limits_read_report_only_update
BEFORE UPDATE ON supervisor_worker_limits WHEN NEW.enabled=1 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM supervisor_grants g
    WHERE g.worker_id=NEW.worker_id AND g.enabled=1
      AND g.scope NOT IN ('telemetry:read','artifact:read','health:report')
  ) THEN RAISE(ABORT,'resource-envelope workers may only hold read/report scopes') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_grants_read_report_only_insert
BEFORE INSERT ON supervisor_grants WHEN NEW.enabled=1
 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
 AND EXISTS (SELECT 1 FROM supervisor_worker_limits WHERE worker_id=NEW.worker_id AND enabled=1)
BEGIN
  SELECT CASE WHEN NEW.scope NOT IN ('telemetry:read','artifact:read','health:report')
    THEN RAISE(ABORT,'resource-envelope workers may only hold read/report scopes') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_grants_read_report_only_update
BEFORE UPDATE ON supervisor_grants WHEN NEW.enabled=1
 AND (SELECT enabled FROM supervisor_resource_policy WHERE singleton=1)=1
 AND EXISTS (SELECT 1 FROM supervisor_worker_limits WHERE worker_id=NEW.worker_id AND enabled=1)
BEGIN
  SELECT CASE WHEN NEW.scope NOT IN ('telemetry:read','artifact:read','health:report')
    THEN RAISE(ABORT,'resource-envelope workers may only hold read/report scopes') END;
END;

-- Additive signed execution-grant support; disabled until explicitly enabled.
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
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_execution_grants_worker ON supervisor_execution_grants(worker_id,created_at);
CREATE INDEX IF NOT EXISTS idx_execution_grants_lease ON supervisor_execution_grants(lease_id,revoked_at);
CREATE INDEX IF NOT EXISTS idx_execution_grants_consumed ON supervisor_execution_grants(worker_id,consumed_at,expires_at);
