"""JH-HQ V3.0 — V3-07 메시지 수신·열람·ACK 영속 기록.

메시지 하나에 대해 **수신자별로** 다음을 SQLite에 남긴다.

    delivered_at    전달 성공(폴링이 메시지를 실제로 내려준 시점)
    seen_at         열람 — 실제 화면 표시 또는 모델 입력 증적이 있을 때만
    acked_at        명시 ACK
    work_status     accepted / rejected / completed (업무 수락·거절·완료)
    note            거절 사유 등

절대 규칙
    · 폴링·heartbeat·목록 조회는 `delivered` 까지만 남긴다. **절대 `seen` 을 쓰지 않는다.**
      `mark_seen()` 은 `screen_render`/`model_input` 증적과 client_event_id 없이는 거부한다.
    · ACK 의 행위자는 **서버가 인증한 actor** 다. 요청 본문의 `actor`/`sender`/`recipient` 가
      인증값과 다르면 403(발신자·수신자 위조 차단).
    · 수신자만 ACK 할 수 있다. 발신자·대표라도 다른 사람의 ACK 을 대신 남길 수 없다.
    · 결재 승인/반려는 기존 `reports` decision(대표 전용)을 그대로 쓰며 이 모듈이 대체하지 않는다.
      `completed` 는 업무 완료 표시일 뿐 결재가 아니다.

HTTP 초안
    GET  /api/messages/{id}/receipts   → `handle_get_receipts(actor, message_id)`
    POST /api/messages/{id}/ack        → `handle_post_ack(actor, message_id, body)`
    두 함수 모두 `(status_code, payload)` 를 돌려주며, 실제 라우팅은 후속 PR에서 연결한다.
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional

from . import db

ACTIONS = ("ack", "accept", "reject", "complete")
SEEN_SOURCES = ("screen_render", "model_input")
# 폴링·heartbeat 류는 열람 증적으로 인정하지 않는다(명시적으로 거부).
_SEEN_REJECT_HINTS = ("poll", "heartbeat", "fetch", "list", "sync", "prefetch", "background")

_MESSAGE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$")

MAX_TEXT_DIGEST = 128


class ReceiptError(Exception):
    code = "receipt_error"
    status = 400

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class MessageNotFound(ReceiptError):
    code = "message_not_found"
    status = 404


class ReceiptForbidden(ReceiptError):
    code = "forbidden"
    status = 403


class ReceiptValidation(ReceiptError):
    code = "invalid_request"
    status = 422


class ReceiptConflict(ReceiptError):
    code = "conflict"
    status = 409


class InvalidTransition(ReceiptConflict):
    code = "invalid_transition"


@dataclass(frozen=True)
class MessageRecord:
    message_id: str
    room: str
    sender: str
    recipients: tuple
    created_at: str
    text_digest: Optional[str]


@dataclass(frozen=True)
class Receipt:
    message_id: str
    recipient: str
    delivered_at: Optional[str]
    seen_at: Optional[str]
    seen_source: Optional[str]
    acked_at: Optional[str]
    work_status: Optional[str]
    work_updated_at: Optional[str]
    note: Optional[str]
    updated_at: str

    @property
    def state(self) -> str:
        if self.work_status:
            return self.work_status
        if self.acked_at:
            return "acked"
        if self.seen_at:
            return "seen"
        if self.delivered_at:
            return "delivered"
        return "pending"

    def as_dict(self) -> Dict[str, Any]:
        return {
            "recipient": self.recipient,
            "state": self.state,
            "delivered_at": self.delivered_at,
            "seen_at": self.seen_at,
            "seen_source": self.seen_source,
            "acked_at": self.acked_at,
            "work_status": self.work_status,
            "work_updated_at": self.work_updated_at,
            "note": self.note,
            "updated_at": self.updated_at,
        }


def _row_to_receipt(row: sqlite3.Row) -> Receipt:
    return Receipt(
        message_id=row["message_id"], recipient=row["recipient"],
        delivered_at=row["delivered_at"], seen_at=row["seen_at"],
        seen_source=row["seen_source"], acked_at=row["acked_at"],
        work_status=row["work_status"], work_updated_at=row["work_updated_at"],
        note=row["note"], updated_at=row["updated_at"],
    )


def _pack(result: Dict[str, Any]) -> str:
    raw = json.dumps(result, ensure_ascii=False, sort_keys=True, default=str)
    if len(raw.encode("utf-8")) <= 16_000:
        return raw
    return json.dumps(
        {"truncated": True, "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest()},
        ensure_ascii=False, sort_keys=True,
    )


def default_room_address(room: str) -> Optional[tuple]:
    """`dm:<a>:<b>` 주소를 엄격히 해석한다. 형식이 어긋나면 None.

    F-10: `dm:` 뒤에 사람이 정확히 둘, 비어 있지 않고 서로 달라야 한다.
    `dm:a`, `dm:a:b:c:`, `dm::b`, `dm:a:a` 같은 문자열은 어떤 사람의 방도 아니다.
    """
    room = str(room or "")
    if not room.startswith("dm:"):
        return None
    parts = room.split(":")
    if len(parts) != 3:
        return None
    first, second = parts[1], parts[2]
    if not first or not second or first == second:
        return None
    return first, second


def default_room_acl(registry: Any, actor: str, room: str) -> bool:
    """기본 방 ACL. 모르는 방은 닫힌 기본값(False)이다.

    · `lounge`: 전체 계정 + 대표
    · `ceo`: 대표만
    · `dm:<a>:<b>`: 두 사람만(형식이 엄격히 맞을 때만)
    · 그 외: 거부
    """
    room = str(room or "")
    if room == "ceo":
        return actor == "jihun"
    if room == "lounge":
        if actor == "jihun":
            return True
        if registry is None:
            return False
        return any(r["account_id"] == actor for r in registry.list_roles())
    pair = default_room_address(room)
    if pair is not None:
        return str(actor) in pair
    return False


class ReceiptsService:
    def __init__(
        self,
        conn: sqlite3.Connection,
        registry: Any = None,
        room_acl: Optional[Callable[[str, str], bool]] = None,
    ):
        self.conn = conn
        self.registry = registry
        self.room_acl = room_acl or (lambda actor, room: default_room_acl(registry, actor, room))

    # ── 메시지 등록·조회 ────────────────────────────────────
    def sync_message(
        self,
        message_id: str,
        room: str,
        sender: str,
        recipients: Iterable[str],
        text_digest: Optional[str] = None,
        now: Optional[float] = None,
    ) -> MessageRecord:
        """메시지 메타데이터를 기록하고 수신자별 영수증 행을 만든다(멱등).

        원문은 저장하지 않는다. 필요하면 `text_digest`(sha256 등)만 남긴다.
        """
        message_id = str(message_id or "").strip()
        room = str(room or "").strip()
        sender = str(sender or "").strip()
        if not _MESSAGE_ID_RE.match(message_id):
            raise ReceiptValidation("invalid message_id")
        if not room or len(room) > 80:
            raise ReceiptValidation("room is required")
        if not sender or len(sender) > 80:
            raise ReceiptValidation("sender is required")
        people = sorted({str(r).strip() for r in recipients if str(r).strip()})
        if not people:
            raise ReceiptValidation("at least one recipient is required")
        if sender in people:
            raise ReceiptValidation("sender cannot be a recipient of the same message")
        created = db.utc_iso(now)
        with db.transaction(self.conn):
            row = self.conn.execute(
                "SELECT * FROM messages WHERE message_id=?", (message_id,)
            ).fetchone()
            if row is None:
                self.conn.execute(
                    "INSERT INTO messages(message_id, room, sender, recipients_json, "
                    "text_digest, created_at) VALUES (?,?,?,?,?,?)",
                    (
                        message_id, room, sender,
                        json.dumps(people, ensure_ascii=False),
                        (str(text_digest)[:MAX_TEXT_DIGEST] if text_digest else None),
                        created,
                    ),
                )
            else:
                if row["room"] != room or row["sender"] != sender:
                    raise ReceiptConflict(
                        "message already registered with different room/sender",
                        message_id=message_id,
                    )
                existing = set(json.loads(row["recipients_json"] or "[]"))
                people = sorted(existing | set(people))
                self.conn.execute(
                    "UPDATE messages SET recipients_json=? WHERE message_id=?",
                    (json.dumps(people, ensure_ascii=False), message_id),
                )
            for person in people:
                self.conn.execute(
                    "INSERT INTO message_receipts(message_id, recipient, updated_at) "
                    "VALUES (?,?,?) ON CONFLICT(message_id, recipient) DO NOTHING",
                    (message_id, person, created),
                )
            db.log_event(
                self.conn, "message.registered", message_id,
                {"room": room, "sender": sender, "recipients": people}, actor="receipts",
            )
        record = self.require_message(message_id)
        return record

    def require_message(self, message_id: str) -> MessageRecord:
        row = self.conn.execute(
            "SELECT * FROM messages WHERE message_id=?", (str(message_id),)
        ).fetchone()
        if row is None:
            raise MessageNotFound("unknown message: %s" % message_id, message_id=message_id)
        return MessageRecord(
            message_id=row["message_id"], room=row["room"], sender=row["sender"],
            recipients=tuple(json.loads(row["recipients_json"] or "[]")),
            created_at=row["created_at"], text_digest=row["text_digest"],
        )

    def get_receipt(self, message_id: str, recipient: str) -> Optional[Receipt]:
        row = self.conn.execute(
            "SELECT * FROM message_receipts WHERE message_id=? AND recipient=?",
            (str(message_id), str(recipient)),
        ).fetchone()
        return _row_to_receipt(row) if row else None

    def _require_receipt(self, message: MessageRecord, recipient: str) -> Receipt:
        receipt = self.get_receipt(message.message_id, recipient)
        if receipt is None:
            raise ReceiptForbidden(
                "actor is not a recipient of this message",
                message_id=message.message_id, actor=recipient,
            )
        return receipt

    def _check_room(self, actor: str, room: str) -> None:
        if not self.room_acl(str(actor), str(room)):
            raise ReceiptForbidden(
                "actor has no access to this room", actor=actor, room=room
            )

    # ── 전달(폴링) — seen 을 쓰지 않는다 ─────────────────────
    def poll_messages(
        self,
        actor: str,
        room: str,
        limit: int = 50,
        now: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """방의 메시지를 내려주고 '전달'만 기록한다. 열람(seen)은 기록하지 않는다."""
        actor = str(actor or "").strip()
        self._check_room(actor, room)
        rows = self.conn.execute(
            "SELECT m.* FROM messages m JOIN message_receipts r ON r.message_id=m.message_id "
            "WHERE m.room=? AND r.recipient=? ORDER BY m.created_at, m.message_id LIMIT ?",
            (str(room), actor, max(1, min(200, int(limit)))),
        ).fetchall()
        out: List[Dict[str, Any]] = []
        for row in rows:
            receipt = self.mark_delivered(row["message_id"], actor, now=now)
            out.append({
                "message_id": row["message_id"],
                "room": row["room"],
                "sender": row["sender"],
                "created_at": row["created_at"],
                "text_digest": row["text_digest"],
                "receipt_state": receipt.state,
                "delivered_at": receipt.delivered_at,
                "seen_at": receipt.seen_at,
            })
        return out

    def mark_delivered(
        self, message_id: str, recipient: str, now: Optional[float] = None
    ) -> Receipt:
        message = self.require_message(message_id)
        self._check_room(recipient, message.room)
        receipt = self._require_receipt(message, recipient)
        if receipt.delivered_at:
            return receipt
        stamp = db.utc_iso(now)
        with db.transaction(self.conn):
            self.conn.execute(
                "UPDATE message_receipts SET delivered_at=?, updated_at=? "
                "WHERE message_id=? AND recipient=? AND delivered_at IS NULL",
                (stamp, stamp, message.message_id, recipient),
            )
            db.log_event(
                self.conn, "receipt.delivered", message.message_id,
                {"recipient": recipient}, actor="receipts",
            )
        updated = self.get_receipt(message.message_id, recipient)
        assert updated is not None
        return updated

    # ── 열람(seen) — 실제 표시/모델 입력 증적 필수 ────────────
    def mark_seen(
        self,
        message_id: str,
        recipient: str,
        source: str,
        client_event_id: str,
        now: Optional[float] = None,
    ) -> Receipt:
        message = self.require_message(message_id)
        self._check_room(recipient, message.room)
        receipt = self._require_receipt(message, recipient)
        source = str(source or "").strip()
        if any(hint in source.lower() for hint in _SEEN_REJECT_HINTS) or source not in SEEN_SOURCES:
            raise ReceiptValidation(
                "seen requires screen_render or model_input evidence; polling is not reading",
                source=source,
            )
        event_id = str(client_event_id or "").strip()
        if not event_id:
            raise ReceiptValidation("seen requires a client_event_id")
        if len(event_id) > 200:
            raise ReceiptValidation("client_event_id too long")
        stamp = db.utc_iso(now)
        with db.transaction(self.conn):
            # F-08: 같은 열람 증적(client_event_id)의 재전송은 한 번만 기록한다.
            # 같은 메시지·수신자면 멱등 재생, 다른 메시지·수신자에 재사용되면 위조 증적으로 본다.
            existing = self.conn.execute(
                "SELECT message_id, recipient FROM receipt_client_events WHERE client_event_id=?",
                (event_id,),
            ).fetchone()
            if existing is not None and (
                existing["message_id"], existing["recipient"]
            ) != (message.message_id, recipient):
                raise ReceiptConflict(
                    "client_event_id already used for another message/recipient",
                    client_event_id=event_id,
                )
            if existing is None:
                self.conn.execute(
                    "INSERT INTO receipt_client_events(client_event_id, message_id, recipient, "
                    "source, created_at) VALUES (?,?,?,?,?)",
                    (event_id, message.message_id, recipient, source, stamp),
                )
                cursor = self.conn.execute(
                    "UPDATE message_receipts SET delivered_at=COALESCE(delivered_at, ?), "
                    "seen_at=?, seen_source=?, updated_at=? "
                    "WHERE message_id=? AND recipient=? AND seen_at IS NULL",
                    (stamp, stamp, source, stamp, message.message_id, recipient),
                )
                if cursor.rowcount > 0:  # 실제로 이번 호출이 열람을 기록했을 때만 감사로그
                    db.log_event(
                        self.conn, "receipt.seen", message.message_id,
                        {"recipient": recipient, "source": source,
                         "client_event_id": event_id}, actor="receipts",
                    )
        updated = self.get_receipt(message.message_id, recipient)
        assert updated is not None
        return updated

    # ── 명시 ACK·업무 수락/거절/완료 ─────────────────────────
    def acknowledge(
        self,
        message_id: str,
        actor: str,
        action: str = "ack",
        idempotency_key: Optional[str] = None,
        note: Optional[str] = None,
        now: Optional[float] = None,
    ) -> Dict[str, Any]:
        actor = str(actor or "").strip()
        action = str(action or "ack").strip().lower()
        if action not in ACTIONS:
            raise ReceiptValidation("action must be one of %s" % (ACTIONS,), action=action)
        message = self.require_message(message_id)
        self._check_room(actor, message.room)
        receipt = self._require_receipt(message, actor)

        key = str(idempotency_key or "").strip()
        if len(key) > 200:
            raise ReceiptValidation("idempotency_key too long")
        if key:
            replay = self._replay_idempotent(key, actor, message.message_id, action)
            if replay is not None:
                return replay

        if receipt.state == "completed" and action != "complete":
            raise InvalidTransition(
                "completed receipt cannot be changed", message_id=message.message_id
            )
        if action == "complete" and receipt.work_status != "accepted":
            raise InvalidTransition(
                "work must be accepted before it is completed",
                message_id=message.message_id, work_status=receipt.work_status,
            )

        stamp = db.utc_iso(now)
        work_status = {
            "ack": receipt.work_status,
            "accept": "accepted",
            "reject": "rejected",
            "complete": "completed",
        }[action]
        work_stamp = stamp if action in ("accept", "reject", "complete") else receipt.work_updated_at
        acked = receipt.acked_at or stamp
        note_value = (str(note)[:300] if note else receipt.note)

        try:
            with db.transaction(self.conn):
                if key:
                    # F-04: 쓰기 잠금(BEGIN IMMEDIATE) 안에서 다시 본다. 같은 key 의 동시 요청 중
                    # 먼저 끝난 쪽이 있으면 그 결과를 그대로 재생한다.
                    replay = self._replay_idempotent(key, actor, message.message_id, action)
                    if replay is not None:
                        return replay
                self.conn.execute(
                    "UPDATE message_receipts SET delivered_at=COALESCE(delivered_at, ?), "
                    "acked_at=?, work_status=?, work_updated_at=?, note=?, updated_at=? "
                    "WHERE message_id=? AND recipient=?",
                    (
                        stamp, acked, work_status, work_stamp, note_value, stamp,
                        message.message_id, actor,
                    ),
                )
                db.log_event(
                    self.conn, "receipt.%s" % action, message.message_id,
                    {"actor": actor, "work_status": work_status}, actor="receipts",
                )
                updated = self.get_receipt(message.message_id, actor)
                assert updated is not None
                result = {
                    "message_id": message.message_id,
                    "room": message.room,
                    "actor": actor,
                    "action": action,
                    "receipt": updated.as_dict(),
                    "recorded_at": stamp,
                    "idempotent": False,
                }
                if key:
                    self.conn.execute(
                        "INSERT INTO receipt_idempotency(idem_key, actor, message_id, action, "
                        "result_json, created_at) VALUES (?,?,?,?,?,?)",
                        (key, actor, message.message_id, action, _pack(result), stamp),
                    )
        except sqlite3.IntegrityError:
            # 경합에서 진 쪽: 같은 key 가 이미 들어갔다. 예외(500) 대신 200 idempotent replay.
            replay = self._replay_idempotent(key, actor, message.message_id, action) if key else None
            if replay is None:
                raise
            return replay
        return result

    def _replay_idempotent(
        self, key: str, actor: str, message_id: str, action: str
    ) -> Optional[Dict[str, Any]]:
        """이미 커밋된 같은 요청이면 저장된 결과를 돌려주고, 다른 요청에 쓰인 key 면 충돌."""
        row = self.conn.execute(
            "SELECT * FROM receipt_idempotency WHERE idem_key=?", (str(key),)
        ).fetchone()
        if row is None:
            return None
        if (row["actor"], row["message_id"], row["action"]) == (actor, message_id, action):
            result = json.loads(row["result_json"])
            result["idempotent"] = True
            return result
        raise ReceiptConflict(
            "idempotency key already used for another actor/message/action",
            idem_key=key,
        )

    # ── 조회 ────────────────────────────────────────────────
    def receipts_for(self, message_id: str, actor: str) -> Dict[str, Any]:
        actor = str(actor or "").strip()
        message = self.require_message(message_id)
        self._check_room(actor, message.room)
        if actor != "jihun" and actor != message.sender and actor not in message.recipients:
            raise ReceiptForbidden(
                "only the sender, a recipient, or the representative can read receipts",
                message_id=message.message_id, actor=actor,
            )
        rows = self.conn.execute(
            "SELECT * FROM message_receipts WHERE message_id=? ORDER BY recipient",
            (message.message_id,),
        ).fetchall()
        receipts = [_row_to_receipt(r) for r in rows]
        non_respondents = [
            r.recipient for r in receipts
            if not r.acked_at and r.work_status not in ("accepted", "rejected", "completed")
        ]
        unseen = [r.recipient for r in receipts if not r.seen_at]
        return {
            "message_id": message.message_id,
            "room": message.room,
            "sender": message.sender,
            "created_at": message.created_at,
            "recipients": list(message.recipients),
            "receipts": [r.as_dict() for r in receipts],
            "non_respondents": non_respondents,
            "unseen": unseen,
        }

    # ── HTTP 초안 (후속 PR에서 라우터에 연결) ────────────────
    def handle_get_receipts(self, actor: str, message_id: str) -> tuple:
        try:
            return 200, self.receipts_for(message_id, actor)
        except ReceiptError as exc:
            return exc.status, {"error": exc.code, "message": str(exc)}

    def handle_post_ack(self, actor: str, message_id: str, body: Dict[str, Any]) -> tuple:
        body = dict(body or {})
        try:
            for field in ("actor", "sender", "recipient"):
                if field in body and str(body.get(field)).strip() != str(actor).strip():
                    raise ReceiptForbidden(
                        "identity field does not match the authenticated actor",
                        field=field,
                    )
            action = body.get("action") or "ack"
            result = self.acknowledge(
                message_id, actor, action=action,
                idempotency_key=body.get("idempotency_key"),
                note=body.get("note"),
            )
            return 200, result
        except ReceiptError as exc:
            return exc.status, {"error": exc.code, "message": str(exc)}
