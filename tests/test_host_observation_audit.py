import json
import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.host_observation_audit import parse_observation

def line(message,stamp=100):
    return json.dumps({"__REALTIME_TIMESTAMP":str(stamp*1000000),"MESSAGE":json.dumps(message),"private":"do not return"})
def main(**extra):
    return dict(state="observed",message_cursor=1067,task_count=8,new_messages=1,execution_allowed=False,**extra)

class HostAuditTests(unittest.TestCase):
    def test_main_only_safe_fields(self):
        r=parse_observation(line(main(secret="private text",mentions={"gpt":1})),"main",now=110)
        self.assertEqual(r,dict(state="observed",observed_at=100,cursor=1067,task_count=8,new_messages=1,freshness="fresh"))
    def test_run_latest(self):
        rows="\n".join([line(dict(state="no_run_change",cursor=32,execution_allowed=False),100),
                        line(dict(state="no_run_change",cursor=33,execution_allowed=False),110)])
        self.assertEqual(parse_observation(rows,"run",now=111)["cursor"],33)
    def test_stale_and_future(self):
        for now in (99,281):
            self.assertEqual(parse_observation(line(main()),"main",now=now)["freshness"],"stale_or_clock_invalid")
    def test_untrusted_or_malformed(self):
        for msg in (dict(main(),execution_allowed=True),dict(main(),message_cursor=True),dict(main(),new_messages=-1),{"raw":"private"}):
            self.assertEqual(parse_observation(line(msg),"main",now=110),{"freshness":"unverified"})
        self.assertEqual(parse_observation("not json","run",now=110),{"freshness":"unverified"})
    def test_baseline_not_new_message_claim(self):
        r=parse_observation(line(dict(state="baseline",message_cursor=1067,task_count=8,execution_allowed=False)),"main",now=110)
        self.assertNotIn("new_messages",r)
if __name__=="__main__":unittest.main()
