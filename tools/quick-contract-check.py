#!/usr/bin/env python3
"""JH-HQ 서버 계약 빠른 점검 — 설치/업데이트 스크립트가 배포 직후 부르는 최소 검증.

전체 E2E(tools/e2e-server-test.py)는 브라우저(Playwright)까지 쓰므로 서버에서는 과하다.
이 도구는 표준 라이브러리만으로 **키가 새지 않게** 상태코드·행위자·필터 결과만 확인한다.

    # 키는 환경변수 이름으로만 넘긴다(값은 출력하지 않는다)
    JHQ_KEY_JIHUN=… JHQ_KEY_PICKLE1=… LEGACY_API_KEY=… \
      python3 tools/quick-contract-check.py --base http://127.0.0.1:8788 \
        --owner-env JHQ_KEY_JIHUN --agent-env JHQ_KEY_PICKLE1 --legacy-env LEGACY_API_KEY

검증
  · /api/health 200 (ok=true) · service="jhq-upgrade" 식별자(다른 서비스 오탐 방지)
  · 키 없음 /api/whoami 401
  · 대표 키 whoami role=owner · 직원 키 role=agent
  · 직원 키: 다른 사람 author_id 상신 403 (발신자 위조 차단)
  · ceo_only 보고를 만든 뒤: 직원 이벤트 목록·SSE 에 그 제목이 없고, 대표에게는 있다 (이벤트 ACL)
  · LEGACY_API_KEY 가 있으면: whoami role=legacy · 쓰기 403 · ceo_only 목록 제외

종료코드 0 = 전부 통과, 1 = 하나라도 실패(설치 스크립트가 롤백 판단에 쓴다).
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + ((" · " + str(detail)) if detail else ""), flush=True)


def request(base, path, method="GET", body=None, key=None, headers=None, raw=None, timeout=10):
    h = {"Accept": "application/json"}
    if key:
        h["x-api-key"] = key
    data = None
    if body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if raw is not None:
        data = raw
    if headers:
        h.update(headers)
    req = urllib.request.Request(base.rstrip("/") + path, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            text = r.read().decode("utf-8", "replace")
            return r.status, (json.loads(text) if text.strip().startswith(("{", "[")) else text)
    except urllib.error.HTTPError as e:
        text = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(text)
        except Exception:
            return e.code, text
    except Exception as e:
        return 0, {"error": repr(e)[:120]}


def sse_snapshot(base, key, since, seconds=6.0):
    req = urllib.request.Request(base.rstrip("/") + "/api/events/stream?since=%d" % since,
                                 headers={"x-api-key": key or "", "Accept": "text/event-stream"})
    buf, started = [], time.time()
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            while time.time() - started < seconds:
                line = r.readline()
                if not line:
                    break
                text = line.decode("utf-8", "replace")
                buf.append(text)
                if ": keep-alive" in text and any("data:" in x for x in buf):
                    break
    except Exception as e:
        return "", repr(e)[:120]
    return "".join(buf), ""


def env_key(name):
    if not name:
        return ""
    return os.environ.get(name, "").strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8788")
    ap.add_argument("--owner-env", default="JHQ_KEY_JIHUN")
    ap.add_argument("--agent-env", default="JHQ_KEY_PICKLE1")
    ap.add_argument("--legacy-env", default="LEGACY_API_KEY")
    ap.add_argument("--tag", default=str(int(time.time())))
    args = ap.parse_args()

    owner, agent, legacy = env_key(args.owner_env), env_key(args.agent_env), env_key(args.legacy_env)
    tag = args.tag

    st, body = request(args.base, "/api/health")
    check("health 200", st == 200 and isinstance(body, dict) and body.get("ok") is True, st)
    check("health 서비스 식별자 service=jhq-upgrade",
          isinstance(body, dict) and body.get("service") == "jhq-upgrade",
          (body or {}).get("service") if isinstance(body, dict) else body)
    st, body = request(args.base, "/api/whoami")
    check("무인증 whoami 401", st == 401, st)
    if not owner:
        check("대표 키 미설정(%s) — whoami 생략" % args.owner_env, False, "키 환경변수가 비어 있음")
    else:
        st, body = request(args.base, "/api/whoami", key=owner)
        check("대표 키 whoami owner", st == 200 and body.get("role") == "owner", (st, body.get("role") if isinstance(body, dict) else ""))
    if not agent:
        check("직원 키 미설정(%s) — ACL 검사 생략" % args.agent_env, False, "키 환경변수가 비어 있음")
        agent = ""

    if agent:
        st, body = request(args.base, "/api/whoami", key=agent)
        check("직원 키 whoami agent", st == 200 and body.get("role") == "agent", (st, body.get("role") if isinstance(body, dict) else ""))
        st, body = request(args.base, "/api/reports", "POST", {
            "kind": "report", "task_id": "QUICK-" + tag, "title": "quick spoof probe",
            "author_id": "jihun", "visibility": "internal_staff", "idem_key": "quick-spoof-" + tag}, key=agent)
        check("발신자 위조(author_id) 403", st == 403, st)

    if owner:
        title = "QUICK CEO ONLY %s" % tag
        st, body = request(args.base, "/api/reports", "POST", {
            "kind": "report", "task_id": "QUICK-CEO-" + tag, "title": title,
            "visibility": "ceo_only", "idem_key": "quick-ceo-" + tag}, key=owner)
        ceo_id = (body.get("report") or {}).get("id") if isinstance(body, dict) else None
        check("ceo_only 보고 201", st == 201 and ceo_id, (st, body.get("error") if isinstance(body, dict) else ""))
        st, body = request(args.base, "/api/reports", "POST", {
            "kind": "report", "task_id": "QUICK-STAFF-" + tag, "title": "QUICK STAFF %s" % tag,
            "visibility": "internal_staff", "idem_key": "quick-staff-" + tag}, key=owner)
        check("internal 보고 201", st == 201, (st, body.get("error") if isinstance(body, dict) else ""))
        if agent and ceo_id:
            st, body = request(args.base, "/api/events?since=0&limit=500", key=agent)
            raw = json.dumps(body, ensure_ascii=False)
            check("직원 이벤트에 ceo_only 제목 없음", st == 200 and title not in raw, st)
            st, body = request(args.base, "/api/events?since=0&limit=1", key=owner)
            since = int((body.get("last_seq") or 0)) if isinstance(body, dict) else 0
            st, body = request(args.base, "/api/reports", "POST", {
                "kind": "report", "task_id": "QUICK-SSE-" + tag, "title": "QUICK SSE CEO %s" % tag,
                "visibility": "ceo_only", "idem_key": "quick-sse-" + tag}, key=owner)
            live, err = sse_snapshot(args.base, agent, since)
            ok = bool(live) and ("QUICK SSE CEO" not in live)
            check("직원 SSE 에 ceo_only 제목 없음", ok, "" if ok else (err or live[:60]))
            lived, errd = sse_snapshot(args.base, owner, since)
            okd = "QUICK SSE CEO" in lived
            check("대표 SSE 에는 ceo_only 제목 있음", okd, "" if okd else (errd or lived[:60]))

    if legacy:
        st, body = request(args.base, "/api/whoami", key=legacy)
        role = body.get("role") if isinstance(body, dict) else ""
        check("legacy 키 whoami role=legacy (읽기 전용)", st == 200 and role == "legacy" and body.get("can_write") is False, (st, role))
        st, body = request(args.base, "/api/reports", "POST", {
            "kind": "report", "task_id": "QUICK-LEGACY-" + tag, "title": "legacy probe",
            "idem_key": "quick-legacy-" + tag}, key=legacy)
        check("legacy 쓰기 403", st == 403, st)
        st, body = request(args.base, "/api/reports", key=legacy)
        ok = st == 200 and all(r.get("visibility") != "ceo_only" for r in (body.get("reports") or []))
        check("legacy 목록에서 ceo_only 제외", ok, st)

    fails = [n for n, ok in RESULTS if not ok]
    print("\n==== QUICK %d/%d pass ====" % (len(RESULTS) - len(fails), len(RESULTS)))
    for n in fails:
        print("FAILED:", n)
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
