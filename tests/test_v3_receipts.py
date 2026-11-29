"""JH-HQ V3.0 — V3-07 메시지 수신·열람·ACK 영속 기록 테스트."""
from __future__ import annotations

import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import db  # noqa: E402
from v3.receipts import (  # noqa: E402
    InvalidTransition,
    MessageNotFound,
    ReceiptConflict,
    ReceiptForbidden,
    ReceiptValidation,
    ReceiptsService,
    default_room_acl,
)
from v3.registry import Registry  # noqa: E402


class ReceiptsCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-receipts-test-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.registry.seed_roster()
        self.svc = ReceiptsService(self.conn, self.registry)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    def message(self, mid="msg-1", room="lounge", sender="pickle1",
                recipients=("pickle2",), digest=None):
        return self.svc.sync_message(mid, room, sender, recipients, text_digest=digest)


class ReceiptFlowTests(ReceiptsCase):
    def test_poll_records_delivery_but_not_seen(self):
        self.message()
        polled = self.svc.poll_messages("pickle2", "lounge")
        self.assertEqual(len(polled), 1)
        self.assertEqual(polled[0]["receipt_state"], "delivered")
        receipt = self.svc.get_receipt("msg-1", "pickle2")
        self.assertIsNotNone(receipt.delivered_at)
        self.assertIsNone(receipt.seen_at)  # 폴링은 열람이 아니다

        self.svc.poll_messages("pickle2", "lounge")
        again = self.svc.get_receipt("msg-1", "pickle2")
        self.assertEqual(again.delivered_at, receipt.delivered_at)  # 멱등
        self.assertIsNone(again.seen_at)

    def test_seen_requires_render_or_model_input_evidence(self):
        self.message()
        for bad_source in ("polling", "poll", "heartbeat", "list_fetch", "background_sync"):
            with self.assertRaises(ReceiptValidation):
                self.svc.mark_seen("msg-1", "pickle2", bad_source, "evt-1")
        with self.assertRaises(ReceiptValidation):
            self.svc.mark_seen("msg-1", "pickle2", "screen_render", "")
        self.assertIsNone(self.svc.get_receipt("msg-1", "pickle2").seen_at)

        receipt = self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-1")
        self.assertEqual(receipt.state, "seen")
        self.assertEqual(receipt.seen_source, "screen_render")
        self.assertIsNotNone(receipt.delivered_at)  # 열람은 전달을 함의한다

    def test_model_input_is_valid_seen_evidence(self):
        self.message()
        receipt = self.svc.mark_seen("msg-1", "pickle2", "model_input", "turn-9")
        self.assertEqual(receipt.state, "seen")

    def test_ack_records_delivery_but_not_seen(self):
        self.message()
        result = self.svc.acknowledge("msg-1", "pickle2")
        self.assertEqual(result["action"], "ack")
        self.assertEqual(result["receipt"]["state"], "acked")
        self.assertIsNotNone(result["receipt"]["acked_at"])
        self.assertIsNotNone(result["receipt"]["delivered_at"])
        self.assertIsNone(result["receipt"]["seen_at"])

    def test_work_accept_reject_complete_transitions(self):
        self.message(recipients=("pickle2", "claude"))
        accepted = self.svc.acknowledge("msg-1", "pickle2", action="accept")
        self.assertEqual(accepted["receipt"]["state"], "accepted")
        # 완료는 수락 뒤에만
        with self.assertRaises(InvalidTransition):
            self.svc.acknowledge("msg-1", "claude", action="complete")
        rejected = self.svc.acknowledge("msg-1", "claude", action="reject", note="일정 충돌")
        self.assertEqual(rejected["receipt"]["state"], "rejected")
        self.assertEqual(rejected["receipt"]["note"], "일정 충돌")
        done = self.svc.acknowledge("msg-1", "pickle2", action="complete")
        self.assertEqual(done["receipt"]["state"], "completed")
        # 완료는 종착 — 이후 변경 금지
        with self.assertRaises(InvalidTransition):
            self.svc.acknowledge("msg-1", "pickle2", action="accept")

    def test_accept_then_reject_before_complete_is_allowed(self):
        self.message()
        self.svc.acknowledge("msg-1", "pickle2", action="accept")
        result = self.svc.acknowledge("msg-1", "pickle2", action="reject", note="재검토")
        self.assertEqual(result["receipt"]["state"], "rejected")


