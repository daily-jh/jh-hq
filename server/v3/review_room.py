"""JH-HQ V3.0 — 보고·검수 전용 방(`review`) 서버 ACL · 영속 저장 · 검수 계약.

비서실 `lounge` #223·#226 의 `#30`(review 보고·검수 전용 채팅방 서버 ACL/정식 채널)과
`#27`(직급·보고·검수 계약)을 서버 쪽 계약으로 옮긴 모듈이다.

방 권한 (누가 읽고 쓸 수 있는가)
    · 대표(`jihun`, owner 역할 키) — 항상 허용.
    · **활동 중(`active`)으로 확인된 직원의 개인 역할 키** — 허용.
    · legacy 공용키 — 403 `legacy_shared_key_forbidden`. 공용키 하나로 여러 사람 이름의
      보고·검수를 남길 수 있으면 그 기록은 '누가 썼는지'의 증거가 될 수 없다.
    · 익명(키 없음) — 401. `candidate`/`offline`/`suspended`/`retired` 계정 — 403 `account_not_active`.
    · 본문의 `sender`/`actor`/`reviewer`/`from` 이 인증된 사람과 다르면 403 `identity_spoof_forbidden`.
      신원은 키에서만 나오고 본문은 그것을 바꿀 수 없다.

직급과 권한의 분리 (`#223`)
    7단계 직급(대표→부장→과장→팀장→대리→사원→인턴)은 **화면·책임 표시용 메타데이터**다.
    이 모듈의 어떤 판정도 직급을 읽지 않는다 — 권한은 오직 (1) 키 종류, (2) 계정 활동 상태,
    (3) 대표 여부로만 결정된다. 따라서 인턴 직급의 활동 계정도 부장과 같은 권한을 갖고,
    부장 직급이라도 비활성 계정은 아무것도 쓸 수 없다. 직급으로 API 권한을 올릴 수 없다.

보고·검수 계약 (`#223`·`#226`·`#230`)
    · 자체 검수 금지: 검수자(`reviewer`)는 인증된 사람이고, 검수 대상의 작성자(`author`)와
      같으면 `qa_passed`/`qa_failed` 기록을 403 `self_review_forbidden` 으로 거부한다.
    · 3트랙 단계(`TRACK_STAGES`):
        light       execution → done                                            (2단계)
        standard    execution → independent_qa → dept_summary                   (3단계)
        high_risk   execution → supervisor_review → independent_qa → owner_approval → archive (5단계)
      단계는 건너뛸 수 없고, `independent_qa` 는 작성자가 아닌 사람만, `dept_summary` 이상은
      작성자가 아닌 검수자의 `qa_passed` 가 있어야만 통과한다. `owner_approval` 은 대표만.

영속·멱등
    · 모든 기록은 SQLite(`server/v3/db.py` 의 스테이징 DB)에 남고 재기동 뒤에도 보존된다.
    · `idempotency_key` 가 같은 재전송은 새 행을 만들지 않고 저장된 결과를 그대로 돌려준다
      (`idempotent: true`). 같은 키에 다른 내용을 보내면 409 `idempotency_key_conflict`.
    · 기존 `messages`(수신·열람·ACK, `receipts.py`) 테이블은 건드리지 않는다. `lounge`/`ceo`
      방의 기존 메시지와 영수증은 이 모듈이 만드는 표와 무관하게 그대로 남는다.
"""
from __future__ import annotations

import hashlib
import re
import secrets
import sqlite3
from dataclasses import dataclass
from typing import Any, Dict, List, Mapping, Optional, Tuple

from . import db

ROOM_REVIEW = "review"
ROOM_ALIASES = {ROOM_REVIEW: ROOM_REVIEW, "review-room": ROOM_REVIEW, "검수": ROOM_REVIEW}

MAX_TEXT_CHARS = 4000
MAX_NOTE_CHARS = 1000
MAX_SUBJECT_CHARS = 200
MAX_IDEM_KEY_CHARS = 200

MESSAGE_KINDS = ("report", "review", "qa", "note", "system")
QA_VERDICTS = ("qa_passed", "qa_failed")

# ── 직급 메타 (`lounge` #223 대표 지시 가안) ────────────────────────────
# 화면·책임 표시 전용. 권한 판정에는 절대 쓰지 않는다.
RANKS: Tuple[str, ...] = ("대표", "부장", "과장", "팀장", "대리", "사원", "인턴")
RANK_LEVELS: Dict[str, int] = {rank: idx + 1 for idx, rank in enumerate(RANKS)}

DEFAULT_RANK_ASSIGNMENTS: Tuple[Dict[str, str], ...] = (
    {"account_id": "jihun", "rank": "대표", "title": "대표 · 최종 결재", "dept": "3F 대표실"},
    {"account_id": "gpt", "rank": "부장", "title": "부장 · 운영총괄", "dept": "3F 운영총괄실"},
    {"account_id": "pickle1", "rank": "과장", "title": "기술혁신 과장", "dept": "2F 기술혁신실"},
    {"account_id": "pickle2", "rank": "과장", "title": "품질검수 과장 · 독립 QA", "dept": "2F QA검수실"},
    {"account_id": "gemini", "rank": "팀장", "title": "전략연구 팀장", "dept": "1F 전략연구실"},
)
RANK_NOTES: Tuple[str, ...] = (
    "직급은 화면·책임 표시용이며 API 권한을 만들지 않는다(직급으로 권한 상승 불가).",
    "Claude 는 이번 직급 계획에서 제외한다.",
    "Notion 은 직급 보유자가 아니라 자료실(기록 보관)로 둔다.",
    "공석은 실제 상급자가 대행하며, 대행은 직급 부여가 아니다.",
)

