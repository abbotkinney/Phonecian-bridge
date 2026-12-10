import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "schema.sql"
MIGRATION = ROOT / "migrations" / "0002_execution_grants.sql"
CONSUMPTION_MIGRATION = ROOT / "migrations" / "0003_execution_grant_consumption.sql"


class ExecutionGrantSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        legacy_schema = SCHEMA.read_text().split("-- Additive signed execution-grant support")[0]
        self.db.executescript(legacy_schema)
        self.db.executescript(MIGRATION.read_text())
        self.db.executescript(CONSUMPTION_MIGRATION.read_text())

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

    def test_atomic_grant_consumption_rechecks_authority_and_is_single_use(self):
        now = "2026-12-09T00:00:00Z"
        self.db.execute("INSERT INTO supervisor_workers VALUES(?,?,?,?,?,?)",
            ("worker-a", "project-a", "hash", 1, now, now))
        self.db.execute("INSERT INTO supervisor_resources VALUES(?,?,?,?,?,?)",
            ("resource-a", "compute", 10, 1, "", now))
        self.db.execute("INSERT INTO supervisor_leases VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("lease-a", "worker-a", "project-a", "resource-a", "compute:run", 1, 1,
             now, "2026-12-09T00:05:00Z", None, "active"))
        self.db.execute("INSERT INTO supervisor_telemetry_bindings VALUES(?,?,?,?)",
            ("worker-a", "node-a", "admin", now))
        self.db.execute("INSERT INTO supervisor_execution_profiles VALUES(?,?,?,?,?,?,?,?)",
            ("worker-a", "resource-a", "sensor.read", "adapter", "1", "low", 1, now))
        self.db.execute("UPDATE supervisor_execution_policy SET enabled=1 WHERE singleton=1")
        self.db.execute("INSERT INTO supervisor_execution_fences VALUES(?,?,?,?)",
            ("resource-a", "node-a", 1, now))
        values = ("grant-a", "worker-a", "lease-a", "resource-a", "node-a", "sensor.read",
                  "adapter", "1", "sha256:" + "a"*64, "low", 1765238700, 1,
                  "key-1", "signature", now)
        self.db.execute(
            "INSERT INTO supervisor_execution_grants(grant_id,worker_id,lease_id,resource_id,machine_id,operation,adapter_id,adapter_version,parameters_digest,risk_ceiling,expires_at,fencing_epoch,key_id,signature,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            values)
        sql = """UPDATE supervisor_execution_grants SET consumed_at=?
        WHERE grant_id=? AND worker_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?
        AND EXISTS(
          SELECT 1 FROM supervisor_leases l
          JOIN supervisor_workers w ON w.worker_id=l.worker_id
          JOIN supervisor_resources r ON r.resource_id=l.resource_id
          JOIN supervisor_telemetry_bindings b ON b.worker_id=l.worker_id
          JOIN supervisor_execution_profiles p ON p.worker_id=l.worker_id AND p.resource_id=l.resource_id
            AND p.operation=supervisor_execution_grants.operation
            AND p.adapter_id=supervisor_execution_grants.adapter_id
            AND p.adapter_version=supervisor_execution_grants.adapter_version
          JOIN supervisor_execution_policy x ON x.singleton=1
          JOIN supervisor_execution_fences f ON f.resource_id=l.resource_id
            AND f.machine_id=supervisor_execution_grants.machine_id
          WHERE l.lease_id=supervisor_execution_grants.lease_id
            AND l.worker_id=supervisor_execution_grants.worker_id
            AND l.resource_id=supervisor_execution_grants.resource_id
            AND l.status='active' AND l.scope='compute:run' AND l.expires_at>?
            AND w.enabled=1 AND r.enabled=1
            AND b.telemetry_node_id=supervisor_execution_grants.machine_id
            AND p.enabled=1 AND p.risk_ceiling='low' AND x.enabled=1
            AND f.epoch=supervisor_execution_grants.fencing_epoch
        ) RETURNING grant_id"""
        first = self.db.execute(sql, (now, "grant-a", "worker-a", 1765238400, now)).fetchone()
        second = self.db.execute(sql, (now, "grant-a", "worker-a", 1765238400, now)).fetchone()
        self.assertEqual(first, ("grant-a",))
        self.assertIsNone(second)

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
