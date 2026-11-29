"""JH-HQ V3.0 서버·워커·라우팅 단위 테스트.

표준 라이브러리 `unittest` 만 쓴다. 모든 테스트는 임시 디렉터리의 SQLite 를 쓰고
운영 서버·네트워크·유료 API 에 접근하지 않는다.
"""
from __future__ import annotations

import json
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import db  # noqa: E402
from v3.budget import BudgetExceeded, BudgetManager, PoolNotFound  # noqa: E402
from v3.lease import (  # noqa: E402
    AttemptsExhausted,
    IdempotencyConflict,
    JobAlreadyCompleted,
    LeaseExpired,
    LeaseHeld,
    LeaseManager,
)
from v3.registry import (  # noqa: E402
    Registry,
    RegistryError,
    RoleNotFound,
    StateTransitionError,
    VERIFICATION_TTL_SECONDS,
    VerifyResult,
)
from v3.router import (  # noqa: E402
    DEFAULT_ROLE_POLICIES,
    NoEligibleSlot,
    RoleUnavailable,
    Router,
    RouterBudgetStop,
    estimate_cost_micros,
)
from v3.worker_runner import Job, MockAdapter, WorkerRunner, open_staging_stack  # noqa: E402


class FailingAdapter:
    provider = "mock"

    def __init__(self) -> None:
        self.calls = 0

    def verify(self, slot, nonce):
        self.calls += 1
        return VerifyResult(ok=False, error="simulated provider rejection")


class SelfClaimAdapter:
    """nonce 를 돌려주지 않는 자기 신고형 검증 — 인정되면 안 된다."""

    provider = "mock"

    def verify(self, slot, nonce):
        return VerifyResult(ok=True, auth_ok=True, provider_identity="mock", evidence={})


class WrongProviderAdapter:
    provider = "mock"

    def verify(self, slot, nonce):
        return VerifyResult(
            ok=True, auth_ok=True, probe_echo=nonce, provider_identity="someone-else",
            evidence={},
        )


class NoAuthAdapter:
    provider = "mock"

    def verify(self, slot, nonce):
        return VerifyResult(
            ok=True, auth_ok=False, probe_echo=nonce, provider_identity="mock", evidence={},
        )


class BoomAdapter(MockAdapter):
    def dispatch(self, target, job, lease_id):
        raise RuntimeError("boom")


class ExplodingRouter:
    """라우터 내부 버그처럼 예상하지 못한 예외가 나는 경우를 흉내 낸다."""

    def route(self, *args, **kwargs):
        raise RuntimeError("router bug")


class BaseCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-test-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.registry.seed_roster()
        self.budget = BudgetManager(self.conn)
        self.leases = LeaseManager(self.conn)
        self.router = Router(self.registry, self.budget)
        self.adapter = MockAdapter()

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    # helpers
    def slot(self, slot_id="slot-a", roles=("pickle1.infra",), tier="balanced",
             pool_id="pool-a", cost=1000, max_tokens=10000, weight=100,
             provider="mock"):
        try:
            self.budget.get_pool(pool_id)
        except PoolNotFound:
            self.budget.register_pool(pool_id)  # 테스트 편의: 미계량 pool
        return self.registry.register_slot(
            slot_id=slot_id, provider=provider, model_label="mock-" + tier,
            tier=tier, pool_id=pool_id, roles=list(roles),
            unit_cost_micros_per_1k_tokens=cost, max_tokens_per_job=max_tokens,
            weight=weight,
        )

    def activate(self, slot_id, now=None):
        outcome = self.registry.verify_slot(slot_id, self.adapter, now=now)
        self.assertTrue(outcome.ok, outcome.error)
        return outcome

    def online(self, account="pickle1"):
        self.registry.set_account_online(account, True)

    def pool(self, pool_id="pool-a", window="day", tokens=None, cost=None):
        return self.budget.register_pool(
            pool_id, window=window, token_cap=tokens, cost_cap_micros=cost
        )


