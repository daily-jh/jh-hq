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
  · P0 보안 보완(GPT #117): visibility ACL 교차 계정 403, 단일 공용키 fallback 차단,
    멱등키 범위(actor/kind/task/version/payload) 409, QA·결재 version 필수 422·구버전 409,
    tasks 동기화 아웃박스(pending/synced/failed·재시도·상태 대조), artifact 중복 범위
  · P1 보안 보완(GPT #133·#136·#137 ①·② / Claude #131): 이벤트·SSE ACL 차단,
    LEGACY_API_KEY 공용키 호환(읽기 전용·대표 결재 불가), 발신자 위조(sender/actor/author_id) 403
  · M-1(2026-11-29 QA): 같은 task_id 참여자로 타인 private 자료를 열람하는 우회 차단(403),
    등록되지 않은 담당자 지정 422, 참여자로는 이벤트도 새지 않음
  · M-2(2026-11-29 QA): /api/health 의 service 식별자, HEAD /api/health 200 · 본문 없음
  · UI: 서버 연결 시 결재함이 서버 보고를 표시하고, 상신→QA→승인이 실제 서버에 기록되는지
"""
import functools
import hashlib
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
TASKS_PORT = 8792
OWNER_KEY = "owner-test-key-123"
PICKLE1_KEY = "pickle1-test-key-456"
PICKLE2_KEY = "pickle2-test-key-789"
SHARED_KEY = "legacy-shared-key-000"
LEGACY_KEY = "legacy-public-key-777"
MOCK_TASKS_KEY = "mock-tasks-key"

RESULTS = []
TASKS_CALLS = []
TASKS_STATE = {"failed_once": False}


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + ((" · " + str(detail)) if detail else ""))


def base_env():
    """상속된 서버 설정을 지워 테스트가 환경에 좌우되지 않게 한다."""
    drop = ("JHQ_KEYS", "PICKLE_HQ_API_KEY", "JHQ_TASKS_URL", "JHQ_TASKS_KEY", "LEGACY_API_KEY")
    return {k: v for k, v in os.environ.items() if not k.startswith("JHQ_KEY_") and k not in drop}


def api(path, method="GET", body=None, key=OWNER_KEY, headers=None, raw=None, port=SVC_PORT):
    url = "http://127.0.0.1:%d%s" % (port, path)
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


def download_code(aid, key):
    req = urllib.request.Request("http://127.0.0.1:%d/api/artifacts/%s/download" % (SVC_PORT, aid),
                                 headers={"x-api-key": key})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            r.read()
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def head_health():
    """HEAD /api/health — 상태코드와 본문(비어 있어야 한다)."""
    req = urllib.request.Request("http://127.0.0.1:%d/api/health" % SVC_PORT, method="HEAD")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def sse_snapshot(key, since=0, seconds=6.0):
    """SSE 스트림의 첫 배치를 받아 문자열로 돌려준다(events + 첫 keep-alive 까지)."""
    req = urllib.request.Request(
        "http://127.0.0.1:%d/api/events/stream?since=%d" % (SVC_PORT, since),
        headers={"x-api-key": key, "Accept": "text/event-stream", "Last-Event-ID": str(since)})
    buf = []
    started = time.time()
    with urllib.request.urlopen(req, timeout=8) as r:
        while time.time() - started < seconds:
            line = r.readline()
            if not line:
                break
            text = line.decode("utf-8", "replace")
            buf.append(text)
            if ": keep-alive" in text and any("data:" in x for x in buf):
                break
    return "".join(buf)


class MockTasks(http.server.BaseHTTPRequestHandler):
    """기존 메인 서버 /api/tasks/{id} 대역 — PATCH 호출·응답 상태를 기록한다."""
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _json(self, code, body):
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_PATCH(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        raw = self.rfile.read(n) if n else b""
        path = urllib.parse.urlparse(self.path).path
        task_id = path.rsplit("/", 1)[-1]
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            body = {}
        TASKS_CALLS.append({"path": path, "task_id": task_id,
                            "key": self.headers.get("x-api-key"), "body": body})
        if task_id == "TASK-SYNC-FAIL" and not TASKS_STATE["failed_once"]:
            TASKS_STATE["failed_once"] = True
            return self._json(500, {"error": "temporary failure"})
        if task_id == "TASK-SYNC-MISMATCH":
            return self._json(200, {"id": task_id, "status": "doing"})
        return self._json(200, {"id": task_id, "status": body.get("status") or ""})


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


def probe_whoami(env_extra, port, key):
    """키 구성만 다른 임시 서버를 띄워 /api/whoami 응답을 본다(단일키 fallback 차단 검증)."""
    tmp2 = Path(tempfile.mkdtemp(prefix="jhq-keyprobe-"))
    env2 = base_env()
    env2.update({
        "JHQ_PORT": str(port), "JHQ_HOST": "127.0.0.1",
        "JHQ_DATA": str(tmp2 / "jhq.json"), "JHQ_STORAGE": str(tmp2 / "artifacts"),
        "JHQ_CORS_ORIGINS": "*", "JHQ_RATE_PER_MIN": "1000",
    })
    env2.update(env_extra)
    proc2 = subprocess.Popen([sys.executable, str(ROOT / "server" / "jhq-upgrade-service.py")],
                             env=env2, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if not wait_port(port, timeout=10):
            return None, {}
        return api("/api/whoami", key=key, port=port)
    finally:
        proc2.terminate()
        try:
            proc2.wait(timeout=5)
        except Exception:
            proc2.kill()
        shutil.rmtree(tmp2, ignore_errors=True)


def main():
    tmp = Path(tempfile.mkdtemp(prefix="jhq-e2e-"))
    env = base_env()
    env.update({
        "JHQ_PORT": str(SVC_PORT), "JHQ_HOST": "127.0.0.1",
        "JHQ_DATA": str(tmp / "jhq.json"), "JHQ_STORAGE": str(tmp / "artifacts"),
        # 역할별 개별 키만 — 공용 단일키(PICKLE_HQ_API_KEY)는 fallback 으로 쓰이지 않아야 한다.
        "JHQ_KEY_JIHUN": OWNER_KEY, "JHQ_KEY_PICKLE1": PICKLE1_KEY, "JHQ_KEY_PICKLE2": PICKLE2_KEY,
        "PICKLE_HQ_API_KEY": SHARED_KEY,
        # 기존 :8787 공용키 호환(선택) — 읽기 전용 행위자 legacy
        "LEGACY_API_KEY": LEGACY_KEY,
        "JHQ_TASKS_URL": "http://127.0.0.1:%d" % TASKS_PORT, "JHQ_TASKS_KEY": MOCK_TASKS_KEY,
        "JHQ_TASKS_TIMEOUT": "3", "JHQ_SYNC_RETRY_SEC": "1", "JHQ_SYNC_MAX_ATTEMPTS": "4",
        "JHQ_CORS_ORIGINS": "*", "JHQ_RATE_PER_MIN": "10000",
    })
    proc = subprocess.Popen([sys.executable, str(ROOT / "server" / "jhq-upgrade-service.py")],
                            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        if not wait_port(SVC_PORT):
            print("server failed to start:", proc.stdout.read()[:800] if proc.stdout else "")
            return 1
        tasks_mock = server(MockTasks, TASKS_PORT)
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
            "author_id": "jihun", "reviewer_id": "pickle2", "dept": "3F 대표실",
            "version": "v1", "body": ["계약 검증"], "idem_key": "e2e-1",
        })
        check("API: 같은 idem_key 재전송은 200 · 중복 0", st2 == 200 and body2.get("report", {}).get("id") == rid, st2)
        st2, body2 = api("/api/reports", "POST", {
            "kind": "approval", "task_id": "TASK-E2E", "title": "E2E 서버 상신 (본문 변조)",
            "author_id": "jihun", "reviewer_id": "pickle2", "dept": "3F 대표실",
            "version": "v1", "body": ["계약 검증"], "idem_key": "e2e-1",
        })
        check("API: 같은 idem_key·다른 payload 는 409", st2 == 409, (st2, body2.get("error")))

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
        st, body = api("/api/agents", "POST", {"id": "bad.conc", "kind": "account", "name": "비숫자", "concurrency": "세개"})
        check("API: concurrency 비숫자 422(500 아님)", st == 422, (st, body.get("error")))

        st, body = api("/api/events?since=0")
        types = [e["type"] for e in body.get("events", [])]
        check("API: 이벤트 기록(created/qa/approved/artifact)",
              all(t in types for t in ("report.created", "report.qa", "report.approved", "artifact.created")), types)

        # ── P0 보안·무결성 (GPT #117) ────────────────────────
        def upload(key, name, data, task="", version="v1", vis="private", mime="text/markdown"):
            return api("/api/artifacts", "POST", raw=data, key=key, headers={
                "Content-Type": mime, "x-file-name": urllib.parse.quote(name),
                "x-task-id": task, "x-version": version, "x-visibility": vis})

        def make_approval(task, idem):
            st_, body_ = api("/api/reports", "POST", {
                "kind": "approval", "task_id": task, "title": "동기화 " + task,
                "reviewer_id": "pickle2", "version": "v1", "idem_key": idem})
            rid_ = (body_.get("report") or {}).get("id")
            api("/api/reports/%s/qa" % rid_, "PATCH", {"result": "passed", "version": "v1"}, key=PICKLE2_KEY)
            return rid_

        # 2) 단일 공용키 fallback 폐지 — 역할별 개별 키만
        st, body = api("/api/whoami", key=SHARED_KEY)
        check("P0-2: 공용키(PICKLE_HQ_API_KEY)로는 401", st == 401, (st, body.get("error")))
        st, body = probe_whoami({"PICKLE_HQ_API_KEY": SHARED_KEY}, 8801, SHARED_KEY)
        check("P0-2: 공용키만 설정한 서버도 401", st == 401, st)
        st, body = probe_whoami({"PICKLE_HQ_API_KEY": SHARED_KEY, "JHQ_KEY_JIHUN": SHARED_KEY}, 8802, SHARED_KEY)
        check("P0-2: 공용키를 역할 키로 재사용하면 비활성(401)", st == 401, st)
        st, body = probe_whoami({"JHQ_KEY_PICKLE1": PICKLE1_KEY}, 8803, PICKLE1_KEY)
        check("P0-2: 역할별 개별 키는 동작(pickle1/agent)",
              st == 200 and body.get("actor") == "pickle1" and body.get("role") == "agent", body)
        st, body = probe_whoami({"JHQ_KEY_PICKLE1": PICKLE1_KEY}, 8803, SHARED_KEY)
        check("P0-2: 미설정 역할은 공용키로도 401", st == 401, st)

        # 1) ACL — visibility/참여자 기반 열람 제한
        st, b1 = upload(PICKLE1_KEY, "pickle1-private.md", b"p1-private-bytes", "TASK-ACL-P1")
        p1_priv = b1.get("artifact") or {}
        st, b2 = upload(PICKLE2_KEY, "pickle2-private.md", b"p2-private-bytes", "TASK-ACL-P2")
        p2_priv = b2.get("artifact") or {}
        st, b3 = upload(PICKLE2_KEY, "ceo-only-artifact.md", b"ceo-only-bytes", "TASK-ACL-CEO", vis="ceo_only")
        ceo_art = b3.get("artifact") or {}
        st, b4 = upload(OWNER_KEY, "staff-doc.md", b"staff-doc-bytes", "TASK-ACL-STAFF", vis="internal_staff")
        staff_art = b4.get("artifact") or {}
        check("P0-1: 아티팩트 업로드 4건 201", all(a.get("id") for a in (p1_priv, p2_priv, ceo_art, staff_art)),
              (st, b4.get("error")))
        st, body = api("/api/artifacts", key=PICKLE1_KEY)
        ids = {a["id"] for a in body.get("artifacts", [])}
        check("P0-1: 직원 목록에 internal_staff·본인 private 포함",
              staff_art.get("id") in ids and p1_priv.get("id") in ids, sorted(ids))
        check("P0-1: 직원 목록에서 타인 private·ceo_only 제외",
              p2_priv.get("id") not in ids and ceo_art.get("id") not in ids, sorted(ids))
        check("P0-1: 타인 private 다운로드 403", download_code(p2_priv.get("id"), PICKLE1_KEY) == 403)
        check("P0-1: ceo_only 다운로드 직원 403", download_code(ceo_art.get("id"), PICKLE1_KEY) == 403)
        check("P0-1: 본인 private 다운로드 200", download_code(p1_priv.get("id"), PICKLE1_KEY) == 200)
        check("P0-1: 대표는 ceo_only·타인 private 다운로드 200",
              download_code(ceo_art.get("id"), OWNER_KEY) == 200 and download_code(p2_priv.get("id"), OWNER_KEY) == 200)
        st, body = upload(OWNER_KEY, "사례관리대상자_명단.md", b"case-data-bytes", "TASK-ACL-CASE")
        check("P0-1: 사례관리 원본 파일명 업로드 거부(422)", st == 422, (st, body.get("error")))
        st, body = upload(OWNER_KEY, "pixel.svg", b"<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>",
                          "TASK-ACL-SVG", vis="internal_staff", mime="image/svg+xml")
        check("P0-1(추가): SVG 업로드 차단(415)", st == 415, (st, body.get("error")))
        orphan_bytes = b"orphan-blob-check-bytes"
        st, body = upload(OWNER_KEY, "orphan.md", orphan_bytes, "TASK-ACL-ORPHAN", vis="not-a-visibility")
        orphan = (tmp / "artifacts" / hashlib.sha256(orphan_bytes).hexdigest()).exists()
        check("P0-1(추가): 잘못된 visibility 422 · 디스크에 고아 blob 없음", st == 422 and not orphan, (st, orphan))

        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-ACL-R1",
                                                "title": "대표 전용 보고", "visibility": "ceo_only", "idem_key": "acl-ceo"})
        ceo_rep = body.get("report") or {}
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-ACL-R2",
                                                "title": "피클1 비공개 보고", "visibility": "private", "idem_key": "acl-p1"},
                       key=PICKLE1_KEY)
        p1_rep = body.get("report") or {}
        st, body = api("/api/reports", key=PICKLE1_KEY)
        rids = {r["id"] for r in body.get("reports", [])}
        check("P0-1: 직원 보고 목록에서 ceo_only 제외", ceo_rep.get("id") not in rids, rids)
        check("P0-1: 직원 보고 목록에 본인 private 포함", p1_rep.get("id") in rids)
        st, body = api("/api/reports/%s" % ceo_rep.get("id"), key=PICKLE1_KEY)
        check("P0-1: 교차 계정 보고 단건 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports/%s" % ceo_rep.get("id"))
        check("P0-1: 대표는 ceo_only 보고 열람 200", st == 200, st)
        st, body = api("/api/reports/%s" % p1_rep.get("id"), key=PICKLE2_KEY)
        check("P0-1: 타인 private 보고 403", st == 403, st)
        st, body = api("/api/reports")
        check("P0-1: 대표 목록에는 ceo_only·private 모두 포함",
              {ceo_rep.get("id"), p1_rep.get("id")} <= {r["id"] for r in body.get("reports", [])})
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-ACL-R3",
                                                "title": "담당자 지정 비공개", "assignee_id": "pickle1",
                                                "visibility": "private", "idem_key": "acl-r3"})
        assignee_rep = body.get("report") or {}
        st, body = api("/api/reports/%s" % assignee_rep.get("id"), key=PICKLE1_KEY)
        check("P0-1: 담당자(assignee)는 비공개 보고 열람 200", st == 200, st)
        st, body = api("/api/reports/%s" % assignee_rep.get("id"), key=PICKLE2_KEY)
        check("P0-1: 비담당 직원은 비공개 보고 403", st == 403, st)

        # ── M-1: 같은 task_id 참여자 기반 private 자료 열람 우회 차단 (2026-11-29 QA) ──
        # 공격: 타인이 피해자 업무와 같은 task_id 로 (담당자를 피해자로 적어) 보고를 상신한 뒤 private 자료를 내려받기
        st, body = api("/api/reports", "POST", {
            "kind": "report", "task_id": "TASK-ACL-P1", "title": "타인 업무에 얹은 보고",
            "assignee_id": "pickle1", "visibility": "internal_staff",
            "version": "v1", "idem_key": "m1-enroll"}, key=PICKLE2_KEY)
        check("M-1: 같은 task_id 로 보고 상신은 201(참여자 등록 시도)",
              st == 201 and (body.get("report") or {}).get("assignee_id") == "pickle1", (st, body.get("error")))
        check("M-1: 그래도 타인 private 자료 다운로드 403", download_code(p1_priv.get("id"), PICKLE2_KEY) == 403)
        st, body = api("/api/artifacts", key=PICKLE2_KEY)
        check("M-1: 타인 private 자료가 목록에도 없음",
              p1_priv.get("id") not in {a["id"] for a in body.get("artifacts", [])})
        st, body = api("/api/events?since=0", key=PICKLE2_KEY)
        leaked = [e for e in body.get("events", []) if e.get("aggregate_id") == p1_priv.get("id")]
        check("M-1: 타인 private 자료 이벤트도 직원에게 숨김", leaked == [], len(leaked))
        st, body = api("/api/reports", "POST", {
            "kind": "report", "task_id": "TASK-ACL-P1", "title": "미등록 담당자 지정",
            "assignee_id": "ghost-agent", "version": "v1", "idem_key": "m1-ghost"}, key=PICKLE2_KEY)
        check("M-1: 등록되지 않은 담당자 지정 422", st == 422, (st, body.get("error")))
        check("M-1: 피해자 본인은 여전히 열람 200", download_code(p1_priv.get("id"), PICKLE1_KEY) == 200)
        check("M-1: 대표는 여전히 열람 200", download_code(p1_priv.get("id"), OWNER_KEY) == 200)
        check("M-1: 팀 공유(internal_staff)는 그대로 열람 200", download_code(staff_art.get("id"), PICKLE2_KEY) == 200)

        # ── M-2: /api/health 서비스 식별자 + HEAD (설치 스크립트 오탐 방지) ──
        st, body = api("/api/health")
        check("M-2: health 에 service 식별자", st == 200 and body.get("service") == "jhq-upgrade",
              (st, body.get("service")))
        code, payload = head_health()
        check("M-2: HEAD /api/health 200 · 본문 없음", code == 200 and payload == b"", (code, payload[:40]))

        # 3) 멱등키 범위 + 동일 (task, kind, version) 중복 상신 차단
        idem_payload = {"kind": "report", "task_id": "TASK-IDEM", "title": "멱등 범위 검증",
                        "version": "v1", "body": ["동일 요청"], "idem_key": "idem-scope-1"}
        st, body = api("/api/reports", "POST", idem_payload, key=PICKLE1_KEY)
        idem_rid = (body.get("report") or {}).get("id")
        check("P0-3: 멱등키 첫 상신 201", st == 201 and idem_rid, st)
        st, body = api("/api/reports", "POST", idem_payload, key=PICKLE1_KEY)
        check("P0-3: 같은 키·같은 내용 재전송 200 동일 id",
              st == 200 and (body.get("report") or {}).get("id") == idem_rid, st)
        changed = dict(idem_payload)
        changed["body"] = ["다른 내용"]
        st, body = api("/api/reports", "POST", changed, key=PICKLE1_KEY)
        check("P0-3: 같은 키·다른 payload 409", st == 409, (st, body.get("error")))
        other_task = dict(idem_payload)
        other_task["task_id"] = "TASK-IDEM-2"
        st, body = api("/api/reports", "POST", other_task, key=PICKLE1_KEY)
        check("P0-3: 같은 키·다른 task 409", st == 409, st)
        st, body = api("/api/reports", "POST", idem_payload, key=PICKLE2_KEY)
        check("P0-3: 같은 키·다른 actor 409", st == 409, st)
        dup = dict(idem_payload)
        dup["idem_key"] = "idem-scope-2"
        st, body = api("/api/reports", "POST", dup, key=PICKLE1_KEY)
        check("P0-3: 다른 키로 동일 task/kind/version 중복 상신 409", st == 409, (st, body.get("error")))

        # 4) QA·결재 version 필수 + 구버전 승인 차단·반려 후 최신 버전 연결
        st, body = api("/api/reports", "POST", {"kind": "approval", "task_id": "TASK-VER", "title": "버전 검증 v1",
                                                "reviewer_id": "pickle2", "version": "v1", "idem_key": "ver-1"})
        ver1 = body.get("report") or {}
        st, body = api("/api/reports/%s/qa" % ver1.get("id"), "PATCH", {"result": "passed"}, key=PICKLE2_KEY)
        check("P0-4: QA version 누락 422", st == 422, (st, body.get("error")))
        st, body = api("/api/reports/%s/qa" % ver1.get("id"), "PATCH", {"result": "passed", "version": "v1"}, key=PICKLE2_KEY)
        check("P0-4: v1 QA 통과 → approval_pending",
              st == 200 and (body.get("report") or {}).get("status") == "approval_pending", st)
        st, body = api("/api/reports/%s/decision" % ver1.get("id"), "POST", {"decision": "approve"})
        check("P0-4: 결재 version 누락 422", st == 422, (st, body.get("error")))
        st, body = api("/api/reports", "POST", {"kind": "approval", "task_id": "TASK-VER", "title": "버전 검증 v2",
                                                "reviewer_id": "pickle2", "version": "v2", "idem_key": "ver-2"})
        ver2 = body.get("report") or {}
        check("P0-4: 같은 업무 v2 상신 201", st == 201 and ver2.get("id"), (st, body.get("error")))
        st, body = api("/api/reports/%s" % ver1.get("id"))
        check("P0-4: v1 은 superseded 로 내려감",
              st == 200 and (body.get("report") or {}).get("status") == "superseded",
              (body.get("report") or {}).get("status"))
        st, body = api("/api/reports/%s/qa" % ver1.get("id"), "PATCH", {"result": "passed", "version": "v1"}, key=PICKLE2_KEY)
        check("P0-4: 구버전 QA 409", st == 409, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % ver1.get("id"), "POST", {"decision": "approve", "version": "v1"})
        check("P0-4: 구버전 승인 409", st == 409, (st, body.get("error")))
        st, body = api("/api/reports/%s/qa" % ver2.get("id"), "PATCH", {"result": "passed", "version": "v2"}, key=PICKLE2_KEY)
        check("P0-4: 최신 v2 QA 200", st == 200 and (body.get("report") or {}).get("status") == "approval_pending", st)
        st, body = api("/api/reports/%s/decision" % ver2.get("id"), "POST", {"decision": "approve", "version": "v2"})
        check("P0-4: 최신 v2 승인 200", st == 200 and (body.get("report") or {}).get("status") == "approved", st)

        # 5) 승인/반려 → tasks 동기화 아웃박스 (실제 PATCH·재시도·상태 대조)
        rid_sync = make_approval("TASK-SYNC", "sync-ok-1")
        st, body = api("/api/reports/%s/decision" % rid_sync, "POST", {"decision": "approve", "version": "v1"})
        check("P0-5: 승인 응답에 outbox id", st == 200 and body.get("sync_outbox_id"), (st, body.get("sync_outbox_id")))
        st, body = api("/api/sync-outbox")
        entry = next((e for e in body.get("outbox", []) if e.get("task_id") == "TASK-SYNC"), {})
        check("P0-5: 아웃박스 synced", entry.get("status") == "synced", entry.get("status"))
        call = next((c for c in TASKS_CALLS if c["task_id"] == "TASK-SYNC"), {})
        check("P0-5: 메인 서버 PATCH 실제 호출(/api/tasks/TASK-SYNC)", call.get("path") == "/api/tasks/TASK-SYNC", call)
        check("P0-5: PATCH 본문 status=done · x-api-key 전달",
              (call.get("body") or {}).get("status") == "done" and call.get("key") == MOCK_TASKS_KEY, call)
        st, body = api("/api/events?since=0")
        sync_events = [e for e in body.get("events", []) if e.get("type") == "task.sync"]
        check("P0-5: 이벤트 task.sync 기록",
              any((e.get("payload") or {}).get("status") == "synced" for e in sync_events), sync_events[-2:])

        rid_fail = make_approval("TASK-SYNC-FAIL", "sync-fail-1")
        api("/api/reports/%s/decision" % rid_fail, "POST", {"decision": "approve", "version": "v1"})
        st, body = api("/api/sync-outbox")
        failed = next((e for e in body.get("outbox", []) if e.get("task_id") == "TASK-SYNC-FAIL"), {})
        check("P0-5: 첫 전송 실패 → failed(HTTP 500)",
              failed.get("status") == "failed" and "HTTP 500" in (failed.get("last_error") or ""), failed)
        retried = False
        deadline = time.time() + 10
        while time.time() < deadline:
            st, body = api("/api/sync-outbox")
            cur = next((e for e in body.get("outbox", []) if e.get("task_id") == "TASK-SYNC-FAIL"), {})
            if cur.get("status") == "synced":
                retried = True
                break
            time.sleep(0.4)
        check("P0-5: 재시도 큐가 failed 건을 synced 로 복구", retried, cur)

        rid_mis = make_approval("TASK-SYNC-MISMATCH", "sync-mis-1")
        api("/api/reports/%s/decision" % rid_mis, "POST", {"decision": "approve", "version": "v1"})
        st, body = api("/api/sync-outbox")
        mismatch = next((e for e in body.get("outbox", []) if e.get("task_id") == "TASK-SYNC-MISMATCH"), {})
        check("P0-5: 응답 상태 대조 불일치 → failed(status mismatch)",
              mismatch.get("status") == "failed" and "status mismatch" in (mismatch.get("last_error") or ""), mismatch)
        st, body = api("/api/sync-outbox", key=PICKLE1_KEY)
        check("P0-5: 아웃박스 조회는 대표 전용(직원 403)", st == 403, st)

        # 6) artifact 중복 판정 범위 (task_id, version, visibility, digest, filename)
        st, d1 = upload(OWNER_KEY, "dedup-spec.md", b"dedup-bytes", "TASK-DEDUP", vis="internal_staff")
        a1 = (d1.get("artifact") or {}).get("id")
        st, d2 = upload(OWNER_KEY, "dedup-spec.md", b"dedup-bytes", "TASK-DEDUP", vis="internal_staff")
        check("P0-6: 같은 범위 재업로드 200 · 동일 id",
              st == 200 and (d2.get("artifact") or {}).get("id") == a1, st)
        st, d3 = upload(OWNER_KEY, "dedup-spec.md", b"dedup-bytes", "TASK-DEDUP-2", vis="internal_staff")
        check("P0-6: 다른 task 는 별도 아티팩트 201",
              st == 201 and (d3.get("artifact") or {}).get("id") != a1, st)
        st, d4 = upload(OWNER_KEY, "dedup-spec.md", b"dedup-bytes-v2", "TASK-DEDUP", vis="internal_staff")
        check("P0-6: 같은 슬롯·다른 내용 409 충돌", st == 409, (st, d4.get("error")))
        st, d5 = upload(OWNER_KEY, "dedup-spec.md", b"dedup-bytes", "TASK-DEDUP", vis="ceo_only")
        check("P0-6: 같은 digest·다른 visibility 는 별도 201",
              st == 201 and (d5.get("artifact") or {}).get("id") != a1, st)

        # ── P1 보안 보완 (GPT #133·#136·#137 ①·② / Claude #131) ──────────
        # ① 이벤트·SSE ACL — 인증된 호출자의 actor 기준으로 보고·자료 이벤트를 걸러야 한다.
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-EVT-STAFF",
                                                "title": "이벤트 범위 내부 보고", "visibility": "internal_staff",
                                                "idem_key": "evt-staff"})
        staff_rep = (body.get("report") or {}).get("id")
        check("P1-1: 이벤트 검증용 내부 보고 201", st == 201 and staff_rep, (st, body.get("error")))

        def event_pairs(key):
            st_, b_ = api("/api/events?since=0&limit=500", key=key)
            pairs_ = {(e.get("type"), e.get("aggregate_id")) for e in b_.get("events", [])}
            return st_, b_, pairs_, json.dumps(b_, ensure_ascii=False)

        st_o, b_o, pairs_o, raw_o = event_pairs(OWNER_KEY)
        st_1, b_1, pairs_1, raw_1 = event_pairs(PICKLE1_KEY)
        st_2, b_2, pairs_2, raw_2 = event_pairs(PICKLE2_KEY)
        check("P1-1: 대표 이벤트 목록은 ceo_only 보고·자료 이벤트 포함",
              st_o == 200 and ("report.created", ceo_rep.get("id")) in pairs_o
              and ("artifact.created", ceo_art.get("id")) in pairs_o, sorted(pairs_o)[:6])
        check("P1-1: 직원 이벤트 목록에서 ceo_only 보고 이벤트 제외",
              ("report.created", ceo_rep.get("id")) not in pairs_1
              and ("report.created", ceo_rep.get("id")) not in pairs_2,
              [p for p in pairs_1 if p[1] == ceo_rep.get("id")])
        check("P1-1: 직원 이벤트 목록에서 ceo_only 자료 이벤트 제외",
              ("artifact.created", ceo_art.get("id")) not in pairs_1,
              [p for p in pairs_1 if p[1] == ceo_art.get("id")])
        check("P1-1: 타인 private 보고 이벤트 제외(피클2←피클1)",
              ("report.created", p1_rep.get("id")) not in pairs_2, b_2.get("events") is None)
        check("P1-1: 작성자 본인 private 보고 이벤트는 포함",
              ("report.created", p1_rep.get("id")) in pairs_1)
        check("P1-1: 내부 보고 이벤트는 직원에게 포함", ("report.created", staff_rep) in pairs_1)
        check("P1-1: 직원 이벤트 응답에 ceo_only 제목 문자열 0",
              "대표 전용 보고" not in raw_1 and "대표 전용 보고" not in raw_2)
        check("P1-1: 대표 이벤트에는 ceo_only 제목 포함", "대표 전용 보고" in raw_o)
        ceo_seq = next((e["seq"] for e in b_o.get("events", []) if e.get("aggregate_id") == ceo_rep.get("id")), 0)
        st, body = api("/api/events?since=%d&limit=1" % max(0, ceo_seq - 1), key=PICKLE1_KEY)
        check("P1-1: 숨긴 이벤트도 커서는 전진(무한 재조회 방지)",
              st == 200 and int(body.get("cursor") or 0) >= ceo_seq, (ceo_seq, body.get("cursor")))

        # SSE 도 같은 ACL 이어야 한다 — 새 이벤트 2건을 만든 뒤 두 계정으로 비교한다.
        st, body = api("/api/events?since=0&limit=1", key=OWNER_KEY)
        since_seq = int(body.get("last_seq") or 0)
        api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SSE-CEO",
                                      "title": "SSE 대표 비밀", "visibility": "ceo_only", "idem_key": "sse-ceo"})
        api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SSE-STAFF",
                                      "title": "SSE 직원 공개", "visibility": "internal_staff", "idem_key": "sse-staff"})
        live1 = sse_snapshot(PICKLE1_KEY, since=since_seq)
        liveo = sse_snapshot(OWNER_KEY, since=since_seq)
        check("P1-1: SSE 스트림(직원)에 ceo_only 이벤트 0",
              st_o == 200 and "SSE 대표 비밀" not in live1 and "TASK-SSE-CEO" not in live1, live1[:140])
        check("P1-1: SSE 스트림(직원)에 내부 이벤트 포함", "SSE 직원 공개" in live1, live1[:140])
        check("P1-1: SSE 스트림(대표)에는 ceo_only 이벤트 포함", "SSE 대표 비밀" in liveo, liveo[:140])

        # ② 기존 :8787 공용키 호환(LEGACY_API_KEY) — 읽기 전용·대표 결재 불가
        st, body = api("/api/whoami", key=LEGACY_KEY)
        check("P1-2: LEGACY 공용키 whoami · role=legacy·읽기 전용",
              st == 200 and body.get("actor") == "legacy" and body.get("role") == "legacy"
              and body.get("can_write") is False and body.get("can_approve") is False, body)
        st, body = api("/api/reports", key=LEGACY_KEY)
        lids = {r["id"] for r in body.get("reports", [])}
        check("P1-2: LEGACY 목록에서 ceo_only·타인 private 제외",
              ceo_rep.get("id") not in lids and p1_rep.get("id") not in lids, sorted(lids))
        check("P1-2: LEGACY 목록에 내부 보고 포함", staff_rep in lids)
        st, body = api("/api/reports/%s" % ceo_rep.get("id"), key=LEGACY_KEY)
        check("P1-2: LEGACY ceo_only 단건 403", st == 403, (st, body.get("error")))
        check("P1-2: LEGACY ceo_only 자료 다운로드 403", download_code(ceo_art.get("id"), LEGACY_KEY) == 403)
        check("P1-2: LEGACY 내부 자료 다운로드 200", download_code(staff_art.get("id"), LEGACY_KEY) == 200)
        st, body = api("/api/reports", "POST", {"kind": "approval", "task_id": "TASK-LEGACY",
                                                "title": "legacy 상신", "reviewer_id": "pickle2",
                                                "idem_key": "legacy-1"}, key=LEGACY_KEY)
        check("P1-2: LEGACY 상신(쓰기) 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports/%s/decision" % ver2.get("id"), "POST",
                       {"decision": "approve", "version": "v2"}, key=LEGACY_KEY)
        check("P1-2: LEGACY 대표 결재 시도 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports/%s/qa" % rid_sync, "PATCH", {"result": "passed", "version": "v1"}, key=LEGACY_KEY)
        check("P1-2: LEGACY QA 403", st == 403, st)
        st, body = api("/api/artifacts", "POST", raw=b"legacy-bytes", key=LEGACY_KEY, headers={
            "Content-Type": "text/plain", "x-file-name": "legacy.txt"})
        check("P1-2: LEGACY 업로드 403", st == 403, st)
        st, body = api("/api/sync-outbox", key=LEGACY_KEY)
        check("P1-2: LEGACY 아웃박스 403", st == 403, st)
        st, body = api("/api/events?since=0", key=LEGACY_KEY)
        check("P1-2: LEGACY 이벤트도 ACL 적용(ceo_only 제외)",
              st == 200 and all(e.get("aggregate_id") != ceo_rep.get("id") for e in body.get("events", [])),
              st)
        st, body = probe_whoami({"JHQ_KEY_PICKLE1": PICKLE1_KEY, "LEGACY_API_KEY": PICKLE1_KEY}, 8805, PICKLE1_KEY)
        check("P1-2: LEGACY 값이 역할 키와 같으면 역할 키 우선(actor=pickle1)",
              st == 200 and body.get("actor") == "pickle1", body)
        st, body = probe_whoami({"JHQ_KEY_PICKLE1": PICKLE1_KEY}, 8806, LEGACY_KEY)
        check("P1-2: LEGACY_API_KEY 미설정 서버에서는 공용키 401", st == 401, st)
        st, body = probe_whoami({"JHQ_KEY_PICKLE1": PICKLE1_KEY, "LEGACY_API_KEY": "short"}, 8807, "short")
        check("P1-2: 너무 짧은 LEGACY_API_KEY 는 꺼짐(401)", st == 401, st)

        # ③ 발신자 위조 차단 — 본문의 신원 필드가 인증 행위자와 다르면 403
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SPOOF", "title": "위조 상신",
                                                "author_id": "pickle2", "idem_key": "spoof-1"}, key=PICKLE1_KEY)
        check("P1-3: 다른 사람 author_id 위조 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SPOOF", "title": "위조 발신",
                                                "sender": "jihun", "idem_key": "spoof-2"}, key=PICKLE1_KEY)
        check("P1-3: sender 위조 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SPOOF", "title": "위조 행위자",
                                                "actor": "jihun", "idem_key": "spoof-3"}, key=PICKLE2_KEY)
        check("P1-3: actor 필드 위조 403", st == 403, (st, body.get("error")))
        st, body = api("/api/reports", "POST", {"kind": "report", "task_id": "TASK-SPOOF", "title": "정상 상신",
                                                "author_id": "pickle1", "idem_key": "spoof-ok"}, key=PICKLE1_KEY)
        check("P1-3: 자기 이름 author_id 는 정상 201", st == 201, (st, body.get("error")))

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
