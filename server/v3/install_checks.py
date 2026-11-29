"""JH-HQ V3.0 — 설치 후 계약 검증(헬스·권한·금지 권한·기존 경로 회귀).

`server/install-v3-daily.sh` 가 설치 직후 이 모듈을 돌려 **실제 HTTP 코드**로 확인한다.
GPT #291 지적처럼 코드만 `echo` 하면 401/403/502 도 '설치 성공'처럼 보이므로, 여기서는
경로·기대값을 하나씩 정해 두고 하나라도 어긋나면 non-zero 로 끝나 설치 스크립트가 롤백한다.

확인 항목
    local :8789 (V3)
        · /api/health 200 + component=jhq-v3
        · 대표·피클1·피클2 역할 키: /api/whoami 200(actor 일치) · /api/rooms/daily/contract 200
          · GET /api/rooms/daily/messages 200 · POST note 200/201(실제 쓰기 경로)
        · 협업(gpt) 키: `report` 종류 POST 는 403(보고 주체 아님) — 쓰지 않고 거부되는지
        · 익명: 401 · legacy 공용키: 조회 200 · 쓰기 403 legacy_shared_key_forbidden
        · CORS: OPTIONS(Origin=https://daily-jh.github.io) 204 + Allow-Origin 반영
    public (Caddy)
        · /api/health 200 · /api/rooms/daily/contract 200(대표 키) — 라우팅이 실제로 열렸는지
    회귀
        · 기존 :8788 /api/whoami → 200/401 (5xx·404 금지)
        · 기존 :8787 /api/health → 200
        · public /api/reports → 401/403 (:8788 라우팅 유지, 404/502 금지)
        · public /api/state → 200/401/403 (기존 :8787 유지)

비밀 원칙
    · 키 값은 출력·로그에 넣지 않는다. 결과에는 상태 코드·actor·기대값만 남긴다.
    · 쓰기 점검은 멱등키를 고정해 재실행해도 같은 줄이 쌓이지 않는다(두 번째부터 200 replay).

CLI
    python3 -m v3.install_checks --env-file /etc/jhq/v3.env \
        --local http://127.0.0.1:8789 --public https://example --upgrade http://127.0.0.1:8788 \
        --office http://127.0.0.1:8787 [--json] [--no-probe] [--allow-local-only]
"""
from __future__ import annotations

import argparse
import json
import ssl
import sys
import urllib.error
import urllib.request
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from .bootstrap_accounts import (
    LEGACY_ENV_NAME,
    PRIMARY_ACCOUNTS,
    merged_values,
    parse_env_text,
)

ORIGIN = "https://daily-jh.github.io"
PROBE_TEXT = "[설치 점검] 보고창 연결 확인 — 이 줄은 설치 스크립트가 남긴 기록입니다."
PROBE_IDEM_KEY = "install-check-note-%s-v1"


class CheckFailure(Exception):
    """검증 자체를 진행할 수 없을 때(설정 누락 등)."""


def role_key(values: Mapping[str, str], actor: str) -> Optional[str]:
    for name in ("JHQ_V3_ROLE_KEY_%s" % actor.upper(), "JHQ_KEY_%s" % actor.upper()):
        value = str(values.get(name) or "").strip()
        if value:
            return value
    return None


def _request(
    base: str,
    method: str,
    path: str,
    key: Optional[str] = None,
    body: Any = None,
    headers: Optional[Mapping[str, str]] = None,
    timeout: float = 12.0,
) -> Tuple[Optional[int], Optional[Dict[str, Any]], Dict[str, str], Optional[str]]:
    url = "%s%s" % (base.rstrip("/"), path)
    data = None
    header_map: Dict[str, str] = {"Accept": "application/json"}
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        header_map["Content-Type"] = "application/json"
    if key:
        header_map["x-api-key"] = key
    header_map.update(headers or {})
    request = urllib.request.Request(url, data=data, headers=header_map, method=method)
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=context) as response:
            raw = response.read()
            parsed = _parse(raw)
            return int(response.status), parsed, dict(response.headers), None
    except urllib.error.HTTPError as exc:
        raw = exc.read() if hasattr(exc, "read") else b""
        return int(exc.code), _parse(raw), dict(exc.headers or {}), None
    except urllib.error.URLError as exc:
        return None, None, {}, exc.__class__.__name__
    except (OSError, ValueError) as exc:  # 연결 종료·타임아웃
        return None, None, {}, exc.__class__.__name__


def _parse(raw: Any) -> Optional[Dict[str, Any]]:
    try:
        text = raw.decode("utf-8", "replace") if isinstance(raw, (bytes, bytearray)) else str(raw)
    except Exception:  # pragma: no cover
        return None
    if not text.strip():
        return None
    try:
        parsed = json.loads(text)
    except ValueError:
        return {"_raw_length": len(text)}
    return parsed if isinstance(parsed, dict) else {"_value": parsed}


