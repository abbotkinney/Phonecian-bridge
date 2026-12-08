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
  worker_id TEXT PRIMARY KEY REFERENCES nodes(node_id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  cpu_millicores INTEGER NOT NULL CHECK(cpu_millicores BETWEEN 0 AND 250),
  memory_mb INTEGER NOT NULL CHECK(memory_mb BETWEEN 0 AND 256),
  max_runtime_seconds_per_day INTEGER NOT NULL CHECK(max_runtime_seconds_per_day BETWEEN 0 AND 900),
  capabilities_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS worker_grants_budget_insert
BEFORE INSERT ON worker_grants WHEN NEW.enabled=1
BEGIN
  SELECT CASE WHEN (SELECT enabled FROM supervisor_policy WHERE id=1)<>1 THEN RAISE(ABORT,'supervisor disabled') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM worker_grants WHERE enabled=1)+1>(SELECT max_workers FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM worker_grants WHERE enabled=1)+NEW.cpu_millicores>(SELECT max_cpu_millicores FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM worker_grants WHERE enabled=1)+NEW.memory_mb>(SELECT max_memory_mb FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM worker_grants WHERE enabled=1)+NEW.max_runtime_seconds_per_day>(SELECT max_runtime_seconds_per_day FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'runtime budget exceeded') END;
END;
CREATE TRIGGER IF NOT EXISTS worker_grants_budget_update
BEFORE UPDATE ON worker_grants WHEN NEW.enabled=1
BEGIN
  SELECT CASE WHEN (SELECT enabled FROM supervisor_policy WHERE id=1)<>1 THEN RAISE(ABORT,'supervisor disabled') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM worker_grants WHERE enabled=1 AND worker_id<>OLD.worker_id)+1>(SELECT max_workers FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'worker count budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM worker_grants WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.cpu_millicores>(SELECT max_cpu_millicores FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'CPU budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM worker_grants WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.memory_mb>(SELECT max_memory_mb FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'memory budget exceeded') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM worker_grants WHERE enabled=1 AND worker_id<>OLD.worker_id)+NEW.max_runtime_seconds_per_day>(SELECT max_runtime_seconds_per_day FROM supervisor_policy WHERE id=1) THEN RAISE(ABORT,'runtime budget exceeded') END;
END;

CREATE TRIGGER IF NOT EXISTS supervisor_policy_budget_update
BEFORE UPDATE ON supervisor_policy WHEN NEW.enabled=1
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM worker_grants WHERE enabled=1)>NEW.max_workers THEN RAISE(ABORT,'existing worker grants exceed new worker cap') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(cpu_millicores),0) FROM worker_grants WHERE enabled=1)>NEW.max_cpu_millicores THEN RAISE(ABORT,'existing worker grants exceed new CPU cap') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(memory_mb),0) FROM worker_grants WHERE enabled=1)>NEW.max_memory_mb THEN RAISE(ABORT,'existing worker grants exceed new memory cap') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(max_runtime_seconds_per_day),0) FROM worker_grants WHERE enabled=1)>NEW.max_runtime_seconds_per_day THEN RAISE(ABORT,'existing worker grants exceed new runtime cap') END;
END;
