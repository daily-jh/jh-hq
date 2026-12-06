"""JH-HQ V6 S1-3 (claude.be) — V6 업무 저장소·상태 전이 검증기 초안.

상태: draft_not_active.
  · `db.connect()`·`http_api`·워커에서 부르지 않는다. 테이블은 `ensure_v6_schema()`를 직접 호출할 때만 생긴다.
  · 기존 V3 테이블은 읽지도 바꾸지도 않는다(추가 전용). 운영 배포는 G5 와 피클1 배포 승인 이후.

계약 원본: docs/v6/contract-v6.json (정책 JHQ-OPS-V6 v1.0 01-role-routing A3).
지키는 규칙
  · 전이표에 없는 전이 거부, 목표 상태의 필수 증거 필드가 비면 거부(fail closed)
  · 정책 버전이 활성 정책과 다르면 전이 거부(A02)
  · 수신(ACK)·착수(RUNNING)는 배정된 계정만, 역할도 배정 역할과 같아야 함
  · RUNNING 진입 시 단조 증가 fencing_token 발급. 이후 전이는 같은 토큰을 내야 함(늦게 깨어난 이전 수행자 차단)
  · 검수자는 실행 계정과 달라야 함(자기검수 금지), COMPLETED 는 검수 승인(approved)일 때만
  · 같은 idempotency_key 재전송은 같은 내용이면 기존 업무 반환, 다르면 충돌
  · 낙관적 버전(version)으로 동시 수정 충돌 차단
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional

from . import db

CONTRACT_PATH = Path(__file__).resolve().parents[2] / "docs" / "v6" / "contract-v6.json"
COORDINATOR = "pickle1"

V6_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS v6_tasks (
    task_id              TEXT PRIMARY KEY,
    parent_task_id       TEXT,
    requester            TEXT NOT NULL,
    assigned_account     TEXT NOT NULL,
    assigned_role        TEXT NOT NULL,
    executing_account    TEXT,
    executing_role       TEXT,
    policy_version       TEXT NOT NULL,
    role_profile_version TEXT NOT NULL,
    status               TEXT NOT NULL,
    legacy_status        TEXT,
    evidence_status      TEXT NOT NULL DEFAULT 'unknown',
    priority             TEXT NOT NULL DEFAULT 'normal',
    dependency_ids_json  TEXT NOT NULL DEFAULT '[]',
    waiting_for          TEXT,
    wait_reason          TEXT,
    data_scope_json      TEXT NOT NULL DEFAULT '[]',
    artifact_refs_json   TEXT NOT NULL DEFAULT '[]',
    evidence_refs_json   TEXT NOT NULL DEFAULT '[]',
    review_status        TEXT,
    reviewer             TEXT,
    cost_status          TEXT NOT NULL DEFAULT 'unknown',
    error_code           TEXT,
    idempotency_key      TEXT,
    payload_hash         TEXT,
    fencing_token        INTEGER NOT NULL DEFAULT 0,
    lease_until          TEXT,
    acknowledged_at      TEXT,
    started_at           TEXT,
    last_seen_at         TEXT,
    completed_at         TEXT,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL,
    version              INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_v6_tasks_idem ON v6_tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_v6_tasks_parent ON v6_tasks(parent_task_id);

CREATE TABLE IF NOT EXISTS v6_task_transitions (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id       TEXT NOT NULL,
    from_status   TEXT,
    to_status     TEXT NOT NULL,
    actor         TEXT NOT NULL,
    fencing_token INTEGER NOT NULL DEFAULT 0,
    payload_json  TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL,
    FOREIGN KEY (task_id) REFERENCES v6_tasks(task_id)
);
"""

LIST_FIELDS = ("dependency_ids", "data_scope", "artifact_refs", "evidence_refs")
SCALAR_UPDATABLE = ("executing_account", "executing_role", "waiting_for", "wait_reason", "review_status", "reviewer",
                    "cost_status", "error_code", "lease_until", "acknowledged_at", "started_at", "last_seen_at",
                    "completed_at", "priority")


class V6TaskError(Exception):
    code = "v6_task_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class InvalidTask(V6TaskError):
    code = "invalid_task"


class InvalidTransition(V6TaskError):
    code = "invalid_transition"


class MissingEvidence(V6TaskError):
    code = "missing_evidence"


class PolicyMismatch(V6TaskError):
    code = "policy_mismatch"


class Forbidden(V6TaskError):
    code = "forbidden"


