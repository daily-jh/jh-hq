"""Server-side V6-to-WorkerRunner integration in the isolated fixture DB.

No provider credentials, external process or real model. Reuses canonical
source identity, existing LeaseManager, Registry, Router and BudgetManager.
A real deployment requires authenticated ingress, trusted worker identity,
production registry, remote evidence and separate explicit approval.
"""
from datetime import datetime
from . import db
from .handoff_http_fixture import HandoffHttpFixture, GateError, TASK
from .handoff_policy import check_preflight
from .worker_runner import Job, MockAdapter, WorkerRunner
from .router import estimate_cost_micros


class WorkerHandoff:
    def __init__(self, fixture, runner, task_id):
        if type(fixture) is not HandoffHttpFixture or type(runner) is not WorkerRunner:
            raise GateError("fixture stack required")
        self.fixture,self.conn,self.task_id=fixture,fixture.conn,task_id
        if (type(task_id) is not str or not TASK.fullmatch(task_id)
                or any(c is not self.conn for c in
                       (runner.leases.conn,runner.budgets.conn,runner.registry.conn))
                or type(runner.adapter) is not MockAdapter):
            raise GateError("isolated mock worker required")
        self.worker_id=runner.worker_id
        worker=runner.registry.require_worker(self.worker_id)
        self.slot_id=worker.slot_id
        with db.transaction(self.conn):
            task=self.fixture.store.get(task_id)
            self.version,self.fence=task["version"],task["fencing_token"]
            self.job=Job.create(task["assigned_role"],{"fixture":"handoff"},
                                job_id=task_id,idem_key=task["idempotency_key"],est_tokens=10)
            self._check(runner,self.job)
            link=self._link()
            if link is None:
                if self.fixture.receipts._existing(task_id)["state"]!="intent":
                    raise GateError("result already recorded outside worker")
                self.conn.execute("INSERT INTO fixture_handoff_worker_links VALUES(?,?,?,?,?,NULL)",
                                  (task_id,self.worker_id,self.slot_id,self.version,self.fence))
            elif (link["worker_id"],link["slot_id"],link["task_version"],link["fence"])!=(
                    self.worker_id,self.slot_id,self.version,self.fence):
                raise GateError("worker binding conflict")

    def _link(self):
        return self.conn.execute("SELECT * FROM fixture_handoff_worker_links WHERE task_id=?",
                                 (self.task_id,)).fetchone()

    def _check(self,runner,job):
        if (type(runner) is not WorkerRunner or type(runner.adapter) is not MockAdapter
                or runner.worker_id!=self.worker_id or job!=self.job
                or any(c is not self.conn for c in
                       (runner.leases.conn,runner.budgets.conn,runner.registry.conn))):
            raise GateError("worker or canonical job mismatch")
        task=self.fixture.store.get(self.task_id)
        profile=self.fixture.profiles.get(task["assigned_role"])
        receipt=self.fixture.receipts._existing(self.task_id)
        now=self.fixture.clock()
        if (profile is None or receipt is None or task["role_profile_version"]!=self.fixture.binding_hash(profile)
                or receipt["binding_hash"]!=task["role_profile_version"]
                or (receipt["source_key"],receipt["account"],receipt["task_version"],receipt["fence"])!=(
                    job.idem_key,task["assigned_account"],self.version,self.fence)
                or not task["lease_until"]
                or datetime.fromisoformat(task["lease_until"].replace("Z","+00:00")).timestamp()<=now):
            raise GateError("missing or stale V6 authority")
        decision=check_preflight(facts=self.fixture.facts,task=task,caller=task["assigned_account"],
            expected_version=self.version,fencing_token=self.fence,requested=profile.binding,
            profile=profile,snapshot=self.fixture.snapshot,now=now)
        if not decision.allowed:
            raise GateError(decision.reason)
        worker=runner.registry.require_worker(self.worker_id)
        slot=runner.registry.require_slot(self.slot_id)
        if (worker.state!="active" or worker.execution_env!="staging"
                or worker.parent_account!=task["assigned_account"] or worker.slot_id!=self.slot_id
                or runner.registry.role_account(job.role_id)!=task["assigned_account"]
                or not runner.registry.account_online(task["assigned_account"])
                or slot.provider!="mock" or slot.model_label!=profile.binding.model
                or not runner.registry.verification_is_fresh(slot,now=now)):
            raise GateError("worker or model not verified for assigned account")
        return task,receipt,profile,now

    def validate(self,runner,job):
        self._check(runner,job)
        link=self._link()
        if link is None or (link["worker_id"],link["slot_id"],link["task_version"],link["fence"])!=(
                self.worker_id,self.slot_id,self.version,self.fence):
            raise GateError("missing worker binding")

    def target_matches(self,runner,target):
        profile=self.fixture.profiles[self.job.role_id]
        return (target.slot_id==self.slot_id and target.worker_id==self.worker_id
                and target.provider=="mock" and target.model_label==profile.binding.model)

    def _check_lease(self,runner,job,lease,target):
        task,receipt,profile,now=self._check(runner,job)
        link=self._link()
        current=runner.leases.require(lease.lease_id)
        if (not self.conn.in_transaction or not link or not self.target_matches(runner,target)
                or current.worker_id!=self.worker_id or current.job_key!=job.job_id
                or not current.is_active or current.expires_at<=now
                or receipt["state"]!="intent"):
            raise GateError("stale lease or wrong dispatch target")
        return task,link

    def before_dispatch(self,runner,job,lease,target,reservation):
        _,link=self._check_lease(runner,job,lease,target)
        if link["worker_lease_id"] is not None:
            raise GateError("prior worker dispatch intent")
        changed=self.conn.execute("UPDATE fixture_handoff_worker_links SET worker_lease_id=? "
                                  "WHERE task_id=? AND worker_lease_id IS NULL",
                                  (lease.lease_id,self.task_id)).rowcount
        if changed!=1:
            raise GateError("worker intent conflict")
        if reservation.pool_id!=target.pool_id:
            raise GateError("reservation pool mismatch")
        self.conn.execute("INSERT INTO fixture_worker_usage VALUES(?,?,?,NULL,NULL,'reserved',NULL)",
            (self.task_id,lease.lease_id,reservation.reservation_id))

    def capture_usage(self,runner,job,lease,target,result):
        # Only deterministic MockAdapter evidence is accepted in this fixture.
        # This is not a provider billing statement.
        with db.transaction(self.conn):
            _,link=self._check_lease(runner,job,lease,target)
            if (link["worker_lease_id"]!=lease.lease_id or result.evidence.get("mode")!="mock"
                    or result.output!={"echo":job.payload,"slot_id":target.slot_id,
                                      "lease_id":lease.lease_id,"provider":"mock"}
                    or type(result.tokens) is not int or result.tokens!=job.est_tokens
                    or type(result.cost_micros) is not int
                    or result.cost_micros!=estimate_cost_micros(result.tokens,1000)):
                raise GateError("mock usage evidence mismatch")
            changed=self.conn.execute("UPDATE fixture_worker_usage SET tokens=?,cost_micros=?,state='observed' "
                                      "WHERE task_id=? AND lease_id=? AND state='reserved'",
                                      (result.tokens,result.cost_micros,self.task_id,lease.lease_id)).rowcount
            if changed!=1:
                raise GateError("usage evidence conflict")

    def finalize(self,runner,job,lease,target,result):
        task,link=self._check_lease(runner,job,lease,target)
        if (link["worker_lease_id"]!=lease.lease_id or result.evidence.get("mode")!="mock"
                or result.output!={"echo":job.payload,"slot_id":target.slot_id,
                                   "lease_id":lease.lease_id,"provider":"mock"}):
            raise GateError("fixture worker evidence mismatch")
        saved=self.fixture.receipts.save_fixture_result(self.task_id,caller=task["assigned_account"],
            expected_version=self.version,fencing_token=self.fence,result={"fixture":"success"},
            join_transaction=True)
        if saved.state!="result_saved":
            raise GateError("receipt not finalized")

    def run(self,runner):
        return runner.run_once(self.job,now=self.fixture.clock(),ttl_seconds=120,
                               max_attempts=1,handoff_gate=self)
