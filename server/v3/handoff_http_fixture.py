"""Opt-in HTTP integration fixture for V6 handoff; never a provider executor.

Only a new temporary synthetic database and explicit server injection enable
the route. Role-key authentication is done by V3Api. No production ingress,
CLI, provider or real report. A V6 fence is not an external dispatch lease.
"""
from dataclasses import asdict
from datetime import datetime
from hashlib import sha256
import json
import re
from pathlib import Path
import tempfile
from . import db
from .v6_tasks import V6TaskStore, V6TaskError, TaskNotFound, IdempotencyConflict
from .handoff_receipts import HandoffReceipts
from .handoff_policy import Profile, Readiness, policy_matches
from math import isfinite


PREFIX = "/api/v6/handoff-fixture"
SOURCE = re.compile(r"fixture-[a-z0-9-]{1,48}\Z")
TASK = re.compile(r"fx-[0-9a-f]{64}\Z")


class GateError(Exception):
    pass


class HandoffHttpFixture:
    def __init__(self, conn, *, profiles, snapshot, facts, clock=db.now_ts):
        p = Path(conn.execute("PRAGMA database_list").fetchone()[2]).resolve()
        if (Path(tempfile.gettempdir()).resolve() not in p.parents
                or not p.parent.name.startswith("jhq-v6-handoff-fixture-")
                or p.suffix != ".sqlite3" or conn.in_transaction):
            raise ValueError("isolated fixture database required")
        self.profiles = dict(profiles)
        if not self.profiles or any(type(p) is not Profile or r != p.binding.role
                                   for r,p in self.profiles.items()):
            raise ValueError("invalid fixture registry")
        self.snapshot,self.facts,self.clock = snapshot,facts,clock
        self.store=V6TaskStore(conn,{r:p.binding.account for r,p in self.profiles.items()},"1.0")
        self.receipts=HandoffReceipts(self.store)
        self.conn=conn

    @staticmethod
    def binding_hash(profile):
        return sha256(json.dumps(asdict(profile.binding),sort_keys=True).encode()).hexdigest()

    @staticmethod
    def view(t):
        return {k:t[k] for k in ("task_id","status","assigned_account","assigned_role","version","fencing_token","lease_until")}

    def visible_task(self, task_id, caller):
        t=self.store.get(task_id)
        if (not TASK.fullmatch(task_id) or t["requester"]!=self.store.owner
                or t["data_scope"]!=["synthetic"] or t.get("parent_task_id") is not None
                or not t["idempotency_key"].startswith("msg:hq:fixture-")
                or (caller.actor not in (self.store.owner,t["assigned_account"],t.get("reviewer")))):
            raise TaskNotFound("fixture task not visible")
        source=t["idempotency_key"].removeprefix("msg:hq:")
        if not SOURCE.fullmatch(source) or task_id!="fx-"+sha256(source.encode()).hexdigest():
            raise TaskNotFound("fixture source mismatch")
        return t

    def bound_task(self, task_id, caller):
        t=self.visible_task(task_id,caller)
        p=self.profiles.get(t["assigned_role"])
        if not p or self.binding_hash(p)!=t["role_profile_version"]:
            raise GateError("binding_changed")
        return t,p

    def recovery(self, task_id, caller, *, join_transaction=False):
        """Read only: saved evidence survives expiry, policy revocation and restart.

        A historical receipt is not a new lease or an external report. Never
        return worker output or credentials, and never repair by replay.
        """
        from .lease import LeaseManager
        from .worker_runner import Job
        with db.transaction(self.conn, join_existing=join_transaction):
            t=self.visible_task(task_id,caller)
            result={"fixture":True,"task":self.view(t),"external_dispatch":False,
                    "recovery_only":True,"state":"not_claimed"}
            r=self.receipts._existing(task_id)
            link=self.conn.execute("SELECT * FROM fixture_handoff_worker_links WHERE task_id=?",(task_id,)).fetchone()
            record=LeaseManager(self.conn).idempotency_record(t["idempotency_key"])
            def uncertain():
                return dict(result,state="needs_confirmation")
            if r is None:
                return uncertain() if link or record else result
            if (r["source_key"]!=t["idempotency_key"] or r["account"]!=t["assigned_account"]
                    or r["binding_hash"]!=t["role_profile_version"]
                    or r["fence"]!=t["fencing_token"] or r["task_version"]>t["version"]):
                return uncertain()
            if link and (link["task_version"],link["fence"])!=(r["task_version"],r["fence"]):
                return uncertain()
            if r["state"]!="result_saved":
                if record and record["status"]=="done":
                    return uncertain()
                # No distinction between live/abandoned sends is inferred here.
                return dict(result,state="needs_confirmation" if link or record else "intent_only")
            raw=json.dumps({"fixture":"success"},sort_keys=True)
            expected=sha256(raw.encode()).hexdigest()
            if r["result_json"]!=raw or r["result_hash"]!=expected:
                return uncertain()
            if link:
                j=Job.create(t["assigned_role"],{"fixture":"handoff"},job_id=task_id,
                             idem_key=t["idempotency_key"],est_tokens=10)
                if (not link["worker_lease_id"] or not record or record["status"]!="done"
                        or record["lease_id"]!=link["worker_lease_id"]
                        or record["fingerprint"]!=j.fingerprint()):
                    return uncertain()
                lease=LeaseManager(self.conn).get(link["worker_lease_id"])
                summary=record["result"]
                if (not lease or lease.status!="completed" or lease.job_key!=task_id
                        or lease.worker_id!=link["worker_id"] or not isinstance(summary,dict)
                        or summary.get("job_id")!=task_id or summary.get("role_id")!=t["assigned_role"]
                        or summary.get("slot_id")!=link["slot_id"]
                        or summary.get("output")!={"echo":j.payload,"slot_id":link["slot_id"],
                            "lease_id":lease.lease_id,"provider":"mock"}):
                    return uncertain()
            elif record:
                return uncertain()
            rows={row["kind"]:row for row in self.conn.execute(
                "SELECT * FROM v6_handoff_outbox WHERE task_id=?",(task_id,))}
            review=rows.get("review_pending")
            final=rows.get("final_report")
            if (not review or review["result_hash"]!=expected
                    or review["dedup_key"]!="review:"+r["source_key"]
                    or (final and (final["result_hash"]!=expected
                                   or final["dedup_key"]!="report:"+r["source_key"]))):
                return uncertain()
            return dict(result,state="result_saved",result_hash=expected,
                        evidence_kind="mock_worker" if link else "manual_fixture",
                        review_state=review["state"],
                        fixture_report_state=final["state"] if final else "not_queued")

    def recovery_plan(self,task_id,caller,*,join_transaction=False):
        """Read-only triage from the same transaction as historical evidence.
        Recommendations never confer execution, budget release or reassignment.
        """
        with db.transaction(self.conn,join_existing=join_transaction):
            t=self.visible_task(task_id,caller)
            evidence=self.recovery(task_id,caller,join_transaction=True)
            history=self.store._execution_history_exists(t)
            now=self.clock()
            lease=t.get("lease_until")
            expired=False
            if lease:
                try:
                    expired=datetime.fromisoformat(lease.replace("Z","+00:00")).timestamp()<=now
                except (AttributeError,ValueError,TypeError,OverflowError):
                    expired=True
            policy_ok=t["policy_version"]==self.store.active_policy_version
            assigned=self.profiles.get(t["assigned_role"])
            binding_ok=isinstance(assigned,Profile) and self.binding_hash(assigned)==t["role_profile_version"]
            usage=self.conn.execute("""SELECT u.state AS usage_state,b.status AS reservation_state
                FROM fixture_worker_usage u LEFT JOIN budget_reservations b
                ON b.reservation_id=u.reservation_id WHERE u.task_id=?""",(task_id,)).fetchone()
            if t["status"] in ("COMPLETED","CANCELLED"):
                action="TERMINAL_READ_ONLY"
            elif evidence["state"]=="result_saved":
                action="REVIEW_SAVED_EVIDENCE" if policy_ok and binding_ok else "HISTORICAL_EVIDENCE_ONLY"
            elif evidence["state"]=="needs_confirmation" or history or t["fencing_token"] or t["status"]=="RUNNING":
                action="RECONCILE_NO_REPLAY"
            elif not policy_ok or not binding_ok:
                action="WAIT_POLICY_OR_BINDING"
            elif t["status"] in ("QUEUED","ACKNOWLEDGED","WAITING","WAITING_FOR_EXECUTION"):
                action="COORDINATOR_REVIEW_PRESTART"
            else:
                action="MANUAL_REVIEW"
            budget="NO_LINKED_RESERVATION"
            if usage:
                budget=("HOLD_RESERVED" if usage["reservation_state"]=="reserved"
                    else "SETTLED_READ_ONLY" if usage["reservation_state"]=="settled"
                    else "ACCOUNTING_REVIEW")
            return {"fixture":True,"task":self.view(t),"action":action,
                    "effective_wait_reason":None if policy_ok and binding_ok else
                        ("policy_mismatch" if not policy_ok else "binding_changed"),
                    "execution_history":history,"lease_expired":expired,"budget":budget,
                    "rerun_allowed":False,"reassign_allowed":False,"release_allowed":False}

    def queue_snapshot(self,caller):
        """Bounded, owner/assignee-only inspection of durable fixture tasks.

        No new queue table: the existing task store, receipts and lease/budget
        evidence are authoritative. A prestart candidate is not dispatchable.
        """
        if not caller.is_person or caller.credential!="role_key":
            raise GateError("role_key_required")
        owner=caller.role=="owner" and caller.actor==self.store.owner
        if not owner and caller.role!="agent":
            raise GateError("role_key_required")
        with db.transaction(self.conn):
            # Limit scan to the caller's own synthetic root records; validate
            # full canonical source binding and visibility before projection.
            rows=self.conn.execute("""SELECT task_id FROM v6_tasks
                WHERE requester=? AND parent_task_id IS NULL
                  AND idempotency_key LIKE 'msg:hq:fixture-%'
                  AND data_scope_json=? AND status NOT IN ('COMPLETED','CANCELLED')
                  AND (? OR assigned_account=?)
                ORDER BY created_at,task_id LIMIT 51""",
                (self.store.owner,json.dumps(["synthetic"]),int(owner),caller.actor)).fetchall()
            items=[]
            for row in rows[:50]:
                try:
                    p=self.recovery_plan(row["task_id"],caller,join_transaction=True)
                except TaskNotFound:
                    continue
                items.append({"task":p["task"],"action":p["action"],
                              "budget":p["budget"],"lease_expired":p["lease_expired"],
                              "execution_allowed":False})
            return {"fixture":True,"items":items,"truncated":len(rows)>50,
                    "external_dispatch":False,"execution_allowed":False}

    def reconcile_usage(self,task_id,caller,body):
        """Owner-only accounting correction from stored mock evidence.

        Never clear an unknown key or mark the task completed. No release
        on expiry alone. A real provider needs independently verified billing.
        """
        from .budget import BudgetManager
        from .lease import LeaseManager
        from .worker_runner import Job
        from .router import estimate_cost_micros
        if caller.role!="owner" or caller.actor!=self.store.owner:
            return 403,{"error":"forbidden"}
        if set(body)!={"version"} or type(body["version"]) is not int or body["version"]<1:
            return 422,{"error":"invalid_fixture_fields"}
        with db.transaction(self.conn):
            t=self.visible_task(task_id,caller)
            if t["version"]!=body["version"]:
                raise GateError("stale_version")
            r=self.receipts._existing(task_id)
            link=self.conn.execute("SELECT * FROM fixture_handoff_worker_links WHERE task_id=?",(task_id,)).fetchone()
            u=self.conn.execute("SELECT * FROM fixture_worker_usage WHERE task_id=?",(task_id,)).fetchone()
            if not r or not link or not u or r["state"]!="intent" or not link["worker_lease_id"]:
                raise GateError("unresolved_worker_intent_required")
            if (r["source_key"]!=t["idempotency_key"] or r["account"]!=t["assigned_account"]
                    or r["binding_hash"]!=t["role_profile_version"]
                    or (link["task_version"],link["fence"])!=(r["task_version"],r["fence"])
                    or (t["version"],t["fencing_token"])!=(r["task_version"],r["fence"])
                    or u["lease_id"]!=link["worker_lease_id"]):
                raise GateError("accounting_binding_mismatch")
            leases=LeaseManager(self.conn)
            record=leases.idempotency_record(t["idempotency_key"])
            lease=leases.get(u["lease_id"])
            job=Job.create(t["assigned_role"],{"fixture":"handoff"},job_id=task_id,
                           idem_key=t["idempotency_key"],est_tokens=10)
            now=self.clock()
            if (not record or record["status"]!="in_progress" or record["error"] not in ("unknown_outcome","dispatch_pending")
                    or record["lease_id"]!=u["lease_id"] or record["fingerprint"]!=job.fingerprint()
                    or not lease or lease.job_key!=task_id or lease.worker_id!=link["worker_id"]
                    or lease.status not in ("active","expired") or lease.expires_at>now
                    or not t["lease_until"] or datetime.fromisoformat(t["lease_until"].replace("Z","+00:00")).timestamp()>now):
                raise GateError("prior_execution_not_expired_or_unresolved")
            reservation=self.conn.execute("SELECT * FROM budget_reservations WHERE reservation_id=?",(u["reservation_id"],)).fetchone()
            if not reservation or u["tokens"]!=job.est_tokens or u["cost_micros"]!=estimate_cost_micros(job.est_tokens,1000):
                raise GateError("verified_usage_unavailable")
            if u["state"]=="reconciled" and reservation["status"]=="settled":
                return 200,{"fixture":True,"state":"duplicate","execution_state":"needs_confirmation"}
            if u["state"]!="observed" or reservation["status"]!="reserved":
                raise GateError("accounting_state_conflict")
            result=BudgetManager(self.conn).settle(u["reservation_id"],u["tokens"],u["cost_micros"],
                                                  now=now,join_transaction=True)
            if result.get("already_settled"):
                raise GateError("reservation_already_finalized")
            self.conn.execute("UPDATE fixture_worker_usage SET state='reconciled',reconciled_by=? WHERE task_id=?",
                              (caller.actor,task_id))
            db.log_event(self.conn,"fixture.usage_reconciled",task_id,
                         {"reservation_id":u["reservation_id"],"tokens":u["tokens"],"cost_micros":u["cost_micros"]},
                         actor=caller.actor)
            return 200,{"fixture":True,"state":"usage_reconciled","execution_state":"needs_confirmation",
                        "external_dispatch":False,"tokens":u["tokens"],"cost_micros":u["cost_micros"]}

    def current_reviewer(self, task, now):
        """Fixture-only fresh QA profile gate; no role membership inference."""
        p=self.profiles.get("pickle2.qa")
        assigned=self.profiles.get(task.get("assigned_role"))
        if (not isinstance(assigned,Profile) or self.binding_hash(assigned)!=task.get("role_profile_version")
                or not isinstance(p,Profile) or p.binding.project!=assigned.binding.project or self.store.roles.get("pickle2.qa")!=p.binding.account
                or p.binding.role!="pickle2.qa" or p.binding.account==task.get("executing_account")
                or p.enabled is not True or p.approved is not True
                or p.binding.policy_version!=self.store.active_policy_version
                or not policy_matches(self.snapshot,p.binding.policy_sha256)
                or type(now) not in (int,float) or not isfinite(now)
                or type(p.verified_at) not in (int,float) or not isfinite(p.verified_at)
                or not 0<=now-p.verified_at<900):
            raise GateError("independent_reviewer_not_current")
        return p.binding.account

    def review(self,task_id,action,caller,body):
        if set(body)!={"version","result_hash"} or type(body["version"]) is not int or body["version"]<1 or type(body["result_hash"]) is not str:
            return 422,{"error":"invalid_review_fields"}
        with db.transaction(self.conn):
            t=self.visible_task(task_id,caller)
            if caller.role!="agent":
                return 403,{"error":"forbidden"}
            if t["version"]!=body["version"]:
                raise GateError("stale_version")
            evidence=self.recovery(task_id,caller,join_transaction=True)
            digest=evidence.get("result_hash")
            if evidence["state"]!="result_saved" or evidence.get("evidence_kind")!="mock_worker" or digest!=body["result_hash"]:
                raise GateError("verified_mock_worker_receipt_required")
            now=self.clock()
            if action=="submit-review":
                reviewer=self.current_reviewer(t,now)
                if caller.actor!=t["executing_account"] or t["status"]!="RUNNING":
                    return 403,{"error":"forbidden"}
                if not reviewer or reviewer==caller.actor:
                    raise GateError("independent_reviewer_unavailable")
                updated=self.store.transition(task_id,"REVIEW",caller.actor,
                    {"reviewer":reviewer,"review_status":"pending","artifact_refs":["fixture:sha256:"+digest]},
                    expected_version=t["version"],fencing_token=t["fencing_token"],now=now,join_transaction=True)
                return 200,{"fixture":True,"task":self.view(updated),"state":"review_pending"}
            if caller.actor!=t.get("reviewer") or caller.actor==t["executing_account"] or t["status"]!="REVIEW":
                return 403,{"error":"forbidden"}
            if self.current_reviewer(t,now)!=caller.actor:
                raise GateError("independent_reviewer_binding_changed")
            updated=self.store.transition(task_id,"APPROVAL",caller.actor,
                {"review_status":"approved","evidence_refs":["fixture-review:"+digest]},
                expected_version=t["version"],now=now,join_transaction=True)
            queued=self.receipts.enqueue_fixture_report(task_id,reviewer=caller.actor,
                expected_version=updated["version"],join_transaction=True)
            if queued.state!="report_queued":
                raise GateError(queued.reason)
            return 200,{"fixture":True,"task":self.view(updated),"state":"fixture_report_queued","external_dispatch":False}

    def handle(self, method,path,caller,body):
        # Caller is derived only by the existing V3 HTTP authenticator.
        if not caller.is_person or caller.credential!="role_key":
            return 403,{"error":"forbidden"}
        try:
            if path==PREFIX+"/queue":
                if method!="GET": return 405,{"error":"method_not_allowed"}
                return 200,self.queue_snapshot(caller)
            if path==PREFIX:
                if method!="POST": return 405,{"error":"method_not_allowed"}
                if caller.role!="owner" or caller.actor!=self.store.owner:
                    return 403,{"error":"forbidden"}
                if set(body)!={"source_id","role"} or type(body["source_id"]) is not str or not SOURCE.fullmatch(body["source_id"]) or type(body["role"]) is not str:
                    return 422,{"error":"invalid_fixture_instruction"}
                p=self.profiles.get(body["role"])
                if not p: return 422,{"error":"unknown_fixture_role"}
                source=body["source_id"]
                task_id="fx-"+sha256(source.encode()).hexdigest()
                t=self.store.create(dict(task_id=task_id,requester=caller.actor,
                    assigned_account=p.binding.account,assigned_role=p.binding.role,
                    policy_version="1.0",role_profile_version=self.binding_hash(p),
                    data_scope=["synthetic"],idempotency_key="msg:hq:"+source),caller.actor,now=self.clock())
                return 200,{"fixture":True,"task":self.view(t)}
            match=re.fullmatch(re.escape(PREFIX)+r"/(fx-[0-9a-f]{64})(?:/(ack|claim|result|recovery|recovery-plan|submit-review|approve-review|reconcile-usage))?",path)
            if not match: return 404,{"error":"not_found"}
            task_id,action=match.groups()
            if action=="reconcile-usage":
                if method!="POST": return 405,{"error":"method_not_allowed"}
                return self.reconcile_usage(task_id,caller,body)
            if action in ("submit-review","approve-review"):
                if method!="POST": return 405,{"error":"method_not_allowed"}
                return self.review(task_id,action,caller,body)
            if action=="recovery-plan":
                if method!="GET": return 405,{"error":"method_not_allowed"}
                return 200,self.recovery_plan(task_id,caller)
            if action=="recovery":
                if method!="GET": return 405,{"error":"method_not_allowed"}
                return 200,self.recovery(task_id,caller)
            if action is None:
                if method!="GET": return 405,{"error":"method_not_allowed"}
                t,_=self.bound_task(task_id,caller)
                return 200,{"fixture":True,"task":self.view(t)}
            if method!="POST": return 405,{"error":"method_not_allowed"}
            expected={"version","fence"} if action=="result" else {"version"}
            if set(body)!=expected or any(type(body[k]) is not int or body[k]<1 for k in expected):
                return 422,{"error":"invalid_fixture_fields"}
            with db.transaction(self.conn):
                t,p=self.bound_task(task_id,caller)
                if caller.actor!=t["assigned_account"] or caller.role!="agent":
                    return 403,{"error":"forbidden"}
                if t["version"]!=body["version"]:
                    raise GateError("stale_version")
                now=self.clock()
                if action=="ack":
                    if t["status"]!="QUEUED": raise GateError("not_queued")
                    updated=self.store.transition(task_id,"ACKNOWLEDGED",caller.actor,
                        expected_version=t["version"],now=now,join_transaction=True)
                    return 200,{"fixture":True,"task":self.view(updated)}
                if action=="claim":
                    if t["status"]!="ACKNOWLEDGED" or self.receipts._existing(task_id):
                        raise GateError("already_claimed_or_not_acknowledged")
                    updated=self.store.transition(task_id,"RUNNING",caller.actor,
                        {"executing_role":t["assigned_role"],"lease_until":db.utc_iso(now+180)},
                        expected_version=t["version"],now=now,join_transaction=True)
                    r=self.receipts.reserve(task_id,facts=self.facts,caller=caller.actor,
                        expected_version=updated["version"],fencing_token=updated["fencing_token"],
                        requested=p.binding,profile=p,snapshot=self.snapshot,now=now,join_transaction=True)
                    if r.state!="intent_saved": raise GateError(r.reason)
                    return 200,{"fixture":True,"external_dispatch":False,"state":"fixture_intent_saved","task":self.view(updated)}
                if t["status"]!="RUNNING" or t["fencing_token"]!=body["fence"] or not t["lease_until"] or datetime.fromisoformat(t["lease_until"].replace("Z","+00:00")).timestamp()<=now:
                    raise GateError("stale_or_expired_fence")
                if self.conn.execute("SELECT 1 FROM fixture_handoff_worker_links WHERE task_id=?", (task_id,)).fetchone():
                    raise GateError("worker_managed_result_only")
                r=self.receipts.save_fixture_result(task_id,caller=caller.actor,
                    expected_version=t["version"],fencing_token=body["fence"],
                    result={"fixture":"success"},join_transaction=True)
                if r.state not in ("result_saved","duplicate"): raise GateError(r.reason)
                return 200,{"fixture":True,"external_dispatch":False,"state":r.state,"result_hash":r.result_hash}
        except TaskNotFound:
            return 404,{"error":"not_found"}
        except (GateError,IdempotencyConflict,V6TaskError) as e:
            return 409,{"error":"fixture_conflict","reason":e.args[0] if isinstance(e,GateError) else e.code}
