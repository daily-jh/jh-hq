"""Actual HTTP-created V6 task through existing worker stack; mock provider only."""
import sys
import tempfile
import unittest
from pathlib import Path
from hashlib import sha256
from dataclasses import replace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3 import db
from v3.http_api import Authenticator,V3Api
from v3.handoff_http_fixture import HandoffHttpFixture,PREFIX,GateError
from v3.handoff_policy import Binding,Profile,Readiness
from v3.handoff_worker import WorkerHandoff
from v3.worker_runner import WorkerRunner,MockAdapter,Job
from v3.registry import Registry
from v3.router import Router
from v3.budget import BudgetManager
from v3.lease import LeaseManager

class TestHandoffWorker(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="jhq-v6-handoff-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.c=db.connect(str(Path(self.tmp.name)/"fixture.sqlite3"))
        self.addCleanup(self.c.close)
        self.now=1000.
        self.snapshot=b"synthetic approved policy"
        b=Binding("gpt","gpt.plan","fixture-project","mock-frontier","fixture-session","1.0",sha256(self.snapshot).hexdigest())
        self.profiles={"gpt.plan":Profile(b,True,True,True,True,self.now)}
        self.facts=Readiness(True,True,True,False,True)
        self.auth=Authenticator({"jihun":"owner-fixture","gpt":"gpt-fixture"})
        self.api=V3Api(self.c,authenticator=self.auth,handoff_fixture_factory=self.factory)
        self.registry=Registry(self.c,allow_clock_override=True)
        self.registry.seed_roster()
        self.registry.set_account_online("gpt",True)
        self.budget=BudgetManager(self.c)
        self.budget.register_pool("pool-fixture",token_cap=10000)
        self.adapter=MockAdapter()
        self.registry.register_slot("slot-fixture","mock","mock-frontier","frontier","pool-fixture",["gpt.plan"])
        self.assertTrue(self.registry.verify_slot("slot-fixture",self.adapter,now=self.now).ok)
        self.registry.register_worker("worker-fixture","slot-fixture",parent_account="gpt")
        self.registry.activate_worker("worker-fixture",now=self.now)
        self.leases=LeaseManager(self.c)
        self.runner=WorkerRunner(self.registry,Router(self.registry,self.budget,allow_clock_override=True),self.leases,self.budget,"worker-fixture",self.adapter)
    def factory(self,c):
        return HandoffHttpFixture(c,profiles=self.profiles,snapshot=self.snapshot,facts=self.facts,clock=lambda:self.now)
    def call(self,path,body,key):
        s,p=self.api.handle("POST",path,{"x-api-key":key},body)
        self.assertEqual(s,200,p)
        return p
    def claimed(self):
        t=self.call(PREFIX,{"source_id":"fixture-worker","role":"gpt.plan"},"owner-fixture")["task"]
        path=PREFIX+"/"+t["task_id"]
        t=self.call(path+"/ack",{"version":t["version"]},"gpt-fixture")["task"]
        return self.call(path+"/claim",{"version":t["version"]},"gpt-fixture")["task"]
    def gate(self,t):
        return WorkerHandoff(self.factory(self.c),self.runner,t["task_id"])
    def test_http_worker_result_atomic_and_duplicate(self):
        t=self.claimed()
        gate=self.gate(t)
        s,p=self.api.handle("POST",PREFIX+"/"+t["task_id"]+"/result",{"x-api-key":"gpt-fixture"},{"version":t["version"],"fence":t["fencing_token"]})
        self.assertEqual(s,409,p)
        first=gate.run(self.runner)
        self.assertEqual(first.status,"completed",first)
        self.assertEqual(self.adapter.dispatch_calls,1)
        self.assertEqual(self.gate(t).run(self.runner).status,"duplicate")
        self.assertEqual(self.adapter.dispatch_calls,1)
        self.assertEqual(self.c.execute("SELECT state FROM v6_handoff_receipts").fetchone()[0],"result_saved")
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_outbox").fetchone()[0],1)
        self.assertEqual(self.leases.idempotency_record(gate.job.idem_key)["status"],"done")
        self.assertEqual(self.factory(self.c).store.get(t["task_id"])["status"],"RUNNING")
    def test_ungated_legacy_namespace_blocked(self):
        t=self.claimed()
        for j in [Job.create("gpt.plan",{},idem_key="msg:hq:fixture-worker"),Job.create("gpt.plan",{},job_id=t["task_id"])]:
            self.assertEqual(self.runner.run_once(j,now=self.now).code,"v6_gate_required")
        self.assertEqual(self.adapter.dispatch_calls,0)
    def test_exact_model_worker_and_binding(self):
        t=self.claimed()
        self.c.execute("UPDATE workers SET parent_account='pickle2' WHERE worker_id='worker-fixture'")
        with self.assertRaises(GateError):self.gate(t)
        self.c.execute("UPDATE workers SET parent_account='gpt' WHERE worker_id='worker-fixture'")
        g=self.gate(t)
        self.assertEqual(self.runner.run_once(replace(g.job,role_id="pickle2.qa"),now=self.now,handoff_gate=g).code,"v6_gate_blocked")
        self.c.execute("UPDATE model_slots SET model_label='mock-wrong' WHERE slot_id='slot-fixture'")
        self.assertEqual(g.run(self.runner).code,"v6_gate_blocked")
        self.assertEqual(self.adapter.dispatch_calls,0)
    def test_expired_v6_fence_stops_worker(self):
        t=self.claimed()
        g=self.gate(t)
        self.now+=180
        self.assertEqual(g.run(self.runner).code,"v6_gate_blocked")
        self.assertEqual(self.adapter.dispatch_calls,0)
    def test_unknown_no_fallback_or_replay(self):
        t=self.claimed()
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        first=g.run(self.runner)
        self.assertEqual(first.status,"needs_confirmation")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.assertEqual(self.adapter.dispatch_calls,1)
        self.assertEqual(self.c.execute("SELECT state FROM v6_handoff_receipts").fetchone()[0],"intent")
    def test_worker_finalization_failure_rolls_back_both(self):
        t=self.claimed()
        g=self.gate(t)
        self.c.execute("""CREATE TRIGGER fail_fixture_report BEFORE INSERT ON v6_handoff_outbox
                        BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        r=g.run(self.runner)
        self.assertEqual(r.status,"needs_confirmation",r)
        self.assertEqual(self.c.execute("SELECT state FROM v6_handoff_receipts").fetchone()[0],"intent")
        self.assertEqual(self.leases.idempotency_record(g.job.idem_key)["status"],"in_progress")
        self.assertEqual(self.leases.get(r.lease_id).status,"active")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.assertEqual(self.adapter.dispatch_calls,1)
    def test_manual_fixture_result_cannot_attach_worker(self):
        t=self.claimed()
        self.call(PREFIX+"/"+t["task_id"]+"/result",{"version":t["version"],"fence":t["fencing_token"]},"gpt-fixture")
        with self.assertRaises(GateError):self.gate(t)
        self.assertEqual(self.adapter.dispatch_calls,0)

if __name__=="__main__": unittest.main(verbosity=2)
