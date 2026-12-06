"""JH-HQ V3.0 — HTTP 계층 (실제 라우터·핸들러 · 개인 인증).

이 모듈은 `server/v3/` 의 서비스들을 **실제 HTTP 로 바로 붙일 수 있게** 감싼다.
프레임워크를 새로 들이지 않고 표준 라이브러리만 쓴다(`BaseHTTPRequestHandler`).

인증 규칙 — legacy 공용키는 개인 증거를 만들 수 없다
    · `x-api-key` 에 **역할 키**(사람별 키)를 넣으면 그 사람의 `actor`/`role` 로 인증한다
      (`:8788` 의 whoami·역할키 방식과 같다).
    · legacy **공용키** 는 읽기 전용이다. 개인별 수신 확인·열람·ACK 기록은 **403**
      (`legacy_shared_key_forbidden`). 공용키 하나로 다른 사람 이름의 확인 기록을 만들 수
      있으면 그 기록은 '누가 확인했다'는 증거가 될 수 없기 때문이다.
    · 일상업무 보고창(`daily`)도 같은 원칙이다 — legacy 공용키는 **조회만 200**,
      보고·현황 저장은 **403**(대표 승인 2026-11-29).
    · `X-JHQ-Actor` 같은 우회 헤더는 **인정하지 않는다**(actor 는 키에서만 나온다).
    · 키 값은 응답·로그·DB 어디에도 남기지 않는다.

경로
    GET  /api/health                     인증 없이 상태(개인정보 없음)
    GET  /api/whoami                     역할키 → 200 {actor, role}, 공용키 → 401
    GET  /api/v3/models                  검증 모델 카탈로그(읽기)
    GET  /api/messages/{id}/receipts     수신·열람·ACK 조회
    POST /api/messages/{id}/ack          명시 ACK·수락·거절·완료
    POST /api/messages/{id}/seen         열람 증적(증적 있는 경우만)

일상업무 전용 보고창(`daily`) — `daily_room.py` (lounge #246, 2026-11-29)
    GET  /api/rooms/daily/messages      일상업무 보고 조회(대표 + 활동 중 계정)
    POST /api/rooms/daily/messages      보고·협업 댓글 작성(보고 피클1·2, 협업 GPT·Notion·Gemini)
    GET  /api/messages?room=daily       위와 같은 조회(통합 경로)
    POST /api/messages (room=daily)     위와 같은 작성(통합 경로)
    GET  /api/daily/summary             카테고리별 현황 + 마감/결정/인계 항목
    POST /api/daily/summary             현황 저장(merge 기본, replace 전체 교체)
    GET  /api/rooms/daily/contract      보고창 계약(카테고리·권한·금지 패턴) 메타

    위 조회 경로는 legacy 공용키(`JHQ_V3_LEGACY_API_KEY`)로도 200 이다(읽기 전용).
    쓰기(POST)는 legacy 공용키로 403 `legacy_shared_key_forbidden`.

보고·검수 전용방(`review`) — `review_room.py` (lounge #223·#226·#230)
    GET  /api/rooms/review/messages      방 메시지 조회(대표 + 활동 중 직원 역할키만)
    POST /api/rooms/review/messages      방 메시지 작성(본문 sender/actor 위조 403)
    GET  /api/messages?room=review       위와 같은 조회(통합 경로)
    POST /api/messages (room=review)     위와 같은 작성(통합 경로)
    GET  /api/rooms/review/contract      보고·검수 계약(단계·규칙) 메타
    POST /api/rooms/review/reviews       검수 판정(qa_passed/qa_failed, 자체 검수 403)
    GET  /api/rooms/review/reviews       검수 판정 목록
    POST /api/rooms/review/reports       보고 등록(light/standard/high_risk)
    GET  /api/rooms/review/reports       보고 목록
    POST /api/rooms/review/reports/{id}/advance  단계 진행(건너뛰기·자체 검수 차단)
    GET  /api/org/ranks                  직급 메타 + 계정 상태(직급≠권한)
    GET  /api/v3/agents                  계정 활동 상태·직급 목록
    POST /api/v3/agents/{id}/access      계정 활동 상태 변경(대표 전용)
"""
from __future__ import annotations