class RosterTests(BaseCase):
    def test_roster_seed_covers_all_18_roles(self):
        roles = {r["role_id"] for r in self.registry.list_roles()}
        self.assertEqual(len(roles), 18)
        self.assertEqual(roles, set(DEFAULT_ROLE_POLICIES))
        for role in roles:
            self.assertIsNotNone(self.registry.role_account(role))
            self.assertIsNotNone(self.router.policy_for(role))

    def test_accounts_start_offline_until_observed(self):
        self.assertFalse(self.registry.account_online("pickle1"))
        self.online("pickle1")
        self.assertTrue(self.registry.account_online("pickle1"))


class VerificationTests(BaseCase):
    def test_candidate_slot_is_never_routed(self):
        self.online()
        self.slot()
        with self.assertRaises(NoEligibleSlot) as ctx:
            self.router.route("pickle1.infra")
        reasons = [e["reason"] for e in ctx.exception.detail["excluded"]]
        self.assertIn("slot_state_candidate", reasons)

        runner = WorkerRunner(self.registry, self.router, self.leases, self.budget,
                              "worker-x", self.adapter)
        outcome = runner.run_once(Job.create("pickle1.infra", {"a": 1}))
        self.assertEqual(outcome.status, "no_eligible_slot")
        self.assertEqual(self.adapter.dispatch_calls, 0)

    def test_verification_activates_slot_with_real_call_evidence(self):
        slot = self.slot()
        self.assertEqual(slot.state, "candidate")
        now = db.now_ts()
        outcome = self.activate("slot-a", now=now)
        self.assertTrue(outcome.ok)
        self.assertEqual(outcome.state, "active")
        self.assertEqual(self.adapter.verify_calls, 1)

        record = self.registry.require_slot("slot-a")
        self.assertEqual(record.state, "active")
        self.assertAlmostEqual(record.verified_at, now, places=3)

        attempts = self.registry.verification_attempts("slot-a")
        self.assertEqual(len(attempts), 1)
        self.assertTrue(attempts[0]["ok"])
        # 증적의 비밀키류 값은 저장 전에 지워진다
        self.assertEqual(attempts[0]["evidence"].get("api_key"), "***")

    def test_verification_rejects_self_declared_or_wrong_provider(self):
        self.slot()
        for adapter in (SelfClaimAdapter(), WrongProviderAdapter(), NoAuthAdapter(),
                        FailingAdapter()):
            outcome = self.registry.verify_slot("slot-a", adapter)
            self.assertFalse(outcome.ok, adapter.__class__.__name__)
            self.assertEqual(self.registry.require_slot("slot-a").state, "candidate")

    def test_failed_reverification_suspends_active_slot(self):
        self.online()
        self.activate("slot-a") if self.slot() else None
        outcome = self.registry.verify_slot("slot-a", FailingAdapter())
        self.assertFalse(outcome.ok)
        self.assertEqual(outcome.state, "suspended")
        with self.assertRaises(NoEligibleSlot) as ctx:
            self.router.route("pickle1.infra")
        reasons = [e["reason"] for e in ctx.exception.detail["excluded"]]
        self.assertIn("slot_state_suspended", reasons)

    def test_stale_verification_is_excluded(self):
        self.online()
        self.slot()
        now = 1_000_000.0
        self.activate("slot-a", now=now)
        fresh = self.router.route("pickle1.infra", now=now + 10)
        self.assertEqual(fresh.primary.slot_id, "slot-a")
        with self.assertRaises(NoEligibleSlot) as ctx:
            self.router.route(
                "pickle1.infra", now=now + VERIFICATION_TTL_SECONDS + 1
            )
        reasons = [e["reason"] for e in ctx.exception.detail["excluded"]]
        self.assertIn("verification_stale", reasons)

    def test_registration_rejects_secret_fields(self):
        self.online()
        with self.assertRaises(RegistryError):
            self.registry.register_slot(
                "slot-secret", "mock", "mock", "fast", "pool-a", ["pickle1.infra"],
                metadata={"api_key": "sk-should-not-be-stored"},
            )
        with self.assertRaises(RegistryError):
            self.registry.register_slot(
                "slot-secret2", "mock", "mock", "fast", "pool-a", ["pickle1.infra"],
                metadata={"nested": {"Authorization": "Bearer abc"}},
            )
        self.assertIsNone(self.registry.get_slot("slot-secret"))

    def test_worker_cannot_activate_on_candidate_slot(self):
        self.slot()
        worker = self.registry.register_worker("worker-a", "slot-a")
        self.assertEqual(worker.state, "candidate")
        with self.assertRaises(StateTransitionError):
            self.registry.activate_worker("worker-a")
        self.activate("slot-a")
        self.assertEqual(self.registry.activate_worker("worker-a").state, "active")


