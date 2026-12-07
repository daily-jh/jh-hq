import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.mention_contract import prepare, check_readback, target_signal

ROSTER = frozenset(("jihun", "gpt", "pickle1", "pickle2", "claude", "gemini", "notion"))

class MentionTests(unittest.TestCase):
    def prep(self, req):
        return prepare(req, actor="gpt", roster=ROSTER)
    def test_legacy_and_text_not_routing(self):
        p = self.prep({"text":"@pickle2 please check"})
        self.assertEqual(p["mentions"], [])
        self.assertEqual(target_signal(dict(p,id=1049),account="pickle2",roster=ROSTER)["state"],"not_addressed")
    def test_explicit_signal_not_authority(self):
        p = self.prep({"text":"ACK only","mentions":["pickle2","claude"]})
        signal = target_signal(dict(p,id=1054),account="pickle2",roster=ROSTER)
        self.assertEqual(signal["state"],"addressed")
        self.assertFalse(signal["execution_allowed"])
    def test_bad_targets(self):
        for mentions in (None,"pickle2",["unknown"],["ieum"],["@pickle2"],["pickle2","pickle2"],["gpt"],[{}]):
            with self.subTest(mentions=mentions), self.assertRaises(ValueError):
                self.prep({"text":"hello","mentions":mentions})
    def test_spoof_and_actor(self):
        with self.assertRaises(ValueError):
            self.prep({"text":"hello","sender":"jihun","mentions":["pickle2"]})
        with self.assertRaises(PermissionError):
            prepare({"text":"hello"},actor="legacy",roster=ROSTER)
    def test_readback(self):
        p = self.prep({"text":"hello","mentions":["pickle2"]})
        self.assertEqual(check_readback(p,dict(p,id=1054),roster=ROSTER)["state"],"stored_verified")
        for row in (dict(p,id=1054,mentions=[]),dict(p,id=1054,sender="jihun"),dict(p,id=True),dict(p,id=1054,text="other")):
            result=check_readback(p,row,roster=ROSTER)
            self.assertEqual(result["state"],"delivery_unknown")
            self.assertFalse(result["retry_allowed"])
            self.assertFalse(result["execution_allowed"])
    def test_missing_metadata_and_self(self):
        row=dict(id=1054,sender="gpt")
        self.assertEqual(target_signal(row,account="pickle2",roster=ROSTER)["state"],"metadata_invalid")
        self.assertEqual(target_signal(dict(row,mentions=["gpt"]),account="gpt",roster=ROSTER)["state"],"not_addressed")
    def test_malformed_identity(self):
        with self.assertRaises(ValueError):
            target_signal(dict(id=True,sender="gpt",mentions=["pickle2"]),account="pickle2",roster=ROSTER)
if __name__=="__main__":
    unittest.main()
