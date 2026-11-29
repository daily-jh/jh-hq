"""JH-HQ V3.0 — 보고·검수 전용방(`review`) 서버 계약 테스트.

검증 대상 (lounge #223 · #226 · #230 → `#30`·`#27`)
    · 방 권한: 대표 + 활동 중(`active`) 인증 직원만. legacy 공용키 403, 익명 401,
      candidate/offline/suspended 계정 403, 본문 신원 위조 403.
    · 직급≠권한: 7단계 직급(대표→…→인턴)은 표시용일 뿐 어떤 판정도 직급을 읽지 않는다.
    · 자체 검수 금지: author == reviewer 인 `qa_passed`/`qa_failed` 는 403.
    · 3트랙 보고 단계(2/3/5단계): 건너뛰기·미검수 통과·비대표 결재를 막는다.
    · 기존 `lounge`/`ceo` 메시지 보존, 재기동(SQLite 재연결) 영속, idempotency·동시성.
    · `serve()` 리슨 backlog 128(피클2 #229 Minor).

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
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import config, db  # noqa: E402
from v3.http_api import (  # noqa: E402
    Authenticator,
    V3Api,
    V3HTTPServer,
    make_request_handler,
    serve,
)
from v3.receipts import ReceiptsService  # noqa: E402
from v3.registry import Registry  # noqa: E402
from v3.review_room import (  # noqa: E402
    RANKS,
    ROOM_REVIEW,
    TRACK_STAGES,
    ReviewRoomService,
)

OWNER_KEY = "test-owner-key-review-01"
P1_KEY = "test-pickle1-key-review-02"
P2_KEY = "test-pickle2-key-review-03"
GPT_KEY = "test-gpt-key-review-04"
GEM_KEY = "test-gemini-key-review-05"
INTERN_KEY = "test-intern-key-review-06"
LEGACY_KEY = "test-legacy-shared-key-review-07"

KEYS = {
    "jihun": OWNER_KEY,
    "pickle1": P1_KEY,
    "pickle2": P2_KEY,
    "gpt": GPT_KEY,
    "gemini": GEM_KEY,
    "intern1": INTERN_KEY,
}


class ReviewCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-review-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.registry.seed_roster()
        self.service = ReviewRoomService(self.conn, self.registry)
        self.receipts = ReceiptsService(self.conn, self.registry)
        self.authenticator = Authenticator(role_keys=KEYS, legacy_api_key=LEGACY_KEY)
        self.api = V3Api(
            self.conn,
            registry=self.registry,
            service=self.receipts,
            review=self.service,
            authenticator=self.authenticator,
        )
        # 활동 중 직원: pickle1·pickle2·gpt. gemini 는 offline, intern1 은 미등록(candidate).
        for account in ("pickle1", "pickle2", "gpt"):
            status, payload = self.call(
                "POST", "/api/v3/agents/%s/access" % account, OWNER_KEY,
                {"state": "active"},
            )
            self.assertEqual(status, 200, payload)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    # helpers
    def call(self, method, path, key=None, body=None, extra_headers=None):
        headers = {}
        if key:
            headers["x-api-key"] = key
        headers.update(extra_headers or {})
        raw = None if body is None else (
            body if isinstance(body, bytes) else json.dumps(body).encode()
        )
        return self.api.handle(method, path, headers, raw)

    def post_message(self, key, text, **extra):
        payload = {"text": text}
        payload.update(extra)
        return self.call("POST", "/api/rooms/review/messages", key, payload)

    def messages(self, key=OWNER_KEY, query=""):
        status, payload = self.call("GET", "/api/rooms/review/messages" + query, key)
        self.assertEqual(status, 200, payload)
        return payload["messages"]

    def activate(self, account, state="active", rank=None):
        body = {"state": state}
        if rank:
            body["rank"] = rank
        status, payload = self.call(
            "POST", "/api/v3/agents/%s/access" % account, OWNER_KEY, body
        )
        self.assertEqual(status, 200, payload)
        return payload["agent"]

    def make_report(self, key=P1_KEY, track="standard", subject="HTTP 라우터 3차 QA"):
        status, payload = self.call(
            "POST", "/api/rooms/review/reports", key,
            {"track": track, "subject": subject, "summary": "요약"},
        )
        self.assertEqual(status, 201, payload)
        return payload["report"]

    def advance(self, report_id, key, to_stage, **extra):
        body = {"to_stage": to_stage}
        body.update(extra)
        return self.call(
            "POST", "/api/rooms/review/reports/%s/advance" % report_id, key, body
        )

    def verdict(self, key, **body):
        return self.call("POST", "/api/rooms/review/reviews", key, body)


class RoomAccessTests(ReviewCase):
    def test_owner_and_active_agent_can_post_and_read(self):
        status, payload = self.post_message(OWNER_KEY, "대표 지시: review 방 개설")
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "jihun")
        self.assertEqual(payload["message"]["room"], ROOM_REVIEW)
        status, payload = self.post_message(P2_KEY, "독립 QA 결과 회신", kind="review")
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "pickle2")

        messages = self.messages(P1_KEY)
        self.assertEqual([m["sender"] for m in messages], ["jihun", "pickle2"])
        self.assertEqual(messages[1]["kind"], "review")
        # seq 는 단조 증가 — 화면이 since 로 따라잡을 수 있다.
        self.assertEqual([m["seq"] for m in messages], sorted(m["seq"] for m in messages))

    def test_since_and_limit_query_are_honoured(self):
        for idx in range(5):
            self.assertEqual(self.post_message(P1_KEY, "보고 %d" % idx)[0], 201)
        first = self.messages()[0]["seq"]
        later = self.messages(query="?since=%d&limit=2" % first)
        self.assertEqual([m["text"] for m in later], ["보고 1", "보고 2"])
        status, payload = self.call("GET", "/api/rooms/review/messages?limit=abc", OWNER_KEY)
        self.assertEqual(status, 422)

    def test_anonymous_is_401_and_writes_nothing(self):
        for method, path in (
            ("GET", "/api/rooms/review/messages"),
            ("POST", "/api/rooms/review/messages"),
        ):
            status, payload = self.call(method, path, None, {"text": "몰래"})
            self.assertEqual(status, 401, method)
            self.assertEqual(payload["error"], "unauthorized")
        self.assertEqual(self.messages(), [])

    def test_legacy_shared_key_is_forbidden_everywhere_in_review(self):
        for method, path in (
            ("GET", "/api/rooms/review/messages"),
            ("POST", "/api/rooms/review/messages"),
            ("GET", "/api/rooms/review/reports"),
            ("POST", "/api/rooms/review/reports"),
            ("GET", "/api/rooms/review/reviews"),
            ("POST", "/api/rooms/review/reviews"),
        ):
            body = {"text": "공용키", "subject": "공용키", "author": "pickle1",
                    "verdict": "qa_passed"} if method == "POST" else None
            status, payload = self.call(method, path, LEGACY_KEY, body)
            self.assertEqual(status, 403, path)
            self.assertEqual(payload["error"], "legacy_shared_key_forbidden", path)
        self.assertEqual(self.messages(OWNER_KEY), [])
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM room_messages").fetchone()["n"], 0
        )
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM review_verdicts").fetchone()["n"], 0
        )

    def test_candidate_offline_suspended_accounts_are_forbidden(self):
        # 미등록 계정(candidate), 명부에 있지만 미연결(offline), 정지(suspended)
        cases = {"intern1": "candidate", "gemini": "offline"}
        for account, state in cases.items():
            status, payload = self.post_message(KEYS[account], "쓰기 시도")
            self.assertEqual(status, 403, account)
            self.assertEqual(payload["error"], "account_not_active")
            self.assertEqual(payload["state"], state)
        self.activate("gpt", state="suspended")
        status, payload = self.post_message(GPT_KEY, "정지 계정 글")
        self.assertEqual(status, 403)
        self.assertEqual(payload["state"], "suspended")
        status, payload = self.call("GET", "/api/rooms/review/messages", P2_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"], [])
        self.assertEqual(payload["reader"]["actor"], "pickle2")

    def test_body_identity_spoof_is_forbidden(self):
        for field in ("sender", "actor", "from", "user"):
            status, payload = self.post_message(P1_KEY, "위조", **{field: "jihun"})
            self.assertEqual(status, 403, field)
            self.assertEqual(payload["error"], "identity_spoof_forbidden", field)
        self.assertEqual(self.messages(), [])
        # 같은 이름을 그대로 적는 것은 위조가 아니다(화면 호환).
        status, payload = self.post_message(P1_KEY, "정상", sender="pickle1")
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "pickle1")

    def test_text_and_kind_validation(self):
        status, payload = self.post_message(P1_KEY, "   ")
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "invalid_request")
        status, payload = self.post_message(P1_KEY, "x" * 4001)
        self.assertEqual(status, 422)
        status, payload = self.post_message(P1_KEY, "본문", kind="bogus")
        self.assertEqual(status, 422)
        status, payload = self.call(
            "POST", "/api/rooms/review/messages", P1_KEY, b"{not-json"
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "invalid_json")
        status, payload = self.call("PUT", "/api/rooms/review/messages", P1_KEY, {"text": "x"})
        self.assertEqual(status, 405)

    def test_only_review_room_is_served_by_this_endpoint(self):
        status, payload = self.call("GET", "/api/messages?room=ceo", OWNER_KEY)
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"], "not_found")
        status, payload = self.call(
            "POST", "/api/messages", P1_KEY, {"room": "lounge", "text": "섞어 쓰기"}
        )
        self.assertEqual(status, 404)
        # room 이 없으면 review 로 본다(통합 경로 호환).
        status, payload = self.call("POST", "/api/messages", P1_KEY, {"text": "통합 경로 보고"})
        self.assertEqual(status, 201)
        status, payload = self.call("GET", "/api/messages?room=review", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"][0]["text"], "통합 경로 보고")

    def test_idempotency_key_header_is_honoured(self):
        status, payload = self.call(
            "POST", "/api/rooms/review/messages", P1_KEY, {"text": "헤더 멱등"},
            extra_headers={"idempotency-key": "hdr-review-1"},
        )
        self.assertEqual(status, 201)
        # 같은 키를 다시 보내면 새 행 없이 같은 결과(200 + idempotent)
        status, payload2 = self.call(
            "POST", "/api/rooms/review/messages", P1_KEY, {"text": "헤더 멱등"},
            extra_headers={"idempotency-key": "hdr-review-1"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload2["idempotent"])
        self.assertEqual(payload2["message"]["message_id"], payload["message"]["message_id"])
        self.assertEqual(len(self.messages()), 1)


class RankSeparationTests(ReviewCase):
    def test_intern_has_same_room_permission_as_manager(self):
        self.activate("intern1", rank="인턴")
        status, payload = self.post_message(INTERN_KEY, "인턴 보고")
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "intern1")
        self.activate("gpt", rank="부장")
        self.assertEqual(self.post_message(GPT_KEY, "부장 보고")[0], 201)
        self.assertEqual({m["sender"] for m in self.messages()}, {"intern1", "gpt"})

    def test_rank_never_lifts_an_inactive_or_non_owner_account(self):
        self.activate("gpt", state="suspended", rank="부장")
        self.assertEqual(self.post_message(GPT_KEY, "부장인데 정지")[0], 403)
        # 직급을 '대표'로 바꿔도 대표 권한(계정 관리·최종 결재)은 생기지 않는다.
        self.activate("gemini", state="active", rank="대표")
        status, payload = self.call(
            "POST", "/api/v3/agents/intern1/access", GEM_KEY, {"state": "active"}
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "owner_only")
        report = self.make_report(key=P1_KEY, track="high_risk", subject="고위험 배포")
        self.advance(report["report_id"], P1_KEY, "supervisor_review")
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        self.assertEqual(self.verdict(P2_KEY, report_id=report["report_id"],
                                      verdict="qa_passed")[0], 201)
        status, payload = self.advance(report["report_id"], GEM_KEY, "owner_approval")
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "owner_only")
        self.assertEqual(self.advance(report["report_id"], OWNER_KEY, "owner_approval")[0], 200)

    def test_ranks_payload_is_metadata_only(self):
        status, payload = self.call("GET", "/api/org/ranks", P1_KEY)
        self.assertEqual(status, 200)
        self.assertEqual([item["rank"] for item in payload["ranks"]], list(RANKS))
        self.assertFalse(payload["rank_grants_api_permission"])
        for assignment in payload["assignments"]:
            self.assertFalse(assignment["rank_grants_api_permission"])
        ranks = {a["account_id"]: a["rank"] for a in payload["assignments"]}
        self.assertEqual(ranks["gpt"], "부장")
        self.assertEqual(ranks["pickle2"], "과장")
        self.assertEqual(ranks["gemini"], "팀장")
        # #223: Claude 는 직급 계획에서 제외, Notion 은 자료실 → 직급 없음
        self.assertIsNone(ranks.get("claude"))
        self.assertIsNone(ranks.get("notion"))

    def test_seed_rank_plan_does_not_activate_anyone(self):
        fresh = str(Path(self.tmp.name) / "fresh.sqlite3")
        conn = db.connect(fresh)
        try:
            service = ReviewRoomService(conn)
            self.assertEqual(service.seed_rank_plan(), 5)
            record = service.access_record("gpt")
            self.assertEqual(record["rank"], "부장")
            self.assertEqual(record["state"], "candidate")  # 활동 상태는 그대로 닫힘
            self.assertFalse(record["room_access"][ROOM_REVIEW])
        finally:
            conn.close()


class VerdictTests(ReviewCase):
    def test_self_review_is_forbidden_by_subject_and_by_report(self):
        status, payload = self.verdict(
            P1_KEY, subject="HTTP 라우터", author="pickle1", verdict="qa_passed"
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "self_review_forbidden")

        report = self.make_report(key=P1_KEY)
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.verdict(
            P1_KEY, report_id=report["report_id"], verdict="qa_passed"
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "self_review_forbidden")
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM review_verdicts").fetchone()["n"], 0
        )

    def test_independent_reviewer_records_verdict_idempotently(self):
        report = self.make_report(key=P1_KEY, subject="결제 화면")
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        body = {"report_id": report["report_id"], "verdict": "qa_passed",
                "note": "재현 12/12 통과", "idempotency_key": "qa-pay-1"}
        status, payload = self.verdict(P2_KEY, **body)
        self.assertEqual(status, 201)
        self.assertEqual(payload["verdict"]["reviewer"], "pickle2")
        self.assertEqual(payload["verdict"]["author"], "pickle1")
        status, again = self.verdict(P2_KEY, **body)
        self.assertEqual(status, 200)
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["verdict"]["verdict_id"], payload["verdict"]["verdict_id"])
        # 같은 키에 다른 내용 → 409
        status, payload = self.verdict(
            P2_KEY, subject="결제 화면", author="pickle1", verdict="qa_failed",
            idempotency_key="qa-pay-1",
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "idempotency_key_conflict")

    def test_qa_failed_sends_report_back_to_rework(self):
        report = self.make_report(key=P1_KEY)
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.verdict(
            P2_KEY, report_id=report["report_id"], verdict="qa_failed", note="재현 실패"
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload["report"]["stage"], "rework")
        status, payload = self.advance(report["report_id"], P1_KEY, "dept_summary")
        self.assertEqual(status, 409)

    def test_reviewer_identity_cannot_be_spoofed(self):
        report = self.make_report(key=P1_KEY)
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.verdict(
            P2_KEY, report_id=report["report_id"], verdict="qa_passed", reviewer="gemini"
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "identity_spoof_forbidden")
        status, payload = self.verdict(P2_KEY, subject="x", author="x", verdict="ok")
        self.assertEqual(status, 422)

    def test_verdict_requires_independent_qa_stage(self):
        report = self.make_report(key=P1_KEY)
        status, payload = self.verdict(
            P2_KEY, report_id=report["report_id"], verdict="qa_passed"
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "invalid_stage_transition")

    def test_report_id_plus_author_is_judged_without_internal_error(self):
        """Major 1 회귀: report 는 dict 다 — `report.author` 로 읽으면 500 AttributeError."""
        report = self.make_report(key=P1_KEY, subject="보고·검수 ACL")
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.verdict(
            P2_KEY, report_id=report["report_id"], author="pickle1", verdict="qa_passed"
        )
        self.assertEqual(status, 201, payload)
        self.assertEqual(payload["verdict"]["author"], "pickle1")
        self.assertEqual(payload["verdict"]["report_id"], report["report_id"])
        self.assertEqual(payload["report"]["independent_qa"]["reviewer"], "pickle2")
        # 같은 보고에 자기가 판정하면 여전히 403 (비교 기준은 보고의 author)
        report2 = self.make_report(key=P1_KEY, subject="보고·검수 ACL 2")
        self.advance(report2["report_id"], P2_KEY, "independent_qa")
        status, payload = self.verdict(
            P1_KEY, report_id=report2["report_id"], author="pickle1", verdict="qa_passed"
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "self_review_forbidden")
        # 보고의 작성자와 다른 author 를 보내면 위조로 막힌다
        status, payload = self.verdict(
            P2_KEY, report_id=report2["report_id"], author="gpt", verdict="qa_passed"
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "identity_spoof_forbidden")
        self.assertEqual(payload["report_author"], "pickle1")


class ReportStageTests(ReviewCase):
    def test_stage_cannot_be_skipped(self):
        report = self.make_report(key=P1_KEY)
        self.assertEqual(report["stage"], "execution")
        self.assertEqual(report["next_stages"], ["independent_qa"])
        status, payload = self.advance(report["report_id"], P1_KEY, "dept_summary")
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "invalid_stage_transition")
        self.assertEqual(payload["allowed"], ["independent_qa"])

    def test_author_cannot_advance_to_independent_qa(self):
        report = self.make_report(key=P1_KEY)
        status, payload = self.advance(report["report_id"], P1_KEY, "independent_qa")
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "self_review_forbidden")
        self.assertEqual(
            self.call("GET", "/api/rooms/review/reports", P1_KEY)[1]["reports"][0]["stage"],
            "execution",
        )
        self.assertEqual(self.advance(report["report_id"], P2_KEY, "independent_qa")[0], 200)

    def test_standard_track_3_steps_with_qa_gate(self):
        report = self.make_report(key=P1_KEY)
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.advance(report["report_id"], P1_KEY, "dept_summary")
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "qa_required")
        self.verdict(P2_KEY, report_id=report["report_id"], verdict="qa_passed")
        status, payload = self.advance(report["report_id"], GPT_KEY, "dept_summary")
        self.assertEqual(status, 200)
        self.assertEqual(payload["report"]["stage"], "dept_summary")
        self.assertEqual(payload["report"]["next_stages"], [])
        status, payload = self.advance(report["report_id"], GPT_KEY, "dept_summary")
        self.assertEqual(status, 409)

    def test_light_track_is_two_steps(self):
        report = self.make_report(key=GPT_KEY, track="light", subject="주간 브리핑 문구")
        self.assertEqual(list(TRACK_STAGES["light"]), ["execution", "done"])
        status, payload = self.advance(report["report_id"], GPT_KEY, "done")
        self.assertEqual(status, 200)
        self.assertEqual(payload["report"]["next_stages"], [])

    def test_high_risk_track_5_steps_and_owner_only_approval(self):
        report = self.make_report(key=P1_KEY, track="high_risk", subject="서버 배포")
        self.assertEqual(
            report["stages"],
            ["execution", "supervisor_review", "independent_qa", "owner_approval", "archive"],
        )
        self.advance(report["report_id"], P1_KEY, "supervisor_review")
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        self.verdict(P2_KEY, report_id=report["report_id"], verdict="qa_passed")
        status, payload = self.advance(report["report_id"], GPT_KEY, "owner_approval")
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "owner_only")
        self.advance(report["report_id"], OWNER_KEY, "owner_approval")
        status, payload = self.advance(report["report_id"], OWNER_KEY, "archive")
        self.assertEqual(status, 200)
        self.assertEqual(payload["report"]["stage"], "archive")
        self.assertEqual(payload["report"]["independent_qa"]["reviewer"], "pickle2")

    def test_advance_is_idempotent(self):
        report = self.make_report(key=P1_KEY, track="light")
        body = {"to_stage": "done", "idempotency_key": "adv-1"}
        status, payload = self.call(
            "POST", "/api/rooms/review/reports/%s/advance" % report["report_id"], P1_KEY, body
        )
        self.assertEqual(status, 200)
        self.assertFalse(payload["idempotent"])
        status, payload = self.call(
            "POST", "/api/rooms/review/reports/%s/advance" % report["report_id"], P1_KEY, body
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["idempotent"])
        self.assertEqual(len(self.service.report_events(report["report_id"])), 2)

    def test_earlier_pass_does_not_survive_a_later_failure(self):
        report = self.make_report(key=P1_KEY)
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        self.verdict(P2_KEY, report_id=report["report_id"], verdict="qa_passed")
        # 같은 보고에 다른 검수자(대표)가 나중에 실패를 내면 앞선 통과는 취소된다.
        status, payload = self.verdict(
            OWNER_KEY, report_id=report["report_id"], verdict="qa_failed", note="재검 실패"
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload["report"]["stage"], "rework")
        self.assertIsNone(payload["report"]["independent_qa"])
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        status, payload = self.advance(report["report_id"], GPT_KEY, "dept_summary")
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "qa_required")

    def test_contract_endpoint_describes_tracks_and_rules(self):
        status, payload = self.call("GET", "/api/rooms/review/contract", P1_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["room"], ROOM_REVIEW)
        self.assertEqual(payload["tracks"]["standard"]["steps"],
                         ["execution", "independent_qa", "dept_summary"])
        self.assertEqual(len(payload["tracks"]["high_risk"]["steps"]), 5)
        rules = payload["rules"]
        self.assertTrue(rules["self_review_forbidden"])
        self.assertTrue(rules["legacy_shared_key_forbidden"])
        self.assertFalse(rules["rank_grants_api_permission"])
        self.assertEqual(rules["readers"], ["owner", "active_agent"])
        status, _ = self.call("GET", "/api/rooms/review/contract", None)
        self.assertEqual(status, 401)


class PreservationTests(ReviewCase):
    def test_existing_lounge_and_ceo_messages_are_preserved(self):
        self.receipts.sync_message("msg-lounge-1", "lounge", "gpt", ("pickle1", "pickle2"))
        self.receipts.sync_message("msg-ceo-1", "ceo", "pickle1", ("jihun",))
        before = self.conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"]

        self.post_message(P2_KEY, "review 방 첫 보고")
        self.api.handle("GET", "/api/messages/msg-lounge-1/receipts",
                        {"x-api-key": P1_KEY}, None)

        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"], before
        )
        lounge = self.receipts.require_message("msg-lounge-1")
        self.assertEqual((lounge.room, lounge.sender), ("lounge", "gpt"))
        status, payload = self.api.handle(
            "GET", "/api/messages/msg-lounge-1/receipts", {"x-api-key": P1_KEY}, None
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["recipients"], ["pickle1", "pickle2"])
        # review 메시지는 별도 표에 있고 lounge 로 새지 않는다.
        status, payload = self.call("GET", "/api/messages?room=ceo", OWNER_KEY)
        self.assertEqual(status, 404)

    def test_restart_keeps_messages_verdicts_and_stage(self):
        report = self.make_report(key=P1_KEY)
        self.post_message(P1_KEY, "재기동 전 보고")
        self.post_message(P2_KEY, "재기동 전 검수", kind="review")
        self.advance(report["report_id"], P2_KEY, "independent_qa")
        self.verdict(P2_KEY, report_id=report["report_id"], verdict="qa_passed")
        snapshot = self.messages()

        self.conn.close()  # 서버 재기동과 같은 효과
        self.conn = db.connect(self.db_path)
        self.service = ReviewRoomService(self.conn, Registry(self.conn))
        self.api = V3Api(
            self.conn, registry=self.registry, service=ReceiptsService(self.conn),
            review=self.service, authenticator=self.authenticator,
        )
        after = self.messages()
        self.assertEqual([m["message_id"] for m in after],
                         [m["message_id"] for m in snapshot])
        self.assertEqual([m["text"] for m in after], ["재기동 전 보고", "재기동 전 검수"])
        reloaded = self.service.require_report(report["report_id"])
        self.assertEqual(reloaded["stage"], "independent_qa")
        self.assertEqual(reloaded["latest_verdict"]["verdict"], "qa_passed")

    def test_key_values_never_reach_audit_log(self):
        self.post_message(P1_KEY, "로그 점검")
        self.make_report(key=P1_KEY, track="light")
        dump = json.dumps(db.events_since(self.conn), ensure_ascii=False)
        for key in [*KEYS.values(), LEGACY_KEY]:
            self.assertNotIn(key, dump)
        self.assertNotIn("로그 점검", dump)  # 본문 전문은 감사로그에 남기지 않는다


class IdempotencyConcurrencyTests(ReviewCase):
    def test_same_key_replays_and_different_text_conflicts(self):
        body = {"text": "같은 보고", "idempotency_key": "same-1"}
        status, first = self.call("POST", "/api/rooms/review/messages", P1_KEY, body)
        self.assertEqual(status, 201)
        status, second = self.call("POST", "/api/rooms/review/messages", P1_KEY, body)
        self.assertEqual(status, 200)
        self.assertTrue(second["idempotent"])
        self.assertEqual(first["message"]["message_id"], second["message"]["message_id"])
        status, payload = self.call(
            "POST", "/api/rooms/review/messages", P1_KEY,
            {"text": "다른 보고", "idempotency_key": "same-1"},
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "idempotency_key_conflict")
        # 다른 사람이 같은 키를 쓰는 것도 충돌로 본다(키 재사용으로 남의 기록 덮기 방지)
        status, payload = self.call(
            "POST", "/api/rooms/review/messages", P2_KEY,
            {"text": "같은 보고", "idempotency_key": "same-1"},
        )
        self.assertEqual(status, 409)
        self.assertEqual(len(self.messages()), 1)

    def _run_threads(self, count, worker):
        errors = []
        barrier = threading.Barrier(count)

        def run(idx):
            conn = db.connect(self.db_path)
            try:
                service = ReviewRoomService(conn)
                from v3.http_api import Caller  # noqa: F401  (타입 확인용)
                caller = self.authenticator.authenticate({"x-api-key": P1_KEY})
                barrier.wait(timeout=10)
                worker(service, caller, idx)
            except Exception as exc:  # pragma: no cover - 실패 시 메시지 확인용
                errors.append(exc)
            finally:
                conn.close()

        threads = [threading.Thread(target=run, args=(idx,)) for idx in range(count)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        self.assertEqual(errors, [])

    def test_concurrent_same_key_creates_one_message(self):
        results = []
        lock = threading.Lock()

        def worker(service, caller, idx):
            status, payload = service.post_message(
                caller, {"text": "동시 보고", "idempotency_key": "race-1"}
            )
            with lock:
                results.append((status, payload["message"]["message_id"]))

        self._run_threads(8, worker)
        self.assertEqual(len(results), 8)
        self.assertEqual(len({message_id for _, message_id in results}), 1)
        self.assertTrue({status for status, _ in results} <= {200, 201})
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM room_messages").fetchone()["n"], 1
        )

    def test_concurrent_distinct_keys_all_land(self):
        def worker(service, caller, idx):
            service.post_message(caller, {"text": "보고 %d" % idx,
                                          "idempotency_key": "race-%d" % idx})

        self._run_threads(8, worker)
        rows = self.conn.execute("SELECT COUNT(*) AS n FROM room_messages").fetchone()["n"]
        self.assertEqual(rows, 8)
        messages = self.messages()
        self.assertEqual(len({m["message_id"] for m in messages}), 8)


class HttpSocketTests(ReviewCase):
    def setUp(self) -> None:
        super().setUp()
        self.http_api = V3Api(
            db_path=self.db_path,
            authenticator=self.authenticator,
        )
        self.server = V3HTTPServer(("127.0.0.1", 0), make_request_handler(self.http_api))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        super().tearDown()

    def request(self, method, path, key=None, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if key:
            req.add_header("x-api-key", key)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, json.loads(res.read().decode())
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode() or "{}")

    def test_listen_backlog_is_128(self):
        self.assertEqual(V3HTTPServer.request_queue_size, 128)
        self.assertEqual(self.server.request_queue_size, 128)
        settings = config.Settings()  # staging/mock 기본값
        api = V3Api(db_path=self.db_path, authenticator=self.authenticator, settings=settings)
        real = serve(api, host="127.0.0.1", port=0)
        try:
            self.assertIsInstance(real, V3HTTPServer)
            self.assertEqual(real.request_queue_size, 128)
            # port=0 은 설정 포트(8789)가 아니라 OS 가 준 임의 포트에 바인딩된다.
            self.assertGreater(real.server_address[1], 0)
            self.assertNotEqual(real.server_address[1], settings.api_port)
            thread = threading.Thread(target=real.serve_forever, daemon=True)
            thread.start()
            try:
                with urllib.request.urlopen(
                    "http://127.0.0.1:%d/api/health" % real.server_address[1], timeout=10
                ) as res:
                    self.assertEqual(res.status, 200)
                    self.assertTrue(json.loads(res.read().decode())["ok"])
            finally:
                real.shutdown()
                thread.join(timeout=5)
        finally:
            real.server_close()

    def test_review_flow_over_real_sockets(self):
        status, payload = self.request(
            "POST", "/api/rooms/review/messages", P2_KEY, {"text": "소켓 검수 보고"}
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "pickle2")

        status, payload = self.request(
            "GET", "/api/rooms/review/messages?since=0", P1_KEY
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"][0]["text"], "소켓 검수 보고")

        status, payload = self.request(
            "POST", "/api/rooms/review/messages", LEGACY_KEY, {"text": "공용키"}
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "legacy_shared_key_forbidden")

        status, payload = self.request(
            "POST", "/api/rooms/review/messages", P1_KEY, {"text": "위조", "sender": "jihun"}
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "identity_spoof_forbidden")


if __name__ == "__main__":
    unittest.main(verbosity=2)
