"""JH-HQ V3.0 — HTTP 계층 테스트 (GPT #209 requests 1·2).

핵심 계약
    1) `GET /api/messages/{id}/receipts` / `POST .../ack` 가 GPT PR #16(`f3b3f0b`) 화면이
       그대로 읽는 형식과 같은지(필드·상태 이름·whoami 흐름).
    2) `server/v3/` 가 **실제 HTTP 핸들러**(127.0.0.1 소켓)로 붙고, legacy 공용키로는
       개인별 수락/ACK/열람 증적을 **403** 으로 차단하는지.

네트워크는 loopback(127.0.0.1:0)만 쓰고 외부·유료 호출은 없다.
"""
from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import db  # noqa: E402
from v3.http_api import (  # noqa: E402
    Authenticator,
    V3Api,
    make_request_handler,
)
from v3.receipts import ReceiptsService  # noqa: E402
from v3.registry import GEMINI_VERIFIED_MODEL, Registry  # noqa: E402

OWNER_KEY = "test-owner-key-8f21c0"
P1_KEY = "test-pickle1-key-5b7e13"
P2_KEY = "test-pickle2-key-2d9a44"
GPT_KEY = "test-gpt-key-71cc02"
LEGACY_KEY = "test-legacy-shared-key-0000"

# PR #16 `js/receipts-ui-v3.js` normalizeRows 가 쓰는 상태 이름 그대로.
PR16_LABELS = {"pending", "delivered", "seen", "acked", "accepted", "rejected", "completed"}
PR16_WORK_STATES = {"accepted", "rejected", "completed"}


class HttpCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-http-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        registry = Registry(self.conn)
        registry.seed_roster()
        self.service = ReceiptsService(self.conn, registry)
        self.authenticator = Authenticator(
            role_keys={"jihun": OWNER_KEY, "pickle1": P1_KEY, "pickle2": P2_KEY, "gpt": GPT_KEY},
            legacy_api_key=LEGACY_KEY,
        )
        self.api = V3Api(
            self.conn, registry=registry, service=self.service,
            authenticator=self.authenticator,
            allow_origins=("https://daily-jh.github.io",),
        )
        self.service.sync_message("msg-1", "lounge", "pickle1", ("pickle2", "gemini"))

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    # helpers
    def call(self, method, path, key=None, body=None, extra_headers=None):
        headers = {}
        if key:
            headers["x-api-key"] = key
        headers.update(extra_headers or {})
        raw = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        return self.api.handle(method, path, headers, raw)

    def receipt_row(self, recipient="pickle2"):
        return self.service.get_receipt("msg-1", recipient)


