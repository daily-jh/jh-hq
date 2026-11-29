"""JH-HQ V3.0 — 설치 스크립트가 쓰는 순수 함수 모음(env 병합·Caddy 라우팅·설치 기록).

`server/install-v3-daily.sh` 는 이 모듈을 호출해서 다음 세 가지를 **재현 가능하게** 한다.
    1. `/etc/jhq/v3.env` 병합 — 기존 키는 그대로 보존하고, 없는 변수만 보충한다.
       역할 키는 (a) 기존 v3.env → (b) 기존 :8788 `upgrade.env`(`JHQ_KEY_*`) 순으로 가져오고,
       그래도 없으면 새로 만든다. 새로 만든 키는 별도 파일(기본 `/etc/jhq/v3.keys.generated`)에만
       적고 화면·로그에는 값은커녕 길이만 남기지 않는다(파일 경로만 안내).
    2. `/etc/caddy/jhq-routes.caddy` 에 보고창 경로(`/api/daily/*`, `/api/rooms/daily/*`)만
       `127.0.0.1:8789` 로 보내는 블록을 **멱등**으로 넣는다. `grep`/`sed` 문자열 치환 대신
       `route {` 블록의 첫 줄 다음에 삽입하므로 탭·공백 표기가 달라도 안전하다.
    3. 설치 기록(`INSTALL.json`) — 어느 커밋·언제·어떤 서비스 경로로 설치했는지.

비밀 원칙
    · 키 **값**은 반환값·출력·예외 메시지에 넣지 않는다. 목록에는 변수 이름과 길이만 쓴다.
    · 기존 env 파일에 중복 변수명이 있으면 조용히 하나를 고르지 않고 중단한다(어느 값이
      실제로 적용됐는지 알 수 없기 때문).

CLI
    python3 -m v3.install_support env-merge --existing ... --defaults ... --import ...
                                            --out ... --keys-out ... --ensure ...
    python3 -m v3.install_support caddy-insert --file ... [--out ...]
    python3 -m v3.install_support manifest --out ... --ref ... --sha ...
"""
from __future__ import annotations

import argparse
import json
import secrets
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from .bootstrap_accounts import (
    LEGACY_ENV_NAME,
    MIN_KEY_LENGTH,
    BootstrapError,
    KeyEvidence,
    parse_env_text,
    role_key_from_json,
    validate,
)

# 설치 스크립트가 v3.env 에 반드시 있어야 하는 비밀 아닌 변수.
REQUIRED_DEFAULTS: Dict[str, str] = {
    "JHQ_V3_ENV": "staging",
    "JHQ_V3_DB": "/var/lib/jhq/staging/v3.sqlite3",
    "JHQ_V3_API_HOST": "127.0.0.1",
    "JHQ_V3_API_PORT": "8789",
    "JHQ_V3_WORKER_HEALTH_PORT": "8790",
    "JHQ_V3_PROVIDER": "mock",
    "JHQ_V3_LEASE_TTL": "120",
    "JHQ_V3_HEARTBEAT": "30",
}

ROLE_ACCOUNTS: Tuple[str, ...] = ("jihun", "pickle1", "pickle2", "gpt", "notion", "gemini")

# 기존 :8788 `jhq-upgrade` env 파일이 쓰는 역할 키 이름.
UPGRADE_KEY_PREFIX = "JHQ_KEY_"
UPGRADE_LEGACY_NAME = "LEGACY_API_KEY"

CADDY_MARKER = "127.0.0.1:8789"
CADDY_MARKER_NAME = "@jhq_v3_daily"
CADDY_BLOCK = """\
# 일상업무 보고창(V3) — server/install-v3-daily.sh 가 추가(원본은 /var/backups/jhq-v3).
# 보고창 경로만 V3로 보내고, 매칭되지 않는 요청은 아래 기존 규칙으로 그대로 흐른다.
@jhq_v3_daily path /api/daily /api/daily/* /api/rooms/daily /api/rooms/daily/*
handle @jhq_v3_daily {
	reverse_proxy 127.0.0.1:8789
}"""