# ── 보고·검수 3트랙 (`#230` 단계 축소안) ───────────────────────────────
TRACK_STAGES: Dict[str, Tuple[str, ...]] = {
    "light": ("execution", "done"),
    "standard": ("execution", "independent_qa", "dept_summary"),
    "high_risk": ("execution", "supervisor_review", "independent_qa", "owner_approval", "archive"),
}
TRACK_LABELS: Dict[str, str] = {
    "light": "일상·경량 (2단계): 실행 → 완료 보고",
    "standard": "일반 협업·개발 (3단계): 실행 → 독립 검수 → 부장 통합 보고",
    "high_risk": "고위험·보안·비용 (5단계): 실행 → 상급자 검토 → 독립 검수 → 대표 결재 → 자료실 기록",
}
STAGE_LABELS: Dict[str, str] = {
    "execution": "실행(자체점검 포함)",
    "done": "완료 보고",
    "independent_qa": "독립 검수",
    "dept_summary": "부장 통합 보고",
    "supervisor_review": "상급자 검토",
    "owner_approval": "대표 최종 결재",
    "archive": "자료실 기록",
}
# 이 단계에 도달하려면 작성자가 아닌 검수자의 qa_passed 가 먼저 있어야 한다.
QA_GATED_STAGES = ("dept_summary", "owner_approval", "archive")
# 이 단계는 대표만 진행할 수 있다.
OWNER_ONLY_STAGES = ("owner_approval",)

# 계정 활동 상태. `active` 만 review 방을 쓸 수 있다.
ACCESS_STATES = ("active", "candidate", "offline", "suspended", "retired")

# 본문에서 인증된 신원과 달라지면 안 되는 필드.
_IDENTITY_FIELDS = ("sender", "actor", "reviewer", "from", "user", "as")

REPORT_ADVANCE_RE = re.compile(
    r"^/api/rooms/review/reports/(?P<report_id>[A-Za-z0-9][A-Za-z0-9._:-]{0,119})/advance$"
)

SCHEMA_SQL = """
-- 보고·검수방 메시지 전문 저장 (기존 messages 는 수신·열람·ACK 용도로 그대로 둔다)
CREATE TABLE IF NOT EXISTS room_messages (
    seq             INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id      TEXT NOT NULL UNIQUE,
    room            TEXT NOT NULL,
    sender          TEXT NOT NULL,
    kind            TEXT NOT NULL DEFAULT 'report',
    text            TEXT NOT NULL,
    client_ref      TEXT,
    idempotency_key TEXT,
    fingerprint     TEXT,
    created_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_room_messages_idem
    ON room_messages(room, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_room_messages_room_seq ON room_messages(room, seq);

-- 계정 활동 상태 + 직급 메타(표시용). 권한 판정은 state 만 본다.
CREATE TABLE IF NOT EXISTS account_access (
    account_id TEXT PRIMARY KEY,
    state      TEXT NOT NULL DEFAULT 'candidate',
    rank       TEXT,
    title      TEXT,
    dept       TEXT,
    note       TEXT,
    updated_at TEXT NOT NULL
);

-- 검수 판정(qa_passed / qa_failed). author 는 검수 대상 작성자, reviewer 는 인증된 검수자.
CREATE TABLE IF NOT EXISTS review_verdicts (
    verdict_id      TEXT PRIMARY KEY,
    report_id       TEXT,
    subject         TEXT NOT NULL,
    author          TEXT NOT NULL,
    reviewer        TEXT NOT NULL,
    verdict         TEXT NOT NULL,
    note            TEXT,
    idempotency_key TEXT,
    created_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_review_verdicts_idem
    ON review_verdicts(reviewer, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_review_verdicts_subject
    ON review_verdicts(subject, created_at);

CREATE TABLE IF NOT EXISTS review_reports (
    report_id  TEXT PRIMARY KEY,
    subject    TEXT NOT NULL,
    track      TEXT NOT NULL,
    author     TEXT NOT NULL,
    stage      TEXT NOT NULL,
    summary    TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_report_events (
    event_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id       TEXT NOT NULL,
    stage           TEXT NOT NULL,
    actor           TEXT NOT NULL,
    outcome         TEXT,
    note            TEXT,
    idempotency_key TEXT,
    created_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_review_report_events_idem
    ON review_report_events(report_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
"""


class ReviewError(Exception):
    """보고·검수방 계약 위반. `status`/`code` 로 HTTP 응답을 만든다(키 값은 담지 않는다)."""

    status = 400
    code = "review_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail

    def payload(self) -> Dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.detail}


class ReviewUnauthorized(ReviewError):
    status = 401
    code = "unauthorized"


class LegacySharedKeyForbidden(ReviewError):
    status = 403
    code = "legacy_shared_key_forbidden"


class IdentitySpoofForbidden(ReviewError):
    status = 403
    code = "identity_spoof_forbidden"


class AccountNotActive(ReviewError):
    status = 403
    code = "account_not_active"


class SelfReviewForbidden(ReviewError):
    status = 403
    code = "self_review_forbidden"


class OwnerOnly(ReviewError):
    status = 403
    code = "owner_only"


class ReviewForbidden(ReviewError):
    status = 403
    code = "forbidden"


