"""JH-HQ V3.0 — 독립 worker 실행 루프 (스테이징·dry-run).

한 작업(job)의 실행 순서는 고정이다.

    idempotency 확인 → lease 획득 → 직무 라우팅(검증·활성·한도 확인)
    → 한도 예약 → 실행 의도 기록 → 어댑터 실행 → 정산·lease·결과 원자적 확정

송신 후 결과가 불명확하면 예약과 멱등 기록을 보존하고 자동 재호출하지 않는다.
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

from . import adapters, config, db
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
    """사전 실패 fixture. 실제 공급자의 미확인 장애는 자동 fallback 금지."""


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
    `http_error_slots` 로 실제와 같은 HTTP 오류를 주입한다(4xx 재시도 차단 검증용).
    """

    provider = "mock"

    def __init__(self) -> None:
        self.verify_calls: int = 0
        self.dispatch_calls: int = 0
        self.fail_slots: set = set()
        self.unavailable_slots: set = set()
        self.http_error_slots: Dict[str, int] = {}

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
        if target.slot_id in self.http_error_slots:
            raise adapters.ProviderHttpError(
                self.http_error_slots[target.slot_id],
                provider=target.provider, model=target.model_label,
            )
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
                 # failed | internal_error | attempts_exhausted | needs_confirmation
    code: str
    detail: str = ""
    target: Optional[RouteTarget] = None
    tokens: int = 0
    cost_micros: int = 0
    output: Optional[Dict[str, Any]] = None
    lease_id: Optional[str] = None
    # 재시도 가능 여부. `False` 는 "자동 재시도 금지"(예: HTTP 4xx/404)를 뜻한다.
    retryable: Optional[bool] = None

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
        *, handoff_gate=None,
    ) -> RunOutcome:
        # Canonical V6 namespace cannot use an ungated legacy worker.
        if job.idem_key.strip().startswith("msg:hq:") or job.job_id.startswith("fx-") or handoff_gate is not None:
            from .handoff_worker import WorkerHandoff
            if type(handoff_gate) is not WorkerHandoff:
                return RunOutcome(job.job_id, "failed", "v6_gate_required", retryable=False)
            try:
                handoff_gate.validate(self, job)
            except Exception:
                return RunOutcome(job.job_id, "failed", "v6_gate_blocked", retryable=False)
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
            record = self.leases.idempotency_record(job.idem_key)
            active = self.leases.get(claim.lease_id) if claim.lease_id else None
            if record and (record["error"] == "unknown_outcome"
                           or (record["error"] == "dispatch_pending"
                               and (active is None or not active.is_active))):
                return RunOutcome(job.job_id, "needs_confirmation", "unknown_outcome",
                                  detail="reconcile the prior dispatch; no replay",
                                  lease_id=claim.lease_id, retryable=False)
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
            return self._execute(job, lease, fingerprint, now=now, handoff_gate=handoff_gate)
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
        self, job: Job, lease: Any, fingerprint: str, now: Optional[float] = None,
        handoff_gate=None,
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

        if self.budgets.conn is not self.leases.conn:
            return self._stop(job, lease.lease_id, "failed", "different_connections",
                              "atomic finalization requires one SQLite connection", now=now)

        unavailable: list = []
        last_error = ""
        targets = decision.targets
        if handoff_gate is not None:
            targets = tuple(t for t in targets if handoff_gate.target_matches(self, t))
            if len(targets) != 1:
                return self._stop(job, lease.lease_id, "failed", "v6_exact_target_required",
                                  "no single approved worker/model slot", now=now)
        for target in targets:
            # Reservation and durable intent share one transaction. No orphan
            # reservation can survive a rollback before dispatch.
            try:
                with db.transaction(self.leases.conn):
                    reservation = self.budgets.reserve(
                        target.pool_id, est_tokens, target.estimated_cost_micros,
                        now=now, join_transaction=True)
                    if handoff_gate is not None:
                        handoff_gate.before_dispatch(self, job, lease, target, reservation)
                    changed = self.leases.conn.execute(
                        "UPDATE idempotency_keys SET lease_id=?, error='dispatch_pending', updated_at=? "
                        "WHERE idem_key=? AND fingerprint=? AND status='in_progress'",
                        (lease.lease_id, db.utc_iso(), job.idem_key, fingerprint),
                    ).rowcount
                    if changed != 1:
                        raise LeaseError("dispatch intent conflict")
                    db.log_event(self.leases.conn, "dispatch.intent", job.job_id,
                                 {"lease_id": lease.lease_id, "reservation_id": reservation.reservation_id,
                                  "slot_id": target.slot_id}, actor="worker")
            except BudgetExceeded as exc:
                return self._stop(job, lease.lease_id, "budget_exceeded", "budget_exceeded",
                                  str(exc), now=now)
            except Exception:
                # _stop checks durable intent before allowing any reset.
                # Never independently release a reservation after commit uncertainty.
                return self._stop(job, lease.lease_id, "failed", "intent_not_saved",
                                  "dispatch intent could not be committed", now=now)

            try:
                result = self.adapter.dispatch(target, job, lease.lease_id)
            except adapters.ProviderError as exc:
                # Only explicit pre-send failure or a known request rejection can release the reservation.
                # 5xx/transport/empty result/unknown status may already have executed.
                rejected = (isinstance(exc, adapters.ProviderHttpError)
                            and exc.status in (400, 401, 403, 404, 405, 413, 415, 422, 429))
                pre_send = (isinstance(exc, adapters.ProviderModelMismatch)
                            or exc.detail.get("network") is False)
                if not (rejected or pre_send):
                    return self._unknown(job, lease, target, reservation, "provider_outcome_unknown")
                self.budgets.release(reservation.reservation_id)
                message = "dispatch_failed: %s" % exc.code
                self.leases.fail(lease.lease_id, message, now=now)
                self.leases.fail_idempotent(job.idem_key, message)
                self._record_blocked(job, target, exc)
                return RunOutcome(
                    job.job_id, "failed", "dispatch_failed",
                    detail=exc.code, target=target, lease_id=lease.lease_id, retryable=False,
                )
            except ProviderUnavailable:
                # Preserve only the existing provably offline fixture fallback.
                if handoff_gate is None and type(self.adapter) is MockAdapter and target.provider == "mock":
                    self.budgets.release(reservation.reservation_id)
                    unavailable.append(target.slot_id)
                    last_error = "fixture pre-send unavailable"
                    continue
                return self._unknown(job, lease, target, reservation, "provider_outcome_unknown")
            except Exception:
                return self._unknown(job, lease, target, reservation, "dispatch_exception")

            # Save verified mock usage separately before finalization so that
            # an outbox rollback cannot erase accounting evidence.
            if handoff_gate is not None:
                try:
                    handoff_gate.capture_usage(self, job, lease, target, result)
                except Exception:
                    return self._unknown(job, lease, target, reservation, "usage_evidence_uncertain")

            # Result received: settlement, lease and stored result are one local transaction.
            # Any finalization error must NOT fall through to _abort (which permits replay).
            try:
                with db.transaction(self.leases.conn):
                    current_lease = self.leases.require(lease.lease_id)
                    current_time = db.now_ts() if now is None else float(now)
                    record = self.leases.idempotency_record(job.idem_key)
                    if (not current_lease.is_active or current_lease.expires_at <= current_time
                            or current_lease.worker_id != self.worker_id
                            or not record or record["status"] != "in_progress"
                            or record["fingerprint"] != fingerprint or record["lease_id"] != lease.lease_id):
                        raise LeaseError("stale or mismatched finalization")
                    settlement = self.budgets.settle(
                        reservation.reservation_id, result.tokens, result.cost_micros,
                        now=now, join_transaction=True,
                    )
                    if settlement.get("already_settled"):
                        raise BudgetError("reservation not available for finalization")
                    summary = {
                        "job_id": job.job_id, "role_id": job.role_id,
                        "slot_id": target.slot_id, "model_label": target.model_label,
                        "tier": target.tier, "pool_id": target.pool_id, "fallback": target.reason,
                        "tokens": result.tokens, "cost_micros": result.cost_micros,
                        "over_cap": settlement.get("over_cap", False), "output": result.output,
                        "evidence": db.redact(result.evidence),
                    }
                    if handoff_gate is not None:
                        handoff_gate.finalize(self, job, lease, target, result)
                    self.leases.complete(lease.lease_id, now=now, join_transaction=True)
                    self.leases.finish_idempotent(job.idem_key, fingerprint, summary,
                                                  now=now, join_transaction=True)
            except Exception:
                return self._unknown(job, lease, target, reservation, "finalization_uncertain")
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

    def _unknown(self, job, lease, target, reservation, reason) -> RunOutcome:
        """Retain budget + in-progress key; preserve enough metadata for reconciliation."""
        try:
            with db.transaction(self.leases.conn):
                self.leases.conn.execute(
                    "UPDATE idempotency_keys SET error='unknown_outcome', updated_at=? "
                    "WHERE idem_key=? AND lease_id=? AND status='in_progress'",
                    (db.utc_iso(), job.idem_key, lease.lease_id),
                )
                db.log_event(self.leases.conn, "dispatch.unknown", job.job_id,
                             {"reason": reason, "lease_id": lease.lease_id,
                              "reservation_id": reservation.reservation_id, "slot_id": target.slot_id},
                             actor="worker")
        except Exception:
            # The committed dispatch intent still blocks replay even if logging fails.
            pass
        return RunOutcome(job.job_id, "needs_confirmation", "unknown_outcome",
                          detail=reason, target=target, lease_id=lease.lease_id, retryable=False)

    def _record_blocked(self, job: Job, target: RouteTarget, exc: Exception) -> None:
        """재시도 금지 차단을 감사로그에 남긴다(키·원문은 남기지 않는다)."""
        try:
            detail = exc.as_evidence() if hasattr(exc, "as_evidence") else {
                "code": getattr(exc, "code", exc.__class__.__name__),
            }
            db.log_event(
                self.leases.conn, "dispatch.blocked", job.job_id,
                {"slot_id": target.slot_id, "model": target.model_label,
                 "retryable": False, **detail},
                actor="worker",
            )
        except Exception:
            pass

    def _stop(
        self, job: Job, lease_id: str, status: str, code: str, detail: str,
        now: Optional[float] = None,
    ) -> RunOutcome:
        return self._abort(job, lease_id, status, code, detail, now=now)

    def _abort(
        self, job: Job, lease_id: str, status: str, code: str, detail: str,
        now: Optional[float] = None,
    ) -> RunOutcome:
        """Only a known pre-dispatch failure may reset a key for retry."""
        try:
            record = self.leases.idempotency_record(job.idem_key)
        except Exception:
            return RunOutcome(job.job_id, "needs_confirmation", "unknown_outcome",
                              detail="cannot read durable dispatch state", lease_id=lease_id,
                              retryable=False)
        if record and record["status"] == "done":
            return RunOutcome(job.job_id, "duplicate", "duplicate_suppressed",
                              output=record["result"], lease_id=record["lease_id"])
        if record and record["status"] == "in_progress" and record["error"] in (
                "dispatch_pending", "unknown_outcome"):
            return RunOutcome(job.job_id, "needs_confirmation", "unknown_outcome",
                              detail="prior dispatch must be reconciled", lease_id=lease_id,
                              retryable=False)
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
    settings: Optional[config.Settings] = None