class RoutingTests(BaseCase):
    def test_router_prefers_configured_tier_order(self):
        self.online("pickle2")
        self.pool("pool-frontier")
        self.pool("pool-balanced")
        self.slot("slot-balanced", roles=("pickle2.qa",), tier="balanced",
                  pool_id="pool-balanced")
        self.slot("slot-frontier", roles=("pickle2.qa",), tier="frontier",
                  pool_id="pool-frontier")
        self.activate("slot-balanced")
        self.activate("slot-frontier")
        decision = self.router.route("pickle2.qa")
        self.assertEqual(decision.primary.slot_id, "slot-frontier")
        self.assertEqual(decision.primary.reason, "primary")
        self.assertFalse(decision.fallback)

    def test_router_availability_fallback_uses_verified_slot_only(self):
        self.online("pickle2")
        self.pool("pool-frontier")
        self.pool("pool-balanced")
        self.slot("slot-frontier", roles=("pickle2.qa",), tier="frontier",
                  pool_id="pool-frontier")
        self.slot("slot-balanced", roles=("pickle2.qa",), tier="balanced",
                  pool_id="pool-balanced")
        self.activate("slot-frontier")
        self.registry.suspend_slot("slot-frontier", "provider outage")
        with self.assertRaises(NoEligibleSlot):
            self.router.route("pickle2.qa")  # balanced 는 아직 candidate
        self.activate("slot-balanced")
        decision = self.router.route("pickle2.qa")
        self.assertEqual(decision.primary.slot_id, "slot-balanced")
        self.assertTrue(decision.fallback)
        self.assertEqual(decision.primary.reason, "availability_fallback")

    def test_router_blocks_when_account_offline(self):
        self.slot()
        with self.assertRaises(RoleUnavailable):
            self.router.route("pickle1.infra")
        self.online()
        self.activate("slot-a")
        self.assertEqual(self.router.route("pickle1.infra").primary.slot_id, "slot-a")

    def test_router_rejects_unknown_role(self):
        with self.assertRaises(RoleNotFound):
            self.router.route("nobody.role")

    def test_router_excludes_slot_over_job_token_limit(self):
        self.online()
        self.slot(max_tokens=100)
        self.activate("slot-a")
        with self.assertRaises(NoEligibleSlot) as ctx:
            self.router.route("pickle1.infra", est_tokens=101)
        self.assertIn("slot_token_limit",
                      [e["reason"] for e in ctx.exception.detail["excluded"]])

    def test_cost_estimate_is_ceiled(self):
        self.assertEqual(estimate_cost_micros(0, 1000), 0)
        self.assertEqual(estimate_cost_micros(1, 1000), 1)
        self.assertEqual(estimate_cost_micros(1500, 2000), 3000)

    def test_unknown_role_raises_role_not_found(self):
        with self.assertRaises(RoleNotFound):
            self.router.route("pickle1.infraa")


