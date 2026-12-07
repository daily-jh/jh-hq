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
        qa=Binding("pickle2","pickle2.qa","fixture-project","mock-frontier","fixture-session","1.0",sha256(self.snapshot).hexdigest())
        self.profiles["pickle2.qa"]=Profile(qa,True,True,True,True,self.now)
        self.auth=Authenticator({"jihun":"owner-fixture","gpt":"gpt-fixture","pickle2":"qa-fixture"})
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
    def recovery(self,t,key="owner-fixture",method="GET"):
        return self.api.handle(method,PREFIX+"/"+t["task_id"]+"/recovery",{"x-api-key":key},None)

    def test_recovery_after_expiry_and_policy_change_without_dispatch(self):
        t=self.claimed()
        gate=self.gate(t)
        self.assertEqual(gate.run(self.runner).status,"completed")
        self.now+=1000
        self.facts=Readiness()
        self.profiles["gpt.plan"]=replace(self.profiles["gpt.plan"],
            binding=replace(self.profiles["gpt.plan"].binding,model="changed"))
        before=list(self.c.iterdump())
        for key in ("owner-fixture","gpt-fixture"):
            s,p=self.recovery(t,key)
            self.assertEqual(s,200,p)
            self.assertEqual(p["state"],"result_saved")
            self.assertEqual(p["evidence_kind"],"mock_worker")
            self.assertEqual(p["fixture_report_state"],"not_queued")
            self.assertNotIn("output",p)
            self.assertFalse(p["external_dispatch"])
        self.assertEqual(before,list(self.c.iterdump()))
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_recovery_unknown_no_replay_or_false_completion(self):
        t=self.claimed()
        self.assertEqual(self.recovery(t)[1]["state"],"intent_only")
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.now+=180
        s,p=self.recovery(t)
        self.assertEqual(s,200,p)
        self.assertEqual(p["state"],"needs_confirmation")
        self.assertNotIn("result_hash",p)
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_recovery_mismatched_worker_or_outbox_evidence(self):
        t=self.claimed()
        g=self.gate(t)
        self.assertEqual(g.run(self.runner).status,"completed")
        self.c.execute("UPDATE v6_handoff_outbox SET result_hash=?",(sha256(b"wrong").hexdigest(),))
        self.assertEqual(self.recovery(t)[1]["state"],"needs_confirmation")
        self.c.execute("UPDATE v6_handoff_outbox SET result_hash=(SELECT result_hash FROM v6_handoff_receipts)")
        self.c.execute("UPDATE idempotency_keys SET result_json='{}'")
        self.assertEqual(self.recovery(t)[1]["state"],"needs_confirmation")
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_recovery_acl_manual_fixture_and_no_write_method(self):
        t=self.claimed()
        self.call(PREFIX+"/"+t["task_id"]+"/result",{"version":t["version"],"fence":t["fencing_token"]},"gpt-fixture")
        self.now+=180
        self.assertEqual(self.recovery(t,"gpt-fixture")[1]["evidence_kind"],"manual_fixture")
        self.assertEqual(self.recovery(t,"wrong-key")[0],401)
        other=V3Api(self.c,authenticator=Authenticator({"jihun":"owner-fixture","gpt":"gpt-fixture","pickle2":"qa-fixture"}),handoff_fixture_factory=self.factory)
        self.assertEqual(other.handle("GET",PREFIX+"/"+t["task_id"]+"/recovery",{"x-api-key":"qa-fixture"},None)[0],404)
        self.assertEqual(self.recovery(t,method="POST")[0],405)
        self.assertEqual(self.adapter.dispatch_calls,0)

    def test_authenticated_review_and_atomic_report_queue(self):
        t=self.claimed()
        g=self.gate(t)
        self.assertEqual(g.run(self.runner).status,"completed")
        digest=self.recovery(t)[1]["result_hash"]
        path=PREFIX+"/"+t["task_id"]
        payload={"version":t["version"],"result_hash":digest}
        s,p=self.api.handle("POST",path+"/submit-review",{"x-api-key":"gpt-fixture"},dict(payload,reviewer="gpt"))
        self.assertEqual(s,422)
        review=self.call(path+"/submit-review",payload,"gpt-fixture")["task"]
        approval={"version":review["version"],"result_hash":digest}
        for key in ("gpt-fixture","owner-fixture"):
            self.assertEqual(self.api.handle("POST",path+"/approve-review",{"x-api-key":key},approval)[0],403)
        self.c.execute("""CREATE TRIGGER fail_report_queue BEFORE INSERT ON v6_handoff_outbox
                         WHEN NEW.kind='final_report' BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        self.assertEqual(self.api.handle("POST",path+"/approve-review",{"x-api-key":"qa-fixture"},approval)[0],500)
        self.assertEqual(self.factory(self.c).store.get(t["task_id"])["status"],"REVIEW")
        self.c.execute("DROP TRIGGER fail_report_queue")
        p=self.call(path+"/approve-review",approval,"qa-fixture")
        self.assertEqual(p["state"],"fixture_report_queued")
        self.assertEqual(p["task"]["status"],"APPROVAL")
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_outbox WHERE kind='final_report'").fetchone()[0],1)
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_review_rechecks_current_qa_profile(self):
        t=self.claimed()
        self.assertEqual(self.gate(t).run(self.runner).status,"completed")
        digest=self.recovery(t)[1]["result_hash"]
        path=PREFIX+"/"+t["task_id"]
        submit={"version":t["version"],"result_hash":digest}
        original=self.profiles["pickle2.qa"]
        self.profiles["pickle2.qa"]=replace(original,approved=False)
        self.assertEqual(self.api.handle("POST",path+"/submit-review",{"x-api-key":"gpt-fixture"},submit)[0],409)
        self.profiles["pickle2.qa"]=original
        review=self.call(path+"/submit-review",submit,"gpt-fixture")["task"]
        approve={"version":review["version"],"result_hash":digest}
        for changed in (replace(original,enabled=False),replace(original,approved=False),
                        replace(original,verified_at=self.now-900),
                        replace(original,binding=replace(original.binding,policy_sha256="0"*64)),
                        replace(original,binding=replace(original.binding,project="other-project"))):
            self.profiles["pickle2.qa"]=changed
            self.assertEqual(self.api.handle("POST",path+"/approve-review",{"x-api-key":"qa-fixture"},approve)[0],409)
            self.assertEqual(self.factory(self.c).store.get(t["task_id"])["status"],"REVIEW")
        self.profiles["pickle2.qa"]=original
        self.assertEqual(self.call(path+"/approve-review",approve,"qa-fixture")["state"],"fixture_report_queued")
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_direct_store_proxy_approval_denied(self):
        from v3.v6_tasks import Forbidden
        t=self.claimed()
        g=self.gate(t)
        self.assertEqual(g.run(self.runner).status,"completed")
        digest=self.recovery(t)[1]["result_hash"]
        store=self.factory(self.c).store
        store.transition(t["task_id"],"REVIEW","gpt",{"reviewer":"pickle2","artifact_refs":["fixture:sha256:"+digest]},fencing_token=t["fencing_token"])
        with self.assertRaises(Forbidden):
            store.transition(t["task_id"],"APPROVAL","gpt",{"review_status":"approved","evidence_refs":["fixture-review:"+digest]})
        with self.assertRaises(Forbidden):
            store.transition(t["task_id"],"COMPLETED","gpt",{"reviewer":"gpt","review_status":"approved","evidence_refs":["fixture-review:"+digest]})

    def test_reservation_and_intent_rollback_together(self):
        t=self.claimed()
        g=self.gate(t)
        self.c.execute("""CREATE TRIGGER fail_usage_link BEFORE INSERT ON fixture_worker_usage
            BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        result=g.run(self.runner)
        self.assertEqual(result.code,"intent_not_saved")
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM budget_reservations").fetchone()[0],0)
        self.assertEqual(self.budget.status("pool-fixture",now=self.now)["tokens_used"],0)
        self.assertIsNone(self.c.execute("SELECT worker_lease_id FROM fixture_handoff_worker_links").fetchone()[0])
        self.assertEqual(self.adapter.dispatch_calls,0)

    def test_usage_reconcile_after_failed_finalize_without_replay(self):
        t=self.claimed()
        g=self.gate(t)
        self.c.execute("""CREATE TRIGGER fail_review_usage BEFORE INSERT ON v6_handoff_outbox
            BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        path=PREFIX+"/"+t["task_id"]+"/reconcile-usage"
        payload={"version":t["version"]}
        def call(key):
            return self.api.handle("POST",path,{"x-api-key":key},payload)
        self.assertEqual(call("owner-fixture")[0],409)
        self.assertEqual(call("gpt-fixture")[0],403)
        self.now+=180
        self.c.execute("""CREATE TRIGGER fail_reconcile BEFORE UPDATE ON fixture_worker_usage
            WHEN NEW.state='reconciled' BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        self.assertEqual(call("owner-fixture")[0],500)
        self.assertEqual(self.c.execute("SELECT status FROM budget_reservations").fetchone()[0],"reserved")
        self.c.execute("DROP TRIGGER fail_reconcile")
        s,p=call("owner-fixture")
        self.assertEqual((s,p["state"],p["execution_state"]),(200,"usage_reconciled","needs_confirmation"))
        self.assertEqual(call("owner-fixture")[1]["state"],"duplicate")
        self.assertEqual(self.c.execute("SELECT status FROM budget_reservations").fetchone()[0],"settled")
        self.assertEqual(self.leases.idempotency_record(g.job.idem_key)["status"],"in_progress")
        self.assertEqual(self.recovery(t)[1]["state"],"needs_confirmation")
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_unknown_without_usage_cannot_release_reservation(self):
        t=self.claimed()
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.now+=180
        s,p=self.api.handle("POST",PREFIX+"/"+t["task_id"]+"/reconcile-usage",
            {"x-api-key":"owner-fixture"},{"version":t["version"]})
        self.assertEqual(s,409,p)
        self.assertEqual(self.c.execute("SELECT status FROM budget_reservations").fetchone()[0],"reserved")
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_recovery_plan_read_only_holds_budget(self):
        t=self.claimed()
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.now+=180
        path=PREFIX+"/"+t["task_id"]+"/recovery-plan"
        before=list(self.c.iterdump())
        status,plan=self.api.handle("GET",path,{"x-api-key":"owner-fixture"},None)
        self.assertEqual(status,200,plan)
        self.assertEqual(plan["action"],"RECONCILE_NO_REPLAY")
        self.assertEqual(plan["budget"],"HOLD_RESERVED")
        self.assertTrue(plan["lease_expired"])
        self.assertFalse(plan["rerun_allowed"] or plan["reassign_allowed"] or plan["release_allowed"])
        self.assertEqual(self.api.handle("POST",path,{"x-api-key":"owner-fixture"},{})[0],405)
        self.assertEqual(self.api.handle("GET",path,{"x-api-key":"qa-fixture"},None)[0],404)
        self.assertEqual(before,list(self.c.iterdump()))
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_expired_running_intent_cannot_be_requeued_or_handed_off(self):
        from v3.v6_tasks import InvalidTransition
        t=self.claimed()
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.now+=180
        store=self.factory(self.c).store
        with self.assertRaises(InvalidTransition):
            store.transition(t["task_id"],"HANDOFF","jihun",
                {"waiting_for":"pickle2","wait_reason":"expired"},
                fencing_token=t["fencing_token"],now=self.now)
        wait=store.transition(t["task_id"],"WAITING","gpt",
            {"waiting_for":"jihun","wait_reason":"unknown_outcome"},
            fencing_token=t["fencing_token"],now=self.now)
        for status in ("QUEUED","ACKNOWLEDGED","RUNNING","HANDOFF"):
            with self.assertRaises(InvalidTransition):
                store.transition(t["task_id"],status,"gpt",expected_version=wait["version"],now=self.now)
        self.assertEqual(store.get(t["task_id"])["version"],wait["version"])
        self.assertEqual(self.c.execute("SELECT status FROM budget_reservations").fetchone()[0],"reserved")
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_manual_fixture_result_cannot_attach_worker(self):
        t=self.claimed()
        self.call(PREFIX+"/"+t["task_id"]+"/result",{"version":t["version"],"fence":t["fencing_token"]},"gpt-fixture")
        with self.assertRaises(GateError):self.gate(t)
        self.assertEqual(self.adapter.dispatch_calls,0)

    def queue_after_reopen(self):
        path=str(Path(self.tmp.name)/"fixture.sqlite3")
        self.c.close()
        c=db.connect(path)
        self.addCleanup(c.close)
        api=V3Api(c,authenticator=self.auth,handoff_fixture_factory=self.factory)
        return c,api

    def test_queue_pending_survives_reopen_and_is_role_scoped(self):
        t=self.call(PREFIX,{"source_id":"fixture-queue-pending","role":"gpt.plan"},"owner-fixture")["task"]
        c,api=self.queue_after_reopen()
        before=list(c.iterdump())
        def queue(key,method="GET"):
            return api.handle(method,PREFIX+"/queue",{"x-api-key":key},None)
        for key in ("owner-fixture","gpt-fixture"):
            status,result=queue(key)
            self.assertEqual(status,200,result)
            self.assertEqual(len(result["items"]),1)
            self.assertEqual(result["items"][0]["task"]["task_id"],t["task_id"])
            self.assertEqual(result["items"][0]["action"],"COORDINATOR_REVIEW_PRESTART")
            self.assertFalse(result["execution_allowed"] or result["external_dispatch"])
        self.assertEqual(queue("qa-fixture")[1]["items"],[])
        self.assertEqual(queue("wrong-key")[0],401)
        self.assertEqual(queue("owner-fixture","POST")[0],405)
        self.assertEqual(before,list(c.iterdump()))
        self.assertEqual(self.adapter.dispatch_calls,0)

    def test_queue_unknown_outcome_survives_reopen_no_reclaim(self):
        t=self.claimed()
        g=self.gate(t)
        self.adapter.unavailable_slots.add("slot-fixture")
        self.assertEqual(g.run(self.runner).status,"needs_confirmation")
        self.now+=180
        c,api=self.queue_after_reopen()
        before=list(c.iterdump())
        status,result=api.handle("GET",PREFIX+"/queue",{"x-api-key":"owner-fixture"},None)
        self.assertEqual(status,200,result)
        item=result["items"][0]
        self.assertEqual(item["action"],"RECONCILE_NO_REPLAY")
        self.assertEqual(item["budget"],"HOLD_RESERVED")
        self.assertTrue(item["lease_expired"])
        self.assertFalse(item["execution_allowed"])
        status,_=api.handle("POST",PREFIX+"/"+t["task_id"]+"/claim",
                            {"x-api-key":"gpt-fixture"},{"version":t["version"]})
        self.assertEqual(status,409)
        self.assertEqual(before,list(c.iterdump()))
        self.assertEqual(self.adapter.dispatch_calls,1)

    def test_queue_saved_result_survives_reopen_without_dispatch(self):
        t=self.claimed()
        self.assertEqual(self.gate(t).run(self.runner).status,"completed")
        c,api=self.queue_after_reopen()
        before=list(c.iterdump())
        status,result=api.handle("GET",PREFIX+"/queue",{"x-api-key":"gpt-fixture"},None)
        self.assertEqual(status,200,result)
        self.assertEqual(result["items"][0]["action"],"REVIEW_SAVED_EVIDENCE")
        self.assertFalse(result["items"][0]["execution_allowed"])
        self.assertEqual(before,list(c.iterdump()))
        self.assertEqual(self.adapter.dispatch_calls,1)

if __name__=="__main__": unittest.main(verbosity=2)