class ReceiptPermissionTests(ReceiptsCase):
    def test_only_recipient_can_ack(self):
        self.message(recipients=("pickle2",))
        with self.assertRaises(ReceiptForbidden):
            self.svc.acknowledge("msg-1", "pickle1")  # 발신자
        with self.assertRaises(ReceiptForbidden):
            self.svc.acknowledge("msg-1", "jihun")  # 대표라도 대신 ACK 불가
        with self.assertRaises(ReceiptForbidden):
            self.svc.acknowledge("msg-1", "gemini")  # 같은 방이지만 수신자 아님

    def test_identity_spoof_in_body_is_rejected(self):
        self.message()
        status, payload = self.svc.handle_post_ack("pickle2", "msg-1", {"actor": "pickle1"})
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "forbidden")
        status, payload = self.svc.handle_post_ack("pickle2", "msg-1", {"recipient": "claude"})
        self.assertEqual(status, 403)
        status, payload = self.svc.handle_post_ack("pickle2", "msg-1", {"action": "ack"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["actor"], "pickle2")

    def test_room_acl_blocks_non_members(self):
        self.message("msg-dm", room="dm:pickle2:claude", sender="pickle2",
                     recipients=("claude",))
        with self.assertRaises(ReceiptForbidden):
            self.svc.poll_messages("gemini", "dm:pickle2:claude")
        with self.assertRaises(ReceiptForbidden):
            self.svc.acknowledge("msg-dm", "gemini")
        self.assertEqual(len(self.svc.poll_messages("claude", "dm:pickle2:claude")), 1)

    def test_receipts_view_restricted_to_sender_recipient_or_owner(self):
        self.message(recipients=("pickle2", "claude"))
        view = self.svc.receipts_for("msg-1", "pickle1")  # 발신자
        self.assertEqual(view["message_id"], "msg-1")
        self.svc.receipts_for("msg-1", "pickle2")  # 수신자
        self.svc.receipts_for("msg-1", "jihun")  # 대표
        with self.assertRaises(ReceiptForbidden):
            self.svc.receipts_for("msg-1", "gemini")

    def test_unknown_message_and_empty_recipients(self):
        with self.assertRaises(MessageNotFound):
            self.svc.receipts_for("msg-none", "pickle1")
        with self.assertRaises(ReceiptValidation):
            self.svc.sync_message("msg-x", "lounge", "pickle1", [])
        with self.assertRaises(ReceiptValidation):
            self.svc.sync_message("msg-y", "lounge", "pickle1", ["pickle1"])


class ReceiptStatusTests(ReceiptsCase):
    def test_receipts_list_states_and_non_respondents(self):
        self.message(recipients=("pickle2", "claude", "gemini"))
        self.svc.poll_messages("pickle2", "lounge")
        self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-1")
        self.svc.acknowledge("msg-1", "pickle2", action="accept")
        self.svc.poll_messages("claude", "lounge")

        view = self.svc.receipts_for("msg-1", "pickle1")
        states = {r["recipient"]: r["state"] for r in view["receipts"]}
        self.assertEqual(states["pickle2"], "accepted")
        self.assertEqual(states["claude"], "delivered")
        self.assertEqual(states["gemini"], "pending")
        self.assertEqual(sorted(view["non_respondents"]), ["claude", "gemini"])
        self.assertEqual(sorted(view["unseen"]), ["claude", "gemini"])

    def test_ack_idempotency_replays_same_result(self):
        self.message()
        first = self.svc.acknowledge("msg-1", "pickle2", action="accept", idempotency_key="k1")
        self.assertFalse(first["idempotent"])
        second = self.svc.acknowledge("msg-1", "pickle2", action="accept", idempotency_key="k1")
        self.assertTrue(second["idempotent"])
        self.assertEqual(second["receipt"]["acked_at"], first["receipt"]["acked_at"])
        with self.assertRaises(ReceiptConflict):
            self.svc.acknowledge("msg-1", "pickle2", action="complete", idempotency_key="k1")

    def test_idempotency_key_is_scoped_to_actor(self):
        self.message(recipients=("pickle2", "claude"))
        self.svc.acknowledge("msg-1", "pickle2", idempotency_key="shared-key")
        with self.assertRaises(ReceiptConflict):
            self.svc.acknowledge("msg-1", "claude", idempotency_key="shared-key")

    def test_http_ack_status_codes(self):
        self.message()
        status, payload = self.svc.handle_post_ack("pickle2", "msg-1",
                                                   {"action": "bogus"})
        self.assertEqual(status, 422)
        status, payload = self.svc.handle_post_ack("pickle2", "msg-missing", {})
        self.assertEqual(status, 404)
        status, payload = self.svc.handle_get_receipts("pickle2", "msg-1")
        self.assertEqual(status, 200)
        self.assertEqual(payload["receipts"][0]["recipient"], "pickle2")


class ReceiptPersistenceTests(ReceiptsCase):
    def test_receipts_survive_restart(self):
        self.message()
        self.svc.poll_messages("pickle2", "lounge")
        self.svc.mark_seen("msg-1", "pickle2", "model_input", "turn-1")
        self.svc.acknowledge("msg-1", "pickle2", action="accept", idempotency_key="persist-1")

        # 프로세스 재시작을 흉내: 연결을 닫고 같은 파일로 다시 연다
        self.conn.close()
        self.conn = db.connect(self.db_path)
        reopened = ReceiptsService(self.conn, Registry(self.conn))
        view = reopened.receipts_for("msg-1", "pickle1")
        receipt = view["receipts"][0]
        self.assertEqual(receipt["state"], "accepted")
        self.assertIsNotNone(receipt["seen_at"])
        self.assertIsNotNone(receipt["acked_at"])

        replay = reopened.acknowledge("msg-1", "pickle2", action="accept",
                                      idempotency_key="persist-1")
        self.assertTrue(replay["idempotent"])
        self.assertEqual(replay["receipt"]["acked_at"], receipt["acked_at"])

    def test_message_text_is_not_stored(self):
        digest = "a" * 64
        self.message(digest=digest)
        record = self.svc.require_message("msg-1")
        self.assertEqual(record.text_digest, digest)
        row = self.conn.execute("SELECT * FROM messages WHERE message_id='msg-1'").fetchone()
        self.assertNotIn("text", row.keys())
        self.assertNotIn("body", row.keys())


class ReceiptConcurrencyTests(ReceiptsCase):
    """F-04: 같은 idempotency_key 로 동시에 ACK 해도 500 없이 한 번만 기록된다."""

    THREADS = 12

    def _run_parallel(self, run):
        barrier = threading.Barrier(self.THREADS)

        def attempt(_):
            conn = db.connect(self.db_path)
            try:
                svc = ReceiptsService(conn, Registry(conn))
                barrier.wait(timeout=20)
                return run(svc)
            finally:
                conn.close()

        with ThreadPoolExecutor(max_workers=self.THREADS) as pool:
            return list(pool.map(attempt, range(self.THREADS)))

    def test_twelve_threads_same_key_single_write_and_same_result(self):
        self.message()
        results = self._run_parallel(
            lambda svc: svc.acknowledge("msg-1", "pickle2", action="accept",
                                        idempotency_key="race-key")
        )
        self.assertEqual(len(results), self.THREADS)
        stamps = {r["receipt"]["acked_at"] for r in results}
        self.assertEqual(len(stamps), 1)  # 모두 같은 시각의 한 건을 본다
        self.assertEqual(sum(1 for r in results if not r["idempotent"]), 1)

        rows = self.conn.execute(
            "SELECT COUNT(*) AS n FROM receipt_idempotency"
        ).fetchone()["n"]
        self.assertEqual(rows, 1)
        receipt = self.svc.get_receipt("msg-1", "pickle2")
        self.assertEqual(receipt.state, "accepted")
        self.assertIn(receipt.acked_at, stamps)

    def test_twelve_threads_http_ack_all_return_200(self):
        self.message()
        results = self._run_parallel(
            lambda svc: svc.handle_post_ack(
                "pickle2", "msg-1", {"action": "ack", "idempotency_key": "http-race"}
            )
        )
        codes = [status for status, _ in results]
        self.assertEqual(set(codes), {200})
        self.assertEqual(len(self.svc.receipts_for("msg-1", "pickle1")["receipts"]), 1)
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM receipt_idempotency").fetchone()["n"],
            1,
        )

    def test_concurrent_ack_without_key_still_single_row(self):
        self.message()
        results = self._run_parallel(
            lambda svc: svc.acknowledge("msg-1", "pickle2", action="ack")
        )
        self.assertEqual({r["action"] for r in results}, {"ack"})
        receipt = self.svc.get_receipt("msg-1", "pickle2")
        self.assertEqual(receipt.state, "acked")


