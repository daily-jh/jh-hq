#!/usr/bin/env python3
"""JH-HQ V3.1 — 캐릭터 매칭 실화면 검증(Playwright).

피클2 인계 보고서 §9 의 8가지 체크리스트를 실제 브라우저에서 재고, 캡처를 남긴다.

    LD_LIBRARY_PATH=../jhhq-libs/root/usr/lib/x86_64-linux-gnu \\
        python3 tools/v31-matching-verify.py [출력경로]

기본 출력: /workspace/downloads/v31-matching-preview
결과 요약: <출력경로>/results.json
"""
from __future__ import annotations

import http.server
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/workspace/downloads/v31-matching-preview")
LIBS = os.environ.get("JHQ_PW_LIBS") or str(Path(ROOT).parents[1] / "jhhq-libs" / "root" / "usr" / "lib" / "x86_64-linux-gnu")
if os.path.isdir(LIBS):
    os.environ["LD_LIBRARY_PATH"] = LIBS + (":" + os.environ["LD_LIBRARY_PATH"] if os.environ.get("LD_LIBRARY_PATH") else "")

from playwright.sync_api import sync_playwright  # noqa: E402

MEMBERS = {
    "busy": lambda mid, name, role, task: {"id": mid, "name": name, "role": role, "status": "busy", "task": task},
    "idle": lambda mid, name, role, task: {"id": mid, "name": name, "role": role, "status": "idle", "task": task},
    "meeting": lambda mid, name, role, task: {"id": mid, "name": name, "role": role, "status": "meeting", "task": task},
    "approval": lambda mid, name, role, task: {"id": mid, "name": name, "role": role, "status": "approval", "task": task},
    "online": lambda mid, name, role, task: {"id": mid, "name": name, "role": role, "status": "online", "task": task},
}
NAMES = {
    "jihun": ("지훈", "대표 · 최종 결재"),
    "gpt": ("GPT 부장", "운영부장 · 기획"),
    "pickle1": ("피클1", "인프라 · 보안"),
    "pickle2": ("피클2", "QA · 일정"),
    "claude": ("클로드", "FE · BE · API"),
    "notion": ("노션", "문서 · DB"),
    "gemini": ("제미나", "리서치 · 분석"),
}

QA_JS = r"""
window.__qa = {
  actor: function (id) {
    var n = document.querySelector('.hq-actor[data-id="' + id + '"]');
    if (!n) return null;
    var img = n.querySelector('img');
    var chip = n.querySelector('.hq-actor__chip');
    var dbg = (HQEngine._debug().actors.filter(function (a) { return a.id === id; })[0]) || {};
    return {
      src: img ? img.getAttribute('src') : '',
      state: n.dataset.state || '', seat: n.dataset.seat || '',
      seatKind: n.dataset.seatKind || '', evidence: n.dataset.evidence || '',
      evidenceState: n.dataset.evidenceState || '',
      chipState: chip ? chip.dataset.state : '', chipUi: chip ? (chip.dataset.uiState || '') : '',
      chipText: chip ? chip.querySelector('b').textContent : '',
      chipBg: chip ? getComputedStyle(chip).backgroundImage : '',
      flip: n.classList.contains('is-flip'),
      cur: dbg.cur || null, queue: (dbg.queue || []).join(',')
    };
  },
  settled: function () { return HQEngine._debug().actors.every(function (a) { return !a.queue.length; }); },
  positions: function () {
    return JSON.stringify(Array.prototype.map.call(document.querySelectorAll('.hq-actor img'), function (i) {
      var r = i.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y)];
    }));
  },
  seatedDeskPoses: function () {
    return HQEngine._debug().actors.filter(function (a) { return a.cur && a.cur.seatId && String(a.cur.seatId).indexOf('meet') < 0; })
      .map(function (a) { return { id: a.id, seat: a.cur.seatId, src: (document.querySelector('.hq-actor[data-id="' + a.id + '"] img') || {}).src || '' }; });
  },
  allSrcs: function () {
    return Array.prototype.map.call(document.querySelectorAll('.hq-actor img'), function (i) { return i.getAttribute('src'); });
  }
};
"""


def members(spec):
    out = []
    for mid, st, task in spec:
        name, role = NAMES[mid]
        out.append(MEMBERS[st](mid, name, role, task))
    return out


