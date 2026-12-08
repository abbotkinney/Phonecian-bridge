import json, random, tempfile, unittest
from pathlib import Path
from cloudram import COUNTRIES, build_queries, refresh, sample_countries

class CloudRAMTests(unittest.TestCase):
    def test_five_unique_foreign_countries(self):
        c=sample_countries(5,"US",random.Random(9))
        self.assertEqual(len(c),5); self.assertEqual(len({x[0] for x in c}),5)
        self.assertNotIn("US",[x[0] for x in c])
    def test_non_english_search(self):
        c=next(x for x in COUNTRIES if x[0]=="Japan")
        q=build_queries(c)
        self.assertEqual(q[0]["language"],"Japanese")
        self.assertIn("クレジットカード",q[0]["query"])
    def test_failed_point_hidden_and_audited(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/"points.json"
            p.write_text(json.dumps({"generation":0,"points":[{"id":"x","docs_url":"https://example.org","probe":{"target":"https://example.org"}}],"history":[]}))
            d,_=refresh(p,Path(t)/"audit.json",do_search=False,checker=lambda u:{"ok":False,"status":"unreachable"},rng=random.Random(2))
            self.assertEqual(d["active_point_ids"],[]); self.assertFalse(d["points"][0]["active"])
            self.assertEqual(d["history"][-1]["event"],"removed_from_active_map")
    def test_recovered_point_restored(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/"points.json"
            p.write_text(json.dumps({"generation":0,"points":[{"id":"x","docs_url":"https://example.org"}],"history":[]}))
            d,_=refresh(p,Path(t)/"audit.json",do_search=False,checker=lambda u:{"ok":True,"status":"site_reachable"},rng=random.Random(2))
            self.assertEqual(d["active_point_ids"],["x"])
    def test_offline_search_does_not_abort(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/"points.json"; p.write_text(json.dumps({"generation":0,"points":[],"history":[]}))
            def fail(q): raise OSError("offline")
            d,a=refresh(p,Path(t)/"audit.json",do_search=True,searcher=fail,checker=lambda u:{"ok":False},rng=random.Random(3))
            self.assertEqual(len(a["queries"]),10); self.assertEqual(len(a["search_errors"]),10)
if __name__=="__main__": unittest.main()
