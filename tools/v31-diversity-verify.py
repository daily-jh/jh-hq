#!/usr/bin/env python3
"""JH-HQ V3.1 — 캐릭터 다양화·복제 제거 + 미구현 가구 실화면 검증(Playwright).

    LD_LIBRARY_PATH=/workspace/jhhq-libs/root/usr/lib/x86_64-linux-gnu \\
        python3 tools/v31-diversity-verify.py [출력경로]

확인하는 것
  1) 콘솔 오류 0 · HTTP 404/5xx 0 · 요청 실패 0
  2) 화면에 같은 캐릭터가 두 번 나오지 않는다(계정 + 역할 캐릭터) — 층별·사옥 뷰
  3) 역할 자리에 계정 캐릭터가 복제되지 않는다
  4) 착석 캐릭터가 split 가구의 back < 인물 < front 사이에 그려진다(전 층 모든 좌석)
  5) 이름표가 스프라이트 투명 여백이 아니라 머리 위에 붙는다(--tpad)
  6) 바 스툴은 엉덩이를 좌판까지 올린다(--sdy)
  7) 후보 6종이 각자의 아트로 실제 렌더된다

기본 출력: /workspace/downloads/v31-diversify-preview
결과 요약: <출력경로>/results.json
"""
from __future__ import annotations

import http.server
import json
import os
import re
import socket
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/workspace/downloads/v31-diversify-preview")
LIBS = os.environ.get("JHQ_PW_LIBS") or str(Path(ROOT).parents[1] / "jhhq-libs" / "root" / "usr" / "lib" / "x86_64-linux-gnu")
if os.path.isdir(LIBS):
    os.environ["LD_LIBRARY_PATH"] = LIBS + (":" + os.environ["LD_LIBRARY_PATH"] if os.environ.get("LD_LIBRARY_PATH") else "")

from playwright.sync_api import sync_playwright  # noqa: E402

ACCOUNTS = {"jihun": "지훈", "gpt": "GPT 부장", "pickle1": "피클1", "pickle2": "피클2",
            "claude": "클로드", "notion": "노션", "gemini": "제미나"}
CANDIDATES = ["gemini-flash", "gemini-lite", "gemini-pro", "openai-astra", "openai-general", "openai-mini"]
ROLES = {"jihun": "대표 · 최종 결재", "gpt": "운영부장 · 기획", "pickle1": "인프라 · 보안",
         "pickle2": "QA · 일정", "claude": "FE · BE · API", "notion": "문서 · DB", "gemini": "리서치 · 분석"}


def members(spec):
    return [{"id": mid, "name": ACCOUNTS[mid], "role": ROLES[mid], "status": st, "task": task}
            for mid, st, task in spec]


BASE = [
    ("jihun", "busy", "V3.1 캐릭터 다양화 검수"),
    ("gpt", "busy", "통합 PR 검수 · 화면 기준"),
    ("pickle1", "busy", "AWS 배포 점검"),
    ("pickle2", "busy", "Playwright 회귀 검증"),
    ("claude", "busy", "jh-hq UI 빌드"),
    ("notion", "busy", "지식센터 문서 정리"),
    ("gemini", "busy", "전략 리서치 정리"),
]
# 1F 라운지·카페 좌석 채우기 — 스툴·소파 착석을 실제로 만든다
REST_1F = [
    ("jihun", "busy", "V3.1 캐릭터 다양화 검수"),
    ("gpt", "busy", "통합 PR 검수 · 화면 기준"),
    ("pickle1", "busy", "AWS 배포 점검"),
    ("pickle2", "busy", "Playwright 회귀 검증"),
    ("claude", "busy", "jh-hq UI 빌드"),
    ("notion", "idle", "커피 한 잔"),
    ("gemini", "idle", "자료실 휴식"),
]
MEETING = [
    ("jihun", "busy", "검수"),
    ("gpt", "busy", "운영 점검"),
    ("pickle1", "busy", "배포"),
    ("pickle2", "busy", "QA"),
    ("claude", "meeting", "설계 회의"),
    ("notion", "meeting", "문서 회의"),
    ("gemini", "meeting", "전략 회의"),
]

