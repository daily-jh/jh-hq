import sys,unittest
from pathlib import Path
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.session_observation import *
class SessionTests(unittest.TestCase):
 def setUp(self):
  self.b=Binding("opaque-1","claude","claude_code",1,True)
  self.o=accept(self.b,None,seq=1,state="working",now=100,authenticated=True)
 def test_hook_minimal(self):
  self.assertEqual(normalize_claude({"hook_event_name":"PermissionRequest","tool_input":{"command":"SECRET"},"cwd":"/private"}),"permission_wait")
  self.assertIsNone(normalize_claude({"hook_event_name":"Notification","message":"needs your permission"}))
  self.assertEqual(normalize_claude({"hook_event_name":"Notification","notification_type":"permission_prompt"}),"permission_wait")
  self.assertIsNone(normalize_claude({"hook_event_name":"Notification","notification_type":[]}))
  self.assertIsNone(normalize_claude({"hook_event_name":"SessionStart","source":"compact"}))
  self.assertIsNone(normalize_claude({"hook_event_name":"Stop","agent_id":"child"}))
 def test_auth_binding(self):
  self.assertIsNone(accept(self.b,None,seq=1,state="working",now=100))
  self.assertIsNone(accept(replace(self.b,verified=False),None,seq=1,state="working",now=100,authenticated=True))
 def test_order_and_rebinding(self):
  for b,s,t in ((self.b,1,101),(self.b,2,99),(replace(self.b,account="gpt"),2,101),(replace(self.b,generation=2),2,101)):
   self.assertIsNone(accept(b,self.o,seq=s,state="idle",now=t,authenticated=True))
 def test_permission_heartbeat(self):
  p=accept(self.b,self.o,seq=2,state="permission_wait",now=101,authenticated=True)
  h=accept(self.b,p,seq=3,state="heartbeat",now=102,authenticated=True)
  self.assertEqual(h.state,"permission_wait")
 def test_end_terminal(self):
  e=accept(self.b,self.o,seq=2,state="ended",now=101,authenticated=True)
  self.assertIsNone(accept(self.b,e,seq=3,state="working",now=102,authenticated=True))
 def snap(self,obs,now=100,visible=("claude",),coverage=True):
  return snapshot(obs,now=now,visible_accounts=visible,coverage_verified=coverage)
 def test_privacy_and_no_execution(self):
  s=self.snap([self.o]);self.assertFalse(s["execution_authority"])
  self.assertEqual(s["accounts"][0]["working"],1)
  self.assertNotIn("opaque-1",str(s))
  self.assertEqual(self.snap([self.o],visible=("gpt",))["accounts"][0]["working"],0)
 def test_stale_and_unknown(self):
  self.assertEqual(self.snap([self.o],now=191)["accounts"][0]["unknown"],1)
  self.assertEqual(self.snap([self.o],now=99)["accounts"][0]["unknown"],1)
  self.assertEqual(self.snap([],coverage=False)["status"],"unknown")
 def test_dedup_and_conflict(self):
  self.assertEqual(self.snap([self.o,self.o])["accounts"][0]["working"],1)
  self.assertEqual(self.snap([self.o,replace(self.o,state="idle")])["accounts"][0]["unknown"],1)
  self.assertEqual(self.snap([self.o,replace(self.o,binding=replace(self.b,account="gpt"))],visible=("claude","gpt"))["accounts"][0]["unknown"],1)
 def test_new_generation(self):
  x=replace(self.o,binding=replace(self.b,generation=2),seq=1,state="idle")
  self.assertEqual(self.snap([self.o,x])["accounts"][0]["idle"],1)
if __name__=="__main__":unittest.main()
