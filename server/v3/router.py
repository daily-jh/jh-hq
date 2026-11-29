"""JH-HQ V3.0 — 직무 → 활성 모델/워커 슬롯 라우팅.

라우터는 **검증·활성(`active`) 슬롯만** 후보로 삼는다. 후보(`candidate`), 정지
(`suspended`), 은퇴(`retired`), 검증 만료, 상위 계정 미연결, 한도 초과 슬롯은
이유와 함께 제외되고 그 이유가 결과에 남는다.

Fallback 정책
    · 가용성 fallback: 상위 tier 슬롯이 없을 때 정책에 정한 다음 tier 의 **검증된**
      슬롯으로 내려갈 수 있다(예: 공급자 장애). 검증 안 된 슬롯으로는 절대 대체하지 않는다.
    · 한도 fallback 금지: 상위 tier 가 한도 때문에 막혔는데 더 싼 tier 로 자동 강등해
      계속 실행하지 않는다. 그 경우 `budget_exceeded` 로 멈춘다(설계 §6).
    · 같은 tier 의 다른 pool 이 남아 있으면 그 슬롯은 쓸 수 있다(품질 동급).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Tuple

from . import db
from .budget import BudgetManager, PoolNotFound
from .registry import ModelSlot, Registry, RoleNotFound, VERIFICATION_TTL_SECONDS


class RouterError(Exception):
    code = "router_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class NoEligibleSlot(RouterError):
    code = "no_eligible_slot"


class RoleUnavailable(RouterError):
    code = "role_unavailable"


class RouterBudgetStop(RouterError):
    """한도 때문에 막혔고, 자동 강등으로 우회하지 않는다."""

    code = "budget_exceeded"


@dataclass(frozen=True)
class RolePolicy:
    role_id: str
    tier_order: Tuple[str, ...]
    allow_availability_fallback: bool = True
    forbid_budget_downgrade: bool = True

    def tier_rank(self, tier: str) -> int:
        try:
            return self.tier_order.index(tier)
        except ValueError:
            return len(self.tier_order)


# 18직무 tier 선호(가안 — 대표 승인 전 변경 가능, 설계 §4 표와 같은 값).
# frontier: 깊은 추론·보안·전략·아키텍처 / balanced: 구현·문서·분석 / fast: 일정·생활·조정
DEFAULT_ROLE_POLICIES: Dict[str, RolePolicy] = {
    "gpt.plan":    RolePolicy("gpt.plan", ("frontier", "balanced")),
    "gpt.ux":      RolePolicy("gpt.ux", ("balanced", "frontier")),
    "gpt.coord":   RolePolicy("gpt.coord", ("fast", "balanced")),
    "pickle1.infra":    RolePolicy("pickle1.infra", ("balanced", "frontier")),
    "pickle1.security": RolePolicy("pickle1.security", ("frontier", "balanced")),
    "pickle1.deploy":   RolePolicy("pickle1.deploy", ("balanced", "fast")),
    "pickle2.qa":       RolePolicy("pickle2.qa", ("frontier", "balanced")),
    "pickle2.schedule": RolePolicy("pickle2.schedule", ("fast", "balanced")),
    "pickle2.life":     RolePolicy("pickle2.life", ("fast", "balanced")),
    "claude.fe":   RolePolicy("claude.fe", ("balanced", "frontier")),
    "claude.be":   RolePolicy("claude.be", ("frontier", "balanced")),
    "claude.api":  RolePolicy("claude.api", ("frontier", "balanced")),
    "notion.docs":      RolePolicy("notion.docs", ("fast", "balanced")),
    "notion.db":        RolePolicy("notion.db", ("balanced", "fast")),
    "notion.knowledge": RolePolicy("notion.knowledge", ("balanced", "frontier")),
    "gemini.research":  RolePolicy("gemini.research", ("balanced", "frontier")),
    "gemini.analysis":  RolePolicy("gemini.analysis", ("frontier", "balanced")),
    "gemini.strategy":  RolePolicy("gemini.strategy", ("frontier", "balanced")),
}


@dataclass(frozen=True)
class ExcludedSlot:
    slot_id: str
    tier: str
    pool_id: str
    reason: str
    detail: str = ""


@dataclass(frozen=True)
class RouteTarget:
    slot_id: str
    provider: str
    model_label: str
    tier: str
    pool_id: str
    worker_id: Optional[str]
    estimated_cost_micros: int
    reason: str


@dataclass(frozen=True)
class RouteDecision:
    role_id: str
    targets: Tuple[RouteTarget, ...]
    fallback: bool
    excluded: Tuple[ExcludedSlot, ...] = field(default_factory=tuple)

    @property
    def primary(self) -> RouteTarget:
        return self.targets[0]


def estimate_cost_micros(tokens: int, unit_cost_micros_per_1k_tokens: int) -> int:
    tokens = max(0, int(tokens or 0))
    cost = max(0, int(unit_cost_micros_per_1k_tokens or 0))
    return (tokens * cost + 999) // 1000


class Router:
    """직무 → 검증된 모델 슬롯 라우팅.

    `allow_clock_override` 는 **테스트 전용**이다(F-05). 기본값에서는 `route(now=...)`
    가 거부되므로, 외부 경로가 시계를 흔들어 만료된 검증을 통과시키거나
    한도 창을 옮겨 비용을 숨기지 못한다.
    """

    def __init__(
        self,
        registry: Registry,
        budget: Optional[BudgetManager] = None,
        policies: Optional[Dict[str, RolePolicy]] = None,
        allow_clock_override: bool = False,
    ):
        self.registry = registry
        self.budget = budget
        self.allow_clock_override = bool(allow_clock_override)
        self.policies = dict(DEFAULT_ROLE_POLICIES)
        if policies:
            self.policies.update(policies)

    def policy_for(self, role_id: str) -> RolePolicy:
        if role_id not in self.policies:
            raise RoleNotFound("no routing policy for role: %s" % role_id, role_id=role_id)
        return self.policies[role_id]

    def _active_worker(self, slot_id: str) -> Optional[str]:
        workers = self.registry.list_workers(slot_id=slot_id, state="active")
        if not workers:
            return None
        workers.sort(key=lambda w: (w.last_seen is not None, w.last_seen or 0.0, w.worker_id))
        return workers[0].worker_id

    def route(
        self,
        role_id: str,
        est_tokens: int = 0,
        est_cost_micros: Optional[int] = None,
        now: Optional[float] = None,
        exclude_slots: Iterable[str] = (),
        max_targets: int = 3,
        verification_ttl_seconds: int = VERIFICATION_TTL_SECONDS,
    ) -> RouteDecision:
        now = db.resolve_now(now, allow_override=self.allow_clock_override)
        policy = self.policy_for(role_id)
        account_id = self.registry.role_account(role_id)
        if account_id is None:
            raise RoleNotFound("unknown role: %s" % role_id, role_id=role_id)
        if not self.registry.account_online(account_id):
            raise RoleUnavailable(
                "parent account is offline: %s" % account_id,
                role_id=role_id, account_id=account_id,
            )

        excluded: List[ExcludedSlot] = []
        passable: List[Tuple[ModelSlot, int]] = []
        budget_blocked_ranks: List[int] = []
        skip = {str(s) for s in exclude_slots}

        for slot in self.registry.list_slots(role_id=role_id):
            if slot.slot_id in skip:
                excluded.append(ExcludedSlot(slot.slot_id, slot.tier, slot.pool_id,
                                             "excluded_by_caller"))
                continue
            if slot.state != "active":
                excluded.append(ExcludedSlot(slot.slot_id, slot.tier, slot.pool_id,
                                             "slot_state_%s" % slot.state))
                continue
            if not self.registry.verification_is_fresh(
                slot, now=now, ttl_seconds=verification_ttl_seconds
            ):
                excluded.append(ExcludedSlot(slot.slot_id, slot.tier, slot.pool_id,
                                             "verification_stale"))
                continue
            if slot.max_tokens_per_job and int(est_tokens or 0) > slot.max_tokens_per_job:
                excluded.append(ExcludedSlot(slot.slot_id, slot.tier, slot.pool_id,
                                             "slot_token_limit",
                                             "%d > %d" % (est_tokens, slot.max_tokens_per_job)))
                continue
            cost = (
                estimate_cost_micros(est_tokens, slot.unit_cost_micros_per_1k_tokens)
                if est_cost_micros is None else int(est_cost_micros)
            )
            if self.budget is not None:
                try:
                    check = self.budget.check(slot.pool_id, est_tokens, cost, now=now)
                except PoolNotFound:
                    excluded.append(ExcludedSlot(
                        slot.slot_id, slot.tier, slot.pool_id, "budget_pool_missing"
                    ))
                    continue
                if not check.ok:
                    excluded.append(ExcludedSlot(
                        slot.slot_id, slot.tier, slot.pool_id,
                        "budget_exceeded", check.reason,
                    ))
                    budget_blocked_ranks.append(policy.tier_rank(slot.tier))
                    continue
            passable.append((slot, cost))

        if not passable:
            if budget_blocked_ranks:
                raise RouterBudgetStop(
                    "all eligible slots are blocked by budget; auto-downgrade is forbidden",
                    role_id=role_id, excluded=[e.__dict__ for e in excluded],
                )
            raise NoEligibleSlot(
                "no verified/active slot for role: %s" % role_id,
                role_id=role_id, excluded=[e.__dict__ for e in excluded],
            )

        passable.sort(key=lambda pair: (
            policy.tier_rank(pair[0].tier), -pair[0].weight, pair[0].slot_id,
        ))
        best_rank = policy.tier_rank(passable[0][0].tier)

        # 한도 때문에 더 좋은 tier가 막혔는데 더 낮은 tier로 내려가는 경우 = 자동 강등 → 차단
        if policy.forbid_budget_downgrade and budget_blocked_ranks:
            if best_rank > min(budget_blocked_ranks):
                raise RouterBudgetStop(
                    "higher-tier slot is budget-blocked; auto-downgrade is forbidden",
                    role_id=role_id, blocked_tier_rank=min(budget_blocked_ranks),
                    selected_tier=passable[0][0].tier,
                    excluded=[e.__dict__ for e in excluded],
                )

        targets: List[RouteTarget] = []
        for index, (slot, cost) in enumerate(passable[: max(1, int(max_targets))]):
            rank = policy.tier_rank(slot.tier)
            if rank > 0 and not policy.allow_availability_fallback:
                continue
            if rank == best_rank:
                if best_rank == 0:
                    reason = "primary" if index == 0 else "same_tier_alternate"
                else:
                    reason = "availability_fallback"
            else:
                reason = "availability_fallback"
            targets.append(RouteTarget(
                slot_id=slot.slot_id, provider=slot.provider, model_label=slot.model_label,
                tier=slot.tier, pool_id=slot.pool_id,
                worker_id=self._active_worker(slot.slot_id),
                estimated_cost_micros=cost, reason=reason,
            ))
        if not targets:  # fallback 금지 정책에서 상위 tier만 남은 경우
            slot, cost = passable[0]
            targets.append(RouteTarget(
                slot_id=slot.slot_id, provider=slot.provider, model_label=slot.model_label,
                tier=slot.tier, pool_id=slot.pool_id, worker_id=self._active_worker(slot.slot_id),
                estimated_cost_micros=cost, reason="primary",
            ))
        fallback = best_rank > 0
        return RouteDecision(
            role_id=role_id, targets=tuple(targets), fallback=fallback,
            excluded=tuple(excluded),
        )
