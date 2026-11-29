"""JH-HQ V3.0 — 일상업무 보고창 화면 모듈 **실브라우저(Chromium)** 검증.

피클2 독립 QA(2026-11-29) 반려 결함의 회귀 테스트다.

    · Blocker 1 — `HQDailyRoom.mountTab(host, {apiBase, getKey})` 만으로(클라이언트·fetch 주입
      없음) 실제 브라우저에서 마운트·폴링·API 요청이 돌고 콘솔 에러가 0건인지.
      수정 전에는 UMD 팩토리 안 `fetch.bind(root)` 가 `ReferenceError: root is not defined`
      를 던져 탭이 아예 뜨지 않았다.
    · Major 1 — 초안을 쓰는 동안 폴링/새로고침이 일어나도 textarea 값·포커스·커서 위치가
      유지되는지(입력 폼 DOM 이 교체되지 않는지), 그리고 그 사이 현황판·피드가 실제로
      갱신되는지.
    · Minor — 마감 라벨이 화면 시간대의 '날짜' 기준으로 오늘/내일로 계산되는지(하루 밀림 없음).
    · 보고 전송 버튼이 한 번만 POST 하고, 읽기 전용 계정에는 입력 폼이 없으며,
      서버 미연결 상태에서 가짜 현황을 만들지 않는지.

실행
    python3 -m pytest tests/test_daily_room_browser.py -q
    # 이 저장소 작업환경(root 권한 없음)에서는 Chromium 이 필요로 하는 시스템 라이브러리를
    # .deb 으로 풀어 둔 디렉터리를 자동 감지한다(`JHQ_PW_LIBS` 환경변수 또는 ../jhhq-libs).
    # 없으면 브라우저를 띄우지 못해 skip 한다.

네트워크는 loopback(127.0.0.1:0)만 쓴다. 서버·외부 호출 없음.
"""
from __future__ import annotations

import http.server
import json
import os
import threading
import unittest
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS_PATH = ROOT / "js" / "daily-room-v3.js"

KST = timezone(timedelta(hours=9))

# 브라우저(Chromium) 실행에 필요한 시스템 라이브러리를 풀어 둔 곳(있으면 사용).
LIBS_CANDIDATES = [
    os.environ.get("JHQ_PW_LIBS", ""),
    os.environ.get("HQM_LIBS", ""),
    str(Path(os.path.dirname(os.path.dirname(str(ROOT)))) / "jhhq-libs" / "root" / "usr" / "lib" / "x86_64-linux-gnu"),
]

PAGE_HTML = """<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>daily room probe</title></head>
<body><div id="host"></div>
<script src="/js/daily-room-v3.js"></script>
</body></html>
"""

READER_WRITE = {
    "actor": "pickle1",
    "role": "report_subject",
    "credential": "role_key",
    "state": "active",
    "can_write": True,
    "can_write_summary": True,
}
READER_ONLY = {
    "actor": "claude",
    "role": "reader",
    "credential": "role_key",
    "state": "active",
    "can_write": False,
    "can_write_summary": False,
}

CONTRACT = {
    "room": "daily",
    "room_label": "일상업무 보고창",
    "categories": [
        {"key": "experience", "label": "체험단", "owner": "pickle1"},
        {"key": "coupang_review", "label": "쿠팡 리뷰", "owner": "pickle1"},
        {"key": "fukuoka_deals", "label": "후쿠오카 항공권·숙소 특가 감시", "owner": "pickle2"},
        {"key": "privacy_withdrawals", "label": "개인정보 탈퇴·정리", "owner": "pickle2"},
    ],
}


def _ensure_browser_libs() -> str:
    """Chromium 이 필요로 하는 라이브러리 경로를 LD_LIBRARY_PATH 앞에 붙인다."""
    for path in LIBS_CANDIDATES:
        if path and os.path.isdir(path):
            current = os.environ.get("LD_LIBRARY_PATH", "")
            if path not in current.split(":"):
                os.environ["LD_LIBRARY_PATH"] = path + (":" + current if current else "")
            return path
    return ""