class ReceiptEvidenceTests(ReceiptsCase):
    """F-08: client_event_id 중복·재사용 처리."""

    def test_duplicate_client_event_id_is_recorded_once(self):
        self.message()
        first = self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-dup")
        called = self.adapter_seen_events()
        second = self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-dup")
        self.assertEqual(second.seen_at, first.seen_at)
        self.assertEqual(self.adapter_seen_events(), called)  # 감사로그 중복 없음
        self.assertEqual(called, 1)
        rows = self.conn.execute(
            "SELECT COUNT(*) AS n FROM receipt_client_events"
        ).fetchone()["n"]
        self.assertEqual(rows, 1)

    def test_client_event_id_cannot_be_reused_for_another_message(self):
        self.message("msg-1")
        self.message("msg-2")
        self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-shared")
        with self.assertRaises(ReceiptConflict):
            self.svc.mark_seen("msg-2", "pickle2", "screen_render", "evt-shared")
        self.assertIsNone(self.svc.get_receipt("msg-2", "pickle2").seen_at)

    def test_client_event_id_rejects_empty_and_absurd_length(self):
        self.message()
        with self.assertRaises(ReceiptValidation):
            self.svc.mark_seen("msg-1", "pickle2", "model_input", "   ")
        with self.assertRaises(ReceiptValidation):
            self.svc.mark_seen("msg-1", "pickle2", "model_input", "e" * 201)

    def test_concurrent_same_event_id_writes_one_record(self):
        self.message()
        threads = 6
        barrier = threading.Barrier(threads)

        def attempt(_):
            conn = db.connect(self.db_path)
            try:
                svc = ReceiptsService(conn, Registry(conn))
                barrier.wait(timeout=20)
                return svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-race").seen_at
            finally:
                conn.close()

        with ThreadPoolExecutor(max_workers=threads) as pool:
            stamps = list(pool.map(attempt, range(threads)))
        self.assertEqual(len(set(stamps)), 1)
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM receipt_client_events").fetchone()["n"],
            1,
        )
        self.assertEqual(self.adapter_seen_events(), 1)

    def adapter_seen_events(self):
        return sum(1 for e in db.events_since(self.conn) if e["type"] == "receipt.seen")