import contextlib
import hmac
import json
import re
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Iterable, Mapping, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlsplit

from . import config
from .daily_room import DailyError, DailyRoomService, ROOM_DAILY
from .receipts import ReceiptError, ReceiptsService
from .registry import MODEL_CATALOG, Registry
from .review_room import (
    ReviewError,
    ReviewRoomService,
    ROOM_REVIEW,
)
from .review_room import REPORT_ADVANCE_RE as REVIEW_ADVANCE_RE


MAX_BODY_BYTES = 64 * 1024
DEFAULT_ALLOW_ORIGINS = ("https://daily-jh.github.io", "http://127.0.0.1", "http://localhost")

_MESSAGE_PATH = re.compile(r"^/api/messages/(?P<message_id>[^/]+)/(?P<action>receipts|ack|seen)$")
_AGENT_ACCESS_PATH = re.compile(r"^/api/v3/agents/(?P<account_id>[^/]+)/access$")


class AuthError(Exception):
    """인증 실패. `status`/`code` 로 HTTP 응답을 만든다(키 값은 담지 않는다)."""

    status = 401
    code = "unauthorized"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail

    def payload(self) -> Dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.detail}


class LegacySharedKeyForbidden(AuthError):
    """legacy 공용키로 개인 증거를 만들려 할 때 — 403."""

    status = 403
    code = "legacy_shared_key_forbidden"


class NotAuthenticated(AuthError):
    status = 401
    code = "unauthorized"


@dataclass(frozen=True)
class Caller:
    actor: Optional[str]
    role: str  # owner | agent | legacy | anonymous
    credential: str  # role_key | legacy_shared_key | none

    @property
    def is_person(self) -> bool:
        return self.role in ("owner", "agent") and bool(self.actor)


class Authenticator:
    """`x-api-key` 하나로 사람별 인증(역할 키)과 legacy 공용키를 구분한다.

    키는 생성 시 메모리로만 받는다(환경변수/비밀관리에서 주입). 저장소·로그·DB에 남기지 않는다.
    """

    def __init__(
        self,
        role_keys: Optional[Mapping[str, str]] = None,
        legacy_api_key: Optional[str] = None,
        owner_actor: str = "jihun",
    ) -> None:
        self._pairs = [
            (str(key), str(actor))
            for actor, key in (role_keys or {}).items()
            if str(key or "").strip()
        ]
        self._legacy = str(legacy_api_key).strip() if legacy_api_key else None
        self._owner = str(owner_actor)

    @classmethod
    def from_settings(cls, settings: config.Settings, owner_actor: str = "jihun") -> "Authenticator":
        return cls(role_keys=settings.role_keys, legacy_api_key=settings.legacy_api_key,
                   owner_actor=owner_actor)

    @staticmethod
    def _api_key(headers: Mapping[str, str]) -> str:
        for name in ("x-api-key", "X-API-Key", "X-Api-Key"):
            value = headers.get(name)
            if value:
                return str(value).strip()
        auth = headers.get("Authorization") or headers.get("authorization") or ""
        if str(auth).lower().startswith("bearer "):
            return str(auth)[7:].strip()
        return ""

    def authenticate(self, headers: Mapping[str, str]) -> Caller:
        key = self._api_key(headers)
        if not key:
            return Caller(None, "anonymous", "none")
        for candidate, actor in self._pairs:
            if hmac.compare_digest(candidate.encode("utf-8"), key.encode("utf-8")):
                role = "owner" if actor == self._owner else "agent"
                return Caller(actor, role, "role_key")
        if self._legacy and hmac.compare_digest(
            self._legacy.encode("utf-8"), key.encode("utf-8")
        ):
            return Caller(None, "legacy", "legacy_shared_key")
        return Caller(None, "anonymous", "none")