class WhoamiTests(HttpCase):
    def test_role_key_returns_person_identity_for_pr16(self):
        status, payload = self.call("GET", "/api/whoami", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["actor"], "jihun")
        self.assertEqual(payload["role"], "owner")
        status, payload = self.call("GET", "/api/whoami", P2_KEY)
        self.assertEqual(status, 200)
        self.assertEqual((payload["actor"], payload["role"]), ("pickle2", "agent"))

    def test_legacy_shared_key_is_not_a_person(self):
        status, payload = self.call("GET", "/api/whoami", LEGACY_KEY)
        self.assertEqual(status, 401)  # PR #16 은 401 이면 legacy 읽기 전용으로 떨어진다
        self.assertEqual(payload["role"], "legacy")
        self.assertFalse(payload["authenticated"])

    def test_missing_or_unknown_key_is_401(self):
        for key in (None, "unknown-key"):
            status, payload = self.call("GET", "/api/whoami", key)
            self.assertEqual(status, 401, key)
            self.assertEqual(payload["error"], "unauthorized")

    def test_actor_header_cannot_be_spoofed(self):
        status, payload = self.call(
            "GET", "/api/whoami", P2_KEY, extra_headers={"x-jhq-actor": "jihun"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["actor"], "pickle2")  # 헤더가 아니라 키가 신원이다


class ReceiptsReadTests(HttpCase):
    def test_recipient_reads_receipts_in_pr16_shape(self):
        self.service.poll_messages("pickle2", "lounge")
        self.service.acknowledge("msg-1", "pickle2", action="accept")
        status, payload = self.call("GET", "/api/messages/msg-1/receipts", P2_KEY)
        self.assertEqual(status, 200)
        # PR #16 normalizeRows 가 요구하는 키
        self.assertEqual(payload["message_id"], "msg-1")
        self.assertEqual(payload["recipients"], ["gemini", "pickle2"])
        self.assertEqual({r["recipient"] for r in payload["receipts"]}, {"gemini", "pickle2"})
        for row in payload["receipts"]:
            self.assertTrue({"recipient", "acked_at", "seen_at", "delivered_at",
                             "work_status", "work_updated_at", "note"} <= set(row))
            self.assertIn(row["state"], PR16_LABELS)
            self.assertTrue(row["work_status"] is None or row["work_status"] in PR16_WORK_STATES)
        own = [r for r in payload["receipts"] if r["recipient"] == "pickle2"][0]
        self.assertEqual(own["state"], "accepted")
        self.assertIsNotNone(own["acked_at"])

    def test_legacy_shared_key_cannot_read_personal_receipts(self):
        status, payload = self.call("GET", "/api/messages/msg-1/receipts", LEGACY_KEY)
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "legacy_shared_key_forbidden")

    def test_non_recipient_role_key_is_forbidden(self):
        # 수신자(pickle2)·발신자(pickle1)·대표(jihun)는 조회 가능,
        # 같은 방의 제3자(gpt)는 수신자가 아니므로 403 이다.
        for key in (P2_KEY, P1_KEY, OWNER_KEY):
            status, _ = self.call("GET", "/api/messages/msg-1/receipts", key)
            self.assertEqual(status, 200, key)
        status, payload = self.call("GET", "/api/messages/msg-1/receipts", GPT_KEY)
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "forbidden")

    def test_unknown_message_is_404(self):
        status, payload = self.call("GET", "/api/messages/msg-none/receipts", P2_KEY)
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"], "message_not_found")