class BudgetTests(BaseCase):
    def test_budget_daily_cap_and_hour_window(self):
        now = 1_700_000_000.0
        self.pool("pool-day", window="day", tokens=100)
        self.assertTrue(self.budget.check("pool-day", 80, now=now).ok)
        res = self.budget.reserve("pool-day", 80, now=now)
        blocked = self.budget.check("pool-day", 30, now=now)
        self.assertFalse(blocked.ok)
        self.assertEqual(blocked.reason, "token_cap_exceeded")
        with self.assertRaises(BudgetExceeded):
            self.budget.reserve("pool-day", 30, now=now)
        self.budget.settle(res.reservation_id, 80, 0, now=now)
        self.assertEqual(self.budget.status("pool-day", now=now)["tokens_used"], 80)
        # 다음 날 창은 새로 시작한다
        self.assertTrue(self.budget.check("pool-day", 80, now=now + 86_400).ok)

        self.pool("pool-hour", window="hour", tokens=10)
        self.budget.reserve("pool-hour", 10, now=now)
        self.assertFalse(self.budget.check("pool-hour", 1, now=now).ok)
        self.assertTrue(self.budget.check("pool-hour", 1, now=now + 3_600).ok)

    def test_budget_stop_blocks_route_without_downgrade(self):
        self.online("pickle2")
        self.pool("pool-frontier", tokens=50)
        self.pool("pool-balanced", tokens=None)
        self.slot("slot-frontier", roles=("pickle2.qa",), tier="frontier",
                  pool_id="pool-frontier")
        self.slot("slot-balanced", roles=("pickle2.qa",), tier="balanced",
                  pool_id="pool-balanced")
        self.activate("slot-frontier")
        self.activate("slot-balanced")
        with self.assertRaises(RouterBudgetStop) as ctx:
            self.router.route("pickle2.qa", est_tokens=100)
        self.assertEqual(ctx.exception.code, "budget_exceeded")
        self.assertEqual(ctx.exception.detail["selected_tier"], "balanced")

    def test_same_tier_alternate_pool_is_allowed(self):
        self.online("pickle2")
        now = db.now_ts()
        self.pool("pool-a", tokens=1)
        self.pool("pool-b", tokens=None)
        self.slot("slot-a1", roles=("pickle2.qa",), tier="frontier", pool_id="pool-a")
        self.slot("slot-a2", roles=("pickle2.qa",), tier="frontier", pool_id="pool-b")
        self.activate("slot-a1")
        self.activate("slot-a2")
        decision = self.router.route("pickle2.qa", est_tokens=100, now=now)
        self.assertEqual(decision.primary.slot_id, "slot-a2")
        self.assertEqual(decision.primary.tier, "frontier")
        self.assertEqual(decision.primary.pool_id, "pool-b")

    def test_reserve_is_atomic_under_concurrency(self):
        self.pool("pool-c", tokens=100)
        now = db.now_ts()

        def attempt(_):
            conn = db.connect(self.db_path)
            try:
                return BudgetManager(conn).reserve("pool-c", 60, now=now).reservation_id
            except BudgetExceeded:
                return None
            finally:
                conn.close()

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(attempt, range(6)))
        self.assertEqual(len([r for r in results if r]), 1)
        self.assertEqual(self.budget.status("pool-c", now=now)["tokens_used"], 60)

    # ── F-01: 0/음수 추정치로 상한을 우회하지 못한다 ──────────
    def test_metered_pool_requires_min_one_token_reservation(self):
        now = 1_700_000_000.0
        self.pool("pool-zero", tokens=10)
        self.budget.reserve("pool-zero", 10, now=now)
        for estimate in (0, -5, -10_000):
            check = self.budget.check("pool-zero", estimate, now=now)
            self.assertFalse(check.ok, estimate)
            self.assertGreaterEqual(check.tokens_requested, 1)
            with self.assertRaises(BudgetExceeded):
                self.budget.reserve("pool-zero", estimate, now=now)
        self.assertEqual(self.budget.status("pool-zero", now=now)["tokens_used"], 10)

        # 감사로그의 토큰 수는 비밀값으로 마스킹되지 않는다(F-07)
        reserved = [e for e in db.events_since(self.conn) if e["type"] == "budget.reserved"]
        self.assertEqual(reserved[-1]["payload"]["tokens"], 10)

        # 미계량 pool 은 예전처럼 0 추정을 그대로 둘 수 있다
        self.pool("pool-free")
        free = self.budget.check("pool-free", 0, now=now)
        self.assertTrue(free.ok)
        self.assertEqual(free.tokens_requested, 0)


