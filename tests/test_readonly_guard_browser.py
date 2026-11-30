"""JH-HQ · legacy 공용키 '읽기 전용 · 공용키' UX 가드 **실브라우저(Chromium)** 검증.

실제 `index.html` 을 loopback 서버로 열고, `/api/*` 만 가로채 응답한다(외부 호출 없음).
확인하는 것:
    · 공용키(legacy) 접속 — 상단 배지·채팅 입력창 배너에 **읽기 전용 · 공용키** 표시,
      발신자 선택 '읽기 전용(공용키)' 표시, 채팅 입력·전송·업무 추가·업무 카드 단계 변경 disabled,
      전송을 강제로 눌러도 서버로 POST 하지 않고 안내 토스트만 뜨는지
    · 배지·배너를 누르면 [AWS 비서실 서버] 설정창이 열리고 역할 전용 키 안내가 보이는지
    · 역할 키(owner) 접속 — 배지·배너가 숨고 채팅 입력·전송이 다시 살아나는지
    · 로컬 데모 — 가드가 개입하지 않는지(기존 동작 유지)

실행
    python3 -m pytest tests/test_readonly_guard_browser.py -q
    # 이 작업환경에서는 Chromium 시스템 라이브러리를 풀어 둔 디렉터리를 자동 감지한다
    # (`JHQ_PW_LIBS` 또는 ../jhhq-libs). 없으면 skip.
"""
from __future__ import annotations

import http.server
import json
import os
import pathlib
import threading
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[1]

LIBS_CANDIDATES = [
    os.environ.get("JHQ_PW_LIBS", ""),
    os.environ.get("HQM_LIBS", ""),
    str(pathlib.Path(os.path.dirname(os.path.dirname(str(ROOT)))) / "jhhq-libs" / "root" / "usr" / "lib" / "x86_64-linux-gnu"),
    str(ROOT.parent / "jhhq-libs" / "root" / "usr" / "lib" / "x86_64-linux-gnu"),
]

CONFIG_KEY = "pickle-hq:config:v1"

STATE = {
    "agents": [
        {"id": "jihun", "name": "김지훈", "role": "대표", "room": "ceo", "status": "online"},
        {"id": "gpt", "name": "GPT", "role": "운영총괄 부장", "room": "ops", "status": "busy"},
    ],
    "messages": [],
    "tasks": [
        {"id": 7, "title": "가드 확인용 업무", "status": "todo", "assignee": "gpt"},
    ],
}

WHOAMI_LEGACY = {
    "error": "legacy_shared_key",
    "role": "legacy",
    "authenticated": False,
    "message": "legacy 공용키는 개인 인증이 아닙니다. 역할 키가 필요합니다.",
}
WHOAMI_OWNER = {"actor": "jihun", "role": "owner", "authenticated": True, "credential": "role_key", "can_write": True}


def _ensure_browser_libs() -> str:
    for path in LIBS_CANDIDATES:
        if path and os.path.isdir(path):
            current = os.environ.get("LD_LIBRARY_PATH", "")
            if path not in current.split(":"):
                os.environ["LD_LIBRARY_PATH"] = path + (":" + current if current else "")
            return path
    return ""


class _Server:
    """저장소 루트를 그대로 내보내는 정적 서버(외부 접속 없음)."""

    def __init__(self) -> None:
        root = str(ROOT)

        class Handler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=root, **kwargs)

            def log_message(self, *args):  # 조용히
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def stop(self) -> None:
        self.httpd.shutdown()


class ReadonlyGuardBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _ensure_browser_libs()
        try:
            from playwright.sync_api import sync_playwright  # noqa: PLC0415
        except Exception as exc:  # pragma: no cover - 환경 의존
            raise unittest.SkipTest("playwright 미설치로 실브라우저 검증을 건너뜁니다: %s" % exc)

        cls.srv = _Server()
        cls.base = cls.srv.base
        cls.pw = sync_playwright().start()
        try:
            cls.browser = cls.pw.chromium.launch(headless=True)
        except Exception as exc:  # pragma: no cover - 환경 의존
            cls.pw.stop()
            cls.srv.stop()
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
            cls.srv.stop()

    # ── 도우미 ────────────────────────────────────────────────
    def open_page(self, mode: str, identity: str = "legacy"):
        """설정을 심고 index.html 을 연다. `/api/*` 는 라우트로만 응답한다."""
        ctx = self.browser.new_context(viewport={"width": 1280, "height": 900},
                                       timezone_id="Asia/Seoul", locale="ko-KR")
        cfg = {
            "mode": mode,
            "office": {"baseUrl": self.base, "key": "legacy-shared-key", "pollMs": 5000},
            "supabase": {"url": "", "key": "", "table": "hq_state", "rowId": "main"},
            "firebase": {"url": "", "path": "hq"},
        }
        ctx.add_init_script(
            "try { localStorage.setItem(%s, %s); } catch (e) {}"
            % (json.dumps(CONFIG_KEY), json.dumps(json.dumps(cfg)))
        )
        calls = {"list": [], "posts": []}

        def handle(route):
            req = route.request
            path = urllib.parse.urlparse(req.url).path
            calls["list"].append((req.method, path))
            if req.method == "POST":
                calls["posts"].append(path)
            body = None
            status = 200
            if path == "/api/whoami":
                if identity == "legacy":
                    status, body = 401, WHOAMI_LEGACY
                else:
                    body = WHOAMI_OWNER
            elif path == "/api/state":
                body = STATE
            elif path == "/api/events":
                body = {"events": [], "cursor": 0, "last_seq": 0}
            elif path == "/api/reports":
                body = {"reports": []}
            elif path == "/api/tasks":
                body = {"tasks": []}
            elif path == "/api/messages":
                status, body = 403, {"error": "legacy_shared_key_forbidden"}
            elif path == "/api/rooms/daily/contract":
                status, body = 404, {"error": "not_found"}
            elif path.startswith("/api/"):
                status, body = 404, {"error": "not_found", "message": path}
            if body is None:
                route.continue_()
                return
            route.fulfill(status=status, content_type="application/json; charset=utf-8",
                          body=json.dumps(body, ensure_ascii=False))

        ctx.route("**/api/**", handle)
        ctx.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())

        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.goto(self.base + "/", wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.HQDB && !!window.HQReadonlyGuard", timeout=20000)
        page.calls = calls
        return page, ctx

    def wait_ready_office(self, page, legacy: bool):
        page.wait_for_function(
            "() => window.HQDB && HQDB.getMode() === 'office_api'", timeout=20000)
        if legacy:
            page.wait_for_selector("#readonlyBadge:not([hidden])", timeout=20000)
        else:
            page.wait_for_function(
                "() => { var b = document.querySelector('#readonlyBadge');"
                " return !!b && b.hidden && document.querySelector('#chatInput')"
                " && !document.querySelector('#chatInput').disabled; }",
                timeout=20000)

    # ── 공용키(legacy) ───────────────────────────────────────
    def test_01_legacy_shows_readonly_badge_and_banner(self):
        page, ctx = self.open_page("office_api", "legacy")
        try:
            self.wait_ready_office(page, legacy=True)
            badge = page.locator("#readonlyBadge")
            self.assertFalse(badge.is_hidden())
            self.assertIn("읽기 전용 · 공용키", badge.inner_text())
            self.assertEqual(badge.get_attribute("data-ro-kind"), "legacy")
            banner = page.locator("#readonlyBanner")
            self.assertFalse(banner.is_hidden())
            self.assertIn("읽기 전용 · 공용키", banner.inner_text())
            self.assertIn("JHQ_KEY_JIHUN", banner.inner_text())
            self.assertIn("설정 열기", banner.inner_text())
            page.locator("[data-home-ws=chat]").click()
            self.assertFalse(page.locator("#readonlyChatBanner").is_hidden())
            self.assertIn("읽기 전용(공용키)", page.locator("#senderState").inner_text())
        finally:
            ctx.close()

    def test_02_legacy_locks_write_ui(self):
        page, ctx = self.open_page("office_api", "legacy")
        try:
            self.wait_ready_office(page, legacy=True)
            self.assertTrue(page.locator("#chatInput").is_disabled())
            self.assertTrue(page.locator("#sendBtn").is_disabled())
            self.assertTrue(page.locator("#senderSelect").is_disabled())
            self.assertTrue(page.locator("#taskTitle").is_disabled())
            self.assertTrue(page.locator("#taskAssignee").is_disabled())
            self.assertTrue(page.locator("#taskForm button[type=submit]").is_disabled())
            # 업무 카드 단계 이동 버튼도 잠긴다
            page.evaluate("() => { var t = document.getElementById('tabBoard'); if (t) t.click(); }")
            page.wait_for_selector("#board [data-act='next']", timeout=10000)
            self.assertTrue(page.locator("#board [data-act='next']").is_disabled())
            self.assertEqual(page.locator("#board .tcard").first.get_attribute("draggable"), "false")
        finally:
            ctx.close()

    def test_03_forced_send_is_blocked_before_server(self):
        page, ctx = self.open_page("office_api", "legacy")
        try:
            self.wait_ready_office(page, legacy=True)
            posts_before = len(page.calls["posts"])
            # 잠긴 입력을 강제로 채우고 form.submit() 으로 우회해도 서버로 POST 하지 않는다
            page.evaluate(
                "() => { var i = document.getElementById('chatInput');"
                " i.value = '읽기 전용 테스트 전송';"
                " document.getElementById('composer').requestSubmit(); }")
            page.wait_for_function(
                "() => { var t = document.getElementById('toast');"
                " return !!t && /읽기 전용/.test(t.textContent || ''); }", timeout=8000)
            self.assertEqual(posts_before, len(page.calls["posts"]))
            self.assertFalse([p for p in page.calls["posts"] if p.startswith("/api/messages")])
        finally:
            ctx.close()

    def test_04_badge_opens_server_settings_with_role_key_hint(self):
        page, ctx = self.open_page("office_api", "legacy")
        try:
            self.wait_ready_office(page, legacy=True)
            page.click("#readonlyBadge")
            page.wait_for_selector("#dbDialog[open]", timeout=8000)
            self.assertTrue(page.evaluate("() => document.getElementById('dbDialog').open"))
            self.assertFalse(page.locator("#officeFields").is_hidden())
            hint = page.locator("#officeKeyHint").inner_text()
            self.assertIn("역할 전용 키", hint)
            self.assertIn("JHQ_KEY_JIHUN", hint)
            self.assertIn("공용키는 읽기 전용", hint)
            self.assertNotIn("구 공용키로", hint)
            # 설정창의 키 안내도 해시 공유를 권하지 않는다
            self.assertIn("이 설정창에서 직접 입력", page.locator("#officeFields").inner_text())
        finally:
            ctx.close()

    # ── 역할 키(owner) ───────────────────────────────────────
    def test_05_owner_keeps_writing_enabled(self):
        page, ctx = self.open_page("office_api", "owner")
        try:
            self.wait_ready_office(page, legacy=False)
            self.assertTrue(page.locator("#readonlyBadge").is_hidden())
            self.assertTrue(page.locator("#readonlyBanner").is_hidden())
            self.assertTrue(page.locator("#senderState").is_hidden())
            self.assertFalse(page.locator("#chatInput").is_disabled())
            self.assertFalse(page.locator("#sendBtn").is_disabled())
            self.assertFalse(page.locator("#taskTitle").is_disabled())
            # 발신자는 서버 신원으로 고정된다(기존 동작 유지)
            self.assertTrue(page.locator("#senderSelect").is_disabled())
            self.assertEqual(page.locator("#senderSelect").input_value(), "jihun")
        finally:
            ctx.close()

    # ── 로컬 데모 ───────────────────────────────────────────
    def test_06_local_demo_unaffected(self):
        page, ctx = self.open_page("local", "legacy")
        try:
            page.wait_for_function("() => window.HQDB && HQDB.getMode() === 'local'", timeout=20000)
            page.wait_for_function(
                "() => !!document.querySelector('#chatInput') && !document.querySelector('#chatInput').disabled",
                timeout=20000)
            self.assertTrue(page.locator("#readonlyBadge").is_hidden())
            self.assertTrue(page.locator("#readonlyBanner").is_hidden())
            self.assertFalse(page.locator("#sendBtn").is_disabled())
            self.assertFalse(page.locator("#taskTitle").is_disabled())
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