def _record(results: List[Dict[str, Any]], name: str, where: str,
            expect: Optional[Iterable[int]], status: Optional[int],
            detail: Optional[str] = None, extra: Optional[Mapping[str, Any]] = None) -> None:
    wanted = list(expect) if expect is not None else None
    ok = wanted is None or (status is not None and status in wanted)
    entry: Dict[str, Any] = {
        "check": name,
        "where": where,
        "expect": wanted,
        "status": status,
        "ok": bool(ok),
    }
    if detail:
        entry["detail"] = detail
    if extra:
        entry.update({k: v for k, v in extra.items() if v not in (None, "", [], {})})
    results.append(entry)


def run_checks(
    keys: Mapping[str, Optional[str]],
    legacy_key: Optional[str],
    local_base: Optional[str] = None,
    public_base: Optional[str] = None,
    upgrade_base: Optional[str] = None,
    office_base: Optional[str] = None,
    probe: bool = True,
    allow_local_only: bool = False,
    owner: str = "jihun",
) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []

    if local_base:
        status, payload, _, error = _request(local_base, "GET", "/api/health")
        _record(results, "local_health", "local", [200], status,
                detail=error or ((payload or {}).get("component")),
                extra={"component_ok": (payload or {}).get("component") == "jhq-v3"})
        if status == 200 and (payload or {}).get("component") != "jhq-v3":
            results[-1]["ok"] = False
            results[-1]["detail"] = "component != jhq-v3"

        for actor in ("jihun", "pickle1", "pickle2"):
            key = keys.get(actor)
            if not key:
                _record(results, "whoami_%s" % actor, "local", None, None,
                        detail="키 없음 — 확인 생략")
                continue
            status, payload, _, error = _request(local_base, "GET", "/api/whoami", key=key)
            got = (payload or {}).get("actor")
            _record(results, "whoami_%s" % actor, "local", [200], status,
                    detail=error or "actor=%s" % got)
            if status == 200 and got != actor:
                results[-1]["ok"] = False
                results[-1]["detail"] = "actor 불일치: %s" % got

            status, _, _, error = _request(
                local_base, "GET", "/api/rooms/daily/contract", key=key)
            _record(results, "contract_%s" % actor, "local", [200], status, detail=error)

            status, _, _, error = _request(
                local_base, "GET", "/api/rooms/daily/messages?limit=5", key=key)
            _record(results, "read_messages_%s" % actor, "local", [200], status, detail=error)

        if probe:
            for actor in ("jihun", "pickle1", "pickle2"):
                key = keys.get(actor)
                if not key:
                    continue
                body = {
                    "kind": "note",
                    "text": PROBE_TEXT,
                    "idempotency_key": PROBE_IDEM_KEY % actor,
                }
                status, payload, _, error = _request(
                    local_base, "POST", "/api/rooms/daily/messages", key=key, body=body)
                _record(results, "write_note_%s" % actor, "local", [200, 201], status,
                        detail=error or ("idempotent=%s" % (payload or {}).get("idempotent")))

        gpt_key = keys.get("gpt")
        if gpt_key:
            # gpt 가 active 면 '보고 종류 금지(daily_report_kind_forbidden)'까지 확인하고,
            # 새로 만든 키라 아직 active 가 아니면 'account_not_active' 로 막히는 것이 정상이다.
            active_status, _, _, _ = _request(
                local_base, "GET", "/api/rooms/daily/contract", key=gpt_key)
            allowed_codes = {"daily_report_kind_forbidden"}
            if active_status != 200:
                allowed_codes.add("account_not_active")
            body = {"kind": "report", "text": "설치 점검 — 보고 종류는 협업 계정이 쓸 수 없어야 합니다.",
                    "idempotency_key": "install-check-forbidden-report-gpt-v1"}
            status, payload, _, error = _request(
                local_base, "POST", "/api/rooms/daily/messages", key=gpt_key, body=body)
            code = (payload or {}).get("error")
            _record(results, "gpt_report_forbidden", "local", [403], status,
                    detail=error or code)
            if status == 403 and code not in allowed_codes:
                results[-1]["ok"] = False
                results[-1]["detail"] = "error 코드 불일치: %s" % code

        status, _, _, error = _request(local_base, "GET", "/api/rooms/daily/contract")
        _record(results, "anonymous_contract", "local", [401], status, detail=error)

        if legacy_key:
            # legacy 공용키는 **읽기 전용** — 조회는 200, 쓰기는 403(대표 승인 2026-11-29).
            status, payload, _, error = _request(
                local_base, "GET", "/api/rooms/daily/contract", key=legacy_key)
            _record(results, "legacy_read_contract", "local", [200], status, detail=error)
            status, _, _, error = _request(
                local_base, "GET", "/api/rooms/daily/messages?limit=5", key=legacy_key)
            _record(results, "legacy_read_messages", "local", [200], status, detail=error)
            body = {"kind": "note", "text": "설치 점검 — 공용키 쓰기는 막혀야 합니다.",
                    "idempotency_key": "install-check-legacy-write-forbidden-v1"}
            status, payload, _, error = _request(
                local_base, "POST", "/api/rooms/daily/messages", key=legacy_key, body=body)
            code = (payload or {}).get("error")
            _record(results, "legacy_write_forbidden", "local", [403], status,
                    detail=error or code)
            if status == 403 and code != "legacy_shared_key_forbidden":
                results[-1]["ok"] = False
                results[-1]["detail"] = "error 코드 불일치: %s" % code

        status, _, headers, error = _request(
            local_base, "OPTIONS", "/api/rooms/daily/messages", headers={"Origin": ORIGIN})
        allowed = headers.get("Access-Control-Allow-Origin") or headers.get(
            "access-control-allow-origin")
        _record(results, "cors_preflight", "local", [204], status, detail=error,
                extra={"allow_origin_ok": allowed == ORIGIN})
        if status == 204 and allowed != ORIGIN:
            results[-1]["ok"] = False
            results[-1]["detail"] = "Allow-Origin 미반영"

    if public_base:
        status, payload, _, error = _request(public_base, "GET", "/api/health")
        _record(results, "public_health", "public", [200], status,
                detail=error or ((payload or {}).get("component")))
        owner_key = keys.get("jihun")
        if owner_key:
            status, _, _, error = _request(
                public_base, "GET", "/api/rooms/daily/contract", key=owner_key)
            _record(results, "public_contract_jihun", "public", [200], status, detail=error)
        status, _, _, error = _request(public_base, "GET", "/api/reports")
        _record(results, "public_upgrade_reports_regression", "public", [401, 403], status,
                detail=error)
        status, _, _, error = _request(public_base, "GET", "/api/state")
        _record(results, "public_office_state_regression", "public", [200, 401, 403], status,
                detail=error)
    elif not allow_local_only:
        raise CheckFailure(
            "public 기준 주소가 없습니다. Caddy 라우팅 검증을 생략하려면 --allow-local-only 를 "
            "명시하세요(권장하지 않음)."
        )

    if upgrade_base:
        status, _, _, error = _request(upgrade_base, "GET", "/api/whoami")
        _record(results, "upgrade_whoami_regression", "existing", [200, 401], status, detail=error)
    if office_base:
        status, _, _, error = _request(office_base, "GET", "/api/health")
        _record(results, "office_health_regression", "existing", [200], status, detail=error)

    return results