BASE = [
    ("jihun", "busy", "V3.1 캐릭터 매칭 검수"),
    ("gpt", "approval", "승인 대기 · 캐릭터 매칭 P1"),
    ("pickle1", "busy", "AWS 배포 점검"),
    ("pickle2", "busy", "Playwright 회귀 검증"),
    ("claude", "busy", "jh-hq UI 빌드"),
    ("notion", "idle", "지식센터 문서 정리"),
    ("gemini", "meeting", "전략 회의 · 리서치 공유"),
]
LOUNGE = [
    ("jihun", "idle", "잠시 휴식"),
    ("gpt", "idle", "커피 한 잔"),
    ("pickle1", "idle", "라운지 대기"),
    ("pickle2", "idle", "잠깐 쉼"),
    ("claude", "busy", "jh-hq UI 빌드"),
    ("notion", "idle", "지식센터 문서 정리"),
    ("gemini", "meeting", "전략 회의 · 리서치 공유"),
]
FULL_MEETING = [
    ("jihun", "meeting", "전사 회의"),
    ("gpt", "meeting", "전사 회의"),
    ("pickle1", "meeting", "전사 회의"),
    ("pickle2", "meeting", "전사 회의"),
    ("claude", "meeting", "전사 회의"),
    ("notion", "meeting", "전사 회의"),
    ("gemini", "meeting", "전사 회의 · 정원 초과 1명"),
]


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, *a):
        pass


def serve(port):
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def boot(pg, url):
    pg.goto(url, wait_until="domcontentloaded")
    pg.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=20000)
    pg.wait_for_timeout(400)
    pg.evaluate(QA_JS)
    # QA 는 우리가 넣은 명부로만 화면을 고정한다 — 앱의 자체 폴링 sync 가 덮어쓰지 않게 막는다
    pg.evaluate("""() => {
        if (!window.__sync) {
            window.__sync = HQEngine.sync.bind(HQEngine);
            HQEngine.sync = function () {};
        }
    }""")