class LeaseTests(BaseCase):
    def test_lease_is_exclusive(self):
        now = 1000.0
        lease = self.leases.acquire("job-1", "worker-a", ttl_seconds=30, now=now)
        self.assertEqual(lease.status, "active")
        with self.assertRaises(LeaseHeld) as ctx:
            self.leases.acquire("job-1", "worker-b", ttl_seconds=30, now=now + 1)
        self.assertEqual(ctx.exception.detail["holder"]["worker_id"], "worker-a")

        heart = self.leases.heartbeat(lease.lease_id, now=now + 10)
        self.assertAlmostEqual(heart.expires_at, now + 40, places=3)

        done = self.leases.complete(lease.lease_id, now=now + 11)
        self.assertEqual(done.status, "completed")
        with self.assertRaises(JobAlreadyCompleted):
            self.leases.acquire("job-1", "worker-c", now=now + 12)
        self.assertEqual(len(self.leases.history("job-1")), 1)

    def test_lease_concurrent_acquire_single_winner(self):
        def attempt(i):
            conn = db.connect(self.db_path)
            try:
                return LeaseManager(conn).acquire(
                    "job-race", "worker-%d" % i, ttl_seconds=30
                ).lease_id
            except LeaseHeld:
                return None
            finally:
                conn.close()

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(attempt, range(8)))
        winners = [r for r in results if r]
        self.assertEqual(len(winners), 1)
        self.assertEqual(len(self.leases.history("job-race")), 1)

    def test_lease_heartbeat_extends_and_stale_lease_is_reclaimed(self):
        now = 2000.0
        first = self.leases.acquire("job-2", "worker-a", ttl_seconds=10, now=now)
        with self.assertRaises(LeaseExpired):
            self.leases.heartbeat(first.lease_id, now=now + 20)
        self.assertEqual(self.leases.get(first.lease_id).status, "expired")

        second = self.leases.acquire("job-2", "worker-b", ttl_seconds=10, now=now + 21)
        self.assertEqual(second.attempts, 2)
        reclaimed = self.leases.reclaim_stale(now=now + 100)
        self.assertEqual([l.lease_id for l in reclaimed], [second.lease_id])
        self.assertEqual(self.leases.get(second.lease_id).status, "expired")

    def test_lease_attempts_exhausted(self):
        now = 3000.0
        for i in range(3):
            lease = self.leases.acquire("job-3", "worker-a", ttl_seconds=1, now=now + i * 10)
            self.leases.fail(lease.lease_id, "boom", now=now + i * 10 + 1)
        with self.assertRaises(AttemptsExhausted):
            self.leases.acquire("job-3", "worker-b", ttl_seconds=1,
                                now=now + 100, max_attempts=3)

    def test_idempotency_states(self):
        fp = "fingerprint-1"
        claim = self.leases.begin_idempotent("idem-1", fp)
        self.assertEqual(claim.state, "new")
        self.assertEqual(self.leases.begin_idempotent("idem-1", fp).state, "in_flight")
        with self.assertRaises(IdempotencyConflict):
            self.leases.begin_idempotent("idem-1", "other-fingerprint")

        self.leases.finish_idempotent("idem-1", fp, {"result": "ok"})
        duplicate = self.leases.begin_idempotent("idem-1", fp)
        self.assertEqual(duplicate.state, "duplicate")
        self.assertEqual(duplicate.result, {"result": "ok"})

        # 실패한 키는 같은 지문이면 재시도할 수 있다
        self.assertEqual(self.leases.begin_idempotent("idem-2", "fp-2").state, "new")
        self.leases.fail_idempotent("idem-2", "network")
        self.assertEqual(self.leases.begin_idempotent("idem-2", "fp-2").state, "new")
        self.assertEqual(self.leases.idempotency_record("idem-2")["attempts"], 2)


