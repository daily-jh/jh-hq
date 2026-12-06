"""JH-HQ V3.0 — staging SQLite 공통 계층.

`v3/` 모듈(registry·router·lease·budget·worker_runner)은 이 파일 하나로 같은
스테이징 DB를 공유한다. 표준 라이브러리(sqlite3)만 쓰며 외부 네트워크 호출은 없다.

안전 원칙
    · 운영 데이터(`/var/lib/jhq/` 아래 JSON·artifacts)에는 절대 닿지 않는다.
      DB 경로가 `/var/lib/jhq/staging/` 밖이면 즉시 거부한다.
    · 비밀키·토큰은 DB에 넣지 않는다. 이벤트 payload는 기록 전에 `redact()`를 거친다.
    · 파일 확장자는 `.sqlite3`만 허용해 운영 JSON과 섞이지 않게 한다.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

SCHEMA_VERSION = 1

PRODUCTION_PREFIX = "/var/lib/jhq/"
STAGING_PREFIX = "/var/lib/jhq/staging/"

# 키 이름에 이 조각이 들어가면 값은 저장하지 않고 마스킹한다.
_SECRET_KEY_HINTS = (
    "api_key", "apikey", "api-key", "secret", "password", "passwd",
    "authorization", "bearer", "private_key",
)

# `token` 은 마스킹하지만 `tokens`(토큰 수)·`max_tokens`·`token_cap`(한도) 같은
# 계량·한도 필드는 숫자일 뿐 비밀이 아니다(F-07). 정확한 이름 또는 `*_token` 접미사만 비밀로 본다.
_SECRET_TOKEN_NAMES = (
    "token", "access_token", "refresh_token", "id_token", "session_token",
    "auth_token", "bearer_token", "api_token",
)

# camelCase 경계: `refreshToken` → `refresh_token`, `APIKey` → `API_Key`.
_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")


class ClockOverrideNotAllowed(RuntimeError):
    """테스트 전용 시계 주입이 금지된 경로에서 `now` 를 넘겼을 때(F-05)."""

    code = "clock_override_not_allowed"


class DbPathError(ValueError):
    """운영 경로·비 SQLite 경로를 V3 DB로 쓰려 할 때."""


def utc_iso(ts: Optional[float] = None) -> str:
    """epoch seconds → ISO-8601 UTC(Z). 표시용이며 저장 판정은 epoch로 한다."""
    moment = datetime.fromtimestamp(now_ts() if ts is None else ts, tz=timezone.utc)
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


def now_ts() -> float:
    return datetime.now(tz=timezone.utc).timestamp()


def resolve_now(now: Optional[float] = None, allow_override: bool = False) -> float:
    """라우팅·검증용 시계(F-05).

    · `now` 를 주지 않으면 항상 **실시간**이다.
    · 테스트가 시각을 고정하려면 `allow_override=True` 로 만든 객체에서만 넘길 수 있다.
      운영·외부 경로에서 `now` 를 받아 시계를 흔들면, 만료된 검증을 '방금 검증됨'으로
      만들거나 한도 창을 옮겨 실제 비용을 숨길 수 있으므로 기본값은 **거부**다.
    """
    if now is None:
        return now_ts()
    if not allow_override:
        raise ClockOverrideNotAllowed(
            "now 는 테스트 전용입니다. 운영 경로는 실시간 시계를 쓰고, "
            "테스트는 allow_clock_override=True 로 만든 객체에서만 시각을 고정하세요."
        )
    try:
        value = float(now)
    except (TypeError, ValueError):
        raise ClockOverrideNotAllowed("now 는 숫자(epoch seconds)여야 합니다: %r" % (now,))
    if not math.isfinite(value):
        raise ClockOverrideNotAllowed("now 는 유한한 숫자여야 합니다: %r" % (now,))
    return value


def guard_db_path(db_path: str) -> str:
    """V3 DB 경로 허용 범위를 강제한다.

    운영 서버는 :8787/:8788 이 JSON 파일을 쓰고, V3 스테이징은 별도 SQLite를 쓴다.
    `/var/lib/jhq/` 아래라도 `staging/` 하위가 아니면 운영 데이터와 같은 자리이므로 거부한다.
    """
    if not db_path or not str(db_path).strip():
        raise DbPathError("db_path is required")
    resolved = str(Path(db_path).expanduser().resolve())
    if resolved.startswith(PRODUCTION_PREFIX) and not resolved.startswith(STAGING_PREFIX):
        raise DbPathError(
            "V3 DB는 /var/lib/jhq/ 아래에서도 staging/ 하위에만 만들 수 있습니다: %s"
            % resolved
        )
    if not resolved.endswith(".sqlite3"):
        raise DbPathError("V3 DB 파일 확장자는 .sqlite3 여야 합니다: %s" % resolved)
    return resolved


def connect(db_path: str, create: bool = True) -> sqlite3.Connection:
    """스테이징 DB 연결. 스키마가 없으면 만든다(멱등)."""
    path = guard_db_path(db_path)
    parent = Path(path).parent
    if create:
        parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=10000")
    ensure_schema(conn)
    return conn


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_events (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    type         TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    actor        TEXT NOT NULL DEFAULT 'system',
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    account_id  TEXT PRIMARY KEY,
    title       TEXT NOT NULL DEFAULT '',
    online      INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roster_roles (
    role_id           TEXT PRIMARY KEY,
    account_id        TEXT NOT NULL,
    title             TEXT NOT NULL DEFAULT '',
    scope             TEXT NOT NULL DEFAULT '',
    capabilities_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS model_slots (
    slot_id                          TEXT PRIMARY KEY,
    provider                         TEXT NOT NULL,
    model_label                      TEXT NOT NULL,
    tier                             TEXT NOT NULL,
    pool_id                          TEXT NOT NULL,
    state                            TEXT NOT NULL DEFAULT 'candidate',
    verified_at                      REAL,
    verification_json                TEXT,
    unit_cost_micros_per_1k_tokens   INTEGER NOT NULL DEFAULT 0,
    max_tokens_per_job               INTEGER NOT NULL DEFAULT 0,
    weight                           INTEGER NOT NULL DEFAULT 100,
    execution_env                    TEXT NOT NULL DEFAULT 'staging',
    created_at                       TEXT NOT NULL,
    updated_at                       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS slot_roles (
    slot_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    PRIMARY KEY (slot_id, role_id),
    FOREIGN KEY (slot_id) REFERENCES model_slots(slot_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS workers (
    worker_id      TEXT PRIMARY KEY,
    slot_id        TEXT NOT NULL,
    execution_env  TEXT NOT NULL DEFAULT 'staging',
    concurrency    INTEGER NOT NULL DEFAULT 1,
    state          TEXT NOT NULL DEFAULT 'candidate',
    parent_account TEXT,
    last_seen      REAL,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    FOREIGN KEY (slot_id) REFERENCES model_slots(slot_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS verification_attempts (
    attempt_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_id      TEXT NOT NULL,
    ok           INTEGER NOT NULL,
    provider     TEXT NOT NULL,
    evidence_json TEXT NOT NULL DEFAULT '{}',
    error        TEXT,
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_pools (
    pool_id             TEXT PRIMARY KEY,
    window              TEXT NOT NULL,
    utc_offset_hours    INTEGER NOT NULL DEFAULT 0,
    token_cap           INTEGER,
    cost_cap_micros     INTEGER,
    enabled             INTEGER NOT NULL DEFAULT 1,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_usage (
    pool_id     TEXT NOT NULL,
    window_key  TEXT NOT NULL,
    tokens      INTEGER NOT NULL DEFAULT 0,
    cost_micros INTEGER NOT NULL DEFAULT 0,
    job_count   INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (pool_id, window_key)
);

CREATE TABLE IF NOT EXISTS budget_reservations (
    reservation_id TEXT PRIMARY KEY,
    pool_id        TEXT NOT NULL,
    window_key     TEXT NOT NULL,
    tokens         INTEGER NOT NULL,
    cost_micros    INTEGER NOT NULL,
    status         TEXT NOT NULL DEFAULT 'reserved',
    created_at     TEXT NOT NULL,
    settled_at     TEXT
);

CREATE TABLE IF NOT EXISTS leases (
    lease_id     TEXT PRIMARY KEY,
    job_key      TEXT NOT NULL,
    worker_id    TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'active',
    attempts     INTEGER NOT NULL DEFAULT 1,
    ttl_seconds  REAL NOT NULL DEFAULT 60,
    acquired_at  REAL NOT NULL,
    heartbeat_at REAL NOT NULL,
    expires_at   REAL NOT NULL,
    ended_at     REAL,
    last_error   TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_leases_active_job
    ON leases(job_key) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS ix_leases_job ON leases(job_key, acquired_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    idem_key     TEXT PRIMARY KEY,
    fingerprint  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'in_progress',
    attempts     INTEGER NOT NULL DEFAULT 1,
    lease_id     TEXT,
    result_json  TEXT,
    error        TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

-- V3-07: 메시지 수신·열람·ACK 영속 기록 -------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
    message_id      TEXT PRIMARY KEY,
    room            TEXT NOT NULL,
    sender          TEXT NOT NULL,
    recipients_json TEXT NOT NULL DEFAULT '[]',
    text_digest     TEXT,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_receipts (
    message_id      TEXT NOT NULL,
    recipient       TEXT NOT NULL,
    delivered_at    TEXT,
    seen_at         TEXT,
    seen_source     TEXT,
    acked_at        TEXT,
    work_status     TEXT,
    work_updated_at TEXT,
    note            TEXT,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (message_id, recipient),
    FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS receipt_idempotency (
    idem_key    TEXT PRIMARY KEY,
    actor       TEXT NOT NULL,
    message_id  TEXT NOT NULL,
    action      TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipt_client_events (
    client_event_id TEXT PRIMARY KEY,
    message_id      TEXT NOT NULL,
    recipient       TEXT NOT NULL,
    source          TEXT NOT NULL,
    created_at      TEXT NOT NULL
);

INSERT OR IGNORE INTO schema_meta(key, value) VALUES ('schema_version', '1');
"""


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA_SQL)