class _Api:
    """현황판·피드 응답을 만드는 인메모리 스텁. loopback HTTP 로만 노출한다."""

    def __init__(self, reader=None):
        self.reader = dict(reader or READER_WRITE)
        self.lock = threading.Lock()
        self.revision = 0
        self.msg_seq = 0
        self.posts = []
        self.keys = []

    # ── 응답 ────────────────────────────────────────────────
    def whoami(self):
        return dict(self.reader)

    def summary(self):
        with self.lock:
            self.revision += 1
            revision = self.revision
        today = datetime.now(KST).date()
        now = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        return {
            "summary": {
                "room": "daily",
                "revision": revision,
                "generated_at": now,
                "updated_at": now,
                "updated_by": "pickle1",
                "note": None,
                "categories": [
                    {
                        "key": "experience",
                        "label": "체험단",
                        "owner": "pickle1",
                        "status": "monitoring",
                        "status_label": "감시 중",
                        "headline": "체험단 225건 대기 / 12곳 당첨",
                        "metrics": {"waiting": 225, "won": 12},
                        "note": None,
                        "updated_at": now,
                        "updated_by": "pickle1",
                    },
                    {
                        "key": "fukuoka_deals",
                        "label": "후쿠오카 항공권·숙소 특가 감시",
                        "owner": "pickle2",
                        "status": "monitoring",
                        "status_label": "감시 중",
                        "headline": "특가 변동 없음 (14차 점검)",
                        "metrics": {"checked": 14},
                        "note": None,
                        "updated_at": now,
                        "updated_by": "pickle2",
                    },
                ],
                "actions": [
                    {
                        "action_id": "act_today00001",
                        "kind": "deadline",
                        "kind_label": "마감 임박",
                        "title": "체험단 블로그 후기 마감",
                        "owner": "pickle1",
                        "due_at": today.isoformat(),
                        "handoff_to": None,
                        "note": None,
                        "status": "open",
                        "created_at": now,
                        "updated_at": now,
                        "created_by": "pickle1",
                    },
                    {
                        "action_id": "act_tomorrow002",
                        "kind": "decision",
                        "kind_label": "결정 필요",
                        "title": "온천 숙소 진행 여부",
                        "owner": "jihun",
                        "due_at": (today + timedelta(days=1)).isoformat(),
                        "handoff_to": None,
                        "note": None,
                        "status": "open",
                        "created_at": now,
                        "updated_at": now,
                        "created_by": "pickle1",
                    },
                    {
                        "action_id": "act_handoff0003",
                        "kind": "handoff",
                        "kind_label": "협업 인계",
                        "title": "탈퇴 일정 노션 캘린더 반영",
                        "owner": "pickle2",
                        "due_at": None,
                        "handoff_to": "notion",
                        "note": None,
                        "status": "open",
                        "created_at": now,
                        "updated_at": now,
                        "created_by": "pickle2",
                    },
                ],
                "counts": {
                    "categories": 2,
                    "open_actions": 3,
                    "deadlines_open": 1,
                    "decisions_open": 1,
                    "handoffs_open": 1,
                    "due_soon": 1,
                },
                "handoffs": {"notion": [], "gpt": [], "gemini": []},
            },
            "reader": dict(self.reader),
        }

    def messages(self, since):
        with self.lock:
            self.msg_seq += 1
            seq = self.msg_seq
            revision = self.revision
        now = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        return {
            "room": "daily",
            "messages": [
                {
                    "seq": seq,
                    "message_id": "dm_%04d" % seq,
                    "room": "daily",
                    "sender": "pickle1",
                    "kind": "report",
                    "category": "experience",
                    "category_label": "체험단",
                    "handoff_to": None,
                    "text": "체험단 225건 대기 / 12곳 당첨 (갱신 %d, rev %d)" % (seq, revision),
                    "client_ref": None,
                    "created_at": now,
                }
            ],
            "count": 1,
            "since": int(since or 0),
            "next_since": seq,
            "reader": dict(self.reader),
        }


