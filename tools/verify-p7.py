#!/usr/bin/env python3
"""P7 검증 — 아침 브리핑 · 모바일 PWA · 퀵 핀 · 역할 분신 · 실시간 상태 칩 · 발화자 색상.

실행:
    LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu \
      python3 tools/verify-p7.py

로컬 HTTP 서버와 가짜 비서실 API 서버를 띄우고 Playwright Chromium 으로
PC(1536×794)·모바일(390×844)을 직접 조작한다. 스크린샷은 docs/p7/ 에 저장한다.
"""
import functools
import http.server
import json
import socketserver
import threading
import urllib.parse
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "p7"
PORT = 8160
MOCK_PORT = 8161

RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + ((" · " + str(detail)) if detail else ""))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def static_server():
    handler = functools.partial(Quiet, directory=str(ROOT))

    class Q(socketserver.ThreadingTCPServer):
        allow_reuse_address = True

    httpd = Q(("127.0.0.1", PORT), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


class MockApi(http.server.BaseHTTPRequestHandler):
    """폴링으로 task_summary/tasks 가 바뀌는 상황을 재현한다(3번째 호출부터 새 값)."""

    hits = 0

    def log_message(self, *a):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "x-api-key, content-type, accept")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")

    def _json(self, code, body):
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._cors()
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/state":
            MockApi.hits += 1
        phase2 = MockApi.hits >= 8
        if path == "/api/state":
            agents = [
                {"id": "jihun", "name": "지훈", "role": "대표이사", "room": "ceo", "status": "working",
                 "task_summary": "오늘의 의사결정 검토"},
                {"id": "pickle1", "name": "피클1", "role": "수석비서", "room": "ops", "status": "working",
                 "task_summary": ("실시간 갱신 확인" if phase2 else "1차 스냅샷")},
            ]
            tasks = [{"id": 1, "title": "워밍 점검", "status": "doing", "assignee": "pickle1"}]
            if phase2:
                tasks.append({"id": 2, "title": "실시간 배포 점검", "status": "doing", "assignee": "pickle1"})
            return self._json(200, {"agents": agents, "messages": [], "tasks": tasks})
        if path == "/api/reports":
            return self._json(200, {"items": []})
        if path == "/api/whoami":
            return self._json(200, {"actor": "pickle1", "role": "agent"})
        if path == "/api/messages":
            return self._json(200, {"messages": []})
        return self._json(404, {"error": "not found"})

    def do_POST(self):
        return self._json(201, {"ok": True})

    def do_PATCH(self):
        return self._json(200, {"ok": True})


def mock_server():
    class Q(socketserver.ThreadingTCPServer):
        allow_reuse_address = True

    httpd = Q(("127.0.0.1", MOCK_PORT), MockApi)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