class StaleFencingToken(V6TaskError):
    code = "stale_fencing_token"


class VersionConflict(V6TaskError):
    code = "version_conflict"


class IdempotencyConflict(V6TaskError):
    code = "idempotency_conflict"


class TaskNotFound(V6TaskError):
    code = "task_not_found"


def load_contract(path: Optional[Path] = None) -> Dict[str, Any]:
    return json.loads(Path(path or CONTRACT_PATH).read_text(encoding="utf-8"))


def ensure_v6_schema(conn) -> None:
    """V6 테이블만 만든다(멱등). 기존 V3 스키마에 손대지 않는다."""
    conn.executescript(V6_SCHEMA_SQL)


def _hash(payload: Mapping[str, Any]) -> str:
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def _filled(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, (list, tuple, dict, str)):
        return len(value) > 0
    return True


def _row(row) -> Dict[str, Any]:
    out = dict(row)
    for f in LIST_FIELDS:
        out[f] = json.loads(out.pop(f + "_json") or "[]")
    out.pop("payload_hash", None)
    return out


class V6TaskStore:
    def __init__(self, conn, roles: Mapping[str, str], active_policy_version: str,
                 contract: Optional[Dict[str, Any]] = None, owner: str = "jihun"):
        """roles: {role_id: parent_account} — 실제 roster.json 에서 만든 표."""
        self.conn = conn
        self.roles = dict(roles)
        self.active_policy_version = str(active_policy_version or "")
        self.contract = contract or load_contract()
        self.owner = owner
        st = self.contract["states"]
        self.states = set(st["main"]) | set(st["exception"])
        self.transitions = {k: set(v) for k, v in st["transitions"].items()}
        self.evidence = st["evidence_required"]
        self.required = self.contract["task_fields"]["required"]
        ensure_v6_schema(conn)

    # ── 조회 ─────────────────────────────────────────────
    def get(self, task_id: str) -> Dict[str, Any]:
        row = self.conn.execute("SELECT * FROM v6_tasks WHERE task_id=?", (str(task_id),)).fetchone()
        if row is None:
            raise TaskNotFound("no such task: %s" % task_id, task_id=task_id)
        return _row(row)

    def history(self, task_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT from_status, to_status, actor, fencing_token, payload_json FROM v6_task_transitions "
            "WHERE task_id=? ORDER BY seq", (str(task_id),)).fetchall()
        return [dict(r) for r in rows]

    def children(self, parent_task_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM v6_tasks WHERE parent_task_id=? ORDER BY created_at, task_id",
                                 (str(parent_task_id),)).fetchall()
        return [_row(r) for r in rows]

    # ── 생성 ─────────────────────────────────────────────
    def create(self, task: Mapping[str, Any], actor: str, now: Optional[float] = None) -> Dict[str, Any]:
        t = dict(task)
        t.setdefault("status", "QUEUED")
        t.setdefault("priority", "normal")
        missing = [f for f in self.required if f != "created_at" and not _filled(t.get(f))]  # created_at 은 저장소가 기록
        if missing:
            raise InvalidTask("required fields missing", missing=missing)
        if t["policy_version"] != self.active_policy_version:
            raise PolicyMismatch("task policy_version differs from active policy",
                                 task=t["policy_version"], active=self.active_policy_version)
        role, account = t["assigned_role"], t["assigned_account"]
        if self.roles.get(role) != account:
            raise InvalidTask("assigned_role does not belong to assigned_account", role=role, account=account)
        if t["status"] not in ("QUEUED", "WAITING", "WAITING_FOR_EXECUTION"):
            raise InvalidTransition("new task must start QUEUED or WAITING*", status=t["status"])
        self._require_evidence(t["status"], t)
        if t.get("parent_task_id"):
            self.get(t["parent_task_id"])  # 부모가 실재해야 한다
        for dep in t.get("dependency_ids") or []:
            self.get(dep)
        idem = t.get("idempotency_key")
        payload_hash = _hash({k: v for k, v in t.items() if k != "idempotency_key"}) if idem else None
        stamp = db.utc_iso(now)
        with db.transaction(self.conn):
            if idem:
                prev = self.conn.execute("SELECT task_id, payload_hash FROM v6_tasks WHERE idempotency_key=?",
                                         (idem,)).fetchone()
                if prev is not None:
                    if prev["payload_hash"] != payload_hash:
                        raise IdempotencyConflict("same idempotency_key with different payload", key=idem)
                    return self.get(prev["task_id"])
            if self.conn.execute("SELECT 1 FROM v6_tasks WHERE task_id=?", (str(t["task_id"]),)).fetchone():
                raise InvalidTask("task_id already exists", task_id=t["task_id"])
            self.conn.execute(
                "INSERT INTO v6_tasks(task_id, parent_task_id, requester, assigned_account, assigned_role, "
                "policy_version, role_profile_version, status, legacy_status, evidence_status, priority, "
                "dependency_ids_json, waiting_for, wait_reason, data_scope_json, artifact_refs_json, "
                "evidence_refs_json, cost_status, idempotency_key, payload_hash, created_at, updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (str(t["task_id"]), t.get("parent_task_id"), t["requester"], account, role,
                 t["policy_version"], t["role_profile_version"], t["status"], t.get("legacy_status"),
                 t.get("evidence_status", "unknown"), t["priority"],
                 json.dumps(t.get("dependency_ids") or []), t.get("waiting_for"), t.get("wait_reason"),
                 json.dumps(t.get("data_scope") or []), json.dumps(t.get("artifact_refs") or []),
                 json.dumps(t.get("evidence_refs") or []), t.get("cost_status", "unknown"),
                 idem, payload_hash, stamp, stamp))
            self._log(t["task_id"], None, t["status"], actor, 0, {"assigned_role": role}, stamp)
        return self.get(t["task_id"])

    # ── 전이 ─────────────────────────────────────────────
    def _execution_history_exists(self, task):
        """Any retained intent/lease/result is a barrier to automatic replay.

        V6 is additive; deployments without fixture tables still check the
        existing V3 job/idempotency ledgers if present. Absence is not proof
        of an external non-send; this is a local safety barrier only.
        """
        tables={r[0] for r in self.conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}
        checks=(
            ("v6_handoff_receipts","task_id",task["task_id"]),
            ("fixture_handoff_worker_links","task_id",task["task_id"]),
            ("fixture_worker_usage","task_id",task["task_id"]),
            ("v6_handoff_outbox","task_id",task["task_id"]),
            ("leases","job_key",task["task_id"]),
            ("idempotency_keys","idem_key",task.get("idempotency_key")),
        )
        for table,column,key in checks:
            if table in tables and key is not None and self.conn.execute(
                    f"SELECT 1 FROM {table} WHERE {column}=? LIMIT 1",(key,)).fetchone():
                return True
        return False

    def transition(self, task_id: str, to_status: str, actor: str, fields: Optional[Mapping[str, Any]] = None,
                   expected_version: Optional[int] = None, fencing_token: Optional[int] = None,
                   now: Optional[float] = None, *, join_transaction: bool = False) -> Dict[str, Any]:
        fields = dict(fields or {})
        stamp = db.utc_iso(now)
        with db.transaction(self.conn, join_existing=join_transaction):
            cur = self.get(task_id)
            frm = cur["status"]
            if to_status not in self.states:
                raise InvalidTransition("unknown status", to=to_status)
            if to_status not in self.transitions.get(frm, set()):
                raise InvalidTransition("transition not allowed", frm=frm, to=to_status)
            if to_status in ("QUEUED","ACKNOWLEDGED","RUNNING","HANDOFF") and self._execution_history_exists(cur):
                raise InvalidTransition("prior execution history requires reconciliation; no replay or reassignment",
                                        frm=frm,to=to_status)
            if cur["policy_version"] != self.active_policy_version:
                raise PolicyMismatch("task policy_version differs from active policy",
                                     task=cur["policy_version"], active=self.active_policy_version)
            if expected_version is not None and int(expected_version) != cur["version"]:
                raise VersionConflict("task changed", expected=expected_version, actual=cur["version"])
            if cur["fencing_token"] and frm == "RUNNING" and fencing_token != cur["fencing_token"]:
                raise StaleFencingToken("fencing token mismatch", given=fencing_token, current=cur["fencing_token"])

            nxt = dict(cur)
            for k in SCALAR_UPDATABLE:
                if k in fields:
                    nxt[k] = fields[k]
            for k in LIST_FIELDS:
                if k in fields:
                    nxt[k] = list(fields[k] or [])
            if "assigned_account" in fields or "assigned_role" in fields:
                if frm != "HANDOFF":
                    raise Forbidden("reassignment only from HANDOFF")
                nxt["assigned_account"] = fields.get("assigned_account", cur["assigned_account"])
                nxt["assigned_role"] = fields.get("assigned_role", cur["assigned_role"])
                if self.roles.get(nxt["assigned_role"]) != nxt["assigned_account"]:
                    raise InvalidTask("assigned_role does not belong to assigned_account")
                nxt["executing_account"] = None
                nxt["executing_role"] = None
                nxt["acknowledged_at"] = None  # 새 담당자가 직접 수신해야 한다
                nxt["started_at"] = None

            self._authorize(actor, frm, to_status, cur, nxt)
            if to_status == "ACKNOWLEDGED":
                nxt.setdefault("acknowledged_at", None)
                nxt["acknowledged_at"] = nxt.get("acknowledged_at") or stamp
                nxt["executing_account"] = nxt.get("executing_account") or actor
                if nxt["executing_account"] != nxt["assigned_account"]:
                    raise Forbidden("executing_account must be the assigned account")
            if to_status == "RUNNING":
                if not cur.get("acknowledged_at") and not nxt.get("acknowledged_at"):
                    raise MissingEvidence("RUNNING requires a prior acknowledgement", missing=["acknowledged_at"])
                if nxt.get("executing_role") and nxt["executing_role"] != nxt["assigned_role"]:
                    raise Forbidden("executing_role must equal assigned_role")
                nxt["started_at"] = nxt.get("started_at") or stamp
                nxt["fencing_token"] = cur["fencing_token"] + 1
            if to_status in ("REVIEW", "COMPLETED") and nxt.get("reviewer") and nxt["reviewer"] == nxt.get("executing_account"):
                raise Forbidden("self review is not allowed", reviewer=nxt["reviewer"])
            if to_status == "COMPLETED":
                if nxt.get("review_status") != "approved":
                    raise MissingEvidence("COMPLETED requires review_status=approved")
                nxt["completed_at"] = nxt.get("completed_at") or stamp
                nxt["evidence_status"] = "verified"
            if to_status not in ("WAITING", "WAITING_FOR_EXECUTION", "HANDOFF"):
                if frm in ("WAITING", "WAITING_FOR_EXECUTION", "HANDOFF") and "waiting_for" not in fields:
                    nxt["waiting_for"] = None
                    nxt["wait_reason"] = None
            self._require_evidence(to_status, nxt)
            nxt["status"] = to_status
            nxt["last_seen_at"] = stamp
            self.conn.execute(
                "UPDATE v6_tasks SET status=?, assigned_account=?, assigned_role=?, executing_account=?, "
                "executing_role=?, evidence_status=?, priority=?, dependency_ids_json=?, waiting_for=?, wait_reason=?, "
                "data_scope_json=?, artifact_refs_json=?, evidence_refs_json=?, review_status=?, reviewer=?, "
                "cost_status=?, error_code=?, fencing_token=?, lease_until=?, acknowledged_at=?, started_at=?, "
                "last_seen_at=?, completed_at=?, updated_at=?, version=version+1 WHERE task_id=? AND version=?",
                (to_status, nxt["assigned_account"], nxt["assigned_role"], nxt.get("executing_account"),
                 nxt.get("executing_role"), nxt.get("evidence_status") or "unknown", nxt["priority"],
                 json.dumps(nxt["dependency_ids"]), nxt.get("waiting_for"), nxt.get("wait_reason"),
                 json.dumps(nxt["data_scope"]), json.dumps(nxt["artifact_refs"]), json.dumps(nxt["evidence_refs"]),
                 nxt.get("review_status"), nxt.get("reviewer"), nxt.get("cost_status") or "unknown",
                 nxt.get("error_code"), nxt["fencing_token"], nxt.get("lease_until"), nxt.get("acknowledged_at"),
                 nxt.get("started_at"), stamp, nxt.get("completed_at"), stamp, cur["task_id"], cur["version"]))
            self._log(cur["task_id"], frm, to_status, actor, nxt["fencing_token"],
                      {k: fields[k] for k in sorted(fields)}, stamp)
        return self.get(task_id)

    # ── 레거시 호환 ──────────────────────────────────────
    def import_legacy(self, legacy: Mapping[str, Any], role_id: str, actor: str, profile_version: str,
                      now: Optional[float] = None) -> Dict[str, Any]:
        """:8787 업무(id/title/assignee/status)를 V6 로 들여온다. doing 을 RUNNING 으로 올리지 않는다."""
        lst = str(legacy.get("status") or "")
        rule = self.contract["legacy"]["import"].get(lst)
        if rule is None:
            raise InvalidTask("unknown legacy status", status=lst)
        account = self.roles.get(role_id)
        if account is None:
            raise InvalidTask("unknown role", role_id=role_id)
        task = {
            "task_id": "legacy-%s" % legacy["id"], "requester": "unknown", "assigned_account": account,
            "assigned_role": role_id, "policy_version": self.active_policy_version,
            "role_profile_version": profile_version, "status": "QUEUED", "priority": legacy.get("priority") or "normal",
            "legacy_status": lst, "evidence_status": rule["evidence_status"],
            "idempotency_key": "legacy-import:%s" % legacy["id"],
        }
        created = self.create(task, actor, now=now)
        if rule["status"] == "COMPLETED" and created["status"] != "COMPLETED":
            # 기존 완료 기록 보존: 검수 증거 없이 COMPLETED 로 두되 evidence_status=legacy_unverified 유지
            self.conn.execute("UPDATE v6_tasks SET status='COMPLETED', version=version+1 WHERE task_id=?",
                              (created["task_id"],))
            self._log(created["task_id"], "QUEUED", "COMPLETED", actor, 0, {"legacy_import": True}, db.utc_iso(now))
            created = self.get(created["task_id"])
        return created

    def legacy_projection(self, task: Mapping[str, Any]) -> str:
        if task.get("evidence_status") == "legacy_unverified" and task.get("legacy_status"):
            return task["legacy_status"]
        return self.contract["legacy"]["projection"][task["status"]]

    # ── 내부 ─────────────────────────────────────────────
    def _require_evidence(self, status: str, task: Mapping[str, Any]) -> None:
        need = self.evidence.get(status, [])
        missing = [f for f in need if f != "fencing_token" and not _filled(task.get(f))]
        if missing:
            raise MissingEvidence("evidence required for %s" % status, missing=missing)

    def _authorize(self, actor: str, frm: str, to: str, cur: Mapping[str, Any], nxt: Mapping[str, Any]) -> None:
        if to in ("ACKNOWLEDGED", "RUNNING") and actor != nxt["assigned_account"]:
            raise Forbidden("only the assigned account may acknowledge or start", actor=actor)
        if to == "REVIEW" and actor != cur.get("executing_account"):
            raise Forbidden("only the executing account may submit for review", actor=actor)
        if frm == "REVIEW" and to in ("APPROVAL", "COMPLETED"):
            reviewer = cur.get("reviewer")
            if (not reviewer or reviewer not in self.roles.values()
                    or reviewer == cur.get("executing_account")
                    or actor != reviewer or nxt.get("reviewer") != reviewer):
                raise Forbidden("only the previously assigned independent reviewer may approve", actor=actor)
        if nxt.get("review_status") == "approved" and cur.get("review_status") != "approved":
            if not (frm == "REVIEW" and to in ("APPROVAL", "COMPLETED")
                    and actor == cur.get("reviewer")) and not (
                    frm == "APPROVAL" and to == "COMPLETED" and actor == self.owner):
                raise Forbidden("review approval cannot be supplied by the executor", actor=actor)
        if to == "COMPLETED":
            if frm == "APPROVAL" and actor != self.owner:
                raise Forbidden("only the owner may complete from APPROVAL", actor=actor)
            if frm == "REVIEW" and actor != nxt.get("reviewer"):
                raise Forbidden("only the reviewer may complete", actor=actor)
        if to in ("CANCELLED", "HANDOFF") and actor not in (self.owner, COORDINATOR, cur.get("requester"),
                                                              cur.get("assigned_account")):
            raise Forbidden("cancel/handoff needs owner, coordinator, requester or assignee", actor=actor)

    def _log(self, task_id: str, frm: Optional[str], to: str, actor: str, token: int,
             payload: Mapping[str, Any], stamp: str) -> None:
        self.conn.execute(
            "INSERT INTO v6_task_transitions(task_id, from_status, to_status, actor, fencing_token, payload_json, "
            "created_at) VALUES (?,?,?,?,?,?,?)",
            (str(task_id), frm, to, str(actor)[:60], int(token),
             json.dumps(db.redact(dict(payload)), ensure_ascii=False, sort_keys=True), stamp))
        db.log_event(self.conn, "v6.task.%s" % to.lower(), str(task_id), {"from": frm, "to": to}, actor=actor,
                     created_at=stamp)


def roles_from_roster(roster: Mapping[str, Any]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for account in roster.get("accounts") or []:
        for role in account.get("roles") or []:
            out[role["id"]] = account["id"]
    return out
