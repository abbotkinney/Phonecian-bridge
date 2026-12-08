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