def summarize(results: Sequence[Mapping[str, Any]]) -> Dict[str, Any]:
    failed = [item for item in results if not item.get("ok")]
    skipped = [item for item in results if item.get("expect") is None]
    return {
        "ok": not failed,
        "total": len(results),
        "failed": len(failed),
        "skipped": len(skipped),
        "results": list(results),
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python3 -m v3.install_checks")
    parser.add_argument("--env-file", action="append", default=[])
    parser.add_argument("--local", default="http://127.0.0.1:8789")
    parser.add_argument("--public", default=None)
    parser.add_argument("--upgrade", default="http://127.0.0.1:8788")
    parser.add_argument("--office", default="http://127.0.0.1:8787")
    parser.add_argument("--no-probe", action="store_true", help="쓰기 점검(POST note) 생략")
    parser.add_argument("--allow-local-only", action="store_true")
    parser.add_argument("--json", action="store_true", default=True)
    args = parser.parse_args(list(argv) if argv is not None else None)

    values = merged_values(env_files=args.env_file)
    keys = {actor: role_key(values, actor) for actor in PRIMARY_ACCOUNTS}
    if not keys.get("jihun"):
        print(json.dumps({"ok": False, "error": "missing_owner_key",
                          "message": "대표 역할 키(JHQ_V3_ROLE_KEY_JIHUN)가 없어 검증할 수 없습니다."},
                         ensure_ascii=False), file=sys.stderr)
        return 2
    try:
        results = run_checks(
            keys,
            str(values.get(LEGACY_ENV_NAME) or "").strip() or None,
            local_base=args.local or None,
            public_base=args.public or None,
            upgrade_base=args.upgrade or None,
            office_base=args.office or None,
            probe=not args.no_probe,
            allow_local_only=bool(args.allow_local_only),
        )
    except CheckFailure as exc:
        print(json.dumps({"ok": False, "error": "check_setup", "message": str(exc)},
                         ensure_ascii=False), file=sys.stderr)
        return 2
    summary = summarize(results)
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
    return 0 if summary["ok"] else 1


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