QA_JS = r"""
window.__qa = {
  settled: function () { return HQEngine._debug().actors.every(function (a) { return !a.queue.length; }); },
  actor: function (id) {
    var n = document.querySelector('.hq-actor[data-id="' + id + '"]');
    if (!n) return null;
    var dbg = (HQEngine._debug().actors.filter(function (a) { return a.id === id; })[0]) || {};
    return { id: id, seat: n.dataset.seat || '', seatKind: n.dataset.seatKind || '',
             state: n.dataset.state || '', cur: dbg.cur || null };
  },
  /** 화면에 실제로 그려진 캐릭터 — 계정 액터 + 역할 분신 */
  inventory: function () {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('.hq-actor'), function (n) {
      if (n.classList.contains('is-away')) return;
      var img = n.querySelector('.hq-actor__img');
      if (!img || img.hidden) return;
      var m = (img.getAttribute('src') || '').match(/characters\/([^/]+)\//);
      out.push({ kind: 'actor', owner: n.dataset.id, character: m ? m[1] : (img.getAttribute('src') || ''),
                 seat: n.dataset.seat || '', seatKind: n.dataset.seatKind || '', visible: img.getBoundingClientRect().width > 0 });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.hq-role'), function (n) {
      if (n.hidden) return;
      var img = n.querySelector('.hq-role__img');
      if (!img || img.hidden) return;
      var m = (img.getAttribute('src') || '').match(/characters\/([^/]+)\//);
      out.push({ kind: 'role', owner: n.dataset.role, parent: n.dataset.parent,
                 character: m ? m[1] : (img.getAttribute('src') || ''), seat: '', seatKind: '',
                 visible: img.getBoundingClientRect().width > 0 });
    });
    return out;
  },
  /** 착석 캐릭터의 깊이 — 소속 가구 back/front z 사이인가 */
  depth: function () {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('.hq-actor'), function (n) {
      if (n.classList.contains('is-away')) return;
      var img = n.querySelector('.hq-actor__img');
      if (!img || img.hidden) return;
      var seat = n.dataset.seat || '';
      if (!seat) return;
      var dbg = (HQEngine._debug().actors.filter(function (a) { return a.id === n.dataset.id; })[0]) || {};
      var cur = dbg.cur || {};
      if (!cur.seatId || !cur.floor) return;
      var seats = HQEngine.seatsOf(cur.floor) || [];
      var s = seats.filter(function (x) { return x.id === cur.seatId; })[0];
      if (!s) return;
      var back = document.querySelector('.hq-obj[data-object="' + s.object + '"][data-part="back"]');
      var front = document.querySelector('.hq-obj[data-object="' + s.object + '"][data-part="front"]');
      var z = parseInt(getComputedStyle(n).zIndex || '0', 10);
      out.push({ id: n.dataset.id, floor: cur.floor, seat: cur.seatId, object: s.object,
                 kind: s.kind, z: z,
                 backZ: back ? parseInt(getComputedStyle(back).zIndex || '0', 10) : null,
                 frontZ: front ? parseInt(getComputedStyle(front).zIndex || '0', 10) : null });
    });
    return out;
  },
  /** 이름표가 머리 위에 붙는가 — 실제 픽셀 위치로 잰다.
   *  스프라이트 상자는 위쪽이 투명 여백이다. 이름표 아래끝이 그 여백을 건너뛰어
   *  머리 높이에 붙으면 (이름표 아래끝 - 그림 위끝) ≈ 그림높이 × --tpad - 2px 이다. */
  tags: function () {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('.hq-actor'), function (n) {
      if (n.classList.contains('is-away')) return;
      var img = n.querySelector('.hq-actor__img');
      var tag = n.querySelector('.hq-actor__tag');
      if (!img || img.hidden || !tag) return;
      var ts = getComputedStyle(tag);
      if (ts.display === 'none' || tag.offsetWidth === 0) return;
      var cs = getComputedStyle(n);
      var tpad = parseFloat(cs.getPropertyValue('--tpad')) || 0;
      var ldy = parseFloat(cs.getPropertyValue('--ldy')) || 0;   // 겹침 회피로 올린 단계
      var sh = parseFloat(cs.getPropertyValue('--sh')) || 0;
      var ir = img.getBoundingClientRect(), tr = tag.getBoundingClientRect();
      var got = tr.bottom - ir.top;
      var want = ir.height * tpad - 2 - sh * ldy;                // --ldy 는 무대 높이 기준
      out.push({ id: n.dataset.id, seat: n.dataset.seat || '', tpad: Math.round(tpad * 1000) / 1000,
                 ldy: Math.round(ldy * 1000) / 1000,
                 imgH: Math.round(ir.height * 10) / 10,
                 got: Math.round(got * 10) / 10, want: Math.round(want * 10) / 10,
                 diff: Math.round((got - want) * 10) / 10 });
    });
    return out;
  },
  lifted: function () {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('.hq-actor'), function (n) {
      if (n.classList.contains('is-away')) return;
      var sdy = parseFloat(getComputedStyle(n).getPropertyValue('--sdy')) || 0;
      if (n.dataset.seatKind === 'rest' && Math.abs(sdy) > 0.005) out.push({ id: n.dataset.id, seat: n.dataset.seat, sdy: sdy });
    });
    return out;
  }
};
"""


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
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def boot(pg, url):
    pg.goto(url, wait_until="domcontentloaded")
    pg.wait_for_function("window.HQEngine && HQEngine.ready()", timeout=25000)
    pg.wait_for_timeout(500)
    pg.evaluate(QA_JS)
    pg.evaluate("""() => {
        if (!window.__sync) { window.__sync = HQEngine.sync.bind(HQEngine); HQEngine.sync = function () {}; }
    }""")


