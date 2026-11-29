"""JH-HQ V3.0 — 독립 worker 실행 루프 (스테이징·dry-run).

한 작업(job)의 실행 순서는 고정이다.

    idempotency 확인 → lease 획득 → 직무 라우팅(검증·활성·한도 확인)
    → 한도 예약 → 어댑터 실행 → 정산 → lease 완료 → idempotency 결과 기록

어느 단계에서 멈춰도 그 사실이 결과 코드로 남고, 이미 잡은 lease·예약은 되돌린다.
실제 유료 API 호출 어댑터는 이 프로토타입에 넣지 않았다. `MockAdapter` 만으로 계약을
검증하며, 실제 공급자 어댑터는 대표 승인과 키 주입 뒤 별도로 붙인다(설계 §7).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import sys
import tempfile
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Optional

from . import db
from .budget import MIN_EST_TOKENS, BudgetExceeded, BudgetError, BudgetManager
from .lease import (
    AttemptsExhausted, IdempotencyConflict, JobAlreadyCompleted, LeaseError, LeaseHeld,
    LeaseManager,
)
from .registry import Registry, RoleNotFound, VerifyResult
from .router import (
    NoEligibleSlot, RoleUnavailable, RouteTarget, Router, RouterBudgetStop,
    estimate_cost_micros,
)


class ProviderUnavailable(Exception):
    """공급자 장애 — 같은 직무의 다음 검증 슬롯으로 가용성 fallback 을 시도한다."""


@dataclass(frozen=True)
class Job:
    job_id: str
    role_id: str
    idem_key: str
    payload: Dict[str, Any] = field(default_factory=dict)
    est_tokens: int = 0

    @staticmethod
    def create(role_id: str, payload: Optional[Dict[str, Any]] = None,
               job_id: Optional[str] = None, idem_key: Optional[str] = None,
               est_tokens: int = 0) -> "Job":
        jid = job_id or ("job_" + uuid.uuid4().hex)
        return Job(
            job_id=jid, role_id=role_id, idem_key=idem_key or jid,
            payload=dict(payload or {}), est_tokens=max(0, int(est_tokens or 0)),
        )

    def fingerprint(self) -> str:
        raw = json.dumps(
            {"job_id": self.job_id, "role_id": self.role_id, "payload": self.payload},
            ensure_ascii=False, sort_keys=True, default=str,
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class AdapterResult:
    tokens: int
    cost_micros: int
    output: Dict[str, Any]
    evidence: Dict[str, Any] = field(default_factory=dict)


class MockAdapter:
    """스테이징 전용 가짜 공급자. 외부 네트워크를 쓰지 않는다.

    검증 계약(`verify`)과 실행 계약(`dispatch`)을 실제와 같은 모양으로 흉내 내
    라우팅·lease·한도·중복 차단을 유료 호출 없이 시험한다.
    """

    provider = "mock"

    def __init__(self) -> None:
        self.verify_calls: int = 0
        self.dispatch_calls: int = 0
        self.fail_slots: set = set()
        self.unavailable_slots: set = set()

    def verify(self, slot: Any, nonce: str) -> VerifyResult:
        self.verify_calls += 1
        if slot.provider != self.provider:
            return VerifyResult(
                ok=False, auth_ok=False, provider_identity=slot.provider,
                error="mock adapter cannot verify provider %s" % slot.provider,
            )
        return VerifyResult(
            ok=True, auth_ok=True, probe_echo=nonce, provider_identity=self.provider,
            evidence={"probe": "mock-verify", "nonce_len": len(nonce), "slot": slot.slot_id,
                      "api_key": "should-be-redacted"},
        )

    def dispatch(self, target: RouteTarget, job: Job, lease_id: str) -> AdapterResult:
        self.dispatch_calls += 1
        if target.slot_id in self.unavailable_slots:
            raise ProviderUnavailable("mock provider unavailable: %s" % target.slot_id)
        if target.slot_id in self.fail_slots:
            raise RuntimeError("mock dispatch failure: %s" % target.slot_id)
        tokens = max(1, int(job.est_tokens or 0) or (len(json.dumps(job.payload, ensure_ascii=False)) // 4 + 16))
        return AdapterResult(
            tokens=tokens,
            cost_micros=estimate_cost_micros(tokens, 1000),  # 테스트용 고정 단가(1,000 micros/1k)
            output={"echo": job.payload, "slot_id": target.slot_id, "lease_id": lease_id,
                    "provider": target.provider},
            evidence={"mode": "mock", "dispatch_calls": self.dispatch_calls},
        )


@dataclass(frozen=True)
class RunOutcome:
    job_id: str
    status: str  # completed | duplicate | in_flight | lease_conflict | conflict |
                 # budget_exceeded | no_eligible_slot | role_unavailable | role_not_found |
                 # failed | internal_error | attempts_exhausted
    code: str
    detail: str = ""
    target: Optional[RouteTarget] = None
    tokens: int = 0
    cost_micros: int = 0
    output: Optional[Dict[str, Any]] = None
    lease_id: Optional[str] = None

    @property
    def ok(self) -> bool:
        return self.status in ("completed", "duplicate")


class WorkerRunner:
    def __init__(
        self,
        registry: Registry,
        router: Router,
        leases: LeaseManager,
        budgets: BudgetManager,
        worker_id: str,
        adapter: Any,
        reclaim_before_run: bool = True,
    ):
        self.registry = registry
        self.router = router
        self.leases = leases
        self.budgets = budgets
        self.worker_id = worker_id
        self.adapter = adapter
        self.reclaim_before_run = reclaim_before_run

    def run_once(
        self,
        job: Job,
        now: Optional[float] = None,
        ttl_seconds: float = 120.0,
        max_attempts: int = 5,
    ) -> RunOutcome:
        fingerprint = job.fingerprint()

        if self.reclaim_before_run:
            self.leases.reclaim_stale(now=now)

        try:
            claim = self.leases.begin_idempotent(job.idem_key, fingerprint, now=now)
        except IdempotencyConflict as exc:
            # 같은 idem_key 가 다른 요청(다른 job_id·payload)에 이미 묶여 있다.
            # 예외를 밖으로 던지면 호출자(HTTP 계층)가 500 으로 받으므로 구조화된 결과로 돌려준다.
            self._record_conflict(job, exc)
            return RunOutcome(
                job.job_id, "conflict", "idempotency_conflict",
                detail="idempotency key is bound to a different request: %s" % job.idem_key,
            )
        if claim.state == "duplicate":
            return RunOutcome(
                job.job_id, "duplicate", "duplicate_suppressed",
                detail="idempotency key already completed; stored result returned",
                output=claim.result, lease_id=claim.lease_id,
            )
        if claim.state == "in_flight":
            return RunOutcome(
                job.job_id, "in_flight", "duplicate_in_flight",
                detail="same idempotency key is already running",
                lease_id=claim.lease_id,
            )

        try:
            lease = self.leases.acquire(
                job.job_id, self.worker_id, ttl_seconds=ttl_seconds,
                now=now, max_attempts=max_attempts,
            )
        except LeaseHeld as exc:
            self.leases.fail_idempotent(job.idem_key, "lease_held")
            holder = (exc.detail or {}).get("holder") or {}
            return RunOutcome(
                job.job_id, "lease_conflict", "lease_held",
                detail="job is leased by %s" % holder.get("worker_id", "another worker"),
                lease_id=holder.get("lease_id"),
            )
        except AttemptsExhausted as exc:
            self.leases.fail_idempotent(job.idem_key, "attempts_exhausted")
            return RunOutcome(job.job_id, "attempts_exhausted", "attempts_exhausted",
                              detail=str(exc))
        except JobAlreadyCompleted as exc:
            self.leases.fail_idempotent(job.idem_key, "job_already_completed")
            return RunOutcome(job.job_id, "duplicate", "job_already_completed",
                              detail=str(exc), lease_id=exc.detail.get("lease_id"))
        except Exception as exc:  # lease 획득 단계의 예상 밖 오류로 idempotency 가 in_progress 로 남지 않게 한다
            self.leases.fail_idempotent(job.idem_key, "lease_error")
            return RunOutcome(job.job_id, "failed", "internal_error",
                              detail="%s: %s" % (exc.__class__.__name__, exc))

        # lease 를 잡은 뒤의 어떤 실패도 lease·idempotency 를 붙잡은 채 밖으로 새지 않게 한다(F-02).
        try:
            return self._execute(job, lease, fingerprint, now=now)
        except RoleNotFound as exc:
            return self._abort(job, lease.lease_id, "role_not_found", exc.code, str(exc), now=now)
        except IdempotencyConflict as exc:
            return self._abort(job, lease.lease_id, "conflict", exc.code, str(exc), now=now)
        except (LeaseError, BudgetError) as exc:
            return self._abort(job, lease.lease_id, "failed", exc.code, str(exc), now=now)
        except Exception as exc:  # 예기치 못한 오류도 고착 대신 재시도 가능한 실패로 남긴다
            return self._abort(
                job, lease.lease_id, "failed", "internal_error",
                "%s: %s" % (exc.__class__.__name__, exc), now=now,
            )

    def _execute(
        self, job: Job, lease: Any, fingerprint: str, now: Optional[float] = None
    ) -> RunOutcome:
        """lease 획득 이후의 본체. 여기서 나는 예외는 `run_once` 가 lease·idempotency 를 정리한다."""
        est_tokens = max(MIN_EST_TOKENS, int(job.est_tokens or 0))
        try:
            decision = self.router.route(job.role_id, est_tokens=est_tokens, now=now)
        except RoleUnavailable as exc:
            return self._stop(job, lease.lease_id, "role_unavailable", exc.code, str(exc), now=now)
        except RouterBudgetStop as exc:
            return self._stop(job, lease.lease_id, "budget_exceeded", exc.code, str(exc), now=now)
        except NoEligibleSlot as exc:
            return self._stop(job, lease.lease_id, "no_eligible_slot", exc.code, str(exc), now=now)

        unavailable: list = []
        last_error = ""
        for target in decision.targets:
            try:
                reservation = self.budgets.reserve(
                    target.pool_id, est_tokens, target.estimated_cost_micros, now=now
                )
            except BudgetExceeded as exc:
                last_error = "budget_exceeded: %s" % exc.detail.get("reason", "cap")
                self.leases.fail(lease.lease_id, last_error, now=now)
                self.leases.fail_idempotent(job.idem_key, last_error)
                return RunOutcome(
                    job.job_id, "budget_exceeded", "budget_exceeded", detail=str(exc),
                    target=target, lease_id=lease.lease_id,
                )

            try:
                result = self.adapter.dispatch(target, job, lease.lease_id)
            except ProviderUnavailable as exc:
                self.budgets.release(reservation.reservation_id)
                unavailable.append(target.slot_id)
                last_error = "provider_unavailable: %s" % exc
                continue
            except Exception as exc:  # 실행 실패 — 결과물 없음으로 기록
                self.budgets.release(reservation.reservation_id)
                message = "dispatch_failed: %s" % exc.__class__.__name__
                self.leases.fail(lease.lease_id, message, now=now)
                self.leases.fail_idempotent(job.idem_key, message)
                return RunOutcome(
                    job.job_id, "failed", "dispatch_failed", detail=message,
                    target=target, lease_id=lease.lease_id,
                )

            settlement = self.budgets.settle(
                reservation.reservation_id, result.tokens, result.cost_micros, now=now
            )
            summary = {
                "job_id": job.job_id,
                "role_id": job.role_id,
                "slot_id": target.slot_id,
                "model_label": target.model_label,
                "tier": target.tier,
                "pool_id": target.pool_id,
                "fallback": target.reason,
                "tokens": result.tokens,
                "cost_micros": result.cost_micros,
                "over_cap": settlement.get("over_cap", False),
                "output": result.output,
                "evidence": db.redact(result.evidence),
            }
            self.leases.complete(lease.lease_id, now=now)
            self.leases.finish_idempotent(job.idem_key, fingerprint, summary)
            return RunOutcome(
                job.job_id, "completed", "completed", target=target,
                tokens=result.tokens, cost_micros=result.cost_micros,
                output=result.output, lease_id=lease.lease_id,
            )

        message = "all verified slots unavailable: %s" % (", ".join(unavailable) or "none")
        self.leases.fail(lease.lease_id, message, now=now)
        self.leases.fail_idempotent(job.idem_key, "provider_unavailable")
        return RunOutcome(job.job_id, "failed", "provider_unavailable",
                          detail=last_error or message, lease_id=lease.lease_id)

    def _stop(
        self, job: Job, lease_id: str, status: str, code: str, detail: str,
        now: Optional[float] = None,
    ) -> RunOutcome:
        return self._abort(job, lease_id, status, code, detail, now=now)

    def _abort(
        self, job: Job, lease_id: str, status: str, code: str, detail: str,
        now: Optional[float] = None,
    ) -> RunOutcome:
        """실패 결과를 남기고 lease·idempotency 를 끝낸다(정리 중 예외는 삼킨다)."""
        try:
            self.leases.fail(lease_id, code, now=now)
        except Exception:  # 이미 끝난 lease 등 — 정리 실패가 원래 오류를 덮지 않게 한다
            pass
        try:
            self.leases.fail_idempotent(job.idem_key, code)
        except Exception:
            pass
        return RunOutcome(job.job_id, status, code, detail=detail, lease_id=lease_id)

    def _record_conflict(self, job: Job, exc: Exception) -> None:
        try:
            db.log_event(
                self.leases.conn, "idempotency.conflict", job.job_id,
                {"idem_key": job.idem_key, "reason": str(exc)[:200]}, actor="worker",
            )
        except Exception:
            pass


@dataclass
class StagingStack:
    conn: sqlite3.Connection
    registry: Registry
    budgets: BudgetManager
    leases: LeaseManager
    router: Router


def open_staging_stack(db_path: str, roster_path: Optional[str] = None,
                       accounts_online: bool = False) -> StagingStack:
    """스테이징 스택을 연다. DB 경로 가드(`staging/` 하위만)를 그대로 적용한다."""
    conn = db.connect(db_path)
    registry = Registry(conn)
    registry.seed_roster(roster_path=roster_path, accounts_online=accounts_online)
    budgets = BudgetManager(conn)
    leases = LeaseManager(conn)
    router = Router(registry, budgets)
    return StagingStack(conn=conn, registry=registry, budgets=budgets, leases=leases, router=router)


def self_check(db_path: Optional[str] = None) -> Dict[str, Any]:
    """유료 호출 없이 스테이징 계약을 한 번 돌려 보는 smoke test."""
    tmpdir = None
    if db_path is None:
        tmpdir = tempfile.mkdtemp(prefix="jhq-v3-selfcheck-")
        db_path = str(Path(tmpdir) / "v3_selfcheck.sqlite3")
    stack = open_staging_stack(db_path, accounts_online=False)
    adapter = MockAdapter()
    try:
        stack.registry.set_account_online("pickle1", True)
        stack.budgets.register_pool("pool-mock", window="day")
        stack.registry.register_slot(
            "slot-mock-infra", provider="mock", model_label="mock-balanced",
            tier="balanced", pool_id="pool-mock", roles=["pickle1.infra"],
            unit_cost_micros_per_1k_tokens=1000, max_tokens_per_job=8000,
        )
        verify = stack.registry.verify_slot("slot-mock-infra", adapter)
        stack.registry.register_worker("worker-mock-1", "slot-mock-infra")
        stack.registry.activate_worker("worker-mock-1")
        runner = WorkerRunner(
            stack.registry, stack.router, stack.leases, stack.budgets,
            worker_id="worker-mock-1", adapter=adapter,
        )
        job = Job.create("pickle1.infra", {"check": "self"}, est_tokens=100)
        first = runner.run_once(job)
        second = runner.run_once(job)
        return {
            "db_path": db_path,
            "roster_roles": len(stack.registry.list_roles()),
            "verified": verify.ok,
            "first": first.status,
            "second": second.status,
            "adapter_dispatch_calls": adapter.dispatch_calls,
            "pool_status": stack.budgets.status("pool-mock"),
        }
    finally:
        stack.conn.close()


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="JH-HQ V3 staging worker (dry-run)")
    parser.add_argument("--self-check", action="store_true", help="mock 슬롯으로 계약 점검")
    parser.add_argument("--db", default=None, help="스테이징 SQLite 경로(선택)")
    args = parser.parse_args(argv)
    if not args.self_check:
        parser.print_help()
        return 2
    summary = self_check(args.db)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    ok = summary["verified"] and summary["first"] == "completed" and summary["second"] == "duplicate"
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
