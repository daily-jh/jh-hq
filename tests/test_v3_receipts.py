"""JH-HQ V3.0 — V3-07 메시지 수신·열람·ACK 영속 기록 테스트."""
from __future__ import annotations

import sys
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