class RunnerTests(BaseCase):
    def _stack_slot(self, pool_cap_tokens=None, cost=1000):
        self.online()
        self.pool("pool-run", tokens=pool_cap_tokens)
        self.slot("slot-run", roles=("pickle1.infra",), tier="balanced",
                  pool_id="pool-run", cost=cost)
        self.activate("slot-run")
        self.registry.register_worker("worker-run", "slot-run")
        self.registry.activate_worker("worker-run")
        return WorkerRunner(self.registry, self.router, self.leases, self.budget,
                            "worker-run", self.adapter)

    def test_runner_completes_then_suppresses_duplicate(self):
        runner = self._stack_slot()
        job = Job.create("pickle1.infra", {"task": 17}, est_tokens=100)
        first = runner.run_once(job)
        self.assertEqual(first.status, "completed")
        self.assertGreater(first.tokens, 0)
        self.assertEqual(first.output["slot_id"], "slot-run")
        self.assertEqual(self.adapter.dispatch_calls, 1)

        second = runner.run_once(job)
        self.assertEqual(second.status, "duplicate")
        self.assertEqual(second.output["slot_id"], "slot-run")
        self.assertEqual(self.adapter.dispatch_calls, 1)  # 재실행 없음
        self.assertEqual(self.leases.get(first.lease_id).status, "completed")
        self.assertEqual(self.leases.idempotency_record(job.idem_key)["status"], "done")

    def test_runner_budget_stop_calls_no_adapter(self):
        runner = self._stack_slot(pool_cap_tokens=10)
        job = Job.create("pickle1.infra", {"big": True}, est_tokens=100)
        outcome = runner.run_once(job)
        self.assertEqual(outcome.status, "budget_exceeded")
        self.assertEqual(outcome.code, "budget_exceeded")
        self.assertEqual(self.adapter.dispatch_calls, 0)
        self.assertEqual(self.budget.status("pool-run")["tokens_used"], 0)

    # ── F-01: 0/음수 추정치로 100/100 우회 불가 ────────────────
    def test_runner_zero_or_negative_estimate_cannot_pass_exhausted_pool(self):
        runner = self._stack_slot(pool_cap_tokens=100)
        now = db.now_ts()
        first = runner.run_once(
            Job.create("pickle1.infra", {"fill": True}, est_tokens=100), now=now
        )
        self.assertEqual(first.status, "completed")
        self.assertEqual(self.budget.status("pool-run", now=now)["tokens_used"], 100)

        for estimate in (0, -50):
            job = Job.create("pickle1.infra", {"sneaky": estimate}, est_tokens=estimate)
            outcome = runner.run_once(job, now=now)
            self.assertEqual(outcome.status, "budget_exceeded", estimate)
            self.assertEqual(outcome.code, "budget_exceeded")
            self.assertIsNone(self.leases.active(job.job_id))
        self.assertEqual(self.adapter.dispatch_calls, 1)  # 우회 실행 없음
        self.assertEqual(self.budget.status("pool-run", now=now)["tokens_used"], 100)

    # ── F-02: RoleNotFound 가 lease·idempotency 를 붙잡지 않는다 ─
    def test_runner_unknown_role_fails_lease_and_allows_retry(self):
        runner = self._stack_slot()
        job = Job.create("pickle1.infraa", {"typo": True}, est_tokens=10)
        outcome = runner.run_once(job)
        self.assertEqual(outcome.status, "role_not_found")
        self.assertEqual(outcome.code, "role_not_found")
        self.assertEqual(self.adapter.dispatch_calls, 0)

        history = self.leases.history(job.job_id)
        self.assertEqual([lease.status for lease in history], ["failed"])
        self.assertIsNotNone(history[0].ended_at)  # lease 가 열린 채 남지 않는다
        self.assertIsNone(self.leases.active(job.job_id))
        self.assertEqual(self.leases.idempotency_record(job.idem_key)["status"], "failed")

        # 같은 요청을 다시 넣어도 in_flight 로 영구 고착되지 않는다(새 시도)
        again = runner.run_once(job)
        self.assertEqual(again.status, "role_not_found")
        self.assertEqual(len(self.leases.history(job.job_id)), 2)
        self.assertEqual(self.adapter.dispatch_calls, 0)

    def test_runner_lease_precondition_error_does_not_pin_idempotency(self):
        runner = self._stack_slot()
        job = Job.create("pickle1.infra", {"ttl": 0}, est_tokens=10)
        outcome = runner.run_once(job, ttl_seconds=0)
        self.assertEqual(outcome.status, "failed")
        self.assertEqual(outcome.code, "internal_error")
        self.assertEqual(self.leases.idempotency_record(job.idem_key)["status"], "failed")
        self.assertEqual(self.adapter.dispatch_calls, 0)

    def test_runner_unexpected_router_error_does_not_pin_lease(self):
        self.online()
        runner = WorkerRunner(self.registry, ExplodingRouter(), self.leases, self.budget,
                              "worker-run", self.adapter)
        job = Job.create("pickle1.infra", {"boom": True}, est_tokens=5)
        outcome = runner.run_once(job)
        self.assertEqual(outcome.status, "failed")
        self.assertEqual(outcome.code, "internal_error")
        self.assertIsNone(self.leases.active(job.job_id))
        self.assertEqual(self.leases.idempotency_record(job.idem_key)["status"], "failed")
        self.assertEqual(self.adapter.dispatch_calls, 0)

    # ── F-03: IdempotencyConflict 는 예외가 아니라 결과 ─────────
    def test_runner_idempotency_conflict_returns_conflict_result(self):
        runner = self._stack_slot()
        first = runner.run_once(Job.create(
            "pickle1.infra", {"v": 1}, job_id="job-shared",
            idem_key="idem-shared", est_tokens=10,
        ))
        self.assertEqual(first.status, "completed")

        other = Job.create("pickle1.infra", {"v": 2}, job_id="job-other",
                           idem_key="idem-shared", est_tokens=10)
        outcome = runner.run_once(other)  # 예외를 던지지 않는다
        self.assertEqual(outcome.status, "conflict")
        self.assertEqual(outcome.code, "idempotency_conflict")
        self.assertFalse(outcome.ok)
        self.assertEqual(self.adapter.dispatch_calls, 1)
        self.assertEqual(self.leases.history("job-other"), [])  # lease 도 잡지 않는다
        self.assertEqual(self.leases.idempotency_record("idem-shared")["status"], "done")
        events = [e["type"] for e in db.events_since(self.conn)]
        self.assertIn("idempotency.conflict", events)

    def test_runner_lease_conflict(self):
        runner = self._stack_slot()
        job = Job.create("pickle1.infra", {"x": 1})
        held = self.leases.acquire(job.job_id, "other-worker", ttl_seconds=120)
        outcome = runner.run_once(job)
        self.assertEqual(outcome.status, "lease_conflict")
        self.assertEqual(self.adapter.dispatch_calls, 0)
        self.assertEqual(self.leases.get(held.lease_id).status, "active")

    def test_runner_reclaims_stale_lease_and_completes(self):
        runner = self._stack_slot()
        job = Job.create("pickle1.infra", {"y": 2})
        stale = self.leases.acquire(job.job_id, "dead-worker", ttl_seconds=1, now=1000.0)
        outcome = runner.run_once(job, now=2000.0)
        self.assertEqual(outcome.status, "completed")
        self.assertEqual(self.leases.get(stale.lease_id).status, "expired")
        self.assertEqual(self.adapter.dispatch_calls, 1)

    def test_runner_dispatch_failure_releases_budget_and_marks_failed(self):
        runner = WorkerRunner(self.registry, self.router, self.leases, self.budget,
                              "worker-run", BoomAdapter())
        self.online()
        self.pool("pool-run", tokens=1000)
        self.slot("slot-run", roles=("pickle1.infra",), pool_id="pool-run")
        self.activate("slot-run")
        job = Job.create("pickle1.infra", {"z": 3}, est_tokens=10)
        outcome = runner.run_once(job)
        self.assertEqual(outcome.status, "failed")
        self.assertEqual(outcome.code, "dispatch_failed")
        self.assertEqual(self.budget.status("pool-run")["tokens_used"], 0)
        self.assertEqual(self.leases.idempotency_record(job.idem_key)["status"], "failed")

    def test_runner_provider_unavailable_falls_back_to_second_verified_slot(self):
        self.online("pickle2")
        self.pool("pool-frontier")
        self.pool("pool-balanced")
        self.slot("slot-frontier", roles=("pickle2.qa",), tier="frontier",
                  pool_id="pool-frontier")
        self.slot("slot-balanced", roles=("pickle2.qa",), tier="balanced",
                  pool_id="pool-balanced")
        self.activate("slot-frontier")
        self.activate("slot-balanced")
        self.adapter.unavailable_slots.add("slot-frontier")
        runner = WorkerRunner(self.registry, self.router, self.leases, self.budget,
                              "worker-q", self.adapter)
        outcome = runner.run_once(Job.create("pickle2.qa", {"q": 1}, est_tokens=10))
        self.assertEqual(outcome.status, "completed")
        self.assertEqual(outcome.target.slot_id, "slot-balanced")
        self.assertEqual(outcome.target.reason, "availability_fallback")
        self.assertEqual(self.adapter.dispatch_calls, 2)