def _require_person(caller: Caller, purpose: str) -> None:
    """개인 증거(수신 확인·열람·ACK) 작성/조회는 역할 키만 허용한다."""
    if caller.role == "anonymous":
        raise NotAuthenticated(
            "%s 에는 역할 키(x-api-key) 인증이 필요합니다." % purpose,
            credential="none",
        )
    if caller.role == "legacy":
        raise LegacySharedKeyForbidden(
            "legacy 공용키로는 %s 을 할 수 없습니다. 사람별 역할 키를 사용하세요. "
            "공용키 하나로 다른 사람의 확인 기록을 만들 수 있으면 그 기록은 증거가 되지 않습니다."
            % purpose,
            credential="legacy_shared_key",
        )
    if not caller.is_person:
        raise NotAuthenticated("%s 에는 사람 계정 인증이 필요합니다." % purpose)


class V3Api:
    """프레임워크에 종속되지 않는 요청 처리기.

    `handle(method, path, headers, body) -> (status, payload)` 만 알면 되므로
    `BaseHTTPRequestHandler`·WSGI·Lambda 어디에나 그대로 붙일 수 있다.
    """

    def __init__(
        self,
        conn: Any = None,
        registry: Optional[Registry] = None,
        service: Optional[ReceiptsService] = None,
        authenticator: Optional[Authenticator] = None,
        settings: Optional[config.Settings] = None,
        allow_origins: Iterable[str] = DEFAULT_ALLOW_ORIGINS,
        max_body_bytes: int = MAX_BODY_BYTES,
        db_path: Optional[str] = None,
        per_request: Optional[bool] = None,
        registry_factory: Optional[Any] = None,
        review: Optional[ReviewRoomService] = None,
        daily: Optional[DailyRoomService] = None,
        handoff_fixture_factory: Optional[Any] = None,
    ) -> None:
        self.conn = conn
        self.registry = registry
        self.service = service or (ReceiptsService(conn, registry) if conn is not None else None)
        self.review = review or (
            ReviewRoomService(conn, registry) if conn is not None else None
        )
        self.daily = daily or (
            DailyRoomService(conn, registry) if conn is not None else None
        )
        self.authenticator = authenticator or Authenticator()
        self.settings = settings
        self.allow_origins = tuple(allow_origins)
        self.max_body_bytes = int(max_body_bytes)
        self.db_path = db_path
        self.registry_factory = registry_factory
        # Explicit test injection only; run.py never enables this route.
        self.handoff_fixture_factory = handoff_fixture_factory
        # 스레드형 서버(ThreadingHTTPServer)에서는 연결을 스레드 간에 공유하지 않는다.
        # 요청마다 연결을 열고 닫아 '다른 스레드에서 만진 연결' 오류와 잠금 혼선을 피한다.
        self.per_request = bool(per_request) if per_request is not None else bool(db_path)
        if self.per_request and not self.db_path:
            raise ValueError("per_request 모드에는 db_path 가 필요합니다")

    @contextlib.contextmanager
    def _review_session(self):
        """요청 하나에 쓸 ReviewRoomService. per_request 면 연결을 열고 닫는다."""
        if not self.per_request:
            if self.review is None:
                raise RuntimeError("review room service is not configured")
            yield self.review
            return
        from . import db as _db  # 순환 import 회피

        conn = _db.connect(self.db_path)
        try:
            registry = (self.registry_factory(conn) if self.registry_factory
                        else Registry(conn))
            yield ReviewRoomService(conn, registry)
        finally:
            conn.close()

    @contextlib.contextmanager
    def _daily_session(self):
        """요청 하나에 쓸 DailyRoomService. per_request 면 연결을 열고 닫는다."""
        if not self.per_request:
            if self.daily is None:
                raise RuntimeError("daily room service is not configured")
            yield self.daily
            return
        from . import db as _db  # 순환 import 회피

        conn = _db.connect(self.db_path)
        try:
            registry = (self.registry_factory(conn) if self.registry_factory
                        else Registry(conn))
            yield DailyRoomService(conn, registry)
        finally:
            conn.close()

    @contextlib.contextmanager
    def _session(self):
        """요청 하나에 쓸 ReceiptsService. per_request 면 연결을 열고 닫는다."""
        if not self.per_request:
            if self.service is None:
                raise RuntimeError("receipts service is not configured")
            yield self.service
            return
        from . import db as _db  # 순환 import 회피

        conn = _db.connect(self.db_path)
        try:
            registry = (self.registry_factory(conn) if self.registry_factory
                        else Registry(conn))
            yield ReceiptsService(conn, registry)
        finally:
            conn.close()

    # ── 디스패치 ──────────────────────────────────────────
    def handle(
        self,
        method: str,
        path: str,
        headers: Optional[Mapping[str, str]] = None,
        body: Any = None,
    ) -> Tuple[int, Dict[str, Any]]:
        method = str(method or "GET").upper()
        split = urlsplit(str(path or "/"))
        target = split.path or "/"
        query = {k: v[-1] for k, v in parse_qs(split.query).items()}
        headers = headers or {}
        try:
            return self._dispatch(method, target, headers, body, query)
        except AuthError as exc:
            return exc.status, exc.payload()
        except ReceiptError as exc:
            return exc.status, {"error": exc.code, "message": str(exc)}
        except ReviewError as exc:
            return exc.status, exc.payload()
        except DailyError as exc:
            return exc.status, exc.payload()
        except Exception as exc:  # 마지막 방어선 — 내부 정보·키를 응답에 싣지 않는다
            return 500, {
                "error": "internal_error",
                "message": "서버 내부 오류(%s)" % exc.__class__.__name__,
            }

    def _dispatch(self, method: str, path: str, headers: Mapping[str, str],
                  body: Any, query: Optional[Mapping[str, str]] = None) -> Tuple[int, Dict[str, Any]]:
        query = query or {}
        if path == "/api/health":
            return self._health(method)
        if path == "/api/v6/handoff-fixture" or path.startswith("/api/v6/handoff-fixture/"):
            return self._handoff_fixture(method, path, headers, body)
        # 일상업무 보고창 (daily) — 대표 지시 #246
        if path == "/api/rooms/daily/messages":
            return self._daily_messages(method, headers, body, query, ROOM_DAILY)
        if path == "/api/rooms/daily/contract":
            return self._daily_contract(method, headers)
        if path == "/api/daily/summary":
            return self._daily_summary(method, headers, body)
        # 보고·검수방 (review) — 기존 영수증 경로보다 구체적인 경로를 먼저 본다
        if path == "/api/rooms/review/messages":
            return self._review_messages(method, headers, body, query, ROOM_REVIEW)
        if path == "/api/messages":
            # 통합 경로: room 이 daily 면 일상업무 보고창, 아니면 review 로 본다.
            return self._messages_dispatch(method, headers, body, query)
        if path in ("/api/rooms/review/contract", "/api/v3/review-contract"):
            return self._review_contract(method, headers)
        if path == "/api/rooms/review/reviews":
            return self._review_verdicts(method, headers, body, query)
        if path == "/api/rooms/review/reports":
            return self._review_reports(method, headers, body, query)
        advance = REVIEW_ADVANCE_RE.match(path)
        if advance:
            return self._review_advance(method, headers, body,
                                        unquote(advance.group("report_id")))
        if path == "/api/org/ranks":
            return self._org_ranks(method, headers)
        if path == "/api/v3/agents":
            return self._agent_list(method, headers)
        access_match = _AGENT_ACCESS_PATH.match(path)
        if access_match:
            return self._agent_access(method, headers, body,
                                      unquote(access_match.group("account_id")))
        match = _MESSAGE_PATH.match(path)
        if match:
            message_id = unquote(match.group("message_id"))
            action = match.group("action")
            if action == "receipts":
                return self._get_receipts(method, message_id, headers)
            if action == "ack":
                return self._post_ack(method, message_id, headers, body)
            return self._post_seen(method, message_id, headers, body)
        if path == "/api/whoami":
            return self._whoami(method, headers)
        if path == "/api/v3/models":
            return self._models(method, headers)
        return 404, {"error": "not_found", "message": "없는 경로입니다: %s" % path}

    def _handoff_fixture(self, method, path, headers, body):
        if self.handoff_fixture_factory is None:
            return 404, {"error": "not_found"}
        caller = self.authenticator.authenticate(headers)
        _require_person(caller, "synthetic handoff")
        # Reject ambiguous role keys, including collision with the legacy key.
        key = self.authenticator._api_key(headers).encode("utf-8")
        matches = sum(hmac.compare_digest(k.encode("utf-8"), key)
                      for k, _ in self.authenticator._pairs)
        legacy = self.authenticator._legacy
        if matches != 1 or (legacy and hmac.compare_digest(legacy.encode("utf-8"), key)):
            return 403, {"error": "ambiguous_credential"}
        payload, error = self._json_body(body)
        if error:
            return error
        if self.per_request:
            from . import db as _db
            conn = _db.connect(self.db_path)
            try:
                return self.handoff_fixture_factory(conn).handle(method, path, caller, payload)
            finally:
                conn.close()
        if self.conn is None:
            return 503, {"error": "fixture_unavailable"}
        return self.handoff_fixture_factory(self.conn).handle(method, path, caller, payload)

    # ── 공개·읽기 ─────────────────────────────────────────
    def _health(self, method: str) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "HEAD"):
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        payload: Dict[str, Any] = {"ok": True, "component": "jhq-v3"}
        if self.settings is not None:
            payload["env"] = self.settings.env
            payload["provider"] = self.settings.provider
        return 200, payload

    def _whoami(self, method: str, headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        if caller.is_person:
            return 200, {"actor": caller.actor, "role": caller.role,
                         "authenticated": True, "credential": caller.credential}
        if caller.role == "legacy":
            # 공용키는 '사람'이 아니다 → 200 owner/agent 를 주지 않는다.
            # (화면은 401 이면 legacy 읽기 전용으로 떨어진다 — PR #16 _resolveIdentity)
            return 401, {
                "error": "legacy_shared_key",
                "role": "legacy",
                "authenticated": False,
                "message": "legacy 공용키는 개인 인증이 아닙니다. 역할 키가 필요합니다.",
            }
        return 401, {
            "error": "unauthorized",
            "authenticated": False,
            "message": "x-api-key 역할 키가 필요합니다.",
        }

    def _models(self, method: str, headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        if caller.role == "anonymous":
            raise NotAuthenticated("모델 카탈로그에는 인증이 필요합니다.")
        return 200, {"models": [entry.as_dict() for entry in MODEL_CATALOG]}

    # ── 일상업무 보고창 (daily) ───────────────────────────
    @staticmethod
    def _room_hint(query: Mapping[str, str], body: Any) -> Optional[str]:
        """통합 `/api/messages` 경로에서 방 이름을 찾는다(쿼리 → 본문 순)."""
        room = query.get("room")
        if room:
            return room
        if isinstance(body, dict):
            return body.get("room")
        if isinstance(body, (bytes, bytearray)):
            try:
                parsed = json.loads(body.decode("utf-8", "replace") or "{}")
            except ValueError:
                return None
            if isinstance(parsed, dict):
                return parsed.get("room")
        return None

    def _messages_dispatch(self, method: str, headers: Mapping[str, str], body: Any,
                           query: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        room = self._room_hint(query, body)
        resolved = str(room or "").strip().lower()
        if resolved in (ROOM_DAILY, "daily-room", "일상", "일상업무", "일상업무보고"):
            return self._daily_messages(method, headers, body, query, resolved)
        return self._review_messages(method, headers, body, query, room)

    def _daily_messages(self, method: str, headers: Mapping[str, str], body: Any,
                        query: Mapping[str, str], room: Optional[str]) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "POST"):
            return 405, {"error": "method_not_allowed", "allow": ["GET", "POST"]}
        caller = self.authenticator.authenticate(headers)
        with self._daily_session() as service:
            if method == "GET":
                return service.list_messages(
                    caller, since=query.get("since"), limit=query.get("limit", 50),
                    room=room, category=query.get("category"), kind=query.get("kind"),
                )
            payload, error = self._json_body(body)
            if error is not None:
                return error
            if not payload.get("idempotency_key"):
                header_key = headers.get("idempotency-key") or headers.get("Idempotency-Key")
                if header_key:
                    payload["idempotency_key"] = str(header_key)
            return service.post_message(caller, payload, room=room)

    def _daily_summary(self, method: str, headers: Mapping[str, str],
                       body: Any) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "POST"):
            return 405, {"error": "method_not_allowed", "allow": ["GET", "POST"]}
        caller = self.authenticator.authenticate(headers)
        with self._daily_session() as service:
            if method == "GET":
                return service.get_summary(caller)
            payload, error = self._json_body(body)
            if error is not None:
                return error
            return service.post_summary(caller, payload)

    def _daily_contract(self, method: str,
                        headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        with self._daily_session() as service:
            service.access_for(caller)  # legacy 읽기 200 · 비활성 계정 403 · 익명 401
            return 200, service.contract_payload()

    # ── 보고·검수방 (review) ──────────────────────────────
    def _review_messages(self, method: str, headers: Mapping[str, str], body: Any,
                         query: Mapping[str, str], room: Optional[str]) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "POST"):
            return 405, {"error": "method_not_allowed", "allow": ["GET", "POST"]}
        caller = self.authenticator.authenticate(headers)
        with self._review_session() as service:
            if method == "GET":
                return service.list_messages(
                    caller, since=query.get("since"), limit=query.get("limit", 50), room=room
                )
            payload, error = self._json_body(body)
            if error is not None:
                return error
            if not payload.get("idempotency_key"):
                header_key = headers.get("idempotency-key") or headers.get("Idempotency-Key")
                if header_key:
                    payload["idempotency_key"] = str(header_key)
            return service.post_message(caller, payload, room=room)

    def _review_contract(self, method: str,
                         headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        if caller.role == "anonymous":
            raise NotAuthenticated("보고·검수 계약에는 인증이 필요합니다.")
        with self._review_session() as service:
            return 200, service.contract_payload()

    def _review_verdicts(self, method: str, headers: Mapping[str, str], body: Any,
                         query: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "POST"):
            return 405, {"error": "method_not_allowed", "allow": ["GET", "POST"]}
        caller = self.authenticator.authenticate(headers)
        with self._review_session() as service:
            if method == "GET":
                return service.list_verdicts(
                    caller, subject=query.get("subject"), report_id=query.get("report_id")
                )
            payload, error = self._json_body(body)
            if error is not None:
                return error
            if not payload.get("idempotency_key"):
                header_key = headers.get("idempotency-key") or headers.get("Idempotency-Key")
                if header_key:
                    payload["idempotency_key"] = str(header_key)
            return service.record_verdict(caller, payload)

    def _review_reports(self, method: str, headers: Mapping[str, str], body: Any,
                        query: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method not in ("GET", "POST"):
            return 405, {"error": "method_not_allowed", "allow": ["GET", "POST"]}
        caller = self.authenticator.authenticate(headers)
        with self._review_session() as service:
            if method == "GET":
                return service.list_reports(caller, limit=query.get("limit", 50))
            payload, error = self._json_body(body)
            if error is not None:
                return error
            return service.create_report(caller, payload)

    def _review_advance(self, method: str, headers: Mapping[str, str], body: Any,
                        report_id: str) -> Tuple[int, Dict[str, Any]]:
        if method != "POST":
            return 405, {"error": "method_not_allowed", "allow": ["POST"]}
        caller = self.authenticator.authenticate(headers)
        payload, error = self._json_body(body)
        if error is not None:
            return error
        with self._review_session() as service:
            return service.advance_report(caller, report_id, payload)

    def _org_ranks(self, method: str,
                   headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        if caller.role == "anonymous":
            raise NotAuthenticated("직급 메타에는 인증이 필요합니다.")
        with self._review_session() as service:
            return 200, service.ranks_payload()

    def _agent_list(self, method: str,
                    headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        if caller.role == "anonymous":
            raise NotAuthenticated("계정 목록에는 인증이 필요합니다.")
        with self._review_session() as service:
            return 200, {"agents": service.list_access()}

    def _agent_access(self, method: str, headers: Mapping[str, str], body: Any,
                      account_id: str) -> Tuple[int, Dict[str, Any]]:
        if method not in ("POST", "PUT"):
            return 405, {"error": "method_not_allowed", "allow": ["POST"]}
        caller = self.authenticator.authenticate(headers)
        payload, error = self._json_body(body)
        if error is not None:
            return error
        with self._review_session() as service:
            return 200, {"agent": service.admin_set_access(caller, account_id, payload)}

    # ── 영수증 ────────────────────────────────────────────
    def _get_receipts(self, method: str, message_id: str,
                      headers: Mapping[str, str]) -> Tuple[int, Dict[str, Any]]:
        if method != "GET":
            return 405, {"error": "method_not_allowed", "allow": ["GET"]}
        caller = self.authenticator.authenticate(headers)
        _require_person(caller, "수신 기록 조회")
        assert caller.actor is not None
        with self._session() as service:
            return service.handle_get_receipts(caller.actor, message_id)

    def _post_ack(self, method: str, message_id: str, headers: Mapping[str, str],
                  body: Any) -> Tuple[int, Dict[str, Any]]:
        if method != "POST":
            return 405, {"error": "method_not_allowed", "allow": ["POST"]}
        caller = self.authenticator.authenticate(headers)
        _require_person(caller, "수신 확인·ACK 기록")
        assert caller.actor is not None
        payload, error = self._json_body(body)
        if error is not None:
            return error
        # 멱등키는 본문(PR #16) 또는 헤더 둘 다 받는다.
        if not payload.get("idempotency_key"):
            header_key = headers.get("Idempotency-Key") or headers.get("idempotency-key")
            if header_key:
                payload["idempotency_key"] = str(header_key)
        with self._session() as service:
            return service.handle_post_ack(caller.actor, message_id, payload)

    def _post_seen(self, method: str, message_id: str, headers: Mapping[str, str],
                   body: Any) -> Tuple[int, Dict[str, Any]]:
        if method != "POST":
            return 405, {"error": "method_not_allowed", "allow": ["POST"]}
        caller = self.authenticator.authenticate(headers)
        _require_person(caller, "열람 증적 기록")
        assert caller.actor is not None
        payload, error = self._json_body(body)
        if error is not None:
            return error
        with self._session() as service:
            receipt = service.mark_seen(
                message_id, caller.actor,
                source=payload.get("source"),
                client_event_id=payload.get("client_event_id"),
            )
        return 200, {"message_id": receipt.message_id, "receipt": receipt.as_dict()}

    # ── 유틸 ──────────────────────────────────────────────
    def _json_body(self, body: Any) -> Tuple[Dict[str, Any], Optional[Tuple[int, Dict[str, Any]]]]:
        if body is None or body == b"":
            return {}, None
        if isinstance(body, dict):
            return dict(body), None
        raw = body.decode("utf-8", "replace") if isinstance(body, (bytes, bytearray)) else str(body)
        try:
            parsed = json.loads(raw) if raw.strip() else {}
        except ValueError:
            return {}, (422, {"error": "invalid_json", "message": "본문이 JSON 이 아닙니다."})
        if not isinstance(parsed, dict):
            return {}, (422, {"error": "invalid_body", "message": "본문은 JSON 객체여야 합니다."})
        return parsed, None


def make_request_handler(api: V3Api):
    """`BaseHTTPRequestHandler` subclass — `ThreadingHTTPServer(("127.0.0.1", port), handler)`."""

    class V3RequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "JH-HQ-V3/0.3"
        sys_version = ""

        # 접근 로그에 경로·키가 남지 않게 한다.
        def log_message(self, fmt: str, *args: Any) -> None:  # noqa: D401
            return

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self._cors_headers()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header(
                "Access-Control-Allow-Headers", "x-api-key, content-type, idempotency-key"
            )
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            self._serve("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._serve("POST")

        def _serve(self, method: str) -> None:
            headers = {k.lower(): v for k, v in self.headers.items()}
            try:
                length = int(headers.get("content-length") or 0)
            except ValueError:
                length = 0
            if length > api.max_body_bytes:
                # 본문을 읽지 않고 응답하므로 keep-alive 연결을 재사용하면 다음 요청 파싱이 깨진다.
                # (GPT #291 재확인: 413 뒤 연결 종료 처리) — 연결을 닫고 정상 응답을 보낸다.
                self.close_connection = True
                self._send(413, {"error": "body_too_large", "message": "본문이 너무 큽니다."},
                           close=True)
                return
            body = self.rfile.read(length) if length > 0 else b""
            # 쿼리(since·limit·room)를 버리지 않도록 전체 경로를 넘긴다(handle 이 path/query 로 나눈다).
            status, payload = api.handle(method, self.path, headers, body)
            self._send(status, payload)

        def _cors_headers(self) -> None:
            origin = self.headers.get("Origin") or ""
            if origin and origin in api.allow_origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")

        def _send(self, status: int, payload: Dict[str, Any], close: bool = False) -> None:
            raw = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
            self.send_response(int(status))
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            if close:
                # 본문을 읽지 않고 응답한 경우(413) 프록시·클라이언트가 keep-alive 로 오판하지 않게 명시한다.
                self.send_header("Connection", "close")
            self._cors_headers()
            self.end_headers()
            self.wfile.write(raw)

    return V3RequestHandler


class V3HTTPServer(ThreadingHTTPServer):
    """리슨 backlog 를 넓힌 스레드형 서버.

    `ThreadingHTTPServer` 의 기본 `request_queue_size` 는 5 다. 운영은 Caddy 같은 역프록시
    뒤에서 동시 연결을 받으므로, 순간적으로 몰리는 요청이 backlog 에서 거절되지 않도록
    128 로 넓힌다(피클2 #229 독립 QA 의 Minor 1).
    """

    request_queue_size = 128
    daemon_threads = True


def serve(api: V3Api, host: Optional[str] = None, port: Optional[int] = None) -> V3HTTPServer:
    """실제 서버 객체를 만들어 돌려준다(호출자가 `serve_forever()`/`shutdown()`).

    기본 바인딩은 `JHQ_V3_API_HOST`/`JHQ_V3_API_PORT`(127.0.0.1:8789) 이며, 이 프로세스는
    운영 `:8787`/`:8788` 과 DB 를 공유하지 않는다.
    """
    settings = api.settings or config.get_settings()
    settings.assert_startable()
    # port=0(임의 포트)도 그대로 전단한다 — 테스트·로컬 실행이 고정 포트를 점유하지 않게.
    bind_port = int(settings.api_port if port is None else port)
    server = V3HTTPServer(
        (host or settings.api_host, bind_port),
        make_request_handler(api),
    )
    server.daemon_threads = True
    return server
