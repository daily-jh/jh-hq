import sys,unittest
from pathlib import Path
from datetime import datetime,timedelta,timezone
from dataclasses import replace
import json
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.agent_schedules import *
from v3.ops_efficiency import WakeFacts

class ScheduleTests(unittest.TestCase):
    def setUp(self):
        self.config=json.loads(PATH.read_text())
        self.p=load()
        self.now=datetime(2026,12,7,10,tzinfo=KST)
        self.f=WakeFacts(release_approved=True,profile_verified=True,quota_available=True,
            budget_allowed=True,source_authenticated=True,kill_switch=False,prior_intent=False,pending_count=1)
        self.task=ScheduledTask("gpt",self.now-timedelta(minutes=1),verified=True)
    def due(self,**kw):
        d=dict(profile=self.p["gpt"],task=self.task,now=self.now,facts=self.f,schedule_approved=True)
        d.update(kw);return task_due(**d)
    def test_all_profiles(self):
        self.assertEqual(set(self.p),ACCOUNTS)
        self.assertEqual(self.p["pickle1"].poll_minutes,5)
        self.assertIsNone(self.p["ieum"].poll_minutes)
    def test_default_disabled(self):
        self.assertEqual(poll_due(self.p["pickle1"],self.now),"DISABLED")
        self.assertEqual(self.due(schedule_approved=False),"DISABLED")
    def test_intervals(self):
        for account,p in self.p.items():
            if p.mode=="manual":continue
            args=dict(schedule_approved=True,kill_switch=False)
            self.assertEqual(poll_due(p,self.now,None,**args),"POLL_INBOX")
            self.assertEqual(poll_due(p,self.now,self.now-timedelta(minutes=p.poll_minutes-1),**args),"WAIT_INTERVAL")
            self.assertEqual(poll_due(p,self.now,self.now-timedelta(minutes=p.poll_minutes),**args),"POLL_INBOX")
            self.assertEqual(poll_due(p,self.now,self.now+timedelta(minutes=1),**args),"BLOCKED")
    def test_due_and_quota(self):
        self.assertEqual(self.due(),"ELIGIBLE_WINDOW")
        for key,val in (("quota_available",False),("budget_allowed",False),("prior_intent",True),("profile_verified",False),("kill_switch",True),("source_authenticated",False)):
            self.assertEqual(self.due(facts=replace(self.f,**{key:val})),"BLOCKED")
        self.assertEqual(self.due(facts=replace(self.f,pending_count=0)),"IDLE")
    def test_outside_window_and_urgent(self):
        night=self.now.replace(hour=3)
        t=replace(self.task,not_before=night)
        self.assertEqual(self.due(now=night,task=t),"WAIT_WINDOW")
        self.assertEqual(self.due(now=night,task=t,facts=replace(self.f,urgent_approved=True)),"ELIGIBLE_URGENT")
        self.assertEqual(self.due(now=night,task=t,facts=replace(self.f,urgent_approved=True,quota_available=False)),"BLOCKED")
    def test_reserved_time_and_expiry(self):
        self.assertEqual(self.due(task=replace(self.task,not_before=self.now+timedelta(minutes=1))),"WAIT_RESERVED_TIME")
        self.assertEqual(self.due(task=replace(self.task,expires_at=self.now)),"EXPIRED")
        self.assertEqual(self.due(task=replace(self.task,verified=False)),"BLOCKED")
        self.assertEqual(self.due(task=replace(self.task,account="claude")),"BLOCKED")
    def test_manual_and_naive(self):
        self.assertEqual(poll_due(self.p["ieum"],self.now,schedule_approved=True,kill_switch=False),"MANUAL")
        self.assertEqual(self.due(profile=self.p["ieum"]),"MANUAL")
        self.assertEqual(self.due(now=self.now.replace(tzinfo=None)),"BLOCKED")
    def test_overnight(self):
        self.config["profiles"]["gpt"]["windows"]=[["22:00","04:00"]]
        p=parse(self.config)["gpt"]
        night=self.now.replace(hour=3)
        self.assertEqual(self.due(profile=p,now=night,task=replace(self.task,not_before=night)),"ELIGIBLE_WINDOW")
    def test_bad_config(self):
        for field,value in (("poll_minutes",True),("poll_minutes",0),("windows",[["08:00","08:00"]]),("windows",[["08:00","12:00"],["11:00","13:00"]]),("windows",[["24:00","01:00"]]),("mode","coordinator")):
            c=json.loads(PATH.read_text());c["profiles"]["gpt"][field]=value
            with self.subTest(field=field,value=value),self.assertRaises(ValueError):parse(c)
if __name__=="__main__":unittest.main()
