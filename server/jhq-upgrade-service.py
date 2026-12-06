#!/usr/bin/env python3
"""
JH-HQ P5~P6 서버 업그레이드 — 결재/보고, 자료실, 조직, 이벤트 API.

기존 AWS 비서실 서버(/api/state · /api/messages · /api/tasks)는 그대로 두고,
그 서버 앞단(리버스 프록시) 또는 별도 포트에서 이 서비스가 다음 경로를 맡는다.

    GET    /api/health                     (HEAD 도 지원 — 본문 없이 상태만. service="jhq-upgrade" 식별자 포함)
    GET    /api/whoami
    GET    /api/reports?status=&kind=&task_id=&limit=
    GET    /api/reports/{id}
    POST   /api/reports                     {kind, task_id, title, author_id, reviewer_id, assignee_id, dept, version, visibility, category, body, artifact_refs}
    PATCH  /api/reports/{id}/qa             {result: passed|failed, note, version(필수)}
    POST   /api/reports/{id}/decision       {decision: approve|reject|supplement, reason, version(필수)}
    GET    /api/artifacts?task_id=
    POST   /api/artifacts                   (원본 바이트 본문 + x-file-name, x-task-id, x-version, x-visibility)
    GET    /api/artifacts/{id}/download
    GET    /api/sync-outbox?status=          (대표 전용 — tasks 동기화 큐 상태)
    GET    /api/agents
    POST   /api/agents                      {id, parent_id, kind, name, role, capabilities, concurrency, connection_status}
    GET    /api/events?since=&limit=        (호출자 ACL 로 걸러서 반환 — private/ceo_only 은 차단)
    GET    /api/runs?task_id=&agent=&limit= (실행기록 — 대표 및 본인 역할키만)
    GET    /api/runs/{run_id}
    POST   /api/runs                        {task_id, idem_key, title, delegated_from, retry_of, checkpoint}  (역할키 — agent 는 키에서)
    PATCH  /api/runs/{run_id}               {version(필수), status, error, evidence[{kind,ref}], usage{input_tokens,output_tokens,cost,currency,source}, checkpoint}
    GET    /api/events/stream               (SSE, Last-Event-ID·?since= 지원, 같은 ACL 적용)

의존성 없음 — Python 3.9+ 표준 라이브러리만 쓴다. 데이터는 JSON 한 파일과
artifacts/ 디렉터리에 저장하고, 원자적 교체(os.replace)로 반쯤 쓰인 파일을 남기지 않는다.

환경변수
    JHQ_HOST=127.0.0.1               (기본값 — loopback 전용. 외부 노출은 리버스 프록시로만)
    JHQ_PORT=8788                    (기본값 — 기존 :8787 Node office-api 와 겹치지 않는 포트)
    JHQ_DATA=/var/lib/jhq/jhq.json
    JHQ_STORAGE=/var/lib/jhq/artifacts
    JHQ_KEY_JIHUN=...                (역할별 개별 키 — 대표/피클1/피클2/GPT/클로드/노션/제미니)
    JHQ_KEY_PICKLE1=... · JHQ_KEY_PICKLE2=... · JHQ_KEY_GPT=...
    JHQ_KEY_CLAUDE=... · JHQ_KEY_NOTION=... · JHQ_KEY_GEMINI=...
    JHQ_KEYS='{"jihun":{"key":"...","role":"owner"},"pickle1":{"key":"...","role":"agent"}}'
                                     (선택 — 역할별 키를 한 번에 넣는 JSON. 개별 JHQ_KEY_* 가 우선)
    JHQ_CORS_ORIGINS=https://daily-jh.github.io,http://localhost:8130
    JHQ_MAX_UPLOAD_MB=50
    JHQ_RATE_PER_MIN=240
    JHQ_TASKS_URL=https://15-165-23-228.sslip.io   (기존 메인 서버 — 설정 시 승인/반려를 /api/tasks/{id} 로 동기화)
    JHQ_TASKS_KEY=...                (메인 서버 x-api-key)
    JHQ_TASKS_TIMEOUT=5
    JHQ_SYNC_RETRY_SEC=30            (아웃박스 재시도 간격)
    JHQ_SYNC_MAX_ATTEMPTS=6
    LEGACY_API_KEY=...               (선택 — 기존 :8787 공용키 호환. 설정한 경우에만 동작)

    PICKLE_HQ_API_KEY 는 **읽지 않는다** — 단일 공용키가 대표 권한으로 동작하던 fallback 을 없앴다.
    역할 키가 없으면 그 역할은 비활성(401)이며, 공용키와 같은 값의 역할 키는 무시한다.

기존 공용키 호환 (LEGACY_API_KEY)
    · LEGACY_API_KEY 를 설정하면 그 값으로 인증하는 호출자는 행위자 `legacy`, 역할 `legacy` 가 된다.
    · legacy 는 **읽기 전용**이다 — 모든 POST/PATCH 는 403(결재·승인·상신·업로드·조직 등록 불가).
      `jihun` 대표 결재나 다른 사람 이름의 `sender`/`author_id` 를 주장하면 403 으로 막는다.
    · 열람은 일반 직원과 같은 ACL 을 따른다 — private/ceo_only 은 목록에서 빠지고 단건은 403.
    · LEGACY_API_KEY 를 비우면(기본값) 공용키는 401 이다. 역할 키와 같은 값을 넣으면 공용키 호환이 꺼진다.

보안 원칙
    · 키는 로그·응답·화면에 남기지 않는다. 이 파일에 키를 적지 않는다.
    · 승인·반려는 대표(role=owner)만. QA 는 검수자만, 작성자 자체 QA 금지.
    · 신원 필드(`actor`·`sender`·`author_id`·`created_by`·`owner_id`·`approved_by` 등)가
      인증된 행위자와 다르면 403 — 발신자 위조를 본문 단계에서 막는다.
    · 열람은 visibility 로 제한한다 — 대표는 전 범위, 직원은 public_runtime/internal_staff 와
      본인이 작성·검수·담당인 건만. ceo_only 와 타인 private 은 403(목록에서는 제외).
    · 자료(artifact)의 private 은 더 좁다 — 올린 본인(created_by/owner_id)과 대표만. 업무(task_id)
      참여자라는 이유로는 열람할 수 없다(타인이 같은 task_id 로 보고를 상신해 참여자가 되는 우회 차단).
      여러 사람이 함께 봐야 하는 자료는 internal_staff 로 올린다.
    · 이벤트(`/api/events`, `/api/events/stream`)도 같은 ACL 을 적용한다 — 보고·자료 이벤트는
      참조 대상의 visibility 를 그대로 따르고, 판단할 수 없는 이벤트는 닫힌 기본값으로 숨긴다.
    · 파일 이름은 basename 으로 정리하고 저장 키는 sha256 만 쓴다(경로 탈출 차단).
    · 사례관리 원본 등 금지 키워드 파일명은 업로드 단계에서 거부한다.
    · 공개 GitHub 에는 승인된 공개 에셋만 올린다. 이 서비스는 비공개 저장소다.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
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

# /api/health 의 서비스 식별자. 설치 스크립트(install-or-update.sh)와 점검 도구는 `ok:true` 만이 아니라
# 이 값으로 “:8788 신 서비스가 답했는지”를 확인한다 — 기존 :8787 Node 의 ok:true 오탐을 막는다(M-2).
SERVICE_NAME = "jhq-upgrade"
SERVICE_VERSION = "1.2"

# 기존 메인 서버(/api/tasks/{id}) 동기화 설정. 비어 있으면 아웃박스는 pending 으로만 쌓인다.
TASKS_URL = os.environ.get("JHQ_TASKS_URL", "").strip().rstrip("/")
TASKS_KEY = os.environ.get("JHQ_TASKS_KEY", "").strip()
TASKS_TIMEOUT = float(os.environ.get("JHQ_TASKS_TIMEOUT", "5"))
SYNC_RETRY_SEC = max(1.0, float(os.environ.get("JHQ_SYNC_RETRY_SEC", "30")))
SYNC_MAX_ATTEMPTS = max(1, int(os.environ.get("JHQ_SYNC_MAX_ATTEMPTS", "6")))

# 열람 범위. public 은 더 이상 쓰지 않는다(입력 호환으로만 받아 public_runtime 으로 정규화).
VISIBILITY_VALUES = ("private", "public_runtime", "internal_staff", "ceo_only")
TASK_STATUS_BY_DECISION = {"approve": "done", "reject": "todo", "supplement": "doing"}

# 역할별 개별 키. 단일 공용키(PICKLE_HQ_API_KEY)는 대표 권한 fallback 으로 쓰지 않는다.
ROLE_KEYS = (
    ("jihun", "JHQ_KEY_JIHUN", "owner"),
    ("pickle1", "JHQ_KEY_PICKLE1", "agent"),
    ("pickle2", "JHQ_KEY_PICKLE2", "agent"),
    ("gpt", "JHQ_KEY_GPT", "agent"),
    ("claude", "JHQ_KEY_CLAUDE", "agent"),
    ("notion", "JHQ_KEY_NOTION", "agent"),
    ("gemini", "JHQ_KEY_GEMINI", "agent"),
)

# 사례관리 원본 등 반입 금지 파일명 조각(공백·구분자 제거 후 부분 일치).
FORBIDDEN_ARTIFACT_TERMS = (
    "사례관리", "사례일지", "사례기록", "주민등록", "수급자명단",
    "casemanagement", "casefile", "caserecord", "residentregistration",
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def hmac_compare(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def load_keys() -> Dict[str, Dict[str, str]]:
    """actor_id → {key, role}. 역할별 개별 키만 인정한다(공용 단일키 fallback 없음)."""
    shared = os.environ.get("PICKLE_HQ_API_KEY", "").strip()
    out: Dict[str, Dict[str, str]] = {}
    for actor, env_name, role in ROLE_KEYS:
        key = os.environ.get(env_name, "").strip()
        if key:
            out[actor] = {"key": key, "role": role}
    raw = os.environ.get("JHQ_KEYS", "").strip()
    if raw:
        try:
            data = json.loads(raw)
        except Exception as e:
            print("WARN JHQ_KEYS JSON 해석 실패 — 무시합니다: %s" % e, flush=True)
            data = {}
        if isinstance(data, dict):
            for actor, v in data.items():
                actor = str(actor)
                if actor in out:
                    continue  # JHQ_KEY_<ROLE> 개별 변수가 우선
                if isinstance(v, str):
                    out[actor] = {"key": v, "role": "owner" if actor == "jihun" else "agent"}
                elif isinstance(v, dict) and v.get("key"):
                    role = str(v.get("role") or ("owner" if actor == "jihun" else "agent"))
                    out[actor] = {"key": str(v["key"]), "role": role}
    for actor, cfg in out.items():
        if cfg["role"] == "owner" and actor != "jihun":
            print("WARN %s 는 대표가 아니므로 owner 역할을 agent 로 낮췄습니다." % actor, flush=True)
            cfg["role"] = "agent"
    if shared:
        for actor, cfg in list(out.items()):
            if hmac_compare(cfg["key"], shared):
                print("WARN %s 키가 PICKLE_HQ_API_KEY 와 같아 비활성화했습니다(공용키 재사용 금지)." % actor, flush=True)
                del out[actor]
    seen: Dict[str, Dict[str, str]] = {}
    for actor, cfg in list(out.items()):
        dup = next((name for name, other in seen.items() if hmac_compare(cfg["key"], other["key"])), None)
        if dup:
            print("WARN %s 키가 %s 키와 중복되어 비활성화했습니다." % (actor, dup), flush=True)
            del out[actor]
            continue
        seen[actor] = cfg
    return out


KEYS = load_keys()

# 기존 공용키 호환(선택). 설정한 경우에만 읽기 전용 행위자 `legacy` 가 생긴다.
LEGACY_ACTOR = "legacy"


def load_legacy_key(keys: Dict[str, Dict[str, str]]) -> str:
    """LEGACY_API_KEY 가 있으면 기존 :8787 공용키와의 호환을 위해 그 값을 돌려준다.

    · 역할 키와 같은 값이면 공용키 호환이 의미가 없으므로 끈다(역할 키를 우선한다).
    · 너무 짧은 값은 오타로 보고 끈다. 값은 절대 출력하지 않는다.
    """
    raw = os.environ.get("LEGACY_API_KEY", "").strip()
    if not raw:
        return ""
    if len(raw) < 8:
        print("WARN LEGACY_API_KEY 가 너무 짧아 무시합니다(8자 이상 필요).", flush=True)
        return ""
    for actor, cfg in keys.items():
        if hmac_compare(cfg["key"], raw):
            print("WARN LEGACY_API_KEY 가 %s 역할 키와 같아 공용키 호환을 끕니다(역할 키 우선)." % actor, flush=True)
            return ""
    return raw


LEGACY_API_KEY = load_legacy_key(KEYS)
LEGACY_ENABLED = bool(LEGACY_API_KEY)


class Store:
    """JSON 단일 파일 저장소. 모든 변경은 락 안에서 일어나고 원자적으로 교체된다."""

    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.data = {
            "seq": {"report": 0, "artifact": 0, "event": 0, "outbox": 0},
            "reports": [],
            "artifacts": [],
            "agents": [],
            "events": [],
            "audit": [],
            "idempotency": {},
            "sync_outbox": [],
            "meeting_sessions": [],
            "runs": [],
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


def is_owner(actor: str) -> bool:
    return (KEYS.get(actor) or {}).get("role") == "owner"


def known_actor(name: str) -> bool:
    """키가 발급된 행위자이거나 조직도에 등록된 에이전트(가상 역할 포함)인가."""
    if not name:
        return False
    if name in KEYS:
        return True
    return any(str(a.get("id") or "") == name for a in STORE.data["agents"])


def normalise_visibility(value: Any, default: str = "internal_staff") -> Optional[str]:
    v = str(value or "").strip().lower()
    if not v:
        return default
    if v == "public":
        return "public_runtime"  # 구 표기 호환
    return v if v in VISIBILITY_VALUES else None


def _squash(text: str) -> str:
    return re.sub(r"[\s_\-.·]+", "", str(text or "").lower())


def forbidden_artifact_name(name: str) -> bool:
    squashed = _squash(name)
    return any(term in squashed for term in FORBIDDEN_ARTIFACT_TERMS)


def payload_fingerprint(value: Any) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def report_participants(task_id: str) -> set:
    """그 업무에 작성·검수·담당자로 이름을 올린 사람 집합.

    주의 — 자료(artifact) 열람 판정에는 쓰지 않는다. 같은 `task_id` 로는 누구나 보고를 상신할 수 있어
    참여자 기반 열람은 타인 `private` 자료 열람 우회가 된다(M-1). 감사·표시용으로만 남긴다.
    """
    people = set()
    if not task_id:
        return people
    for r in STORE.data["reports"]:
        if r.get("task_id") == task_id:
            for field in ("author_id", "reviewer_id", "assignee_id"):
                if r.get(field):
                    people.add(r[field])
    return people


def can_view_report(actor: str, rep: Dict[str, Any]) -> bool:
    if is_owner(actor):
        return True
    if actor in {rep.get("author_id") or "", rep.get("reviewer_id") or "", rep.get("assignee_id") or ""}:
        return True
    visibility = normalise_visibility(rep.get("visibility"), "internal_staff")
    return visibility in ("public_runtime", "internal_staff")


def artifact_by_id(aid: str) -> Optional[Dict[str, Any]]:
    for a in STORE.data["artifacts"]:
        if a.get("id") == aid:
            return a
    return None


# 본문이 주장할 수 있는 신원 필드. 인증된 행위자와 다르면 위조로 본다.
IDENTITY_FIELDS = ("actor", "sender", "created_by", "owner_id", "author_id",
                   "approved_by", "decided_by", "qa_by", "representative")


def identity_conflict(actor: str, body: Dict[str, Any]) -> Optional[str]:
    """요청 본문이 인증된 행위자와 다른 신원을 주장하면 이유를 돌려준다(발신자 위조 차단)."""
    for field in IDENTITY_FIELDS:
        if field not in body:
            continue
        value = body.get(field)
        if value is None or str(value).strip() == "":
            continue
        claimed = str(value).strip()
        if claimed == actor:
            continue
        if actor == LEGACY_ACTOR:
            return "legacy 공용키는 신원을 주장할 수 없습니다 (%s=%s)" % (field, claimed)
        if field == "author_id" and is_owner(actor):
            continue  # 대표는 다른 이름으로 상신을 지정할 수 있다(기존 계약)
        return "sender spoof blocked: %s=%s (인증 행위자 %s)" % (field, claimed, actor)
    return None


def can_view_run(actor: str, run: Dict[str, Any]) -> bool:
    # No authoritative task ACL exists in this sidecar. Delegation/report
    # metadata is self-declared, not permission to see another actor's run.
    return actor != LEGACY_ACTOR and actor in KEYS and (
        is_owner(actor) or run.get("agent") == actor)


def can_view_event(actor: str, ev: Dict[str, Any]) -> bool:
    """이벤트 가시성 — 참조 대상(report/artifact)의 ACL 을 그대로 따른다. 판단할 수 없으면 닫는다."""
    etype = str(ev.get("type") or "")
    agg = str(ev.get("aggregate_id") or "")
    if etype.startswith("report.") or etype.startswith("task.sync"):
        rep = STORE.report(agg)
        return bool(rep) and can_view_report(actor, rep)
    if etype.startswith("artifact."):
        art = artifact_by_id(agg)
        return bool(art) and can_view_artifact(actor, art)
    if etype.startswith("run."):
        run = next((r for r in STORE.data["runs"] if r.get("id") == agg), None)
        return bool(run) and can_view_run(actor, run)
    if etype.startswith("agent."):
        return True  # 조직도 메타데이터 — 비공개 자료 없음
    return False  # 모르는 유형은 숨긴다(새 이벤트는 여기 분류를 추가해야 보인다)


def visible_events(actor: str, since: int, limit: int) -> Tuple[List[Dict[str, Any]], int]:
    """since 이후 이벤트 중 actor 가 볼 수 있는 것만 limit 까지. 두번째 값은 다음 커서(seq)."""
    out: List[Dict[str, Any]] = []
    cursor = since
    for e in STORE.data["events"]:
        seq = int(e.get("seq") or 0)
        if seq <= since:
            continue
        cursor = max(cursor, seq)  # 숨긴 이벤트도 커서는 넘긴다(무한 재조회 방지)
        if not can_view_event(actor, e):
            continue
        if str(e.get("type","")).startswith("run."):
            # A reported run is observation only, never provider execution proof.
            e = {**e, "execution_authority": False}
        out.append(e)
        if len(out) >= limit:
            break
    return out, cursor


def event_cursor_state(since: int, anchor: Optional[str] = None) -> Dict[str, Any]:
    """Called under STORE.lock. Anchors detect replaced retained history.
    Cursor zero is a baseline read, not permission to replay historical work.
    """
    last = int(STORE.data["seq"]["event"])
    events = STORE.data["events"]
    floor = int(events[0]["seq"]) if events else last + 1
    reason = None
    if since < 0 or since > last:
        reason = "cursor_out_of_range"
    elif since < floor - 1:
        reason = "retention_gap"
    elif anchor is not None and (since == 0 or not any(
            e.get("seq") == since and e.get("event_id") == anchor for e in events)):
        reason = "anchor_mismatch"
    return {"last_seq": last, "oldest_seq": floor, "resync_required": reason is not None,
            "reason": reason, "execution_authority": False}


def cursor_anchor(seq: int) -> Optional[str]:
    return next((e.get("event_id") for e in reversed(STORE.data["events"])
                 if e.get("seq") == seq), None)


def can_view_artifact(actor: str, art: Dict[str, Any]) -> bool:
    """자료 열람 판정 — private 은 올린 본인과 대표만(M-1).

    · 대표(owner)는 전 범위.
    · private 은 `created_by`/`owner_id` 와 **대표(jihun)만** — 업무(task_id) 참여자 규칙은 쓰지 않는다.
      같은 `task_id` 로 누구나 보고를 상신할 수 있으므로 참여자 기반 규칙은 타인 private 자료 열람 우회다.
      여러 사람이 함께 봐야 하는 자료는 `internal_staff` 로 올린다.
    · `ceo_only`·알 수 없는 값은 닫힌 기본값(차단).
    """
    if is_owner(actor):
        return True
    if not actor:
        return False
    if actor in {str(art.get("created_by") or ""), str(art.get("owner_id") or "")}:
        return True
    visibility = normalise_visibility(art.get("visibility"), "private")
    return visibility in ("public_runtime", "internal_staff")


def latest_report(task_id: str, kind: str) -> Optional[Dict[str, Any]]:
    latest = None
    if not task_id:
        return None
    for r in STORE.data["reports"]:
        if r.get("task_id") == task_id and r.get("kind") == kind:
            latest = r
    return latest


def enqueue_task_sync(rep: Dict[str, Any], decision: str, actor: str) -> Optional[str]:
    """승인·반려·보완을 기존 메인 서버(/api/tasks/{id}) 동기화 큐에 쌓는다. 호출 시 STORE.lock 필요."""
    task_id = rep.get("task_id") or ""
    if not task_id:
        return None
    now = now_iso()
    entry = {
        "id": "out_%d" % STORE.next_seq("outbox"),
        "report_id": rep["id"], "task_id": task_id, "version": rep.get("version"),
        "decision": decision, "actor": actor,
        "target": "/api/tasks/" + urllib.parse.quote(task_id, safe=""),
        "method": "PATCH",
        "payload": {"status": TASK_STATUS_BY_DECISION[decision]},
        "expected_status": TASK_STATUS_BY_DECISION[decision],
        "status": "pending", "attempts": 0, "last_error": "", "remote_status": "",
        "created_at": now, "updated_at": now, "synced_at": None,
        "next_retry_at": time.time(),
    }
    STORE.data["sync_outbox"].append(entry)
    STORE.event("task.sync.queued", rep["id"], actor, {"task_id": task_id, "decision": decision})
    return entry["id"]


def attempt_task_sync(entry_id: str) -> None:
    """아웃박스 1건을 메인 서버에 PATCH 하고 결과 상태를 대조해 기록한다."""
    with STORE.lock:
        entry = next((e for e in STORE.data["sync_outbox"] if e["id"] == entry_id), None)
        if not entry or entry.get("status") == "synced":
            return
        target = entry["target"]
        payload = dict(entry.get("payload") or {})
        entry["attempts"] = int(entry.get("attempts") or 0) + 1
        attempts = entry["attempts"]
    if not TASKS_URL:
        with STORE.lock:
            entry["status"] = "pending"
            entry["last_error"] = "JHQ_TASKS_URL not configured"
            entry["updated_at"] = now_iso()
            entry["next_retry_at"] = time.time() + SYNC_RETRY_SEC
            STORE.save()
        return
    code = 0
    raw = b""
    detail = ""
    try:
        req = urllib.request.Request(TASKS_URL + target, data=json.dumps(payload).encode("utf-8"),
                                     method="PATCH", headers={"Content-Type": "application/json"})
        if TASKS_KEY:
            req.add_header("x-api-key", TASKS_KEY)
        with urllib.request.urlopen(req, timeout=TASKS_TIMEOUT) as r:
            code = r.status
            raw = r.read(65536)
    except urllib.error.HTTPError as e:
        code = e.code
        try:
            raw = e.read(65536)
        except Exception:
            raw = b""
    except Exception as e:
        detail = repr(e)[:200]
    remote_status = ""
    if raw:
        try:
            parsed = json.loads(raw.decode("utf-8"))
            if isinstance(parsed, dict):
                remote_status = str(parsed.get("status") or "")
                detail = detail or str(parsed.get("error") or "")[:200]
        except Exception:
            detail = detail or raw.decode("utf-8", "replace")[:200]
    ok = 200 <= code < 300
    mismatch = bool(ok and remote_status and remote_status != entry.get("expected_status"))
    with STORE.lock:
        entry["updated_at"] = now_iso()
        entry["remote_status"] = remote_status
        if ok and not mismatch:
            entry["status"] = "synced"
            entry["synced_at"] = entry["updated_at"]
            entry["last_error"] = ""
            outcome = "ok"
        else:
            entry["status"] = "failed"
            entry["last_error"] = ("status mismatch: expected %s, got %s" % (entry.get("expected_status"), remote_status)) \
                if mismatch else ("HTTP %s %s" % (code, detail)).strip()
            entry["next_retry_at"] = time.time() + SYNC_RETRY_SEC
            outcome = "failed"
        STORE.audit("system", "task.sync", entry["report_id"], outcome, entry["id"])
        STORE.event("task.sync", entry["report_id"], "system",
                    {"status": entry["status"], "task_id": entry["task_id"], "code": code,
                     "remote_status": remote_status, "error": entry["last_error"]})
        STORE.save()


def sync_worker(stop: threading.Event) -> None:
    """pending/failed 아웃박스를 주기적으로 재시도한다(최대 SYNC_MAX_ATTEMPTS 회)."""
    while not stop.is_set():
        due: List[str] = []
        if TASKS_URL:
            with STORE.lock:
                now = time.time()
                due = [e["id"] for e in STORE.data["sync_outbox"]
                       if e.get("status") in ("pending", "failed")
                       and int(e.get("attempts") or 0) < SYNC_MAX_ATTEMPTS
                       and float(e.get("next_retry_at") or 0) <= now][:20]
        for entry_id in due:
            try:
                attempt_task_sync(entry_id)
            except Exception as e:
                print("WARN task sync retry failed: %r" % e, flush=True)
        stop.wait(SYNC_RETRY_SEC)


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


# ── 실행기록(run) 규칙 ──────────────────────────────────────
RUN_STATUSES = ("running", "succeeded", "failed", "blocked", "canceled")
RUN_NEXT = {"running": ("succeeded", "failed", "blocked", "canceled"),
            "blocked": ("running", "failed", "canceled")}
RUN_EVIDENCE_KINDS = ("pr", "commit", "notion", "file", "url", "report", "artifact", "message")
SECRET_RE = re.compile(r"(?i)(api[_-]?key|token|secret|password|authorization)\s*[=:]\s*\S+|[A-Za-z0-9_\-]{40,}")


def mask(text: Any, n: int = 300) -> str:
    return SECRET_RE.sub("***", clip(text, n))


def run_evidence(items: Any) -> Tuple[Optional[List[Dict[str, str]]], str]:
    if items is None:
        return [], ""
    if not isinstance(items, list) or len(items) > 20:
        return None, "evidence must be a list (max 20)"
    out = []
    for it in items:
        if not isinstance(it, dict) or it.get("kind") not in RUN_EVIDENCE_KINDS:
            return None, "evidence item needs kind in " + "/".join(RUN_EVIDENCE_KINDS)
        ref = clip(it.get("ref"), 500)
        if not ref or re.search(r"(?i)[?&](key|token|sig|signature|auth)=", ref):
            return None, "evidence ref missing or carries a credential"
        out.append({"kind": it["kind"], "ref": ref, "label": clip(it.get("label"), 120)})
    return out, ""


def run_usage(u: Any) -> Tuple[Optional[Dict[str, Any]], str]:
    keys = ("input_tokens", "output_tokens", "cost")
    if u is None:
        return None, ""
    if not isinstance(u, dict):
        return None, "usage must be an object"
    out: Dict[str, Any] = {}
    for k in keys:
        v = u.get(k)
        if v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0):
            return None, "usage.%s must be a non-negative number or null" % k
        out[k] = v
    out["currency"] = clip(u.get("currency"), 8) or None
    out["source"] = clip(u.get("source"), 60) or None
    return out, ""


def run_create(actor: str, body: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
    task_id = clip(body.get("task_id"), 80)
    idem = clip(body.get("idem_key"), 120)
    if not task_id or not idem:
        return 422, {"error": "task_id and idem_key are required"}
    for r in STORE.data["runs"]:
        if r["agent"] == actor and r["idem_key"] == idem:
            if r["task_id"] != task_id:
                return 409, {"error": "idem_key already used for another task"}
            return 200, {"run": r, "idempotent": True}
    deleg = clip(body.get("delegated_from"), 40) or None
    if deleg and (deleg == actor or not known_actor(deleg)):
        return 422, {"error": "delegated_from must be another known agent"}
    retry = clip(body.get("retry_of"), 40) or None
    if retry and not any(r["id"] == retry and r["task_id"] == task_id for r in STORE.data["runs"]):
        return 422, {"error": "retry_of must be an earlier run of the same task"}
    if any(r["task_id"] == task_id and r["status"] == "running" and r["agent"] == actor for r in STORE.data["runs"]):
        return 409, {"error": "this agent already has a running run for the task"}
    ts = now_iso()
    run = {"id": "run_%d" % STORE.next_seq("run"), "task_id": task_id, "idem_key": idem,
           "title": clip(body.get("title"), 200), "agent": actor, "delegated_from": deleg,
           "retry_of": retry, "status": "running", "started_at": ts, "finished_at": None,
           "duration_ms": None, "error": None, "evidence": [], "usage": None,
           "checkpoint": mask(body.get("checkpoint")) or None, "version": 1,
           "created_at": ts, "updated_at": ts}
    STORE.data["runs"].append(run)
    STORE.data["runs"] = STORE.data["runs"][-5000:]
    STORE.event("run.started", run["id"], actor, {"task_id": task_id, "delegated_from": deleg, "retry_of": retry})
    return 201, {"run": run, "changed": True}


def run_update(actor: str, owner: bool, run_id: str, body: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
    run = next((r for r in STORE.data["runs"] if r["id"] == run_id), None)
    if run is None:
        return 404, {"error": "run not found"}
    if run["agent"] != actor and not owner:
        return 403, {"error": "only the running agent (or owner) can update this run"}
    try:
        version = int(body.get("version"))
    except (TypeError, ValueError):
        return 422, {"error": "version is required"}
    status = body.get("status") or run["status"]
    if version == run["version"] - 1 and status == run["status"]:
        return 200, {"run": run, "idempotent": True}
    if version != run["version"]:
        return 409, {"error": "version mismatch", "current_version": run["version"]}
    if status not in RUN_STATUSES:
        return 422, {"error": "status must be one of " + "/".join(RUN_STATUSES)}
    if status != run["status"] and status not in RUN_NEXT.get(run["status"], ()):
        return 409, {"error": "cannot move run from %s to %s" % (run["status"], status)}
    ev, e1 = run_evidence(body.get("evidence"))
    if ev is None:
        return 422, {"error": e1}
    usage, e2 = run_usage(body.get("usage"))
    if e2:
        return 422, {"error": e2}
    if status == "failed" and not (body.get("error") or run["error"]):
        return 422, {"error": "failed runs need a short error reason"}
    if status == "succeeded" and not (ev or run["evidence"]):
        return 422, {"error": "succeeded runs need at least one evidence item"}
    ts = now_iso()
    seen = {(x["kind"], x["ref"]) for x in run["evidence"]}
    run["evidence"] += [x for x in ev if (x["kind"], x["ref"]) not in seen]
    if usage is not None:
        run["usage"] = usage
    if body.get("error"):
        run["error"] = mask(body.get("error"))
    if body.get("checkpoint"):
        run["checkpoint"] = mask(body.get("checkpoint"))
    old = run["status"]
    run["status"] = status
    if status in ("succeeded", "failed", "canceled"):
        run["finished_at"] = ts
        try:
            start = datetime.fromisoformat(run["started_at"].replace("Z", "+00:00"))
            end = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            run["duration_ms"] = max(0, int((end - start).total_seconds() * 1000))
        except Exception:
            run["duration_ms"] = None
    run["version"] += 1
    run["updated_at"] = ts
    STORE.event("run." + status if status != old else "run.updated", run["id"], actor,
                {"task_id": run["task_id"], "from": old, "to": status})
    return 200, {"run": run, "changed": True}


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
        if self.command == "HEAD":
            return  # HEAD 은 헤더만 — Content-Length 는 GET 과 같은 값을 알린다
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

    def peek_actor(self) -> Optional[str]:
        """키만 보고 행위자를 찾는다(응답을 보내지 않음). legacy 공용키도 여기서 식별된다."""
        key = self.headers.get("x-api-key") or ""
        if not key:
            return None
        for actor, cfg in KEYS.items():
            if hmac_compare(key, cfg["key"]):
                return actor
        if LEGACY_ENABLED and hmac_compare(key, LEGACY_API_KEY):
            return LEGACY_ACTOR
        return None

    def actor_of(self) -> Tuple[Optional[str], str]:
        if not KEYS and not LEGACY_ENABLED:
            return None, ("no role keys configured (set JHQ_KEY_JIHUN, JHQ_KEY_PICKLE1, ...; "
                          "PICKLE_HQ_API_KEY fallback is disabled, legacy 공용키는 LEGACY_API_KEY 로만 켠다)")
        actor = self.peek_actor()
        if actor:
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
        return is_owner(actor)

    # ── 라우팅 ────────────────────────────────────────────
    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.dispatch("GET")

    def do_HEAD(self):
        self.dispatch("HEAD")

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
            if actor == LEGACY_ACTOR:
                return self.send_json(200, {
                    "actor": LEGACY_ACTOR, "role": "legacy", "scope": "legacy_readonly",
                    "can_write": False, "can_approve": False,
                    "note": "기존 공용키 호환(읽기 전용) — 쓰기·결재는 역할별 키(JHQ_KEY_*)를 쓰세요",
                })
            role = (KEYS.get(actor) or {}).get("role") or "agent"
            return self.send_json(200, {
                "actor": actor, "role": role, "scope": "full",
                "can_write": True, "can_approve": role == "owner",
            })
        if path == "/api/health" and method in ("GET", "HEAD"):
            return self.send_json(200, {"ok": True, "time": now_iso(),
                                        "service": SERVICE_NAME, "version": SERVICE_VERSION,
                                        "keys": len(KEYS), "legacy": LEGACY_ENABLED,
                                        "events_acl": 1})
        if not self.rate_ok():
            return self.error(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")

        # legacy 공용키 호환 — 읽기 전용. 결재·상신·업로드·조직 등록은 역할별 키로만.
        if method in ("POST", "PATCH"):
            who = self.peek_actor()
            if who == LEGACY_ACTOR:
                with STORE.lock:
                    STORE.audit(LEGACY_ACTOR, "legacy.write", path, "denied", self.request_id)
                    STORE.save()
                return self.error(HTTPStatus.FORBIDDEN,
                                  "legacy 공용키는 읽기 전용입니다 — 쓰기·결재는 역할별 키(JHQ_KEY_*)를 쓰세요")

        try:
            if path == "/api/rooms/meeting/sessions" and method in ("GET", "POST"):
                return self.meeting_sessions(method, query=query)
            if re.fullmatch(r"/api/rooms/meeting/sessions/mtg_[0-9]+", path) and method in ("GET", "POST"):
                return self.meeting_sessions(method, path.rsplit("/", 1)[-1], query=query)
            if path == "/api/runs" and method in ("GET", "POST"):
                return self.runs(method, query=query)
            if re.fullmatch(r"/api/runs/run_[0-9]+", path) and method in ("GET", "PATCH"):
                return self.runs(method, path.rsplit("/", 1)[-1], query=query)
            if path == "/api/reports":
                if method == "GET":
                    return self.get_reports(query)
                if method == "POST":
                    return self.post_report()
            if path.startswith("/api/reports/"):
                parts = path.split("/")
                # /api/reports/{id} | /api/reports/{id}/qa | /api/reports/{id}/decision
                if len(parts) == 4 and method == "GET":
                    return self.get_report(parts[3])
                if len(parts) == 5 and parts[4] == "qa" and method == "PATCH":
                    return self.patch_qa(parts[3])
                if len(parts) == 5 and parts[4] == "decision" and method == "POST":
                    return self.post_decision(parts[3])
            if path == "/api/artifacts":
                if method == "GET":
                    return self.get_artifacts(query)
                if method == "POST":
                    return self.post_artifact()
            if path.startswith("/api/artifacts/") and path.endswith("/download") and method == "GET":
                return self.download_artifact(path.split("/")[3])
            if path == "/api/sync-outbox" and method == "GET":
                return self.get_sync_outbox(query)
            if path == "/api/agents":
                if method == "GET":
                    return self.get_agents()
                if method == "POST":
                    return self.post_agent()
            if path == "/api/events":
                if method == "GET":
                    return self.get_events(query)
            if path == "/api/events/baseline" and method == "GET":
                return self.event_baseline()
            if path == "/api/events/stream" and method == "GET":
                return self.stream_events(query)
            return self.error(HTTPStatus.NOT_FOUND, "not found")
        except BrokenPipeError:
            return
        except Exception as e:  # 내부 오류는 내용을 숨기고 request-id 로 추적한다
            print("ERROR %s %s: %r" % (self.request_id, path, e), flush=True)
            return self.error(HTTPStatus.INTERNAL_SERVER_ERROR, "internal error", request_id=self.request_id)

    # ── independent meeting sessions (authenticated declarations, not model execution) ──
    def meeting_sessions(self, method, session_id=None, query=None):
        actor = self.require_auth()
        if not actor:
            return
        if actor == LEGACY_ACTOR:
            return self.error(403, "role key required for meeting sessions")
        owner = self.is_owner(actor)
        if method == "GET":
            with STORE.lock:
                rows = [r for r in STORE.data["meeting_sessions"]
                        if owner or actor in r["invited"]]
                if session_id is not None:
                    row = next((r for r in rows if r["id"] == session_id), None)
                    if row is None:
                        return self.error(404, "meeting not found")
                    return self.send_json(200, {"session": json.loads(json.dumps(row)), "contract": 1})
                try:
                    offset = int((query or {}).get("offset", ["0"])[0])
                    limit = int((query or {}).get("limit", ["30"])[0])
                except (ValueError, TypeError):
                    return self.error(400, "invalid pagination")
                if offset < 0 or offset > 1000 or not 1 <= limit <= 50:
                    return self.error(400, "invalid pagination")
                ordered = list(reversed(rows))
                page = ordered[offset:offset + limit]
                page = [dict(r, events=r["events"][-50:], event_count=len(r["events"])) for r in page]
                page = json.loads(json.dumps(page))
                next_offset = offset + len(page) if offset + len(page) < len(ordered) else None
            return self.send_json(200, {"sessions": page, "contract": 1,
                                        "next_offset": next_offset, "total": len(ordered)})
        body, err = self.read_json()
        if err:
            return self.error(400, err)
        if not isinstance(body, dict):
            return self.error(400, "object required")
        if any(k in body for k in ("actor", "sender", "author_id", "owner_id")):
            return self.error(403, "actor is derived from role key")
        with STORE.lock:
            rows = STORE.data["meeting_sessions"]
            if session_id is None:
                if not owner:
                    return self.error(403, "only representative can create meeting")
                title = body.get("title")
                invited = body.get("invited")
                token = body.get("request_id")
                if not isinstance(title, str) or not title.strip() or len(title) > 160:
                    return self.error(422, "title required (1-160 chars)")
                if not isinstance(invited, list) or not invited or len(invited) > 7 or any(not isinstance(x, str) or x not in KEYS for x in invited):
                    return self.error(422, "invite configured role accounts only")
                if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", token):
                    return self.error(422, "request_id required")
                invited = sorted(set(invited + [actor]))
                old = next((r for r in rows if r["request_id"] == token), None)
                if old:
                    if old["title"] != title.strip() or old["invited"] != invited:
                        return self.error(409, "request_id already used")
                    return self.send_json(200, {"session": old, "idempotent": True})
                if len(rows) >= 1000:
                    return self.error(409, "meeting archive full; contact administrator")
                rid = "mtg_%d" % STORE.next_seq("meeting")
                now = now_iso()
                row = {"id": rid, "request_id": token, "title": title.strip(), "invited": invited,
                       "created_at": now, "closed_at": None, "version": 1, "people": {}, "events": [], "result": ""}
                rows.append(row)
                try:
                    STORE.save()
                except Exception:
                    rows.pop()
                    raise
                return self.send_json(201, {"session": row})
            row = next((r for r in rows if r["id"] == session_id), None)
            if row is None or (not owner and actor not in row["invited"]):
                return self.error(404, "meeting not found")
            action = body.get("action")
            expected = body.get("version")
            if type(expected) is not int or expected != row["version"]:
                return self.error(409, "stale meeting version", version=row["version"])
            if row["closed_at"]:
                return self.error(409, "meeting closed")
            if action not in ("join", "leave", "speak", "close"):
                return self.error(422, "invalid meeting action")
            if action == "close" and not owner:
                return self.error(403, "only representative can close")
            if action != "close" and actor not in row["invited"]:
                return self.error(403, "not invited")
            joined = bool(row["people"].get(actor, {}).get("joined"))
            if action == "join" and joined:
                return self.send_json(200, {"session": row, "idempotent": True})
            if action in ("leave", "speak") and not joined:
                return self.error(409, "join first")
            text = body.get("text", "")
            if not isinstance(text, str) or len(text) > 2000 or (action == "speak" and not text.strip()):
                return self.error(422, "invalid text")
            if len(row["events"]) >= 500 and action != "close":
                return self.error(409, "meeting event limit; close and create new session")
            before = json.loads(json.dumps(row))
            now = now_iso()
            if action in ("join", "leave"):
                row["people"][actor] = {"joined": action == "join", "at": now}
                text = ""
            elif action == "close":
                row["closed_at"] = now
                row["result"] = text.strip()
                for p in row["people"].values():
                    if p["joined"]:
                        p.update(joined=False, at=now)
            row["version"] += 1
            row["events"].append({"actor": actor, "action": action, "at": now, "text": text.strip(), "version": row["version"]})
            try:
                STORE.save()
            except Exception:
                row.clear()
                row.update(before)
                raise
            return self.send_json(200, {"session": row})

    # ── reports ───────────────────────────────────────────
    # ── 실행기록(run): 업무(task) 한 번의 실제 실행 시도. AI 업무성과 화면이 읽는다 ──
    def runs(self, method, run_id=None, query=None):
        actor = self.require_auth()
        if not actor:
            return
        query = query or {}
        if method == "GET":
            if actor == LEGACY_ACTOR:
                return self.error(403, "role key required to read runs")
            with STORE.lock:
                rows = [r for r in STORE.data["runs"] if can_view_run(actor, r)]
                if run_id is not None:
                    row = next((r for r in rows if r["id"] == run_id), None)
                    if row is None:
                        return self.error(404, "run not found")
                    return self.send_json(200, {"run": json.loads(json.dumps(row)), "contract": 1,
                                                "scope": "owner" if is_owner(actor) else "self"})
                task = (query.get("task_id") or [""])[0]
                agent = (query.get("agent") or [""])[0]
                try:
                    limit = max(1, min(500, int((query.get("limit") or ["200"])[0])))
                except ValueError:
                    return self.error(400, "limit must be a number")
                out = [r for r in rows if (not task or r["task_id"] == task) and (not agent or r["agent"] == agent)]
                return self.send_json(200, {"runs": json.loads(json.dumps(out[-limit:][::-1])),
                                            "total": len(out), "contract": 1,
                                            "scope": "owner" if is_owner(actor) else "self"})
        if actor == LEGACY_ACTOR:
            return self.error(403, "role key required to write runs")
        body, err = self.read_json()
        if body is None:
            return self.error(400, err)
        if any(k in body for k in ("agent", "actor", "sender")) and str(body.get("agent") or body.get("actor") or body.get("sender")) != actor:
            return self.error(403, "agent comes from the key, not the body")
        with STORE.lock:
            before = json.loads(json.dumps(STORE.data["runs"]))
            seq_before = dict(STORE.data["seq"])
            events_before = list(STORE.data["events"])
            try:
                if method == "POST":
                    code, payload = run_create(actor, body)
                else:
                    code, payload = run_update(actor, self.is_owner(actor), run_id, body)
                if code in (200, 201) and payload.get("changed"):
                    STORE.save()
            except OSError:
                STORE.data["runs"] = before
                STORE.data["seq"] = seq_before
                STORE.data["events"] = events_before
                return self.error(503, "run not saved")
        if code >= 400:
            return self.error(code, payload.get("error", "invalid run"))
        payload.pop("changed", None)
        return self.send_json(code, payload)

    def get_reports(self, query):
        actor = self.require_auth()
        if not actor:
            return
        status = (query.get("status") or [""])[0]
        kind = (query.get("kind") or [""])[0]
        task_id = (query.get("task_id") or [""])[0]
        try:
            limit = min(200, max(1, int((query.get("limit") or ["100"])[0])))
        except ValueError:
            limit = 100
        with STORE.lock:
            rows = [r for r in STORE.data["reports"] if can_view_report(actor, r)]
            last_seq = STORE.data["seq"]["event"]
        if status:
            rows = [r for r in rows if r.get("status") == status]
        if kind:
            rows = [r for r in rows if r.get("kind") == kind]
        if task_id:
            rows = [r for r in rows if r.get("task_id") == task_id]
        rows.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
        return self.send_json(200, {"reports": rows[:limit], "last_seq": last_seq})

    def get_report(self, rid: str):
        actor = self.require_auth()
        if not actor:
            return
        denied = False
        with STORE.lock:
            rep = STORE.report(rid)
            allowed = bool(rep) and can_view_report(actor, rep)
            if rep and not allowed:
                denied = True
                STORE.audit(actor, "report.read", rid, "denied", self.request_id)
                STORE.save()
        if denied:
            return self.error(HTTPStatus.FORBIDDEN, "no access to this report (visibility/participants)")
        if not rep:
            return self.error(HTTPStatus.NOT_FOUND, "report not found")
        return self.send_json(200, {"report": rep})

    def version_error(self, rep: Dict[str, Any], version: str):
        """결재·QA 공통 버전 규칙. 문제가 있으면 (code, message, extra) 를 돌려준다."""
        if version != rep.get("version"):
            return HTTPStatus.CONFLICT, "version conflict", {"current": rep.get("version")}
        if rep.get("status") == "superseded":
            return HTTPStatus.CONFLICT, "report version is superseded", \
                {"superseded_by": rep.get("superseded_by")}
        latest = latest_report(rep.get("task_id") or "", rep.get("kind") or "")
        if latest is not None and latest.get("id") != rep.get("id"):
            return HTTPStatus.CONFLICT, "stale version — a newer report exists for this task", \
                {"latest": latest.get("id"), "latest_version": latest.get("version")}
        return None

    def post_report(self):
        actor = self.require_auth()
        if not actor:
            return
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        spoof = identity_conflict(actor, body)
        if spoof:
            with STORE.lock:
                STORE.audit(actor, "report.create", "-", "denied", self.request_id)
                STORE.save()
            return self.error(HTTPStatus.FORBIDDEN, spoof)
        title = clip(body.get("title"), 200)
        if not title:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "title required")
        author = clip(body.get("author_id") or actor, 40)
        if author != actor and not self.is_owner(actor):
            return self.error(HTTPStatus.FORBIDDEN, "only the author or the representative can submit")
        reviewer = clip(body.get("reviewer_id"), 40)
        if reviewer and reviewer == author:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reviewer must differ from author")
        assignee = clip(body.get("assignee_id") or body.get("assignee"), 40)
        # 담당자 지정은 “이 보고를 볼 수 있는 사람”을 정하는 일이다. 타인 지정은 등록된 행위자만 받고
        # 감사에 남긴다. 업무(task_id)의 private 자료 열람권은 주지 않는다 — can_view_artifact 참고(M-1).
        assignee_delegated = bool(assignee and assignee != actor)
        if assignee_delegated and not known_actor(assignee):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY,
                              "assignee_id must be a registered actor")
        kind = body.get("kind") if body.get("kind") in ("approval", "report") else "approval"
        version = clip(body.get("version") or "v1", 12)
        task_id = clip(body.get("task_id"), 40)
        visibility = normalise_visibility(body.get("visibility"), "internal_staff")
        if visibility is None:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY,
                              "visibility must be private|public_runtime|internal_staff|ceo_only")
        dept = clip(body.get("dept"), 60)
        category = clip(body.get("category") or "진행", 20)
        raw_lines = body.get("body") if isinstance(body.get("body"), list) else []
        lines = [clip(x, 1000) for x in raw_lines if str(x).strip()][:40]
        raw_refs = body.get("artifact_refs") if isinstance(body.get("artifact_refs"), list) else []
        refs = [clip(x, 200) for x in raw_refs if str(x).strip()][:20]
        if any(forbidden_artifact_name(ref) for ref in refs):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY,
                              "forbidden artifact path — 사례관리 원본·개인정보 자료는 반입할 수 없습니다")
        idem = clip(self.headers.get("Idempotency-Key") or body.get("idem_key") or "", 200)
        fingerprint = payload_fingerprint({
            "actor": actor, "kind": kind, "task_id": task_id, "version": version,
            "payload": {"title": title, "author_id": author, "reviewer_id": reviewer,
                        "assignee_id": assignee, "dept": dept, "category": category,
                        "body": lines, "artifact_refs": refs, "visibility": visibility},
        })

        with STORE.lock:
            if idem:
                record = STORE.data["idempotency"].get(idem)
                if record is not None:
                    if isinstance(record, str):  # 구버전 데이터 호환 — 범위를 알 수 없어 신원이 같을 때만 인정
                        old = STORE.report(record)
                        if old and old.get("author_id") == author and old.get("kind") == kind \
                                and old.get("task_id") == task_id and old.get("version") == version:
                            return self.send_json(200, {"report": old, "idempotent": True})
                        return self.error(HTTPStatus.CONFLICT, "idempotency key already used", existing=record)
                    if record.get("scope_hash") == fingerprint:
                        return self.send_json(200, {"report": STORE.report(record.get("report_id")),
                                                    "idempotent": True})
                    return self.error(HTTPStatus.CONFLICT,
                                      "idempotency key already bound to a different request",
                                      existing=record.get("report_id"))
            if task_id:
                for r in reversed(STORE.data["reports"]):
                    if r.get("task_id") == task_id and r.get("kind") == kind and r.get("version") == version:
                        return self.error(HTTPStatus.CONFLICT,
                                          "duplicate submission for the same task_id/kind/version",
                                          existing=r["id"], version=version)
            rid = "rpt_%d" % STORE.next_seq("report")
            now = now_iso()
            rep = {
                "id": rid, "kind": kind,
                "task_id": task_id, "title": title,
                "author_id": author, "reviewer_id": reviewer, "assignee_id": assignee,
                "dept": dept, "version": version, "visibility": visibility,
                "status": "qa_pending" if kind == "approval" and reviewer else ("reported" if kind == "report" else "qa_pending"),
                "qa": {"state": "pending" if kind == "approval" else "none",
                        "reviewer_id": reviewer, "at": now if kind == "approval" else None, "note": ""},
                "category": category,
                "body": lines,
                "artifact_refs": refs,
                "history": [{"at": now, "actor": actor, "action": "상신", "note": "서버 기록"}],
                "created_at": now, "updated_at": now,
                "idem_key": idem or None, "approved_version": None,
            }
            STORE.data["reports"].append(rep)
            if idem:
                STORE.data["idempotency"][idem] = {
                    "report_id": rid, "scope_hash": fingerprint, "actor": actor,
                    "task_id": task_id, "kind": kind, "version": version, "at": now,
                }
            # 새 버전이 오면 같은 업무·종류의 이전 버전은 superseded 로 내린다.
            for r in STORE.data["reports"]:
                if r is rep or not task_id:
                    continue
                if r.get("task_id") == task_id and r.get("kind") == kind and r.get("status") != "superseded":
                    r["status"] = "superseded"
                    r["superseded_by"] = rid
                    r["updated_at"] = now
                    r.setdefault("history", []).append({"at": now, "actor": actor, "action": "구버전 대체",
                                                        "note": "새 버전 %s (%s)" % (version, rid)})
                    STORE.event("report.superseded", r["id"], actor, {"superseded_by": rid})
            STORE.event("report.created", rid, actor, {"status": rep["status"], "title": title})
            STORE.audit(actor, "report.create", rid, "ok", self.request_id)
            if assignee_delegated:
                STORE.audit(actor, "report.assign:" + assignee, rid, "ok", self.request_id)
            STORE.save()
        return self.send_json(201, {"report": rep})

    def patch_qa(self, rid: str):
        actor = self.require_auth()
        if not actor:
            return
        body, err = self.read_json()
        if err:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, err)
        spoof = identity_conflict(actor, body)
        if spoof:
            return self.error(HTTPStatus.FORBIDDEN, spoof)
        result = body.get("result")
        if result not in ("passed", "failed"):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "result must be passed|failed")
        version = clip(body.get("version"), 12)
        if not version:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "version required")
        note = clip(body.get("note"), 400)
        with STORE.lock:
            rep = STORE.report(rid)
            if not rep:
                return self.error(HTTPStatus.NOT_FOUND, "report not found")
            if actor == rep["author_id"]:
                return self.error(HTTPStatus.FORBIDDEN, "author cannot QA their own report")
            if actor != (rep.get("reviewer_id") or ""):
                return self.error(HTTPStatus.FORBIDDEN, "only the assigned reviewer can run QA")
            conflict = self.version_error(rep, version)
            if conflict:
                code, msg, extra = conflict
                return self.error(code, msg, **extra)
            if rep["status"] not in ("qa_pending", "submitted", "qa_failed", "supplement"):
                return self.error(HTTPStatus.CONFLICT, "report is not in QA", status=rep["status"])
            if result == "failed" and not note:
                return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reason required for QA failure")
            now = now_iso()
            rep["qa"] = {"state": "passed" if result == "passed" else "failed", "reviewer_id": actor, "at": now, "note": note}
            rep["status"] = "approval_pending" if result == "passed" else "qa_failed"
            rep["updated_at"] = now
            rep["history"].append({"at": now, "actor": actor, "action": "QA 통과" if result == "passed" else "QA 반려", "note": note})
            STORE.event("report.qa", rid, actor, {"result": result, "status": rep["status"], "version": version})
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
        spoof = identity_conflict(actor, body)
        if spoof:
            return self.error(HTTPStatus.FORBIDDEN, spoof)
        decision = body.get("decision")
        if decision not in ("approve", "reject", "supplement"):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "decision must be approve|reject|supplement")
        version = clip(body.get("version"), 12)
        if not version:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "version required")
        reason = clip(body.get("reason"), 400)
        if decision in ("reject", "supplement") and not reason:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "reason required")
        idem = clip(self.headers.get("Idempotency-Key") or body.get("idem_key") or "", 200)
        outbox_id = None
        with STORE.lock:
            rep = STORE.report(rid)
            if not rep:
                return self.error(HTTPStatus.NOT_FOUND, "report not found")
            for d in rep.get("decisions", []):
                if idem and d.get("idem_key") == idem:
                    if d.get("decision") == decision and d.get("version") == version:
                        return self.send_json(200, {"report": rep, "idempotent": True})
                    return self.error(HTTPStatus.CONFLICT,
                                      "idempotency key already used for another decision")
            conflict = self.version_error(rep, version)
            if conflict:
                code, msg, extra = conflict
                return self.error(code, msg, **extra)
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
            rep.setdefault("decisions", []).append({"at": now, "actor": actor, "decision": decision,
                                                     "reason": reason,
                                                     "version": version, "idem_key": idem or None})
            rep["history"].append({"at": now, "actor": actor,
                                    "action": {"approve": "승인", "reject": "반려", "supplement": "보완 요청"}[decision],
                                    "note": reason})
            STORE.event("report.%s" % ("approved" if decision == "approve" else decision), rid, actor,
                        {"status": rep["status"], "version": rep["version"]})
            STORE.audit(actor, "report.decision." + decision, rid, "ok", self.request_id)
            outbox_id = enqueue_task_sync(rep, decision, actor)
            STORE.save()
        if outbox_id:
            attempt_task_sync(outbox_id)
        result = {"report": rep}
        if outbox_id:
            result["sync_outbox_id"] = outbox_id
        return self.send_json(200, result)

    # ── artifacts ─────────────────────────────────────────
    def get_artifacts(self, query):
        actor = self.require_auth()
        if not actor:
            return
        task_id = (query.get("task_id") or [""])[0]
        with STORE.lock:
            rows = [a for a in STORE.data["artifacts"] if can_view_artifact(actor, a)]
        if task_id:
            rows = [a for a in rows if a.get("task_id") == task_id]
        rows.sort(key=lambda a: a.get("created_at") or "", reverse=True)
        return self.send_json(200, {"artifacts": rows})

    def post_artifact(self):
        actor = self.require_auth()
        if not actor:
            return
        filename = sanitize_filename(self.headers.get("x-file-name") or "")
        if not filename:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid file name")
        if forbidden_artifact_name(filename):
            with STORE.lock:
                STORE.audit(actor, "artifact.upload", filename, "forbidden", self.request_id)
                STORE.save()
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY,
                              "forbidden artifact name — 사례관리 원본·개인정보 자료는 반입할 수 없습니다")
        visibility = normalise_visibility(self.headers.get("x-visibility"), "private")
        if visibility is None:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY,
                              "visibility must be private|public_runtime|internal_staff|ceo_only")
        task_id = clip(self.headers.get("x-task-id"), 40)
        version = clip(self.headers.get("x-version") or "v1", 12)
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid content-length")
        if n <= 0:
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "empty body")
        if n > MAX_UPLOAD:
            return self.error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "file too large")
        mime = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip()
        if mime in ("text/html", "application/xhtml+xml", "image/svg+xml", "image/svg",
                    "application/x-httpd-php", "application/x-sh"):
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
        with STORE.lock:
            # 중복 판정 범위: task_id + version + visibility + digest + filename
            for a in STORE.data["artifacts"]:
                if (a.get("task_id") or "") == task_id \
                        and (a.get("version") or "v1") == version \
                        and normalise_visibility(a.get("visibility"), "private") == visibility \
                        and a.get("sha256") == digest and a.get("filename") == filename:
                    return self.send_json(200, {"artifact": a, "idempotent": True})
            if task_id:
                for a in STORE.data["artifacts"]:
                    if (a.get("task_id") or "") == task_id \
                            and (a.get("version") or "v1") == version \
                            and normalise_visibility(a.get("visibility"), "private") == visibility \
                            and a.get("filename") == filename and a.get("sha256") != digest:
                        if not any(x.get("sha256") == digest for x in STORE.data["artifacts"]):
                            try:
                                target.unlink(missing_ok=True)  # 어떤 아티팩트도 쓰지 않는 blob 은 남기지 않는다
                            except OSError:
                                pass
                        return self.error(HTTPStatus.CONFLICT, "artifact slot already holds different content",
                                          existing=a["id"], existing_sha256=a.get("sha256"))
            art = {
                "id": "art_%d" % STORE.next_seq("artifact"),
                "task_id": task_id,
                "version": version, "filename": filename,
                "storage_key": digest, "sha256": digest, "size": n, "mime": mime,
                "visibility": visibility, "created_by": actor, "owner_id": actor,
                "review_status": "draft", "created_at": now_iso(),
            }
            STORE.data["artifacts"].append(art)
            STORE.event("artifact.created", art["id"], actor, {"sha256": digest, "size": n,
                                                              "visibility": visibility, "task_id": task_id})
            STORE.audit(actor, "artifact.upload", art["id"], "ok", self.request_id)
            STORE.save()
        return self.send_json(201, {"artifact": art})

    def download_artifact(self, aid: str):
        actor = self.require_auth()
        if not actor:
            return
        denied = False
        with STORE.lock:
            art = next((a for a in STORE.data["artifacts"] if a["id"] == aid), None)
            if art and not can_view_artifact(actor, art):
                denied = True
                STORE.audit(actor, "artifact.download", aid, "denied", self.request_id)
                STORE.save()
            elif art:
                STORE.audit(actor, "artifact.download", aid, "ok", self.request_id)
                STORE.save()
        if denied:
            return self.error(HTTPStatus.FORBIDDEN, "no access to this artifact (visibility/owner)")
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

    # ── sync outbox (tasks 동기화 상태) ───────────────────
    def get_sync_outbox(self, query):
        actor = self.require_auth()
        if not actor:
            return
        if not self.is_owner(actor):
            return self.error(HTTPStatus.FORBIDDEN, "only the representative can inspect the sync outbox")
        status = (query.get("status") or [""])[0]
        with STORE.lock:
            rows = [dict(e) for e in STORE.data["sync_outbox"]]
        summary = {"pending": 0, "synced": 0, "failed": 0}
        for e in rows:
            key = e.get("status") or "pending"
            summary[key] = summary.get(key, 0) + 1
        if status:
            rows = [e for e in rows if e.get("status") == status]
        rows.sort(key=lambda e: e.get("created_at") or "", reverse=True)
        return self.send_json(200, {"outbox": rows[:200], "summary": summary,
                                    "tasks_url_configured": bool(TASKS_URL)})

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
        spoof = identity_conflict(actor, body)
        if spoof:
            return self.error(HTTPStatus.FORBIDDEN, spoof)
        aid = clip(body.get("id"), 40)
        if not re.match(r"^[a-z0-9._-]{2,40}$", aid or ""):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid id")
        kind = body.get("kind") if body.get("kind") in ("account", "virtual") else "virtual"
        parent = clip(body.get("parent_id"), 40)
        try:
            concurrency = int(body.get("concurrency") or 1)
        except (TypeError, ValueError):
            return self.error(HTTPStatus.UNPROCESSABLE_ENTITY, "concurrency must be a number")
        concurrency = max(1, min(8, concurrency))
        caps_raw = body.get("capabilities") if isinstance(body.get("capabilities"), list) else []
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
                "capabilities": [clip(c, 40) for c in caps_raw][:12],
                "concurrency": concurrency,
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
    def event_baseline(self):
        """Atomic run-observation snapshot and cursor for a fresh consumer.
        Does not enumerate the legacy task ledger or confer execution rights.
        """
        actor = self.require_auth()
        if not actor:
            return
        if actor == LEGACY_ACTOR:
            return self.error(403, "role key required for observation baseline")
        with STORE.lock:
            cursor = int(STORE.data["seq"]["event"])
            fields = ("id", "task_id", "agent", "status", "version", "updated_at")
            runs = [{k: r.get(k) for k in fields} for r in STORE.data["runs"]
                    if can_view_run(actor, r)]
            out = {"runs": runs, "cursor": cursor, "anchor": cursor_anchor(cursor),
                   "baseline_only": True, "execution_authority": False}
        return self.send_json(200, out)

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
        anchor = (query.get("anchor") or [None])[0]
        with STORE.lock:
            meta = event_cursor_state(since, anchor)
            if meta["resync_required"] and (since != 0 or anchor is not None):
                return self.send_json(409, {**meta, "events": [], "cursor": since})
            # Initial callers may inspect retained observations, but must
            # establish a full baseline before consuming them as changes.
            rows, cursor = visible_events(actor, since, limit)
            next_anchor = cursor_anchor(cursor)
        return self.send_json(200, {**meta, "events": rows, "cursor": cursor,
                                    "anchor": next_anchor, "baseline_only": since == 0})

    def stream_events(self, query=None):
        actor = self.require_auth()
        if not actor:
            return
        raw_since = self.headers.get("Last-Event-ID") or ((query or {}).get("since") or [""])[0]
        try:
            since = int(raw_since or 0)
        except ValueError:
            since = 0
        anchor = ((query or {}).get("anchor") or [None])[0]
        with STORE.lock:
            meta = event_cursor_state(since, anchor)
            if meta["resync_required"]:
                return self.send_json(409, {**meta, "events": [], "cursor": since})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.cors()
        self.end_headers()
        last = since
        if since == 0:
            self.wfile.write(b'event: baseline_only\ndata: {"execution_authority":false}\n\n')
        started = time.time()
        while time.time() - started < 300:  # 5분 후 정상 종료 — 클라이언트가 재접속한다
            with STORE.lock:
                meta = event_cursor_state(last, anchor)
                if not meta["resync_required"]:
                    rows, last = visible_events(actor, last, 100)
                    anchor = cursor_anchor(last)
            if meta["resync_required"]:
                self.wfile.write(("event: resync_required\ndata: %s\n\n" %
                                  json.dumps(meta)).encode("utf-8"))
                self.wfile.flush()
                return
            for e in rows:
                payload = json.dumps(e, ensure_ascii=False)
                self.wfile.write(("id: %d\nevent: %s\ndata: %s\n\n" % (e["seq"], e["type"], payload)).encode("utf-8"))
            self.wfile.write(("event: cursor\ndata: %s\n\n" %
                              json.dumps({"cursor": last, "anchor": anchor,
                                          "execution_authority": False})).encode("utf-8"))
            self.wfile.write(b": keep-alive\n\n")
            self.wfile.flush()
            time.sleep(2)
        try:
            self.wfile.write(b"event: end\ndata: {}\n\n")
        except Exception:
            pass


def main() -> None:
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    port = int(os.environ.get("JHQ_PORT", "8788"))
    host = os.environ.get("JHQ_HOST", "127.0.0.1")  # 기본 loopback — 외부 노출은 리버스 프록시로만
    if not KEYS:
        print("WARN 활성 역할 키가 없습니다 — JHQ_KEY_JIHUN 등 역할별 키를 설정하세요. "
              "PICKLE_HQ_API_KEY 단일키는 대표 권한으로 쓰지 않습니다. 모든 요청은 401 입니다.", flush=True)
    stop = threading.Event()
    if TASKS_URL:
        threading.Thread(target=sync_worker, args=(stop,), daemon=True).start()
    srv = ThreadingHTTPServer((host, port), Handler)
    print("JH-HQ upgrade API on %s:%d · data=%s · actors=%d · tasks=%s" % (
        host, port, DATA_FILE, len(KEYS), TASKS_URL or "(not configured)"), flush=True)
    try:
        srv.serve_forever()
    finally:
        stop.set()


if __name__ == "__main__":
    main()
