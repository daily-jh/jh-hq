#!/usr/bin/env python3
"""P5~P6 서버 계약 E2E — server/jhq-upgrade-service.py 를 실제로 띄워 검증한다.

    LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu \
      python3 tools/e2e-server-test.py

검증 항목
  · /api/health · /api/whoami · 인증(401)
  · POST/GET /api/reports, PATCH qa, POST decision (승인·반려·409·422·403)
  · 자료실 업로드/다운로드 sha256 일치, 경로 탈출 파일명 차단
  · 가상 역할 assignable(상위 offline 차단)
  · 이벤트 기록
  · UI: 서버 연결 시 결재함이 서버 보고를 표시하고, 상신→QA→승인이 실제 서버에 기록되는지
"""
import functools
import http.server
import json
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SVC_PORT = 8790
PROXY_PORT = 8791
STATIC_PORT = 8137
OWNER_KEY = "owner-test-key-123"
PICKLE1_KEY = "pickle1-test-key-456"
PICKLE2_KEY = "pickle2-test-key-789"

RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + ((" · " + str(detail)) if detail else ""))


def api(path, method="GET", body=None, key=OWNER_KEY, headers=None, raw=None):
    url = "http://127.0.0.1:%d%s" % (SVC_PORT, path)
    h = {"x-api-key": key}
    data = None
    if body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    if raw is not False and raw is not None:
        data = raw
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}


class Proxy(http.server.BaseHTTPRequestHandler):
    """정적 UI와 업그레이드 서비스를 한 origin 으로 묶고, /api/state 는 기존 서버 대신 fixture."""

    def log_message(self, *a):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _proxy(self, method):
        if self.path.split("?")[0] == "/api/state":
            body = json.dumps({
                "agents": [
                    {"id": "jihun", "name": "김지훈", "role": "대표", "status": "online", "task_summary": "서버 E2E"},
                    {"id": "pickle1", "name": "피클1", "role": "시스템운영", "status": "working", "task_summary": "서버 검증"},
                    {"id": "pickle2", "name": "피클2", "role": "독립QA", "status": "working", "task_summary": "교차 검수"},
                ],
                "messages": [], "tasks": [],
            }, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        length = int(self.headers.get("Content-Length") or 0)
        data = self.rfile.read(length) if length else None
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (SVC_PORT, self.path), data=data, method=method)
        for k in ("x-api-key", "content-type", "idempotency-key", "x-file-name", "x-task-id", "x-visibility", "x-version", "last-event-id"):
            if self.headers.get(k):
                req.add_header(k, self.headers.get(k))
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read()
                self.send_response(r.status)
                for k, v in r.headers.items():
                    if k.lower() not in ("transfer-encoding", "connection", "content-length") and not k.lower().startswith("access-control-"):
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(body)))
                self._cors()
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as e:
            body = e.read()
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)

    def do_GET(self):
        self._proxy("GET")

    def do_POST(self):
        self._proxy("POST")

    def do_PATCH(self):
        self._proxy("PATCH")