def open_staging_stack(
    db_path: Optional[str] = None,
    roster_path: Optional[str] = None,
    accounts_online: bool = False,
    settings: Optional[config.Settings] = None,
    allow_clock_override: bool = False,
) -> StagingStack:
    """스테이징 스택을 연다.

    · DB 경로는 `JHQ_V3_DB`(없으면 안전한 기본값)를 쓰고 `db.guard_db_path()` 가드를 적용한다.
    · `JHQ_V3_ENV`·`JHQ_V3_PROVIDER`·`JHQ_V3_HEARTBEAT` 등은 `v3/config.py` 가 실제로 읽는다(F-09).
    · `JHQ_V3_ENV=production` 이면 `assert_startable()` 이 기동을 거부한다(F-06).
    · `allow_clock_override` 는 테스트 전용이다(F-05).
    """
    cfg = settings or config.get_settings()
    cfg.assert_startable()
    conn = db.connect(db_path or cfg.db_path)
    registry = Registry(conn, allow_clock_override=allow_clock_override)
    registry.seed_roster(roster_path=roster_path, accounts_online=accounts_online)
    budgets = BudgetManager(conn)
    leases = LeaseManager(conn)
    router = Router(registry, budgets, allow_clock_override=allow_clock_override)
    for pool_id, caps in cfg.pool_caps.items():
        budgets.register_pool(
            pool_id, window="day",
            token_cap=caps.get("token_cap"), cost_cap_micros=caps.get("cost_cap_micros"),
        )
    return StagingStack(
        conn=conn, registry=registry, budgets=budgets, leases=leases, router=router,
        settings=cfg,
    )


