import pathlib
import sqlite3
import unittest

SCHEMA = pathlib.Path(__file__).resolve().parents[1] / "schema.sql"

class ResourceBudgetSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(SCHEMA.read_text())
        self.db.execute("INSERT INTO supervisor_resources(resource_id,kind,hard_cap_units,enabled,description,updated_at) VALUES('resource-a','compute',100,1,'test','now')")

    def tearDown(self):
        self.db.close()

    def add_worker(self, worker_id, cpu=100, memory=100, runtime=300):
        self.db.execute(
            "INSERT INTO supervisor_workers(worker_id,project_id,token_hash,enabled,created_at,rotated_at) VALUES(?,?,?,1,?,?)",
            (worker_id, "project-a", "hash-" + worker_id, "2026-12-08T12:00:00Z", "2026-12-08T12:00:00Z"),
        )
        self.db.execute(
            "INSERT INTO supervisor_telemetry_bindings(worker_id,telemetry_node_id,mapped_by,mapped_at) VALUES(?,?,?,?)",
            (worker_id, "node-" + worker_id, "admin", "2026-12-08T12:00:00Z"),
        )
        self.db.execute(
            "INSERT INTO supervisor_worker_limits(worker_id,enabled,cpu_millicores,memory_mb,max_runtime_seconds_per_day,updated_at) VALUES(?,1,?,?,?,?)",
            (worker_id, cpu, memory, runtime, "2026-12-08T12:00:00Z"),
        )

    def enable_policy(self, runtime=900, cpu=250, memory=256, workers=3):
        self.db.execute(
            "UPDATE supervisor_resource_policy SET enabled=1,max_workers=?,max_cpu_millicores=?,max_memory_mb=?,max_runtime_seconds_per_day=?,updated_at=? WHERE singleton=1",
            (workers, cpu, memory, runtime, "2026-12-08T12:00:00Z"),
        )

    def add_lease(self, lease_id, worker_id, seconds):
        created = "2026-12-08T12:00:00Z"
        expires = f"2026-12-08T12:{seconds // 60:02d}:{seconds % 60:02d}Z"
        self.db.execute(
            """INSERT INTO supervisor_leases
            (lease_id,worker_id,project_id,resource_id,scope,capacity_units,energy_units,created_at,expires_at,status)
            VALUES(?,?,?,'resource-a','db:read',1,1,?,?,'active')""",
            (lease_id, worker_id, "project-a", created, expires),
        )

    def test_new_budget_is_disabled_by_default_and_legacy_schema_is_preserved(self):
        row = self.db.execute("SELECT enabled,max_workers,max_cpu_millicores,max_memory_mb,max_runtime_seconds_per_day FROM supervisor_resource_policy WHERE singleton=1").fetchone()
        self.assertEqual(row, (0, 3, 250, 256, 900))
        self.assertIsNotNone(self.db.execute("SELECT name FROM sqlite_master WHERE name='supervisor_leases'").fetchone())
        self.assertIsNotNone(self.db.execute("SELECT name FROM sqlite_master WHERE name='supervisor_energy_ledger'").fetchone())

    def test_enabling_policy_rejects_aggregate_cpu_overcommit(self):
        self.add_worker("w1", cpu=200)
        self.add_worker("w2", cpu=100)
        with self.assertRaises(sqlite3.IntegrityError):
            self.enable_policy(cpu=250)

    def test_enabled_policy_requires_worker_limits_and_telemetry_binding_for_lease(self):
        self.add_worker("w1")
        self.enable_policy()
        self.db.execute("DELETE FROM supervisor_telemetry_bindings WHERE worker_id='w1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.add_lease("lease-1", "w1", 60)

    def test_runtime_reservation_is_recorded_and_daily_cap_is_enforced(self):
        self.add_worker("w1", runtime=300)
        self.enable_policy(runtime=300)
        self.add_lease("lease-1", "w1", 240)
        row = self.db.execute("SELECT reserved_seconds FROM supervisor_runtime_ledger WHERE lease_id='lease-1'").fetchone()
        self.assertEqual(row[0], 240)
        with self.assertRaises(sqlite3.IntegrityError):
            self.add_lease("lease-2", "w1", 120)

    def test_resource_envelope_rejects_existing_non_read_report_grants(self):
        self.add_worker("w1")
        self.db.execute(
            "INSERT INTO supervisor_grants(worker_id,resource_id,scope,enabled,granted_at) VALUES('w1','resource-a','compute:run',1,'now')"
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.enable_policy()

    def test_telemetry_node_binding_is_unique(self):
        self.add_worker("w1")
        self.db.execute("INSERT INTO supervisor_workers(worker_id,project_id,token_hash,enabled,created_at,rotated_at) VALUES('w2','project-a','hash-w2',1,'now','now')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO supervisor_telemetry_bindings(worker_id,telemetry_node_id,mapped_by,mapped_at) VALUES('w2','node-w1','admin','now')")

if __name__ == "__main__":
    unittest.main()
