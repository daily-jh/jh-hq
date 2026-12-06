import sys,unittest
from pathlib import Path
from datetime import datetime,timedelta
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.capacity_routing import *
from v3.delegation_policy import Grant
from v3.agent_schedules import load

class RoutingTests(unittest.TestCase):
 def setUp(self):
  self.now=datetime(2026,12,7,10,tzinfo=KST)
  self.i=Identity("pickle1","role_key","agent")
  self.s=Source("186","jihun","jh-hq","development",True)
  self.g=Grant("pickle1",frozenset({"jh-hq"}),int(self.now.timestamp())+3600,True)
  self.task=ScheduledTask("gpt",self.now,None,True)
  self.f=WakeFacts(True,True,True,True,True,False,False,1,False)
  self.pool=Pool("shared","tokens",100,40,10,10,10,self.now,self.now+timedelta(hours=1),1,"authoritative",True)
  self.c=Candidate(Target("gpt","gpt.dev",True,True,"api",int(self.now.timestamp())+3600),load()["gpt"],0,5,(Demand("shared","tokens",10),),frozenset({"shared"}),self.f,True,True)
  self.alt=replace(self.c,target=replace(self.c.target,account="claude",role="claude.be"),profile=load()["claude"],priority=1)
 def call(self,**kw):
  a=dict(identity=self.i,source=self.s,grant=self.g,roles={"gpt.dev":"gpt","claude.be":"claude"},scheduled=self.task,pools={"shared":self.pool},candidates=[self.c,self.alt],now=self.now,schedule_approved=True,enabled=True,preferred_role="gpt.dev",task_prestart_verified=True)
  a.update(kw);return advise(**a)
 def test_preferred_and_shared_pool_not_summed(self):
  r=self.call();self.assertEqual(r["action"],"REVIEW_PREFERRED")
  self.assertEqual(r["preferred"]["estimated_capacity"],3)
  self.assertEqual(r["alternatives"][0]["estimated_capacity"],3)
  self.assertFalse(r["execution_allowed"] or r["assignment_allowed"] or r["reservation_allowed"])
 def test_manual_stale_missing_and_wrong_unit(self):
  for p in (replace(self.pool,source="manual"),replace(self.pool,verified=False),replace(self.pool,observed_at=self.now-timedelta(seconds=301)),replace(self.pool,unit="credits"),replace(self.pool,valid_until=self.now+timedelta(minutes=1))):
   self.assertEqual(self.call(pools={"shared":p})["action"],"WAIT_CAPACITY_OR_CONNECTION")
  self.assertEqual(self.call(pools={})["checks"][0]["reason"],"QUOTA_UNVERIFIED")
 def test_zero_and_secondary(self):
  self.assertEqual(self.call(pools={"shared":replace(self.pool,used=100)})["checks"][0]["reason"],"QUOTA_INSUFFICIENT")
  c=replace(self.c,demands=self.c.demands+(Demand("weekly","requests",1),),required_pool_ids=frozenset({"shared","weekly"}))
  p=replace(self.pool,pool_id="weekly",unit="requests",cap=10,used=9,reserved=0,unknown=0,safety=0)
  self.assertEqual(self.call(candidates=[c],pools={"shared":self.pool,"weekly":p})["preferred"]["estimated_capacity"],1)
 def test_unapproved_alternate_and_prior_intent(self):
  c=replace(self.c,facts=replace(self.f,prior_intent=True))
  self.assertEqual(self.call(candidates=[c,self.alt])["action"],"RECONCILE_NO_REPLAY")
  self.assertEqual(self.call(candidates=[replace(self.c,approved_for_task=False),replace(self.alt,approved_for_task=False)])["action"],"WAIT_CAPACITY_OR_CONNECTION")
  self.assertEqual(self.call(candidates=[replace(self.c,target=replace(self.c.target,online=False)),self.alt])["action"],"REVIEW_ALTERNATIVES")
 def test_schedule_and_expiry(self):
  c=replace(self.c,profile=replace(self.c.profile,windows=((600,602),)))
  self.assertEqual(self.call(candidates=[c])["checks"][0]["reason"],"INSUFFICIENT_TIME")
  self.assertEqual(self.call(scheduled=replace(self.task,not_before=self.now+timedelta(minutes=1)))["action"],"WAIT_RESERVED_TIME")
  self.assertEqual(self.call(scheduled=replace(self.task,expires_at=self.now+timedelta(minutes=1)))["checks"][0]["reason"],"INSUFFICIENT_TIME")
 def test_missing_duplicate_constraints(self):
  for c in (replace(self.c,required_pool_ids=frozenset({"shared","weekly"})),replace(self.c,demands=self.c.demands*2),replace(self.c,demands=())):
   self.assertEqual(self.call(candidates=[c])["checks"][0]["reason"],"POOL_BINDING_UNKNOWN")
 def test_authority(self):
  self.assertEqual(self.call(enabled=False)["action"],"BLOCKED")
  self.assertEqual(self.call(task_prestart_verified=False)["action"],"BLOCKED")
  self.assertEqual(self.call(identity=Identity("gpt","role_key","agent"))["action"],"BLOCKED")
  self.assertEqual(self.call(grant=replace(self.g,approved=False))["checks"][0]["reason"],"DELEGATION_DENIED")
  self.assertEqual(self.call(candidates=[self.c,self.c])["action"],"BLOCKED")
if __name__=="__main__":unittest.main()
