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
