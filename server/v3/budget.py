"""JH-HQ V3.0 — pool별 비용·토큰 한도 게이트.

한도 pool 은 모델 공급자·구독 단위로 나눈다(예: 한 계정의 일일 토큰, 한 구독의 시간당
비용). 상한을 넘으면 작업을 **즉시 `budget_exceeded` 로 차단**하고, 더 싼 모델로
자동 강등해 계속 돌리지 않는다. 자동 강등은 사용자가 승인하지 않은 비용·품질 변경을
숨긴 채 일어나므로 금지한다(설계 문서 §6).

원자성
    `reserve()` 는 `BEGIN IMMEDIATE` 안에서 사용량을 다시 읽고 늘린다. 여러 워커가
    동시에 같은 pool 을 쓰더라도 상한을 넘겨 예약되지 않는다.
    실제 사용량이 예약보다 크면 `settle()` 이 사실대로 기록하고 초과 표시를 돌려준다
    (이미 쓴 토큰을 지우지 않는다). 이후 `reserve()` 는 즉시 차단된다.
"""
from __future__ import annotations

import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, Optional

from . import db

WINDOWS = ("day", "hour")

# 계량 pool 에 대한 예약은 아무리 작아도 이 하한을 쓴다.
# `est_tokens=0`(또는 음수)으로 상한이 꽉 찬 pool 을 통과해 실행되던 우회(F-01)를 막는다.
MIN_EST_TOKENS = 1


class BudgetError(Exception):
    code = "budget_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class PoolNotFound(BudgetError):
    code = "pool_not_found"


class BudgetExceeded(BudgetError):
    code = "budget_exceeded"


@dataclass(frozen=True)
class BudgetCheck:
    ok: bool
    reason: str
    pool_id: str
    window_key: str
    token_cap: Optional[int] = None
    cost_cap_micros: Optional[int] = None
    tokens_used: int = 0
    cost_used_micros: int = 0
    tokens_requested: int = 0
    cost_requested_micros: int = 0

    @property
    def token_remaining(self) -> Optional[int]:
        if self.token_cap is None:
            return None
        return max(0, self.token_cap - self.tokens_used)

    @property
    def cost_remaining_micros(self) -> Optional[int]:
        if self.cost_cap_micros is None:
            return None
        return max(0, self.cost_cap_micros - self.cost_used_micros)


@dataclass(frozen=True)
class Reservation:
    reservation_id: str
    pool_id: str
    window_key: str
    tokens: int
    cost_micros: int
    status: str


def _normalise_window(window: str) -> str:
    w = str(window or "").lower()
    if w not in WINDOWS:
        raise BudgetError("window must be one of %s" % (WINDOWS,), window=window)
    return w


def window_key(window: str, now: float, utc_offset_hours: int = 0) -> str:
    """UTC 기준 day/hour 키. offset을 주면 그 지역의 자정/정시로 끊는다(예: KST=9)."""
    moment = datetime.fromtimestamp(float(now), tz=timezone.utc) + timedelta(hours=int(utc_offset_hours))
    if window == "hour":
        return moment.strftime("%Y-%m-%dT%H")
    return moment.strftime("%Y-%m-%d")