class InstallSupportError(Exception):
    """설치 지원 단계에서 중단해야 하는 조건."""

    code = "install_support_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail

    def payload(self) -> Dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.detail}


# ── env 파일 ──────────────────────────────────────────────


def env_names(text: str) -> List[str]:
    """`KEY=VALUE` 변수 이름 목록(순서 유지)."""
    return [name for name, _ in parse_env_text(text)]


def duplicate_names(text: str) -> List[str]:
    seen: Dict[str, int] = {}
    for name in env_names(text):
        seen[name] = seen.get(name, 0) + 1
    return sorted(name for name, count in seen.items() if count > 1)


def _format_value(value: str) -> str:
    text = str(value)
    if not text:
        return ""
    if any(ch in text for ch in (' ', '"', "'", "#", "$", "\\")):
        return '"%s"' % text.replace("\\", "\\\\").replace('"', '\\"')
    return text


def merge_env_text(
    existing_text: str,
    defaults: Mapping[str, str],
    role_keys: Mapping[str, Tuple[str, str]],
    legacy_key: Optional[Tuple[str, str]] = None,
    generated: Iterable[str] = (),
    header_note: str = "",
) -> Tuple[str, Dict[str, Any]]:
    """기존 env 본문에 없는 변수만 덧붙인다(기존 값·주석·순서 보존).

    `role_keys`: actor → (value, source_note). 이미 있는 변수는 건드리지 않는다.
    `legacy_key`: (value, source_note) — 이미 `JHQ_V3_LEGACY_API_KEY` 가 있으면 건드리지 않는다.
    """
    duplicates = duplicate_names(existing_text)
    if duplicates:
        raise InstallSupportError(
            "env 파일에 같은 변수 이름이 여러 번 있습니다: %s — 어느 값이 적용되는지 알 수 없어 "
            "중단합니다. 하나만 남긴 뒤 다시 실행하세요." % ", ".join(duplicates),
            duplicates=duplicates,
        )

    present = set(env_names(existing_text))
    added: List[str] = []
    lines: List[str] = []

    def add(name: str, value: str, note: str) -> None:
        if name in present:
            return
        present.add(name)
        added.append(name)
        if note:
            lines.append("# %s" % note)
        lines.append("%s=%s" % (name, _format_value(value)))

    for name, value in defaults.items():
        add(name, value, "")

    role_notes = {
        "jihun": "대표 역할 키 — 앱의 x-api-key 로 쓴다",
        "pickle1": "피클1 역할 키",
        "pickle2": "피클2 역할 키",
        "gpt": "GPT 협업 계정 역할 키",
        "notion": "Notion 협업 계정 역할 키",
        "gemini": "Gemini 협업 계정 역할 키",
    }
    for actor in sorted(role_keys):
        value, source = role_keys[actor]
        add(
            "JHQ_V3_ROLE_KEY_%s" % actor.upper(),
            value,
            "%s (%s)" % (role_notes.get(actor, "역할 키"), source),
        )
    if legacy_key is not None:
        value, source = legacy_key
        add(
            LEGACY_ENV_NAME,
            value,
            "legacy 공용키 — 읽기 전용 (%s). 역할 키와 같은 값이면 넣지 않는다." % source,
        )

    body = existing_text
    if body and not body.endswith("\n"):
        body += "\n"
    if lines:
        block: List[str] = []
        if header_note:
            block.extend(["", "# %s" % header_note])
        block.extend(lines)
        body += "\n".join(block) + "\n"

    report = {
        "added": sorted(added),
        "kept": sorted(present - set(added)),
        "generated": sorted(generated),
        "role_key_sources": {actor: role_keys[actor][1] for actor in sorted(role_keys)},
        "legacy_source": legacy_key[1] if legacy_key else None,
    }
    return body, report


