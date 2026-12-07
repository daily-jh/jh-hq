import sys
import unittest
from dataclasses import replace
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.runtime_routes import Observation,assess

GPT=Observation("gpt_schedule","gpt",100,True,True,False,True,False)
class RuntimeRouteTests(unittest.TestCase):
    def test_paused_not_resumed(self):
        self.assertEqual(assess("gpt_schedule",GPT,now=101)["state"],"paused_or_disabled")
    def test_interactive_not_scheduled(self):
        o=Observation("gpt_connector","gpt",100,True,True,True,True,True)
        self.assertEqual(assess(o.route,o,now=101)["state"],"interactive_only")
    def test_missing_notion_binding(self):
        o=Observation("notion_agent","notion",100,True,False)
        self.assertEqual(assess(o.route,o,now=101)["state"],"binding_missing")
    def test_active_not_ack(self):
        o=replace(GPT,enabled=True)
        self.assertEqual(assess(o.route,o,now=101)["state"],"automatic_ack_unverified")
    def test_ack_not_permission(self):
        o=replace(GPT,enabled=True,independent_ack=True)
        r=assess(o.route,o,now=101)
        self.assertEqual(r["state"],"automatic_ack_observed")
        self.assertFalse(r["wake_allowed"] or r["execution_allowed"])
    def test_stale_future_and_cross_account(self):
        self.assertEqual(assess(GPT.route,GPT,now=1001)["state"],"stale")
        for o in (replace(GPT,observed_at=102),replace(GPT,account="notion"),
                  replace(GPT,authenticated=False),replace(GPT,enabled=1)):
            self.assertEqual(assess(GPT.route,o,now=101)["state"],"unverified")
    def test_invalid_route(self):
        with self.assertRaises(ValueError):assess("unknown",None,now=101)
if __name__=="__main__":unittest.main()
