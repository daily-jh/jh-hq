#!/usr/bin/env python3
"""P5~P6 검증 — 조직도·결재함·보고함·한도·모바일·회귀.

실행:
    LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu \
      python3 tools/verify-p5p6.py

로컬 HTTP 서버를 띄우고 Playwright Chromium 으로 PC(1536×794)·모바일(390×844)을
직접 조작한다. 스크린샷은 docs/p5-p6/ 에 저장하고, 실패 항목은 재현 절차와 함께 출력한다.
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
OUT = ROOT / "docs" / "p5-p6"
PORT = 8130
MOCK_PORT = 8131

RESULTS = []


# ── P7 QA Major(D1~D4) 회귀 검사 ──────────────────────────────
BRIEF_FIT_JS = """() => {
  const bar = document.querySelector('#briefBar');
  const title = document.querySelector('#briefTitle');
  const chips = [...document.querySelectorAll('#briefChips .brief__chip')];
  const acts = [...document.querySelectorAll('#briefActs .brief__act')];
  const br = bar.getBoundingClientRect();
  const inside = el => { const r = el.getBoundingClientRect();
    return r.left >= br.left - 0.5 && r.right <= br.right + 0.5 && r.top >= br.top - 0.5 && r.bottom <= br.bottom + 0.5; };
  return {
    vw: window.innerWidth, barH: Math.round(br.height),
    titleClipped: title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1,
    chips: chips.length, chipsInside: chips.filter(inside).length,
    acts: acts.length,
    actsVisible: acts.filter(a => getComputedStyle(a).display !== 'none' && a.getBoundingClientRect().width > 0).length,
    actsInside: acts.filter(inside).length
  };
}"""

TCARD_CONTRAST_JS = """() => {
  const rgb = c => { const m = String(c).match(/[\\d.]+/g); return m ? m.slice(0,3).map(Number) : null; };
  const lum = ([r,g,b]) => { const f = v => { v/=255; return v<=0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
    return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b); };
  const ratio = (a,b) => { const L1=lum(a), L2=lum(b); const hi=Math.max(L1,L2), lo=Math.min(L1,L2); return (hi+0.05)/(lo+0.05); };
  const bgOf = el => { let n = el; while (n && n !== document.documentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundColor && !/rgba\\(0, 0, 0, 0\\)/.test(s.backgroundColor)) { const v = rgb(s.backgroundColor); if (v) return v; }
      n = n.parentElement; } return [255,255,255]; };
  return [...document.querySelectorAll('.tcard__title')].filter(e => e.getBoundingClientRect().width > 0)
    .map(e => ({ text: e.textContent.trim().slice(0, 18), color: getComputedStyle(e).color,
                 ratio: +ratio(rgb(getComputedStyle(e).color), bgOf(e)).toFixed(2) }));
}"""

ROLE_HIT_JS = """(floor) => [...document.querySelectorAll('.hq-role[data-floor="' + floor + '"]')]
  .filter(n => !n.hidden).map(n => {
    const img = n.querySelector('.hq-role__img');
    const r = img.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
    return { role: n.dataset.role, own: !!(hit && (hit === n || n.contains(hit))) };
  })
