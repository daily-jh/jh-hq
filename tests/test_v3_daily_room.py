"""JH-HQ V3.0 — 일상업무 전용 보고창(`daily`) 서버 계약 테스트.

검증 대상 (lounge #246 — 2026-11-29 대표 지시)
    · 방 권한: 대표 + 활동 중(`active`) 계정 읽기. 쓰기는 보고 주체(피클1·피클2·대표)와
      협업 계정(GPT·Notion·Gemini). 그 밖의 활동 계정은 읽기만.
    · legacy 공용키는 조회 200(읽기 전용) · 쓰기 403, 익명 401,
      candidate/offline/suspended 403, 본문 신원 위조 403.
    · 현황판(`/api/daily/summary`): 카테고리별 현황 + 마감/결정/인계 항목 저장·조회,
      merge 기본(다른 사람 카테고리 보존) / replace 전체 교체 / 개정 번호·지문.
    · 개인정보 패턴(전화·주민·카드·계좌·이메일·긴 숫자)은 422 로 저장 거절.
    · 기존 `lounge`/`ceo`/`review` 메시지와 완전 분리, 재기동(SQLite 재연결) 영속.
    · 통합 `/api/messages?room=daily` 경로와 실소켓 HTTP.

네트워크는 loopback(127.0.0.1:0)만 쓰고 외부·유료 호출은 없다. 샘플 데이터는 전부 비식별
요약(건수·상태)이며 실제 주소·연락처·계좌는 쓰지 않는다.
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

from v3 import db  # noqa: E402
from v3.daily_room import (  # noqa: E402
    CATEGORY_LABELS,
    ROOM_DAILY,
    DailyRoomService,
)
from v3.http_api import (  # noqa: E402
    Authenticator,
    V3Api,
    V3HTTPServer,
    make_request_handler,
)
from v3.receipts import ReceiptsService  # noqa: E402
from v3.registry import Registry  # noqa: E402
from v3.review_room import ReviewRoomService  # noqa: E402

OWNER_KEY = "test-owner-key-daily-01"
P1_KEY = "test-pickle1-key-daily-02"
P2_KEY = "test-pickle2-key-daily-03"
GPT_KEY = "test-gpt-key-daily-04"
NOTION_KEY = "test-notion-key-daily-05"
GEMINI_KEY = "test-gemini-key-daily-06"
CLAUDE_KEY = "test-claude-key-daily-07"
INTERN_KEY = "test-intern-key-daily-08"
LEGACY_KEY = "test-legacy-shared-key-daily-09"

KEYS = {
    "jihun": OWNER_KEY,
    "pickle1": P1_KEY,
    "pickle2": P2_KEY,
    "gpt": GPT_KEY,
    "notion": NOTION_KEY,
    "gemini": GEMINI_KEY,
    "claude": CLAUDE_KEY,
    "intern1": INTERN_KEY,
}

ACTIVE = ("pickle1", "pickle2", "gpt", "notion", "gemini", "claude")


def sample_summary_pickle1():
    return {
        "categories": [
            {
                "key": "experience",
                "status": "monitoring",
                "headline": "체험단 225건 대기 / 12곳 당첨",
                "metrics": {"waiting": 225, "won": 12},
            },
            {
                "key": "coupang_review",
                "status": "in_progress",
                "headline": "쿠팡 리뷰 80건 중 34건 등록",
                "metrics": {"total": 80, "posted": 34},
            },
        ],
        "actions": [
            {"kind": "deadline", "title": "체험단 블로그 후기 마감", "owner": "pickle1",
             "due_at": "2099-12-31"},
            {"kind": "decision", "title": "12월 온천 숙소 예약 진행 여부", "owner": "jihun"},
        ],
        "note": "11-29 20시 기준 비식별 요약",
    }


def sample_summary_pickle2():
    return {
        "categories": [
            {
                "key": "fukuoka_deals",
                "status": "monitoring",
                "headline": "후쿠오카 특가 변동 없음(피클2)",
                "metrics": {"checked_rounds": 14},
            },
            {
                "key": "privacy_withdrawals",
                "status": "waiting",
                "headline": "개인정보 탈퇴 2/5 완료",
                "metrics": {"done": 2, "total": 5},
            },
        ],
        "actions": [
            {"kind": "handoff", "title": "탈퇴 일정 노션 캘린더 반영", "owner": "pickle2",
             "handoff_to": "notion"},
        ],
    }


class DailyCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-daily-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.registry.seed_roster()
        self.review = ReviewRoomService(self.conn, self.registry)
        self.daily = DailyRoomService(self.conn, self.registry)
        self.receipts = ReceiptsService(self.conn, self.registry)
        self.authenticator = Authenticator(role_keys=KEYS, legacy_api_key=LEGACY_KEY)
        self.api = V3Api(
            self.conn,
            registry=self.registry,
            service=self.receipts,
            review=self.review,
            daily=self.daily,
            authenticator=self.authenticator,
        )
        for account in ACTIVE:
            status, payload = self.call(
                "POST", "/api/v3/agents/%s/access" % account, OWNER_KEY, {"state": "active"}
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
        return self.call("POST", "/api/rooms/daily/messages", key, payload)

    def messages(self, key=OWNER_KEY, query=""):
        status, payload = self.call("GET", "/api/rooms/daily/messages" + query, key)
        self.assertEqual(status, 200, payload)
        return payload["messages"]

    def post_summary(self, key=P1_KEY, body=None):
        return self.call("POST", "/api/daily/summary", key, body or sample_summary_pickle1())

    def summary(self, key=OWNER_KEY):
        status, payload = self.call("GET", "/api/daily/summary", key)
        self.assertEqual(status, 200, payload)
        return payload["summary"]

    def activate(self, account, state="active"):
        status, payload = self.call(
            "POST", "/api/v3/agents/%s/access" % account, OWNER_KEY, {"state": state}
        )
        self.assertEqual(status, 200, payload)
        return payload["agent"]


class DailyAccessTests(DailyCase):
    def test_owner_and_report_subjects_can_post_and_read(self):
        status, payload = self.post_message(P1_KEY, "체험단 225건 대기 / 12곳 당첨",
                                            category="experience")
        self.assertEqual(status, 201, payload)
        self.assertEqual(payload["message"]["sender"], "pickle1")
        self.assertEqual(payload["message"]["room"], ROOM_DAILY)
        self.assertEqual(payload["message"]["category_label"], "체험단")
        status, payload = self.post_message(P2_KEY, "후쿠오카 특가 변동 없음(피클2)")
        self.assertEqual(status, 201)
        self.assertEqual(payload["message"]["sender"], "pickle2")
        status, payload = self.post_message(OWNER_KEY, "보고창 확인", kind="note")
        self.assertEqual(status, 201)

        messages = self.messages(P2_KEY)
        self.assertEqual([m["sender"] for m in messages], ["pickle1", "pickle2", "jihun"])
        self.assertEqual([m["seq"] for m in messages], sorted(m["seq"] for m in messages))

    def test_collab_writers_comment_but_cannot_write_reports(self):
        for key, actor in ((GPT_KEY, "gpt"), (NOTION_KEY, "notion"), (GEMINI_KEY, "gemini")):
            status, payload = self.post_message(key, "%s 협업 확인" % actor, kind="comment")
            self.assertEqual(status, 201, actor)
            self.assertEqual(payload["message"]["sender"], actor)
            status, payload = self.post_message(key, "보고 흉내", kind="report")
            self.assertEqual(status, 403, actor)
            self.assertEqual(payload["error"], "daily_report_kind_forbidden", actor)
        self.assertEqual(len(self.messages()), 3)

    def test_collab_writer_can_post_handoff_message(self):
        status, payload = self.post_message(
            NOTION_KEY, "체험단 일정 노션 캘린더 반영 완료", kind="handoff", handoff_to="notion"
        )
        self.assertEqual(status, 201, payload)
        self.assertEqual(payload["message"]["handoff_to"], "notion")
        status, payload = self.post_message(GPT_KEY, "인계", kind="handoff")
        self.assertEqual(status, 422)

    def test_other_active_account_is_read_only(self):
        status, payload = self.post_message(CLAUDE_KEY, "끼어들기", kind="comment")
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "daily_writer_not_allowed")
        self.assertEqual(payload["role"], "reader")
        status, payload = self.call("GET", "/api/rooms/daily/messages", CLAUDE_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["reader"]["can_write"], False)

    def test_anonymous_is_401_and_writes_nothing(self):
        for method, path in (
            ("GET", "/api/rooms/daily/messages"),
            ("POST", "/api/rooms/daily/messages"),
            ("GET", "/api/daily/summary"),
            ("POST", "/api/daily/summary"),
            ("GET", "/api/rooms/daily/contract"),
        ):
            body = sample_summary_pickle1() if path == "/api/daily/summary" and method == "POST" \
                else ({"text": "몰래"} if method == "POST" else None)
            status, payload = self.call(method, path, None, body)
            self.assertEqual(status, 401, path)
            self.assertEqual(payload["error"], "unauthorized", path)
        self.assertEqual(self.messages(), [])
        self.assertEqual(self.summary()["categories"], [])

    def test_legacy_shared_key_can_read_but_is_read_only(self):
        """대표 승인(2026-11-29 "봐도 돼") — 공용키로 조회는 된다. 쓰기는 안 된다."""
        self.post_message(P1_KEY, "체험단 225건 대기 / 12곳 당첨", category="experience")
        self.post_summary(P1_KEY)

        for path in ("/api/rooms/daily/messages", "/api/daily/summary",
                     "/api/rooms/daily/contract", "/api/messages?room=daily"):
            status, payload = self.call("GET", path, LEGACY_KEY)
            self.assertEqual(status, 200, (path, payload))

        status, payload = self.call("GET", "/api/rooms/daily/messages", LEGACY_KEY)
        self.assertEqual([m["text"] for m in payload["messages"]],
                         ["체험단 225건 대기 / 12곳 당첨"])
        reader = payload["reader"]
        self.assertEqual(reader["role"], "reader")
        self.assertEqual(reader["credential"], "legacy_shared_key")
        self.assertFalse(reader["can_write"])
        self.assertFalse(reader["can_write_summary"])

        status, payload = self.call("GET", "/api/daily/summary", LEGACY_KEY)
        self.assertEqual(payload["summary"]["counts"]["categories"], 2)
        self.assertEqual(payload["reader"]["credential"], "legacy_shared_key")

        status, payload = self.call("GET", "/api/rooms/daily/contract", LEGACY_KEY)
        rules = payload["rules"]
        self.assertTrue(rules["legacy_shared_key_read_only"])
        self.assertTrue(rules["legacy_shared_key_write_forbidden"])
        self.assertNotIn("legacy_shared_key_forbidden", rules)

    def test_legacy_shared_key_still_cannot_write(self):
        for method, path in (
            ("POST", "/api/rooms/daily/messages"),
            ("POST", "/api/daily/summary"),
            ("POST", "/api/messages"),
        ):
            body = sample_summary_pickle1() if path == "/api/daily/summary" else (
                {"text": "공용키", "room": "daily"} if path == "/api/messages"
                else {"text": "공용키"}
            )
            status, payload = self.call(method, path, LEGACY_KEY, body)
            self.assertEqual(status, 403, path)
            self.assertEqual(payload["error"], "legacy_shared_key_forbidden", path)
            self.assertTrue(payload.get("read_only", False), path)
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM daily_messages").fetchone()["n"], 0
        )
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM daily_summary").fetchone()["n"], 0
        )

    def test_inactive_accounts_are_forbidden(self):
        cases = {"intern1": "candidate", "notion": "offline"}
        self.activate("notion", state="offline")
        for account, state in cases.items():
            status, payload = self.post_message(KEYS[account], "쓰기 시도", kind="comment")
            self.assertEqual(status, 403, account)
            self.assertEqual(payload["error"], "account_not_active", account)
            self.assertEqual(payload["state"], state, account)
        self.activate("gpt", state="suspended")
        status, payload = self.post_message(GPT_KEY, "정지 계정", kind="comment")
        self.assertEqual(status, 403)
        self.assertEqual(payload["state"], "suspended")
        status, payload = self.call("GET", "/api/daily/summary", P1_KEY)
        self.assertEqual(status, 200)

    def test_identity_spoof_is_forbidden(self):
        for field in ("sender", "actor", "from", "user"):
            status, payload = self.post_message(P1_KEY, "위조", **{field: "jihun"})
            self.assertEqual(status, 403, field)
            self.assertEqual(payload["error"], "identity_spoof_forbidden", field)
        status, payload = self.post_summary(P1_KEY, {**sample_summary_pickle1(),
                                                     "sender": "pickle2"})
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "identity_spoof_forbidden")
        self.assertEqual(self.messages(), [])
        status, payload = self.post_message(P1_KEY, "정상", sender="pickle1")
        self.assertEqual(status, 201)

    def test_message_validation(self):
        self.assertEqual(self.post_message(P1_KEY, "   ")[0], 422)
        self.assertEqual(self.post_message(P1_KEY, "x" * 4001)[0], 422)
        self.assertEqual(self.post_message(P1_KEY, "본문", kind="bogus")[0], 422)
        status, payload = self.post_message(P1_KEY, "본문", category="없는카테고리")
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "category")
        status, payload = self.post_message(P1_KEY, "본문", kind="comment", handoff_to="gpt")
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "handoff_to")
        status, payload = self.post_message(P1_KEY, "본문", kind="handoff", handoff_to="slack")
        self.assertEqual(status, 422)
        status, payload = self.call(
            "POST", "/api/rooms/daily/messages", P1_KEY, b"{not-json"
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "invalid_json")
        self.assertEqual(self.call("PUT", "/api/rooms/daily/messages", P1_KEY,
                                   {"text": "x"})[0], 405)

    def test_since_limit_and_filters(self):
        for idx in range(5):
            self.assertEqual(
                self.post_message(P1_KEY, "보고 %d" % idx, category="experience")[0], 201
            )
        self.assertEqual(self.post_message(P2_KEY, "특가 보고", category="fukuoka_deals")[0], 201)
        first = self.messages()[0]["seq"]
        later = self.messages(query="?since=%d&limit=2" % first)
        self.assertEqual([m["text"] for m in later], ["보고 1", "보고 2"])
        filtered = self.messages(query="?category=fukuoka_deals")
        self.assertEqual([m["text"] for m in filtered], ["특가 보고"])
        reports = self.messages(query="?kind=report")
        self.assertEqual(len(reports), 6)
        self.assertEqual(
            self.call("GET", "/api/rooms/daily/messages?limit=abc", OWNER_KEY)[0], 422
        )
        self.assertEqual(
            self.call("GET", "/api/rooms/daily/messages?category=bogus", OWNER_KEY)[0], 422
        )

    def test_idempotency_key_header_is_honoured(self):
        status, payload = self.call(
            "POST", "/api/rooms/daily/messages", P1_KEY, {"text": "헤더 멱등"},
            extra_headers={"idempotency-key": "hdr-daily-1"},
        )
        self.assertEqual(status, 201)
        status, again = self.call(
            "POST", "/api/rooms/daily/messages", P1_KEY, {"text": "헤더 멱등"},
            extra_headers={"idempotency-key": "hdr-daily-1"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["message"]["message_id"], payload["message"]["message_id"])
        status, payload = self.call(
            "POST", "/api/rooms/daily/messages", P1_KEY,
            {"text": "다른 내용", "idempotency_key": "hdr-daily-1"},
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "idempotency_key_conflict")
        self.assertEqual(len(self.messages()), 1)

    def test_only_daily_room_is_served_by_this_endpoint(self):
        status, payload = self.call("GET", "/api/messages?room=ceo", OWNER_KEY)
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"], "not_found")
        status, payload = self.call(
            "POST", "/api/messages", P1_KEY, {"room": "lounge", "text": "섞어 쓰기"}
        )
        self.assertEqual(status, 404)
        status, payload = self.call(
            "POST", "/api/messages", P1_KEY, {"room": "daily", "text": "통합 경로 보고"}
        )
        self.assertEqual(status, 201, payload)
        status, payload = self.call("GET", "/api/messages?room=daily", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"][0]["text"], "통합 경로 보고")


class DailySummaryTests(DailyCase):
    def test_pickle1_summary_is_saved_and_readable_by_pickle2(self):
        status, payload = self.post_summary(P1_KEY)
        self.assertEqual(status, 201, payload)
        summary = payload["summary"]
        self.assertEqual(summary["room"], ROOM_DAILY)
        self.assertEqual(summary["revision"], 1)
        self.assertEqual([c["key"] for c in summary["categories"]],
                         ["coupang_review", "experience"])
        experience = [c for c in summary["categories"] if c["key"] == "experience"][0]
        self.assertEqual(experience["headline"], "체험단 225건 대기 / 12곳 당첨")
        self.assertEqual(experience["metrics"], {"waiting": 225, "won": 12})
        self.assertEqual(experience["owner"], "pickle1")
        self.assertEqual(experience["status_label"], "감시 중")
        self.assertEqual(summary["counts"]["deadlines_open"], 1)
        self.assertEqual(summary["counts"]["decisions_open"], 1)
        read = self.summary(P2_KEY)
        self.assertEqual(read["revision"], 1)
        self.assertEqual(len(read["actions"]), 2)

    def test_merge_keeps_the_other_reporters_categories(self):
        self.assertEqual(self.post_summary(P1_KEY)[0], 201)
        status, payload = self.post_summary(P2_KEY, sample_summary_pickle2())
        self.assertEqual(status, 201, payload)
        keys = {c["key"] for c in payload["summary"]["categories"]}
        self.assertEqual(
            keys, {"experience", "coupang_review", "fukuoka_deals", "privacy_withdrawals"}
        )
        self.assertEqual(payload["summary"]["revision"], 2)
        self.assertEqual(payload["summary"]["counts"]["handoffs_open"], 1)
        self.assertEqual(
            [item["title"] for item in payload["summary"]["handoffs"]["notion"]],
            ["탈퇴 일정 노션 캘린더 반영"],
        )

    def test_replace_removes_categories_and_actions(self):
        self.post_summary(P1_KEY)
        self.post_summary(P2_KEY, sample_summary_pickle2())
        status, payload = self.post_summary(
            OWNER_KEY,
            {
                "mode": "replace",
                "categories": [
                    {"key": "morning_briefing", "status": "done",
                     "headline": "아침 브리핑 발송 완료"}
                ],
                "actions": [],
            },
        )
        self.assertEqual(status, 201, payload)
        summary = payload["summary"]
        self.assertEqual([c["key"] for c in summary["categories"]], ["morning_briefing"])
        self.assertEqual(summary["actions"], [])
        self.assertEqual(summary["revision"], 3)
        status, payload = self.post_summary(
            OWNER_KEY, {"mode": "replace", "categories": []}
        )
        self.assertEqual(status, 422)

    def test_collab_accounts_read_but_cannot_write_the_summary(self):
        self.post_summary(P1_KEY)
        for key in (GPT_KEY, NOTION_KEY, GEMINI_KEY):
            status, payload = self.call("GET", "/api/daily/summary", key)
            self.assertEqual(status, 200, key)
            self.assertEqual(len(payload["summary"]["categories"]), 2)
            status, payload = self.call("POST", "/api/daily/summary", key,
                                        sample_summary_pickle2())
            self.assertEqual(status, 403, key)
            self.assertEqual(payload["error"], "daily_summary_write_forbidden", key)
        self.assertEqual(self.summary()["revision"], 1)

    def test_unchanged_repeat_does_not_bump_revision(self):
        self.assertEqual(self.post_summary(P1_KEY)[0], 201)
        status, payload = self.post_summary(P1_KEY)
        self.assertEqual(status, 200)
        self.assertTrue(payload["unchanged"])
        self.assertEqual(payload["summary"]["revision"], 1)
        # 다른 사람이 같은 내용을 다시 올리면 그 사람 기준으로는 새 저장이다.
        status, payload = self.post_summary(P2_KEY, sample_summary_pickle1())
        self.assertEqual(status, 201)
        self.assertEqual(payload["summary"]["revision"], 2)

    def test_ssalmuk_two_reporters_merge_and_details(self):
        first = {"key": "ssalmuk", "headline": "설문 보고", "metrics": {
            "today_points": 120, "month_points": 2500, "joined_panels": 1,
            "total_panels": 2, "withdrawable_panels": ["테스트패널"]},
            "details": {"panels": [{"name": "테스트패널", "status": "완료",
                "points": 500, "threshold": 500, "progress": 99}]}}
        self.assertEqual(self.post_summary(P1_KEY, {"categories": [first]})[0], 201)
        second = {"key": "ssalmuk", "headline": "경품 보고", "metrics": {"events_applied": 3},
                  "details": {"events": [{"title": "테스트 행사", "prize": "상품권", "announce": "2026-12-15"}]}}
        self.assertEqual(self.post_summary(P2_KEY, {"mode": "merge", "categories": [second]})[0], 201)
        saved = next(c for c in self.summary()["categories"] if c["key"] == "ssalmuk")
        self.assertEqual(saved["metrics"]["today_points"], 120)
        self.assertEqual(saved["metrics"]["events_applied"], 3)
        self.assertEqual(saved["metrics"]["withdrawable_panels"], ["테스트패널"])
        self.assertNotIn("_ssalmuk_details", saved["metrics"])
        self.assertEqual(saved["details"]["panels"][0]["progress"], 100)
        self.assertEqual(saved["details"]["events"][0]["announce"], "2026-12-15")
        self.assertEqual(self.post_summary(P2_KEY, {"mode": "merge", "categories": [second]})[0], 200)
        self.assertEqual(self.post_summary(GPT_KEY, {"categories": [first]})[0], 403)
        self.assertEqual(self.post_summary(LEGACY_KEY, {"categories": [first]})[0], 403)

    def test_ssalmuk_validation_and_clear(self):
        base = {"key": "ssalmuk", "headline": "테스트"}
        for bad in [
            {"metrics": {"today_points": -1}},
            {"metrics": {"joined_panels": 3, "total_panels": 2}},
            {"metrics": {"withdrawable_panels": "패널"}},
            {"metrics": {"today_points": True}},
            {"metrics": {"_ssalmuk_details": {}}},
            {"details": {"events": [{"title": "테스트", "prize": "상품권", "announce": "2026-02-30"}]}},
            {"details": {"panels": [{"name": "테스트", "status": "완료", "points": 1, "threshold": 0}]}},
        ]:
            self.assertEqual(self.post_summary(P1_KEY, {"categories": [{**base, **bad}]})[0], 422, bad)
        first = {**base, "metrics": {"withdrawable_panels": ["테스트"]}}
        self.assertEqual(self.post_summary(P1_KEY, {"categories": [first]})[0], 201)
        self.assertEqual(self.post_summary(P2_KEY, {"categories": [{**base, "metrics": {"withdrawable_panels": []}}]})[0], 201)
        self.assertEqual(self.summary()["categories"][0]["metrics"]["withdrawable_panels"], [])

    def test_category_validation(self):
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "bogus", "headline": "x"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "categories.key")
        self.assertIn("experience", payload["allowed"])
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "categories.headline")
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience", "headline": "x", "status": "bogus"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "categories.status")
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience", "headline": "x",
                                     "owner": "claude"}]}
        )
        self.assertEqual(status, 422)
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience", "headline": "x"},
                                    {"key": "experience", "headline": "y"}]}
        )
        self.assertEqual(status, 422)
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience", "headline": "x" * 201}]}
        )
        self.assertEqual(status, 422)

    def test_action_validation(self):
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "bogus", "title": "x"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "actions.kind")
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "deadline"}]}
        )
        self.assertEqual(status, 422)
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "deadline", "title": "x",
                                                    "due_at": "내일"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["field"], "due_at")
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "handoff", "title": "x"}]}
        )
        self.assertEqual(status, 422)
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "deadline", "title": "x",
                                                    "handoff_to": "gpt"}]}
        )
        self.assertEqual(status, 422)
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [{"kind": "deadline", "title": "x",
                                     "status": "bogus"}]}
        )
        self.assertEqual(status, 422)

    def test_action_ids_are_stable_and_deduped(self):
        body = {"categories": [], "actions": [
            {"kind": "deadline", "title": "체험단 후기 마감", "due_at": "2099-12-31"}
        ]}
        first = self.post_summary(P1_KEY, body)[1]["summary"]
        again = self.post_summary(P1_KEY, {**body, "note": "재전송"})[1]["summary"]
        self.assertEqual(len(again["actions"]), 1)
        self.assertEqual(again["actions"][0]["action_id"],
                         first["actions"][0]["action_id"])
        self.assertEqual(again["actions"][0]["note"], None)

    def test_done_actions_drop_out_of_open_counts(self):
        body = {"categories": [], "actions": [
            {"kind": "decision", "title": "숙소 진행 여부", "status": "done"},
            {"kind": "deadline", "title": "리뷰 마감"},
        ]}
        summary = self.post_summary(P1_KEY, body)[1]["summary"]
        self.assertEqual(summary["counts"]["open_actions"], 1)
        self.assertEqual(summary["counts"]["decisions_open"], 0)
        self.assertEqual(summary["counts"]["deadlines_open"], 1)

    def test_sensitive_values_are_rejected_everywhere(self):
        cases = (
            "연락처는 010-1234-5678 입니다",
            "주민 900101-1234567",
            "카드 1234-5678-9012-3456",
            "계좌 110-123-456789",
            "메일 someone@example.com",
            "번호 12345678901234",
        )
        for text in cases:
            status, payload = self.post_message(P1_KEY, text, kind="comment")
            self.assertEqual(status, 422, text)
            self.assertEqual(payload["error"], "sensitive_value_detected", text)
            self.assertIn("pattern", payload)
            self.assertNotIn("5678", json.dumps(payload, ensure_ascii=False))
        status, payload = self.post_summary(
            P1_KEY, {"categories": [{"key": "experience", "headline": "연락 010-1234-5678"}]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"], "sensitive_value_detected")
        status, payload = self.post_summary(
            P1_KEY, {"categories": [], "actions": [
                {"kind": "deadline", "title": "문의 010-1234-5678"}
            ]}
        )
        self.assertEqual(status, 422)
        self.assertEqual(self.messages(), [])

    def test_benign_numbers_are_not_flagged(self):
        for text in ("2026-11-30 마감", "12/18~20 온천", "체험단 225건", "80건 중 34건"):
            status, payload = self.post_message(P1_KEY, text, kind="comment")
            self.assertEqual(status, 201, (text, payload))

    def test_contract_describes_room_rules_and_categories(self):
        status, payload = self.call("GET", "/api/rooms/daily/contract", P1_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["room"], ROOM_DAILY)
        self.assertEqual(payload["room_label"], "일상업무 보고창")
        self.assertEqual([c["key"] for c in payload["categories"]], list(CATEGORY_LABELS))
        rules = payload["rules"]
        self.assertEqual(rules["report_writers"], ["jihun", "pickle1", "pickle2"])
        self.assertEqual(rules["collab_writers"], ["gpt", "notion", "gemini"])
        self.assertEqual(rules["summary_writers"], ["jihun", "pickle1", "pickle2"])
        self.assertTrue(rules["report_kind_requires_report_writer"])
        self.assertTrue(rules["legacy_shared_key_read_only"])
        self.assertTrue(rules["legacy_shared_key_write_forbidden"])
        self.assertIn("legacy_shared_key_read_only", rules["readers"])
        self.assertEqual(rules["summary_default_mode"], "merge")
        self.assertIn("mobile_phone", payload["privacy"]["sensitive_value_detected"])
        self.assertEqual(payload["source"], "lounge #246 (2026-11-29 대표 지시)")
        status, _ = self.call("GET", "/api/rooms/daily/contract", None)
        self.assertEqual(status, 401)


class DailyIsolationTests(DailyCase):
    def test_review_lounge_and_daily_are_separate(self):
        self.receipts.sync_message("msg-lounge-1", "lounge", "gpt", ("pickle1", "pickle2"))
        self.receipts.sync_message("msg-ceo-1", "ceo", "pickle1", ("jihun",))
        before = self.conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"]

        status, _ = self.call("POST", "/api/rooms/review/reports", P1_KEY,
                              {"track": "light", "subject": "V3 개발 보고"})
        self.assertEqual(status, 201)
        status, _ = self.call("POST", "/api/rooms/review/messages", P1_KEY,
                              {"text": "V3 개발 대화", "kind": "report"})
        self.assertEqual(status, 201)
        self.post_message(P1_KEY, "일상업무 보고", category="experience")

        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"], before
        )
        # review 쪽은 daily 메시지를 보지 못하고, daily 쪽도 review 메시지를 보지 못한다.
        status, payload = self.call("GET", "/api/rooms/review/messages", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual([m["text"] for m in payload["messages"]], ["V3 개발 대화"])
        self.assertEqual([m["text"] for m in self.messages()], ["일상업무 보고"])
        # daily 는 자기 전용 표에만 쌓인다.
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM daily_messages").fetchone()["n"], 1
        )
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM room_messages").fetchone()["n"], 1
        )
        lounge = self.receipts.require_message("msg-lounge-1")
        self.assertEqual((lounge.room, lounge.sender), ("lounge", "gpt"))
        status, payload = self.call("GET", "/api/messages?room=review", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual([m["text"] for m in payload["messages"]], ["V3 개발 대화"])

    def test_restart_keeps_messages_summary_and_actions(self):
        self.post_message(P1_KEY, "재기동 전 보고", category="experience")
        self.post_message(GPT_KEY, "재기동 전 협업 댓글", kind="comment")
        self.post_summary(P1_KEY)
        self.post_summary(P2_KEY, sample_summary_pickle2())
        snapshot = self.summary()

        self.conn.close()
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.daily = DailyRoomService(self.conn, self.registry)
        self.api = V3Api(
            self.conn, registry=self.registry, service=ReceiptsService(self.conn),
            review=ReviewRoomService(self.conn, self.registry),
            daily=self.daily, authenticator=self.authenticator,
        )
        messages = self.messages()
        self.assertEqual([m["text"] for m in messages],
                         ["재기동 전 보고", "재기동 전 협업 댓글"])
        reloaded = self.summary()
        self.assertEqual(reloaded["revision"], snapshot["revision"])
        self.assertEqual([c["key"] for c in reloaded["categories"]],
                         [c["key"] for c in snapshot["categories"]])
        self.assertEqual(len(reloaded["actions"]), len(snapshot["actions"]))
        self.assertEqual(self.post_message(P1_KEY, "재기동 뒤 보고")[0], 201)

    def test_key_values_and_bodies_never_reach_audit_log(self):
        self.post_message(P1_KEY, "로그 점검 본문", category="experience")
        self.post_summary(P1_KEY)
        dump = json.dumps(db.events_since(self.conn), ensure_ascii=False)
        for key in [*KEYS.values(), LEGACY_KEY]:
            self.assertNotIn(key, dump)
        self.assertNotIn("로그 점검 본문", dump)
        self.assertNotIn("체험단 225건", dump)
        self.assertIn("daily.summary_saved", dump)


class DailyHttpSocketTests(DailyCase):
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

    def test_daily_flow_over_real_sockets(self):
        status, payload = self.request(
            "POST", "/api/rooms/daily/messages", P1_KEY,
            {"text": "소켓 체험단 현황", "category": "experience"},
        )
        self.assertEqual(status, 201, payload)
        self.assertEqual(payload["message"]["sender"], "pickle1")

        status, payload = self.request("GET", "/api/rooms/daily/messages?since=0", P2_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"][0]["text"], "소켓 체험단 현황")
        self.assertEqual(payload["reader"]["actor"], "pickle2")

        status, payload = self.request("POST", "/api/rooms/daily/messages", LEGACY_KEY,
                                       {"text": "공용키"})
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "legacy_shared_key_forbidden")

        status, payload = self.request("POST", "/api/rooms/daily/messages", P1_KEY,
                                       {"text": "위조", "sender": "jihun"})
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "identity_spoof_forbidden")

        status, payload = self.request("POST", "/api/daily/summary", P1_KEY,
                                       sample_summary_pickle1())
        self.assertEqual(status, 201)
        status, payload = self.request("GET", "/api/daily/summary", GPT_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["summary"]["counts"]["categories"], 2)

        # 통합 경로도 같은 방으로 간다.
        status, payload = self.request("GET", "/api/messages?room=daily", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["room"], ROOM_DAILY)
        status, payload = self.request("GET", "/api/messages?room=review", OWNER_KEY)
        self.assertEqual(status, 200)
        self.assertEqual(payload["messages"], [])


class DailyQaRegressionTests(DailyCase):
    """피클2 독립 QA(2026-11-29) 반려 결함 회귀 — Blocker 1은 실브라우저 테스트에서,
    여기서는 Major 2(현황판 액션 ID 충복)와 Minor(개인정보 필터·마감 날짜 경계)를 본다."""

    # ── Major 2: 보고 주체가 다르면 같은 제목도 다른 행 ──────────
    def test_same_action_title_from_two_pickles_stays_separate(self):
        body_p1 = {"categories": [], "actions": [
            {"kind": "decision", "title": "예약 확인", "owner": "jihun",
             "note": "피클1 보고"}
        ]}
        body_p2 = {"categories": [], "actions": [
            {"kind": "decision", "title": "예약 확인", "owner": "jihun",
             "note": "피클2 보고"}
        ]}
        status, payload = self.post_summary(P1_KEY, body_p1)
        self.assertEqual(status, 201, payload)
        status, payload = self.post_summary(P2_KEY, body_p2)
        self.assertEqual(status, 201, payload)

        summary = self.summary()
        actions = [a for a in summary["actions"] if a["title"] == "예약 확인"]
        self.assertEqual(2, len(actions), "같은 제목의 액션이 덮어써졌습니다: %s" % actions)
        self.assertEqual(2, len({a["action_id"] for a in actions}))
        self.assertEqual(
            {"피클1 보고": "pickle1", "피클2 보고": "pickle2"},
            {a["note"]: a["created_by"] for a in actions},
        )
        self.assertEqual(summary["counts"]["decisions_open"], 2)

        # 다시 올려도 같은 사람의 액션은 같은 ID로 유지된다(중복 행이 생기지 않는다).
        status, payload = self.post_summary(P1_KEY, body_p1)
        self.assertEqual(status, 201, payload)
        again = [a for a in self.summary()["actions"] if a["title"] == "예약 확인"]
        self.assertEqual(2, len(again))
        self.assertIn(actions[0]["action_id"], {a["action_id"] for a in again})

    def test_auto_action_id_includes_report_subject(self):
        body = {"categories": [], "actions": [{"kind": "deadline", "title": "마감 점검"}]}
        self.post_summary(P1_KEY, body)
        summary = self.post_summary(P2_KEY, body)[1]["summary"]
        by_author = {a["created_by"]: a["action_id"] for a in summary["actions"]
                     if a["title"] == "마감 점검"}
        self.assertEqual({"pickle1", "pickle2"}, set(by_author))
        self.assertNotEqual(by_author["pickle1"], by_author["pickle2"])
        for value in by_author.values():
            self.assertRegex(value, r"^act_[A-Za-z0-9]{6,40}$")
        # explicit action_id 는 그대로 존중된다.
        explicit = {"categories": [], "actions": [
            {"kind": "deadline", "title": "명시 ID", "action_id": "act_manual1234"}
        ]}
        ids = [a["action_id"] for a in self.post_summary(P2_KEY, explicit)[1]["summary"]["actions"]]
        self.assertIn("act_manual1234", ids)

    # ── Minor: 개인정보 필터 점·슬래시 표기 / metrics 키·값 ────────
    def test_phone_with_dot_and_slash_separators_is_rejected(self):
        for text in ("연락처 010.1234.5678", "연락처 010/1234/5678",
                     "010. 1234. 5678", "문의 02.1234.5678",
                     "카드 1234.5678.9012.3456"):
            status, payload = self.post_message(P1_KEY, text, kind="comment")
            self.assertEqual(422, status, text)
            self.assertEqual("sensitive_value_detected", payload["error"], text)
            self.assertNotIn("5678", json.dumps(payload, ensure_ascii=False))

    def test_phone_with_parenthesised_area_code_is_rejected(self):
        """#281 피클2 Minor — 괄호로 감싼 전화번호(`(010) 1234-5678`)도 차단해야 한다."""
        for text in ("상담 번호는 (010) 1234-5678 입니다", "(02) 123-4567 로 연락",
                     "(010)1234-5678", "010) 1234-5678"):
            status, payload = self.post_message(P1_KEY, text, kind="comment")
            self.assertEqual(422, status, text)
            self.assertEqual("sensitive_value_detected", payload["error"], text)
        # 괄호가 붙은 날짜·건수는 오탐하지 않는다.
        status, payload = self.post_message(
            P1_KEY, "(2026) 12월 3일 마감 · 체험단 225건", kind="comment")
        self.assertEqual(201, status, payload)

    def test_metric_keys_and_values_are_scanned(self):
        status, payload = self.post_summary(P1_KEY, {"categories": [
            {"key": "experience", "headline": "체험단 현황",
             "metrics": {"담당 010.1234.5678": 3}}
        ]})
        self.assertEqual(422, status, payload)
        self.assertEqual("sensitive_value_detected", payload["error"])
        self.assertIn("key", payload["field"])

        status, payload = self.post_summary(P1_KEY, {"categories": [
            {"key": "experience", "headline": "체험단 현황",
             "metrics": {"contact": "010/1234/5678"}}
        ]})
        self.assertEqual(422, status, payload)
        self.assertEqual("sensitive_value_detected", payload["error"])

        # 숫자 지표(건수)는 그대로 통과한다.
        status, payload = self.post_summary(P1_KEY, {"categories": [
            {"key": "experience", "headline": "체험단 225건 대기 / 12곳 당첨",
             "metrics": {"waiting": 225, "won": 12, "rate": "80건 중 34건"}}
        ]})
        self.assertEqual(201, status, payload)

    def test_benign_date_and_count_still_pass(self):
        for text in ("2026-11-30 마감", "2026.11.30 마감", "12/18~20 온천",
                     "체험단 225건", "225/300건 진행", "80건 중 34건"):
            status, payload = self.post_message(P1_KEY, text, kind="comment")
            self.assertEqual(201, status, (text, payload))
        self.conn.execute("DELETE FROM daily_messages")

    # ── Minor: 마감 날짜 경계(오늘 마감이 '지남'으로 밀리지 않는다) ──
    def test_today_deadline_counts_as_due_soon_in_local_day(self):
        from datetime import datetime, timedelta, timezone  # noqa: PLC0415

        local = timezone(timedelta(hours=9))
        today = datetime.now(local).date()
        body = {"categories": [], "actions": [
            {"kind": "deadline", "title": "오늘 마감", "due_at": today.isoformat()},
            {"kind": "deadline", "title": "어제 마감",
             "due_at": (today - timedelta(days=1)).isoformat()},
            {"kind": "deadline", "title": "내일 마감",
             "due_at": (today + timedelta(days=1)).isoformat()},
        ]}
        summary = self.post_summary(P1_KEY, body)[1]["summary"]
        self.assertEqual(3, summary["counts"]["deadlines_open"])
        # 오늘·내일(날짜만) 마감은 72시간 안 → 2건, 어제 마감은 지난 것 → 제외
        self.assertEqual(2, summary["counts"]["due_soon"], summary["counts"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
