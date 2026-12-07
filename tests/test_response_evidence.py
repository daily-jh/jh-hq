import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.response_evidence import audit

TEST = "TEST-20261207-01"
REQ = dict(id=1049, sender="gpt", room="lounge", text=TEST+" @claude", mentions=[])
def reply(mid=1050, sender="pickle1", room="lounge", route="예약(5분 주기)"):
    return dict(id=mid, sender=sender, room=room,
        text=f"[{TEST}] AI | 수신 OK | {route} | 기능 | 제한")

class EvidenceTests(unittest.TestCase):
    def evaluate(self, rows, req=REQ):
        return audit(req, rows, ["pickle1", "claude", "gpt"], TEST)
    def test_ack_is_not_execution(self):
        result = self.evaluate([reply()])
        self.assertFalse(result["execution_allowed"])
        self.assertEqual(result["targets"]["pickle1"]["reported_route"], "예약")
        self.assertFalse(result["targets"]["pickle1"]["automatic_execution_verified"])
        self.assertFalse(result["targets"]["claude"]["structured_mention"])
        self.assertEqual(result["targets"]["claude"]["state"], "not_observed")
    def test_metadata_not_text(self):
        result = self.evaluate([], dict(REQ, mentions=["claude"]))
        self.assertTrue(result["targets"]["claude"]["structured_mention"])
        self.assertEqual(result["targets"]["claude"]["state"], "not_observed")
    def test_filter_old_wrong_room_and_self(self):
        result = self.evaluate([reply(1048), reply(1051,room="other"),
                                reply(1052,sender="gpt")])
        self.assertTrue(all(v["state"]=="not_observed" for v in result["targets"].values()))
    def test_unrelated_report(self):
        result = self.evaluate([dict(reply(),text="unrelated report")])
        self.assertEqual(result["targets"]["pickle1"]["state"], "not_observed")
    def test_distinct_repeat(self):
        result = self.evaluate([reply(1052),reply(1050)])
        self.assertEqual(result["targets"]["pickle1"]["ack_id"],1050)
        self.assertEqual(result["targets"]["pickle1"]["additional_ack_count"],1)
    def test_invalid_duplicate_and_route(self):
        with self.assertRaises(ValueError): self.evaluate([reply(),reply()])
        self.assertEqual(self.evaluate([reply(route="claimed success")])["targets"]["pickle1"]["state"],"not_observed")
if __name__ == "__main__": unittest.main()
