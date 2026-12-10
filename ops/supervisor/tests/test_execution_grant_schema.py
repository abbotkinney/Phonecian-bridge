import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "schema.sql"
MIGRATION = ROOT / "migrations" / "0002_execution_grants.sql"


class ExecutionGrantSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        legacy_schema = SCHEMA.read_text().split("-- Additive signed execution-grant support")[0]
        self.db.executescript(legacy_schema)
        self.db.executescript(MIGRATION.read_text())

    def tearDown(self):
        self.db.close()

    def test_fresh_schema_contains_consumed_at(self):
        fresh = sqlite3.connect(":memory:")
        fresh.executescript(SCHEMA.read_text())
        columns = {row[1] for row in fresh.execute("PRAGMA table_info(supervisor_execution_grants)")}
        self.assertIn("consumed_at", columns)
        fresh.close()

    def test_execution_policy_defaults_disabled(self):
        row = self.db.execute(
            "SELECT enabled,max_ttl_seconds FROM supervisor_execution_policy WHERE singleton=1"
        ).fetchone()
        self.assertEqual(row, (0, 60))

    def test_exact_low_risk_profile_and_fencing_are_persisted(self):
        now = "2026-12-09T00:00:00Z"
        self.db.execute(
            "INSERT INTO supervisor_workers VALUES(?,?,?,?,?,?)",
            ("worker-a", "project-a", "hash", 1, now, now),
        )
        self.db.execute(
            "INSERT INTO supervisor_resources VALUES(?,?,?,?,?,?)",
            ("resource-a", "compute", 10, 1, "", now),
        )
        self.db.execute(
            "INSERT INTO supervisor_execution_profiles VALUES(?,?,?,?,?,?,?,?)",
            ("worker-a", "resource-a", "sensor.read", "adapter", "1", "low", 1, now),
        )
        self.db.execute(
            "INSERT INTO supervisor_execution_fences VALUES(?,?,?,?)",
            ("resource-a", "node-a", 1, now),
        )
        self.assertEqual(
            self.db.execute("SELECT epoch FROM supervisor_execution_fences").fetchone(),
            (1,),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO supervisor_execution_profiles VALUES(?,?,?,?,?,?,?,?)",
                ("worker-a", "resource-a", "motor.start", "adapter", "1", "high", 1, now),
            )

    def test_execution_grant_schema_requires_low_risk_and_tracks_revocation_and_consumption(self):
        now = "2026-12-09T00:00:00Z"
        self.db.execute(
            "INSERT INTO supervisor_workers VALUES(?,?,?,?,?,?)",
            ("worker-a", "project-a", "hash", 1, now, now),
        )
        self.db.execute(
            "INSERT INTO supervisor_resources VALUES(?,?,?,?,?,?)",
            ("resource-a", "compute", 10, 1, "", now),
        )
        self.db.execute(
            "INSERT INTO supervisor_leases VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("lease-a", "worker-a", "project-a", "resource-a", "compute:run", 1, 1,
             now, "2026-12-09T00:05:00Z", None, "active"),
        )
        values = ("grant-a", "worker-a", "lease-a", "resource-a", "node-a", "sensor.read",
                  "adapter", "1", "sha256:" + "a"*64, "low", 1765238700, 1,
                  "key-1", "signature", now)
        self.db.execute(
            "INSERT INTO supervisor_execution_grants(grant_id,worker_id,lease_id,resource_id,machine_id,operation,adapter_id,adapter_version,parameters_digest,risk_ceiling,expires_at,fencing_epoch,key_id,signature,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            values,
        )
        self.db.execute(
            "UPDATE supervisor_execution_grants SET consumed_at=? WHERE grant_id=?",
            (now, "grant-a"),
        )
        self.assertEqual(
            self.db.execute("SELECT consumed_at FROM supervisor_execution_grants").fetchone(),
            (now,),
        )
        self.db.execute(
            "UPDATE supervisor_execution_grants SET revoked_at=? WHERE grant_id=?",
            (now, "grant-a"),
        )
        self.assertEqual(
            self.db.execute("SELECT revoked_at FROM supervisor_execution_grants").fetchone(),
            (now,),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO supervisor_execution_grants(grant_id,worker_id,lease_id,resource_id,machine_id,operation,adapter_id,adapter_version,parameters_digest,risk_ceiling,expires_at,fencing_epoch,key_id,signature,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ("grant-b",) + values[1:9] + ("high",) + values[10:],
            )


if __name__ == "__main__":
    unittest.main()