class AckWriteTests(HttpCase):
    def test_pr16_ack_body_is_accepted_and_read_back(self):
        # PR #16 receipts-ui-v3.js 가 보내는 본문 그대로
        body = {
            "action": "ack",
            "idempotency_key": "v3-msg-1-pickle2-ack",
            "note": None,
        }
        status, payload = self.call("POST", "/api/messages/msg-1/ack", P2_KEY, body)
        self.assertEqual(status, 200)
        self.assertEqual(payload["actor"], "pickle2")
        self.assertIsNotNone(payload["receipt"]["acked_at"])

        # 수락도 같은 방식
        accept = {"action": "accept", "idempotency_key": "v3-msg-1-pickle2-accept"}
        status, payload = self.call("POST", "/api/messages/msg-1/ack", P2_KEY, accept)
        self.assertEqual(status, 200)
        self.assertEqual(payload["receipt"]["state"], "accepted")
        # 같은 키 재전송 → idempotent replay(중복 기록 없음)
        status, again = self.call("POST", "/api/messages/msg-1/ack", P2_KEY, accept)
        self.assertEqual(status, 200)
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["receipt"]["acked_at"], payload["receipt"]["acked_at"])

    def test_pr16_note_undefined_is_treated_as_absent(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY,
            {"action": "reject", "idempotency_key": "v3-msg-1-pickle2-reject", "note": ""},
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["receipt"]["state"], "rejected")

    def test_legacy_shared_key_cannot_write_per_person_ack(self):
        for action in ("ack", "accept", "reject"):
            status, payload = self.call(
                "POST", "/api/messages/msg-1/ack", LEGACY_KEY,
                {"action": action, "idempotency_key": "legacy-%s" % action},
            )
            self.assertEqual(status, 403, action)
            self.assertEqual(payload["error"], "legacy_shared_key_forbidden")
        row = self.receipt_row()
        self.assertIsNone(row.acked_at)  # 아무 기록도 남지 않는다
        self.assertIsNone(row.work_status)
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM receipt_idempotency").fetchone()["n"], 0
        )

    def test_body_identity_spoof_is_rejected(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY,
            {"action": "accept", "actor": "gemini", "idempotency_key": "spoof-1"},
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "forbidden")
        self.assertIsNone(self.receipt_row().work_status)

    def test_idempotency_key_header_is_honoured(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY, {"action": "ack"},
            extra_headers={"idempotency-key": "header-key-1"},
        )
        self.assertEqual(status, 200)
        self.assertFalse(payload["idempotent"])
        status, again = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY, {"action": "ack"},
            extra_headers={"idempotency-key": "header-key-1"},
        )
        self.assertTrue(again["idempotent"])

    def test_invalid_json_is_422(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY, b"{not-json"
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "invalid_json")

    def test_unknown_action_is_422(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/ack", P2_KEY, {"action": "bogus"}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "invalid_request")


class SeenEvidenceTests(HttpCase):
    def test_seen_requires_evidence_and_person_key(self):
        status, payload = self.call(
            "POST", "/api/messages/msg-1/seen", LEGACY_KEY,
            {"source": "screen_render", "client_event_id": "evt-1"},
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "legacy_shared_key_forbidden")
        self.assertIsNone(self.receipt_row().seen_at)

        status, payload = self.call(
            "POST", "/api/messages/msg-1/seen", P2_KEY,
            {"source": "poll", "client_event_id": "evt-1"},
        )
        self.assertEqual(status, 422)  # 폴링은 열람이 아니다
        self.assertIsNone(self.receipt_row().seen_at)

        status, payload = self.call(
            "POST", "/api/messages/msg-1/seen", P2_KEY,
            {"source": "screen_render", "client_event_id": "evt-1"},
        )
        self.assertEqual(status, 200)
        self.assertIsNotNone(payload["receipt"]["seen_at"])
        self.assertIsNone(payload["receipt"]["acked_at"])  # 열람은 확인이 아니다


class RoutingTests(HttpCase):
    def test_unknown_path_404_and_wrong_method_405(self):
        status, payload = self.call("GET", "/api/nope", P2_KEY)
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"], "not_found")
        status, payload = self.call("DELETE", "/api/messages/msg-1/ack", P2_KEY)
        self.assertEqual(status, 405)
        self.assertEqual(payload["allow"], ["POST"])
        status, payload = self.call("POST", "/api/messages/msg-1/receipts", P2_KEY, {})
        self.assertEqual(status, 405)

    def test_health_needs_no_key(self):
        status, payload = self.call("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])

    def test_model_catalog_exposes_verified_gemini_model(self):
        status, payload = self.call("GET", "/api/v3/models", LEGACY_KEY)
        self.assertEqual(status, 200)
        by_model = {m["model_label"]: m for m in payload["models"]}
        self.assertEqual(by_model[GEMINI_VERIFIED_MODEL]["status"], "verified")
        self.assertTrue(by_model[GEMINI_VERIFIED_MODEL]["verified_at"])
        self.assertEqual(by_model["gemini-2.5-flash-lite"]["status"], "unavailable")
        status, _ = self.call("GET", "/api/v3/models")
        self.assertEqual(status, 401)

    def test_percent_encoded_message_id_is_decoded(self):
        self.service.sync_message("msg:1", "lounge", "pickle1", ("pickle2",))
        status, payload = self.call("GET", "/api/messages/msg%3A1/receipts", P2_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["message_id"], "msg:1")


class HttpSocketTests(HttpCase):
    """실제 HTTP 핸들러(127.0.0.1 소켓)로 붙는지 — '바로 붙일 수 있다'의 실증."""

    def setUp(self) -> None:
        super().setUp()
        # 실제 서버처럼 스레드형 핸들러에서 돌린다 — 요청마다 연결을 열고 닫는다.
        self.http_api = V3Api(
            db_path=self.db_path,
            authenticator=self.authenticator,
            allow_origins=("https://daily-jh.github.io",),
        )
        self.server = ThreadingHTTPServer(
            ("127.0.0.1", 0), make_request_handler(self.http_api)
        )
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        super().tearDown()

    def request(self, method, path, key=None, body=None, origin=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if key:
            req.add_header("x-api-key", key)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        if origin:
            req.add_header("Origin", origin)
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, json.loads(res.read().decode()), dict(res.headers)
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode() or "{}"), dict(exc.headers)

    def test_oversized_body_returns_413_and_closes_connection_cleanly(self):
        """GPT #291 재확인 — 413 뒤 연결을 재사용하지 않고, 다음 요청은 정상 응답해야 한다."""
        import http.client as http_client

        connection = http_client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=10)
        try:
            connection.putrequest("POST", "/api/rooms/daily/messages")
            connection.putheader("x-api-key", OWNER_KEY)
            connection.putheader("Content-Type", "application/json")
            connection.putheader("Content-Length", str(200 * 1024))
            connection.endheaders()
            response = connection.getresponse()
            payload = json.loads(response.read().decode())
            self.assertEqual(response.status, 413)
            self.assertEqual(payload["error"], "body_too_large")
            # MN-8: 프록시·클라이언트가 keep-alive 로 오판하지 않도록 명시한다
            self.assertEqual((response.getheader("Connection") or "").lower(), "close")
        finally:
            connection.close()

        status, payload, _ = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])

    def test_live_http_flow(self):
        status, payload, headers = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertIn("no-store", headers.get("Cache-Control", ""))

        status, payload, _ = self.request("GET", "/api/whoami", OWNER_KEY)
        self.assertEqual((status, payload["role"]), (200, "owner"))

        status, payload, _ = self.request(
            "GET", "/api/messages/msg-1/receipts", LEGACY_KEY
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "legacy_shared_key_forbidden")

        status, payload, _ = self.request(
            "POST", "/api/messages/msg-1/ack", P2_KEY,
            {"action": "accept", "idempotency_key": "socket-1"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["receipt"]["state"], "accepted")

        status, payload, _ = self.request("GET", "/api/messages/msg-1/receipts", P2_KEY)
        self.assertEqual(status, 200)
        row = [r for r in payload["receipts"] if r["recipient"] == "pickle2"][0]
        self.assertEqual(row["state"], "accepted")

    def test_preflight_and_origin_echo(self):
        req = urllib.request.Request(self.base + "/api/messages/msg-1/ack", method="OPTIONS")
        req.add_header("Origin", "https://daily-jh.github.io")
        with urllib.request.urlopen(req, timeout=10) as res:
            self.assertEqual(res.status, 204)
            self.assertEqual(
                res.headers.get("Access-Control-Allow-Origin"), "https://daily-jh.github.io"
            )
            self.assertIn("x-api-key", res.headers.get("Access-Control-Allow-Headers", ""))

    def test_key_value_never_appears_in_response_or_audit_log(self):
        self.request("POST", "/api/messages/msg-1/ack", LEGACY_KEY, {"action": "accept"})
        self.request("POST", "/api/messages/msg-1/ack", P2_KEY, {"action": "accept"})
        self.request("GET", "/api/messages/msg-1/receipts", P2_KEY)
        dump = json.dumps(db.events_since(self.conn), ensure_ascii=False)
        for key in (OWNER_KEY, P1_KEY, P2_KEY, LEGACY_KEY):
            self.assertNotIn(key, dump)


if __name__ == "__main__":
    unittest.main(verbosity=2)
