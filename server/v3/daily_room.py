"""JH-HQ V3.0 — 일상업무 전용 보고창(`daily`) 서버 계약 · 영속 저장.

대표 지시 `#246`(2026-11-29, lounge):
    "너네들이 진행하는 기존 일상 업무만 따로 보고 받을수 있는 회의실? 보고창? 구현해줘.
     너네들 보고 기준으로 노션, gpt 등과 협업할거야"

피클1·피클2 가 진행하는 **기존 일상 업무**(체험단·리뷰·항공권 특가 감시·재입고·개인정보
탈퇴·포인트 적립·아침 브리핑)만 V3 개발 대화(`review`)와 **분리해서** 보고받고, GPT·Notion
이 그 보고를 기준으로 협업할 수 있게 만든 서버 모듈이다.

방 권한 (`daily`)
    · 읽기: 대표(`jihun`) + **활동 중(`active`)으로 확인된 계정**.
    · 쓰기(보고): 대표 + `pickle1`·`pickle2`.
    · 쓰기(협업 댓글·인계): `gpt`·`notion`·`gemini` (`active` 한정). 이들은 `report` 종류의
      글은 쓸 수 없다 — 보고 주체는 피클1·피클2 이다.
    · 그 밖의 `active` 계정(예: `claude`)은 **읽기만** 된다. 쓰면 403 `daily_writer_not_allowed`.
    · legacy 공용키(`JHQ_V3_LEGACY_API_KEY`) — **읽기 전용**. 조회(contract·messages·summary)는
      200 으로 열고, 쓰기(보고·현황 저장·댓글)는 403 `legacy_shared_key_forbidden` 으로 막는다.
      공용키 하나로는 '누가 썼는지'의 증거가 될 수 없기 때문이다(대표 승인 2026-11-29 "봐도 돼").
    · 익명(키 없음) — 401. `candidate`/`offline`/`suspended`/`retired` — 403 `account_not_active`.
    · 본문의 `sender`/`actor`/`from`/`user` 가 인증된 사람과 다르면 403 `identity_spoof_forbidden`.
      신원은 키에서만 나온다.

일상업무 요약(`/api/daily/summary`)
    · 카테고리별 최신 현황(상태·한 줄 요약·지표)과 `deadline`/`decision`/`handoff` 항목을
      구조화해 SQLite 에 저장한다. **증분 merge 가 기본**이라 피클1 이 자기 카테고리만
      올려도 피클2 의 카테고리가 지워지지 않는다(`mode: "replace"` 는 전체 교체).
    · 요약 쓰기는 대표·피클1·피클2 만. GPT·Notion 은 읽고 댓글·인계를 남긴다.

개인정보 보호
    · 요약·보고 본문에 전화번호·주민번호·카드/계좌번호·이메일·10자리 이상 숫자가 들어오면
      **저장하지 않고 422** `sensitive_value_detected` 로 거절한다. 실주소·사례 대상자 정보는
      비식별 요약만 쓴다(문서 `docs/v3-daily-report-room.md` §6).

분리 저장
    · 메시지는 `daily_messages`, 요약은 `daily_summary`/`daily_actions`/`daily_summary_meta`
      에만 쌓인다. `lounge`/`ceo` 의 `messages`·`message_receipts` 와 `review` 의
      `room_messages` 는 건드리지 않는다(테스트로 확인).
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple

from . import db

ROOM_DAILY = "daily"
ROOM_ALIASES = {
    ROOM_DAILY: ROOM_DAILY,
    "daily-room": ROOM_DAILY,
    "일상": ROOM_DAILY,
    "일상업무": ROOM_DAILY,
    "일상업무보고": ROOM_DAILY,
}

MAX_TEXT_CHARS = 4000
MAX_HEADLINE_CHARS = 200
MAX_NOTE_CHARS = 1000
MAX_TITLE_CHARS = 200
MAX_IDEM_KEY_CHARS = 200
MAX_METRIC_KEYS = 20
MAX_METRIC_STR_CHARS = 80

MESSAGE_KINDS = ("report", "comment", "handoff", "note", "system")
REPORT_ONLY_KINDS = ("report",)

DAILY_STATUSES = ("in_progress", "monitoring", "waiting", "decision", "blocked", "done")
STATUS_LABELS = {
    "in_progress": "진행 중",
    "monitoring": "감시 중",
    "waiting": "대기",
    "decision": "결정 필요",
    "blocked": "막힘",
    "done": "완료",
}

ACTION_KINDS = ("deadline", "decision", "handoff")
ACTION_KIND_LABELS = {
    "deadline": "마감 임박",
    "decision": "결정 필요",
    "handoff": "협업 인계",
}
ACTION_STATUSES = ("open", "done")

# 협업 인계 대상 — 실제 동작은 각 서비스(Notion 캘린더·문서, GPT 자동화/디자인)에서 한다.
HANDOFF_TARGETS = ("notion", "gpt", "gemini")

# 일상 업무 카테고리 카탈로그. key 는 API·DB 용, label 은 화면·보고용.
CATEGORIES: Tuple[Dict[str, str], ...] = (
    {"key": "experience", "label": "체험단", "owner": "pickle1"},
    {"key": "coupang_review", "label": "쿠팡 리뷰", "owner": "pickle1"},
    {"key": "naver_review", "label": "네이버쇼핑 한달사용 리뷰", "owner": "pickle1"},
    {"key": "fukuoka_deals", "label": "후쿠오카 항공권·숙소 특가 감시", "owner": "pickle2"},
    {"key": "flight_deals", "label": "해외 항공권 특가 감시", "owner": "pickle2"},
    {"key": "arcteryx_restock", "label": "아크테릭스 재입고 감시", "owner": "pickle1"},
    {"key": "privacy_withdrawals", "label": "개인정보 탈퇴·정리", "owner": "pickle2"},
    {"key": "naverpay_points", "label": "네이버페이 적립·쿠폰", "owner": "pickle2"},
    {"key": "morning_briefing", "label": "아침 브리핑", "owner": "pickle1"},
    {"key": "ssalmuk", "label": "쌀먹 현황", "owner": "pickle1"},
)
CATEGORY_LABELS: Dict[str, str] = {item["key"]: item["label"] for item in CATEGORIES}
CATEGORY_OWNERS: Dict[str, str] = {item["key"]: item["owner"] for item in CATEGORIES}

# legacy 공용키 독자의 표시 이름 — 사람 계정이 아니다(역할 키로는 이 이름을 쓸 수 없다).
LEGACY_ACTOR = "legacy_shared_key"

REPORT_WRITERS = ("jihun", "pickle1", "pickle2")
COLLAB_WRITERS = ("gpt", "notion", "gemini")
# 요약(현황판) 쓰기는 보고 주체만. 협업 계정은 읽기·댓글·인계만.
SUMMARY_WRITERS = REPORT_WRITERS

ACCESS_STATES = ("active", "candidate", "offline", "suspended", "retired")
_IDENTITY_FIELDS = ("sender", "actor", "from", "user", "as", "author")

_ACCOUNT_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
_ACTION_ID_RE = re.compile(r"^act_[A-Za-z0-9]{6,40}$")
_DUE_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?(Z|[+-]\d{2}:?\d{2})?$"
)

# 개인정보·민감정보 패턴 — 발견하면 저장하지 않고 422 로 돌려보낸다(마스킹 요구).
# 구분자는 하이픈뿐 아니라 점(`010.1234.5678`)·슬래시(`010/1234/5678`)·공백도 본다
# (QA Minor: 전화번호 점·슬래시 표기가 빠져 있었다).
_SEP = r"[-.\s/]"
# 전화번호는 점·슬래시 뒤에 공백을 찍는 표기(`010. 1234. 5678`)도 있고, 괄호로 지역번호를 감싼
# 표기(`(010) 1234-5678`, `(02) 123-4567`)도 있다 — 닫는 괄호도 구분자로 본다(QA Minor #281).
_SEPP = r"\s*(?:[-.\s/]|\))\s*"
_SENSITIVE_PATTERNS: Tuple[Tuple[str, re.Pattern], ...] = (
    ("mobile_phone", re.compile(r"(?<!\d)01[016789]%s?\d{3,4}%s?\d{4}(?!\d)" % (_SEPP, _SEPP))),
    ("landline_phone", re.compile(r"(?<!\d)0\d{1,3}%s\d{3,4}%s\d{4}(?!\d)" % (_SEPP, _SEPP))),
    ("resident_id", re.compile(r"(?<!\d)\d{6}%s?[1-4]\d{6}(?!\d)" % _SEP)),
    ("card_number",
     re.compile(r"(?<!\d)\d{4}%s\d{4}%s\d{4}%s\d{4}(?!\d)" % (_SEP, _SEP, _SEP))),
    ("account_number",
     re.compile(r"(?<!\d)\d{3}%s\d{2,6}%s\d{2,6}(?!\d)" % (_SEP, _SEP))),
    ("long_number", re.compile(r"(?<!\d)\d{10,}(?!\d)")),
    ("email", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
)

DUE_SOON_HOURS = 72
# 화면·일정 판단의 기준 시간대(대표 지훈 님 Asia/Seoul). 날짜만 있는 마감은 그 날 끝이다.
LOCAL_TZ = timezone(timedelta(hours=9))

SCHEMA_SQL = """
-- 계정 활동 상태(활동 중인 계정만 보고창을 쓸 수 있다). review_room 과 같은 표를 공유하되,
-- 이 모듈만 따로 쓰는 경우에도 동작하도록 같은 정의로 한 번 더 보장한다(멱등).
CREATE TABLE IF NOT EXISTS account_access (
    account_id TEXT PRIMARY KEY,
    state      TEXT NOT NULL DEFAULT 'candidate',
    rank       TEXT,
    title      TEXT,
    dept       TEXT,
    note       TEXT,
    updated_at TEXT NOT NULL
);