def _handler(holder):
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):  # pragma: no cover - 조용히
            pass

        # ── 응답 도우미 ──────────────────────────────────────
        def _send(self, status, payload, ctype="application/json; charset=utf-8"):
            if isinstance(payload, (bytes, bytearray)):
                body = bytes(payload)
            elif isinstance(payload, str):
                body = payload.encode("utf-8")
            else:
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "content-type, x-api-key, idempotency-key")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):  # CORS preflight
            self._send(204, b"")

        def do_GET(self):
            api = holder["api"]
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if path in ("/", "/index.html"):
                self._send(200, PAGE_HTML, "text/html; charset=utf-8")
                return
            if path == "/js/daily-room-v3.js":
                self._send(200, JS_PATH.read_bytes(), "application/javascript; charset=utf-8")
                return
            if path == "/api/whoami":
                api.keys.append(self.headers.get("x-api-key"))
                self._send(200, api.whoami())
                return
            if path == "/api/rooms/daily/contract":
                api.keys.append(self.headers.get("x-api-key"))
                self._send(200, CONTRACT)
                return
            if path == "/api/daily/summary":
                api.keys.append(self.headers.get("x-api-key"))
                self._send(200, api.summary())
                return
            if path == "/api/rooms/daily/messages":
                api.keys.append(self.headers.get("x-api-key"))
                q = urllib.parse.parse_qs(parsed.query)
                self._send(200, api.messages((q.get("since") or ["0"])[0]))
                return
            self._send(404, {"error": "not_found", "message": "없는 경로"})

        def do_POST(self):
            api = holder["api"]
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b"{}"
            try:
                body = json.loads(raw.decode("utf-8") or "{}")
            except ValueError:
                body = {"raw": raw.decode("utf-8", "replace")}
            api.posts.append({
                "path": self.path,
                "body": body,
                "key": self.headers.get("x-api-key"),
                "idempotency": self.headers.get("idempotency-key"),
            })
            self._send(201, {"room": "daily", "message": {"seq": 999, "message_id": "dm_stub"},
                             "idempotent": False})

    return Handler


class DailyRoomBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _ensure_browser_libs()
        try:
            from playwright.sync_api import sync_playwright  # noqa: PLC0415
        except Exception as exc:  # pragma: no cover - 환경 의존
            raise unittest.SkipTest("playwright 미설치로 실브라우저 검증을 건너뜁니다: %s" % exc)

        cls.holder = {"api": _Api()}
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _handler(cls.holder))
        cls.srv.daemon_threads = True
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:%d" % cls.srv.server_address[1]

        cls.pw = sync_playwright().start()
        try:
            cls.browser = cls.pw.chromium.launch(headless=True)
        except Exception as exc:  # pragma: no cover - 환경 의존
            cls.pw.stop()
            cls.srv.shutdown()
            text = str(exc)
            if "error while loading shared libraries" in text or "Executable doesn't exist" in text:
                raise unittest.SkipTest(
                    "Chromium 실행 불가(시스템 라이브러리/브라우저 미설치)로 건너뜁니다: %s"
                    % text.splitlines()[0][:200]
                )
            raise

    @classmethod
    def tearDownClass(cls) -> None:
        if getattr(cls, "browser", None) is not None:
            cls.browser.close()
        if getattr(cls, "pw", None) is not None:
            cls.pw.stop()
        if getattr(cls, "srv", None) is not None:
            cls.srv.shutdown()

    # ── 도우미 ────────────────────────────────────────────────
    def setUp(self) -> None:
        self.holder["api"] = _Api()
        self.api = self.holder["api"]

    @staticmethod
    def _closed_port_base() -> str:
        """아무도 듣지 않는 loopback 포트(연결 거부)를 골라 '서버 미연결' 상태를 만든다."""
        import socket

        probe = socket.socket()
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
        probe.close()
        return "http://127.0.0.1:%d" % port

    def open_page(self, poll_ms: int = 0, api_base: str = "", reader=None):
        """페이지를 열고 **client·fetch 주입 없이** mountTab 기본 호출만 한다."""
        if reader is not None:
            self.api.reader = dict(reader)
        # 화면 시간대를 대표(Asia/Seoul)로 고정해 날짜 경계 검사가 실행 환경 TZ 에 흔들리지 않게 한다.
        ctx = self.browser.new_context(viewport={"width": 1280, "height": 900},
                                       timezone_id="Asia/Seoul", locale="ko-KR")
        page = ctx.new_page()
        errors = []
        page.on(
            "console",
            lambda m: errors.append("[console.%s] %s" % (m.type, m.text)) if m.type == "error" else None,
        )
        page.on("pageerror", lambda e: errors.append("[pageerror] %s" % e))
        page.goto(self.base + "/", wait_until="load")
        page.wait_for_function("() => !!window.HQDailyRoom", timeout=15000)
        page.evaluate(
            """(opts) => {
                window.__errors = [];
                window.__tab = HQDailyRoom.mountTab(document.getElementById('host'), {
                    apiBase: opts.apiBase,
                    getKey: function () { return 'browser-role-key-1'; },
                    pollMs: opts.pollMs
                });
                return true;
            }""",
            {"pollMs": poll_ms, "apiBase": api_base},
        )
        page.errs = errors
        return page, ctx

    def assertNoErrors(self, page, allow_network: bool = False):
        errors = page.errs
        if allow_network:
            # 서버가 꺼져 있을 때 브라우저가 남기는 리소스 로드 실패는 모듈 오류가 아니다.
            errors = [e for e in errors if "Failed to load resource" not in e]
        self.assertEqual([], errors, "콘솔/페이지 에러: %s" % errors[:5])
        self.assertEqual([], [e for e in page.errs if e.startswith("[pageerror]")],
                         "페이지 예외: %s" % page.errs[:5])

    # ── Blocker 1 ────────────────────────────────────────────
    def test_01_default_mount_tab_works_in_browser(self):
        page, ctx = self.open_page(poll_ms=0)
        try:
            page.wait_for_selector('.hqd-card[data-category="experience"]', timeout=10000)
            badge = page.inner_text(".hqd-badge")
            self.assertIn("서버 연결됨", badge, badge)
            body = page.inner_html('[data-hqd-room="daily"]')
            self.assertIn("체험단 225건 대기 / 12곳 당첨", body)
            self.assertIn("감시 중", body)
            self.assertIn("특가 변동 없음", body)          # 피클2 카테고리도 서버 계약대로
            self.assertIn("노션에 인계", body)             # 인계 훅 렌더
            # 기본 전역 fetch 가 실제로 x-api-key 를 실어 보냈는지
            self.assertIn("browser-role-key-1", self.api.keys)
            # 보고 입력 폼이 실제 DOM 에 있다
            self.assertEqual(1, page.locator('[data-hqd="text"]').count())
            self.assertNoErrors(page)
        finally:
            ctx.close()

    # ── Major 1 ──────────────────────────────────────────────
    def test_02_draft_focus_caret_survive_polling(self):
        page, ctx = self.open_page(poll_ms=300)
        try:
            page.wait_for_selector('[data-hqd="text"]', timeout=10000)
            page.select_option('[data-hqd="category"]', "experience")
            page.click('[data-hqd="text"]')
            page.keyboard.type("체험단 225건 중 34건 등록 완료, 나머지 진행")
            page.evaluate(
                """() => { const t = document.querySelector('[data-hqd="text"]');
                           t.setSelectionRange(6, 11); }"""
            )
            before = page.evaluate(
                """() => ({
                     compose: document.querySelector('[data-hqd="text"]'),
                     feed: document.querySelectorAll('.hqd-msg').length,
                     head: (document.querySelector('[data-hqd-room="daily"] .hqd-head .hqd-sub') || {}).textContent || ''
                   })"""
            )
            page.wait_for_timeout(1700)  # 300ms 폴링 × 5회 이상

            after = page.evaluate(
                """() => ({
                     feed: document.querySelectorAll('.hqd-msg').length,
                     head: (document.querySelector('[data-hqd-room="daily"] .hqd-head .hqd-sub') || {}).textContent || ''
                   })"""
            )
            # 폴링으로 현황판·피드가 실제로 갱신되었는지 (재렌더가 일어난 상태에서 검증)
            self.assertGreater(after["feed"], before["feed"], "폴링이 피드를 갱신하지 않았습니다")
            self.assertNotEqual(after["head"], before["head"], "폴링이 현황판 개정을 갱신하지 않았습니다")

            # 지금 입력창 노드와 값을 기억해 두고 한 번 더 폴링시킨 뒤 비교한다.
            page.evaluate(
                """() => { window.__keepNode = document.querySelector('[data-hqd="text"]'); }"""
            )
            page.wait_for_timeout(800)
            state = page.evaluate(
                """() => {
                     const t = document.querySelector('[data-hqd="text"]');
                     return {
                       sameNode: t === window.__keepNode,
                       value: t.value,
                       focused: document.activeElement === t,
                       selStart: t.selectionStart,
                       selEnd: t.selectionEnd,
                       draft: window.__tab.room.state.draft,
                       category: document.querySelector('[data-hqd="category"]').value
                     };
                   }"""
            )
            self.assertTrue(state["sameNode"], "보고 입력창 DOM 이 폴링 중 교체되었습니다")
            self.assertEqual("체험단 225건 중 34건 등록 완료, 나머지 진행", state["value"])
            self.assertTrue(state["focused"], "폴링 후 포커스가 입력창에서 빠졌습니다")
            self.assertEqual((6, 11), (state["selStart"], state["selEnd"]), "커서 위치가 초기화되었습니다")
            self.assertEqual("체험단 225건 중 34건 등록 완료, 나머지 진행", state["draft"])
            self.assertEqual("experience", state["category"], "선택한 카테고리 값이 초기화되었습니다")

            # 명시적 새로고침도 초안을 지우지 않는다
            page.evaluate("async () => { await window.__tab.refresh(); }")
            kept = page.evaluate(
                """() => ({ value: document.querySelector('[data-hqd="text"]').value,
                            focused: document.activeElement === document.querySelector('[data-hqd="text"]') })"""
            )
            self.assertEqual(state["value"], kept["value"])
            self.assertTrue(kept["focused"])
            self.assertNoErrors(page)
        finally:
            ctx.close()

    def test_03_send_button_posts_report_once(self):
        page, ctx = self.open_page(poll_ms=300)
        try:
            page.wait_for_selector('[data-hqd="text"]', timeout=10000)
            page.select_option('[data-hqd="category"]', "experience")
            page.click('[data-hqd="text"]')
            page.keyboard.type("체험단 225건 대기 / 12곳 당첨")
            page.wait_for_timeout(900)  # 폴링으로 리스너가 중복되지 않는지 함께 본다
            page.click('[data-hqd="send"]')
            page.wait_for_function(
                """() => document.querySelector('[data-hqd="text"]').value === ''""", timeout=10000
            )
            self.assertEqual(1, len(self.api.posts), "보고 POST 가 %d회 나갔습니다" % len(self.api.posts))
            post = self.api.posts[0]
            self.assertEqual("체험단 225건 대기 / 12곳 당첨", post["body"]["text"])
            self.assertEqual("report", post["body"]["kind"])
            self.assertEqual("experience", post["body"]["category"])
            self.assertEqual("browser-role-key-1", post["key"])
            self.assertIn("보고를 남겼습니다", page.inner_text('[data-hqd-room="daily"]'))
            self.assertNoErrors(page)
        finally:
            ctx.close()

    # ── Minor: 마감 라벨 날짜 경계 ─────────────────────────────
    def test_04_due_label_follows_local_calendar_day(self):
        page, ctx = self.open_page(poll_ms=0)
        try:
            labels = page.evaluate(
                """() => {
                     const now = new Date(2026, 10, 29, 20, 53, 0).getTime();  // 2026-11-29 20:53 로컬
                     return {
                       today: HQDailyRoom.dueLabel('2026-11-29', now),
                       tomorrow: HQDailyRoom.dueLabel('2026-11-30', now),
                       twoDays: HQDailyRoom.dueLabel('2026-12-01', now),
                       yesterday: HQDailyRoom.dueLabel('2026-11-28', now),
                       tomorrowMorning: HQDailyRoom.dueLabel('2026-11-30T09:00:00+09:00', now),
                       tonight: HQDailyRoom.dueLabel('2026-11-29T23:00:00+09:00', now)
                     };
                   }"""
            )
            self.assertEqual("오늘", labels["today"])
            self.assertEqual("내일", labels["tomorrow"])
            self.assertEqual("2일 뒤", labels["twoDays"])
            self.assertEqual("1일 지남", labels["yesterday"])
            self.assertEqual("내일", labels["tomorrowMorning"])
            self.assertEqual("오늘", labels["tonight"])

            # 화면에 그려진 마감도 오늘 마감 = '오늘'
            page.wait_for_selector(".hqd-action", timeout=10000)
            today_iso = datetime.now(KST).date().isoformat()
            actions = page.inner_text('[data-hqd-room="daily"]')
            self.assertIn("마감", actions)
            rows = page.evaluate(
                """() => Array.from(document.querySelectorAll('.hqd-action')).map(function (li) {
                     return li.textContent.replace(/\\s+/g, ' ');
                   })"""
            )
            today_rows = [row for row in rows if today_iso in row]
            self.assertEqual(1, len(today_rows), rows)
            self.assertIn("오늘", today_rows[0], today_rows[0])
            self.assertNoErrors(page)
        finally:
            ctx.close()

    # ── 권한·미연결 ────────────────────────────────────────────
    def test_05_read_only_account_has_no_compose(self):
        page, ctx = self.open_page(poll_ms=0, reader=READER_ONLY)
        try:
            page.wait_for_selector('.hqd-card[data-category="experience"]', timeout=10000)
            self.assertEqual(0, page.locator('[data-hqd="text"]').count(), "읽기 전용 계정에 입력 폼이 렌더되었습니다")
            self.assertGreater(page.locator(".hqd-btn[disabled]").count(), 0, "인계 버튼이 비활성화되지 않았습니다")
            self.assertNoErrors(page)
        finally:
            ctx.close()

    def test_06_offline_shows_guidance_without_fake_status(self):
        page, ctx = self.open_page(poll_ms=0, api_base=self._closed_port_base())
        try:
            page.wait_for_function(
                """() => document.querySelector('.hqd-badge').textContent.indexOf('서버 미연결') >= 0""",
                timeout=10000,
            )
            text = page.inner_text('[data-hqd-room="daily"]')
            self.assertIn("V3 서버에 연결되지 않았습니다", text)
            self.assertNotIn("225건", text, "미연결인데 실제 수치를 보여 줍니다")
            self.assertIn("미보고", text)
            self.assertEqual(0, page.locator('[data-hqd="text"]').count())
            self.assertNoErrors(page, allow_network=True)
        finally:
            ctx.close()

    # ── 모듈 자체가 정직하게 표시되는지(스텁 없음) ─────────────
    def test_07_no_key_storage_in_browser(self):
        page, ctx = self.open_page(poll_ms=0)
        try:
            page.wait_for_selector('.hqd-card[data-category="experience"]', timeout=10000)
            stored = page.evaluate(
                """() => {
                     const out = {};
                     for (let i = 0; i < localStorage.length; i += 1) {
                       const k = localStorage.key(i); out[k] = localStorage.getItem(k);
                     }
                     return { local: out, session: Object.keys(sessionStorage) };
                   }"""
            )
            self.assertEqual({}, stored["local"], "localStorage 에 값이 남았습니다")
            self.assertEqual([], stored["session"])
            self.assertNoErrors(page)
        finally:
            ctx.close()


if __name__ == "__main__":  # pragma: no cover
    unittest.main(verbosity=2)