VISIBLE_CHIP_OVERLAP_JS = """() => {
  const vis = el => el && !el.hidden && getComputedStyle(el).display !== 'none';
  const chips = [...document.querySelectorAll('.hq-actor')]
    .filter(a => !a.classList.contains('is-away'))
    .map(a => a.querySelector('.hq-actor__chip')).filter(vis)
    .map(c => c.getBoundingClientRect());
  const tags = [...document.querySelectorAll('.hq-actor')]
    .filter(a => !a.classList.contains('is-away'))
    .map(a => a.querySelector('.hq-actor__tag')).filter(t => t && getComputedStyle(t).display !== 'none')
    .map(t => t.getBoundingClientRect());
  const hit = (a, b) => (Math.min(a.right,b.right)-Math.max(a.left,b.left) > 1)
                     && (Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top) > 1);
  let cc = 0, ct = 0;
  for (let i=0;i<chips.length;i++) for (let j=i+1;j<chips.length;j++) if (hit(chips[i],chips[j])) cc++;
  chips.forEach(c => tags.forEach(t => { if (hit(c,t)) ct++; }));
  return { chips: chips.length, chipChip: cc, chipTag: ct };
}"""


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    s1 = static_server()
    s2 = mock_server()
    console, pageerrors = [], []

    def wire(page):
        page.on("console", lambda m: console.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: pageerrors.append(str(e)))

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ───────────────────────── PC ─────────────────────────
        ctx = browser.new_context(viewport={"width": 1536, "height": 794}, device_scale_factor=1)
        page = ctx.new_page()
        wire(page)
        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=15000)
        page.wait_for_timeout(2000)

        # 1) 브리핑 배너
        bar = page.locator("#briefBar")
        check("브리핑: 배너 표시", bar.is_visible())
        title = page.inner_text("#briefTitle")
        check("브리핑: 오늘 챙길 5건 제목", "5건" in title and "지훈" in title, title)
        chips = page.locator("#briefChips .brief__chip")
        check("브리핑: 배지 5 + 실시간 결재 1", chips.count() == 6, chips.count())
        check("브리핑: 마감 임박 D-2 배지", page.locator('#briefChips [data-tone="urgent"]').count() >= 1,
              page.locator('#briefChips [data-tone="urgent"]').inner_text() if page.locator('#briefChips [data-tone="urgent"]').count() else "")
        check("브리핑: 실시간 결재 배지 값", page.locator('#briefChips [data-live="approval"]').inner_text().strip() in ("0", "1", "2"),
              page.locator('#briefChips [data-live="approval"]').inner_text())
        page.screenshot(path=str(OUT / "pc-brief.png"))

        # 2) 배지 → 탭 이동
        page.locator('#briefChips .brief__chip[data-tab="reports"]').first.click()
        page.wait_for_timeout(500)
        check("브리핑: 배지 클릭 → 보고함 이동",
              page.locator('#viewReports').is_visible())
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(700)

        # 3) 사옥 퀵 핀
        pins = page.locator(".hq-pin")
        check("핀: 사옥에 6개", pins.count() == 6, pins.count())
        page.screenshot(path=str(OUT / "pc-building.png"))
        page.locator('.hq-pin[data-pin="b.system"]').click()
        page.wait_for_timeout(1200)
        check("핀: 2F 시스템실 → 2F 이동", page.evaluate("HQEngine.getFloor()") == "2f",
              page.evaluate("HQEngine.getFloor()"))
        check("핀: 층마다 3개", page.locator(".hq-pin").count() == 3, page.locator(".hq-pin").count())
        page.screenshot(path=str(OUT / "pc-2f.png"))

        # 4) 역할 분신
        roles = page.evaluate("HQEngine.roles()")
        by_floor = {}
        for r in roles:
            by_floor.setdefault(r["floor"], []).append(r)
        check("역할: 18개 편제", len(roles) == 18, len(roles))
        check("역할: 층별 3·9·6 배치",
              len(by_floor.get("3f", [])) == 3 and len(by_floor.get("2f", [])) == 9 and len(by_floor.get("1f", [])) == 6,
              {k: len(v) for k, v in by_floor.items()})
        vis = page.evaluate("""() => [...document.querySelectorAll('.hq-role[data-floor="2f"]')]
          .filter(n => !n.hidden).length""")
        check("역할: 2F 9명 화면 표시", vis == 9, vis)
        tags2f = page.evaluate("""() => [...document.querySelectorAll('.hq-role[data-floor="2f"] .hq-role__tag')]
          .filter(t => getComputedStyle(t).display !== 'none' && !t.hidden).map(t => t.textContent.trim())""")
        check("역할: 이름표에 역할명 표시", any("배포" in t for t in tags2f) and any("QA" in t for t in tags2f), tags2f)

        page.click('.hq-tab[data-floor="1f"]')
        page.wait_for_timeout(1200)
        waiting = page.evaluate("""() => [...document.querySelectorAll('.hq-role[data-floor="1f"]')]
          .filter(n => n.dataset.state === 'waiting').length""")
        check("역할: 미연결 계정은 연결대기 상태", waiting == 6, waiting)
        page.screenshot(path=str(OUT / "pc-1f.png"))

        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_timeout(1200)
        page.screenshot(path=str(OUT / "pc-3f.png"))

        # 5) 상태 칩
        chip_texts = page.evaluate("""() => [...document.querySelectorAll('.hq-actor__chip')]
          .filter(c => !c.hidden).map(c => c.textContent.trim())""")
        check("칩: 3F에서도 칩 표시", len(chip_texts) >= 2, chip_texts)
        check("칩: 업무 요약이 비어 있지 않음", all(t for t in chip_texts), chip_texts)
        overlap = page.evaluate(VISIBLE_CHIP_OVERLAP_JS)
        check("칩: 이름표와 겹침 0", overlap["chipTag"] == 0, overlap)
        check("칩: 칩끼리 겹침 0", overlap["chipChip"] == 0, overlap)

        # 6) 실시간(로컬) — 업무를 바꾸면 칩과 역할 분신이 즉시 바뀐다
        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(400)
        page.fill('[data-task-input="pickle1"]', "Pages 배포 캐시 갱신")
        page.click('[data-task-save="pickle1"]')
        page.wait_for_timeout(500)
        page.click('.modebar__btn[data-view="map"]')
        page.click('.hq-tab[data-floor="2f"]')
        page.wait_for_timeout(1000)
        chip1 = page.evaluate("""() => { const a=document.querySelector('.hq-actor[data-id="pickle1"] .hq-actor__chip');
          return a ? a.textContent.trim() : ''; }""")
        check("실시간: 업무 변경이 칩에 즉시 반영", "Pages 배포" in chip1, chip1)
        role_deploy = page.evaluate("""() => (HQEngine.roles().find(r => r.id === 'pickle1.deploy') || {})""")
        check("실시간: 역할 분신이 실제 업무를 집어 듦", str(role_deploy.get("text", "")).startswith("「"),
              role_deploy.get("text"))
        pulse = page.evaluate("""() => !!document.querySelector('.hq-actor[data-id="pickle1"] .hq-actor__chip.is-flash')""")
        check("실시간: 역할 칩이 실제 업무 문장으로 갱신", "배포" in str(role_deploy.get("text", "")),
              role_deploy.get("text"))

        # 7) 결재 카운트 → 핀·배지 실데이터 연동
        page.click('.modebar__btn[data-view="approval"]')
        page.wait_for_timeout(500)
        page.click(".ldg-submit summary")
        page.fill("#apprTitle", "P7 핀 카운트 확인")
        page.select_option("#apprAuthor", "pickle1")
        page.select_option("#apprReviewer", "pickle2")
        page.click("#approvalForm button[type=submit]")
        page.wait_for_timeout(700)
        total = page.evaluate("() => HQLedger.counts().total")
        check("결재: 상신 후 대기 1", total == 1, total)
        page.click('.modebar__btn[data-view="map"]')
        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_timeout(900)
        pin_n = page.locator('.hq-pin[data-pin="3f.approval"] .hq-pin__n')
        check("핀: 결재 대기가 핀 빨간 점에 반영", pin_n.inner_text().strip() == "1",
              pin_n.inner_text())
        live = page.inner_text('#briefChips [data-live="approval"]').strip()
        check("브리핑: 실시간 결재 배지도 1", live == "1", live)

        # 8) 발화자별 채팅 색상
        page.click("#tabChat")
        page.wait_for_timeout(400)
        colors = page.evaluate("""() => {
          const out = {};
          document.querySelectorAll('#chatScroll .msg[data-sender]').forEach(m => {
            const s = m.dataset.sender;
            if (out[s]) return;
            const bub = m.querySelector('.msg__bubble');
            const badge = m.querySelector('.msg__meta b');
            out[s] = { border: getComputedStyle(bub).borderLeftColor, text: getComputedStyle(bub).color,
                       badge: getComputedStyle(badge).backgroundColor, name: badge.textContent.trim() };
          });
          return out;
        }""")
        check("채팅: 발화자 4종 이상 색상 적용", len(colors) >= 4, list(colors.keys()))
        borders = [v["border"] for v in colors.values()]
        check("채팅: 발화자마다 다른 포인트 색", len(set(borders)) == len(borders), borders)
        check("채팅: 이름 배지 + 아바타 함께 표시",
              all(v["name"] for v in colors.values()) and page.locator("#chatScroll .msg__ava").count() >= 4,
              {k: v["name"] for k, v in colors.items()})
        page.locator("#chatScroll").screenshot(path=str(OUT / "pc-chat-light.png"))
        page.click("#themeSwitch")
        page.wait_for_timeout(700)
        page.locator("#chatScroll").screenshot(path=str(OUT / "pc-chat-dark.png"))
        dark_colors = page.evaluate("""() => [...document.querySelectorAll('#chatScroll .msg[data-sender] .msg__bubble')]
          .slice(0,4).map(b => getComputedStyle(b).color)""")
        check("채팅: 다크 테마에서도 텍스트 색 유지", all(c and c != "rgba(0, 0, 0, 0)" for c in dark_colors), dark_colors)
        page.click("#themeSwitch")
        page.wait_for_timeout(300)

        # 9) PWA
        man = page.evaluate("""async () => {
          const r = await fetch('manifest.webmanifest'); if (!r.ok) return null; return await r.json();
        }""")
        check("PWA: manifest 로드", bool(man) and man.get("display") == "standalone", (man or {}).get("name"))
        icons = [i["src"] for i in (man or {}).get("icons", [])]
        icon_ok = page.evaluate("""async (srcs) => {
          const out = [];
          for (const s of srcs) { const r = await fetch(s); out.push([s, r.status, r.headers.get('content-type')]); }
          return out;
        }""", icons)
        check("PWA: 아이콘 3종 응답", len(icon_ok) >= 3 and all(x[1] == 200 and "image/png" in (x[2] or "") for x in icon_ok), icon_ok)
        apple = page.evaluate("""async () => { const r = await fetch('assets/apple-touch-icon.png'); return [r.status, r.headers.get('content-type')]; }""")
        check("PWA: 애플 터치 아이콘 200", apple[0] == 200 and "image/png" in (apple[1] or ""), apple)
        metas = page.evaluate("""() => ({
          capable: (document.querySelector('meta[name="apple-mobile-web-app-capable"]') || {}).content,
          title: (document.querySelector('meta[name="apple-mobile-web-app-title"]') || {}).content,
          theme: (document.querySelector('meta[name="theme-color"]') || {}).content,
          link: !!document.querySelector('link[rel="apple-touch-icon"]'),
          manifest: !!document.querySelector('link[rel="manifest"]')
        })""")
        check("PWA: 메타·링크 태그", metas["capable"] == "yes" and metas["title"] and metas["link"] and metas["manifest"],
              metas)

        check("PC: 콘솔 오류 0", len(console) == 0, console[:4])
        check("PC: 페이지 예외 0", len(pageerrors) == 0, pageerrors[:4])
        ctx.close()

        # ───────────────── 서버 폴링 실시간(가짜 API) ─────────────────
        console.clear()
        pageerrors.clear()
        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
        api = ctx2.new_page()
        wire(api)
        api.add_init_script("""
          localStorage.setItem('pickle-hq:config:v1', JSON.stringify({
            mode:'office_api',
            office:{baseUrl:'http://127.0.0.1:%d', key:'test-key', pollMs:1000},
            supabase:{url:'',key:'',table:'hq_state',rowId:'main'},
            firebase:{url:'',path:'hq'}
          }));
        """ % MOCK_PORT)
        api.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        api.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=15000)
        api.wait_for_timeout(2500)
        api.click('.hq-tab[data-floor="2f"]')
        api.wait_for_timeout(1500)
        first = api.evaluate("""() => { const a=document.querySelector('.hq-actor[data-id="pickle1"] .hq-actor__chip');
          return a ? a.textContent.trim() : ''; }""")
        api.wait_for_function("""() => { const a=document.querySelector('.hq-actor[data-id="pickle1"] .hq-actor__chip');
          return a && a.textContent.indexOf('실시간 갱신') >= 0; }""", timeout=15000)
        second = api.evaluate("""() => document.querySelector('.hq-actor[data-id="pickle1"] .hq-actor__chip').textContent.trim()""")
        check("실시간(서버 폴링): task_summary 변경이 새로고침 없이 칩에 반영",
              second != first and "실시간 갱신" in second, [first, second])
        api.wait_for_timeout(2500)
        role2 = api.evaluate("""() => (HQEngine.roles().find(r => r.id === 'pickle1.deploy') || {})""")
        check("실시간(서버 폴링): 새 업무가 역할 분신에 붙음", "배포" in str(role2.get("text", "")), role2.get("text"))
        api.screenshot(path=str(OUT / "pc-api-live.png"))
        check("API: 콘솔 오류 0", len(console) == 0, console[:4])
        ctx2.close()

        # ───────────────────────── 모바일 ─────────────────────────
        console.clear()
        pageerrors.clear()
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                   is_mobile=True, has_touch=True)
        m = mctx.new_page()
        wire(m)
        m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        m.wait_for_timeout(2400)
        check("모바일: 가로 잘림 0", m.evaluate("document.documentElement.scrollWidth") <= 390,
              m.evaluate("document.documentElement.scrollWidth"))
        check("모바일: 브리핑 배너 표시", m.locator("#briefBar").is_visible())
        m.screenshot(path=str(OUT / "mobile-brief.png"))
        m.click('.hq-tab[data-floor="2f"]')
        m.wait_for_timeout(1400)
        mchips = m.evaluate("""() => [...document.querySelectorAll('.hq-actor__chip')].filter(c => !c.hidden).length""")
        check("모바일: 칩은 선택·상위 작업자만", mchips <= 2, mchips)
        mtags = m.evaluate("""() => { const t = document.querySelector('.hq-actor__tag'); return t ? getComputedStyle(t).display : 'none'; }""")
        check("모바일: 이름표 숨김 유지", mtags == "none", mtags)
        check("모바일: 퀵 핀 3개", m.locator(".hq-pin").count() == 3, m.locator(".hq-pin").count())
        check("모바일: 실시간 활동 스트립 표시", m.locator(".hq-livefeed").is_visible()
              and m.locator(".hq-livefeed__i").count() >= 1, m.locator(".hq-livefeed__i").count())
        m.screenshot(path=str(OUT / "mobile-2f.png"))
        m.locator('.hq-strip__item[data-actor="pickle1"]').click()
        m.wait_for_timeout(700)
        sel_chip = m.evaluate("""() => [...document.querySelectorAll('.hq-actor__chip')].filter(c => !c.hidden).length""")
        check("모바일: 선택하면 해당 칩 노출", sel_chip >= 1, sel_chip)
        m.screenshot(path=str(OUT / "mobile-select.png"))
        m.click('.hq-detail [data-act="close"]')
        m.wait_for_timeout(300)
        m.click("#tabChat")
        m.wait_for_timeout(400)
        mcolor = m.evaluate("""() => {
          const el = document.querySelector('#chatScroll .msg[data-sender] .msg__bubble');
          return el ? { b: getComputedStyle(el).borderLeftColor, t: getComputedStyle(el).color } : null;
        }""")
        check("모바일: 채팅 발화자 색 적용", bool(mcolor) and mcolor["b"] != "rgba(0, 0, 0, 0)", mcolor)
        m.locator("#chatScroll").screenshot(path=str(OUT / "mobile-chat.png"))
        check("모바일: 가로 잘림 0 (채팅)", m.evaluate("document.documentElement.scrollWidth") <= 390,
              m.evaluate("document.documentElement.scrollWidth"))
        check("모바일: 콘솔 오류 0", len(console) == 0, console[:4])
        check("모바일: 페이지 예외 0", len(pageerrors) == 0, pageerrors[:4])
        mctx.close()
        browser.close()

    s1.shutdown()
    s2.shutdown()

    fails = [r for r in RESULTS if not r[1]]
    print("\n==== RESULT %d/%d pass ====" % (len(RESULTS) - len(fails), len(RESULTS)))
    for n, ok, d in fails:
        print("FAILED:", n, "·", d)
    print("screenshots:", OUT)
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