class ReviewValidation(ReviewError):
    status = 422
    code = "invalid_request"


class ReviewConflict(ReviewError):
    status = 409
    code = "conflict"


class InvalidStageTransition(ReviewConflict):
    code = "invalid_stage_transition"


class QaRequired(ReviewConflict):
    code = "qa_required"


class IdempotencyConflict(ReviewConflict):
    code = "idempotency_key_conflict"


class ReviewNotFound(ReviewError):
    status = 404
    code = "not_found"


@dataclass(frozen=True)
class RoomAccess:
    """인증된 방 사용자. `actor` 는 키에서만 나온다."""

    actor: str
    role: str  # owner | agent
    credential: str  # role_key
    state: str  # active (owner 는 상태와 무관하게 active 로 표기)

    @property
    def is_owner(self) -> bool:
        return self.role == "owner"

    def as_dict(self) -> Dict[str, Any]:
        return {
            "actor": self.actor,
            "role": self.role,
            "credential": self.credential,
            "state": self.state,
        }


def ensure_schema(conn: sqlite3.Connection) -> None:
    """이 모듈의 표를 만든다(멱등). `db.ensure_schema` 의 표는 건드리지 않는다."""
    conn.executescript(SCHEMA_SQL)


def _fingerprint(*parts: Any) -> str:
    raw = "\x1f".join("" if part is None else str(part) for part in parts)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _clean(value: Any, limit: int) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:limit]


def _idem_key(body: Mapping[str, Any]) -> Optional[str]:
    raw = body.get("idempotency_key")
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    if len(text) > MAX_IDEM_KEY_CHARS:
        raise ReviewValidation(
            "idempotency_key is too long (%d > %d)" % (len(text), MAX_IDEM_KEY_CHARS),
            max_chars=MAX_IDEM_KEY_CHARS,
        )
    return text


def _row_to_message(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "seq": int(row["seq"]),
        "message_id": row["message_id"],
        "room": row["room"],
        "sender": row["sender"],
        "kind": row["kind"],
        "text": row["text"],
        "client_ref": row["client_ref"],
        "created_at": row["created_at"],
    }


def rank_meta() -> List[Dict[str, Any]]:
    return [
        {"rank": rank, "level": RANK_LEVELS[rank], "owner": rank == "대표"}
        for rank in RANKS
    ]


def track_meta() -> Dict[str, Any]:
    return {
        track: {
            "label": TRACK_LABELS[track],
            "steps": list(steps),
            "step_labels": [STAGE_LABELS.get(step, step) for step in steps],
        }
        for track, steps in TRACK_STAGES.items()
    }


