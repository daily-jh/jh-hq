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
from .handoff_policy import Profile, Readiness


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

    def bound_task(self, task_id, caller):
        t=self.store.get(task_id)
        if (not TASK.fullmatch(task_id) or t["requester"]!=self.store.owner
                or t["data_scope"]!=["synthetic"] or t.get("parent_task_id") is not None
                or not t["idempotency_key"].startswith("msg:hq:fixture-")
                or (caller.actor not in (self.store.owner,t["assigned_account"]))):
            raise TaskNotFound("fixture task not visible")
        p=self.profiles.get(t["assigned_role"])
        if not p or self.binding_hash(p)!=t["role_profile_version"]:
            raise GateError("binding_changed")
        return t,p

    def handle(self, method,path,caller,body):
        # Caller is derived only by the existing V3 HTTP authenticator.
        if not caller.is_person or caller.credential!="role_key":
            return 403,{"error":"forbidden"}
        try:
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
            match=re.fullmatch(re.escape(PREFIX)+r"/(fx-[0-9a-f]{64})(?:/(ack|claim|result))?",path)
            if not match: return 404,{"error":"not_found"}
            task_id,action=match.groups()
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
