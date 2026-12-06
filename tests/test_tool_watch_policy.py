import sys,unittest
from pathlib import Path
from datetime import datetime,timedelta,timezone
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.tool_watch_policy import *
class PolicyTests(unittest.TestCase):
 def setUp(self):
  self.f=ToolFacts("gpt","kordoc.read","synthetic","a"*64,"a"*64,True,True,True,True,True,True,True,True,False)
  self.now=datetime(2026,12,7,9,tzinfo=timezone.utc)
  self.w=Watch("gpt","task-1",1,"RUNNING",self.now,self.now,True,False,True)
 def test_default_off(self):
  self.assertEqual(tool_decision(ToolFacts("gpt","law.lookup","public")),"WAIT_APPROVAL_OR_RUNTIME")
 def test_allowlist(self):
  self.assertEqual(tool_decision(self.f),"ELIGIBLE_RECHECK")
  self.assertEqual(tool_decision(replace(self.f,operation="kskill.payment")),"DENY_UNKNOWN_TOOL")
  self.assertEqual(tool_decision(replace(self.f,account="gemini")),"DENY_SCOPE")
 def test_sensitive_denied(self):
  for c in ("case_private","financial_private","secret","unknown"):
   self.assertEqual(tool_decision(replace(self.f,data_class=c)),"DENY_SCOPE")
 def test_pin_and_isolation(self):
  self.assertEqual(tool_decision(replace(self.f,installed_digest="b"*64)),"WAIT_PINNED_RELEASE")
  self.assertEqual(tool_decision(replace(self.f,offline_verified=False)),"WAIT_OFFLINE_SANDBOX")
  self.assertEqual(tool_decision(replace(self.f,isolated_workspace=False)),"WAIT_OFFLINE_SANDBOX")
 def test_public_lookup(self):
  f=replace(self.f,operation="law.lookup",data_class="public",offline_verified=False,isolated_workspace=False)
  self.assertEqual(tool_decision(f),"ELIGIBLE_RECHECK")
  self.assertEqual(tool_decision(replace(f,data_class="internal_deidentified")),"DENY_SCOPE")
 def test_required_facts(self):
  for k in ("source_verified","task_scope_verified","owner_approved","runtime_verified","quota_allowed","network_policy_verified"):
   self.assertEqual(tool_decision(replace(self.f,**{k:False})),"WAIT_APPROVAL_OR_RUNTIME")
  self.assertEqual(tool_decision(replace(self.f,kill_switch=True)),"WAIT_APPROVAL_OR_RUNTIME")
 def test_watch_healthy(self):
  self.assertEqual(watch_decision(self.w,self.now)["action"],"NO_ALERT")
  self.assertEqual(watch_decision(replace(self.w,state="QUEUED",heartbeat_at=None),self.now)["action"],"NO_ALERT")
 def test_watch_unknown_not_failure(self):
  d=watch_decision(replace(self.w,evidence_verified=False),self.now)
  self.assertEqual(d["action"],"OBSERVATION_UNKNOWN")
  self.assertFalse(d["rerun"])
 def test_stale_and_future(self):
  for t in (self.now-timedelta(hours=1),self.now+timedelta(seconds=1)):
   self.assertEqual(watch_decision(replace(self.w,observed_at=t),self.now)["action"],"OBSERVATION_UNKNOWN")
 def test_heartbeat(self):
  d=watch_decision(replace(self.w,heartbeat_at=self.now-timedelta(hours=1)),self.now)
  self.assertEqual(d["action"],"HEARTBEAT_REVIEW")
  self.assertFalse(d["rerun"])
 def test_unknown_intent(self):
  for w in (replace(self.w,state="UNKNOWN"),replace(self.w,state="TIMED_OUT"),replace(self.w,lease_expired=True)):
   d=watch_decision(w,self.now)
   self.assertEqual(d["action"],"RECONCILE")
   self.assertFalse(d["rerun"])
 def test_alert_key(self):
  w=replace(self.w,state="FAILED")
  a=watch_decision(w,self.now)
  self.assertEqual(a,watch_decision(w,self.now+timedelta(seconds=5)))
  self.assertNotEqual(a["alert_key"],watch_decision(replace(w,version=2),self.now)["alert_key"])
 def test_bad_input(self):
  self.assertEqual(watch_decision(replace(self.w,version=True),self.now)["action"],"UNKNOWN")
  self.assertEqual(watch_decision(self.w,self.now.replace(tzinfo=None))["action"],"UNKNOWN")
if __name__=="__main__":unittest.main()
