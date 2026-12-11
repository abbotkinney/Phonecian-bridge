import json
from pathlib import Path
import unittest
class RLinkAuthorizationViewTests(unittest.TestCase):
 def test_schema_is_read_only_and_not_radio_authority(self):
  p=Path(__file__).resolve().parents[1]/"rlink-authorization-view.schema.json"
  x=json.loads(p.read_text())
  self.assertEqual(x["properties"]["identity_verified"]["const"],False)
  self.assertEqual(x["properties"]["radio_privileges_enabled"]["const"],False)
  self.assertEqual(x["properties"]["schema"]["const"],"phonecian-rlink-authorization-view/1")
 def test_route_uses_dedicated_token_and_active_lease_binding(self):
  p=Path(__file__).resolve().parents[1]/"src"/"index.ts"
  s=p.read_text()
  self.assertIn("PHONECIAN_SUPERVISOR_RLINK_READ_TOKEN",s)
  self.assertIn("p===\"/v1/supervisor/rlink-authorizations\"",s)
  self.assertIn("supervisor_telemetry_bindings",s)
  self.assertIn("l.status='active'",s)
if __name__=="__main__":unittest.main()
