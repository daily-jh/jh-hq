#!/usr/bin/env python3
"""V4.17 B단계 — 편제 18직무를 :8788 `POST /api/agents` 로 가상 에이전트로 등록한다.

편제의 단일 출처(assets/org/roster.json)를 그대로 읽어, 계정 6개의 하위 직무 18개를
`kind:"virtual"`, `parent_id:<계정>` 으로 올린다. 그림(캐릭터)이 없는 직무도 등록한다 —
서버의 명부는 '누가 무슨 일을 맡을 수 있는가'이고, 그림은 화면의 문제이기 때문이다.

원칙
  · 기본은 **dry-run** 이다. `--apply` 를 줘야 실제로 쓴다.
  · 대표(owner) 역할 키가 있어야 한다(POST /api/agents 는 대표만 허용).
  · 키는 환경변수에서만 읽고 출력·기록하지 않는다.
  · 이미 있는 에이전트는 같은 값으로 덮어쓴다(upsert) — 반복 실행해도 안전하다.
  · `connection_status` 는 `waiting` 으로 올린다. 실제 연결 여부는 서버가 키 활동으로 판단한다.

사용
    export JHQ_KEY_JIHUN='...'            # 대표 역할 키(셸 기록에 남기지 않도록 주의)
    python3 server/register-virtual-agents.py --base-url https://<도메인>            # 미리보기
    python3 server/register-virtual-agents.py --base-url https://<도메인> --apply    # 등록
    python3 server/register-virtual-agents.py --base-url https://<도메인> --verify   # 등록 확인
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import ssl
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
ROSTER = ROOT / "assets" / "org" / "roster.json"
CONCURRENCY = 2  # 가안 — 대표가 정하기 전까지 역할당 동시 실행 2로 올린다(서버가 1~8로 제한)


def load_jobs(path: pathlib.Path):
    doc = json.loads(path.read_text(encoding="utf-8"))
    jobs = []
    for account in doc.get("accounts", []):
        for role in account.get("roles", []):
            jobs.append({
                "id": role["id"],
                "parent_id": account["id"],
                "kind": "virtual",
                "name": role.get("displayName") or role["title"],
                "role": role["title"],
                "capabilities": (role.get("capabilities") or [])[:12],
                "concurrency": CONCURRENCY,
                "connection_status": "waiting",
            })
    return doc.get("owner", {}), jobs


def request(base: str, method: str, path: str, key: str, body=None, timeout=20):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(base.rstrip("/") + path, data=data, method=method)
    req.add_header("x-api-key", key)
    req.add_header("Accept", "application/json")
    if data:
        req.add_header("Content-Type", "application/json")
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read(1_048_577)
            return resp.status, json.loads(raw or b"{}")
    except urllib.error.HTTPError as err:
        raw = err.read(4096)
        try:
            detail = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            detail = {"raw": raw.decode("utf-8", "replace")[:200]}
        return err.code, detail


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="편제 18직무를 가상 에이전트로 등록")
    ap.add_argument("--base-url", required=True, help="비서실 서버 주소 (예: https://15-165-23-228.sslip.io)")
    ap.add_argument("--roster", default=str(ROSTER), help="편제 파일 경로")
    ap.add_argument("--apply", action="store_true", help="실제로 POST 한다(없으면 미리보기)")
    ap.add_argument("--verify", action="store_true", help="등록 후 GET /api/agents 로 확인")
    ap.add_argument("--only", default="", help="쉼표로 구분한 역할 id 만 등록(부분 적용)")
    ap.add_argument("--key-env", default="JHQ_KEY_JIHUN", help="대표 역할 키 환경변수 이름")
    args = ap.parse_args(argv)

    key = os.environ.get(args.key_env, "").strip()
    if not key:
        print(f"{args.key_env} 환경변수에 대표 역할 키가 없습니다.", file=sys.stderr)
        return 2
    owner, jobs = load_jobs(pathlib.Path(args.roster))
    if args.only:
        wanted = {x.strip() for x in args.only.split(",") if x.strip()}
        jobs = [j for j in jobs if j["id"] in wanted]
    if not jobs:
        print("등록할 직무가 없습니다.", file=sys.stderr)
        return 2

    print(f"편제 {len(jobs)}직무 · 대상 {args.base_url} · owner={owner.get('id')} · {'APPLY' if args.apply else 'DRY-RUN'}")
    failures = []
    for job in jobs:
        if not args.apply:
            print("  [dry] " + json.dumps(job, ensure_ascii=False))
            continue
        status, payload = request(args.base_url, "POST", "/api/agents", key, job)
        if status == 200 and isinstance(payload, dict) and payload.get("agent"):
            print(f"  ok   {job['id']} → {payload['agent'].get('kind')}/{payload['agent'].get('parent_id')}")
        else:
            print(f"  FAIL {job['id']} · HTTP {status} · {json.dumps(payload, ensure_ascii=False)[:200]}")
            failures.append(job["id"])

    if args.verify:
        status, payload = request(args.base_url, "GET", "/api/agents", key)
        rows = payload.get("agents", payload if isinstance(payload, list) else [])
        if status != 200:
            print(f"확인 실패 · HTTP {status} · {json.dumps(payload, ensure_ascii=False)[:200]}")
            return 3
        have = {str(r.get("id")) for r in rows}
        missing = [j["id"] for j in jobs if j["id"] not in have]
        print(f"서버 명부 {len(have)}명 · 이번 대상 누락 {len(missing)}건" + (": " + ", ".join(missing) if missing else ""))
        if missing:
            return 4

    if failures:
        print(f"실패 {len(failures)}건: {', '.join(failures)}", file=sys.stderr)
        return 1
    print("완료" if args.apply else "미리보기 완료 — 실제 등록은 --apply")
    return 0


if __name__ == "__main__":
    sys.exit(main())