class SafetyTests(BaseCase):
    def test_db_path_guard_refuses_production_path(self):
        with self.assertRaises(db.DbPathError):
            db.guard_db_path("/var/lib/jhq/jhq.sqlite3")
        with self.assertRaises(db.DbPathError):
            db.guard_db_path("/tmp/office.json")
        allowed = db.guard_db_path("/var/lib/jhq/staging/v3.sqlite3")
        self.assertTrue(allowed.endswith("/var/lib/jhq/staging/v3.sqlite3"))

    def test_events_redact_secret_values(self):
        self.registry.verify_slot("slot-a", self.adapter) if self.slot() else None
        rows = db.events_since(self.conn)
        dump = json.dumps(rows, ensure_ascii=False)
        self.assertNotIn("should-be-redacted", dump)
        self.assertTrue(any(r["type"] == "slot.verified" for r in rows))

        db.log_event(self.conn, "test.secret", "x", {"api_key": "top-secret", "ok": 1})
        latest = db.events_since(self.conn)[-1]
        self.assertEqual(latest["payload"]["api_key"], "***")
        self.assertEqual(latest["payload"]["ok"], 1)

    def test_audit_log_keeps_token_counts_and_masks_secrets(self):
        """F-07: 토큰 수(tokens·max_tokens·token_cap)는 남기고 토큰 자체만 지운다."""
        db.log_event(self.conn, "test.token_keys", "audit", {
            "tokens": 120,
            "tokens_requested": 5,
            "max_tokens": 8000,
            "token_cap": 100,
            "token_count": 3,
            "token": "sk-live-should-be-masked",
            "access_token": "ya29-should-be-masked",
            "provider_token": "pv-should-be-masked",
            "api_key": "key-should-be-masked",
        })
        payload = db.events_since(self.conn)[-1]["payload"]
        self.assertEqual(payload["tokens"], 120)
        self.assertEqual(payload["tokens_requested"], 5)
        self.assertEqual(payload["max_tokens"], 8000)
        self.assertEqual(payload["token_cap"], 100)
        self.assertEqual(payload["token_count"], 3)
        self.assertEqual(payload["token"], "***")
        self.assertEqual(payload["access_token"], "***")
        self.assertEqual(payload["provider_token"], "***")
        self.assertEqual(payload["api_key"], "***")

    def test_self_check_smoke_runs_without_network(self):
        from v3.worker_runner import self_check

        summary = self_check()
        self.assertTrue(summary["verified"])
        self.assertEqual(summary["first"], "completed")
        self.assertEqual(summary["second"], "duplicate")
        self.assertEqual(summary["adapter_dispatch_calls"], 1)
        self.assertEqual(summary["roster_roles"], 18)
        self.assertEqual(summary["pool_status"]["tokens_used"], 100)


if __name__ == "__main__":
    unittest.main(verbosity=2)
