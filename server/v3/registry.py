"""JH-HQ V3.0 — 모델 슬롯·워커 레지스트리.

V2.0 의 `assets/org/roster.json` 은 6계정 × 3직무 = 18개 가상 역할을 정의하지만,
그 역할은 상위 계정에 종속된 이름일 뿐 독립 실행 능력이 없었다. V3 레지스트리는
그 18직무를 **실제 모델 슬롯(공급자·모델·tier·한도 pool)** 과 **실행 워커(환경·동시성)**
에 연결하고, 검증되지 않은 후보가 배정되는 것을 막는다.

상태기계
    candidate ──(실제 모델 호출 + 인증 검증 통과)──▶ active
    active ──(재검증 실패 / 운영자 정지)──▶ suspended
    candidate|active|suspended ──(운영자 은퇴)──▶ retired

절대 규칙
    · `candidate` 는 절대 배정 대상이 아니다. 등록만으로는 어떤 경로로도 실행되지 않는다.
    · `active` 전환은 `verify_slot()` 한 곳에서만 일어난다(직접 상태 변경 금지).
    · 검증은 어댑터가 실제로 돌려준 증적(probe echo·auth ok·provider identity)이 있어야 인정한다.
    · 비밀키·토큰은 등록 메타데이터에 넣을 수 없다(키 이름 기준 거부).
"""
from __future__ import annotations

import json
import re
import secrets
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from . import config, db

SLOT_STATES = ("candidate", "active", "suspended", "retired")
TIERS = ("frontier", "balanced", "fast")
VERIFICATION_TTL_SECONDS = 30 * 24 * 3600  # 30일 — 지나면 재검증 전까지 배정 제외

_SLOT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
_PROVIDER_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,31}$")

_SECRET_FIELD_HINTS = (
    "api_key", "apikey", "api-key", "secret", "password", "passwd",
    "authorization", "bearer", "private_key", "access_token", "refresh_token",
)

DEFAULT_ROSTER_PATH = Path(__file__).resolve().parents[2] / "assets" / "org" / "roster.json"

# ── 모델 카탈로그 (GPT #198 / 업무 #23 실측 근거) ─────────────────────
# "검증된 모델 ID" 는 실제 호출 증적이 있는 것만 적는다. 나머지 후보는 배정하지 않는다.
GEMINI_VERIFIED_MODEL = "gemini-3.1-flash-lite"


@dataclass(frozen=True)
class ModelCatalogEntry:
    provider: str
    model_label: str
    tier: str
    status: str  # verified | unavailable | unverified
    evidence: Tuple[str, ...] = field(default_factory=tuple)
    verified_at: Optional[str] = None

    @property
    def routable(self) -> bool:
        return self.status == "verified"

    def as_dict(self) -> Dict[str, Any]:
        return {
            "provider": self.provider,
            "model_label": self.model_label,
            "tier": self.tier,
            "status": self.status,
            "verified_at": self.verified_at,
            "evidence": list(self.evidence),
        }


MODEL_CATALOG: Tuple[ModelCatalogEntry, ...] = (
    ModelCatalogEntry(
        provider="gemini",
        model_label=GEMINI_VERIFIED_MODEL,
        tier="fast",
        status="verified",
        verified_at="2026-11-29T19:24:32+09:00",
        evidence=(
            "AWS Gemini pilot 업무 #23: 실제 generateContent HTTP 200, totalTokenCount=166 (#197·#198)",
            "대표 SSH GEMINI AUTO PILOT PASS — 기존 404 기록은 보존(#198)",
            "서버 메시지 재조회로 모델 ID 확인 후 결과 제출(#198)",
        ),
    ),
    ModelCatalogEntry(
        provider="gemini",
        model_label="gemini-2.5-flash-lite",
        tier="fast",
        status="unavailable",
        evidence=(
            "pilot 1차 호출(2.5 Flash-Lite 지정) HTTP 404 (#194·#195)",
            "모델 ID/무료 조건 검증 전 다른 모델로 자동 전환·추가 호출 금지(#195)",
        ),
    ),
)

