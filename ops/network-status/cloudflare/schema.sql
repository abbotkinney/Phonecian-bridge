PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS nodes (
  node_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  hostname TEXT NOT NULL,
  version TEXT NOT NULL,
  commit_hash TEXT NOT NULL DEFAULT '',
  uptime_seconds INTEGER NOT NULL DEFAULT 0,
  load1 REAL NOT NULL DEFAULT 0,
  memory_used_percent REAL NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL,
  transport_peer TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node_tokens (
  node_id TEXT PRIMARY KEY REFERENCES nodes(node_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_nodes_received_at ON nodes(received_at);

CREATE TABLE IF NOT EXISTS supervisor_policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  max_workers INTEGER NOT NULL CHECK(max_workers BETWEEN 0 AND 3),
  max_cpu_millicores INTEGER NOT NULL CHECK(max_cpu_millicores BETWEEN 0 AND 250),
  max_memory_mb INTEGER NOT NULL CHECK(max_memory_mb BETWEEN 0 AND 256),
  max_runtime_seconds_per_day INTEGER NOT NULL CHECK(max_runtime_seconds_per_day BETWEEN 0 AND 900),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO supervisor_policy(id,max_workers,max_cpu_millicores,max_memory_mb,max_runtime_seconds_per_day,enabled,updated_at)
VALUES(1,3,250,256,900,0,'1970-01-01T00:00:00.000Z');
CREATE TABLE IF NOT EXISTS worker_grants (
  worker_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  cpu_millicores INTEGER NOT NULL CHECK(cpu_millicores BETWEEN 0 AND 250),
  memory_mb INTEGER NOT NULL CHECK(memory_mb BETWEEN 0 AND 256),
  max_runtime_seconds_per_day INTEGER NOT NULL CHECK(max_runtime_seconds_per_day BETWEEN 0 AND 900),
  capabilities_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