-- 일상업무 보고창 메시지 (lounge/ceo/review 와 완전히 분리된 표)
CREATE TABLE IF NOT EXISTS daily_messages (
    seq             INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id      TEXT NOT NULL UNIQUE,
    room            TEXT NOT NULL DEFAULT 'daily',
    sender          TEXT NOT NULL,
    kind            TEXT NOT NULL DEFAULT 'report',
    category        TEXT,
    handoff_to      TEXT,
    text            TEXT NOT NULL,
    client_ref      TEXT,
    idempotency_key TEXT,
    fingerprint     TEXT,
    created_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_daily_messages_idem
    ON daily_messages(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_daily_messages_seq ON daily_messages(seq);

-- 카테고리별 최신 현황 (한 카테고리 = 한 행)
CREATE TABLE IF NOT EXISTS daily_summary (
    category    TEXT PRIMARY KEY,
    owner       TEXT NOT NULL,
    status      TEXT NOT NULL,
    headline    TEXT NOT NULL,
    metrics_json TEXT NOT NULL DEFAULT '{}',
    note        TEXT,
    updated_at  TEXT NOT NULL,
    updated_by  TEXT NOT NULL
);

-- 마감 임박 / 결정 필요 / 협업 인계 항목
CREATE TABLE IF NOT EXISTS daily_actions (
    action_id   TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    title       TEXT NOT NULL,
    owner       TEXT,
    due_at      TEXT,
    handoff_to  TEXT,
    note        TEXT,
    status      TEXT NOT NULL DEFAULT 'open',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    created_by  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_daily_actions_kind ON daily_actions(kind, status);

-- 현황판 전체 메타(개정 번호·생성 시각·마지막 작성자·지문)
CREATE TABLE IF NOT EXISTS daily_summary_meta (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    revision    INTEGER NOT NULL DEFAULT 0,
    generated_at TEXT,
    updated_at  TEXT,
    updated_by  TEXT,
    note        TEXT,
    fingerprint TEXT
);
"""


class DailyError(Exception):
    """일상업무 보고창 계약 위반. `status`/`code` 로 HTTP 응답을 만든다(키 값은 담지 않는다)."""

    status = 400
    code = "daily_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail

    def payload(self) -> Dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.detail}


class DailyUnauthorized(DailyError):
    status = 401
    code = "unauthorized"


class DailyLegacyKeyForbidden(DailyError):
    status = 403
    code = "legacy_shared_key_forbidden"


class DailyAccountNotActive(DailyError):
    status = 403
    code = "account_not_active"


class DailyIdentitySpoof(DailyError):
    status = 403
    code = "identity_spoof_forbidden"


class DailyWriterNotAllowed(DailyError):
    status = 403
    code = "daily_writer_not_allowed"


class DailyReportKindForbidden(DailyError):
    status = 403
    code = "daily_report_kind_forbidden"


class DailySummaryWriteForbidden(DailyError):
    status = 403
    code = "daily_summary_write_forbidden"


class DailyValidation(DailyError):
    status = 422
    code = "invalid_request"


class DailySensitiveValue(DailyValidation):
    code = "sensitive_value_detected"


class DailyNotFound(DailyError):
    status = 404
    code = "not_found"


class DailyConflict(DailyError):
    status = 409
    code = "conflict"


class DailyIdempotencyConflict(DailyConflict):
    code = "idempotency_key_conflict"


@dataclass(frozen=True)
class DailyAccess:
    """인증된 보고창 사용자. `actor` 는 키에서만 나온다."""

    actor: str
    role: str  # owner | report_subject | collab | reader
    credential: str
    state: str

    @property
    def is_owner(self) -> bool:
        return self.role == "owner"

    @property
    def can_write(self) -> bool:
        return self.role in ("owner", "report_subject", "collab")

    @property
    def can_report(self) -> bool:
        return self.role in ("owner", "report_subject")

    @property
    def can_write_summary(self) -> bool:
        return self.role in ("owner", "report_subject")

    @property
    def is_shared_key(self) -> bool:
        """legacy 공용키로 인증한 '사람이 아닌' 읽기 전용 사용자인가."""
        return self.credential == "legacy_shared_key"

    def as_dict(self) -> Dict[str, Any]:
        return {
            "actor": self.actor,
            "role": self.role,
            "credential": self.credential,
            "state": self.state,
            "can_write": self.can_write,
            "can_write_summary": self.can_write_summary,
        }


def ensure_schema(conn: sqlite3.Connection) -> None:
    """이 모듈의 표를 만든다(멱등). 다른 모듈의 표는 건드리지 않는다."""
    conn.executescript(SCHEMA_SQL)


def category_catalog() -> List[Dict[str, Any]]:
    return [
        {
            "key": item["key"],
            "label": item["label"],
            "owner": item["owner"],
            "statuses": list(DAILY_STATUSES),
        }
        for item in CATEGORIES
    ]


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
        raise DailyValidation(
            "idempotency_key is too long (%d > %d)" % (len(text), MAX_IDEM_KEY_CHARS),
            max_chars=MAX_IDEM_KEY_CHARS,
        )
    return text


def _scan_sensitive(value: Any, field: str) -> None:
    """문자열에서 전화·주민·카드·계좌·이메일·긴 숫자를 찾으면 거절한다(값은 응답에 싣지 않는다).

    객체는 **키 이름도 검사한다**(QA Minor: metrics 키에 개인정보가 들어가도 통과했다).
    """
    if value is None:
        return
    if isinstance(value, dict):
        for key, item in value.items():
            _scan_sensitive(key, "%s.key" % field)
            _scan_sensitive(item, "%s.%s" % (field, key))
        return
    if isinstance(value, (list, tuple)):
        for idx, item in enumerate(value):
            _scan_sensitive(item, "%s[%d]" % (field, idx))
        return
    text = value if isinstance(value, str) else str(value)
    for name, pattern in _SENSITIVE_PATTERNS:
        if pattern.search(text):
            raise DailySensitiveValue(
                "개인정보로 보이는 값이 있어 저장하지 않았습니다. 실주소·전화번호·계좌·"
                "사례 대상자 정보는 넣지 말고 비식별 요약만 쓰세요.",
                field=field,
                pattern=name,
            )


# Keep the deployed SQLite schema compatible: the reserved storage key is
# internal only and is never exposed as a metric or accepted from producers.
_SSALMUK_DETAILS = "_ssalmuk_details"
_SSALMUK_METRIC_TIMES = "_ssalmuk_metric_times"
_SSALMUK_NUMBERS = {"today_points", "month_points", "joined_panels", "total_panels", "events_applied"}


def _ssalmuk_number(value: Any, field: str, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= 100000000:
        raise DailyValidation("0 이상의 정수 지표가 필요합니다.", field=field)
    return value


def _ssalmuk_text(value: Any, field: str, limit: int = 120) -> str:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise DailyValidation("비어 있지 않은 제한 길이 문자열이 필요합니다.", field=field)
    return value.strip()


def _ssalmuk_metrics(raw: Mapping[str, Any]) -> Dict[str, Any]:
    out = {}
    for key, value in raw.items():
        field = "categories.metrics." + str(key)
        if key in _SSALMUK_NUMBERS:
            out[key] = _ssalmuk_number(value, field)
        elif key == "withdrawable_panels":
            if not isinstance(value, list) or len(value) > 100:
                raise DailyValidation("출금 가능 패널은 이름 배열입니다.", field=field)
            names = [_ssalmuk_text(v, field) for v in value]
            if len(names) != len(set(names)):
                raise DailyValidation("중복 패널 이름입니다.", field=field)
            out[key] = names
        else:
            raise DailyValidation("지원하지 않는 쌀먹 지표입니다.", field=field)
    return out


def _ssalmuk_details(raw: Any) -> Dict[str, Any]:
    field = "categories.details"
    if not isinstance(raw, Mapping) or set(raw) - {"panels", "events"}:
        raise DailyValidation("details 는 panels/events 객체입니다.", field=field)
    out = {}
    for key, rows in raw.items():
        if not isinstance(rows, list) or len(rows) > 100:
            raise DailyValidation("최대 100개 항목의 배열이 필요합니다.", field=field + "." + key)
        cleaned = []
        for row in rows:
            if not isinstance(row, Mapping):
                raise DailyValidation("항목은 객체여야 합니다.", field=field)
            if key == "panels":
                if set(row) - {"name", "status", "points", "threshold", "progress"}:
                    raise DailyValidation("허용되지 않는 패널 필드입니다.", field=field)
                points = _ssalmuk_number(row.get("points"), field + ".points")
                threshold = _ssalmuk_number(row.get("threshold"), field + ".threshold", 1)
                supplied = row.get("progress")
                if supplied is not None and (type(supplied) not in (int, float) or not 0 <= supplied <= 100):
                    raise DailyValidation("progress 는 0~100입니다.", field=field + ".progress")
                cleaned.append({"name": _ssalmuk_text(row.get("name"), field),
                                "status": _ssalmuk_text(row.get("status"), field, 80),
                                "points": points, "threshold": threshold,
                                "progress": round(min(100, 100 * points / threshold), 1)})
            else:
                if set(row) - {"title", "prize", "announce"}:
                    raise DailyValidation("허용되지 않는 경품 필드입니다.", field=field)
                announce = row.get("announce")
                if announce is not None:
                    try:
                        if not isinstance(announce, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", announce):
                            raise ValueError()
                        datetime.strptime(announce, "%Y-%m-%d")
                    except ValueError:
                        raise DailyValidation("발표일은 YYYY-MM-DD 또는 null입니다.", field=field + ".announce")
                cleaned.append({"title": _ssalmuk_text(row.get("title"), field, 200),
                                "prize": _ssalmuk_text(row.get("prize"), field, 200),
                                "announce": announce})
        if key == "panels" and len({p["name"] for p in cleaned}) != len(cleaned):
            raise DailyValidation("중복 패널 이름입니다.", field=field)
        out[key] = cleaned
    return out


def _parse_due(value: Any) -> Optional[str]:
    text = _clean(value, 40)
    if text is None:
        return None
    if not _DUE_RE.match(text):
        raise DailyValidation(
            "due_at 은 YYYY-MM-DD 또는 ISO-8601 형식이어야 합니다: %r" % text, field="due_at"
        )
    return text


def _due_epoch(value: Optional[str]) -> Optional[float]:
    """due_at → epoch. 날짜만 있으면 **그 날 끝(23:59:59, 화면 시간대)**, 시간대가 없는
    ISO 표기도 화면 시간대(Asia/Seoul)로 해석한다 — UTC 자정으로 읽어 마감이 하루 밀리고
    '마감 임박' 집계에서 빠지던 문제를 고쳤다."""
    if not value:
        return None
    text = str(value).strip()
    try:
        if len(text) == 10:
            moment = datetime.strptime(text, "%Y-%m-%d").replace(
                hour=23, minute=59, second=59, tzinfo=LOCAL_TZ
            )
        else:
            normalised = text.replace("Z", "+00:00").replace(" ", "T")
            moment = datetime.fromisoformat(normalised)
            if moment.tzinfo is None:
                moment = moment.replace(tzinfo=LOCAL_TZ)
        return moment.timestamp()
    except (TypeError, ValueError):
        return None


class DailyRoomService:
    """`daily` 방 메시지·일상업무 현황판을 SQLite 위에서 다룬다."""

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
        """계정 활동 상태. 명시 기록 → `accounts.online` → candidate(닫힌 기본값)."""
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

    def access_for(self, caller: Any, write: bool = False) -> DailyAccess:
        """요청 주체의 보고창 권한. `write=True` 면 쓰기 요청으로 보고 legacy 를 막는다."""
        actor = str(getattr(caller, "actor", "") or "").strip()
        role = str(getattr(caller, "role", "anonymous") or "anonymous")
        credential = str(getattr(caller, "credential", "none") or "none")
        if role == "legacy":
            # 대표 승인(2026-11-29 "봐도 돼"): 공용키는 **조회만** 연다. 쓰기는 계속 403 —
            # 공용키 하나로 쓴 글은 '누가 썼는지'의 증거가 될 수 없다.
            if write:
                raise DailyLegacyKeyForbidden(
                    "legacy 공용키로는 일상업무 보고창에 쓸 수 없습니다(조회만 됩니다). "
                    "쓰기에는 사람별 역할 키를 사용하세요.",
                    credential="legacy_shared_key",
                    read_only=True,
                )
            return DailyAccess(
                actor=LEGACY_ACTOR,
                role="reader",
                credential="legacy_shared_key",
                state="legacy_read_only",
            )
        if role == "anonymous" or not actor:
            raise DailyUnauthorized(
                "일상업무 보고창에는 역할 키(x-api-key) 인증이 필요합니다.", credential="none"
            )
        if role == "owner" or actor == self.owner_actor:
            return DailyAccess(actor=actor, role="owner", credential=credential, state="active")
        if role != "agent":
            raise DailyUnauthorized(
                "일상업무 보고창에는 사람 계정 인증이 필요합니다.", credential=credential
            )
        state = self.account_state(actor)
        if state != "active":
            raise DailyAccountNotActive(
                "활동 중(active)으로 확인된 계정만 일상업무 보고창을 쓸 수 있습니다: %s(%s)"
                % (actor, state),
                actor=actor,
                state=state,
            )
        if actor in REPORT_WRITERS:
            access_role = "report_subject"
        elif actor in COLLAB_WRITERS:
            access_role = "collab"
        else:
            access_role = "reader"
        return DailyAccess(actor=actor, role=access_role, credential=credential, state=state)

    def _require_writer(self, access: DailyAccess) -> None:
        if access.can_write:
            return
        if access.is_shared_key:
            raise DailyLegacyKeyForbidden(
                "legacy 공용키로는 일상업무 보고창에 쓸 수 없습니다(조회만 됩니다). "
                "쓰기에는 사람별 역할 키를 사용하세요.",
                credential="legacy_shared_key",
                read_only=True,
            )
        raise DailyWriterNotAllowed(
            "일상업무 보고창 쓰기는 보고 주체(피클1·피클2)와 협업 계정(GPT·Notion·Gemini)만 "
            "가능합니다. 이 계정은 읽기만 됩니다.",
            actor=access.actor,
            role=access.role,
        )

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
                raise DailyIdentitySpoof(
                    "본문의 %s 는 인증된 사람(%s)과 같아야 합니다. 신원은 키에서만 나옵니다."
                    % (field, actor),
                    field=field,
                    authenticated=actor,
                )

    # ── 방 이름 ─────────────────────────────────────────────
    @staticmethod
    def _require_daily_room(room: Optional[str]) -> str:
        text = str(room or ROOM_DAILY).strip()
        if not text:
            return ROOM_DAILY
        resolved = ROOM_ALIASES.get(text.lower(), ROOM_ALIASES.get(text))
        if resolved is None:
            raise DailyNotFound(
                "일상업무 보고창이 맡지 않은 방입니다: %s (정식 방은 %s)" % (text, ROOM_DAILY),
                room=text,
                supported=[ROOM_DAILY],
            )
        return resolved

    # ── 방 메시지 ────────────────────────────────────────────
    @staticmethod
    def _row_to_message(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "seq": int(row["seq"]),
            "message_id": row["message_id"],
            "room": row["room"],
            "sender": row["sender"],
            "kind": row["kind"],
            "category": row["category"],
            "category_label": CATEGORY_LABELS.get(row["category"] or ""),
            "handoff_to": row["handoff_to"],
            "text": row["text"],
            "client_ref": row["client_ref"],
            "created_at": row["created_at"],
        }

    def post_message(
        self, caller: Any, body: Mapping[str, Any], room: Optional[str] = None
    ) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller, write=True)
        self._require_writer(access)
        room_name = self._require_daily_room(room if room is not None else (body or {}).get("room"))
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        text = str(body.get("text") or "").strip()
        if not text:
            raise DailyValidation("text is required")
        if len(text) > MAX_TEXT_CHARS:
            raise DailyValidation(
                "text is too long (%d > %d)" % (len(text), MAX_TEXT_CHARS),
                max_chars=MAX_TEXT_CHARS,
            )
        kind = str(body.get("kind") or "report").strip().lower()
        if kind not in MESSAGE_KINDS:
            raise DailyValidation("kind must be one of %s" % (MESSAGE_KINDS,), kind=kind)
        if kind in REPORT_ONLY_KINDS and not access.can_report:
            raise DailyReportKindForbidden(
                "`report` 종류의 글은 보고 주체(피클1·피클2·대표)만 쓸 수 있습니다. "
                "협업 계정은 `comment`·`handoff`·`note` 로 남겨 주세요.",
                actor=access.actor,
                kind=kind,
            )
        category = _clean(body.get("category") or body.get("category_key"), 40)
        if category is not None and category not in CATEGORY_LABELS:
            raise DailyValidation(
                "unknown category: %r (허용: %s)" % (category, ", ".join(CATEGORY_LABELS)),
                field="category",
                allowed=list(CATEGORY_LABELS),
            )
        handoff_to = _clean(body.get("handoff_to") or body.get("target"), 40)
        if handoff_to is not None:
            handoff_to = handoff_to.lower()
            if handoff_to not in HANDOFF_TARGETS:
                raise DailyValidation(
                    "handoff_to must be one of %s" % (HANDOFF_TARGETS,),
                    field="handoff_to",
                    allowed=list(HANDOFF_TARGETS),
                )
        if kind == "handoff" and not handoff_to:
            raise DailyValidation(
                "handoff 글에는 handoff_to(notion/gpt/gemini)가 필요합니다.", field="handoff_to"
            )
        if kind != "handoff" and handoff_to is not None:
            raise DailyValidation(
                "handoff_to 는 kind=handoff 일 때만 씁니다.", field="handoff_to"
            )
        client_ref = _clean(body.get("client_ref") or body.get("ref"), 120)
        _scan_sensitive({"text": text, "client_ref": client_ref}, "message")
        key = _idem_key(body)
        fingerprint = _fingerprint(
            access.actor, room_name, kind, category, handoff_to, text, client_ref
        )

        if key:
            replay = self._replay_message(key, access.actor, fingerprint)
            if replay is not None:
                return 200, replay

        message_id = "dm_" + secrets.token_hex(10)
        created = db.utc_iso()
        try:
            with db.transaction(self.conn):
                if key:
                    replay = self._replay_message(key, access.actor, fingerprint)
                    if replay is not None:
                        return 200, replay
                cursor = self.conn.execute(
                    "INSERT INTO daily_messages(message_id, room, sender, kind, category, "
                    "handoff_to, text, client_ref, idempotency_key, fingerprint, created_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (message_id, room_name, access.actor, kind, category, handoff_to, text,
                     client_ref, key, fingerprint, created),
                )
                seq = int(cursor.lastrowid)
                db.log_event(
                    self.conn, "daily.message_posted", message_id,
                    {"room": room_name, "sender": access.actor, "kind": kind,
                     "category": category, "handoff_to": handoff_to, "chars": len(text),
                     "seq": seq},
                    actor=access.actor,
                )
        except sqlite3.IntegrityError:
            if not key:
                raise
            replay = self._replay_message(key, access.actor, fingerprint)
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
                "category": category,
                "category_label": CATEGORY_LABELS.get(category or ""),
                "handoff_to": handoff_to,
                "text": text,
                "client_ref": client_ref,
                "created_at": created,
            },
            "idempotent": False,
        }

    def _replay_message(
        self, key: str, actor: str, fingerprint: str
    ) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM daily_messages WHERE idempotency_key=?", (key,)
        ).fetchone()
        if row is None:
            return None
        if row["sender"] != actor or (row["fingerprint"] or "") != fingerprint:
            raise DailyIdempotencyConflict(
                "이미 다른 내용으로 쓰인 idempotency_key 입니다.", idempotency_key=key
            )
        return {
            "room": row["room"],
            "message": self._row_to_message(row),
            "idempotent": True,
        }

    def list_messages(
        self,
        caller: Any,
        since: Any = None,
        limit: Any = 50,
        room: Optional[str] = None,
        category: Optional[str] = None,
        kind: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        room_name = self._require_daily_room(room)
        since_seq = 0
        if since not in (None, ""):
            try:
                since_seq = int(since)
            except (TypeError, ValueError):
                raise DailyValidation("since must be an integer sequence", since=since)
        try:
            limit_n = int(limit if limit not in (None, "") else 50)
        except (TypeError, ValueError):
            raise DailyValidation("limit must be an integer", limit=limit)
        limit_n = max(1, min(200, limit_n))
        clauses = ["room=?", "seq>?"]
        params: List[Any] = [room_name, since_seq]
        if category:
            if category not in CATEGORY_LABELS:
                raise DailyValidation(
                    "unknown category: %r" % category, field="category",
                    allowed=list(CATEGORY_LABELS),
                )
            clauses.append("category=?")
            params.append(category)
        if kind:
            if kind not in MESSAGE_KINDS:
                raise DailyValidation("kind must be one of %s" % (MESSAGE_KINDS,), kind=kind)
            clauses.append("kind=?")
            params.append(kind)
        params.append(limit_n)
        rows = self.conn.execute(
            "SELECT * FROM daily_messages WHERE " + " AND ".join(clauses) +
            " ORDER BY seq LIMIT ?",
            params,
        ).fetchall()
        messages = [self._row_to_message(row) for row in rows]
        next_since = messages[-1]["seq"] if messages else since_seq
        return 200, {
            "room": room_name,
            "messages": messages,
            "count": len(messages),
            "since": since_seq,
            "next_since": next_since,
            "reader": access.as_dict(),
        }

    # ── 일상업무 요약(현황판) ────────────────────────────────
    def summary_payload(self) -> Dict[str, Any]:
        meta = self.conn.execute("SELECT * FROM daily_summary_meta WHERE id=1").fetchone()
        category_rows = self.conn.execute(
            "SELECT * FROM daily_summary ORDER BY category"
        ).fetchall()
        action_rows = self.conn.execute(
            "SELECT * FROM daily_actions ORDER BY "
            "CASE kind WHEN 'deadline' THEN 0 WHEN 'decision' THEN 1 ELSE 2 END, "
            "due_at IS NULL, due_at, created_at"
        ).fetchall()
        categories = []
        for row in category_rows:
            try:
                metrics = json.loads(row["metrics_json"] or "{}")
            except ValueError:
                metrics = {}
            details = metrics.pop(_SSALMUK_DETAILS, None) if row["category"] == "ssalmuk" and isinstance(metrics, dict) else None
            metric_times = metrics.pop(_SSALMUK_METRIC_TIMES, None) if row["category"] == "ssalmuk" and isinstance(metrics, dict) else None
            categories.append({
                "key": row["category"],
                "label": CATEGORY_LABELS.get(row["category"], row["category"]),
                "owner": row["owner"],
                "status": row["status"],
                "status_label": STATUS_LABELS.get(row["status"], row["status"]),
                "headline": row["headline"],
                "metrics": metrics if isinstance(metrics, dict) else {},
                **({"details": details} if isinstance(details, dict) else {}),
                **({"metric_updated_at": metric_times} if isinstance(metric_times, dict) else {}),
                "note": row["note"],
                "updated_at": row["updated_at"],
                "updated_by": row["updated_by"],
            })
        actions = []
        for row in action_rows:
            actions.append({
                "action_id": row["action_id"],
                "kind": row["kind"],
                "kind_label": ACTION_KIND_LABELS.get(row["kind"], row["kind"]),
                "title": row["title"],
                "owner": row["owner"],
                "due_at": row["due_at"],
                "handoff_to": row["handoff_to"],
                "note": row["note"],
                "status": row["status"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "created_by": row["created_by"],
            })
        return {
            "room": ROOM_DAILY,
            "revision": int(meta["revision"]) if meta else 0,
            "generated_at": meta["generated_at"] if meta else None,
            "updated_at": meta["updated_at"] if meta else None,
            "updated_by": meta["updated_by"] if meta else None,
            "note": meta["note"] if meta else None,
            "categories": categories,
            "actions": actions,
            "counts": self._counts(categories, actions),
            "handoffs": self._handoffs(actions),
        }

    @staticmethod
    def _counts(categories: List[Dict[str, Any]],
                actions: List[Dict[str, Any]]) -> Dict[str, Any]:
        now = db.now_ts()
        open_actions = [a for a in actions if a["status"] == "open"]
        due_soon = 0
        for action in open_actions:
            if action["kind"] != "deadline":
                continue
            due = _due_epoch(action["due_at"])
            if due is not None and 0 <= (due - now) <= DUE_SOON_HOURS * 3600:
                due_soon += 1
        return {
            "categories": len(categories),
            "categories_by_status": {
                status: len([c for c in categories if c["status"] == status])
                for status in DAILY_STATUSES
            },
            "open_actions": len(open_actions),
            "deadlines_open": len([a for a in open_actions if a["kind"] == "deadline"]),
            "decisions_open": len([a for a in open_actions if a["kind"] == "decision"]),
            "handoffs_open": len([a for a in open_actions if a["kind"] == "handoff"]),
            "due_within_hours": DUE_SOON_HOURS,
            "due_soon": due_soon,
        }

    @staticmethod
    def _handoffs(actions: List[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
        grouped: Dict[str, List[Dict[str, Any]]] = {target: [] for target in HANDOFF_TARGETS}
        for action in actions:
            target = action.get("handoff_to")
            if action["status"] != "open" or target not in grouped:
                continue
            grouped[target].append({
                "action_id": action["action_id"],
                "title": action["title"],
                "owner": action["owner"],
                "due_at": action["due_at"],
                "note": action["note"],
            })
        return grouped

    def get_summary(self, caller: Any) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller)
        return 200, {"summary": self.summary_payload(), "reader": access.as_dict()}

    def _parse_category(self, item: Any) -> Dict[str, Any]:
        if not isinstance(item, Mapping):
            raise DailyValidation("categories 의 각 항목은 객체여야 합니다.")
        key = _clean(item.get("key") or item.get("category"), 40)
        if key not in CATEGORY_LABELS:
            raise DailyValidation(
                "unknown category: %r (허용: %s)" % (key, ", ".join(CATEGORY_LABELS)),
                field="categories.key",
                allowed=list(CATEGORY_LABELS),
            )
        owner = _clean(item.get("owner"), 40) or CATEGORY_OWNERS[key]
        if owner not in REPORT_WRITERS:
            raise DailyValidation(
                "카테고리 담당자는 %s 중 한 명이어야 합니다." % (REPORT_WRITERS,),
                field="categories.owner",
            )
        status = str(item.get("status") or "in_progress").strip().lower()
        if status not in DAILY_STATUSES:
            raise DailyValidation(
                "status must be one of %s" % (DAILY_STATUSES,), field="categories.status"
            )
        headline = _clean(item.get("headline"), MAX_HEADLINE_CHARS)
        if item.get("headline") is not None and len(str(item.get("headline")).strip()) > MAX_HEADLINE_CHARS:
            raise DailyValidation(
                "headline 이 너무 깁니다(%d > %d)"
                % (len(str(item.get("headline")).strip()), MAX_HEADLINE_CHARS),
                field="categories.headline",
            )
        if not headline:
            raise DailyValidation("카테고리 %s 의 headline(한 줄 현황)이 필요합니다." % key,
                                  field="categories.headline")
        metrics_raw = item.get("metrics") or {}
        if not isinstance(metrics_raw, Mapping):
            raise DailyValidation("metrics 는 객체여야 합니다.", field="categories.metrics")
        if len(metrics_raw) > MAX_METRIC_KEYS:
            raise DailyValidation(
                "metrics 항목이 너무 많습니다(%d > %d)" % (len(metrics_raw), MAX_METRIC_KEYS),
                field="categories.metrics",
            )
        metrics: Dict[str, Any] = {}
        for mkey, mvalue in metrics_raw.items():
            name = _clean(mkey, 40)
            if not name:
                continue
            if isinstance(mvalue, bool):
                metrics[name] = mvalue
            elif isinstance(mvalue, int):
                metrics[name] = mvalue
            elif isinstance(mvalue, float):
                metrics[name] = mvalue
            elif mvalue is None:
                metrics[name] = None
            else:
                metrics[name] = str(mvalue)[:MAX_METRIC_STR_CHARS]
        if key == "ssalmuk":
            metrics = _ssalmuk_metrics(metrics_raw)
            if "details" in item:
                metrics[_SSALMUK_DETAILS] = _ssalmuk_details(item["details"])
        note = _clean(item.get("note"), MAX_NOTE_CHARS)
        return {
            "key": key,
            "owner": owner,
            "status": status,
            "headline": headline,
            "metrics": metrics,
            "note": note,
        }

    @staticmethod
    def _auto_action_id(actor: str, owner: Optional[str], kind: str, title: str) -> str:
        """자동 생성 액션 ID — **보고 주체**까지 넣어 서로 덮어쓰지 않게 한다.

        피클1·피클2(또는 대표)가 같은 제목("예약 확인")의 액션을 각자 올려도
        `sha1(actor|owner|kind|title)` 이 달라 별도 행으로 유지된다(QA Major 2).
        """
        seed = "%s|%s|%s|%s" % (actor, owner or "", kind, title)
        return "act_" + hashlib.sha1(seed.encode("utf-8")).hexdigest()[:16]

    def _parse_action(self, item: Any, actor: str = "") -> Dict[str, Any]:
        if not isinstance(item, Mapping):
            raise DailyValidation("actions 의 각 항목은 객체여야 합니다.")
        kind = str(item.get("kind") or "").strip().lower()
        if kind not in ACTION_KINDS:
            raise DailyValidation(
                "action kind must be one of %s" % (ACTION_KINDS,),
                field="actions.kind",
                allowed=list(ACTION_KINDS),
            )
        title = _clean(item.get("title"), MAX_TITLE_CHARS)
        if not title:
            raise DailyValidation("action title 이 필요합니다.", field="actions.title")
        owner = _clean(item.get("owner"), 40)
        if owner is not None and not _ACCOUNT_RE.match(owner):
            raise DailyValidation("invalid action owner: %r" % owner, field="actions.owner")
        due_at = _parse_due(item.get("due_at"))
        handoff_to = _clean(item.get("handoff_to") or item.get("target"), 20)
        if handoff_to is not None:
            handoff_to = handoff_to.lower()
            if handoff_to not in HANDOFF_TARGETS:
                raise DailyValidation(
                    "handoff_to must be one of %s" % (HANDOFF_TARGETS,),
                    field="actions.handoff_to",
                    allowed=list(HANDOFF_TARGETS),
                )
        if kind == "handoff" and not handoff_to:
            raise DailyValidation(
                "협업 인계 항목에는 handoff_to(notion/gpt/gemini)가 필요합니다.",
                field="actions.handoff_to",
            )
        if kind != "handoff" and handoff_to is not None:
            raise DailyValidation(
                "handoff_to 는 kind=handoff 항목에만 씁니다.", field="actions.handoff_to"
            )
        status = str(item.get("status") or "open").strip().lower()
        if status not in ACTION_STATUSES:
            raise DailyValidation(
                "action status must be one of %s" % (ACTION_STATUSES,),
                field="actions.status",
            )
        note = _clean(item.get("note"), MAX_NOTE_CHARS)
        action_id = _clean(item.get("action_id"), 60)
        if action_id is None:
            action_id = self._auto_action_id(actor, owner, kind, title)
        elif not _ACTION_ID_RE.match(action_id):
            raise DailyValidation(
                "action_id 는 act_ + 영숫자 6~40자여야 합니다: %r" % action_id,
                field="actions.action_id",
            )
        _scan_sensitive({"title": title, "note": note, "owner": owner}, "actions")
        return {
            "action_id": action_id,
            "kind": kind,
            "title": title,
            "owner": owner,
            "due_at": due_at,
            "handoff_to": handoff_to,
            "note": note,
            "status": status,
        }

    def post_summary(self, caller: Any, body: Mapping[str, Any]) -> Tuple[int, Dict[str, Any]]:
        access = self.access_for(caller, write=True)
        if not access.can_write_summary:
            raise DailySummaryWriteForbidden(
                "일상업무 현황판 쓰기는 보고 주체(피클1·피클2·대표)만 가능합니다. "
                "협업 계정은 댓글·인계로 남겨 주세요.",
                actor=access.actor,
                role=access.role,
            )
        body = dict(body or {})
        self._reject_identity_spoof(body, access.actor)
        mode = str(body.get("mode") or "merge").strip().lower()
        if mode not in ("merge", "replace"):
            raise DailyValidation("mode must be merge or replace", field="mode")
        raw_categories = body.get("categories") or []
        raw_actions = body.get("actions") or []
        if not isinstance(raw_categories, list):
            raise DailyValidation("categories 는 배열이어야 합니다.", field="categories")
        if not isinstance(raw_actions, list):
            raise DailyValidation("actions 는 배열이어야 합니다.", field="actions")
        if mode == "replace" and not raw_categories:
            raise DailyValidation(
                "replace 에는 categories 가 최소 1개 필요합니다.", field="categories"
            )
        categories = [self._parse_category(item) for item in raw_categories]
        actions = [self._parse_action(item, access.actor) for item in raw_actions]
        for item in categories:
            _scan_sensitive({"headline": item["headline"], "note": item["note"],
                             "metrics": item["metrics"]}, "categories")
        keys = [item["key"] for item in categories]
        if len(keys) != len(set(keys)):
            raise DailyValidation("같은 카테고리가 두 번 들어왔습니다.", field="categories")
        ids = [item["action_id"] for item in actions]
        if len(ids) != len(set(ids)):
            raise DailyValidation("같은 action_id 가 두 번 들어왔습니다.", field="actions")
        note = _clean(body.get("note"), MAX_NOTE_CHARS)
        _scan_sensitive({"note": note}, "summary")
        generated_at = _clean(body.get("generated_at"), 40) or db.utc_iso()
        fingerprint = _fingerprint(
            mode,
            json.dumps(categories, ensure_ascii=False, sort_keys=True),
            json.dumps(actions, ensure_ascii=False, sort_keys=True),
            note,
            *([datetime.now(LOCAL_TZ).date().isoformat()] if "ssalmuk" in keys else []),
        )
        meta = self.conn.execute("SELECT * FROM daily_summary_meta WHERE id=1").fetchone()
        if (
            meta is not None
            and meta["fingerprint"] == fingerprint
            and (meta["updated_by"] or "") == access.actor
        ):
            return 200, {
                "summary": self.summary_payload(),
                "mode": mode,
                "unchanged": True,
            }

        now = db.utc_iso()
        revision = int(meta["revision"]) if meta else 0
        with db.transaction(self.conn):
            if mode == "replace":
                keep = "(" + ",".join("?" for _ in categories) + ")" if categories else "('')"
                self.conn.execute(
                    "DELETE FROM daily_summary WHERE category NOT IN " + keep,
                    [item["key"] for item in categories] if categories else [],
                )
                keep_actions = "(" + ",".join("?" for _ in actions) + ")" if actions else "('')"
                self.conn.execute(
                    "DELETE FROM daily_actions WHERE action_id NOT IN " + keep_actions,
                    [item["action_id"] for item in actions] if actions else [],
                )
            for item in categories:
                stored_metrics = item["metrics"]
                if item["key"] == "ssalmuk" and mode == "merge":
                    old = self.conn.execute("SELECT metrics_json FROM daily_summary WHERE category=?", ("ssalmuk",)).fetchone()
                    previous = json.loads(old["metrics_json"]) if old else {}
                    previous = previous if isinstance(previous, dict) else {}
                    stored_metrics = {**previous, **stored_metrics}
                    if _SSALMUK_DETAILS in item["metrics"]:
                        stored_metrics[_SSALMUK_DETAILS] = {**(previous.get(_SSALMUK_DETAILS) or {}), **item["metrics"][_SSALMUK_DETAILS]}
                if item["key"] == "ssalmuk":
                    stamps = stored_metrics.get(_SSALMUK_METRIC_TIMES, {})
                    stored_metrics = {**stored_metrics, _SSALMUK_METRIC_TIMES: {**stamps, **{k: now for k in item["metrics"] if k != _SSALMUK_DETAILS}}}
                if item["key"] == "ssalmuk" and "joined_panels" in stored_metrics and "total_panels" in stored_metrics and stored_metrics["joined_panels"] > stored_metrics["total_panels"]:
                    raise DailyValidation("가입 패널 수가 전체 패널 수를 초과합니다.", field="categories.metrics.joined_panels")
                self.conn.execute(
                    "INSERT INTO daily_summary(category, owner, status, headline, metrics_json, "
                    "note, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?) "
                    "ON CONFLICT(category) DO UPDATE SET owner=excluded.owner, "
                    "status=excluded.status, headline=excluded.headline, "
                    "metrics_json=excluded.metrics_json, note=excluded.note, "
                    "updated_at=excluded.updated_at, updated_by=excluded.updated_by",
                    (item["key"], item["owner"], item["status"], item["headline"],
                     json.dumps(stored_metrics, ensure_ascii=False, sort_keys=True),
                     item["note"], now, access.actor),
                )
            for item in actions:
                self.conn.execute(
                    "INSERT INTO daily_actions(action_id, kind, title, owner, due_at, handoff_to, "
                    "note, status, created_at, updated_at, created_by) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?) "
                    "ON CONFLICT(action_id) DO UPDATE SET kind=excluded.kind, "
                    "title=excluded.title, owner=excluded.owner, due_at=excluded.due_at, "
                    "handoff_to=excluded.handoff_to, note=excluded.note, "
                    "status=excluded.status, updated_at=excluded.updated_at",
                    (item["action_id"], item["kind"], item["title"], item["owner"],
                     item["due_at"], item["handoff_to"], item["note"], item["status"],
                     now, now, access.actor),
                )
            self.conn.execute(
                "INSERT INTO daily_summary_meta(id, revision, generated_at, updated_at, "
                "updated_by, note, fingerprint) VALUES (1,?,?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, "
                "generated_at=excluded.generated_at, updated_at=excluded.updated_at, "
                "updated_by=excluded.updated_by, note=excluded.note, "
                "fingerprint=excluded.fingerprint",
                (revision + 1, generated_at, now, access.actor, note, fingerprint),
            )
            db.log_event(
                self.conn, "daily.summary_saved", "daily",
                {"revision": revision + 1, "mode": mode,
                 "categories": len(categories), "actions": len(actions)},
                actor=access.actor,
            )
        return 201, {
            "summary": self.summary_payload(),
            "mode": mode,
            "unchanged": False,
        }

    # ── 계약 메타 ────────────────────────────────────────────
    def contract_payload(self) -> Dict[str, Any]:
        return {
            "room": ROOM_DAILY,
            "room_label": "일상업무 보고창",
            "purpose": (
                "피클1·피클2의 기존 일상 업무만 모아 보고받고, 그 보고를 기준으로 "
                "Notion·GPT가 일정·문서·자동화 협업을 이어간다."
            ),
            "rules": {
                "readers": ["owner", "active_agent", "legacy_shared_key_read_only"],
                "report_writers": list(REPORT_WRITERS),
                "collab_writers": list(COLLAB_WRITERS),
                "summary_writers": list(SUMMARY_WRITERS),
                "report_kind_requires_report_writer": True,
                "other_active_accounts": "read_only",
                "legacy_shared_key_read_only": True,
                "legacy_shared_key_write_forbidden": True,
                "legacy_shared_key_credential": "JHQ_V3_LEGACY_API_KEY",
                "identity_from_key_only": True,
                "message_kinds": list(MESSAGE_KINDS),
                "max_text_chars": MAX_TEXT_CHARS,
                "summary_modes": ["merge", "replace"],
                "summary_default_mode": "merge",
                "idempotency": "same idempotency_key replays the stored result (no duplicate row)",
            },
            "categories": category_catalog(),
            "ssalmuk": {
                "version": 1,
                "writers": ["jihun", "pickle1", "pickle2"],
                "mode": "merge",
                "numeric_metrics": sorted(_SSALMUK_NUMBERS),
                "array_metrics": {"withdrawable_panels": "string[]"},
                "details": {"panels": ["name", "status", "points", "threshold", "progress"],
                            "events": ["title", "prize", "announce"]},
                "max_collection_items": 100,
                "merge_semantics": "omitted fields preserved; supplied arrays replace collection",
                "metric_updated_at": "server receipt time, not independent observation evidence",
                "timezone": "Asia/Seoul",
            },
            "statuses": [{"key": s, "label": STATUS_LABELS[s]} for s in DAILY_STATUSES],
            "action_kinds": [
                {"key": k, "label": ACTION_KIND_LABELS[k]} for k in ACTION_KINDS
            ],
            "handoff_targets": list(HANDOFF_TARGETS),
            "due_soon_hours": DUE_SOON_HOURS,
            "privacy": {
                "sensitive_value_detected": [name for name, _ in _SENSITIVE_PATTERNS],
                "rule": (
                    "실주소·전화번호·계좌·카드·주민번호·사례 대상자 개인정보는 저장하지 않는다. "
                    "비식별 요약(건수·상태)만 쓴다."
                ),
            },
            "endpoints": {
                "messages_get": "GET /api/rooms/daily/messages?since=&limit=&category=&kind=",
                "messages_post": "POST /api/rooms/daily/messages",
                "messages_unified_get": "GET /api/messages?room=daily",
                "messages_unified_post": "POST /api/messages (body room=daily)",
                "summary_get": "GET /api/daily/summary",
                "summary_post": "POST /api/daily/summary (mode=merge|replace)",
                "contract": "GET /api/rooms/daily/contract",
            },
            "source": "lounge #246 (2026-11-29 대표 지시)",
        }


__all__ = [
    "ROOM_DAILY",
    "CATEGORIES",
    "CATEGORY_LABELS",
    "MESSAGE_KINDS",
    "DAILY_STATUSES",
    "ACTION_KINDS",
    "HANDOFF_TARGETS",
    "REPORT_WRITERS",
    "COLLAB_WRITERS",
    "SUMMARY_WRITERS",
    "DailyError",
    "DailyUnauthorized",
    "DailyLegacyKeyForbidden",
    "DailyAccountNotActive",
    "DailyIdentitySpoof",
    "DailyWriterNotAllowed",
    "DailyReportKindForbidden",
    "DailySummaryWriteForbidden",
    "DailyValidation",
    "DailySensitiveValue",
    "DailyNotFound",
    "DailyConflict",
    "DailyIdempotencyConflict",
    "DailyAccess",
    "DailyRoomService",
    "ensure_schema",
    "category_catalog",
]