class RoomAclTests(ReceiptsCase):
    """F-10: `dm:` 방 주소는 정확히 두 사람만 인정한다."""

    def test_dm_room_requires_exactly_two_distinct_people(self):
        self.assertTrue(default_room_acl(self.registry, "pickle2", "dm:pickle2:claude"))
        self.assertTrue(default_room_acl(self.registry, "claude", "dm:pickle2:claude"))
        for bad in (
            "dm:pickle2",            # 한 명
            "dm:",
            "dm::pickle2",           # 빈 이름
            "dm:pickle2:",
            "dm:pickle2:pickle2",    # 같은 사람 둘
            "dm:pickle2:claude:gemini",  # 세 명
            "dm:pickle2:claude:",
            "dmx:pickle2:claude",
            "dm: pickle2 :claude",   # 앞뒤 공백만으로는 통과하지 않는다(정규화 후 비교)
        ):
            self.assertFalse(default_room_acl(self.registry, "pickle2", bad), bad)

    def test_malformed_dm_room_is_closed_to_polling(self):
        self.svc.sync_message("msg-dm3", "dm:pickle2:claude:gemini", "pickle2",
                              ("claude",))
        with self.assertRaises(ReceiptForbidden):
            self.svc.poll_messages("claude", "dm:pickle2:claude:gemini")


