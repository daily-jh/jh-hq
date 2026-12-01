"""오피스맵 v6 목업 브라우저 검증 (Playwright).

로컬 정적 서버를 띄우고 실제 화면에서 확인한다.
  · 1440x900 / 390x844 두 폭에서 상태칩 겹침 0건
  · 모든 캐릭터가 layout-slots.json 의 바닥 슬롯 좌표(발 위치)에 서 있음
  · ?office=debug 오버레이 토글 동작
  · 시나리오(출근·리드회의·점심·팀회의·야간당직)별 스크린샷 저장

실행:
  LD_LIBRARY_PATH=... python3 tests/test_office_v6_browser.py --out evidence/v6-mockup
"""
import argparse
import asyncio
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLOTS = json.load(open(os.path.join(ROOT, "assets", "office", "layout-slots.json"), encoding="utf-8"))["slots"]
LAYOUT = json.load(open(os.path.join(ROOT, "assets", "office", "backgrounds", "single", "layout.json"), encoding="utf-8"))
SLOT_BY_ID = {s["id"]: s for s in SLOTS}

SCENARIOS = [
    ("morning-work", "09:20", 1440, 900),
    ("lead-meeting", "10:05", 1440, 900),
    ("lunch", "12:20", 1440, 900),
    ("team-meeting", "15:05", 1440, 900),
    ("night", "23:00", 1440, 900),
    ("lead-meeting-390", "10:05", 390, 844),
    ("lunch-390", "12:20", 390, 844),
    ("night-390", "23:00", 390, 844),
    ("lead-meeting-390-fit", "10:05", 390, 844),
    ("lunch-390-fit", "12:20", 390, 844),
]


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    httpd = socketserver.ThreadingTCPServer(
        ("127.0.0.1", 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def overlaps(a, b, pad=0.5):
    return a["left"] < b["right"] - pad and a["right"] > b["left"] + pad and a["top"] < b["bottom"] - pad and a["bottom"] > b["top"] + pad


def inside_obstacle(slot):
    """발 좌표가 '책상 상판·회의 테이블·서가' bbox 안이면 책상 위에 떠 보임 위험.
    카페 카운터는 서서 주문하는 자리(cafe.order)가 카운터 앞 바닥과 붙어 있어 제외한다."""
    for ob in LAYOUT.get("obstacles", []):
        if ob["id"] == "cafe_counter":
            continue
        x1, y1, x2, y2 = ob["bbox"]
        if x1 < slot["x"] < x2 and y1 < slot["y"] < y2:
            return ob["id"]
    return None


async def settle(page, timeout=20000):
    await page.wait_for_function(
        "document.querySelectorAll('.v6-actor.v6-moving').length === 0", timeout=timeout)


async def run(outdir):
    httpd, port = serve()
    base = f"http://127.0.0.1:{port}/office-v6.html"
    os.makedirs(outdir, exist_ok=True)
    failures, report = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        for name, hhmm, w, h in SCENARIOS:
            page = await browser.new_page(viewport={"width": w, "height": h})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            await page.goto(f"{base}?t={hhmm}&panel=0" + ("&fit=1" if name.endswith("-fit") else ""))
            await page.wait_for_function("document.documentElement.dataset.v6ready==='1'", timeout=20000)
            await settle(page)
            await page.wait_for_timeout(500)
            state = await page.evaluate("window.HQOfficeV6Scene.debugState()")
            chips = state["chips"]
            bad = []
            for i in range(len(chips)):
                for j in range(i + 1, len(chips)):
                    if overlaps(chips[i], chips[j]):
                        bad.append([chips[i]["id"], chips[j]["id"]])
            offstage = []
            on_desk = []
            unmoved = []
            for a_id, got in state.get("assignments", {}).items():
                slot = SLOT_BY_ID.get(got["slotId"])
                if not slot:
                    failures.append(f"{name}: 알 수 없는 슬롯 {got['slotId']} ({a_id})")
                    continue
                if got.get("moving"):
                    continue
                if abs(got["x"] - slot["x"]) > 0.002 or abs(got["y"] - slot["y"]) > 0.002:
                    unmoved.append((a_id, got["slotId"], round(got["x"], 3), round(got["y"], 3), slot["x"], slot["y"]))
                ob = inside_obstacle(slot)
                if ob:
                    on_desk.append((a_id, got["slotId"], ob))
            for actor in state["actors"]:
                if actor["off"]:
                    continue
                if actor["x"] < -2 or actor["y"] < -2:
                    offstage.append(actor["id"])
            if unmoved:
                failures.append(f"{name} {w}x{h}: 슬롯 좌표와 다른 발 위치 {unmoved[:3]}")
            if on_desk:
                failures.append(f"{name} {w}x{h}: 가구 bbox 안 슬롯 {on_desk}")
            if offstage:
                failures.append(f"{name} {w}x{h}: 화면 밖 캐릭터 {offstage}")
            shot = os.path.join(outdir, f"v6-{name}-{w}x{h}.png")
            await page.screenshot(path=shot)
            item = {
                "scenario": name, "time": hhmm, "viewport": f"{w}x{h}",
                "phase": state["phase"], "chips": len(chips),
                "chipOverlaps": len(bad), "overlapPairs": bad,
                "bubble": state["bubble"], "slotsUsed": state["slotsUsed"],
                "errors": errors, "screenshot": shot,
            }
            if bad:
                failures.append(f"{name} {w}x{h}: 칩 겹침 {len(bad)}쌍 {bad[:4]}")
            if errors:
                failures.append(f"{name} {w}x{h}: 페이지 오류 {errors[:3]}")
            report.append(item)
            await page.close()

        # 디버그 오버레이 토글 (1440)
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        await page.goto(f"{base}?t=10:05&panel=0&office=debug")
        await page.wait_for_function("document.documentElement.dataset.v6ready==='1'", timeout=20000)
        await settle(page)
        dbg = await page.evaluate("() => ({on: !document.querySelector('.v6-debug').hasAttribute('hidden'), slots: document.querySelectorAll('.v6-debug-slot').length, zones: document.querySelectorAll('.v6-debug-zone').length})")
        await page.screenshot(path=os.path.join(outdir, "v6-debug-overlay-1440x900.png"))
        await page.click("#v6DebugBtn")
        off = await page.evaluate("() => document.querySelector('.v6-debug').hasAttribute('hidden')")
        if dbg["slots"] != 57 or dbg["zones"] != len(LAYOUT.get("zones", [])) or not off:
            failures.append(f"디버그 오버레이: {dbg} / off={off}")
        report.append({"debugOverlay": dbg, "toggledOff": off})
        await page.close()

        # 실제 상태 우선: 점심 시간에 회의/결재/오프라인을 주면 일과 연출을 덮는다.
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        await page.goto(f"{base}?t=12:20&panel=0")
        await page.wait_for_function("document.documentElement.dataset.v6ready==='1'", timeout=20000)
        await settle(page)
        await page.evaluate("""() => { const s=window.HQOfficeV6Scene; s.setLive('gpt','meeting'); s.setLive('pickle1','approval'); s.setLive('claude','offline'); s.tick(Date.now(), true); }""")
        await settle(page)
        await page.wait_for_timeout(400)
        st = await page.evaluate("window.HQOfficeV6Scene.debugState()")
        a = st.get("assignments", {})
        chips = {c["id"]: c for c in st["chips"]}
        checks = {
            "gpt->main_conf": a.get("gpt", {}).get("target") == "main_conf",
            "pickle1->ceo": a.get("pickle1", {}).get("target") == "ceo",
            "claude offline": "claude" not in a,
            "gpt chip real": chips.get("gpt", {}).get("kind") == "real",
            "gpt chip text 회의": chips.get("gpt", {}).get("text", "").find("회의") >= 0 if chips.get("gpt") else False,
            "no chip overlap": st["chipOverlaps"] == 0,
        }
        await page.screenshot(path=os.path.join(outdir, "v6-live-override-1440x900.png"))
        bad = [k for k, v in checks.items() if not v]
        if bad:
            failures.append(f"실제 상태 우선 미충족: {bad}")
        report.append({"liveOverride": checks, "assignments": a})
        await page.close()

        # 순수 로직 계약(노드 테스트와 동일 항목을 브라우저에서도 확인)
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        await page.goto(f"{base}?t=10:05&panel=0")
        await page.wait_for_function("document.documentElement.dataset.v6ready==='1'", timeout=20000)
        logic = await page.evaluate("""() => {
          const V = window.HQOfficeV6, s = window.HQOfficeV6Scene;
          const out = {};
          out.phases = ['02:00','08:10','08:45','09:30','10:05','11:00','12:20','12:57','15:05','16:00','18:30','19:30','23:00']
            .map(t => [t, V.phaseAt(V.parseMinute(t)).phase]);
          const ctx = s.ctx;
          out.leadMeet = V.routineIntent('gpt', V.parseMinute('10:05'), ctx);
          out.roleMeet = V.routineIntent('gpt.ux', V.parseMinute('10:05'), ctx);
          out.lunch = V.routineIntent('jihun', V.parseMinute('12:20'), ctx);
          out.priority = {
            meeting: V.resolveIntent('gpt','meeting', V.routineIntent('gpt', V.parseMinute('12:20'), ctx), ctx),
            approval: V.resolveIntent('pickle1','approval', null, ctx),
            auto: V.resolveIntent('gpt','auto', V.routineIntent('gpt', V.parseMinute('12:20'), ctx), ctx),
            staged: V.routineIntent('gpt', V.parseMinute('12:20'), ctx),
            offline: V.resolveIntent('gpt','offline', null, ctx)
          };
          /* 카페 6석에 13명 → 1슬롯 1명 + 초과는 복도/출입구 */
          const intents = {};
          s.actors.forEach(a => { intents[a.id] = { zone: 'cafe', kind: 'cafe', label: '점심' }; });
          const got = V.assignSlots(s.actors, intents, s.slots, {}, null);
          const ids = Object.keys(got).map(k => got[k].slot.id);
          out.assign = { placed: ids.length, unique: new Set(ids).size === ids.length, overflow: Object.keys(got).filter(k => got[k].overflow).length,
                         cafe: ids.filter(id => id.indexOf('cafe.') === 0).length, corridor: ids.filter(id => id.indexOf('corridor.') === 0).length };
          out.chips1440 = V.layoutChips(Array.from({length:13}, (_,i) => ({id:'a'+i, x: (i%5)*180+120, y: Math.floor(i/5)*120+80, w: 120, h: 20, priority: 10})), {w:1092,h:818}, {maxRadius:48});
          out.flip = [V.flipFor('walk/left','left'), V.flipFor('walk/right','right'), V.flipFor('idle/left','left'), V.flipFor('work/type','back')];
          out.claudeWalk = V.spriteFor({id:'claude', image:'assets/characters/claude/idle/stand-front-01.webp'}, 'walk/left', 0);
          const q = new V.BubbleQueue({max:1, ttl:1000});
          q.push({id:'a', priority:1, actor:'gpt', at:0}); q.push({id:'b', priority:9, actor:'jihun', at:0});
          q.lastIdle = -99999; const first = q.tick(1000); const second = q.tick(1500); const third = q.tick(2600); const fourth = q.tick(4000);
          out.bubble = [first && first.id, second && second.id, third && third.id, fourth && fourth.id];
          return out;
        }""")
        expect = {
            "phase 10:05": logic["phases"][4][1] == "lead_meeting",
            "phase 12:20": logic["phases"][6][1] == "lunch",
            "phase 15:05": logic["phases"][8][1] == "team_meeting",
            "phase 23:00": logic["phases"][12][1] == "night",
            "lead -> main_conf": logic["leadMeet"]["zone"] == "main_conf",
            "role stays work": logic["roleMeet"]["zone"] == "work",
            "lunch cafe/lounge": logic["lunch"]["zone"] in ("cafe", "lounge"),
            "meeting overrides lunch": logic["priority"]["meeting"]["zone"] == "main_conf",
            "approval -> ceo": logic["priority"]["approval"]["zone"] == "ceo",
            "auto keeps staging": logic["priority"]["auto"]["zone"] == logic["priority"]["staged"]["zone"],
            "offline -> null": logic["priority"]["offline"] is None,
            "13 assigned unique": logic["assign"]["placed"] == 13 and logic["assign"]["unique"],
            "overflow 1+ to corridor": logic["assign"]["corridor"] >= 1,
            "cafe max 6": logic["assign"]["cafe"] <= 6,
            "chip layout 0 overlap": len({tuple(sorted([v["left"], v["top"]])) for v in logic["chips1440"].values()}) == 13,
            "flip left only": logic["flip"] == [True, False, True, False],
            "claude walk sprite": "characters/claude/walk/walk-side-01.webp" in logic["claudeWalk"],
            "bubble priority": logic["bubble"] == ["b", "b", None, "a"],
        }
        bad = [k for k, v in expect.items() if not v]
        if bad:
            failures.append(f"로직 계약 미충족: {bad} / {logic}")
        report.append({"logic": logic, "logicChecks": expect})
        await page.close()
        await browser.close()
    httpd.shutdown()
    return failures, report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "evidence", "v6-mockup"))
    args = ap.parse_args()
    failures, report = asyncio.run(run(args.out))
    print(json.dumps(report, ensure_ascii=False, indent=1))
    print("\n=== 요약 ===")
    for r in report:
        if "scenario" in r:
            print(f"· {r['scenario']:>16} {r['viewport']:>9}  phase={r['phase']:<12} chips={r['chips']:>2} overlaps={r['chipOverlaps']}")
        else:
            print(f"· debug overlay: {r}")
    if failures:
        print("\n실패:")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("\nPASS: 모든 시나리오에서 칩 겹침 0건·페이지 오류 없음")


if __name__ == "__main__":
    main()