class ReviewRoomService:
    """`review` 방의 메시지·검수 판정·보고 단계를 SQLite 위에서 다룬다.

    인자 `registry` 는 편제(계정) 조회에만 쓰는 선택 객체이며, 없으면 `accounts` 표만 본다.
    """

    def __init__(
        self,
        conn: sqlite3.Connection,
        registry: Any = None,
        owner_actor: str = "jihun",
    ) -> None:
        self.conn = conn
        self.registry = registry
        self.owner_actor = str(owner_actor)
        ensure_schema(conn)

    # ── 접근 판정 ────────────────────────────────────────────
    def account_state(self, account_id: str) -> str:
        """계정 활동 상태. 명시 기록이 없으면 `accounts.online` 을 따르고, 모르는 계정은 candidate."""
        account = str(account_id or "").strip()
        if not account:
            return "candidate"
        row = self.conn.execute(
            "SELECT state FROM account_access WHERE account_id=?", (account,)
        ).fetchone()
        if row is not None:
            return str(row["state"] or "candidate")
        row = self.conn.execute(
            "SELECT online FROM accounts WHERE account_id=?", (account,)
        ).fetchone()
        if row is not None:
            return "active" if row["online"] else "offline"
        return "candidate"

    def access_for(self, caller: Any) -> RoomAccess:
        """`http_api.Caller` 를 방 사용자로 바꾼다. 실패는 예외(401/403)로 드러낸다."""
        actor = str(getattr(caller, "actor", "") or "").strip()
        role = str(getattr(caller, "role", "anonymous") or "anonymous")
        credential = str(getattr(caller, "credential", "none") or "none")
        if role == "anonymous" or not actor:
            if role == "legacy":
                raise LegacySharedKeyForbidden(
                    "legacy 공용키로는 보고·검수방을 읽거나 쓸 수 없습니다. "
                    "사람별 역할 키를 사용하세요. 공용키 하나로 여러 사람의 보고를 남길 수 "
                    "있으면 그 기록은 증거가 되지 않습니다.",
                    credential="legacy_shared_key",
                )
            raise ReviewUnauthorized(
                "보고·검수방에는 역할 키(x-api-key) 인증이 필요합니다.", credential="none"
            )
        if role == "legacy":
            raise LegacySharedKeyForbidden(
                "legacy 공용키로는 보고·검수방을 읽거나 쓸 수 없습니다. "
                "사람별 역할 키를 사용하세요.",
                credential="legacy_shared_key",
            )
        if role == "owner":
            return RoomAccess(actor=actor, role="owner", credential=credential, state="active")
        if role != "agent":
            raise ReviewUnauthorized(
                "보고·검수방에는 사람 계정 인증이 필요합니다.", credential=credential
            )
        state = self.account_state(actor)
        if state != "active":
            raise AccountNotActive(
                "활동 중(active)으로 확인된 계정만 보고·검수방을 쓸 수 있습니다: %s(%s)" % (actor, state),
                actor=actor,
                state=state,
            )
        return RoomAccess(actor=actor, role="agent", credential=credential, state=state)

    @staticmethod
    def _reject_identity_spoof(body: Mapping[str, Any], actor: str) -> None:
        for field in _IDENTITY_FIELDS:
            if field not in body:
                continue
            value = body.get(field)
            if value is None:
                continue
            text = str(value).strip()
            if text and text != str(actor):
                raise IdentitySpoofForbidden(
                    "본문의 %s 는 인증된 사람(%s)과 같아야 합니다. 신원은 키에서만 나옵니다."
                    % (field, actor),
                    field=field,
                    authenticated=actor,
                )

    # ── 계정 활동 상태·직급 메타 관리 ────────────────────────
    def admin_set_access(
        self,
        caller: Any,
        account_id: str,
        body: Mapping[str, Any],
    ) -> Dict[str, Any]:
        """대표만 계정의 활동 상태·직급 메타를 바꾼다(직급은 표시용)."""
        access = self.access_for(caller)
        if not access.is_owner:
            raise OwnerOnly(
                "계정 활동 상태·직급 메타는 대표만 바꿀 수 있습니다.",
                actor=access.actor,
            )
        account = str(account_id or "").strip()
        if not account or not re.match(r"^[a-z0-9][a-z0-9._-]{1,63}$", account):
            raise ReviewValidation("invalid account_id: %r" % account_id, account_id=account)
        state = body.get("state")
        if state is not None:
            state = str(state).strip().lower()
            if state not in ACCESS_STATES:
                raise ReviewValidation(
                    "state must be one of %s" % (ACCESS_STATES,), state=state
                )
        rank = body.get("rank")
        if rank is not None:
            rank = str(rank).strip()
            if rank and rank not in RANKS:
                raise ReviewValidation("unknown rank: %s (허용: %s)" % (rank, ", ".join(RANKS)))
        current = self.conn.execute(
            "SELECT * FROM account_access WHERE account_id=?", (account,)
        ).fetchone()
        now = db.utc_iso()
        fields = {
            "state": state if state is not None else (current["state"] if current else None),
            "rank": _clean(rank, 20) if rank is not None else (current["rank"] if current else None),
            "title": _clean(body.get("title"), 80) if "title" in body else (current["title"] if current else None),
            "dept": _clean(body.get("dept"), 80) if "dept" in body else (current["dept"] if current else None),
            "note": _clean(body.get("note"), 300) if "note" in body else (current["note"] if current else None),
        }
        if fields["state"] is None:
            # 상태를 주지 않으면 기존 값, 그것도 없으면 candidate(닫힌 기본값)
            derived = self.account_state(account)
            fields["state"] = derived if derived in ACCESS_STATES else "candidate"
        with db.transaction(self.conn):
            self.conn.execute(
                "INSERT INTO account_access(account_id, state, rank, title, dept, note, updated_at) "
                "VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET "
                "state=excluded.state, rank=excluded.rank, title=excluded.title, "
                "dept=excluded.dept, note=excluded.note, updated_at=excluded.updated_at",
                (
                    account, fields["state"], fields["rank"], fields["title"],
                    fields["dept"], fields["note"], now,
                ),
            )
            db.log_event(
                self.conn, "review.access_changed", account,
                {"state": fields["state"], "rank": fields["rank"]}, actor=access.actor,
            )
        return self.access_record(account)

    def access_record(self, account_id: str) -> Dict[str, Any]:
        account = str(account_id or "").strip()
        row = self.conn.execute(
            "SELECT * FROM account_access WHERE account_id=?", (account,)
        ).fetchone()
        is_owner = account == self.owner_actor
        effective = self.account_state(account)
        source = "explicit" if row else "derived"
        if is_owner and row is None:
            # 대표는 계정 활동 상태와 무관하게 항상 허용된다.
            effective, source = "active", "owner"
        return {
            "account_id": account,
            "owner": is_owner,
            "state": effective,
            "state_source": source,
            "rank": (row["rank"] if row else None) or self._default_rank(account),
            "rank_grants_api_permission": False,
            "title": row["title"] if row else None,
            "dept": row["dept"] if row else None,
            "note": row["note"] if row else None,
            "updated_at": row["updated_at"] if row else None,
            "room_access": {
                ROOM_REVIEW: effective == "active" or is_owner,
            },
        }

    def list_access(self) -> List[Dict[str, Any]]:
        accounts = {
            row["account_id"] for row in self.conn.execute("SELECT account_id FROM accounts")
        }
        accounts |= {
            row["account_id"]
            for row in self.conn.execute("SELECT account_id FROM account_access")
        }
        accounts |= {item["account_id"] for item in DEFAULT_RANK_ASSIGNMENTS}
        accounts.add(self.owner_actor)
        return [self.access_record(account) for account in sorted(accounts)]

    @staticmethod
    def _default_rank(account_id: str) -> Optional[str]:
        for item in DEFAULT_RANK_ASSIGNMENTS:
            if item["account_id"] == account_id:
                return item["rank"]
        return None

    def seed_rank_plan(self) -> int:
        """`#223` 가안 직급 배치를 **표시용 메타**로만 적어 둔다(활동 상태는 건드리지 않는다)."""
        now = db.utc_iso()
        written = 0
        with db.transaction(self.conn):
            for item in DEFAULT_RANK_ASSIGNMENTS:
                row = self.conn.execute(
                    "SELECT account_id FROM account_access WHERE account_id=?",
                    (item["account_id"],),
                ).fetchone()
                if row is None:
                    self.conn.execute(
                        "INSERT INTO account_access(account_id, state, rank, title, dept, note, updated_at) "
                        "VALUES (?,?,?,?,?,?,?)",
                        (
                            item["account_id"],
                            self.account_state(item["account_id"]),
                            item["rank"], item["title"], item["dept"],
                            "#223 직급 가안(표시용, 권한 아님)", now,
                        ),
                    )
                else:
                    self.conn.execute(
                        "UPDATE account_access SET rank=COALESCE(rank, ?), "
                        "title=COALESCE(title, ?), dept=COALESCE(dept, ?), updated_at=? "
                        "WHERE account_id=?",
                        (item["rank"], item["title"], item["dept"], now, item["account_id"]),
                    )
                written += 1
            db.log_event(self.conn, "review.rank_plan_seeded", "org", {"accounts": written},
                         actor="review")
        return written

    def ranks_payload(self) -> Dict[str, Any]:
        return {
            "ranks": rank_meta(),
            "assignments": self.list_access(),
            "notes": list(RANK_NOTES),
            "rank_grants_api_permission": False,
            "source": "lounge #223 대표 지시(7단계 가안) · 직급≠권한 분리",
        }

    def contract_payload(self) -> Dict[str, Any]:
        return {
            "room": ROOM_REVIEW,
            "room_label": "보고·검수 전용방",
            "ranks": rank_meta(),
            "rank_notes": list(RANK_NOTES),
            "tracks": track_meta(),
            "stages": [{"stage": stage, "label": label} for stage, label in STAGE_LABELS.items()],
            "rules": {
                "readers": ["owner", "active_agent"],
                "writers": ["owner", "active_agent"],
                "rank_grants_api_permission": False,
                "self_review_forbidden": True,
                "legacy_shared_key_forbidden": True,
                "identity_from_key_only": True,
                "qa_verdicts": list(QA_VERDICTS),
                "qa_gated_stages": list(QA_GATED_STAGES),
                "owner_only_stages": list(OWNER_ONLY_STAGES),
                "message_kinds": list(MESSAGE_KINDS),
                "max_text_chars": MAX_TEXT_CHARS,
                "idempotency": "same idempotency_key replays the stored result (no duplicate row)",
            },
            "source": "lounge #223 · #226 · #230",
        }

    # ── 방 메시지 ────────────────────────────────────────────
    def _require_review_room(self, room: Optional[str]) -> str:
        text = str(room or ROOM_REVIEW).strip()
        if not text:
            return ROOM_REVIEW
        resolved = ROOM_ALIASES.get(text.lower(), ROOM_ALIASES.get(text))
        if resolved is None:
            raise ReviewNotFound(
                "V3 서버가 아직 맡지 않은 방입니다: %s (현재 정식 채널은 %s)"
                % (text, ROOM_REVIEW),
                room=text,
                supported=[ROOM_REVIEW],
            )
        return resolved

    def post_message(
        self,
        caller: Any,
        body: Mapping[str, Any],
        room: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        room_name = self._require_review_room(room if room is not None else (body or {}).get("room"))
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        text = str(body.get("text") or "").strip()
        if not text:
            raise ReviewValidation("text is required")
        if len(text) > MAX_TEXT_CHARS:
            raise ReviewValidation(
                "text is too long (%d > %d)" % (len(text), MAX_TEXT_CHARS),
                max_chars=MAX_TEXT_CHARS,
            )
        kind = str(body.get("kind") or "report").strip().lower()
        if kind not in MESSAGE_KINDS:
            raise ReviewValidation("kind must be one of %s" % (MESSAGE_KINDS,), kind=kind)
        client_ref = _clean(body.get("client_ref") or body.get("ref"), 120)
        key = _idem_key(body)
        fingerprint = _fingerprint(access.actor, room_name, kind, text, client_ref)

        if key:
            replay = self._replay_message(key, room_name, access.actor, fingerprint)
            if replay is not None:
                return 200, replay

        message_id = "rm_" + secrets.token_hex(10)
        created = db.utc_iso()
        try:
            with db.transaction(self.conn):
                if key:
                    replay = self._replay_message(key, room_name, access.actor, fingerprint)
                    if replay is not None:
                        return 200, replay
                cursor = self.conn.execute(
                    "INSERT INTO room_messages(message_id, room, sender, kind, text, "
                    "client_ref, idempotency_key, fingerprint, created_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?)",
                    (message_id, room_name, access.actor, kind, text, client_ref, key,
                     fingerprint, created),
                )
                seq = int(cursor.lastrowid)
                db.log_event(
                    self.conn, "review.message_posted", message_id,
                    {"room": room_name, "sender": access.actor, "kind": kind,
                     "chars": len(text), "seq": seq},
                    actor=access.actor,
                )
        except sqlite3.IntegrityError:
            # 경합에서 진 쪽: 같은 idempotency_key 가 이미 들어갔다.
            if not key:
                raise
            replay = self._replay_message(key, room_name, access.actor, fingerprint)
            if replay is None:
                raise
            return 200, replay

        return 201, {
            "room": room_name,
            "message": {
                "seq": seq,
                "message_id": message_id,
                "room": room_name,
                "sender": access.actor,
                "kind": kind,
                "text": text,
                "client_ref": client_ref,
                "created_at": created,
            },
            "idempotent": False,
        }

    def _replay_message(
        self, key: str, room: str, actor: str, fingerprint: str
    ) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM room_messages WHERE room=? AND idempotency_key=?",
            (room, key),
        ).fetchone()
        if row is None:
            return None
        if row["sender"] != actor or (row["fingerprint"] or "") != fingerprint:
            raise IdempotencyConflict(
                "이미 다른 내용으로 쓰인 idempotency_key 입니다.",
                idempotency_key=key,
            )
        return {
            "room": room,
            "message": _row_to_message(row),
            "idempotent": True,
        }

    def list_messages(
        self,
        caller: Any,
        since: Any = None,
        limit: Any = 50,
        room: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        room_name = self._require_review_room(room)
        since_seq = 0
        if since not in (None, ""):
            try:
                since_seq = int(since)
            except (TypeError, ValueError):
                raise ReviewValidation("since must be an integer sequence", since=since)
        try:
            limit_n = int(limit if limit not in (None, "") else 50)
        except (TypeError, ValueError):
            raise ReviewValidation("limit must be an integer", limit=limit)
        limit_n = max(1, min(200, limit_n))
        rows = self.conn.execute(
            "SELECT * FROM room_messages WHERE room=? AND seq>? ORDER BY seq LIMIT ?",
            (room_name, since_seq, limit_n),
        ).fetchall()
        messages = [_row_to_message(row) for row in rows]
        next_since = messages[-1]["seq"] if messages else since_seq
        return 200, {
            "room": room_name,
            "messages": messages,
            "count": len(messages),
            "since": since_seq,
            "next_since": next_since,
            "reader": access.as_dict(),
        }

    # ── 검수 판정 ────────────────────────────────────────────
    def record_verdict(self, caller: Any, body: Mapping[str, Any]) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        verdict = str(body.get("verdict") or "").strip().lower()
        if verdict not in QA_VERDICTS:
            raise ReviewValidation(
                "verdict must be one of %s" % (QA_VERDICTS,), verdict=verdict or None
            )
        report_id = _clean(body.get("report_id"), 120)
        author = _clean(body.get("author") or body.get("author_of_work"), 80)
        subject = _clean(body.get("subject"), MAX_SUBJECT_CHARS)
        if report_id:
            report = self.require_report(report_id)
            if author and author != report.get("author"):
                raise IdentitySpoofForbidden(
                    "report 의 작성자와 본문 author 가 다릅니다.",
                    field="author",
                    report_author=report["author"],
                )
            author = report["author"]
            subject = subject or report["subject"]
            if report["stage"] not in ("independent_qa", "rework"):
                # 검수 단계가 아닌 보고의 판정은 받지 않는다(단계 건너뛰기 방지)
                raise InvalidStageTransition(
                    "검수 판정은 independent_qa 단계에서만 기록합니다 (현재 %s)" % report["stage"],
                    report_id=report_id,
                    stage=report["stage"],
                    allowed=["independent_qa"],
                )
        if not subject:
            raise ReviewValidation("subject 또는 report_id 가 필요합니다.")
        if not author:
            raise ReviewValidation("author(검수 대상 작성자) 또는 report_id 가 필요합니다.")
        if str(author).strip() == access.actor:
            raise SelfReviewForbidden(
                "자기 산출물은 자기가 검수할 수 없습니다(author == reviewer). 독립 검수자에게 넘기세요.",
                author=author,
                reviewer=access.actor,
            )
        note = _clean(body.get("note"), MAX_NOTE_CHARS)
        key = _idem_key(body)
        if key:
            replay = self._replay_verdict(access.actor, key, subject, verdict, author)
            if replay is not None:
                return 200, replay
        verdict_id = "qa_" + secrets.token_hex(10)
        created = db.utc_iso()
        try:
            with db.transaction(self.conn):
                self.conn.execute(
                    "INSERT INTO review_verdicts(verdict_id, report_id, subject, author, "
                    "reviewer, verdict, note, idempotency_key, created_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?)",
                    (verdict_id, report_id, subject, author, access.actor, verdict,
                     note, key, created),
                )
                if report_id:
                    self.conn.execute(
                        "INSERT INTO review_report_events(report_id, stage, actor, outcome, "
                        "note, created_at) VALUES (?,?,?,?,?,?)",
                        (report_id, "independent_qa", access.actor, verdict, note, created),
                    )
                    if verdict == "qa_failed":
                        self.conn.execute(
                            "UPDATE review_reports SET stage='rework', updated_at=? "
                            "WHERE report_id=?",
                            (created, report_id),
                        )
                db.log_event(
                    self.conn, "review.verdict_recorded", report_id or subject,
                    {"subject": subject, "author": author, "reviewer": access.actor,
                     "verdict": verdict},
                    actor=access.actor,
                )
        except sqlite3.IntegrityError:
            if not key:
                raise
            replay = self._replay_verdict(access.actor, key, subject, verdict, author)
            if replay is None:
                raise
            return 200, replay
        payload = {
            "verdict": {
                "verdict_id": verdict_id,
                "report_id": report_id,
                "subject": subject,
                "author": author,
                "reviewer": access.actor,
                "verdict": verdict,
                "note": note,
                "created_at": created,
            },
            "idempotent": False,
        }
        if report_id:
            payload["report"] = self.require_report(report_id)
        return 201, payload

    def _replay_verdict(
        self, reviewer: str, key: str, subject: str, verdict: str, author: str
    ) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM review_verdicts WHERE reviewer=? AND idempotency_key=?",
            (reviewer, key),
        ).fetchone()
        if row is None:
            return None
        if (row["subject"], row["verdict"], row["author"]) != (subject, verdict, author):
            raise IdempotencyConflict(
                "이미 다른 판정으로 쓰인 idempotency_key 입니다.", idempotency_key=key
            )
        payload = {
            "verdict": {
                "verdict_id": row["verdict_id"],
                "report_id": row["report_id"],
                "subject": row["subject"],
                "author": row["author"],
                "reviewer": row["reviewer"],
                "verdict": row["verdict"],
                "note": row["note"],
                "created_at": row["created_at"],
            },
            "idempotent": True,
        }
        if row["report_id"]:
            report = self.get_report(row["report_id"])
            if report is not None:
                payload["report"] = report
        return payload

    def list_verdicts(self, caller: Any, subject: Optional[str] = None,
                      report_id: Optional[str] = None) -> Tuple[int, Dict[str, Any]]:
        self.access_for(caller)
        clauses = []
        params: List[Any] = []
        if subject:
            clauses.append("subject=?")
            params.append(str(subject))
        if report_id:
            clauses.append("report_id=?")
            params.append(str(report_id))
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
        rows = self.conn.execute(
            "SELECT * FROM review_verdicts" + where + " ORDER BY created_at, verdict_id LIMIT 200",
            params,
        ).fetchall()
        return 200, {
            "verdicts": [
                {
                    "verdict_id": row["verdict_id"],
                    "report_id": row["report_id"],
                    "subject": row["subject"],
                    "author": row["author"],
                    "reviewer": row["reviewer"],
                    "verdict": row["verdict"],
                    "note": row["note"],
                    "created_at": row["created_at"],
                }
                for row in rows
            ],
            "count": len(rows),
        }

    def latest_verdict(
        self, subject: Optional[str] = None, report_id: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        if report_id:
            row = self.conn.execute(
                "SELECT * FROM review_verdicts WHERE report_id=? "
                "ORDER BY rowid DESC LIMIT 1",
                (str(report_id),),
            ).fetchone()
        elif subject:
            row = self.conn.execute(
                "SELECT * FROM review_verdicts WHERE subject=? "
                "ORDER BY rowid DESC LIMIT 1",
                (str(subject),),
            ).fetchone()
        else:
            return None
        if row is None:
            return None
        return {
            "verdict_id": row["verdict_id"],
            "report_id": row["report_id"],
            "subject": row["subject"],
            "author": row["author"],
            "reviewer": row["reviewer"],
            "verdict": row["verdict"],
            "note": row["note"],
            "created_at": row["created_at"],
        }

    def _has_independent_qa(self, report: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """작성자가 아닌 검수자의 **마지막** 판정이 `qa_passed` 일 때만 통과로 본다.

        앞서 통과했더라도 뒤에 다른 검수자가 `qa_failed` 를 냈다면 마지막 판정이 실패이므로
        통과가 취소된다(통과 이력만 골라 게이트를 여는 우회 차단).
        """
        latest = self.latest_verdict(report_id=report["report_id"])
        if latest is None:
            return None
        if latest["verdict"] != "qa_passed" or latest["reviewer"] == report["author"]:
            return None
        return {
            "verdict_id": latest["verdict_id"],
            "reviewer": latest["reviewer"],
            "created_at": latest["created_at"],
        }

    # ── 보고 단계 ────────────────────────────────────────────
    def create_report(self, caller: Any, body: Mapping[str, Any]) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        track = str(body.get("track") or "standard").strip().lower()
        if track not in TRACK_STAGES:
            raise ReviewValidation(
                "track must be one of %s" % (tuple(TRACK_STAGES),), track=track
            )
        subject = _clean(body.get("subject"), MAX_SUBJECT_CHARS)
        if not subject:
            raise ReviewValidation("subject is required")
        summary = _clean(body.get("summary"), MAX_TEXT_CHARS)
        report_id = "rep_" + secrets.token_hex(10)
        created = db.utc_iso()
        stage = TRACK_STAGES[track][0]
        with db.transaction(self.conn):
            self.conn.execute(
                "INSERT INTO review_reports(report_id, subject, track, author, stage, "
                "summary, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                (report_id, subject, track, access.actor, stage, summary, created, created),
            )
            self.conn.execute(
                "INSERT INTO review_report_events(report_id, stage, actor, outcome, note, created_at) "
                "VALUES (?,?,?,?,?,?)",
                (report_id, stage, access.actor, "created", None, created),
            )
            db.log_event(
                self.conn, "review.report_created", report_id,
                {"track": track, "subject": subject}, actor=access.actor,
            )
        return 201, {"report": self.require_report(report_id)}

    def get_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM review_reports WHERE report_id=?", (str(report_id),)
        ).fetchone()
        if row is None:
            return None
        stages = TRACK_STAGES.get(row["track"], ())
        stage = row["stage"]
        if stage == "rework":
            next_stages: List[str] = ["independent_qa"]
        else:
            idx = stages.index(stage) if stage in stages else -1
            next_stages = [stages[idx + 1]] if 0 <= idx < len(stages) - 1 else []
        return {
            "report_id": row["report_id"],
            "subject": row["subject"],
            "track": row["track"],
            "track_label": TRACK_LABELS.get(row["track"]),
            "stages": list(stages),
            "author": row["author"],
            "stage": stage,
            "stage_label": STAGE_LABELS.get(stage, stage),
            "next_stages": next_stages,
            "summary": row["summary"],
            "latest_verdict": self.latest_verdict(report_id=row["report_id"]),
            "independent_qa": self._has_independent_qa(
                {"report_id": row["report_id"], "author": row["author"]}
            ),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def require_report(self, report_id: str) -> Dict[str, Any]:
        report = self.get_report(report_id)
        if report is None:
            raise ReviewNotFound("unknown report: %s" % report_id, report_id=report_id)
        return report

    def list_reports(self, caller: Any, limit: Any = 50) -> Tuple[int, Dict[str, Any]]:
        self.access_for(caller)
        try:
            limit_n = max(1, min(200, int(limit if limit not in (None, "") else 50)))
        except (TypeError, ValueError):
            raise ReviewValidation("limit must be an integer", limit=limit)
        rows = self.conn.execute(
            "SELECT report_id FROM review_reports ORDER BY created_at DESC, report_id DESC LIMIT ?",
            (limit_n,),
        ).fetchall()
        reports = [self.require_report(row["report_id"]) for row in rows]
        return 200, {"reports": reports, "count": len(reports)}

    def advance_report(
        self, caller: Any, report_id: str, body: Mapping[str, Any]
    ) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        report = self.require_report(report_id)
        to_stage = str(body.get("to_stage") or body.get("stage") or "").strip()
        if not to_stage:
            raise ReviewValidation("to_stage is required", allowed=report["next_stages"])
        key = _idem_key(body)
        if key:
            existing = self.conn.execute(
                "SELECT * FROM review_report_events WHERE report_id=? AND idempotency_key=?",
                (report_id, key),
            ).fetchone()
            if existing is not None:
                if existing["stage"] != to_stage:
                    raise IdempotencyConflict(
                        "이미 다른 단계로 쓰인 idempotency_key 입니다.", idempotency_key=key
                    )
                return 200, {"report": report, "idempotent": True}
        if not report["next_stages"]:
            raise InvalidStageTransition(
                "이미 마지막 단계입니다: %s" % report["stage"],
                report_id=report_id,
                stage=report["stage"],
                allowed=[],
            )
        if to_stage not in report["next_stages"]:
            raise InvalidStageTransition(
                "단계는 건너뛸 수 없습니다: %s → %s (가능: %s)"
                % (report["stage"], to_stage, ", ".join(report["next_stages"])),
                report_id=report_id,
                stage=report["stage"],
                requested=to_stage,
                allowed=report["next_stages"],
            )
        if to_stage == "independent_qa" and access.actor == report["author"]:
            raise SelfReviewForbidden(
                "자기 산출물은 자기가 검수할 수 없습니다. 독립 검수자에게 넘기세요.",
                author=report["author"],
                reviewer=access.actor,
            )
        if to_stage in OWNER_ONLY_STAGES and not access.is_owner:
            raise OwnerOnly(
                "%s 단계는 대표만 진행할 수 있습니다. 직급은 이 권한을 대신하지 않습니다." % to_stage,
                actor=access.actor,
                stage=to_stage,
            )
        if to_stage in QA_GATED_STAGES:
            qa = self._has_independent_qa(report)
            if qa is None:
                raise QaRequired(
                    "%s 단계로 가려면 작성자가 아닌 검수자의 qa_passed 가 먼저 있어야 합니다."
                    % to_stage,
                    report_id=report_id,
                    author=report["author"],
                )
        note = _clean(body.get("note"), MAX_NOTE_CHARS)
        stamp = db.utc_iso()
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE review_reports SET stage=?, updated_at=? WHERE report_id=?",
                (to_stage, stamp, report_id),
            )
            self.conn.execute(
                "INSERT INTO review_report_events(report_id, stage, actor, outcome, note, "
                "idempotency_key, created_at) VALUES (?,?,?,?,?,?,?)",
                (report_id, to_stage, access.actor, "advanced", note, key, stamp),
            )
            db.log_event(
                self.conn, "review.report_advanced", report_id,
                {"from": report["stage"], "to": to_stage}, actor=access.actor,
            )
        return 200, {"report": self.require_report(report_id), "idempotent": False}

    def report_events(self, report_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM review_report_events WHERE report_id=? ORDER BY event_id",
            (str(report_id),),
        ).fetchall()
        return [
            {
                "event_id": row["event_id"],
                "report_id": row["report_id"],
                "stage": row["stage"],
                "actor": row["actor"],
                "outcome": row["outcome"],
                "note": row["note"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]


__all__ = [
    "ROOM_REVIEW",
    "RANKS",
    "RANK_LEVELS",
    "TRACK_STAGES",
    "QA_VERDICTS",
    "ACCESS_STATES",
    "ReviewError",
    "ReviewUnauthorized",
    "LegacySharedKeyForbidden",
    "IdentitySpoofForbidden",
    "AccountNotActive",
    "SelfReviewForbidden",
    "OwnerOnly",
    "ReviewForbidden",
    "ReviewValidation",
    "ReviewConflict",
    "InvalidStageTransition",
    "QaRequired",
    "IdempotencyConflict",
    "ReviewNotFound",
    "ReviewRoomService",
    "RoomAccess",
    "ensure_schema",
    "rank_meta",
    "track_meta",
]