class Pr16ContractTests(ReceiptsCase):
    """GPT PR #16(`f3b3f0b`) `js/receipts-ui-v3.js` 계약을 1:1 로 옮겨 검증한다.

    프론트가 던지는 예외 조건(형식 불일치)을 그대로 재현해, 우리 응답이
    `normalizeRows()` 를 통과하는지 확인한다. UI 파일은 건드리지 않는다.
    """

    PR16_LABELS = {
        "pending": "미확인", "delivered": "수신", "seen": "열람",
        "acked": "내용 확인", "accepted": "업무 수락", "rejected": "수행 불가",
        "completed": "업무 완료 회신",
    }

    @staticmethod
    def _stamp(value):
        """`typeof x==='string' && Number.isFinite(Date.parse(x)) ? x : null`"""
        if not isinstance(value, str):
            return None
        try:
            db_utc = value.replace("Z", "+00:00")
            from datetime import datetime
            datetime.fromisoformat(db_utc)
            return value
        except ValueError:
            return None

    def normalize_rows(self, message_id, payload):
        """PR #16 normalizeRows() 재현 — 조건이 다르면 Error 를 던진다."""
        if not payload or str(payload.get("message_id")) != str(message_id):
            raise ValueError("invalid receipt response")
        if not isinstance(payload.get("recipients"), list) or not isinstance(
            payload.get("receipts"), list
        ):
            raise ValueError("invalid receipt response")
        recipients = payload["recipients"]
        if len(set(recipients)) != len(recipients) or any(
            not isinstance(x, str) or not x for x in recipients
        ):
            raise ValueError("invalid recipients")
        allowed = set(recipients)
        rows = {}
        for row in payload["receipts"]:
            if (not row or row.get("recipient") not in allowed
                    or row.get("recipient") in rows):
                raise ValueError("invalid receipt row")
            rows[row["recipient"]] = row
        out = []
        for rid in recipients:
            row = rows.get(rid)
            if row is None:
                out.append({"recipient": rid, "state": "unknown", "confirmed": False,
                            "at": None, "note": ""})
                continue
            ack = self._stamp(row.get("acked_at"))
            work = self._stamp(row.get("work_updated_at"))
            seen = self._stamp(row.get("seen_at"))
            delivered = self._stamp(row.get("delivered_at"))
            valid_work = bool(work and ack and row.get("work_status") in
                              ("accepted", "rejected", "completed"))
            state = (row["work_status"] if valid_work else "acked" if ack
                     else "seen" if seen else "delivered" if delivered else "pending")
            out.append({"recipient": rid, "state": state,
                        "label": self.PR16_LABELS[state], "confirmed": bool(ack),
                        "at": work if valid_work else (ack or seen or delivered),
                        "note": row.get("note") if isinstance(row.get("note"), str) else ""})
        return out

    def test_get_receipts_payload_passes_pr16_normalizer(self):
        self.message(recipients=("pickle2", "claude"))
        self.svc.poll_messages("pickle2", "lounge")
        self.svc.mark_seen("msg-1", "pickle2", "screen_render", "evt-pr16")
        self.svc.acknowledge("msg-1", "pickle2", action="accept")
        status, payload = self.svc.handle_get_receipts("pickle1", "msg-1")
        self.assertEqual(status, 200)
        rows = self.normalize_rows("msg-1", payload)
        state = {r["recipient"]: r["state"] for r in rows}
        self.assertEqual(state["pickle2"], "accepted")
        self.assertEqual(state["claude"], "pending")
        self.assertEqual([r["confirmed"] for r in rows if r["recipient"] == "pickle2"], [True])
        self.assertEqual([r["confirmed"] for r in rows if r["recipient"] == "claude"], [False])

    def test_every_state_we_emit_has_a_pr16_label(self):
        self.message(recipients=("pickle2", "claude", "gemini"))
        self.svc.acknowledge("msg-1", "claude", action="reject", note="일정 충돌")
        self.svc.poll_messages("gemini", "lounge")
        status, payload = self.svc.handle_get_receipts("pickle1", "msg-1")
        self.assertEqual(status, 200)
        for row in self.normalize_rows("msg-1", payload):
            self.assertIn(row["state"], self.PR16_LABELS)

    def test_pr16_ack_bodies_are_accepted_verbatim(self):
        self.message()
        # receipts-ui-v3.js 가 보내는 본문 그대로(note 는 reject 일 때만 채운다)
        for action in ("ack", "accept"):
            body = {
                "action": action,
                "idempotency_key": "v3-msg-1-pickle2-%s" % action,
                "note": None,
            }
            status, payload = self.svc.handle_post_ack("pickle2", "msg-1", body)
            self.assertEqual(status, 200, action)
            self.assertEqual(payload["receipt"]["acked_at"] is not None, True)
        self.assertEqual(payload["receipt"]["state"], "accepted")
        # UI 가 하는 재조회 검증(accept → state==='accepted')
        _, fresh = self.svc.handle_get_receipts("pickle2", "msg-1")
        own = [r for r in self.normalize_rows("msg-1", fresh) if r["recipient"] == "pickle2"][0]
        self.assertTrue(own["confirmed"])
        self.assertEqual(own["state"], "accepted")

    def test_payload_has_no_extra_shape_the_ui_cannot_handle(self):
        """UI 는 모듈 키만 읽는다 — 추가 키가 있어도 깨지지 않는다."""
        self.message(recipients=("pickle2",))
        status, payload = self.svc.handle_get_receipts("pickle1", "msg-1")
        self.assertEqual(status, 200)
        self.assertEqual(
            set(payload) >= {"message_id", "room", "sender", "created_at",
                             "recipients", "receipts", "non_respondents", "unseen"},
            True,
        )
        self.assertIsInstance(payload["recipients"], list)
        self.assertIsInstance(payload["receipts"], list)
        for row in payload["receipts"]:
            for key in ("acked_at", "seen_at", "delivered_at", "work_status",
                        "work_updated_at", "note", "recipient"):
                self.assertIn(key, row)


if __name__ == "__main__":
    unittest.main(verbosity=2)