def self_check(db_path: Optional[str] = None) -> Dict[str, Any]:
    """유료 호출 없이 스테이징 계약을 한 번 돌려 보는 smoke test.

    두 번째 시나리오는 HTTP 404 차단이다 — 검증된 모델 ID 오류·경로 오류를 흥내 내
    **재시도 없이** `dispatch_failed` 로 끝나고 완료 처리되지 않는지 확인한다(#195·#198).
    """
    tmpdir = None
    if db_path is None:
        tmpdir = tempfile.mkdtemp(prefix="jhq-v3-selfcheck-")
        db_path = str(Path(tmpdir) / "v3_selfcheck.sqlite3")
    stack = open_staging_stack(db_path, accounts_online=False)
    adapter = MockAdapter()
    try:
        ttl = stack.settings.lease_ttl if stack.settings else 120.0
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
        first = runner.run_once(job, ttl_seconds=ttl)
        second = runner.run_once(job, ttl_seconds=ttl)

        # 4xx/404 → 재시도 금지·완료 금지
        blocked_adapter = MockAdapter()
        blocked_adapter.http_error_slots = {"slot-mock-infra": 404}
        blocked_runner = WorkerRunner(
            stack.registry, stack.router, stack.leases, stack.budgets,
            worker_id="worker-mock-1", adapter=blocked_adapter,
        )
        blocked_job = Job.create("pickle1.infra", {"check": "http-404"}, est_tokens=100)
        blocked = blocked_runner.run_once(blocked_job, ttl_seconds=ttl)
        blocked_events = [
            e for e in db.events_since(stack.conn) if e["type"] == "dispatch.blocked"
        ]
        return {
            "db_path": db_path,
            "env": stack.settings.env if stack.settings else "unknown",
            "lease_ttl": ttl,
            "roster_roles": len(stack.registry.list_roles()),
            "verified": verify.ok,
            "first": first.status,
            "second": second.status,
            "adapter_dispatch_calls": adapter.dispatch_calls,
            "pool_status": stack.budgets.status("pool-mock"),
            "http_404": {
                "status": blocked.status,
                "code": blocked.code,
                "retryable": blocked.retryable,
                "dispatch_calls": blocked_adapter.dispatch_calls,
                "idempotency": (stack.leases.idempotency_record(blocked_job.idem_key) or {}).get("status"),
                "blocked_events": len(blocked_events),
            },
        }
    finally:
        stack.conn.close()


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="JH-HQ V3 staging worker (dry-run)")
    parser.add_argument("--self-check", action="store_true", help="mock 슬롯으로 계약 점검")
    parser.add_argument("--db", default=None,
                        help="스테이징 SQLite 경로(선택, 기본값은 JHQ_V3_DB)")
    args = parser.parse_args(argv)
    if not args.self_check:
        parser.print_help()
        return 2
    summary = self_check(args.db)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    http404 = summary.get("http_404") or {}
    ok = (
        summary["verified"]
        and summary["first"] == "completed"
        and summary["second"] == "duplicate"
        and http404.get("status") == "failed"
        and http404.get("code") == "dispatch_failed"
        and http404.get("retryable") is False
        and http404.get("dispatch_calls") == 1
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