# 후보 슬롯 등록 예시 — `registry.register_slot(**example)` 로 쓰되 **여전히 candidate** 다.
# 배정은 `verify_slot()` 이 실제 호출 증적으로 active 로 바꾼 뒤에만 일어난다.
CANDIDATE_SLOT_EXAMPLES: Tuple[Dict[str, Any], ...] = (
    {
        "slot_id": "slot-gemini-flash-lite",
        "provider": "gemini",
        "model_label": GEMINI_VERIFIED_MODEL,
        "tier": "fast",
        "pool_id": "pool-gemini-pilot",
        "roles": ["gemini.research", "gemini.analysis", "gemini.strategy"],
        "unit_cost_micros_per_1k_tokens": 0,  # 무료 티어 — 대표 승인 전 바꾸지 않는다
        "max_tokens_per_job": 8192,
        "weight": 100,
        "execution_env": "staging",
    },
)


def catalog_entry(provider: str, model_label: str) -> Optional[ModelCatalogEntry]:
    provider = str(provider or "").strip().lower()
    model_label = str(model_label or "").strip()
    for entry in MODEL_CATALOG:
        if entry.provider == provider and entry.model_label == model_label:
            return entry
    return None


def is_verified_model(provider: str, model_label: str) -> bool:
    entry = catalog_entry(provider, model_label)
    return bool(entry and entry.routable)


class RegistryError(Exception):
    code = "registry_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class SlotNotFound(RegistryError):
    code = "slot_not_found"


class RoleNotFound(RegistryError):
    code = "role_not_found"


class WorkerNotFound(RegistryError):
    code = "worker_not_found"


class StateTransitionError(RegistryError):
    code = "state_transition_error"


@dataclass(frozen=True)
class ModelSlot:
    slot_id: str
    provider: str
    model_label: str
    tier: str
    pool_id: str
    state: str
    verified_at: Optional[float]
    unit_cost_micros_per_1k_tokens: int
    max_tokens_per_job: int
    weight: int
    execution_env: str
    roles: Tuple[str, ...] = field(default_factory=tuple)

    @property
    def is_active(self) -> bool:
        return self.state == "active"


@dataclass(frozen=True)
class Worker:
    worker_id: str
    slot_id: str
    execution_env: str
    concurrency: int
    state: str
    parent_account: Optional[str]
    last_seen: Optional[float]


@dataclass(frozen=True)
class VerifyResult:
    """어댑터가 돌려주는 검증 결과.

    `ok` 만으로는 부족하다. `auth_ok`, `probe_echo`(우리가 보낸 nonce 그대로),
    `provider_identity`(슬롯 provider와 일치)가 모두 있어야 활성화된다.
    """

    ok: bool
    auth_ok: bool = False
    probe_echo: Optional[str] = None
    provider_identity: Optional[str] = None
    evidence: Dict[str, Any] = field(default_factory=dict)
    error: Optional[str] = None


@dataclass(frozen=True)
class VerificationOutcome:
    slot_id: str
    ok: bool
    state: str
    verified_at: Optional[float]
    error: Optional[str] = None
    evidence: Dict[str, Any] = field(default_factory=dict)


def _check_secret_fields(payload: Any, path: str = "metadata") -> None:
    if isinstance(payload, dict):
        for key, value in payload.items():
            low = str(key).lower()
            if any(hint in low for hint in _SECRET_FIELD_HINTS):
                raise RegistryError(
                    "비밀키로 보이는 필드는 레지스트리에 저장할 수 없습니다: %s.%s" % (path, key),
                    field=path + "." + str(key),
                )
            _check_secret_fields(value, path + "." + str(key))
    elif isinstance(payload, (list, tuple)):
        for idx, item in enumerate(payload):
            _check_secret_fields(item, "%s[%d]" % (path, idx))


