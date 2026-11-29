"""JH-HQ V3.1 — 캐릭터 매칭(P0·P1·P2) 회귀 테스트.

피클2 인계 보고서(2026-11-29) §8 변경 목록을 코드·자산 계약으로 고정한다.

  P0  폴백 우선순위(rest/sofa↔rest/talk), round_table 090 별칭 실동작,
      데스크 좌석의 work/present(서 있는 자세) 제거, applied 플래그 정정,
      FALLBACK['work/present'] 유령 키 'work/talk' 제거
  P1  4방향 걷기(좌향 아트, 미러 없음), 착석·기상 전환 재생, idle 깜빡임,
      approval/reporting 상태 아트, HQEvidence.classify 배선(verified ↔ 장식 구분),
      ui/state 9종 칩 아이콘 배선
  P2  좌석 poses.rest 가구별 분기, 루프 이음매 큰 시퀀스 왕복 재생

quickjs 가 없는 환경에서는 JS 실행 테스트만 skip 한다(정적 계약 테스트는 항상 돈다).
"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

try:  # pragma: no cover - 환경 의존
    import quickjs  # type: ignore
except Exception:  # pragma: no cover
    quickjs = None

ROOT = Path(__file__).resolve().parents[1]
PLUSH = ROOT / "assets" / "plush-v3"
LAYOUTS = ["1f", "2f", "3f"]

# 좌석이 기대하는 휴식 자세 — 가구 폭에 맞춘다(P2-12)
REST_POSE_OF = {
    "lounge_chair": "rest/chair",
    "bar_stool": "rest/chair",
    "sofa_three": "rest/sofa",
    "sofa_two": "rest/sofa",
}
# 서 있는 자세로만 그려진 시퀀스 — 좌석에 배치하면 안 된다(§4.2-4)
STANDING_ONLY = {"work/present", "work/handoff"}


def load_catalogue() -> dict:
    return json.loads((PLUSH / "catalogue.json").read_text(encoding="utf-8"))


def load_layout(floor: str) -> dict:
    return json.loads((PLUSH / "layouts" / f"{floor}.json").read_text(encoding="utf-8"))


class P0AssetContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cat = load_catalogue()
        cls.layouts = {f: load_layout(f) for f in LAYOUTS}

    def test_applied_flags_match_reality(self):
        """gemini·notion 74장은 실제로 화면에 쓰인다 — applied=false 로 두면 향후 필터에서 통째로 사라진다."""
        for agent in ("gemini", "notion"):
            self.assertTrue(self.cat["characters"][agent]["applied"], agent)
        self.assertEqual(self.cat["characters"]["gemini"]["missing"], ["rest/talk"])
        self.assertEqual(self.cat["characters"]["notion"]["missing"], ["rest/sofa"])
        # 2026-11-30 지시로 후보 6종을 정식 등록한다 — applied 는 실제 제작된 포즈로 계산한다
        for agent in ("gemini-flash", "gemini-lite", "gemini-pro", "openai-astra", "openai-general", "openai-mini"):
            doc = self.cat["characters"][agent]
            self.assertTrue(doc["candidate"], agent)
            self.assertTrue(doc["poses"]["idle/front"], agent)
            self.assertEqual(doc["applied"], not doc["missing"], agent)

    def test_no_desk_seat_uses_standing_art(self):
        bad = []
        for floor, L in self.layouts.items():
            for s in L["seats"]:
                for kind, pose in (s.get("poses") or {}).items():
                    if pose in STANDING_ONLY:
                        bad.append(f"{floor}:{s['id']}.{kind}={pose}")
        self.assertEqual(bad, [])

    def test_desk_seats_use_seated_meeting_pose(self):
        desk = 0
        for floor, L in self.layouts.items():
            for s in L["seats"]:
                if s["kind"] != "desk":
                    continue
                desk += 1
                self.assertEqual(s["poses"]["meeting"], "work/read", f"{floor}:{s['id']}")
        self.assertEqual(desk, 10)  # 인계 보고서 §6.2 데스크 좌석 10석

    def test_rest_pose_follows_furniture_width(self):
        seen = 0
        for floor, L in self.layouts.items():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                if s["kind"] != "rest":
                    continue
                asset = objs[s["object"]]["asset"]
                self.assertEqual(s["poses"]["rest"], REST_POSE_OF[asset], f"{floor}:{s['id']}")
                seen += 1
        self.assertEqual(seen, 14)  # 라운지 10 + 카페 4


class P1WiringTests(unittest.TestCase):
    def setUp(self) -> None:
        self.html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")
        self.plush = (ROOT / "js" / "plush-office-v3.js").read_text(encoding="utf-8")
        self.css = (ROOT / "css" / "hq-scene.css").read_text(encoding="utf-8")

    def test_evidence_and_route_load_before_engine(self):
        ev = self.html.index("js/hq-evidence-v31.js")
        rt = self.html.index("js/hq-route-v31.js")
        en = self.html.index("js/hq-engine.js")
        self.assertLess(ev, en)
        self.assertLess(rt, en)

    def test_four_direction_walk_uses_left_art_without_mirror(self):
        for key in ("walk/walk-front-01", "walk/walk-left-01", "walk/walk-right-01", "walk/walk-back-01"):
            self.assertIn(key, self.engine, key)
        self.assertNotIn("setFlip(a, vx < 0)", self.engine)
        # 좌향/정면 아트가 POSE_MAP 에 실제로 연결돼 있다
        self.assertIn("'walk/walk-left-01': 'walk/left'", self.plush)
        self.assertIn("'walk/walk-front-01': 'walk/front'", self.plush)
        self.assertIn("'walk/walk-right-01': 'walk/right'", self.plush)

    def test_sit_and_stand_transitions_are_played(self):
        self.assertIn("transition/sit-down-01", self.engine)
        self.assertIn("transition/stand-up-01", self.engine)
        self.assertIn("playTransition", self.engine)
        # 전환 그룹은 1회 재생(loop:false) + 7fps 계약
        self.assertRegex(self.plush, r"'transition': \{ fps: 7, loop: false \}")

    def test_idle_blink_is_wired_and_respects_motion(self):
        self.assertIn("idle/blink", self.engine)
        self.assertIn("maybeBlink", self.engine)
        self.assertIn("motionLevel() !== 'full'", self.engine)

    def test_evidence_classify_drives_pose_and_chip(self):
        self.assertIn("HQEvidence.classify", self.engine)
        self.assertIn("dataset.evidence", self.engine)
        self.assertIn("setEvents", self.engine)
        self.assertIn("working/review-01", self.engine)   # approval → 검수 자세
        self.assertIn("STANDING_ONLY", self.engine)

    def test_ui_state_icons_are_painted_on_chips(self):
        self.assertIn("uiStateFor", self.engine)
        self.assertIn("paintChipStateIcon", self.engine)
        self.assertIn("--ui-state", self.css)
        self.assertIn('[data-ui-state]', self.css)

    def test_ghost_fallback_target_is_gone(self):
        self.assertNotIn("'work/talk'", self.plush)
        self.assertNotIn("work/talk", json.dumps(load_catalogue(), ensure_ascii=False))


JS_HARNESS = r"""
(function () {
  'use strict';
  function done(obj) { globalThis.RESULT = JSON.stringify(obj); }
  try {
    var H = (typeof window !== 'undefined' ? window : globalThis).HQPlushOffice;
    globalThis.matchMedia = function () { return { matches: false }; };
    /* LAYOUTS 는 ctx.set 으로 문자열이 들어온다 — 문자열이면 파싱한다(안 하면 Object.keys 가 인덱스가 된다) */
    var LAY = (typeof globalThis.LAYOUTS === 'string') ? JSON.parse(globalThis.LAYOUTS) : globalThis.LAYOUTS;
    globalThis.fetch = function () { return Promise.resolve({ ok: true, json: function () { return JSON.parse(globalThis.CAT); } }); };
    H.load('assets/plush-v3/').then(function () {
      var out = {};
      out.notionSofa = (function (r) { return { key: r.key, fallback: r.fallback }; })(H.resolve('notion', 'rest/sofa'));
      out.geminiTalk = (function (r) { return { key: r.key, fallback: r.fallback }; })(H.resolve('gemini', 'rest/talk'));
      out.notionChair = (function (r) { return { key: r.key, fallback: r.fallback }; })(H.resolve('notion', 'rest/chair'));
      var rt90 = H.furniture('round_table', '090');
      var rt00 = H.furniture('round_table', '000');
      out.roundTable = { whole: rt90.whole, alias: rt90.alias, missing: rt90.missing, requested: rt90.requested };
      out.roundTable000 = rt00.whole;
      out.fallback = H.FALLBACK;
      out.uiApproval = H.uiStateFor('approval');
      out.uiWorking = H.uiStateFor('working');
      out.uiUnknown = H.uiStateFor('nope');
      var gemWork = H.resolve('gemini', 'working/desk-01');
      out.gemWork = { key: gemWork.key, n: gemWork.seq.length };
      out.ping = [0, 250, 500, 750, 1000, 1250, 1500].map(function (t) { return H.frameIndex(gemWork, t); });
      var sit = H.resolve('jihun', 'transition/sit-down-01');
      out.sit = { n: sit.seq.length, idx: [0, 150, 300, 450, 900].map(function (t) { return H.frameIndex(sit, t); }) };
      out.transMs = H.transitionMs(sit, 0);
      /* 깊이 불변식: split 가구는 back < 착석 캐릭터 < front */
      out.depth = {};
      Object.keys(LAY).forEach(function (fl) {
        var L = LAY[fl];
        var stream = H.buildStream(L);
        var bad = [];
        (L.objects || []).forEach(function (o) {
          if (o.mode !== 'split') return;
          var back = stream.filter(function (s) { return s.id === o.id && s.part === 'back'; })[0];
          var front = stream.filter(function (s) { return s.id === o.id && s.part === 'front'; })[0];
          if (!back || !front) return;
          (o.seats || []).forEach(function (seat) {
            var z = H.seatZ(L, seat.id);
            if (!(back.z < z && z < front.z)) bad.push(o.id + ':' + seat.id + ' ' + back.z + '/' + z + '/' + front.z);
          });
        });
        out.depth[fl] = bad;
      });
      done(out);
    }).catch(function (e) { globalThis.RESULT = 'ERR:' + (e && e.message); });
  } catch (e) {
    globalThis.RESULT = 'ERR:' + (e && e.message);
  }
})();
"""

ENGINE_HARNESS = r"""
(function () {
  'use strict';
  try {
    var E = globalThis.HQEngine;
    var desk = { kind: 'desk', poses: { meeting: 'work/read', idle: 'work/sit', working: 'work/type', rest: 'work/sit' } };
    var chair = { kind: 'meeting', poses: { meeting: 'rest/talk', idle: 'rest/talk', rest: 'rest/sofa' } };
    var standingLayout = { kind: 'desk', poses: { meeting: 'working/present-01', idle: 'work/sit' } };
    globalThis.RESULT = JSON.stringify({
      approvalDesk: E._seatPose('jihun', desk, 'approval'),
      reviewDesk: E._seatPose('jihun', desk, 'review'),
      reportingDesk: E._seatPose('jihun', desk, 'reporting'),
      approvalChair: E._seatPose('jihun', chair, 'approval'),
      meetingDesk: E._seatPose('jihun', desk, 'meeting'),
      standingGuard: E._seatPose('jihun', standingLayout, 'meeting'),
      workingDesk: E._seatPose('jihun', desk, 'working'),
      api: Object.keys(E)
    });
  } catch (e) { globalThis.RESULT = 'ERR:' + (e && e.message); }
})();
"""


def _run_quickjs(source, setup=None, harness=""):
    ctx = quickjs.Context()
    if setup:
        setup(ctx)
    ctx.eval(source)
    if harness:
        ctx.eval(harness)
        for _ in range(20000):
            if ctx.eval("typeof RESULT !== 'undefined'"):
                break
            if not ctx.execute_pending_job():
                break
        raw = str(ctx.eval("typeof RESULT === 'undefined' ? '' : RESULT"))
        if raw.startswith("ERR:"):
            raise AssertionError("JS harness failed: " + raw)
        return json.loads(raw)
    return None


@unittest.skipUnless(quickjs is not None, "quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
class PlushModuleV31Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cat = load_catalogue()

        def setup(ctx):
            ctx.set("CAT", json.dumps(cat))
            ctx.set("LAYOUTS", json.dumps({f: load_layout(f) for f in LAYOUTS}))

        cls.out = _run_quickjs((ROOT / "js" / "plush-office-v3.js").read_text(encoding="utf-8"),
                               setup=setup, harness=JS_HARNESS)

    def test_fallback_prefers_same_place_pose(self):
        self.assertEqual(self.out["notionSofa"], {"key": "rest/talk", "fallback": True})
        self.assertEqual(self.out["geminiTalk"], {"key": "rest/sofa", "fallback": True})
        # rest/chair 는 실제로 있으므로 폴백 아님
        self.assertEqual(self.out["notionChair"], {"key": "rest/chair", "fallback": False})

    def test_fallback_chains_have_no_ghost_targets(self):
        for key, chain in self.out["fallback"].items():
            self.assertNotIn("work/talk", chain, key)
            for target in chain:
                self.assertRegex(target, r"^(rest|work|idle|walk|transition)/")
        self.assertEqual(self.out["fallback"]["rest/sofa"][0], "rest/talk")
        self.assertEqual(self.out["fallback"]["rest/talk"][0], "rest/sofa")

    def test_round_table_090_aliases_to_000(self):
        rt = self.out["roundTable"]
        self.assertTrue(rt["alias"])
        self.assertFalse(rt["missing"])
        self.assertEqual(rt["requested"], "090")
        self.assertEqual(rt["whole"], self.out["roundTable000"])
        self.assertTrue(rt["whole"].endswith("furniture/round_table/direction_000.webp"))

    def test_split_furniture_draws_actor_between_back_and_front(self):
        """V3.1 실화면 결함: idx%3 보정이 착석 z 를 등받이 뒤로 밀어 소파에 앉은 인물이 사라졌다."""
        for floor, bad in self.out["depth"].items():
            self.assertEqual(bad, [], floor)

    def test_ui_state_asset_lookup(self):
        self.assertEqual(self.out["uiApproval"]["name"], "review")
        self.assertTrue(self.out["uiApproval"]["url"].endswith("ui/state/review.webp"))
        self.assertEqual(self.out["uiWorking"]["name"], "working")
        self.assertIsNone(self.out["uiUnknown"])

    def test_pingpong_for_large_loop_seam(self):
        self.assertEqual(self.out["gemWork"]["key"], "work/type")
        self.assertEqual(self.out["ping"][:7], [0, 1, 2, 3, 2, 1, 0])

    def test_transition_plays_once_and_stops_on_last_frame(self):
        self.assertEqual(self.out["sit"]["n"], 4)
        self.assertEqual(self.out["sit"]["idx"], [0, 1, 2, 3, 3])
        self.assertEqual(self.out["transMs"], 571)  # 4프레임 @7fps


@unittest.skipUnless(quickjs is not None, "quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
class EnginePoseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        def setup(ctx):
            ctx.eval("globalThis.window = globalThis; globalThis.matchMedia = function(){return {matches:false};};")

        cls.out = _run_quickjs((ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8"),
                               setup=setup, harness=ENGINE_HARNESS)

    def test_approval_uses_seated_review_art(self):
        self.assertEqual(self.out["approvalDesk"], "working/review-01")
        self.assertEqual(self.out["reviewDesk"], "working/review-01")
        self.assertEqual(self.out["approvalChair"], "idle/stand-tablet-01")

    def test_reporting_never_places_standing_art_on_a_seat(self):
        self.assertEqual(self.out["reportingDesk"], "idle/stand-tablet-01")

    def test_meeting_pose_comes_from_layout_and_standing_art_is_guarded(self):
        self.assertEqual(self.out["meetingDesk"], "work/read")
        self.assertEqual(self.out["standingGuard"], "idle/stand-tablet-01")

    def test_working_state_stays_typing(self):
        self.assertEqual(self.out["workingDesk"], "work/type")

    def test_evidence_api_is_exported(self):
        for name in ("init", "sync", "setEvents", "event", "_seatPose"):
            self.assertIn(name, self.out["api"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
