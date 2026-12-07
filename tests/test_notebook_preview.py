import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.notebook_preview import plan,summarize_readback,PUBLIC_SOURCES

class NotebookPreviewTests(unittest.TestCase):
    def test_public_only_deterministic_plan(self):
        p=plan()
        self.assertEqual(p,plan())
        self.assertFalse(p["write_allowed"] or p["execution_allowed"])
        self.assertEqual(len(p["candidates"]),len(PUBLIC_SOURCES))
        self.assertEqual(len({r["candidate_key"] for r in p["candidates"]}),len(PUBLIC_SOURCES))
        self.assertTrue(all(r["data_class"]=="public" and r["source"]["webContent"]["url"].startswith("https://developers.google.com/notebook/docs") for r in p["candidates"]))
    def test_probe_no_metadata_leak(self):
        r=summarize_readback(200,{"notebooks":[{"name":"notebooks/abc","displayName":"private title"}],"nextPageToken":"private-token"})
        self.assertEqual(r["state"],"readback_verified")
        self.assertEqual(r["visible_on_sample_page"],1)
        self.assertTrue(r["has_more"])
        self.assertNotIn("private",str(r))
        self.assertFalse(r["write_allowed"] or r["execution_allowed"])
    def test_empty_valid(self):
        self.assertEqual(summarize_readback(200,{})["state"],"readback_verified")
    def test_malformed_response(self):
        for payload in (None,[],{"notebooks":"bad"},{"notebooks":[{"name":"https://other"}]},{"notebooks":[{},{}]}):
            self.assertEqual(summarize_readback(200,payload)["state"],"unverified")
    def test_errors_no_retry_or_leak(self):
        for code,state in ((401,"authorization_required"),(403,"authorization_required"),(429,"quota_or_rate_limited"),(500,"unverified"),(302,"unverified")):
            r=summarize_readback(code,{"error":"secret"})
            self.assertEqual(r["state"],state)
            self.assertNotIn("secret",str(r))
            self.assertFalse(r["execution_allowed"])
if __name__=="__main__": unittest.main()