def collect_role_keys(
    existing: Mapping[str, str],
    upgrade: Mapping[str, str],
    accounts: Sequence[str] = ROLE_ACCOUNTS,
    generate_missing: bool = True,
    min_length: int = MIN_KEY_LENGTH,
) -> Tuple[Dict[str, Tuple[str, str]], List[str], Dict[str, str]]:
    """역할 키 확보: 기존 v3.env → 기존 :8788 env → 새로 생성.

    반환: (actor→(value, source), 생성된 actor 목록, 새로 만들 키 actor→value)
    값은 호출자만 쓰고 출력하지 않는다.
    """
    roles: Dict[str, Tuple[str, str]] = {}
    generated_actors: List[str] = []
    new_values: Dict[str, str] = {}
    for actor in accounts:
        v3_name = "JHQ_V3_ROLE_KEY_%s" % actor.upper()
        up_name = "%s%s" % (UPGRADE_KEY_PREFIX, actor.upper())
        existing_value = str(existing.get(v3_name) or "").strip()
        if existing_value:
            roles[actor] = (existing_value, "기존 %s" % v3_name)
            continue
        upgrade_value = str(upgrade.get(up_name) or "").strip()
        if upgrade_value:
            roles[actor] = (upgrade_value, "%s 에서 복사" % up_name)
            continue
        # 기존 :8788 이 JHQ_KEYS JSON 한 덩어리로 키를 넣은 서버도 있다.
        from_json = role_key_from_json(upgrade, actor)
        if from_json is not None:
            roles[actor] = (from_json[1], "%s 에서 복사" % from_json[0])
            continue
        if not generate_missing:
            continue
        value = secrets.token_urlsafe(32)
        if len(value) < min_length:  # pragma: no cover - token_urlsafe(32) 는 43자
            raise InstallSupportError("생성한 키가 너무 짧습니다: %s" % actor)
        roles[actor] = (value, "새로 생성")
        generated_actors.append(actor)
        new_values[actor] = value
    return roles, sorted(generated_actors), new_values


def generated_actors_in_env(text: str) -> List[str]:
    """기존 env 에서 **새로 생성된 키**로 표시된 계정을 찾는다.

    이 스크립트는 새로 만든 역할 키 줄 위에 `(새로 생성)` 주석을 남긴다. 그 표시가 있는 키는
    '그 사람이 실제로 쓰는 키'라는 증거가 아니므로, 재실행 때도 active 로 올리지 않는다.
    """
    found: List[str] = []
    previous = ""
    for raw in str(text or "").splitlines():
        line = raw.strip()
        if line.startswith("#"):
            previous = line
            continue
        if line.startswith("JHQ_V3_ROLE_KEY_") and "=" in line:
            name = line.split("=", 1)[0]
            actor = name[len("JHQ_V3_ROLE_KEY_"):].strip().lower()
            if "새로 생성" in previous and actor and actor not in found:
                found.append(actor)
        previous = line
    return found


def collect_legacy(
    existing: Mapping[str, str],
    upgrade: Mapping[str, str],
    role_values: Iterable[str],
) -> Tuple[Optional[Tuple[str, str]], List[str]]:
    """legacy 공용키 확보. 역할 키와 같은 값이면 **넣지 않고** 경고를 남긴다."""
    warnings: List[str] = []
    existing_value = str(existing.get(LEGACY_ENV_NAME) or "").strip()
    if existing_value:
        return (existing_value, "기존 %s" % LEGACY_ENV_NAME), warnings
    upgrade_value = str(upgrade.get(UPGRADE_LEGACY_NAME) or "").strip()
    if not upgrade_value:
        return None, warnings
    for value in role_values:
        if value == upgrade_value:
            warnings.append(
                "%s 가 역할 키와 같은 값이라 v3.env 에 넣지 않았습니다(공용키 읽기 전용 경로를 켜지 않음)."
                % UPGRADE_LEGACY_NAME
            )
            return None, warnings
    return (upgrade_value, "%s 에서 복사" % UPGRADE_LEGACY_NAME), warnings