def apply(pg, floor, spec):
    pg.evaluate("(f) => { HQEngine.setFloor(f); }", floor)
    pg.wait_for_timeout(200)
    pg.evaluate("(m) => { (window.__sync || HQEngine.sync)(m, []); }", members(spec))
    # 이동·착석·전환이 끝나고 그림 위치가 두 번 연속 같을 때까지 기다린다
    last = None
    for _ in range(42):
        pg.wait_for_timeout(250)
        try:
            if not pg.evaluate("() => window.__qa && __qa.settled()"):
                continue
            cur = pg.evaluate("() => __qa.positions()")
            if cur == last:
                break
            last = cur
        except Exception:
            continue
    pg.wait_for_timeout(400)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    port = free_port()
    httpd = serve(port)
    base = f"http://127.0.0.1:{port}/index.html"
    res: dict = {"base": base, "checks": {}, "shots": []}

    def shot(pg, name, clip_box=None):
        path = OUT / name
        if clip_box:
            pg.screenshot(path=str(path), clip=clip_box)
        else:
            pg.screenshot(path=str(path))
        res["shots"].append(str(path))
        return str(path)

    def stage_box(pg, x, y, w, h):
        b = pg.locator("#hqScene").bounding_box()
        return {"x": b["x"] + b["width"] * x, "y": b["y"] + b["height"] * y,
                "width": b["width"] * w, "height": b["height"] * h}

    def shot_actor(pg, actor_id, name, pad=46, up=1.9, extra_right=150, hi=False):
        """캐릭터 중심 확대 — 이름표·칩까지 함께 보이게 위쪽 여백을 더 준다."""
        clip = actor_box(pg, actor_id, pad, up, extra_right)
        if not clip:
            return None
        return shot_hi(pg, name, clip) if hi else shot(pg, name, clip)

    def actor_box(pg, actor_id, pad=46, up=1.9, extra_right=150):
        r = pg.evaluate("(a) => { var i = document.querySelector('.hq-actor[data-id=\"' + a + '\"] img');"
                        "return i ? i.getBoundingClientRect().toJSON() : null; }", actor_id)
        if not r:
            return None
        return {"x": max(0, r["x"] - pad), "y": max(0, r["y"] - pad * up),
                "width": r["width"] + pad * 2 + extra_right, "height": r["height"] + pad * (up + 0.45)}

    def shot_hi(pg, name, clip_box, dsf=3):
        """고해상도 캡처 — device_scale_factor 배율만큼 확대되므로
        전체 뷰포트를 받은 뒤 PIL 로 (clip × 배율) 만큼 잘라낸다."""
        from PIL import Image
        tmp = OUT / "_hi_tmp.png"
        pg.screenshot(path=str(tmp))
        im = Image.open(tmp)
        box = (int(clip_box["x"] * dsf), int(clip_box["y"] * dsf),
               int((clip_box["x"] + clip_box["width"]) * dsf), int((clip_box["y"] + clip_box["height"]) * dsf))
        im.crop(box).save(OUT / name)
        tmp.unlink(missing_ok=True)
        res["shots"].append(str(OUT / name))
        return str(OUT / name)

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ── PC(1536×900): 기본 상태 3개 층 ────────────────────────────────
        ctx = browser.new_context(viewport={"width": 1536, "height": 900})
        pg = ctx.new_page()
        errs: list[str] = []
        fails: list[str] = []
        aborted: list[str] = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("requestfailed", lambda r: aborted.append(r.url))
        pg.on("response", lambda r: fails.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        boot(pg, base)
        for fl in ("1f", "2f", "3f"):
            apply(pg, fl, BASE)
            shot(pg, f"pc-{fl}.png")
        res["checks"]["console_errors"] = errs
        res["checks"]["http_failures"] = fails
        res["checks"]["http_aborted"] = aborted

        # 체크1 — notion 이 1F 3인 소파에서 소파 폭 자세(rest/talk 폴백)인가
        #   allocate 는 '그 층 첫 빈 휴식석'을 준다 — 3인 소파석(1f.rest.1)을 첫 자리로 세워 실제 렌더를 본다.
        pg.evaluate("""() => {
            var s = HQEngine.seatsOf('1f');
            var i = s.findIndex(function (x) { return x.id === '1f.rest.1'; });
            if (i > 0) s.unshift(s.splice(i, 1)[0]);
        }""")
        apply(pg, "1f", LOUNGE)
        notion = pg.evaluate("() => __qa.actor('notion')")
        res["checks"]["notion_geometry"] = pg.evaluate("""() => {
            var n = document.querySelector('.hq-actor[data-id=\"notion\"]');
            var i = n && n.querySelector('img');
            var sofa = document.querySelector('.hq-obj[data-object=\"1f.lounge.sofa\"] img');
            return { seat: n && n.dataset.seat, z: n && getComputedStyle(n).zIndex,
                     img: i && i.getBoundingClientRect().toJSON(), sofa: sofa && sofa.getBoundingClientRect().toJSON(),
                     sofaZ: n && document.querySelector('.hq-obj[data-object=\"1f.lounge.sofa\"] .hq-obj__img') && getComputedStyle(document.querySelector('.hq-obj[data-object=\"1f.lounge.sofa\"]')).zIndex };
        }""")
        res["checks"]["notion_lounge"] = notion
        res["checks"]["notion_on_sofa"] = bool(
            notion and "rest.1" in (notion.get("seat") or "") and "rest/talk" in (notion.get("src") or "")
        )
        shot(pg, "pc-1f-lounge.png")
        shot_actor(pg, "notion", "pc-1f-notion-sofa-zoom.png", pad=60, up=2.4, extra_right=190)

        # 체크2 — gemini 가 대회의실에서 머그컵(rest/drink)이 아니라 rest/sofa 인가
        apply(pg, "3f", BASE)
        gem = pg.evaluate("() => __qa.actor('gemini')")
        res["checks"]["gemini_meeting"] = gem
        res["checks"]["gemini_no_mug"] = bool(gem and "rest/sofa" in (gem.get("src") or ""))
        shot(pg, "pc-3f-meeting.png")
        shot_actor(pg, "gemini", "pc-3f-meeting-zoom.png", pad=70, up=2.0, extra_right=190)

        # 체크3 — 데스크 착석 접점(확대)
        apply(pg, "3f", BASE)
        shot_actor(pg, "jihun", "pc-3f-desk-seat-zoom.png", pad=64, up=2.2, extra_right=170)
        apply(pg, "1f", BASE)
        shot_actor(pg, "notion", "pc-1f-desk-seat-zoom.png", pad=64, up=2.2, extra_right=170)

        # 체크4 — 회의 정원 6명 초과 시 데스크에 서 있는 자세가 없는가
        apply(pg, "3f", FULL_MEETING)
        desks = pg.evaluate("() => __qa.seatedDeskPoses()")
        res["checks"]["desk_standing"] = [d for d in desks if "work/present" in (d.get("src") or "")]
        res["checks"]["full_meeting_seats"] = desks
        shot(pg, "pc-3f-meeting-overflow.png")

        # 승인 대기 — 데스크에서 work/review + hqHop
        apply(pg, "3f", BASE)
        gpt = pg.evaluate("() => __qa.actor('gpt')")
        res["checks"]["gpt_approval"] = gpt
        res["checks"]["approval_uses_review"] = bool(gpt and "work/review" in (gpt.get("src") or ""))
        shot_actor(pg, "gpt", "pc-3f-approval-zoom.png", pad=64, up=2.2, extra_right=170)
        # 검증 업무 이벤트(verified) ↔ 장식 구분
        ev = [{
            "id": "evt_qa_1", "actor_id": "jihun", "task_id": "task_qa_1", "state": "reporting",
            "verified": True, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }]
        pg.evaluate("(e) => HQEngine.setEvents(e)", ev)
        pg.wait_for_timeout(700)
        jihun = pg.evaluate("() => __qa.actor('jihun')")
        res["checks"]["verified_reporting"] = jihun
        res["checks"]["verified_wired"] = bool(
            jihun and jihun.get("evidence") == "verified" and jihun.get("chipText", "").startswith("✔")
            and "work/read" in (jihun.get("src") or "")
        )
        shot_actor(pg, "jihun", "pc-3f-verified-reporting-zoom.png", pad=64, up=2.2, extra_right=170)
        pg.evaluate("() => HQEngine.setEvents([])")
        pg.wait_for_timeout(500)
        res["checks"]["after_clear"] = pg.evaluate("() => __qa.actor('jihun')")

        # 체크5·6 — 좌향 이동(미러 없음) + 착석·기상 전환 프레임
        apply(pg, "1f", LOUNGE)
        pg.evaluate("""() => { window.__seq = []; window.__flip = false;
            window.__timer = setInterval(function () {
                var n = document.querySelector('.hq-actor[data-id=\"notion\"]');
                if (!n) return;
                var img = n.querySelector('img');
                var s = img ? (img.getAttribute('src') || '') : '';
                var m = s.match(/characters\\/notion\\/(.+)$/);
                if (m && window.__seq[window.__seq.length - 1] !== m[1]) window.__seq.push(m[1]);
                if (n.classList.contains('is-flip')) window.__flip = true;
            }, 40); }""")
        pg.evaluate("(m) => (window.__sync || HQEngine.sync)(m, [])", members([("notion", "busy", "문서 정리 복귀")] + [s for s in LOUNGE if s[0] != "notion"]))
        pg.wait_for_timeout(14000)
        seq = pg.evaluate("() => { clearInterval(window.__timer); return window.__seq; }")
        flips = pg.evaluate("() => window.__flip")
        res["checks"]["notion_pose_sequence"] = seq
        res["checks"]["saw_stand_up"] = any("transition/stand-up" in s for s in seq)
        res["checks"]["saw_sit_down"] = any("transition/sit-down" in s for s in seq)
        res["checks"]["saw_walk_left"] = any("walk/left" in s for s in seq)
        res["checks"]["saw_walk_right"] = any("walk/right" in s for s in seq)
        res["checks"]["saw_walk_front"] = any("walk/front" in s for s in seq)
        res["checks"]["saw_walk_back"] = any("walk/back" in s for s in seq)
        res["checks"]["no_mirror_flip"] = not flips
        shot(pg, "pc-1f-after-move.png")

        # 좌향 걷기 확정 캡처 — 라운지(오른쪽)에서 데스크(왼쪽)로 복귀하는 동안
        pg.evaluate("(m) => (window.__sync || HQEngine.sync)(m, [])", members([("notion", "idle", "라운지 대기")] + [s for s in LOUNGE if s[0] != "notion"]))
        pg.wait_for_timeout(6000)
        pg.evaluate("(m) => (window.__sync || HQEngine.sync)(m, [])", members([("notion", "busy", "문서 정리 복귀")] + [s for s in LOUNGE if s[0] != "notion"]))
        left_src = None
        t0 = time.time()
        while time.time() - t0 < 12:
            info = pg.evaluate("() => __qa.actor('notion')")
            if info and "walk/left" in (info.get("src") or ""):
                left_src = info
                shot(pg, "pc-1f-walk-left.png")
                break
            pg.wait_for_timeout(70)
        res["checks"]["walk_left_capture"] = left_src

        # idle 깜빡임 — 서 있는 idle 에서 idle/blink 프레임이 잡히는가
        apply(pg, "1f", [("notion", "online", "대기")] + [s for s in BASE if s[0] != "notion"])
        blink = None
        t0 = time.time()
        while time.time() - t0 < 16:
            info = pg.evaluate("() => __qa.actor('notion')")
            if info and "idle/blink" in (info.get("src") or ""):
                blink = info
                break
            pg.wait_for_timeout(60)
        res["checks"]["idle_blink_seen"] = blink

        # ui/state 9종 — 상태 칩 아이콘·배경
        chips = pg.evaluate("""() => Array.prototype.map.call(document.querySelectorAll('.hq-actor__chip'), function (c) {
            return { state: c.dataset.state, ui: c.dataset.uiState || '', bg: getComputedStyle(c).backgroundImage };
        })""")
        res["checks"]["chips"] = chips
        shot(pg, "pc-chips-zoom.png", stage_box(pg, 0.05, 0.05, 0.9, 0.6))

        # 체크8 — 모션 토글(자동→저모션→끔)
        apply(pg, "2f", BASE)
        motion = []
        for _ in range(3):
            pg.click(".hq-motion")
            pg.wait_for_timeout(500)
            m = pg.evaluate("() => HQEngine.plush()")
            s1 = pg.evaluate("() => __qa.allSrcs()")
            pg.wait_for_timeout(1300)
            s2 = pg.evaluate("() => __qa.allSrcs()")
            motion.append({"mode": m, "changed": s1 != s2})
            shot(pg, f"pc-2f-motion-{m.get('motion')}.png")
        res["checks"]["motion"] = motion
        # 자동으로 되돌림
        while pg.evaluate("() => HQEngine.plush().mode") != "auto":
            pg.click(".hq-motion")
            pg.wait_for_timeout(200)

        # 체크7 — ?office=legacy 회귀 0
        pg2 = ctx.new_page()
        leg_errs: list[str] = []
        pg2.on("pageerror", lambda e: leg_errs.append(str(e)))
        pg2.goto(base + "?office=legacy", wait_until="domcontentloaded")
        pg2.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=20000)
        pg2.wait_for_timeout(800)
        pg2.evaluate("() => HQEngine.setFloor('3f')")
        pg2.wait_for_timeout(900)
        pg2.screenshot(path=str(OUT / "pc-legacy-3f.png"))
        res["shots"].append(str(OUT / "pc-legacy-3f.png"))
        res["checks"]["legacy_errors"] = leg_errs
        res["checks"]["legacy_plush"] = pg2.evaluate("() => HQEngine.plush().on")
        ctx.close()

        # ── 모바일(390×844) ────────────────────────────────────────────
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mpg = mctx.new_page()
        boot(mpg, base)
        for fl in ("1f", "2f", "3f"):
            apply(mpg, fl, BASE)
            shot(mpg, f"mo-{fl}.png")
        mchips = mpg.evaluate("""() => Array.prototype.map.call(document.querySelectorAll('.hq-actor__chip'), function (c) {
            return { state: c.dataset.state, ui: c.dataset.uiState || '', visible: !c.hidden, text: c.querySelector('b').textContent };
        })""")
        res["checks"]["mobile_chips"] = mchips
        mctx.close()

        # ── 고해상도(3배) 확대 캡처 — 자세·접점 판정용 ─────────────────
        zctx = browser.new_context(viewport={"width": 1536, "height": 900}, device_scale_factor=3)
        zpg = zctx.new_page()
        boot(zpg, base)
        zpg.evaluate("""() => {
            var s = HQEngine.seatsOf('1f');
            var i = s.findIndex(function (x) { return x.id === '1f.rest.1'; });
            if (i > 0) s.unshift(s.splice(i, 1)[0]);
        }""")
        apply(zpg, "1f", LOUNGE)
        shot_actor(zpg, "notion", "hi-1f-notion-sofa.png", pad=60, up=1.2, extra_right=150, hi=True)
        apply(zpg, "1f", [s for s in BASE if s[0] != "notion"] + [("notion", "busy", "지식센터 문서 정리")])
        shot_actor(zpg, "notion", "hi-1f-desk-seat.png", pad=60, up=1.2, extra_right=130, hi=True)
        apply(zpg, "3f", BASE)
        shot_actor(zpg, "jihun", "hi-3f-desk-ceo.png", pad=60, up=1.2, extra_right=130, hi=True)
        shot_actor(zpg, "gemini", "hi-3f-gemini-meeting.png", pad=70, up=1.2, extra_right=160, hi=True)
        shot_actor(zpg, "gpt", "hi-3f-gpt-approval.png", pad=60, up=1.2, extra_right=130, hi=True)
        zpg.evaluate("""() => { HQEngine.setEvents([{ id: 'evt_qa_1', actor_id: 'jihun', task_id: 'task_qa_1',
            state: 'reporting', verified: true, at: new Date().toISOString() }]); }""")
        zpg.wait_for_timeout(700)
        shot_actor(zpg, "jihun", "hi-3f-verified-reporting.png", pad=60, up=1.2, extra_right=130, hi=True)
        zpg.evaluate("() => HQEngine.setEvents([])")
        zctx.close()

        browser.close()
    httpd.shutdown()
    (OUT / "results.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in res["checks"].items() if k not in ("chips", "mobile_chips", "full_meeting_seats")},
                     ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