def apply(pg, floor, spec):
    pg.evaluate("(f) => { HQEngine.setFloor(f); }", floor)
    pg.wait_for_timeout(250)
    pg.evaluate("(m) => { (window.__sync || HQEngine.sync)(m, []); }", members(spec))
    last = None
    for _ in range(44):
        pg.wait_for_timeout(250)
        try:
            if not pg.evaluate("() => window.__qa && __qa.settled()"):
                continue
            cur = pg.evaluate("() => JSON.stringify(__qa.depth())")
            if cur == last:
                break
            last = cur
        except Exception:
            continue
    pg.wait_for_timeout(500)


def char_of(src: str) -> str:
    m = re.search(r"characters/([^/]+)/", src or "")
    return m.group(1) if m else (src or "")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    port = free_port()
    serve(port)
    base = f"http://127.0.0.1:{port}/index.html"
    res: dict = {"base": base, "checks": {}, "shots": [], "ok": True}

    def fail(name, detail):
        res["checks"].setdefault("failures", {})[name] = detail
        res["ok"] = False

    def shot(pg, name, clip=None):
        path = OUT / name
        pg.screenshot(path=str(path), clip=clip) if clip else pg.screenshot(path=str(path))
        res["shots"].append(str(path))
        return str(path)

    def box_of(pg, selector, pad=0.0, up=1.0, right=0.0):
        r = pg.evaluate("(s) => { var e = document.querySelector(s); return e ? e.getBoundingClientRect().toJSON() : null; }", selector)
        if not r:
            return None
        vp = pg.viewport_size
        x = max(0, r["x"] - pad)
        y = max(0, r["y"] - pad * up)
        w = min(vp["width"] - x, r["width"] + pad * 2 + right)
        h = min(vp["height"] - y, r["height"] + pad * (1 + up))
        return {"x": x, "y": y, "width": w, "height": h}

    def region(pg, name, cx, cy, w, h):
        """무대 좌표(0~1) 기준 확대 캡처"""
        b = pg.locator("#hqScene").bounding_box()
        clip = {"x": b["x"] + b["width"] * max(0, cx - w / 2), "y": b["y"] + b["height"] * max(0, cy - h / 2),
                "width": b["width"] * w, "height": b["height"] * h}
        return shot(pg, name, clip)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1536, "height": 900})
        pg = ctx.new_page()
        errs, fails, aborted = [], [], []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("requestfailed", lambda r: aborted.append(r.url))
        pg.on("response", lambda r: fails.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        boot(pg, base)

        inventory = {}
        depth = {}
        for fl in ("1f", "2f", "3f"):
            apply(pg, fl, REST_1F if fl == "1f" else BASE)
            shot(pg, f"pc-{fl}.png")
            inventory[fl] = pg.evaluate("() => __qa.inventory()")
            depth[fl] = pg.evaluate("() => __qa.depth()")

        # 회의·휴식 상태에서도 깊이 확인(회의 의자·소파·스툴 좌석이 채워진다)
        apply(pg, "3f", MEETING)
        depth["3f-meeting"] = pg.evaluate("() => __qa.depth()")
        shot(pg, "pc-3f-meeting.png")
        apply(pg, "2f", MEETING)
        depth["2f-meeting"] = pg.evaluate("() => __qa.depth()")
        shot(pg, "pc-2f-meeting.png")
        apply(pg, "1f", REST_1F)
        depth["1f-rest"] = pg.evaluate("() => __qa.depth()")
        res["checks"]["tags_all"] = pg.evaluate("() => __qa.tags()")

        apply(pg, "building", BASE)
        pg.wait_for_timeout(600)
        shot(pg, "pc-building.png")
        inventory["building"] = pg.evaluate("() => __qa.inventory()")

        res["checks"]["console_errors"] = errs
        res["checks"]["http_failures"] = fails
        res["checks"]["http_aborted"] = aborted
        if errs:
            fail("console_errors", errs[:5])
        if fails:
            fail("http_failures", fails[:5])
        if aborted:
            fail("http_aborted", aborted[:5])

        # ── 캐릭터 중복 0 ────────────────────────────────────────
        dup_report = {}
        for view, items in inventory.items():
            per = {}
            for it in items:
                if not it["visible"]:
                    continue
                per.setdefault(it["character"], []).append(it["owner"])
            dup = {k: v for k, v in per.items() if len(v) > 1}
            dup_report[view] = {"characters": sorted(per), "count": len(per), "duplicates": dup}
        res["checks"]["duplicates"] = dup_report
        for view, doc in dup_report.items():
            if doc["duplicates"]:
                fail(f"duplicate:{view}", doc["duplicates"])

        # ── 역할 자리에 계정 캐릭터 복제 없음 ────────────────────
        role_chars = [it["character"] for view in ("3f", "1f", "2f") for it in inventory[view] if it["kind"] == "role"]
        res["checks"]["role_characters"] = role_chars
        if set(role_chars) & set(ACCOUNTS):
            fail("role_character_is_account_art", sorted(set(role_chars) & set(ACCOUNTS)))
        if len(set(role_chars)) != len(role_chars):
            fail("role_character_reused", role_chars)
        if set(CANDIDATES) - set(role_chars):
            fail("candidate_missing", sorted(set(CANDIDATES) - set(role_chars)))

        # ── split 깊이 불변식 ────────────────────────────────────
        depth_bad = []
        for view, rows in depth.items():
            for r in rows:
                if r["backZ"] is None or r["frontZ"] is None:
                    depth_bad.append({**r, "why": "split 파츠 없음"})
                elif not (r["backZ"] < r["z"] < r["frontZ"]):
                    depth_bad.append({**r, "why": f"{r['backZ']} / {r['z']} / {r['frontZ']}"})
        res["checks"]["depth_rows"] = sum(len(v) for v in depth.values())
        res["checks"]["depth_bad"] = depth_bad
        if depth_bad:
            fail("split_depth", depth_bad[:5])

        # ── 이름표 위치 ──────────────────────────────────────────
        tags = res["checks"].get("tags_all") or pg.evaluate("() => __qa.tags()")
        res["checks"]["tags"] = tags
        bad_tags = [t for t in tags if abs(t["diff"]) > 3.5 or t["tpad"] <= 0.02]
        if bad_tags:
            fail("tag_padding", bad_tags[:5])
        if not tags:
            fail("tag_padding", "이름표 측정 0건")

        # ── 스툴 들어올림 ───────────────────────────────────────
        apply(pg, "1f", REST_1F)
        lift = pg.evaluate("() => __qa.lifted()")
        res["checks"]["lifted_rest_seats"] = lift
        stools = [r for r in depth["1f"] if r["kind"] == "rest" and "cafe" in r["seat"]]
        stool_lift = [x for x in lift if "cafe" in (x["seat"] or "")]
        res["checks"]["stool_seats"] = stools
        if stools and not any(x["sdy"] > 0.02 for x in stool_lift):
            fail("stool_not_lifted", stool_lift or stools)

        # ── 후보 캐릭터 확대 캡처 ───────────────────────────────
        apply(pg, "3f", BASE)
        region(pg, "pc-3f-roles-zoom.png", 0.50, 0.46, 0.42, 0.34)
        apply(pg, "1f", BASE)
        region(pg, "pc-1f-roles-zoom.png", 0.24, 0.29, 0.34, 0.28)
        # 소파 착석
        apply(pg, "1f", REST_1F)
        region(pg, "pc-1f-sofa-zoom.png", 0.745, 0.60, 0.28, 0.26)
        region(pg, "pc-1f-stool-zoom.png", 0.78, 0.30, 0.32, 0.30)
        # 회의 의자
        apply(pg, "3f", MEETING)
        region(pg, "pc-3f-meeting-zoom.png", 0.79, 0.30, 0.34, 0.30)
        apply(pg, "2f", MEETING)
        region(pg, "pc-2f-meeting-zoom.png", 0.47, 0.55, 0.34, 0.32)
        # 데스크 착석 접점
        apply(pg, "3f", BASE)
        region(pg, "pc-3f-desk-zoom.png", 0.50, 0.64, 0.30, 0.28)

        # ── 후보 6종 프레임이 실제로 로드됐는가 ──────────────────
        reqs = pg.evaluate("""() => Array.prototype.map.call(document.querySelectorAll('.hq-role__img'), function (i) {
            return { src: i.getAttribute('src'), ok: !!i.complete && i.naturalWidth > 0 };
        })""")
        res["checks"]["role_images"] = reqs
        if not reqs or not all(r["ok"] for r in reqs):
            fail("role_images", reqs)

        # ── ?office=legacy 회귀 — 플뤄시 off 에서도 오류 0, 역할 그림 숨김 ──
        lctx = browser.new_context(viewport={"width": 1536, "height": 900})
        lpg = lctx.new_page()
        lerrs: list[str] = []
        lpg.on("pageerror", lambda e: lerrs.append(str(e)))
        lpg.on("console", lambda m: lerrs.append(m.text) if m.type == "error" else None)
        boot(lpg, base + "?office=legacy")
        lpg.evaluate("() => HQEngine.setFloor('3f')")
        lpg.wait_for_timeout(1200)
        shot(lpg, "pc-legacy-3f.png")
        res["checks"]["legacy_errors"] = lerrs
        res["checks"]["legacy_plush"] = lpg.evaluate("() => HQEngine.plush().on")
        res["checks"]["legacy_role_images"] = lpg.evaluate(
            "() => Array.prototype.filter.call(document.querySelectorAll('.hq-role__img'), function (i) { return !i.hidden; }).length")
        if lerrs:
            fail("legacy_errors", lerrs[:5])
        if res["checks"]["legacy_plush"]:
            fail("legacy_plush", "legacy 모드에서 플뤄시가 켜졌다")
        lctx.close()

        ctx.close()
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mpg = mctx.new_page()
        merrs: list[str] = []
        mfails: list[str] = []
        mpg.on("console", lambda m: merrs.append(m.text) if m.type == "error" else None)
        mpg.on("pageerror", lambda e: merrs.append(str(e)))
        mpg.on("response", lambda r: mfails.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        boot(mpg, base)
        minv = {}
        for fl in ("1f", "2f", "3f", "building"):
            apply(mpg, fl, REST_1F if fl == "1f" else BASE)
            shot(mpg, f"mo-{fl}.png")
            minv[fl] = mpg.evaluate("() => __qa.inventory()")
        res["checks"]["mobile_console_errors"] = merrs
        res["checks"]["mobile_http_failures"] = mfails
        if merrs:
            fail("mobile_console_errors", merrs[:5])
        if mfails:
            fail("mobile_http_failures", mfails[:5])
        mdup = {}
        for view, items in minv.items():
            per = {}
            for it in items:
                if it["visible"]:
                    per.setdefault(it["character"], []).append(it["owner"])
            mdup[view] = {k: v for k, v in per.items() if len(v) > 1}
        res["checks"]["mobile_duplicates"] = mdup
        if any(mdup.values()):
            fail("mobile_duplicates", mdup)
        ctx.close()
        browser.close()

    res["checks"]["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    (OUT / "results.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"ok": res["ok"], "failures": res["checks"].get("failures", {}),
                      "shots": len(res["shots"]), "out": str(OUT)}, ensure_ascii=False, indent=1))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