@contextmanager
def transaction(conn: sqlite3.Connection, *, join_existing: bool = False):
    """Atomic write transaction; explicit inner savepoint only when requested."""
    if join_existing:
        if not conn.in_transaction:
            raise RuntimeError("join_existing requires an outer transaction")
        conn.execute("SAVEPOINT jhq_inner_write")
        try:
            yield conn
        except BaseException:
            conn.execute("ROLLBACK TO jhq_inner_write")
            conn.execute("RELEASE jhq_inner_write")
            raise
        else:
            conn.execute("RELEASE jhq_inner_write")
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
        raise


def _mask(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: ("***" if _is_secret_key(k) else _mask(v)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_mask(v) for v in value]
    if isinstance(value, str):
        return value if len(value) <= 400 else value[:400] + "…"
    return value


def _normalise_key(key: Any) -> str:
    """키 이름을 snake_case 소문자로 정규화한다(F-11).

    `refreshToken`·`apiKey`·`secretKey`·`APIKey` 같은 camelCase 표기가
    감사로그 마스킹을 그냥 지나가던 문제를 막는다.
    """
    raw = str(key).strip()
    spaced = _CAMEL_BOUNDARY.sub("_", raw)
    return re.sub(r"[-\s.]+|__+", "_", spaced).strip("_").lower()


def _is_secret_key(key: Any) -> bool:
    low = _normalise_key(key)
    if not low:
        return False
    if any(hint in low for hint in _SECRET_KEY_HINTS):
        return True
    if low in _SECRET_TOKEN_NAMES:
        return True
    # provider_token, telegram_token 처럼 토큰 보유를 뜻하는 접미사만 잡는다.
    # tokens / max_tokens / token_cap / token_count / total_token_count 는 계량값이므로 지우지 않는다.
    if low.endswith("_token"):
        return True
    # access_token_value 처럼 토큰 이름이 앞에 붙은 복합 키도 비밀로 본다.
    # (`token` 한 단어짜리 이름은 제외 — token_count/token_cap 같은 계량 키를 지키기 위해)
    return any(
        name.count("_") >= 1 and low.startswith(name + "_")
        for name in _SECRET_TOKEN_NAMES
    )


def redact(value: Any) -> Any:
    """이벤트·검증 증적에서 비밀키로 보이는 필드 값을 지운다."""
    return _mask(value)


def log_event(
    conn: sqlite3.Connection,
    event_type: str,
    aggregate_id: str,
    payload: Optional[Dict[str, Any]] = None,
    actor: str = "system",
    created_at: Optional[str] = None,
) -> None:
    """V3 내부 감사 이벤트. payload는 저장 전에 redact한다."""
    conn.execute(
        "INSERT INTO v3_events(type, aggregate_id, actor, payload_json, created_at) "
        "VALUES (?,?,?,?,?)",
        (
            str(event_type)[:80],
            str(aggregate_id)[:120],
            str(actor)[:60],
            json.dumps(redact(payload or {}), ensure_ascii=False, sort_keys=True),
            created_at or utc_iso(),
        ),
    )


def events_since(conn: sqlite3.Connection, since: int = 0, limit: int = 200) -> list:
    rows = conn.execute(
        "SELECT seq, type, aggregate_id, actor, payload_json, created_at "
        "FROM v3_events WHERE seq > ? ORDER BY seq LIMIT ?",
        (int(since), max(1, min(1000, int(limit)))),
    ).fetchall()
    return [
        {
            "seq": r["seq"],
            "type": r["type"],
            "aggregate_id": r["aggregate_id"],
            "actor": r["actor"],
            "payload": json.loads(r["payload_json"] or "{}"),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def table_names(conn: sqlite3.Connection) -> Iterable[str]:
    for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
        yield row["name"]