class BudgetManager:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    # ── pool 설정 ────────────────────────────────────────────
    def register_pool(
        self,
        pool_id: str,
        window: str = "day",
        token_cap: Optional[int] = None,
        cost_cap_micros: Optional[int] = None,
        utc_offset_hours: int = 0,
        enabled: bool = True,
    ) -> Dict[str, Any]:
        """한도 pool 등록/설정 갱신. cap 이 None 이면 '미계량'(차단 없음)이다.

        실제 숫자는 대표 승인 대상이다. 코드에는 숫자를 박지 않고 설정으로만 받는다.
        """
        pool_id = str(pool_id or "").strip()
        if not pool_id:
            raise BudgetError("pool_id is required")
        window = _normalise_window(window)
        if token_cap is not None and int(token_cap) < 0:
            raise BudgetError("token_cap must be >= 0")
        if cost_cap_micros is not None and int(cost_cap_micros) < 0:
            raise BudgetError("cost_cap_micros must be >= 0")
        now = db.utc_iso()
        with db.transaction(self.conn):
            self.conn.execute(
                "INSERT INTO budget_pools(pool_id, window, utc_offset_hours, token_cap, "
                "cost_cap_micros, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?) "
                "ON CONFLICT(pool_id) DO UPDATE SET window=excluded.window, "
                "utc_offset_hours=excluded.utc_offset_hours, token_cap=excluded.token_cap, "
                "cost_cap_micros=excluded.cost_cap_micros, enabled=excluded.enabled, "
                "updated_at=excluded.updated_at",
                (
                    pool_id, window, int(utc_offset_hours),
                    None if token_cap is None else int(token_cap),
                    None if cost_cap_micros is None else int(cost_cap_micros),
                    1 if enabled else 0, now, now,
                ),
            )
            db.log_event(
                self.conn, "budget.pool_registered", pool_id,
                {"window": window, "token_cap": token_cap, "cost_cap_micros": cost_cap_micros},
                actor="budget",
            )
        return self.get_pool(pool_id)

    def get_pool(self, pool_id: str) -> Dict[str, Any]:
        row = self.conn.execute(
            "SELECT * FROM budget_pools WHERE pool_id=?", (str(pool_id),)
        ).fetchone()
        if row is None:
            raise PoolNotFound("unknown budget pool: %s" % pool_id, pool_id=pool_id)
        return {
            "pool_id": row["pool_id"],
            "window": row["window"],
            "utc_offset_hours": int(row["utc_offset_hours"]),
            "token_cap": row["token_cap"],
            "cost_cap_micros": row["cost_cap_micros"],
            "enabled": bool(row["enabled"]),
        }

    @staticmethod
    def requested_tokens(pool: Dict[str, Any], est_tokens: int) -> int:
        """이 pool 에 대해 실제로 예약할 토큰 수.

        계량 pool(토큰·비용 상한이 하나라도 있는 pool)에서는 최소 `MIN_EST_TOKENS` 를
        요구한다. 0/음수 추정치는 '예약 없음'이 아니라 '1건분 최소 예약'으로 본다.
        """
        value = max(0, int(est_tokens or 0))
        metered = pool.get("token_cap") is not None or pool.get("cost_cap_micros") is not None
        if metered:
            return max(MIN_EST_TOKENS, value)
        return value

    def _usage(self, pool_id: str, key: str) -> tuple:
        row = self.conn.execute(
            "SELECT tokens, cost_micros, job_count FROM budget_usage WHERE pool_id=? AND window_key=?",
            (pool_id, key),
        ).fetchone()
        if row is None:
            return 0, 0, 0
        return int(row["tokens"]), int(row["cost_micros"]), int(row["job_count"])

    # ── 조회·검사 ────────────────────────────────────────────
    def status(self, pool_id: str, now: Optional[float] = None) -> Dict[str, Any]:
        pool = self.get_pool(pool_id)
        current = db.now_ts() if now is None else float(now)
        key = window_key(pool["window"], current, pool["utc_offset_hours"])
        tokens, cost, jobs = self._usage(pool["pool_id"], key)
        return {
            **pool,
            "window_key": key,
            "tokens_used": tokens,
            "cost_used_micros": cost,
            "job_count": jobs,
            "token_remaining": None if pool["token_cap"] is None else max(0, pool["token_cap"] - tokens),
            "cost_remaining_micros": (
                None if pool["cost_cap_micros"] is None
                else max(0, pool["cost_cap_micros"] - cost)
            ),
        }

    def check(
        self,
        pool_id: str,
        est_tokens: int = 0,
        est_cost_micros: int = 0,
        now: Optional[float] = None,
    ) -> BudgetCheck:
        """쓰기 없이 '지금 이 작업을 받아도 되는가'만 본다."""
        pool = self.get_pool(pool_id)
        tokens_in = self.requested_tokens(pool, est_tokens)
        cost_in = max(0, int(est_cost_micros or 0))
        current = db.now_ts() if now is None else float(now)
        key = window_key(pool["window"], current, pool["utc_offset_hours"])
        used_tokens, used_cost, _ = self._usage(pool["pool_id"], key)

        base = dict(
            pool_id=pool["pool_id"], window_key=key,
            token_cap=pool["token_cap"], cost_cap_micros=pool["cost_cap_micros"],
            tokens_used=used_tokens, cost_used_micros=used_cost,
            tokens_requested=tokens_in, cost_requested_micros=cost_in,
        )
        if not pool["enabled"]:
            return BudgetCheck(ok=False, reason="pool_disabled", **base)
        if pool["token_cap"] is None and pool["cost_cap_micros"] is None:
            return BudgetCheck(ok=True, reason="unmetered", **base)
        over_tokens = pool["token_cap"] is not None and used_tokens + tokens_in > pool["token_cap"]
        over_cost = (
            pool["cost_cap_micros"] is not None
            and used_cost + cost_in > pool["cost_cap_micros"]
        )
        if over_tokens and over_cost:
            return BudgetCheck(ok=False, reason="token_and_cost_cap_exceeded", **base)
        if over_tokens:
            return BudgetCheck(ok=False, reason="token_cap_exceeded", **base)
        if over_cost:
            return BudgetCheck(ok=False, reason="cost_cap_exceeded", **base)
        return BudgetCheck(ok=True, reason="ok", **base)

    # ── 예약·정산 ────────────────────────────────────────────
    def reserve(
        self,
        pool_id: str,
        est_tokens: int = 0,
        est_cost_micros: int = 0,
        now: Optional[float] = None,
        *, join_transaction: bool = False,
    ) -> Reservation:
        """상한 안에서만 원자적으로 예약한다. 넘으면 `BudgetExceeded`(즉시 차단)."""
        current = db.now_ts() if now is None else float(now)
        with db.transaction(self.conn, join_existing=join_transaction):
            check = self.check(pool_id, est_tokens, est_cost_micros, now=current)
            if not check.ok:
                db.log_event(
                    self.conn, "budget.blocked", pool_id,
                    {
                        "reason": check.reason, "window_key": check.window_key,
                        "tokens_requested": check.tokens_requested,
                        "cost_requested_micros": check.cost_requested_micros,
                    },
                    actor="budget",
                )
                raise BudgetExceeded(
                    "budget gate blocked job: %s" % check.reason,
                    reason=check.reason, pool_id=pool_id, window_key=check.window_key,
                    token_cap=check.token_cap, cost_cap_micros=check.cost_cap_micros,
                    tokens_used=check.tokens_used, cost_used_micros=check.cost_used_micros,
                    tokens_requested=check.tokens_requested,
                    cost_requested_micros=check.cost_requested_micros,
                )
            key = check.window_key
            now_iso = db.utc_iso()
            self.conn.execute(
                "INSERT INTO budget_usage(pool_id, window_key, tokens, cost_micros, job_count, updated_at) "
                "VALUES (?,?,?,?,1,?) ON CONFLICT(pool_id, window_key) DO UPDATE SET "
                "tokens=tokens+excluded.tokens, cost_micros=cost_micros+excluded.cost_micros, "
                "job_count=job_count+1, updated_at=excluded.updated_at",
                (check.pool_id, key, check.tokens_requested, check.cost_requested_micros, now_iso),
            )
            rid = "res_" + uuid.uuid4().hex
            self.conn.execute(
                "INSERT INTO budget_reservations(reservation_id, pool_id, window_key, tokens, "
                "cost_micros, status, created_at) VALUES (?,?,?,?,?,'reserved',?)",
                (rid, check.pool_id, key, check.tokens_requested, check.cost_requested_micros, now_iso),
            )
            db.log_event(
                self.conn, "budget.reserved", rid,
                {"pool_id": check.pool_id, "window_key": key,
                 "tokens": check.tokens_requested, "cost_micros": check.cost_requested_micros},
                actor="budget",
            )
        return Reservation(
            reservation_id=rid, pool_id=check.pool_id, window_key=key,
            tokens=check.tokens_requested, cost_micros=check.cost_requested_micros,
            status="reserved",
        )

    def settle(
        self,
        reservation_id: str,
        actual_tokens: int,
        actual_cost_micros: int,
        now: Optional[float] = None,
        *,
        join_transaction: bool = False,
    ) -> Dict[str, Any]:
        """실제 사용량으로 정산한다. 같은 예약을 두 번 정산해도 한 번만 반영한다."""
        with db.transaction(self.conn, join_existing=join_transaction):
            row = self.conn.execute(
                "SELECT * FROM budget_reservations WHERE reservation_id=?",
                (str(reservation_id),),
            ).fetchone()
            if row is None:
                raise BudgetError("unknown reservation: %s" % reservation_id)
            if row["status"] != "reserved":
                return {
                    "reservation_id": row["reservation_id"], "status": row["status"],
                    "already_settled": True,
                }
            actual_tokens = max(0, int(actual_tokens or 0))
            actual_cost = max(0, int(actual_cost_micros or 0))
            delta_tokens = actual_tokens - int(row["tokens"])
            delta_cost = actual_cost - int(row["cost_micros"])
            now_iso = db.utc_iso()
            self.conn.execute(
                "UPDATE budget_usage SET tokens=MAX(0, tokens+?), cost_micros=MAX(0, cost_micros+?), "
                "updated_at=? WHERE pool_id=? AND window_key=?",
                (delta_tokens, delta_cost, now_iso, row["pool_id"], row["window_key"]),
            )
            self.conn.execute(
                "UPDATE budget_reservations SET status='settled', settled_at=? WHERE reservation_id=?",
                (now_iso, reservation_id),
            )
            pool = self.get_pool(row["pool_id"])
            used_tokens, used_cost, _ = self._usage(row["pool_id"], row["window_key"])
            over = (
                (pool["token_cap"] is not None and used_tokens > pool["token_cap"])
                or (pool["cost_cap_micros"] is not None and used_cost > pool["cost_cap_micros"])
            )
            db.log_event(
                self.conn, "budget.settled", reservation_id,
                {"pool_id": row["pool_id"], "window_key": row["window_key"],
                 "tokens": actual_tokens, "cost_micros": actual_cost, "over_cap": over},
                actor="budget",
            )
        return {
            "reservation_id": reservation_id,
            "status": "settled",
            "already_settled": False,
            "pool_id": row["pool_id"],
            "window_key": row["window_key"],
            "tokens_used": used_tokens,
            "cost_used_micros": used_cost,
            "over_cap": over,
        }

    def release(self, reservation_id: str) -> Dict[str, Any]:
        """작업이 시작되지 못했을 때 예약분을 돌려준다."""
        with db.transaction(self.conn):
            row = self.conn.execute(
                "SELECT * FROM budget_reservations WHERE reservation_id=?",
                (str(reservation_id),),
            ).fetchone()
            if row is None:
                raise BudgetError("unknown reservation: %s" % reservation_id)
            if row["status"] != "reserved":
                return {"reservation_id": reservation_id, "status": row["status"], "released": False}
            self.conn.execute(
                "UPDATE budget_usage SET tokens=MAX(0, tokens-?), cost_micros=MAX(0, cost_micros-?), "
                "updated_at=? WHERE pool_id=? AND window_key=?",
                (int(row["tokens"]), int(row["cost_micros"]), db.utc_iso(),
                 row["pool_id"], row["window_key"]),
            )
            self.conn.execute(
                "UPDATE budget_reservations SET status='released', settled_at=? WHERE reservation_id=?",
                (db.utc_iso(), reservation_id),
            )
            db.log_event(
                self.conn, "budget.released", reservation_id,
                {"pool_id": row["pool_id"], "window_key": row["window_key"]}, actor="budget",
            )
        return {"reservation_id": reservation_id, "status": "released", "released": True}