"""

FAB_CLEAR_JS = """() => {
  const fab = document.querySelector('#chatJump');
  const send = document.querySelector('#chatSend') || document.querySelector('#viewChat .send');
  const input = document.querySelector('#chatInput');
  const inside = (el, x, y) => { const e = document.elementFromPoint(x, y); return !!(e && el && (e === el || el.contains(e))); };
  const mid = el => { const r = el.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; };
  const fr = fab ? fab.getBoundingClientRect() : null, sr = send.getBoundingClientRect();
  return {
    fabDisplay: fab ? getComputedStyle(fab).display : 'missing',
    overlapSend: !!(fr && sr && Math.min(fr.right, sr.right) - Math.max(fr.left, sr.left) > 1 &&
      Math.min(fr.bottom, sr.bottom) - Math.max(fr.top, sr.top) > 1),
    sendHit: inside(send, ...mid(send)), inputHit: inside(input, ...mid(input))
  };
}"""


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
    """서버 업그레이드 전 상태 재현: /api/state 는 200, /api/reports 는 401."""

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
            return self._json(200, {
                "agents": [
                    {"id": "pickle1", "name": "피클1", "role": "시스템운영", "status": "working", "task_summary": "테스트 상태"},
                    {"id": "pickle2", "name": "피클2", "role": "독립QA", "status": "idle", "task_summary": "대기"},
                ],
                "messages": [], "tasks": [],
            })
        if path == "/api/reports":
            return self._json(401, {"error": "unauthorized"})
        return self._json(401, {"error": "unauthorized"})


def mock_server():
    class Q(socketserver.ThreadingTCPServer):
        allow_reuse_address = True

    httpd = Q(("127.0.0.1", MOCK_PORT), MockApi)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    s1 = static_server()
    s2 = mock_server()
    console, pageerrors = [], []
    failed_requests = []

    def wire(page):
        page.on("console", lambda m: console.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: pageerrors.append(str(e)))
        page.on("requestfailed", lambda r: failed_requests.append(r.url))

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ───────────────────────── PC ─────────────────────────
        ctx = browser.new_context(viewport={"width": 1536, "height": 794}, device_scale_factor=1)
        page = ctx.new_page()
        wire(page)
        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=15000)
        page.wait_for_timeout(1800)
        page.screenshot(path=str(OUT / "pc-map.png"))

        # 조직도
        page.click('.modebar__btn[data-view="org"]')
        page.wait_for_function("document.querySelectorAll('.org-acct').length===6", timeout=8000)
        page.wait_for_timeout(400)
        accounts = page.locator(".org-acct").count()
        roles = page.locator(".org-role").count()
        real = page.locator(".org-acct .obadge--real").count()
        virt = page.locator(".org-role .obadge--virtual").count()
        pend = page.locator(".org-acct .obadge--pending").count()
        check("조직도: 실제 계정 카드 6", accounts == 6, accounts)
        check("조직도: 가상 역할 18", roles == 18, roles)
        check("조직도: 실제 계정 배지 6", real == 6, real)
        check("조직도: 가상 역할 배지 18", virt == 18, virt)
        check("조직도: 연결대기 배지 ≥1", pend >= 1, pend)
        page.screenshot(path=str(OUT / "pc-org.png"))
        page.click('.org-acct[data-acct="claude"] .org-acct__head')
        page.wait_for_timeout(350)
        detail_text = page.inner_text("#orgDetail")
        check("조직도 상세: 오프라인 상위 계정 자동 배정 차단", "자동 배정 차단" in detail_text, detail_text[:60])
        page.screenshot(path=str(OUT / "pc-org-detail.png"))
        page.click('.org-role[data-org-role="claude.fe"]')
        page.wait_for_timeout(250)
        role_text = page.inner_text("#orgDetail")
        check("조직도 상세: 가상 역할은 상위 계정 종속 표시", "상위 계정" in role_text and "가상 역할" in role_text,
              role_text[:60])
        page.screenshot(path=str(OUT / "pc-org-role.png"))

        # 결재함
        page.click('.modebar__btn[data-view="approval"]')
        page.wait_for_timeout(500)
        check("결재함: 초기 대기 0 + 파일 카탈로그 안내", page.inner_text("#apprPending").strip() == "0"
              and "파일 카탈로그" in page.inner_text("#apprSource"))
        check("결재함: 처리 이력에 TASK-12 보관본", page.locator(".appr--archived").count() >= 1,
              page.locator(".appr--archived").count())
        page.screenshot(path=str(OUT / "pc-approval-empty.png"))

        # 상신
        page.click(".ldg-submit summary")
        page.fill("#apprTitle", "12월 온천 숙소 비교 보고")
        page.fill("#apprTask", "TASK-13")
        page.select_option("#apprAuthor", "jihun")
        page.select_option("#apprReviewer", "pickle2")
        page.fill("#apprDept", "3F 대표실")
        page.fill("#apprNote", "12/18~20 2인 후보 3곳 비교")
        page.click("#approvalForm button[type=submit]")
        page.wait_for_timeout(500)
        check("결재함: 상신 후 검수 대기 1", page.inner_text("#apprQa").strip() == "1",
              page.inner_text("#apprQa"))
        check("결재함: 탭 배지 표시", page.locator("#approvalBadge").is_visible())
        page.screenshot(path=str(OUT / "pc-approval-submitted.png"))

        # 작성자 자체 QA 차단: 대표(작성자)가 QA 시도
        page.click('.appr--qa_pending [data-qa="pass"]')
        page.wait_for_timeout(300)
        toast = page.inner_text("#toast")
        check("권한: 작성자 자체 QA 차단", "작성자는 자기 산출물의 QA" in toast, toast)
        check("권한: 자체 QA 시도 후에도 검수 대기 유지", page.inner_text("#apprQa").strip() == "1")

        # 검수자로 QA 통과
        page.select_option("#ledgerActor", "pickle2")
        page.wait_for_timeout(200)
        page.click('.appr--qa_pending [data-qa="pass"]')
        page.wait_for_timeout(400)
        check("QA: 검수자 통과 후 결재 대기 1", page.inner_text("#apprPending").strip() == "1",
              page.inner_text("#apprPending"))
        page.screenshot(path=str(OUT / "pc-approval-qa-passed.png"))

        # 비대표 승인 차단
        page.click('.appr--approval_pending [data-decide="approve"]')
        page.wait_for_timeout(300)
        dlg_text = page.inner_text("#decisionHint") if page.locator("#decisionDialog[open]").count() else ""
        page.click("#decisionSubmit")
        page.wait_for_timeout(400)
        err = page.inner_text("#decisionErr") if not page.locator("#decisionErr").is_hidden() else ""
        check("권한: 비대표 승인 403 차단", "403" in err, err or dlg_text)
        check("권한: 차단 후에도 결재 대기 유지", page.inner_text("#apprPending").strip() == "1")
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)

        # 대표 승인
        done0 = int(page.inner_text("#apprDone"))
        page.select_option("#ledgerActor", "jihun")
        page.wait_for_timeout(200)
        page.click('.appr--approval_pending [data-decide="approve"]')
        page.wait_for_timeout(300)
        page.fill("#decisionReason", "확인했습니다. 이 버전으로 고정합니다.")
        page.click("#decisionSubmit")
        page.wait_for_timeout(500)
        check("결재: 승인 후 결재 대기 0 · 처리 완료 +1",
              page.inner_text("#apprPending").strip() == "0" and int(page.inner_text("#apprDone")) == done0 + 1,
              page.inner_text("#apprPending") + "/" + page.inner_text("#apprDone") + f" (before {done0})")
        check("결재: 승인 카드에 이력 기록", page.locator(".appr--approved .appr__hist li").count() >= 2)
        page.screenshot(path=str(OUT / "pc-approval-approved.png"))

        # 두 번째 안건 — 반려 사유 필수
        page.fill("#apprTitle", "12월 온천 숙소 예약 요청")
        page.fill("#apprTask", "TASK-14")
        page.select_option("#apprAuthor", "jihun")
        page.select_option("#apprReviewer", "pickle2")
        page.click("#approvalForm button[type=submit]")
        page.wait_for_timeout(400)
        page.select_option("#ledgerActor", "pickle2")
        page.click('.appr--qa_pending [data-qa="pass"]')
        page.wait_for_timeout(400)
        page.select_option("#ledgerActor", "jihun")
        page.click('.appr--approval_pending [data-decide="reject"]')
        page.wait_for_timeout(300)
        page.click("#decisionSubmit")
        page.wait_for_timeout(300)
        check("반려: 사유 없으면 거부", not page.locator("#decisionErr").is_hidden(),
              page.inner_text("#decisionErr") if not page.locator("#decisionErr").is_hidden() else "")
        page.fill("#decisionReason", "숙소 후보 가격 비교가 빠졌습니다. 3곳 비교표를 붙여 주세요.")
        page.click("#decisionSubmit")
        page.wait_for_timeout(500)
        check("반려: 사유와 함께 반려 처리", page.locator(".appr--rejected").count() >= 1)
        hist = page.inner_text(".appr--rejected .appr__hist")
        check("반려: 사유가 이력에 남음", "비교표" in hist, hist[:80])
        page.screenshot(path=str(OUT / "pc-approval-rejected.png"))

        # 작성자≠검수자 강제
        page.fill("#apprTitle", "자체 QA 시도")
        page.select_option("#apprAuthor", "pickle2")
        page.select_option("#apprReviewer", "pickle2")
        page.click("#approvalForm button[type=submit]")
        page.wait_for_timeout(300)
        toast = page.inner_text("#toast")
        check("상신: 작성자=검수자 거부", "작성자와 검수자는 달라야" in toast, toast)

        # 보고함
        page.click('.modebar__btn[data-view="reports"]')
        page.wait_for_timeout(500)
        total = page.locator(".rep").count()
        check("보고함: 목록 표시", total >= 4, total)
        page.screenshot(path=str(OUT / "pc-reports.png"))
        page.click('.lfilter[data-cat="검수"]')
        page.wait_for_timeout(300)
        check("보고함: 검수 필터", page.locator(".rep").count() == 3, page.locator(".rep").count())
        page.click('.lfilter[data-cat="전체"]')
        page.fill("#reportSearch", "TASK-12")
        page.wait_for_timeout(350)
        check("보고함: 검색", page.locator(".rep").count() >= 3, page.locator(".rep").count())
        before = int(page.inner_text("#reportUnread"))
        page.click('.rep:nth-child(1) .rep__btn')
        page.wait_for_timeout(350)
        after = int(page.inner_text("#reportUnread"))
        check("보고함: 열면 읽음 처리", after == before - 1, f"{before}→{after}")
        page.fill("#reportSearch", "")
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT / "pc-reports-detail.png"))

        # AI 한도
        page.click('.modebar__btn[data-view="quota"]')
        page.wait_for_timeout(500)
        states = page.eval_on_selector_all(".qrow__bar", "els=>els.map(e=>e.dataset.quotaState)")
        check("한도: 행마다 상태 구분", all(s for s in states) and len(states) >= 6, states)
        quota_text = page.inner_text(".quota")
        check("한도: 하드코딩 비율 없음", "%" not in quota_text, "%" in quota_text)
        page.screenshot(path=str(OUT / "pc-quota.png"))

        # 회의실 7명 태그
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(300)
        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_timeout(700)
        page.click('[data-meeting-btn]')
        page.wait_for_function("document.querySelectorAll('.hq-actor[data-status=meeting]').length>=7", timeout=45000)
        page.wait_for_function(
            "window.HQEngine && document.querySelectorAll('.hq-actor[data-status=meeting][data-state=meeting]').length>=7",
            timeout=60000)
        page.wait_for_timeout(800)
        focus = page.evaluate("HQEngine.getMeetFocus()")
        check("대회의실: 회의 인원 3명 이상이면 자동 확대", focus is True, focus)
        overlaps = page.evaluate("""() => {
          const tags=[...document.querySelectorAll('.hq-actor[data-status="meeting"] .hq-actor__tag')]
            .filter(t=>getComputedStyle(t).display!=='none');
          const r=tags.map(t=>t.getBoundingClientRect());
          const bad=[];
          for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){
            const a=r[i],b=r[j];
            const w=Math.min(a.right,b.right)-Math.max(a.left,b.left);
            const h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
            if(w>1&&h>1) bad.push([i,j,Math.round(w),Math.round(h)]);
          }
          return {n:r.length,bad};
        }""")
        check("대회의실: 7명 이름표 겹침 0", overlaps["n"] == 7 and len(overlaps["bad"]) == 0, overlaps)
        page.screenshot(path=str(OUT / "pc-meeting-focus.png"))
        page.click(".hq-meetfocus")
        page.wait_for_timeout(600)
        check("대회의실: 확대 끄기", page.evaluate("HQEngine.getMeetFocus()") is False)
        page.screenshot(path=str(OUT / "pc-meeting-normal.png"))
        page.click('[data-meeting-btn]')
        page.wait_for_timeout(2500)

        # QA 지적 1: 다른 층 배우가 클릭을 가로채지 않는지
        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_timeout(700)
        away_pe = page.evaluate("() => { const a=[...document.querySelectorAll('.hq-actor.is-away')]; return a.length ? a.map(x=>getComputedStyle(x.querySelector('img')).pointerEvents) : ['none']; }")
        check("QA: 다른 층 배우 pointer-events 차단", all(x == 'none' for x in away_pe), away_pe)

        # QA 지적 2: 같은 층 좌석 이동 시 --h 갱신
        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(300)
        page.click('[data-set-status="idle"][data-member="jihun"]')
        page.wait_for_timeout(400)
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(200)
        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_function("document.querySelector('.hq-actor[data-id=jihun][data-state=rest]')", timeout=30000)
        page.wait_for_timeout(900)
        h_rest = page.eval_on_selector('.hq-actor[data-id="jihun"]', "e=>getComputedStyle(e).getPropertyValue('--h').trim()")
        img_w = page.eval_on_selector('.hq-actor[data-id="jihun"] img', "e=>e.getBoundingClientRect().width")
        check("QA: 좌석 이동 후 --h 갱신(라운지)", abs(float(h_rest) - 0.115) < 0.004, (h_rest, round(img_w, 1)))
        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(200)
        page.click('[data-set-status="busy"][data-member="jihun"]')
        page.wait_for_timeout(400)
        page.click('.modebar__btn[data-view="map"]')
        page.click('.hq-tab[data-floor="3f"]')
        page.wait_for_function("document.querySelector('.hq-actor[data-id=jihun][data-state=working]')", timeout=30000)
        page.wait_for_timeout(900)
        h_desk = page.eval_on_selector('.hq-actor[data-id="jihun"]', "e=>getComputedStyle(e).getPropertyValue('--h').trim()")
        check("QA: 좌석 복귀 후 --h 갱신(데스크)", abs(float(h_desk) - 0.158) < 0.004, h_desk)

        # QA 지적 3: 사옥 층 요약 카드 잘림 0
        page.click('.hq-tab[data-floor="building"]')
        page.wait_for_timeout(800)
        clip = page.evaluate("() => { const f=document.querySelector('.hq-frame').getBoundingClientRect(); return [...document.querySelectorAll('.hq-bandcard')].map(c=>{ const r=c.getBoundingClientRect(); return {bottom:Math.round(r.bottom), frameBottom:Math.round(f.bottom), clip:Math.round(r.bottom-(f.bottom-4))}; }); }")
        check("QA: 사옥 요약 카드 하단 잘림 0(PC)", all(x["clip"] <= 0 for x in clip), clip)

        LABEL_OVERLAP_JS = """() => {
          const tags=[...document.querySelectorAll('.hq-actor')]
            .filter(a=>!a.classList.contains('is-away') && getComputedStyle(a).opacity!=='0')
            .map(a=>({id:a.dataset.id,t:a.querySelector('.hq-actor__tag')}))
            .filter(x=>x.t && getComputedStyle(x.t).display!=='none');
          const r=tags.map(x=>({id:x.id,b:x.t.getBoundingClientRect()}));
          const bad=[];
          for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){
            const a=r[i].b,b=r[j].b;
            const w=Math.min(a.right,b.right)-Math.max(a.left,b.left);
            const h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
            if(w>1&&h>1) bad.push([r[i].id,r[j].id,Math.round(w),Math.round(h)]);
          }
          return {n:r.length,bad};
        }"""
        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(300)
        for mid in ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini']:
            page.click('[data-set-status="idle"][data-member="%s"]' % mid)
            page.wait_for_timeout(120)
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(300)
        lounge_bad = {}
        for fl in ['3f', '2f', '1f']:
            page.click('.hq-tab[data-floor="%s"]' % fl)
            page.wait_for_timeout(1600)
            lounge_bad[fl] = page.evaluate(LABEL_OVERLAP_JS)
        check("QA: 라운지·문서실 이름표 겹침 0", all(len(v['bad']) == 0 for v in lounge_bad.values()), lounge_bad)
        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(200)
        for mid in ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini']:
            page.click('[data-set-status="busy"][data-member="%s"]' % mid)
            page.wait_for_timeout(120)
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(600)

        # 회귀: 채팅 · 업무 · 상태 · 메모 · 테마
        page.select_option("#senderSelect", "jihun")
        n0 = page.locator("#chatScroll .msg").count()
        page.fill("#chatInput", "@피클1 P5 검증 메시지")
        page.press("#chatInput", "Enter")
        page.wait_for_timeout(600)
        check("회귀: 채팅 전송", page.locator("#chatScroll .msg").count() > n0)

        page.click('.modebar__btn[data-view="work"]')
        page.wait_for_timeout(400)
        doing0 = int(page.inner_text("#workDoing"))
        page.click('.lane--todo .tcard [data-act="next"]')
        page.wait_for_timeout(400)
        check("회귀: 업무보드 단계 이동", int(page.inner_text("#workDoing")) == doing0 + 1)
        page.screenshot(path=str(OUT / "pc-work.png"))

        page.click('.modebar__btn[data-view="crew"]')
        page.wait_for_timeout(300)
        page.click('[data-set-status="idle"][data-member="claude"]')
        page.wait_for_timeout(300)
        check("회귀: 담당자 상태 편집", "휴식" in page.inner_text(".ccard[data-id=claude] .badge"),
              page.inner_text(".ccard[data-id=claude] .badge"))
        page.click('[data-set-status="busy"][data-member="claude"]')
        page.wait_for_timeout(300)

        page.click('.modebar__btn[data-view="memo"]')
        page.wait_for_timeout(300)
        m0 = int(page.inner_text("#memoCount"))
        page.fill("#memoInput", "P6 회귀 점검 메모")
        page.click("#memoForm button[type=submit]")
        page.wait_for_timeout(300)
        check("회귀: 메모 추가", int(page.inner_text("#memoCount")) == m0 + 1)

        page.click("#themeSwitch")
        page.wait_for_timeout(500)
        dark = page.evaluate("document.documentElement.dataset.theme")
        check("회귀: 다크 테마 전환", dark == "dark", dark)
        page.click('.modebar__btn[data-view="approval"]')
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "pc-approval-dark.png"))
        page.click("#themeSwitch")
        page.wait_for_timeout(300)

        # ── P7 QA Major(D1~D4) 회귀 ──
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(600)
        fit = page.evaluate(BRIEF_FIT_JS)
        check("P7QA D4: 1536px 브리핑 카드 잘림 0(헤드라인·배지·액션)",
              fit["barH"] > 0 and (not fit["titleClipped"]) and fit["chipsInside"] == fit["chips"]
              and fit["actsVisible"] == fit["acts"] == fit["actsInside"] > 0, fit)
        page.screenshot(path=str(OUT / "pc-brief-fit.png"), clip={"x": 0, "y": 0, "width": 1536, "height": 300})
        page.click('.modebar__btn[data-view="work"]')
        page.wait_for_timeout(400)
        tcards = page.evaluate(TCARD_CONTRAST_JS)
        low = [t for t in tcards if t["ratio"] < 4.5]
        check("P7QA D1: 라이트 업무보드 카드 제목 대비 4.5:1 이상", len(tcards) >= 3 and not low, low or tcards)
        page.screenshot(path=str(OUT / "pc-work-light.png"))
        page.click('.modebar__btn[data-view="map"]')
        page.wait_for_timeout(600)
        role_hits = []
        for f in ("3f", "2f", "1f"):
            page.click('.hq-tab[data-floor="%s"]' % f)
            page.wait_for_timeout(900)
            role_hits += page.evaluate(ROLE_HIT_JS, f)
        blocked = [h for h in role_hits if not h["own"]]
        check("P7QA D3: 역할 분신 hit-test 가 자기 자신", len(role_hits) == 18 and not blocked, blocked or len(role_hits))

        check("PC: 콘솔 오류 0", len(console) == 0, console[:5])
        check("PC: 페이지 예외 0", len(pageerrors) == 0, pageerrors[:5])
        ctx.close()

        # ─────────────────── API 폴백(401) 확인 ───────────────────
        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
        api_page = ctx2.new_page()
        wire(api_page)
        api_page.add_init_script("""
          localStorage.setItem('pickle-hq:config:v1', JSON.stringify({
            mode:'office_api',
            office:{baseUrl:'http://127.0.0.1:%d', key:'test-key', pollMs:5000},
            supabase:{url:'',key:'',table:'hq_state',rowId:'main'},
            firebase:{url:'',path:'hq'}
          }));
        """ % MOCK_PORT)
        api_page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        api_page.wait_for_timeout(3000)
        api_page.click('.modebar__btn[data-view="approval"]')
        api_page.wait_for_timeout(800)
        src = api_page.inner_text("#apprSource")
        check("API: /api/reports 401이면 파일 카탈로그로 폴백", "401" in src, src)
        api_page.click('.modebar__btn[data-view="reports"]')
        api_page.wait_for_timeout(600)
        inc = api_page.locator(".rep").filter(has_text="보고 API 미응답").count()
        check("API: 401을 장애 보고로 표시", inc >= 1, inc)
        api_page.screenshot(path=str(OUT / "pc-api-fallback.png"))
        ctx2.close()

        # ───────────────────────── 모바일 ─────────────────────────
        console.clear()          # API 폴백 시험의 401 응답 로그는 위상별로 분리한다
        pageerrors.clear()
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                   is_mobile=True, has_touch=True)
        m = mctx.new_page()
        wire(m)
        m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        m.wait_for_timeout(2200)
        check("모바일: 가로 잘림 0", m.evaluate("document.documentElement.scrollWidth") <= 390,
              m.evaluate("document.documentElement.scrollWidth"))
        check("모바일: 탭 9개 표시", m.locator(".modebar__btn:visible").count() == 9,
              m.locator(".modebar__btn:visible").count())
        btn_h = m.eval_on_selector(".modebar__btn", "e=>e.getBoundingClientRect().height")
        check("모바일: 탭 터치 44px", btn_h >= 44, btn_h)
        check("모바일: 사옥 요약 카드 숨김(겹침 제거)",
              m.eval_on_selector_all(".hq-bandcard", "els=>els.every(e=>getComputedStyle(e).display==='none')"))
        m.screenshot(path=str(OUT / "mobile-map.png"))

        m.click('.hq-tab[data-floor="3f"]')
        m.wait_for_timeout(700)
        check("모바일: 캐릭터 이름표 숨김",
              m.eval_on_selector(".hq-actor__tag", "e=>getComputedStyle(e).display") == "none")
        strip_h = m.eval_on_selector(".hq-strip__item", "e=>e.getBoundingClientRect().height")
        check("모바일: 직원 스트립 44px", strip_h >= 44, strip_h)
        m.screenshot(path=str(OUT / "mobile-3f.png"))
        m.click(".hq-strip__item:nth-child(2)")
        m.wait_for_timeout(500)
        box = m.eval_on_selector(".hq-detail", "e=>{const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,vh:innerHeight}}")
        stage_box = m.eval_on_selector(".hq-stage", "e=>{const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom}}")
        check("모바일: 상세가 무대를 덮지 않음(무대 아래 패널)", box["t"] >= stage_box["b"] - 1,
              {"panel_top": box["t"], "stage_bottom": stage_box["b"]})
        check("모바일: 상세 패널 화면 안", box["b"] <= box["vh"] + 2, box)
        m.screenshot(path=str(OUT / "mobile-sheet.png"))
        m.click('.hq-detail [data-act="close"]')
        m.wait_for_timeout(300)

        for view, name in [("org", "mobile-org.png"), ("approval", "mobile-approval.png"), ("reports", "mobile-reports.png")]:
            m.click(f'.modebar__btn[data-view="{view}"]')
            m.wait_for_timeout(600)
            m.screenshot(path=str(OUT / name))
            if view == "approval":
                ow = m.eval_on_selector(".art", "e=>e.scrollWidth-e.clientWidth")
                check("모바일: 자료실 카드 가로 넘침 0", ow <= 1, ow)
        check("모바일: 가로 잘림 0 (탭 이동 후)", m.evaluate("document.documentElement.scrollWidth") <= 390,
              m.evaluate("document.documentElement.scrollWidth"))
        # P7 QA D2 — 채팅 패널을 열면 '비서실 채팅' 버튼이 입력창·전송 버튼을 덮지 않는다
        m.click("#tabChat")
        m.wait_for_timeout(500)
        m.locator("#chatInput").scroll_into_view_if_needed()
        m.wait_for_timeout(400)
        fab = m.evaluate(FAB_CLEAR_JS)
        check("P7QA D2: 모바일 채팅에서 FAB 숨김", fab["fabDisplay"] == "none", fab)
        check("P7QA D2: 채팅 전송·입력 버튼 가림 0", (not fab["overlapSend"]) and fab["sendHit"] and fab["inputHit"], fab)
        m.screenshot(path=str(OUT / "mobile-chat-input.png"))
        check("모바일: 콘솔 오류 0", len(console) == 0, console[:5])
        check("모바일: 페이지 예외 0", len(pageerrors) == 0, pageerrors[:5])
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
