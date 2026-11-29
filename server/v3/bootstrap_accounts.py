"""JH-HQ V3.0 — 새 staging SQLite 계정 활동 상태 초기화(실제 역할 키 증거 기반).

왜 필요한가 (GPT #291 치명 지적)
    `daily_room.py`·`review_room.py` 의 `account_state()` 는 `account_access` 에 명시 기록이
    없으면 `accounts.online` 을 보고, 그것도 없으면 `candidate`(닫힌 기본값)로 판정한다.
    새로 만든 SQLite 에는 두 표가 비어 있어서, 역할 키로 인증은 되지만 대표를 제외한
    피클1·피클2·GPT·Notion·Gemini 가 전부 `candidate` → **403** 이 된다. 즉 설치 직후
    보고창은 계약(`contract`)만 200 이고 실제 조회·작성은 막힌다.

    그래서 설치 스크립트는 이 모듈을 한 번 돌려 **실제 역할 키가 서버 환경에 존재한다는
    증거가 있는 계정만** `active` 로 등록한다. 키가 없는 계정은 등록하지 않는다
    (일괄 `active` 위조 금지 — GPT #291).

증거로 인정하는 변수 (값은 읽기만 하고 절대 출력·로그·DB에 남기지 않는다)
    · `JHQ_V3_ROLE_KEY_<ACTOR>`  V3 자체 역할 키
    · `JHQ_KEY_<ACTOR>`          기존 :8788 `jhq-upgrade` 의 역할 키(같은 사람의 같은 키)
    · `JHQ_KEYS`                 기존 :8788 형식의 JSON(`{"pickle1": {"key": "..."}}`)

중단(아무것도 쓰지 않음) 조건
    · 비어 있거나 너무 짧은 키(< `MIN_KEY_LENGTH`)
    · 서로 다른 두 계정이 같은 키 값을 쓰는 경우 — 누가 썼는지 증거가 될 수 없다
    · 역할 키가 `JHQ_V3_LEGACY_API_KEY`(공용키)와 같은 값 — 공용키가 특정 사람으로 인증된다

운영자 결정은 덮지 않는다
    · 이미 `suspended`/`retired` 로 기록된 계정은 `--force` 없이는 건드리지 않는다.
    · `candidate`/`offline`(설치 전 기본값)은 `active` 로 올린다 — 이번 설치의 목적이다.

CLI
    python3 -m v3.bootstrap_accounts [--env-file /etc/jhq/v3.env] [--db ...]
                                     [--dry-run] [--json] [--force] [--include-extra]
    종료코드: 0 성공 · 2 검증 실패(충돌·짧은 키) · 3 등록할 키 증거가 없음
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import sqlite3
import sys
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from . import db

# 일상업무 보고창에서 실제로 쓰는 계정(대표·보고 주체·협업). 여섯만 기본 대상이다.
PRIMARY_ACCOUNTS: Tuple[str, ...] = ("jihun", "pickle1", "pickle2", "gpt", "notion", "gemini")
# 키가 있어도 기본 등록 대상이 아닌 계정(읽기 전용 참고용). 필요하면 --include-extra.
EXTRA_ACCOUNTS: Tuple[str, ...] = ("claude",)

# 설치 스크립트가 **새로 만든(검증되지 않은) 키**로는 원칙적으로 active 로 올리지 않는다.
# 예외는 대표 승인 범위의 보고 주체 세 계정뿐이다(이 셋이 없으면 보고창에 쓸 사람이 없다).
# 그 밖의 계정(gpt·notion·gemini 등)은 기존 env(:8788 upgrade.env 등)에 실제로 있던 키일 때만 등록한다.
APPROVED_GENERATED_ACCOUNTS: Tuple[str, ...] = ("jihun", "pickle1", "pickle2")

ACCOUNT_TITLES: Dict[str, str] = {
    "jihun": "대표",
    "pickle1": "피클1 과장",
    "pickle2": "피클2 품질검수 과장",
    "gpt": "GPT 부장",
    "notion": "Notion",
    "gemini": "Gemini",
    "claude": "Claude",
}

# http_api.Authenticator 는 역할 키를 legacy 공용키보다 먼저 매칭하므로, 같은 값이면
# 공용키의 '익명·읽기전용' 성질이 사라진다. 그래서 여기서 막는다.
LEGACY_ENV_NAME = "JHQ_V3_LEGACY_API_KEY"

MIN_KEY_LENGTH = 16
MAX_KEY_LENGTH = 512

STATE_ACTIVE = "active"
STATE_CANDIDATE = "candidate"
STATE_OFFLINE = "offline"
STATE_SUSPENDED = "suspended"
STATE_RETIRED = "retired"

# 설치 전 기본값 — 덮어써도 되는 상태(운영자 정지 표시가 아니다).
_OVERWRITABLE_STATES = (STATE_CANDIDATE, STATE_OFFLINE)
# 운영자 결정 — --force 없이는 건드리지 않는다.
_OPERATOR_STATES = (STATE_SUSPENDED, STATE_RETIRED)


class BootstrapError(Exception):
    """초기화를 중단해야 하는 조건(아무것도 쓰지 않았다)."""

    code = "bootstrap_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail

    def payload(self) -> Dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.detail}


@dataclass(frozen=True)
class KeyEvidence:
    """한 계정의 역할 키 증거. `source` 는 변수 이름이고 값은 담지 않는다(출력용)."""

    actor: str
    source: str
    value: str = field(repr=False)
    origin: str = "env"

    @property
    def length(self) -> int:
        return len(self.value)

    def as_public_dict(self) -> Dict[str, Any]:
        return {"actor": self.actor, "source": self.source, "length": self.length,
                "origin": self.origin}


def _same(left: str, right: str) -> bool:
    return hmac.compare_digest(str(left).encode("utf-8"), str(right).encode("utf-8"))


def read_env_sources(paths: Iterable[Any]) -> Dict[str, str]:
    """env 파일들을 순서대로 읽어 합친다(뒤 파일 우선). 주석·빈 줄은 무시."""
    merged: Dict[str, str] = {}
    for path in paths or ():
        if not path:
            continue
        text = _read_text(path)
        if text is None:
            continue
        for name, value in parse_env_text(text):
            merged[name] = value
    return merged


def _read_text(path: Any) -> Optional[str]:
    from pathlib import Path

    file_path = Path(path)
    if not file_path.is_file():
        return None
    return file_path.read_text(encoding="utf-8", errors="replace")


def parse_env_text(text: str) -> List[Tuple[str, str]]:
    """`KEY=VALUE` 줄을 순서대로 돌려준다(따옴표 제거, 주석·빈 줄 제외)."""
    out: List[Tuple[str, str]] = []
    for raw in str(text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, _, value = line.partition("=")
        name = name.strip()
        if not name:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        out.append((name, value))
    return out


def role_key_from_json(values: Mapping[str, str], actor: str) -> Optional[Tuple[str, str]]:
    """`JHQ_KEYS` JSON 에서 actor 키를 찾는다(값은 돌려주되 출력하지 않는다)."""
    raw = str(values.get("JHQ_KEYS") or "").strip()
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(parsed, dict):
        return None
    entry = parsed.get(actor)
    if isinstance(entry, str):
        value = entry.strip()
    elif isinstance(entry, dict):
        value = str(entry.get("key") or "").strip()
    else:
        return None
    if not value:
        return None
    return ("JHQ_KEYS[%s]" % actor, value)


def merged_values(environ: Optional[Mapping[str, str]] = None,
                  env_files: Sequence[Any] = ()) -> Dict[str, str]:
    """env 파일들 → 프로세스 환경 순으로 합친 값(프로세스 환경 우선)."""
    values = read_env_sources(env_files)
    source = environ if environ is not None else os.environ
    values.update({str(k): str(v) for k, v in source.items()})
    return values


def collect_evidence(
    environ: Optional[Mapping[str, str]] = None,
    env_files: Sequence[Any] = (),
    accounts: Sequence[str] = PRIMARY_ACCOUNTS,
) -> Tuple[Dict[str, KeyEvidence], List[str]]:
    """환경·env 파일에서 계정별 역할 키 증거를 모은다.

    반환: (증거 dict, 경고 문구 목록). 경고에는 키 값이 들어가지 않는다.
    """
    values = merged_values(environ=environ, env_files=env_files)

    warnings: List[str] = []
    found: Dict[str, KeyEvidence] = {}
    for actor in accounts:
        picked: Optional[KeyEvidence] = None
        for name in ("JHQ_V3_ROLE_KEY_%s" % actor.upper(), "JHQ_KEY_%s" % actor.upper()):
            value = str(values.get(name) or "").strip()
            if value:
                picked = KeyEvidence(actor=actor, source=name, value=value,
                                     origin="v3" if name.startswith("JHQ_V3_") else "upgrade")
                break
        if picked is None:
            from_json = role_key_from_json(values, actor)
            if from_json is not None:
                picked = KeyEvidence(actor=actor, source=from_json[0], value=from_json[1],
                                     origin="upgrade")
        if picked is None:
            continue
        found[actor] = picked
        other = ["JHQ_V3_ROLE_KEY_%s" % actor.upper(), "JHQ_KEY_%s" % actor.upper()]
        both = [n for n in other if str(values.get(n) or "").strip()]
        if len(both) > 1:
            a = str(values.get(both[0]) or "").strip()
            b = str(values.get(both[1]) or "").strip()
            if not _same(a, b):
                warnings.append(
                    "%s: %s 와 %s 값이 다릅니다 — %s 를 우선 사용했습니다(값은 출력하지 않음)."
                    % (actor, both[0], both[1], picked.source)
                )
    return found, warnings


def legacy_key_from(environ: Optional[Mapping[str, str]] = None,
                    env_files: Sequence[Any] = ()) -> Optional[KeyEvidence]:
    values = merged_values(environ=environ, env_files=env_files)
    value = str(values.get(LEGACY_ENV_NAME) or "").strip()
    if not value:
        return None
    return KeyEvidence(actor="legacy", source=LEGACY_ENV_NAME, value=value)


def validate(evidence: Mapping[str, KeyEvidence],
             legacy: Optional[KeyEvidence] = None,
             min_length: int = MIN_KEY_LENGTH) -> List[Dict[str, Any]]:
    """등록 전 검증. 문제가 있으면 예외(아무것도 쓰지 않았다)."""
    problems: List[Dict[str, Any]] = []
    actors = list(evidence)
    for actor in actors:
        item = evidence[actor]
        if len(item.value) < int(min_length):
            problems.append({
                "reason": "key_too_short", "actor": actor, "source": item.source,
                "length": len(item.value), "min_length": int(min_length),
            })
        elif len(item.value) > MAX_KEY_LENGTH:
            problems.append({
                "reason": "key_too_long", "actor": actor, "source": item.source,
                "length": len(item.value), "max_length": MAX_KEY_LENGTH,
            })
    for idx, actor in enumerate(actors):
        for other in actors[idx + 1:]:
            if _same(evidence[actor].value, evidence[other].value):
                problems.append({
                    "reason": "duplicate_role_key", "actors": [actor, other],
                    "sources": [evidence[actor].source, evidence[other].source],
                })
    if legacy is not None:
        for actor in actors:
            if _same(evidence[actor].value, legacy.value):
                problems.append({
                    "reason": "role_key_equals_legacy", "actor": actor,
                    "source": evidence[actor].source, "legacy_source": legacy.source,
                })
    if problems:
        raise BootstrapError(_format_problems(problems), problems=problems)
    return problems


def _format_problems(problems: Sequence[Mapping[str, Any]]) -> str:
    lines = ["계정 초기화를 중단했습니다(아무것도 기록하지 않음):"]
    for item in problems:
        reason = item.get("reason")
        if reason == "key_too_short":
            lines.append(
                "  · %s 키가 너무 짧습니다(%d자 < %d자, %s)"
                % (item["actor"], item["length"], item["min_length"], item["source"])
            )
        elif reason == "key_too_long":
            lines.append("  · %s 키가 너무 깁니다(길이 %d)" % (item["actor"], item["length"]))
        elif reason == "duplicate_role_key":
            lines.append(
                "  · %s 와 %s 가 같은 키 값을 씁니다(%s / %s) — 누가 썼는지 증거가 될 수 없습니다."
                % (item["actors"][0], item["actors"][1], item["sources"][0], item["sources"][1])
            )
        elif reason == "role_key_equals_legacy":
            lines.append(
                "  · %s 역할 키가 공용키(%s)와 같은 값입니다 — 공용키가 그 사람으로 인증됩니다."
                % (item["actor"], item["legacy_source"])
            )
        else:
            lines.append("  · %s" % json.dumps(item, ensure_ascii=False, sort_keys=True))
    return "\n".join(lines)


def _current_state(conn: sqlite3.Connection, account: str) -> Optional[str]:
    row = conn.execute(
        "SELECT state FROM account_access WHERE account_id=?", (account,)
    ).fetchone()
    if row is None:
        return None
    return str(row["state"] or STATE_CANDIDATE)


def bootstrap(
    conn: sqlite3.Connection,
    evidence: Mapping[str, KeyEvidence],
    legacy: Optional[KeyEvidence] = None,
    dry_run: bool = False,
    force: bool = False,
    min_length: int = MIN_KEY_LENGTH,
    actor: str = "bootstrap",
    unverified: Sequence[str] = (),
) -> Dict[str, Any]:
    """검증을 통과한 계정만 `active` 로 등록/동기화한다(멱등).

    `unverified`: 설치 스크립트가 **새로 만든** 키를 쓰는 계정. 이 키는 '그 사람이 실제로
    그 키를 쓴다는 증거'가 아니므로 active 로 올리지 않는다(`skipped_unverified_key`).
    단, `APPROVED_GENERATED_ACCOUNTS`(대표 승인 범위: jihun·pickle1·pickle2)는 예외로
    등록하되 결과에 `generated_key=True` 로 표시한다.
    """
    validate(evidence, legacy=legacy, min_length=min_length)
    unverified_set = {str(a) for a in (unverified or ())}
    report: Dict[str, Any] = {
        "dry_run": bool(dry_run),
        "found": [evidence[a].as_public_dict() for a in sorted(evidence)],
        "accounts": [],
        "activated": 0,
        "kept": 0,
        "left_operator_state": 0,
        "skipped_unverified": 0,
        "missing": sorted(set(PRIMARY_ACCOUNTS) - set(evidence)),
    }
    now = db.utc_iso()
    for account in sorted(evidence):
        item = evidence[account]
        previous = _current_state(conn, account)
        generated = account in unverified_set
        if (generated and account not in APPROVED_GENERATED_ACCOUNTS
                and previous != STATE_ACTIVE):
            # 이미 검증돼 active 인 계정은 새 키 표시만으로 내리지 않는다(운영 상태 보존).
            # 새로 만든 키는 그 사람이 실제로 쓰는 키라는 증거가 아니다 — 등록하지 않는다.
            entry = {
                "account_id": account,
                "outcome": "skipped_unverified_key",
                "previous_state": previous,
                "state": previous,
                "key_source": item.source,
                "key_origin": item.origin,
                "title": ACCOUNT_TITLES.get(account, account),
                "generated_key": True,
            }
            report["accounts"].append(entry)
            report["skipped_unverified"] += 1
            continue
        if previous in _OPERATOR_STATES and not force:
            outcome = "left_%s" % previous
            report["left_operator_state"] += 1
        elif previous in _OPERATOR_STATES and force:
            outcome = "forced_%s" % previous
            report["activated"] += 1
        elif previous == STATE_ACTIVE:
            outcome = "kept_active"
            report["kept"] += 1
        elif previous is None:
            outcome = "activated_new"
            report["activated"] += 1
        elif previous in _OVERWRITABLE_STATES:
            outcome = "reactivated_%s" % previous
            report["activated"] += 1
        else:  # 알 수 없는 state 값 — 닫힌 쪽으로 두고 사람에게 알린다
            outcome = "left_unknown_%s" % previous
            report["left_operator_state"] += 1
        entry = {
            "account_id": account,
            "outcome": outcome,
            "previous_state": previous,
            "state": previous if outcome.startswith("left_") else STATE_ACTIVE,
            "key_source": item.source,
            "key_origin": item.origin,
            "title": ACCOUNT_TITLES.get(account, account),
            "generated_key": bool(generated),
        }
        report["accounts"].append(entry)
        if dry_run or outcome.startswith("left_") or outcome == "kept_active":
            continue
        note = "설치 초기화(%s): 역할 키 존재 확인, %s" % (actor, item.source)
        with db.transaction(conn):
            conn.execute(
                "INSERT INTO accounts(account_id, title, online, updated_at) VALUES (?,?,1,?) "
                "ON CONFLICT(account_id) DO UPDATE SET title=excluded.title, online=1, "
                "updated_at=excluded.updated_at",
                (account, ACCOUNT_TITLES.get(account, account)[:120], now),
            )
            conn.execute(
                "INSERT INTO account_access(account_id, state, rank, title, dept, note, updated_at) "
                "VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET "
                "state=excluded.state, title=excluded.title, note=excluded.note, "
                "updated_at=excluded.updated_at",
                (
                    account, STATE_ACTIVE, None, ACCOUNT_TITLES.get(account, account)[:80],
                    None, note[:300], now,
                ),
            )
            db.log_event(
                conn, "account.bootstrap_active", account,
                {
                    "previous_state": previous,
                    "key_source": item.source,
                    "key_origin": item.origin,
                    "force": bool(force),
                },
                actor=actor,
            )
    return report


def _ensure_tables(conn: sqlite3.Connection) -> None:
    """계정 초기화에 필요한 표를 보장한다(멱등). 읽기 전용 연결에서는 건너뛴다."""
    try:
        db.ensure_schema(conn)
        from .daily_room import ensure_schema as ensure_daily_schema

        ensure_daily_schema(conn)
    except sqlite3.OperationalError:  # dry-run 읽기 전용 연결
        pass


def bootstrap_from_env(
    conn: sqlite3.Connection,
    environ: Optional[Mapping[str, str]] = None,
    env_files: Sequence[Any] = (),
    accounts: Sequence[str] = PRIMARY_ACCOUNTS,
    dry_run: bool = False,
    force: bool = False,
    min_length: int = MIN_KEY_LENGTH,
    unverified: Sequence[str] = (),
) -> Dict[str, Any]:
    """환경·env 파일에서 증거를 모아 검증·등록을 한 번에 한다."""
    if not dry_run:
        _ensure_tables(conn)
    evidence, warnings = collect_evidence(environ=environ, env_files=env_files, accounts=accounts)
    legacy = legacy_key_from(environ=environ, env_files=env_files)
    report = bootstrap(conn, evidence, legacy=legacy, dry_run=dry_run, force=force,
                       min_length=min_length, unverified=unverified)
    report["warnings"] = warnings
    report["legacy_configured"] = legacy is not None
    return report


def _connect(db_path: Optional[str]) -> sqlite3.Connection:
    from . import config

    path = db_path or config.load_settings().db_path
    return db.connect(path)


def _open_connection(db_path: Optional[str], dry_run: bool) -> sqlite3.Connection:
    """dry-run 은 기존 DB를 **읽기 전용**으로 열고, 없으면 메모리로 계획만 계산한다."""
    from pathlib import Path

    if not dry_run:
        return _connect(db_path)
    if db_path and Path(db_path).exists():
        path = db.guard_db_path(db_path)
        conn = sqlite3.connect("file:%s?mode=ro" % path, uri=True, timeout=10.0)
        conn.row_factory = sqlite3.Row
        return conn
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    db.ensure_schema(conn)
    from .daily_room import ensure_schema as ensure_daily_schema

    ensure_daily_schema(conn)
    return conn


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python3 -m v3.bootstrap_accounts",
        description="실제 역할 키 증거가 있는 계정만 일상업무 보고창 active 로 등록한다.",
    )
    parser.add_argument("--env-file", action="append", default=[],
                        help="역할 키를 읽을 env 파일(여러 번 지정 가능, 뒤 파일 우선)")
    parser.add_argument("--db", default=None, help="V3 SQLite 경로(기본: JHQ_V3_DB 또는 설정값)")
    parser.add_argument("--dry-run", action="store_true", help="계획만 출력하고 쓰지 않는다")
    parser.add_argument("--json", action="store_true", help="결과를 JSON 으로 출력")
    parser.add_argument("--force", action="store_true",
                        help="suspended/retired 로 기록된 계정도 active 로 되돌린다(권장하지 않음)")
    parser.add_argument("--include-extra", action="store_true",
                        help="기본 대상 외 계정(예: claude)의 키도 있으면 등록한다")
    parser.add_argument("--min-key-length", type=int, default=MIN_KEY_LENGTH)
    parser.add_argument("--unverified", default="",
                        help="설치 스크립트가 새로 만든 키를 쓰는 계정(쉼표 구분) — active 로 올리지 않는다")
    args = parser.parse_args(list(argv) if argv is not None else None)

    accounts = list(PRIMARY_ACCOUNTS) + (list(EXTRA_ACCOUNTS) if args.include_extra else [])
    conn = None
    try:
        conn = _open_connection(args.db, dry_run=args.dry_run)
        report = bootstrap_from_env(
            conn,
            env_files=args.env_file,
            accounts=accounts,
            dry_run=args.dry_run,
            force=args.force,
            min_length=int(args.min_key_length),
            unverified=[a.strip() for a in (args.unverified or "").split(",") if a.strip()],
        )
    except BootstrapError as exc:
        if args.json:
            print(json.dumps(exc.payload(), ensure_ascii=False))
        else:
            print(str(exc), file=sys.stderr)
        return 2
    except Exception as exc:  # DB 경로·설정 오류도 조용히 넘기지 않는다
        if args.json:
            print(json.dumps({"error": "bootstrap_failed", "message": str(exc)}, ensure_ascii=False))
        else:
            print("계정 초기화 실패: %s" % exc, file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(report, ensure_ascii=False, sort_keys=True))
    else:
        _print_report(report)
    if not report["found"]:
        return 3
    return 0


def _print_report(report: Mapping[str, Any]) -> None:
    if report.get("dry_run"):
        print("[계획] 계정 초기화 — 아무것도 쓰지 않았습니다")
    print("역할 키 증거 %d개" % len(report.get("found", [])))
    for item in report.get("found", []):
        print("  - %-8s %s (길이 %d, %s)" % (
            item["actor"], item["source"], item["length"], item["origin"]))
    for entry in report.get("accounts", []):
        print("  = %-8s %-22s 이전=%s 현재=%s" % (
            entry["account_id"], entry["outcome"],
            entry["previous_state"] or "없음", entry["state"]))
    if report.get("missing"):
        print("키 증거 없음(등록하지 않음): %s" % ", ".join(report["missing"]))
    skipped = [a["account_id"] for a in report.get("accounts", [])
               if a.get("outcome") == "skipped_unverified_key"]
    if skipped:
        print("새로 만든 키라 active 하지 않음(검증 전): %s" % ", ".join(skipped))
    for warning in report.get("warnings", []):
        print("WARN %s" % warning)
    print("활성화 %d · 유지 %d · 운영자 상태 보존 %d" % (
        report.get("activated", 0), report.get("kept", 0),
        report.get("left_operator_state", 0)))


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
