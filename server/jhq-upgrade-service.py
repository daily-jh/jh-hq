#!/usr/bin/env python3
"""
JH-HQ P5~P6 서버 업그레이드 — 결재/보고, 자료실, 조직, 이벤트 API.

기존 AWS 비서실 서버(/api/state · /api/messages · /api/tasks)는 그대로 두고,
그 서버 앞단(리버스 프록시) 또는 별도 포트에서 이 서비스가 다음 경로를 맡는다.

    GET    /api/health
    GET    /api/whoami
    GET    /api/reports?status=&kind=&limit=
    POST   /api/reports                     {kind, task_id, title, author_id, reviewer_id, dept, version, category, body, artifact_refs}
    PATCH  /api/reports/{id}/qa             {result: passed|failed, note, version}
    POST   /api/reports/{id}/decision       {decision: approve|reject|supplement, reason, version}
    GET    /api/artifacts
    POST   /api/artifacts                   (원본 바이트 본문 + x-file-name, x-task-id, x-visibility)
    GET    /api/artifacts/{id}/download
    GET    /api/agents
    POST   /api/agents                      {id, parent_id, kind, name, role, capabilities, concurrency, connection_status}
    GET    /api/events?since=&limit=
    GET    /api/events/stream               (SSE, Last-Event-ID 지원)

의존성 없음 — Python 3.9+ 표준 라이브러리만 쓴다. 데이터는 JSON 한 파일과
artifacts/ 디렉터리에 저장하고, 원자적 교체(os.replace)로 반쯤 쓰인 파일을 남기지 않는다.

환경변수
    JHQ_PORT=8787
    JHQ_DATA=/var/lib/jhq/jhq.json
    JHQ_STORAGE=/var/lib/jhq/artifacts
    JHQ_KEYS='{"jihun":{"key":"...","role":"owner"},"pickle1":{"key":"...","role":"agent"},"pickle2":{"key":"...","role":"agent"}}'
    PICKLE_HQ_API_KEY=...            (JHQ_KEYS 가 없을 때 단일 키 = 대표)
    JHQ_CORS_ORIGINS=https://daily-jh.github.io,http://localhost:8130
    JHQ_MAX_UPLOAD_MB=50
    JHQ_RATE_PER_MIN=240

보안 원칙
    · 키는 로그·응답·화면에 남기지 않는다. 이 파일에 키를 적지 않는다.
    · 승인·반려는 대표(role=owner)만. QA 는 검수자만, 작성자 자체 QA 금지.
    · 파일 이름은 basename 으로 정리하고 저장 키는 sha256 만 쓴다(경로 탈출 차단).
    · 공개 GitHub 에는 승인된 공개 에셋만 올린다. 이 서비스는 비공개 저장소다.
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import re
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DATA_FILE = Path(os.environ.get("JHQ_DATA", Path(__file__).with_name("data") / "jhq.json"))
STORAGE_DIR = Path(os.environ.get("JHQ_STORAGE", Path(__file__).with_name("data") / "artifacts"))
MAX_UPLOAD = int(os.environ.get("JHQ_MAX_UPLOAD_MB", "50")) * 1024 * 1024
RATE_PER_MIN = int(os.environ.get("JHQ_RATE_PER_MIN", "240"))
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get(
    "JHQ_CORS_ORIGINS", "https://daily-jh.github.io,http://localhost:8130,http://127.0.0.1:8130").split(",") if o.strip()]

MAX_BODY = MAX_UPLOAD + 1024 * 1024


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def load_keys() -> Dict[str, Dict[str, str]]:
    """actor_id → {key, role}. JHQ_KEYS 우선, 없으면 단일 PICKLE_HQ_API_KEY(대표)."""
    raw = os.environ.get("JHQ_KEYS", "").strip()
    if raw:
        data = json.loads(raw)
        out = {}
        for actor, v in data.items():
            if isinstance(v, str):
                out[actor] = {"key": v, "role": "owner" if actor == "jihun" else "agent"}
            elif isinstance(v, dict) and v.get("key"):
                out[actor] = {"key": str(v["key"]), "role": str(v.get("role") or "agent")}
        return out
    single = os.environ.get("PICKLE_HQ_API_KEY", "").strip()
    if single:
        return {"jihun": {"key": single, "role": "owner"}}
    return {}


KEYS = load_keys()


class Store:
    """JSON 단일 파일 저장소. 모든 변경은 락 안에서 일어나고 원자적으로 교체된다."""

    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.data = {
            "seq": {"report": 0, "artifact": 0, "event": 0},
            "reports": [],
            "artifacts": [],
            "agents": [],
            "events": [],
            "audit": [],
            "idempotency": {},
        }
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            with self.path.open("r", encoding="utf-8") as f:
                doc = json.load(f)
            if isinstance(doc, dict):
                for k, v in doc.items():
                    if k in self.data:
                        self.data[k] = v
        except Exception as e:  # 손상된 파일은 덮어쓰지 않고 옆에 보존한다
            bad = self.path.with_suffix(".corrupt-%d.json" % int(time.time()))
            try:
                self.path.replace(bad)
            except Exception:
                pass
            raise SystemExit("데이터 파일을 읽지 못했습니다: %s (보존: %s)" % (e, bad))

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8") as f:
            json.dump(self.data, f, ensure_ascii=False, indent=1)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.path)

    def next_seq(self, kind: str) -> int:
        self.data["seq"][kind] = int(self.data["seq"].get(kind, 0)) + 1
        return self.data["seq"][kind]

    def event(self, etype: str, aggregate_id: str, actor: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        ev = {
            "event_id": "evt_%s_%d" % (int(time.time() * 1000), self.next_seq("event")),
            "seq": self.data["seq"]["event"],
            "type": etype,
            "aggregate_id": aggregate_id,
            "occurred_at": now_iso(),
            "actor": actor,
            "payload_version": 1,
            "payload": payload,
        }
        self.data["events"].append(ev)
        self.data["events"] = self.data["events"][-5000:]
        return ev

    def audit(self, actor: str, action: str, resource_id: str, outcome: str, request_id: str) -> None:
        self.data["audit"].append({
            "actor": actor, "action": action, "resource_id": resource_id,
            "timestamp": now_iso(), "outcome": outcome, "request_id": request_id,
        })
        self.data["audit"] = self.data["audit"][-5000:]

    def report(self, rid: str) -> Optional[Dict[str, Any]]:
        for r in self.data["reports"]:
            if r["id"] == rid:
                return r
        return None


STORE = Store(DATA_FILE)
RATE: Dict[str, List[float]] = {}
RATE_LOCK = threading.Lock()


def sanitize_filename(name: str) -> str:
    name = urllib.parse.unquote(name or "").replace("\\", "/")
    name = os.path.basename(name)
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip().strip(".")
    if not name or name in (".", "..") or ".." in name.replace(" ", ""):
        return ""
    return name[:180]


def clip(s: Any, n: int = 400) -> str:
    s = str(s or "").strip()
    return s[:n]


class Handler(BaseHTTPRequestHandler):
    server_version = "JH-HQ-Upgrade/1.0"
    protocol_version = "HTTP/1.1"

    # ── 공통 ──────────────────────────────────────────────
    def log_message(self, fmt, *args):  # 키·본문이 로그에 남지 않도록 형식을 고정한다
        print("%s %s" % (self.address_string(), fmt % args), flush=True)

    def cors(self) -> None:
        origin = self.headers.get("Origin", "")
        allow = "*" if "*" in ALLOWED_ORIGINS else (origin if origin in ALLOWED_ORIGINS else "")
        if allow:
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Credentials", "false")
            self.send_header("Access-Control-Allow-Headers", "x-api-key, content-type, idempotency-key, if-match, x-file-name, x-task-id, x-visibility, x-version, last-event-id")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
            self.send_header("Access-Control-Expose-Headers", "x-request-id, x-jhq-seq")

    def send_json(self, code: int, body: Any, extra: Optional[Dict[str, str]] = None) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("x-request-id", getattr(self, "request_id", ""))
        self.cors()
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def error(self, code: int, msg: str, **extra) -> None:
        self.send_json(code, {"error": msg, **extra})

    def read_json(self) -> Tuple[Optional[Dict[str, Any]], str]:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None, "invalid content-length"
        if n <= 0:
            return {}, ""
        if n > MAX_BODY:
            return None, "body too large"
        raw = self.rfile.read(n)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            return None, "invalid json"
        if not isinstance(data, dict):
            return None, "json object required"
        return data, ""

    def actor_of(self) -> Tuple[Optional[str], str]:
        key = self.headers.get("x-api-key") or ""
        if not KEYS:
            return None, "server has no API keys configured (JHQ_KEYS/PICKLE_HQ_API_KEY)"
        for actor, cfg in KEYS.items():
            if key and hmac_compare(key, cfg["key"]):
                return actor, ""
        return None, "unauthorized"

    def rate_ok(self) -> bool:
        if RATE_PER_MIN <= 0:
            return True
        ip = self.address_string()
        now = time.time()
        with RATE_LOCK:
            arr = [t for t in RATE.get(ip, []) if now - t < 60]
            if len(arr) >= RATE_PER_MIN:
                RATE[ip] = arr
                return False
            arr.append(now)
            RATE[ip] = arr
        return True

    def require_auth(self) -> Optional[str]:
        actor, err = self.actor_of()
        if not actor:
            self.error(HTTPStatus.UNAUTHORIZED, err)
            return None
        return actor

    def is_owner(self, actor: str) -> bool:
        return (KEYS.get(actor) or {}).get("role") == "owner"

    # ── 라우팅 ────────────────────────────────────────────
    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def dispatch(self, method: str) -> None:
        self.request_id = "req_" + hashlib.sha1(("%s%s%s" % (time.time(), self.path, id(self))).encode()).hexdigest()[:12]
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/api/whoami":
            actor = self.require_auth()
            if not actor:
                return
            return self.send_json(200, {"actor": actor, "role": (KEYS.get(actor) or {}).get("role") or "agent"})
        if path == "/api/health":
            return self.send_json(200, {"ok": True, "time": now_iso(), "service": "jhq-upgrade", "keys": len(KEYS)})
        if not self.rate_ok():
            return self.error(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")

        try:
            if path == "/api/reports":
                if method == "GET":
                    return self.get_reports(query)
                if method == "POST":
                    return self.post_report()
            if path.startswith("/api/reports/"):
                parts = path.split("/")
                # /api/reports/{id}/qa | /api/reports/{id}/decision
                if len(parts) == 5 and parts[4] == "qa" and method == "PATCH":
                    return self.patch_qa(parts[3])
                if len(parts) == 5 and parts[4] == "decision" and method == "POST":
                    return self.post_decision(parts[3])
            if path == "/api/artifacts":
                if method == "GET":
                    return self.get_artifacts()
                if method == "POST":
                    return self.post_artifact()
            if path.startswith("/api/artifacts/") and path.endswith("/download") and method == "GET":
                return self.download_artifact(path.split("/")[3])
            if path == "/api/agents":
                if method == "GET":
                    return self.get_agents()
                if method == "POST":
                    return self.post_agent()
            if path == "/api/events":
                if method == "GET":
                    return self.get_events(query)
            if path == "/api/events/stream" and method == "GET":
                return self.stream_events()
            return self.error(HTTPStatus.NOT_FOUND, "not found")
        except BrokenPipeError:
            return
        except Exception as e:  # 내부 오류는 내용을 숨기고 request-id 로 추적한다
            print("ERROR %s %s: %r" % (self.request_id, path, e), flush=True)
            return self.error(HTTPStatus.INTERNAL_SERVER_ERROR, "internal error", request_id=self.request_id)

    # ── reports ───────────────────────────────────────────
    def get_reports(self, query):
        actor = self.require_auth()
        if not actor:
            return
        status = (query.get("status") or [""])[0]
        kind = (query.get("kind") or [""])[0]
        try:
            limit = min(200, max(1, int((query.get("limit") or ["100"])[0])))
        except ValueError:
            limit = 100
        with STORE.lock:
            rows = list(STORE.data["reports"])
        if status:
            rows = [r for r in rows if r.get("status") == status]
        if kind:
            rows = [r for r in rows if r.get("kind") == kind]
        rows.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
        return self.send_json(200, {"reports": rows[:limit], "last_seq": STORE.data["seq"]["event"]})

    def post_report(self):
        actor = self.require_auth()
        if not actor:
            return
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        title = clip(body.get("title"), 200)
        if not title:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "title required")
        author = clip(body.get("author_id") or actor, 40)
        if author != actor and not self.is_owner(actor):
            return self.error(HTTPStatus.FORBIDDEN, "only the author or the representative can submit")
        reviewer = clip(body.get("reviewer_id"), 40)
        if reviewer and reviewer == author:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reviewer must differ from author")
        kind = body.get("kind") if body.get("kind") in ("approval", "report") else "approval"
        version = clip(body.get("version") or "v1", 12)
        idem = clip(self.headers.get("Idempotency-Key") or body.get("idem_key") or "", 200)

        with STORE.lock:
            if idem and idem in STORE.data["idempotency"]:
                rid = STORE.data["idempotency"][idem]
                return self.send_json(200, {"report": STORE.report(rid), "idempotent": True})
            rid = "rpt_%d" % STORE.next_seq("report")
            now = now_iso()
            rep = {
                "id": rid, "kind": kind,
                "task_id": clip(body.get("task_id"), 40), "title": title,
                "author_id": author, "reviewer_id": reviewer,
                "dept": clip(body.get("dept"), 60), "version": version,
                "status": "qa_pending" if kind == "approval" and reviewer else ("reported" if kind == "report" else "qa_pending"),
                "qa": {"state": "pending" if kind == "approval" else "none",
                        "reviewer_id": reviewer, "at": now if kind == "approval" else None, "note": ""},
                "category": clip(body.get("category") or "진행", 20),
                "body": [clip(x, 1000) for x in (body.get("body") or [])][:40],
                "artifact_refs": body.get("artifact_refs") if isinstance(body.get("artifact_refs"), list) else [],
                "history": [{"at": now, "actor": actor, "action": "상신", "note": "서버 기록"}],
                "created_at": now, "updated_at": now,
                "idem_key": idem or None, "approved_version": None,
            }
            STORE.data["reports"].append(rep)
            if idem:
                STORE.data["idempotency"][idem] = rid
            STORE.event("report.created", rid, actor, {"status": rep["status"], "title": title})
            STORE.audit(actor, "report.create", rid, "ok", self.request_id)
            STORE.save()
        return self.send_json(201, {"report": rep})

    def patch_qa(self, rid: str):
        actor = self.require_auth()
        if not actor:
            return
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        result = body.get("result")
        if result not in ("passed", "failed"):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "result must be passed|failed")
        note = clip(body.get("note"), 400)
        with STORE.lock:
            rep = STORE.report(rid)
            if not rep:
                return self.error(HTTPStatus.NOT_FOUND, "report not found")
            if actor == rep["author_id"]:
                return self.error(HTTPStatus.FORBIDDEN, "author cannot QA their own report")
            if actor != (rep.get("reviewer_id") or ""):
                return self.error(HTTPStatus.FORBIDDEN, "only the assigned reviewer can run QA")
            if body.get("version") and body["version"] != rep["version"]:
                return self.error(HTTPStatus.CONFLICT, "version conflict", current=rep["version"])
            if rep["status"] not in ("qa_pending", "submitted", "qa_failed", "supplement"):
                return self.error(HTTPStatus.CONFLICT, "report is not in QA", status=rep["status"])
            if result == "failed" and not note:
                return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reason required for QA failure")
            now = now_iso()
            rep["qa"] = {"state": "passed" if result == "passed" else "failed", "reviewer_id": actor, "at": now, "note": note}
            rep["status"] = "approval_pending" if result == "passed" else "qa_failed"
            rep["updated_at"] = now
            rep["history"].append({"at": now, "actor": actor, "action": "QA 통과" if result == "passed" else "QA 반려", "note": note})
            STORE.event("report.qa", rid, actor, {"result": result, "status": rep["status"]})
            STORE.audit(actor, "report.qa", rid, result, self.request_id)
            STORE.save()
        return self.send_json(200, {"report": rep})

    def post_decision(self, rid: str):
        actor = self.require_auth()
        if not actor:
            return
        if not self.is_owner(actor):
            return self.error(HTTPStatus.FORBIDDEN, "only the representative can approve or reject")
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        decision = body.get("decision")
        if decision not in ("approve", "reject", "supplement"):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "decision must be approve|reject|supplement")
        reason = clip(body.get("reason"), 400)
        if decision in ("reject", "supplement") and not reason:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reason required")
        idem = clip(self.headers.get("Idempotency-Key") or body.get("idem_key") or "", 200)
        with STORE.lock:
            rep = STORE.report(rid)
            if not rep:
                return self.error(HTTPStatus.NOT_FOUND, "report not found")
            for d in rep.get("decisions", []):
                if idem and d.get("idem_key") == idem:
                    return self.send_json(200, {"report": rep, "idempotent": True})
            if body.get("version") and body["version"] != rep["version"]:
                return self.error(HTTPStatus.CONFLICT, "version conflict", current=rep["version"])
            if decision == "approve" and (rep.get("qa") or {}).get("state") != "passed":
                return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "independent QA must pass before approval")
            if rep["status"] != "approval_pending":
                return self.error(HTTPStatus.CONFLICT, "report is not awaiting approval", status=rep["status"])
            now = now_iso()
            if decision == "approve":
                rep["status"] = "approved"
                rep["approved_version"] = rep["version"]
                rep["approved_at"] = now
            elif decision == "reject":
                rep["status"] = "rejected"
                rep["rejection_reason"] = reason
            else:
                rep["status"] = "supplement"
                rep["rejection_reason"] = reason
            rep["updated_at"] = now
            rep.setdefault("decisions", []).append({"at": now, "actor": actor, "decision": decision, "reason": reason, "idem_key": idem or None})
            rep["history"].append({"at": now, "actor": actor,
                                    "action": {"approve": "승인", "reject": "반려", "supplement": "보완 요청"}[decision],
                                    "note": reason})
            STORE.event("report.%s" % ("approved" if decision == "approve" else decision), rid, actor,
                        {"status": rep["status"], "version": rep["version"]})
            STORE.audit(actor, "report.decision." + decision, rid, "ok", self.request_id)
            STORE.save()
        return self.send_json(200, {"report": rep})

    # ── artifacts ─────────────────────────────────────────
    def get_artifacts(self):
        actor = self.require_auth()
        if not actor:
            return
        with STORE.lock:
            rows = list(STORE.data["artifacts"])
        rows.sort(key=lambda a: a.get("created_at") or "", reverse=True)
        return self.send_json(200, {"artifacts": rows})

    def post_artifact(self):
        actor = self.require_auth()
        if not actor:
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid content-length")
        if n <= 0:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "empty body")
        if n > MAX_UPLOAD:
            return self.error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "file too large")
        filename = sanitize_filename(self.headers.get("x-file-name") or "")
        if not filename:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid file name")
        mime = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip()
        if mime in ("text/html", "application/x-httpd-php", "application/x-sh"):
            return self.error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "mime type not allowed")
        h = hashlib.sha256()
        STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = STORAGE_DIR / ("tmp-" + hashlib.sha1(str(time.time()).encode()).hexdigest())
        left = n
        with tmp.open("wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(1024 * 1024, left))
                if not chunk:
                    break
                h.update(chunk)
                f.write(chunk)
                left -= len(chunk)
        if left != 0:
            tmp.unlink(missing_ok=True)
            return self.error(HTTPStatus.BAD_REQUEST, "incomplete upload")
        digest = h.hexdigest()
        target = STORAGE_DIR / digest
        if target.exists():
            tmp.unlink(missing_ok=True)
        else:
            os.replace(tmp, target)
        version = clip(self.headers.get("x-version") or "v1", 12)
        visibility = self.headers.get("x-visibility") or "private"
        if visibility not in ("private", "public"):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "visibility must be private|public")
        with STORE.lock:
            for a in STORE.data["artifacts"]:
                if a["sha256"] == digest and a.get("filename") == filename:
                    return self.send_json(200, {"artifact": a, "idempotent": True})
            art = {
                "id": "art_%d" % STORE.next_seq("artifact"),
                "task_id": clip(self.headers.get("x-task-id"), 40),
                "version": version, "filename": filename,
                "storage_key": digest, "sha256": digest, "size": n, "mime": mime,
                "visibility": visibility, "created_by": actor,
                "review_status": "draft", "created_at": now_iso(),
            }
            STORE.data["artifacts"].append(art)
            STORE.event("artifact.created", art["id"], actor, {"sha256": digest, "size": n, "visibility": visibility})
            STORE.audit(actor, "artifact.upload", art["id"], "ok", self.request_id)
            STORE.save()
        return self.send_json(201, {"artifact": art})

    def download_artifact(self, aid: str):
        actor = self.require_auth()
        if not actor:
            return
        with STORE.lock:
            art = next((a for a in STORE.data["artifacts"] if a["id"] == aid), None)
            if art:
                STORE.audit(actor, "artifact.download", aid, "ok", self.request_id)
                STORE.save()
        if not art:
            return self.error(HTTPStatus.NOT_FOUND, "artifact not found")
        path = STORAGE_DIR / art["storage_key"]
        if not path.exists() or path.parent != STORAGE_DIR:
            return self.error(HTTPStatus.NOT_FOUND, "file missing")
        size = path.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", art.get("mime") or "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", "attachment; filename*=UTF-8''%s" % urllib.parse.quote(art["filename"]))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.cors()
        self.end_headers()
        with path.open("rb") as f:
            while True:
                chunk = f.read(1024 * 256)
                if not chunk:
                    break
                self.wfile.write(chunk)

    # ── agents ────────────────────────────────────────────
    def get_agents(self):
        actor = self.require_auth()
        if not actor:
            return
        with STORE.lock:
            rows = [dict(a) for a in STORE.data["agents"]]
        by_id = {a["id"]: a for a in rows}
        for a in rows:
            parent = by_id.get(a.get("parent_id") or "")
            a["assignable"] = (a.get("kind") != "virtual") or bool(parent and parent.get("connection_status") not in ("offline", "waiting"))
        return self.send_json(200, {"agents": rows})

    def post_agent(self):
        actor = self.require_auth()
        if not actor:
            return
        if not self.is_owner(actor):
            return self.error(HTTPStatus.FORBIDDEN, "only the representative can register agents")
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        aid = clip(body.get("id"), 40)
        if not re.match(r"^[a-z0-9._-]{2,40}$", aid or ""):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid id")
        kind = body.get("kind") if body.get("kind") in ("account", "virtual") else "virtual"
        parent = clip(body.get("parent_id"), 40)
        with STORE.lock:
            if kind == "virtual" and not any(a["id"] == parent for a in STORE.data["agents"]):
                return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "virtual agent needs an existing parent")
            row = next((a for a in STORE.data["agents"] if a["id"] == aid), None)
            now = now_iso()
            if row is None:
                row = {"id": aid, "created_at": now}
                STORE.data["agents"].append(row)
            row.update({
                "parent_id": parent or None, "kind": kind,
                "name": clip(body.get("name") or aid, 60), "role": clip(body.get("role"), 120),
                "capabilities": [clip(c, 40) for c in (body.get("capabilities") or [])][:12],
                "concurrency": max(1, min(8, int(body.get("concurrency") or 1))),
                "connection_status": body.get("connection_status") or "waiting",
                "execution_status": body.get("execution_status") or "idle",
                "active_task_id": clip(body.get("active_task_id"), 40) or None,
                "last_seen": now,
            })
            STORE.event("agent.upserted", aid, actor, {"kind": kind})
            STORE.audit(actor, "agent.upsert", aid, "ok", self.request_id)
            STORE.save()
        return self.send_json(200, {"agent": row})

    # ── events ────────────────────────────────────────────
    def get_events(self, query):
        actor = self.require_auth()
        if not actor:
            return
        try:
            since = int((query.get("since") or ["0"])[0])
        except ValueError:
            since = 0
        try:
            limit = min(500, max(1, int((query.get("limit") or ["200"])[0])))
        except ValueError:
            limit = 200
        with STORE.lock:
            rows = [e for e in STORE.data["events"] if e["seq"] > since][:limit]
        return self.send_json(200, {"events": rows, "last_seq": STORE.data["seq"]["event"]})

    def stream_events(self):
        actor = self.require_auth()
        if not actor:
            return
        try:
            since = int(self.headers.get("Last-Event-ID") or 0)
        except ValueError:
            since = 0
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.cors()
        self.end_headers()
        last = since
        started = time.time()
        while time.time() - started < 300:  # 5분 후 정상 종료 — 클라이언트가 재접속한다
            with STORE.lock:
                rows = [e for e in STORE.data["events"] if e["seq"] > last][:100]
            for e in rows:
                payload = json.dumps(e, ensure_ascii=False)
                self.wfile.write(("id: %d\nevent: %s\ndata: %s\n\n" % (e["seq"], e["type"], payload)).encode("utf-8"))
                last = e["seq"]
            self.wfile.write(b": keep-alive\n\n")
            self.wfile.flush()
            time.sleep(2)
        try:
            self.wfile.write(b"event: end\ndata: {}\n\n")
        except Exception:
            pass


def hmac_compare(a: str, b: str) -> bool:
    import hmac
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def main() -> None:
    if not KEYS:
        raise SystemExit("API 키가 없습니다. JHQ_KEYS 또는 PICKLE_HQ_API_KEY 환경변수를 설정하세요.")
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    port = int(os.environ.get("JHQ_PORT", "8787"))
    host = os.environ.get("JHQ_HOST", "0.0.0.0")
    srv = ThreadingHTTPServer((host, port), Handler)
    print("JH-HQ upgrade API on %s:%d · data=%s · actors=%d" % (host, port, DATA_FILE, len(KEYS)), flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