def _row_to_slot(row: sqlite3.Row, roles: Iterable[str]) -> ModelSlot:
    return ModelSlot(
        slot_id=row["slot_id"],
        provider=row["provider"],
        model_label=row["model_label"],
        tier=row["tier"],
        pool_id=row["pool_id"],
        state=row["state"],
        verified_at=row["verified_at"],
        unit_cost_micros_per_1k_tokens=int(row["unit_cost_micros_per_1k_tokens"]),
        max_tokens_per_job=int(row["max_tokens_per_job"]),
        weight=int(row["weight"]),
        execution_env=row["execution_env"],
        roles=tuple(sorted(roles)),
    )


class Registry:
    """스테이징 SQLite 위의 슬롯·워커·직무 레지스트리.

    `allow_clock_override` 는 **테스트 전용**이다(F-05). 기본값 False 에서는
    `verify_slot(now=...)` 같은 시각 주입을 거부해, 만료된 검증을 '방금 검증됨'으로
    위조하거나 검증 시각을 조작한 뒤 슬롯을 활성화하는 길을 막는다.
    """

    def __init__(self, conn: sqlite3.Connection, allow_clock_override: bool = False):
        self.conn = conn
        self.allow_clock_override = bool(allow_clock_override)

    def _now(self, now: Optional[float]) -> float:
        return db.resolve_now(now, allow_override=self.allow_clock_override)

    # ── 편제(계정·직무) ────────────────────────────────────────
    def seed_roster(
        self,
        roster_path: Optional[str] = None,
        accounts_online: bool = False,
    ) -> int:
        """`assets/org/roster.json` 의 6계정·18직무를 적재한다(멱등).

        계정 연결 상태는 명시적으로 관측되기 전까지 `online=0`(미연결)이다.
        V2.0 처럼 '일단 연결됐다고 가정'하면 미연결 계정의 가상 역할에 배정되는
        사고가 다시 생기므로, 기본값을 닫힌 쪽으로 둔다.
        """
        path = Path(roster_path) if roster_path else DEFAULT_ROSTER_PATH
        data = json.loads(path.read_text(encoding="utf-8"))
        now = db.utc_iso()
        count = 0
        with db.transaction(self.conn):
            for account in data.get("accounts", []):
                aid = str(account.get("id") or "").strip()
                if not aid:
                    continue
                self.conn.execute(
                    "INSERT INTO accounts(account_id, title, online, updated_at) VALUES (?,?,?,?) "
                    "ON CONFLICT(account_id) DO UPDATE SET title=excluded.title, updated_at=excluded.updated_at",
                    (aid, str(account.get("title") or "")[:120], 1 if accounts_online else 0, now),
                )
                for role in account.get("roles", []):
                    rid = str(role.get("id") or "").strip()
                    if not rid:
                        continue
                    self.conn.execute(
                        "INSERT INTO roster_roles(role_id, account_id, title, scope, capabilities_json) "
                        "VALUES (?,?,?,?,?) "
                        "ON CONFLICT(role_id) DO UPDATE SET account_id=excluded.account_id, "
                        "title=excluded.title, scope=excluded.scope, capabilities_json=excluded.capabilities_json",
                        (
                            rid,
                            aid,
                            str(role.get("title") or "")[:80],
                            str(role.get("scope") or "")[:400],
                            json.dumps(role.get("capabilities") or [], ensure_ascii=False)[:2000],
                        ),
                    )
                    count += 1
            db.log_event(self.conn, "roster.seeded", "roster", {"roles": count}, actor="registry")
        return count

    def set_account_online(self, account_id: str, online: bool, actor: str = "registry") -> None:
        row = self.conn.execute(
            "SELECT account_id FROM accounts WHERE account_id=?", (account_id,)
        ).fetchone()
        if row is None:
            raise RegistryError("unknown account: %s" % account_id, account_id=account_id)
        now = db.utc_iso()
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE accounts SET online=?, updated_at=? WHERE account_id=?",
                (1 if online else 0, now, account_id),
            )
            db.log_event(
                self.conn, "account.connection_changed", account_id,
                {"online": bool(online)}, actor=actor,
            )

    def account_online(self, account_id: str) -> bool:
        row = self.conn.execute(
            "SELECT online FROM accounts WHERE account_id=?", (account_id,)
        ).fetchone()
        return bool(row and row["online"])

    def role_account(self, role_id: str) -> Optional[str]:
        row = self.conn.execute(
            "SELECT account_id FROM roster_roles WHERE role_id=?", (role_id,)
        ).fetchone()
        return row["account_id"] if row else None

    def list_roles(self) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT r.role_id, r.account_id, r.title, r.scope, a.online "
            "FROM roster_roles r LEFT JOIN accounts a ON a.account_id=r.account_id "
            "ORDER BY r.role_id"
        ).fetchall()
        return [
            {
                "role_id": r["role_id"],
                "account_id": r["account_id"],
                "title": r["title"],
                "scope": r["scope"],
                "account_online": bool(r["online"]),
            }
            for r in rows
        ]

    # ── 슬롯 등록·검증 ────────────────────────────────────────
    def register_slot(
        self,
        slot_id: str,
        provider: str,
        model_label: str,
        tier: str,
        pool_id: str,
        roles: Iterable[str],
        unit_cost_micros_per_1k_tokens: int = 0,
        max_tokens_per_job: int = 0,
        weight: int = 100,
        execution_env: str = "staging",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> ModelSlot:
        """후보(`candidate`)로 등록한다. 이 호출만으로는 절대 배정되지 않는다."""
        slot_id = str(slot_id or "").strip()
        provider = str(provider or "").strip().lower()
        if not _SLOT_ID_RE.match(slot_id):
            raise RegistryError("invalid slot_id: %r" % slot_id, slot_id=slot_id)
        if not _PROVIDER_RE.match(provider):
            raise RegistryError("invalid provider: %r" % provider, provider=provider)
        if tier not in TIERS:
            raise RegistryError("tier must be one of %s" % (TIERS,), tier=tier)
        if not str(pool_id or "").strip():
            raise RegistryError("pool_id is required")
        if not str(model_label or "").strip():
            raise RegistryError("model_label is required")
        _check_secret_fields(metadata or {})
        execution_env = config.guard_execution_env(execution_env)
        role_list = sorted({str(r).strip() for r in roles if str(r).strip()})
        if not role_list:
            raise RegistryError("at least one role is required")
        for rid in role_list:
            if self.role_account(rid) is None:
                raise RoleNotFound("unknown role: %s" % rid, role_id=rid)
        cost = int(unit_cost_micros_per_1k_tokens or 0)
        max_tokens = int(max_tokens_per_job or 0)
        if cost < 0 or max_tokens < 0:
            raise RegistryError("cost and max_tokens must be >= 0")
        now = db.utc_iso()
        with db.transaction(self.conn):
            exists = self.conn.execute(
                "SELECT slot_id FROM model_slots WHERE slot_id=?", (slot_id,)
            ).fetchone()
            if exists:
                raise RegistryError("slot already exists: %s" % slot_id, slot_id=slot_id)
            self.conn.execute(
                "INSERT INTO model_slots(slot_id, provider, model_label, tier, pool_id, state, "
                "unit_cost_micros_per_1k_tokens, max_tokens_per_job, weight, execution_env, "
                "created_at, updated_at) VALUES (?,?,?,?,?,'candidate',?,?,?,?,?,?)",
                (
                    slot_id, provider, str(model_label)[:120], tier, str(pool_id)[:80],
                    cost, max_tokens, max(1, int(weight)), str(execution_env)[:40], now, now,
                ),
            )
            for rid in role_list:
                self.conn.execute(
                    "INSERT INTO slot_roles(slot_id, role_id) VALUES (?,?)", (slot_id, rid)
                )
            db.log_event(
                self.conn, "slot.registered", slot_id,
                {"provider": provider, "tier": tier, "pool_id": pool_id, "roles": role_list},
                actor="registry",
            )
        slot = self.get_slot(slot_id)
        assert slot is not None
        return slot

    def get_slot(self, slot_id: str) -> Optional[ModelSlot]:
        row = self.conn.execute(
            "SELECT * FROM model_slots WHERE slot_id=?", (str(slot_id),)
        ).fetchone()
        if row is None:
            return None
        roles = [
            r["role_id"]
            for r in self.conn.execute(
                "SELECT role_id FROM slot_roles WHERE slot_id=?", (row["slot_id"],)
            ).fetchall()
        ]
        return _row_to_slot(row, roles)

    def require_slot(self, slot_id: str) -> ModelSlot:
        slot = self.get_slot(slot_id)
        if slot is None:
            raise SlotNotFound("unknown slot: %s" % slot_id, slot_id=slot_id)
        return slot

    def list_slots(
        self,
        role_id: Optional[str] = None,
        state: Optional[str] = None,
    ) -> List[ModelSlot]:
        if role_id:
            rows = self.conn.execute(
                "SELECT s.* FROM model_slots s JOIN slot_roles r ON r.slot_id=s.slot_id "
                "WHERE r.role_id=? ORDER BY s.slot_id",
                (role_id,),
            ).fetchall()
        else:
            rows = self.conn.execute("SELECT * FROM model_slots ORDER BY slot_id").fetchall()
        out: List[ModelSlot] = []
        for row in rows:
            if state and row["state"] != state:
                continue
            roles = [
                r["role_id"]
                for r in self.conn.execute(
                    "SELECT role_id FROM slot_roles WHERE slot_id=?", (row["slot_id"],)
                ).fetchall()
            ]
            out.append(_row_to_slot(row, roles))
        return out

    def verification_is_fresh(
        self,
        slot: ModelSlot,
        now: Optional[float] = None,
        ttl_seconds: int = VERIFICATION_TTL_SECONDS,
    ) -> bool:
        if slot.state != "active" or slot.verified_at is None:
            return False
        current = db.now_ts() if now is None else float(now)
        return (current - float(slot.verified_at)) <= float(ttl_seconds)

    def verify_slot(
        self,
        slot_id: str,
        adapter: Any,
        now: Optional[float] = None,
        ttl_seconds: int = VERIFICATION_TTL_SECONDS,
        actor: str = "registry",
    ) -> VerificationOutcome:
        """실제 모델 호출·인증 검증을 통과한 슬롯만 `active` 로 전환한다.

        어댑터 계약: `adapter.verify(slot, nonce) -> VerifyResult`
        인정 조건(모두 충족):
            1. result.ok
            2. result.auth_ok
            3. result.probe_echo == nonce  (모델이 nonce를 되돌려줌)
            4. result.provider_identity == slot.provider
        실패하면 후보는 후보로 남고, 활성 슬롯이면 `suspended` 로 내려 사용을 멈춘다.
        """
        slot = self.require_slot(slot_id)
        if slot.state == "retired":
            raise StateTransitionError("retired slot cannot be verified", slot_id=slot_id)
        nonce = secrets.token_hex(16)
        current = self._now(now)
        error: Optional[str] = None
        evidence: Dict[str, Any] = {}
        ok = False
        try:
            result = adapter.verify(slot, nonce)
            if not isinstance(result, VerifyResult):
                raise TypeError("adapter.verify must return VerifyResult")
            evidence = dict(result.evidence or {})
            if not result.ok:
                error = result.error or "adapter reported verification failure"
            elif not result.auth_ok:
                error = "authentication not confirmed by provider"
            elif not result.probe_echo or result.probe_echo != nonce:
                error = "probe echo mismatch — verification evidence not from this call"
            elif not result.provider_identity:
                error = "provider identity missing"
            elif str(result.provider_identity).lower() != slot.provider:
                error = "provider identity mismatch: %s != %s" % (
                    result.provider_identity, slot.provider)
            else:
                ok = True
        except Exception as exc:  # 어댑터 예외도 '검증 실패'로 기록한다
            error = "adapter error: %s" % exc.__class__.__name__
            evidence = {"exception": exc.__class__.__name__}

        evidence = db.redact(evidence)
        now_iso = db.utc_iso(current)
        with db.transaction(self.conn):
            self.conn.execute(
                "INSERT INTO verification_attempts(slot_id, ok, provider, evidence_json, error, created_at) "
                "VALUES (?,?,?,?,?,?)",
                (
                    slot.slot_id, 1 if ok else 0, slot.provider,
                    json.dumps(evidence, ensure_ascii=False, sort_keys=True)[:4000],
                    (error or "")[:300] or None, now_iso,
                ),
            )
            if ok:
                self.conn.execute(
                    "UPDATE model_slots SET state='active', verified_at=?, verification_json=?, "
                    "updated_at=? WHERE slot_id=?",
                    (
                        current,
                        json.dumps(
                            {"provider_identity": result.provider_identity, "evidence": evidence},
                            ensure_ascii=False, sort_keys=True,
                        )[:4000],
                        now_iso, slot.slot_id,
                    ),
                )
            elif slot.state == "active":
                self.conn.execute(
                    "UPDATE model_slots SET state='suspended', updated_at=? WHERE slot_id=?",
                    (now_iso, slot.slot_id),
                )
            db.log_event(
                self.conn, "slot.verified" if ok else "slot.verification_failed", slot.slot_id,
                {"ok": ok, "error": error, "provider": slot.provider}, actor=actor,
            )
        updated = self.require_slot(slot.slot_id)
        return VerificationOutcome(
            slot_id=slot.slot_id, ok=ok, state=updated.state,
            verified_at=updated.verified_at, error=error, evidence=evidence,
        )

    def suspend_slot(self, slot_id: str, reason: str = "", actor: str = "operator") -> ModelSlot:
        slot = self.require_slot(slot_id)
        if slot.state == "retired":
            raise StateTransitionError("retired slot cannot be suspended", slot_id=slot_id)
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE model_slots SET state='suspended', updated_at=? WHERE slot_id=?",
                (db.utc_iso(), slot_id),
            )
            db.log_event(
                self.conn, "slot.suspended", slot_id, {"reason": reason[:300]}, actor=actor
            )
        return self.require_slot(slot_id)

    def retire_slot(self, slot_id: str, reason: str = "", actor: str = "operator") -> ModelSlot:
        self.require_slot(slot_id)
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE model_slots SET state='retired', updated_at=? WHERE slot_id=?",
                (db.utc_iso(), slot_id),
            )
            db.log_event(self.conn, "slot.retired", slot_id, {"reason": reason[:300]}, actor=actor)
        return self.require_slot(slot_id)

    # ── 워커 ─────────────────────────────────────────────────
    def register_worker(
        self,
        worker_id: str,
        slot_id: str,
        execution_env: str = "staging",
        concurrency: int = 1,
        parent_account: Optional[str] = None,
    ) -> Worker:
        worker_id = str(worker_id or "").strip()
        if not _SLOT_ID_RE.match(worker_id):
            raise RegistryError("invalid worker_id: %r" % worker_id, worker_id=worker_id)
        self.require_slot(slot_id)
        execution_env = config.guard_execution_env(execution_env)
        now = db.utc_iso()
        with db.transaction(self.conn):
            if self.conn.execute("SELECT 1 FROM workers WHERE worker_id=?", (worker_id,)).fetchone():
                raise RegistryError("worker already exists: %s" % worker_id, worker_id=worker_id)
            self.conn.execute(
                "INSERT INTO workers(worker_id, slot_id, execution_env, concurrency, state, "
                "parent_account, created_at, updated_at) VALUES (?,?,?,?,'candidate',?,?,?)",
                (
                    worker_id, slot_id, str(execution_env)[:40],
                    max(1, min(8, int(concurrency))), parent_account, now, now,
                ),
            )
            db.log_event(
                self.conn, "worker.registered", worker_id,
                {"slot_id": slot_id, "execution_env": execution_env}, actor="registry",
            )
        return self.require_worker(worker_id)

    def require_worker(self, worker_id: str) -> Worker:
        row = self.conn.execute(
            "SELECT * FROM workers WHERE worker_id=?", (str(worker_id),)
        ).fetchone()
        if row is None:
            raise WorkerNotFound("unknown worker: %s" % worker_id, worker_id=worker_id)
        return Worker(
            worker_id=row["worker_id"], slot_id=row["slot_id"],
            execution_env=row["execution_env"], concurrency=int(row["concurrency"]),
            state=row["state"], parent_account=row["parent_account"],
            last_seen=row["last_seen"],
        )

    def activate_worker(self, worker_id: str, now: Optional[float] = None) -> Worker:
        """슬롯이 검증·활성일 때만 워커를 활성화한다(후보 슬롯 워커는 실행 불가)."""
        worker = self.require_worker(worker_id)
        # F-06: 워커의 실행 환경도 화이트리스트를 다시 확인한다(등록 후 값이 바뀌는 경우 대비).
        config.guard_execution_env(worker.execution_env)
        current = self._now(now)
        slot = self.require_slot(worker.slot_id)
        if not self.verification_is_fresh(slot, now=current):
            raise StateTransitionError(
                "worker's slot is not active/verified: %s" % worker.slot_id,
                worker_id=worker_id, slot_id=worker.slot_id, slot_state=slot.state,
            )
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE workers SET state='active', last_seen=?, updated_at=? WHERE worker_id=?",
                (current, db.utc_iso(current), worker_id),
            )
            db.log_event(self.conn, "worker.activated", worker_id, {"slot_id": worker.slot_id})
        return self.require_worker(worker_id)

    def touch_worker(self, worker_id: str, now: Optional[float] = None) -> Worker:
        current = self._now(now)
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE workers SET last_seen=?, updated_at=? WHERE worker_id=?",
                (current, db.utc_iso(current), worker_id),
            )
        return self.require_worker(worker_id)

    def list_workers(self, slot_id: Optional[str] = None, state: Optional[str] = None) -> List[Worker]:
        if slot_id:
            rows = self.conn.execute(
                "SELECT * FROM workers WHERE slot_id=? ORDER BY worker_id", (slot_id,)
            ).fetchall()
        else:
            rows = self.conn.execute("SELECT * FROM workers ORDER BY worker_id").fetchall()
        out = [
            Worker(
                worker_id=r["worker_id"], slot_id=r["slot_id"], execution_env=r["execution_env"],
                concurrency=int(r["concurrency"]), state=r["state"],
                parent_account=r["parent_account"], last_seen=r["last_seen"],
            )
            for r in rows
        ]
        return [w for w in out if not state or w.state == state]

    def verification_attempts(self, slot_id: str, limit: int = 20) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT attempt_id, ok, provider, evidence_json, error, created_at "
            "FROM verification_attempts WHERE slot_id=? ORDER BY attempt_id DESC LIMIT ?",
            (slot_id, max(1, min(100, int(limit)))),
        ).fetchall()
        return [
            {
                "attempt_id": r["attempt_id"], "ok": bool(r["ok"]), "provider": r["provider"],
                "evidence": json.loads(r["evidence_json"] or "{}"), "error": r["error"],
                "created_at": r["created_at"],
            }
            for r in rows
        ]