def validate_conflicts(
    roles: Mapping[str, Tuple[str, str]],
    legacy: Optional[Tuple[str, str]],
    min_length: int = MIN_KEY_LENGTH,
) -> None:
    """역할 키 중복·짧은 키·legacy 동일값을 기록 전에 검증한다.

    동일값 legacy 는 앞단계(`collect_legacy`)에서 이미 빠져 경고만 남기므로, 여기까지
    오는 legacy 는 역할 키와 다른 값이다(같은 값이면 여기서 거절한다).
    """
    evidence = {
        actor: KeyEvidence(actor=actor, source=source, value=value)
        for actor, (value, source) in roles.items()
    }
    legacy_evidence = None
    if legacy is not None:
        legacy_evidence = KeyEvidence(actor="legacy", source=LEGACY_ENV_NAME, value=legacy[0])
    validate(evidence, legacy=legacy_evidence, min_length=min_length)


def write_private_file(path: Any, text: str) -> None:
    """권한 600 으로 원자적으로 쓴다(임시 파일 → 교체)."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name + ".tmp-%d" % secrets.randbelow(10 ** 6))
    tmp.write_text(text, encoding="utf-8")
    try:
        tmp.chmod(0o600)
        tmp.replace(target)
    finally:
        if tmp.exists():
            tmp.unlink()


# ── Caddy 라우팅 ─────────────────────────────────────────


def insert_daily_route(caddy_text: str) -> Tuple[str, bool]:
    """`route {` 블록 맨 앞에 보고창 라우팅을 넣는다(이미 있으면 그대로)."""
    text = str(caddy_text or "")
    # 멱등 판정은 matcher 이름으로 한다 — 주석에 IP 문자열만 있어도 삽입을 건너뛰면 라우팅이 없다.
    if CADDY_MARKER_NAME in text:
        return text, False
    lines = text.splitlines()
    indent = ""
    insert_at: Optional[int] = None
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped == "route {" or stripped == "route{":
            base = line[: len(line) - len(line.lstrip())]
            indent = base + "\t"  # route 블록 안쪽 들여쓰기
            insert_at = idx + 1
            break
    if insert_at is None:
        raise InstallSupportError(
            "/etc/caddy/jhq-routes.caddy 안에 `route {` 블록이 없습니다. 기존 :8787/:8788 라우팅 "
            "파일 구조를 확인한 뒤 다시 실행하세요(이 스크립트는 사이트 블록을 새로 만들지 않습니다)."
        )
    block = []
    for line in CADDY_BLOCK.splitlines():
        if not line:
            block.append("")
        elif line.startswith("#"):
            block.append(indent + line)
        else:
            block.append(indent + line)
    block.append("")
    merged = lines[:insert_at] + block + lines[insert_at:]
    return "\n".join(merged) + ("\n" if text.endswith("\n") else ""), True


# ── 설치 기록 ────────────────────────────────────────────


def build_manifest(
    ref: str,
    sha: str,
    repo: str,
    service: str,
    install_dir: str,
    env_file: str,
    db_path: str,
    accounts: Sequence[str],
    generated_keys_file: Optional[str],
    checks: Optional[Mapping[str, Any]] = None,
    installed_at: Optional[str] = None,
) -> Dict[str, Any]:
    from datetime import datetime, timezone

    return {
        "component": "jhq-v3-daily",
        "ref": ref,
        "sha": sha,
        "repo": repo,
        "service": service,
        "install_dir": install_dir,
        "env_file": env_file,
        "db_path": db_path,
        "bootstrapped_accounts": list(accounts),
        "generated_keys_file": generated_keys_file,
        "installed_at": installed_at or datetime.now(tz=timezone.utc).isoformat(timespec="seconds"),
        "checks": dict(checks or {}),
    }


# ── CLI ──────────────────────────────────────────────────


def _read_optional(path: Optional[str]) -> str:
    if not path:
        return ""
    file_path = Path(path)
    if not file_path.is_file():
        return ""
    return file_path.read_text(encoding="utf-8", errors="replace")


def _cmd_env_merge(args: argparse.Namespace) -> int:
    existing_text = _read_optional(args.existing)
    upgrade_text = _read_optional(args.import_env)
    defaults_text = _read_optional(args.defaults)

    existing = dict(parse_env_text(existing_text))
    upgrade = dict(parse_env_text(upgrade_text))
    defaults: Dict[str, str] = {}
    for name, value in parse_env_text(defaults_text):
        defaults[name] = value
    for name, value in REQUIRED_DEFAULTS.items():
        defaults.setdefault(name, value)
    if args.db_path:  # 설치 경로를 명시하면(샌드박스·다른 경로) 그 값을 기본으로 쓴다
        defaults["JHQ_V3_DB"] = args.db_path

    accounts = [a.strip() for a in (args.ensure or "").split(",") if a.strip()]
    roles, generated_actors, new_values = collect_role_keys(
        existing, upgrade, accounts=accounts,
        generate_missing=not args.no_generate,
        min_length=int(args.min_key_length),
    )
    legacy, warnings = collect_legacy(existing, upgrade, [v for v, _ in roles.values()])
    validate_conflicts(roles, legacy, min_length=int(args.min_key_length))

    merged_text, report = merge_env_text(
        existing_text,
        defaults=defaults,
        role_keys=roles,
        legacy_key=legacy,
        generated=generated_actors,
        header_note="JH-HQ V3 일상업무 보고창 — server/install-v3-daily.sh 가 보충(기존 값은 보존)",
    )
    report["warnings"] = warnings
    report["role_key_sources"] = {
        actor: {"source": roles[actor][1], "length": len(roles[actor][0])}
        for actor in sorted(roles)
    }
    report["generated"] = [
        {"actor": actor, "length": len(new_values[actor])} for actor in generated_actors
    ]
    # 지난 실행에서 새로 만들어 env 에 남아 있는 키도 '검증 전'으로 계속 취급한다.
    carried = [actor for actor in generated_actors_in_env(existing_text)
               if actor in roles and actor not in generated_actors]
    report["unverified"] = sorted(set(generated_actors) | set(carried))
    report["carried_generated"] = carried
    report["existing_present"] = sorted(existing)
    report["upgrade_env_found"] = bool(upgrade_text)

    if not args.dry_run:
        if args.out:
            write_private_file(args.out, merged_text)
        if generated_actors and args.keys_out:
            key_lines = [
                "# JH-HQ V3 역할 키 — 새로 생성된 값. 이 파일은 600 권한이며 저장소·로그에 넣지 않는다.",
                "# 앱의 x-api-key 칸(또는 각 서비스 설정)에 아래 값을 넣어야 보고창 쓰기가 열린다.",
            ]
            for actor in generated_actors:
                key_lines.append("JHQ_V3_ROLE_KEY_%s=%s" % (actor.upper(), new_values[actor]))
            write_private_file(args.keys_out, "\n".join(key_lines) + "\n")
            report["keys_written"] = args.keys_out
    print(json.dumps(report, ensure_ascii=False, sort_keys=True))
    return 0


def _cmd_caddy_insert(args: argparse.Namespace) -> int:
    text = _read_optional(args.file)
    if not text:
        raise InstallSupportError("Caddy 라우팅 파일이 없습니다: %s" % args.file)
    merged, changed = insert_daily_route(text)
    manual = (not changed) and (CADDY_MARKER_NAME not in text) and (CADDY_MARKER in text)
    if manual:
        print(json.dumps({"changed": False, "manual_route": True,
                          "path": args.out or args.file,
                          "message": "8789 라우팅이 이미 있으나 이 스크립트의 블록이 아닙니다 — 수동 확인"},
                         ensure_ascii=False))
        return 0
    if changed and not args.dry_run:
        target = Path(args.out or args.file)
        if args.private:
            write_private_file(target, merged)
        else:
            _write_text(target, merged)
    print(json.dumps({"changed": changed, "path": args.out or args.file}, ensure_ascii=False))
    return 0


def _write_text(target: Path, text: str) -> None:
    """원본 파일의 권한(예: Caddy 설정 644)을 유지하며 원자적으로 바꾼다."""
    mode: Optional[int] = None
    if target.exists():
        mode = target.stat().st_mode & 0o777
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    try:
        if mode is not None:
            tmp.chmod(mode)
        tmp.replace(target)
    finally:
        if tmp.exists():
            tmp.unlink()


def _cmd_manifest(args: argparse.Namespace) -> int:
    checks = json.loads(args.checks or "{}") if args.checks else {}
    manifest = build_manifest(
        ref=args.ref,
        sha=args.sha,
        repo=args.repo,
        service=args.service,
        install_dir=args.install_dir,
        env_file=args.env_file,
        db_path=args.db_path,
        accounts=[a for a in (args.accounts or "").split(",") if a],
        generated_keys_file=args.keys_file or None,
        checks=checks,
    )
    text = json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if args.out:
        _write_text(Path(args.out), text)
        print(json.dumps({"written": args.out, "sha": args.sha}, ensure_ascii=False))
    else:
        print(text)
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python3 -m v3.install_support")
    sub = parser.add_subparsers(dest="command", required=True)

    env_merge = sub.add_parser("env-merge", help="v3.env 병합(기존 값 보존)")
    env_merge.add_argument("--existing", default=None)
    env_merge.add_argument("--defaults", default=None, help="staging.env.example 경로")
    env_merge.add_argument("--import-env", dest="import_env", default=None,
                           help="기존 :8788 upgrade.env 경로(역할 키 원본)")
    env_merge.add_argument("--out", default=None)
    env_merge.add_argument("--keys-out", dest="keys_out", default=None)
    env_merge.add_argument("--ensure", default=",".join(ROLE_ACCOUNTS))
    env_merge.add_argument("--db-path", dest="db_path", default=None,
                           help="JHQ_V3_DB 기본값(설치 스크립트가 넘긴다)")
    env_merge.add_argument("--no-generate", action="store_true",
                           help="없는 역할 키를 새로 만들지 않는다")
    env_merge.add_argument("--min-key-length", type=int, default=MIN_KEY_LENGTH)
    env_merge.add_argument("--dry-run", action="store_true")
    env_merge.set_defaults(func=_cmd_env_merge)

    caddy = sub.add_parser("caddy-insert", help="보고창 경로 라우팅 삽입(멱등)")
    caddy.add_argument("--file", required=True)
    caddy.add_argument("--out", default=None)
    caddy.add_argument("--private", action="store_true", help="600 권한으로 쓴다")
    caddy.add_argument("--dry-run", action="store_true")
    caddy.set_defaults(func=_cmd_caddy_insert)

    manifest = sub.add_parser("manifest", help="설치 기록(INSTALL.json) 생성")
    manifest.add_argument("--ref", required=True)
    manifest.add_argument("--sha", required=True)
    manifest.add_argument("--repo", default="daily-jh/jh-hq")
    manifest.add_argument("--service", default="jhq-v3")
    manifest.add_argument("--install-dir", default="/opt/jhq-v3")
    manifest.add_argument("--env-file", default="/etc/jhq/v3.env")
    manifest.add_argument("--db-path", default="/var/lib/jhq/staging/v3.sqlite3")
    manifest.add_argument("--accounts", default=",".join(ROLE_ACCOUNTS))
    manifest.add_argument("--keys-file", default=None)
    manifest.add_argument("--checks", default=None)
    manifest.add_argument("--out", default=None)
    manifest.set_defaults(func=_cmd_manifest)

    args = parser.parse_args(list(argv) if argv is not None else None)
    try:
        return int(args.func(args))
    except BootstrapError as exc:
        print(json.dumps(exc.payload(), ensure_ascii=False), file=sys.stderr)
        return 2
    except InstallSupportError as exc:
        print(json.dumps(exc.payload(), ensure_ascii=False), file=sys.stderr)
        return 2
    except OSError as exc:
        # 트레이스백 대신 원인 한 줄 — 설치 스크립트가 그대로 보여 준다(경로·권한 문제).
        print(
            "ERROR 파일 처리 실패: %s (%s)"
            % (exc.filename or "", exc.strerror or exc),
            file=sys.stderr,
        )
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
