"""JH-HQ V3.0 — job lease 와 idempotency (SQLite).

같은 업무가 두 워커·두 재시도에서 동시에 실행되면 결과물·결재·비용이 중복된다.
두 겹으로 막는다.

1) job lease
   `job_key` 하나에 활성 lease 는 하나뿐이다(부분 유니크 인덱스).
   lease 는 TTL 이 지나면 만료되고, 회수(`reclaim_stale`) 후 다른 워커가 가져간다.
   heartbeat 로 TTL 을 연장하며, 완료된 lease 는 다시 잡을 수 없다.

2) idempotency key
   `idem_key` + 요청 지문(fingerprint)으로 중복 실행을 판정한다.
       - 같은 키·같은 지문·완료 → 저장된 결과를 그대로 돌려준다(duplicate)
       - 같은 키·다른 지문 → 충돌(409 성격, `idempotency_conflict`)
       - 같은 키·진행 중 → 중복 실행 거부(`in_flight`)
       - 같은 키·실패 → 재시도 허용(새 실행)
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from . import db

MAX_RESULT_BYTES = 16_000


class LeaseError(Exception):
    code = "lease_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class LeaseNotFound(LeaseError):
    code = "lease_not_found"


class LeaseHeld(LeaseError):
    code = "lease_held"


class LeaseExpired(LeaseError):
    code = "lease_expired"


class LeaseClosed(LeaseError):
    code = "lease_closed"


class JobAlreadyCompleted(LeaseError):
    code = "job_already_completed"


class AttemptsExhausted(LeaseError):
    code = "attempts_exhausted"


class IdempotencyConflict(LeaseError):
    code = "idempotency_conflict"


@dataclass(frozen=True)
class Lease:
    lease_id: str
    job_key: str
    worker_id: str
    status: str
    attempts: int
    ttl_seconds: float
    acquired_at: float
    heartbeat_at: float
    expires_at: float
    ended_at: Optional[float]
    last_error: Optional[str]

    @property
    def is_active(self) -> bool:
        return self.status == "active"


@dataclass(frozen=True)
class IdempotencyClaim:
    state: str  # new | in_flight | duplicate
    idem_key: str
    fingerprint: str
    result: Optional[Dict[str, Any]] = None
    lease_id: Optional[str] = None


def _pack_result(result: Any) -> str:
    raw = json.dumps(result, ensure_ascii=False, sort_keys=True, default=str)
    if len(raw.encode("utf-8")) <= MAX_RESULT_BYTES:
        return raw
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return json.dumps(
        {"truncated": True, "sha256": digest, "bytes": len(raw.encode("utf-8"))},
        ensure_ascii=False, sort_keys=True,
    )


def _row_to_lease(row: sqlite3.Row) -> Lease:
    return Lease(
        lease_id=row["lease_id"], job_key=row["job_key"], worker_id=row["worker_id"],
        status=row["status"], attempts=int(row["attempts"]),
        ttl_seconds=float(row["ttl_seconds"]),
        acquired_at=float(row["acquired_at"]), heartbeat_at=float(row["heartbeat_at"]),
        expires_at=float(row["expires_at"]), ended_at=row["ended_at"],
        last_error=row["last_error"],
    )


class LeaseManager:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    # ── 조회 ─────────────────────────────────────────────────
    def get(self, lease_id: str) -> Optional[Lease]:
        row = self.conn.execute(
            "SELECT * FROM leases WHERE lease_id=?", (str(lease_id),)
        ).fetchone()
        return _row_to_lease(row) if row else None

    def require(self, lease_id: str) -> Lease:
        lease = self.get(lease_id)
        if lease is None:
            raise LeaseNotFound("unknown lease: %s" % lease_id, lease_id=lease_id)
        return lease

    def active(self, job_key: str) -> Optional[Lease]:
        row = self.conn.execute(
            "SELECT * FROM leases WHERE job_key=? AND status='active' "
            "ORDER BY acquired_at DESC LIMIT 1",
            (str(job_key),),
        ).fetchone()
        return _row_to_lease(row) if row else None

    def history(self, job_key: str) -> List[Lease]:
        rows = self.conn.execute(
            "SELECT * FROM leases WHERE job_key=? ORDER BY acquired_at, attempts", (str(job_key),)
        ).fetchall()
        return [_row_to_lease(r) for r in rows]

    # ── 획득·연장·종료 ───────────────────────────────────────
    def acquire(
        self,
        job_key: str,
        worker_id: str,
        ttl_seconds: float = 60.0,
        now: Optional[float] = None,
        max_attempts: int = 5,
    ) -> Lease:
        job_key = str(job_key or "").strip()
        worker_id = str(worker_id or "").strip()
        if not job_key or not worker_id:
            raise LeaseError("job_key and worker_id are required")
        if len(job_key) > 200 or len(worker_id) > 80:
            raise LeaseError("job_key/worker_id too long")
        ttl = float(ttl_seconds)
        if ttl <= 0:
            raise LeaseError("ttl_seconds must be > 0")
        current = db.now_ts() if now is None else float(now)

        with db.transaction(self.conn):
            completed = self.conn.execute(
                "SELECT lease_id FROM leases WHERE job_key=? AND status='completed' LIMIT 1",
                (job_key,),
            ).fetchone()
            if completed is not None:
                raise JobAlreadyCompleted(
                    "job already completed under lease %s" % completed["lease_id"],
                    job_key=job_key, lease_id=completed["lease_id"],
                )
            stale = self.conn.execute(
                "SELECT lease_id FROM leases WHERE job_key=? AND status='active' AND expires_at<=?",
                (job_key, current),
            ).fetchall()
            for row in stale:
                self.conn.execute(
                    "UPDATE leases SET status='expired', ended_at=? WHERE lease_id=?",
                    (current, row["lease_id"]),
                )
                db.log_event(
                    self.conn, "lease.expired", row["lease_id"],
                    {"job_key": job_key, "reason": "ttl_elapsed_on_acquire"},
                    actor="lease",
                )
            attempts = int(
                self.conn.execute(
                    "SELECT COUNT(*) AS n FROM leases WHERE job_key=?", (job_key,)
                ).fetchone()["n"]
            ) + 1
            if attempts > int(max_attempts):
                raise AttemptsExhausted(
                    "max attempts exceeded for job: %s" % job_key,
                    job_key=job_key, attempts=attempts - 1, max_attempts=int(max_attempts),
                )
            lease_id = "ls_" + uuid.uuid4().hex
            expires = current + ttl
            try:
                self.conn.execute(
                    "INSERT INTO leases(lease_id, job_key, worker_id, status, attempts, "
                    "ttl_seconds, acquired_at, heartbeat_at, expires_at) "
                    "VALUES (?,?,?,'active',?,?,?,?,?)",
                    (lease_id, job_key, worker_id, attempts, ttl, current, current, expires),
                )
            except sqlite3.IntegrityError:
                holder = self.conn.execute(
                    "SELECT * FROM leases WHERE job_key=? AND status='active'", (job_key,)
                ).fetchone()
                raise LeaseHeld(
                    "job is already leased",
                    job_key=job_key,
                    holder=None if holder is None else {
                        "lease_id": holder["lease_id"], "worker_id": holder["worker_id"],
                        "expires_at": holder["expires_at"],
                    },
                )
            db.log_event(
                self.conn, "lease.acquired", lease_id,
                {"job_key": job_key, "worker_id": worker_id, "attempts": attempts,
                 "expires_at": expires},
                actor="lease",
            )
        lease = self.get(lease_id)
        assert lease is not None
        return lease

    def heartbeat(
        self,
        lease_id: str,
        extend_seconds: Optional[float] = None,
        now: Optional[float] = None,
    ) -> Lease:
        current = db.now_ts() if now is None else float(now)
        expired = False
        with db.transaction(self.conn):
            lease = self.require(lease_id)
            if lease.status != "active":
                raise LeaseClosed(
                    "lease is not active: %s" % lease.status, lease_id=lease_id, status=lease.status
                )
            if lease.expires_at <= current:
                self.conn.execute(
                    "UPDATE leases SET status='expired', ended_at=? WHERE lease_id=?",
                    (current, lease_id),
                )
                db.log_event(
                    self.conn, "lease.expired", lease_id,
                    {"job_key": lease.job_key, "reason": "heartbeat_after_expiry"}, actor="lease",
                )
                expired = True
            else:
                extension = lease.ttl_seconds if extend_seconds is None else float(extend_seconds)
                if extension <= 0:
                    raise LeaseError("extend_seconds must be > 0")
                expires = current + extension
                self.conn.execute(
                    "UPDATE leases SET heartbeat_at=?, expires_at=?, ttl_seconds=? WHERE lease_id=?",
                    (current, expires, extension, lease_id),
                )
                db.log_event(
                    self.conn, "lease.heartbeat", lease_id, {"expires_at": expires}, actor="lease"
                )
        if expired:
            raise LeaseExpired("lease expired before heartbeat", lease_id=lease_id)
        updated = self.get(lease_id)
        assert updated is not None
        return updated

    def complete(self, lease_id: str, now: Optional[float] = None, *,
                 join_transaction: bool = False) -> Lease:
        current = db.now_ts() if now is None else float(now)
        with db.transaction(self.conn, join_existing=join_transaction):
            lease = self.require(lease_id)
            if lease.status == "completed":
                return lease  # 멱등
            if lease.status != "active":
                raise LeaseClosed(
                    "cannot complete lease in state %s" % lease.status,
                    lease_id=lease_id, status=lease.status,
                )
            self.conn.execute(
                "UPDATE leases SET status='completed', ended_at=? WHERE lease_id=?",
                (current, lease_id),
            )
            db.log_event(
                self.conn, "lease.completed", lease_id, {"job_key": lease.job_key}, actor="lease"
            )
        updated = self.get(lease_id)
        assert updated is not None
        return updated

    def fail(
        self, lease_id: str, error: str = "", now: Optional[float] = None
    ) -> Lease:
        current = db.now_ts() if now is None else float(now)
        with db.transaction(self.conn):
            lease = self.require(lease_id)
            if lease.status == "failed":
                return lease
            if lease.status != "active":
                raise LeaseClosed(
                    "cannot fail lease in state %s" % lease.status,
                    lease_id=lease_id, status=lease.status,
                )
            self.conn.execute(
                "UPDATE leases SET status='failed', ended_at=?, last_error=? WHERE lease_id=?",
                (current, str(error)[:300] or None, lease_id),
            )
            db.log_event(
                self.conn, "lease.failed", lease_id,
                {"job_key": lease.job_key, "error": str(error)[:300]}, actor="lease",
            )
        updated = self.get(lease_id)
        assert updated is not None
        return updated

    def reclaim_stale(self, now: Optional[float] = None) -> List[Lease]:
        """TTL 지난 활성 lease 를 회수한다. 회수된 lease 목록을 돌려준다."""
        current = db.now_ts() if now is None else float(now)
        reclaimed: List[Lease] = []
        with db.transaction(self.conn):
            rows = self.conn.execute(
                "SELECT * FROM leases WHERE status='active' AND expires_at<=?", (current,)
            ).fetchall()
            for row in rows:
                self.conn.execute(
                    "UPDATE leases SET status='expired', ended_at=? WHERE lease_id=?",
                    (current, row["lease_id"]),
                )
                db.log_event(
                    self.conn, "lease.reclaimed", row["lease_id"],
                    {"job_key": row["job_key"], "worker_id": row["worker_id"]},
                    actor="lease_sweeper",
                )
                reclaimed.append(_row_to_lease(row))
        return reclaimed

    # ── idempotency ─────────────────────────────────────────
    def begin_idempotent(
        self,
        idem_key: str,
        fingerprint: str,
        now: Optional[float] = None,
        lease_id: Optional[str] = None,
    ) -> IdempotencyClaim:
        idem_key = str(idem_key or "").strip()
        fingerprint = str(fingerprint or "").strip()
        if not idem_key or not fingerprint:
            raise LeaseError("idem_key and fingerprint are required")
        if len(idem_key) > 200:
            raise LeaseError("idem_key too long")
        current = db.utc_iso()
        with db.transaction(self.conn):
            row = self.conn.execute(
                "SELECT * FROM idempotency_keys WHERE idem_key=?", (idem_key,)
            ).fetchone()
            if row is None:
                self.conn.execute(
                    "INSERT INTO idempotency_keys(idem_key, fingerprint, status, attempts, "
                    "lease_id, created_at, updated_at) VALUES (?,?,'in_progress',1,?,?,?)",
                    (idem_key, fingerprint, lease_id, current, current),
                )
                db.log_event(
                    self.conn, "idempotency.new", idem_key,
                    {"fingerprint": fingerprint}, actor="lease",
                )
                return IdempotencyClaim("new", idem_key, fingerprint, lease_id=lease_id)
            if row["fingerprint"] != fingerprint:
                raise IdempotencyConflict(
                    "idempotency key bound to a different request",
                    idem_key=idem_key, status=row["status"],
                )
            if row["status"] == "done":
                result = json.loads(row["result_json"]) if row["result_json"] else None
                return IdempotencyClaim(
                    "duplicate", idem_key, fingerprint, result=result,
                    lease_id=row["lease_id"],
                )
            if row["status"] == "in_progress":
                return IdempotencyClaim(
                    "in_flight", idem_key, fingerprint, lease_id=row["lease_id"]
                )
            # failed → 재시도 허용
            self.conn.execute(
                "UPDATE idempotency_keys SET status='in_progress', attempts=attempts+1, "
                "lease_id=?, error=NULL, updated_at=? WHERE idem_key=?",
                (lease_id, current, idem_key),
            )
            db.log_event(
                self.conn, "idempotency.retry", idem_key,
                {"previous_status": row["status"]}, actor="lease",
            )
            return IdempotencyClaim("new", idem_key, fingerprint, lease_id=lease_id)

    def finish_idempotent(
        self, idem_key: str, fingerprint: str, result: Any, now: Optional[float] = None,
        *, join_transaction: bool = False
    ) -> None:
        current = db.utc_iso()
        with db.transaction(self.conn, join_existing=join_transaction):
            row = self.conn.execute(
                "SELECT fingerprint FROM idempotency_keys WHERE idem_key=?", (str(idem_key),)
            ).fetchone()
            if row is None:
                raise LeaseError("unknown idem_key: %s" % idem_key)
            if row["fingerprint"] != str(fingerprint):
                raise IdempotencyConflict(
                    "idempotency key bound to a different request", idem_key=idem_key
                )
            self.conn.execute(
                "UPDATE idempotency_keys SET status='done', result_json=?, error=NULL, "
                "updated_at=? WHERE idem_key=?",
                (_pack_result(result), current, str(idem_key)),
            )
            db.log_event(self.conn, "idempotency.done", idem_key, {}, actor="lease")

    def fail_idempotent(
        self, idem_key: str, error: str = "", now: Optional[float] = None
    ) -> None:
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE idempotency_keys SET status='failed', error=?, updated_at=? "
                "WHERE idem_key=?",
                (str(error)[:300] or None, db.utc_iso(), str(idem_key)),
            )
            db.log_event(
                self.conn, "idempotency.failed", idem_key, {"error": str(error)[:300]},
                actor="lease",
            )

    def idempotency_record(self, idem_key: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM idempotency_keys WHERE idem_key=?", (str(idem_key),)
        ).fetchone()
        if row is None:
            return None
        return {
            "idem_key": row["idem_key"], "fingerprint": row["fingerprint"],
            "status": row["status"], "attempts": int(row["attempts"]),
            "lease_id": row["lease_id"],
            "result": json.loads(row["result_json"]) if row["result_json"] else None,
            "error": row["error"],
        }