def server(cls, port):
    class Q(socketserver.ThreadingTCPServer):
        allow_reuse_address = True

    httpd = Q(("127.0.0.1", port), cls)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def wait_port(port, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return True
        except OSError:
            time.sleep(0.2)
    return False


def main():
    tmp = Path(tempfile.mkdtemp(prefix="jhq-e2e-"))
    keys = {
        "jihun": {"key": OWNER_KEY, "role": "owner"},
        "pickle1": {"key": PICKLE1_KEY, "role": "agent"},
        "pickle2": {"key": PICKLE2_KEY, "role": "agent"},
    }
    env = dict(os.environ)
    env.update({
        "JHQ_PORT": str(SVC_PORT), "JHQ_HOST": "127.0.0.1",
        "JHQ_DATA": str(tmp / "jhq.json"), "JHQ_STORAGE": str(tmp / "artifacts"),
        "JHQ_KEYS": json.dumps(keys), "JHQ_CORS_ORIGINS": "*", "JHQ_RATE_PER_MIN": "10000",
    })
    proc = subprocess.Popen([sys.executable, str(ROOT / "server" / "jhq-upgrade-service.py")],
                            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        if not wait_port(SVC_PORT):
            print("server failed to start:", proc.stdout.read()[:800] if proc.stdout else "")
            return 1
        static = server(functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)), STATIC_PORT)
        proxy = server(Proxy, PROXY_PORT)

        # ── 계약 ─────────────────────────────────────────
        st, body = api("/api/health")
        check("API: health 200", st == 200 and body.get("ok") is True, body)
        st, body = api("/api/reports", key="wrong-key")
        check("API: 잘못된 키 401", st == 401, st)
        st, body = api("/api/whoami")
        check("API: whoami 대표 role", st == 200 and body.get("role") == "owner", body)
        st, body = api("/api/whoami", key=PICKLE2_KEY)
        check("API: whoami 에이전트 role", st == 200 and body.get("actor") == "pickle2" and body.get("role") == "agent", body)

        st, body = api("/api/reports", "POST", {
            "kind": "approval", "task_id": "TASK-E2E", "title": "E2E 서버 상신",
            "author_id": "jihun", "reviewer_id": "pickle2", "dept": "3F 대표실",
            "version": "v1", "body": ["계약 검증"], "idem_key": "e2e-1",
        })
        rep = body.get("report") or {}
        rid = rep.get("id")
        check("API: 상신 201 · qa_pending", st == 201 and rep.get("status") == "qa_pending", (st, rep.get("status")))
        st2, body2 = api("/api/reports", "POST", {
            "kind": "approval", "task_id": "TASK-E2E", "title": "E2E 서버 상신",
            "author_id": "jihun", "reviewer_id": "pickle2", "version": "v1", "idem_key": "e2e-1",
        })
        check("API: 같은 idem_key 재전송은 200 · 중복 0", st2 == 200 and body2.get("report", {}).get("id") == rid, st2)

        st, body = api("/api/reports/%s/decision" % rid, "POST", {"decision": "approve", "version": "v1"})
        check("API: QA 전 승인 422", st == 422, (st, body.get("error")))
        st, body = api("/api/reports/%s/qa" % rid, "PATCH", {"result": "passed", "version": "v1", "idem_key": "qa-1"}, key=PICKLE2_KEY)
        check("API: 검수자 QA 통과 → approval_pending", st == 200 and body.get("report", {}).get("status") == "approval_pending", (st, body.get("report", {}).get("status")))
        st, body = api("/api/reports/%s/qa" % rid, "PATCH", {"result": "passed", "version": "v1"}, key=OWNER_KEY)
        check("API: 작성자/비검수자 QA 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % rid, "POST", {"decision": "approve", "version": "v1"}, key=PICKLE2_KEY)
        check("API: 비대표 승인 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % rid, "POST", {"decision": "approve", "version": "v0"})
        check("API: 오래된 버전 승인 409", st == 409, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % rid, "POST", {"decision": "approve", "version": "v1"})
        check("API: 대표 승인 200 · approved", st == 200 and body.get("report", {}).get("status") == "approved", (st, body.get("report", {}).get("status")))

        # 반려 사유 필수
        st, body = api("/api/reports", "POST", {"kind": "approval", "task_id": "TASK-E2E2", "title": "반려 검증",
                                                "reviewer_id": "pickle2", "version": "v1", "idem_key": "e2e-2"})
        rid2 = body["report"]["id"]
        api("/api/reports/%s/qa" % rid2, "PATCH", {"result": "passed", "version": "v1"}, key=PICKLE2_KEY)
        st, body = api("/api/reports/%s/decision" % rid2, "POST", {"decision": "reject", "version": "v1"})
        check("API: 반려 사유 없으면 422", st == 422, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % rid2, "POST", {"decision": "reject", "version": "v1", "reason": "비교표 누락"})
        check("API: 반려 200 · rejected", st == 200 and body["report"]["status"] == "rejected", st)

        # 자료실
        payload = "검수 보고서 원문\n".encode() * 10
        st, body = api("/api/artifacts", "POST", raw=payload, headers={
            "Content-Type": "text/markdown", "x-file-name": urllib.parse.quote("TASK-E2E_검수보고서_v1.md"),
            "x-task-id": "TASK-E2E", "x-visibility": "private"})
        art = body.get("artifact") or {}
        check("API: 업로드 201 · sha256", st == 201 and art.get("sha256") == __import__("hashlib").sha256(payload).hexdigest(), (st, art.get("sha256", "")[:12]))
        req = urllib.request.Request("http://127.0.0.1:%d/api/artifacts/%s/download" % (SVC_PORT, art.get("id")), headers={"x-api-key": OWNER_KEY})
        with urllib.request.urlopen(req, timeout=10) as r:
            got = r.read()
        check("API: 다운로드 바이트 일치", got == payload, len(got))
        st, body = api("/api/artifacts", "POST", raw=b"x", headers={"Content-Type": "text/plain", "x-file-name": "../../etc/passwd"})
        check("API: 경로 탈출 파일명 정리/차단", st in (201, 422) and (st == 422 or body["artifact"]["filename"] == "passwd"), st)

        # 조직
        api("/api/agents", "POST", {"id": "claude", "kind": "account", "name": "Claude", "connection_status": "offline", "concurrency": 3})
        api("/api/agents", "POST", {"id": "pickle1", "kind": "account", "name": "피클1", "connection_status": "online", "concurrency": 3})
        api("/api/agents", "POST", {"id": "claude.fe", "kind": "virtual", "parent_id": "claude", "name": "프론트", "concurrency": 1})
        api("/api/agents", "POST", {"id": "pickle1.infra", "kind": "virtual", "parent_id": "pickle1", "name": "인프라"})
        st, body = api("/api/agents")
        by = {a["id"]: a for a in body.get("agents", [])}
        check("API: 상위 offline 가상 역할 assignable=false", by.get("claude.fe", {}).get("assignable") is False, by.get("claude.fe"))
        check("API: 상위 online 가상 역할 assignable=true", by.get("pickle1.infra", {}).get("assignable") is True, by.get("pickle1.infra"))
        check("API: 가상 역할 parent 누락 422", api("/api/agents", "POST", {"id": "ghost.role", "kind": "virtual", "parent_id": "nope"})[0] == 422)

        st, body = api("/api/events?since=0")
        types = [e["type"] for e in body.get("events", [])]
        check("API: 이벤트 기록(created/qa/approved/artifact)",
              all(t in types for t in ("report.created", "report.qa", "report.approved", "artifact.created")), types)

        # ── UI 통합 ──────────────────────────────────────
        owner_page_errors = []

        def wire(pg):
            pg.on("pageerror", lambda e: owner_page_errors.append(str(e)))

        def load(pg, key):
            pg.add_init_script("""
              localStorage.setItem('pickle-hq:config:v1', JSON.stringify({
                mode:'office_api',
                office:{baseUrl:'http://127.0.0.1:%d', key:'%s', pollMs:5000},
                supabase:{url:'',key:'',table:'hq_state',rowId:'main'},
                firebase:{url:'',path:'hq'}
              }));
            """ % (PROXY_PORT, key))

        with sync_playwright() as p:
            b = p.chromium.launch()
            c1 = b.new_context(viewport={"width": 1440, "height": 900})
            pg = c1.new_page()
            wire(pg)
            load(pg, OWNER_KEY)
            pg.goto("http://127.0.0.1:%d/index.html" % STATIC_PORT, wait_until="networkidle")
            pg.wait_for_timeout(3500)
            pg.click('.modebar__btn[data-view="approval"]')
            pg.wait_for_timeout(800)
            src = pg.inner_text("#apprSource")
            check("UI: 서버 reports 응답 수신 표시", "서버 /api/reports 응답 수신" in src, src[:80])
            check("UI: 서버 인증 행위자 표시", "서버 인증" in pg.inner_text("#actorHint"), pg.inner_text("#actorHint")[:80])
            check("UI: 서버 모드 행위자 전환 잠금", pg.eval_on_selector("#ledgerActor", "e=>e.disabled") is True)
            n_cards = pg.locator(".appr").count()
            check("UI: 서버 보고가 결재함에 표시", n_cards >= 2, n_cards)

            pg.click(".ldg-submit summary")
            pg.fill("#apprTitle", "UI 통합 상신")
            pg.fill("#apprTask", "TASK-UI")
            pg.select_option("#apprAuthor", "jihun")
            pg.select_option("#apprReviewer", "pickle2")
            pg.click("#approvalForm button[type=submit]")
            pg.wait_for_timeout(1500)
            st, body = api("/api/reports")
            titles = [r["title"] for r in body.get("reports", [])]
            check("UI: 상신이 서버에 기록됨", "UI 통합 상신" in titles, titles[:4])
            pg.screenshot(path=str(ROOT / "docs" / "p5-p6" / "pc-api-connected.png"))

            # 검수자 세션
            c2 = b.new_context(viewport={"width": 1440, "height": 900})
            p2 = c2.new_page()
            wire(p2)
            load(p2, PICKLE2_KEY)
            p2.goto("http://127.0.0.1:%d/index.html" % STATIC_PORT, wait_until="networkidle")
            p2.wait_for_timeout(3500)
            p2.click('.modebar__btn[data-view="approval"]')
            p2.wait_for_timeout(900)
            card = p2.locator(".appr", has_text="UI 통합 상신").first
            card.locator('[data-qa="pass"]').click()
            p2.wait_for_timeout(1500)
            st, body = api("/api/reports")
            ui_rep = next((r for r in body.get("reports", []) if r["title"] == "UI 통합 상신"), {})
            check("UI: 검수자 QA가 서버에 기록됨", ui_rep.get("status") == "approval_pending", ui_rep.get("status"))
            p2.screenshot(path=str(ROOT / "docs" / "p5-p6" / "pc-api-qa.png"))

            # 대표 승인
            pg.click("#ledgerRefresh")
            pg.wait_for_timeout(1500)
            card = pg.locator(".appr", has_text="UI 통합 상신").first
            card.locator('[data-decide="approve"]').click()
            pg.wait_for_timeout(300)
            pg.fill("#decisionReason", "E2E 승인")
            pg.click("#decisionSubmit")
            pg.wait_for_timeout(1500)
            st, body = api("/api/reports")
            ui_rep = next((r for r in body.get("reports", []) if r["title"] == "UI 통합 상신"), {})
            check("UI: 대표 승인이 서버에 기록됨", ui_rep.get("status") == "approved", ui_rep.get("status"))
            acts = [h.get("action") for h in ui_rep.get("history", [])]
            check("UI: 이력에 QA·승인 남음", "QA 통과" in acts and "승인" in acts, acts)
            pg.screenshot(path=str(ROOT / "docs" / "p5-p6" / "pc-api-approved.png"))
            check("UI: 페이지 예외 0", len(owner_page_errors) == 0, owner_page_errors[:3])
            b.close()

        proxy.shutdown()
        static.shutdown()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)

    fails = [r for r in RESULTS if not r[1]]
    print("\n==== RESULT %d/%d pass ====" % (len(RESULTS) - len(fails), len(RESULTS)))
    for n, ok, d in fails:
        print("FAILED:", n, "·", d)
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
