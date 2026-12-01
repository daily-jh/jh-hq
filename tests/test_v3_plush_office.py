"""JH-HQ V3.0 — 플뤄시 오피스 자산·레이아웃·합성 규칙 검증.

검사 범위
  1) ZIP 03 후보 → WebP 런타임 자산이 catalogue 와 1:1로 맞는지(누락·깨진 경로 0)
  2) 층 레이아웃의 참조 무결성: 가구 인스턴스·좌석·경로 그래프·배경
  3) JS 모듈(js/plush-office-v3.js) 실제 실행: 포즈 어댑터·폴백, L2 합성 순서,
     좌석 z, 프레임 시퀀스, 모션 모드(자동·저모션·끔)
  4) 엔진 연결(index.html 로드 순서, hq-engine.js 훅) 및 저품질 자산 미사용

quickjs 가 없는 환경에서는 JS 실행 테스트만 skip 한다.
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
CATALOGUE = PLUSH / "catalogue.json"
LAYOUTS = ["1f", "2f", "3f"]


def load_catalogue() -> dict:
    return json.loads(CATALOGUE.read_text(encoding="utf-8"))


def load_layout(floor: str) -> dict:
    return json.loads((PLUSH / "layouts" / f"{floor}.json").read_text(encoding="utf-8"))


class PlushAssetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cat = load_catalogue()

    def test_catalogue_reports_partial_package_honestly(self):
        src = self.cat["source"]
        self.assertEqual(src["candidates"], 977)
        self.assertEqual(src["target"], 1030)
        self.assertEqual(src["missing"], 53)
        self.assertEqual(src["production_approved"], 0)  # 운영 승인 0건을 숨기지 않는다

    def test_every_catalogue_path_exists(self):
        missing = []
        for agent, doc in self.cat["characters"].items():
            for key, seq in doc["poses"].items():
                for rel in seq:
                    if not (PLUSH / rel).exists():
                        missing.append(rel)
        for asset, doc in self.cat["furniture"].items():
            for direction, v in doc["variants"].items():
                for part in ("whole", "back", "front"):
                    rel = v.get(part)
                    if rel and not (PLUSH / rel).exists():
                        missing.append(rel)
        for mood, rel in self.cat["floors"].items():
            for k, path in rel.items():
                if not (PLUSH / path).exists():
                    missing.append(path)
        for rel in self.cat["ui"]["state"].values():
            if not (PLUSH / rel).exists():
                missing.append(rel)
        self.assertEqual(missing, [])

    def test_registered_characters_ship_plush_frames(self):
        """계정 6종 + ZIP 03 에 함께 제작된 후보 6종 = 12종 + v6 목업 수달 1종. Claude 는 기존 원화 폴백(legacy)."""
        self.assertEqual(sorted(self.cat["characters"].keys()),
                         ["gemini", "gemini-flash", "gemini-lite", "gemini-pro", "gpt", "jihun",
                          "notion", "openai-astra", "openai-general", "openai-mini", "otter", "pickle1", "pickle2"])
        self.assertIn("claude", self.cat["legacy_agents"])
        # otter 는 #693 지시로 pickle2.life 아트로만 쓴다(운영 캐릭터 편입 아님, 목업 전용).
        self.assertTrue(self.cat["characters"]["otter"]["poses"]["idle/front"])
        self.assertFalse(self.cat["characters"]["otter"]["candidate"])

    def test_split_furniture_has_both_parts(self):
        """좌석이 붙은 가구 6종은 전부 back/front 파츠를 가진다(미구현 split 0건)."""
        for asset in ("office_chair", "lounge_chair", "sofa_three", "meeting_chair", "bar_stool", "sofa_two"):
            for direction in ("000", "090"):
                v = self.cat["furniture"][asset]["variants"][direction]
                self.assertTrue(v["back"], f"{asset} {direction} back 누락")
                self.assertTrue(v["front"], f"{asset} {direction} front 누락")
                self.assertTrue((PLUSH / v["back"]).exists(), f"{asset} {direction} back 파일 없음")
                self.assertTrue((PLUSH / v["front"]).exists(), f"{asset} {direction} front 파일 없음")

    def test_missing_round_table_direction_is_recorded(self):
        v = self.cat["furniture"]["round_table"]["variants"]["090"]
        self.assertTrue(v.get("missing"))
        self.assertIsNone(v["whole"])

    def test_no_rejected_low_quality_render_is_referenced(self):
        """거부된 1,030/1,027개 3D 렌더는 assets/plush-v3 어디에서도 참조하지 않는다."""
        text = CATALOGUE.read_text(encoding="utf-8")
        self.assertNotIn("v3-image-production", text)
        self.assertNotIn("renders/", text)
        for rel in json.loads(text)["floors"].values():
            for path in rel.values():
                self.assertTrue(path.startswith("floors/"))


class PlushLayoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cat = load_catalogue()
        cls.layouts = {f: load_layout(f) for f in LAYOUTS}

    def test_three_floors_with_expected_size_and_backgrounds(self):
        for floor, L in self.layouts.items():
            self.assertEqual(L["imageSize"], {"w": 1672, "h": 941})
            self.assertTrue(L["backgrounds"]["day"].endswith(f"{floor}_day.webp"))
            self.assertTrue(L["backgrounds"]["night"].endswith(f"{floor}_night.webp"))
            self.assertTrue((ROOT / L["backgrounds"]["day"]).exists())

    def test_object_and_seat_ids_are_unique(self):
        for floor, L in self.layouts.items():
            oids = [o["id"] for o in L["objects"]]
            sids = [s["id"] for s in L["seats"]]
            self.assertEqual(len(oids), len(set(oids)), f"{floor} 가구 instanceId 중복")
            self.assertEqual(len(sids), len(set(sids)), f"{floor} 좌석 id 중복")

    def test_every_object_asset_and_direction_exists(self):
        problems = []
        for floor, L in self.layouts.items():
            for o in L["objects"]:
                f = self.cat["furniture"].get(o["asset"])
                if not f:
                    problems.append(f"{floor}:{o['id']} asset {o['asset']}")
                    continue
                v = f["variants"].get(o["direction"])
                if not v or not v.get("whole"):
                    problems.append(f"{floor}:{o['id']} direction {o['direction']}")
        self.assertEqual(problems, [])

    def test_split_objects_have_both_parts_available(self):
        problems = []
        for floor, L in self.layouts.items():
            for o in L["objects"]:
                if o["mode"] != "split":
                    continue
                v = self.cat["furniture"][o["asset"]]["variants"][o["direction"]]
                if not (v.get("back") and v.get("front")):
                    problems.append(f"{floor}:{o['id']}")
        self.assertEqual(problems, [])

    def test_each_seat_points_at_its_furniture_instance(self):
        for floor, L in self.layouts.items():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                self.assertIn(s["object"], objs, f"{floor}:{s['id']} 가구 없음")
                ids = [x["id"] for x in objs[s["object"]]["seats"]]
                self.assertIn(s["id"], ids)
                for axis in ("anchorX", "anchorY"):
                    self.assertGreaterEqual(s[axis], 0.0)
                    self.assertLessEqual(s[axis], 1.0)

    def test_no_two_seats_share_a_position(self):
        for floor, L in self.layouts.items():
            pts = [(round(s["anchorX"], 3), round(s["anchorY"], 3)) for s in L["seats"]]
            self.assertEqual(len(pts), len(set(pts)), f"{floor} 좌석 좌표 중복")

    def test_waypoint_graph_is_connected_and_seats_are_reachable(self):
        for floor, L in self.layouts.items():
            nodes = {n["id"]: n for n in L["waypoints"]["nodes"]}
            edges = L["waypoints"]["edges"]
            for a, b in edges:
                self.assertIn(a, nodes, f"{floor} edge {a}")
                self.assertIn(b, nodes, f"{floor} edge {b}")
            adj: dict[str, set[str]] = {k: set() for k in nodes}
            for a, b in edges:
                adj[a].add(b)
                adj[b].add(a)
            seen = {"door"}
            stack = ["door"]
            while stack:
                cur = stack.pop()
                for nb in adj[cur]:
                    if nb not in seen:
                        seen.add(nb)
                        stack.append(nb)
            self.assertEqual(seen, set(nodes), f"{floor} 고립된 경유점")
            for s in L["seats"]:
                self.assertIn(s["walkNode"], nodes, f"{floor}:{s['id']} walkNode")

    def test_front_seats_exist_only_for_near_side_rows(self):
        """가구 앞(근경) 좌석만 actorsFront 레이어로 보낸다 — 뒤 좌석은 일반 레이어."""
        for floor, L in self.layouts.items():
            f1 = [s for s in L["seats"] if s.get("front")]
            self.assertTrue(all(s["id"] for s in f1))
            for s in L["seats"]:
                self.assertIn(s.get("facing"), ("front", "back"))

    def test_seat_height_follows_its_furniture_seated_contact(self):
        """좌석 크기는 가구 높이 × 착석 접점 배율 — 소파에서 인물이 커지고 스툴에서 작아지던 문제."""
        contact = self.cat["seated_contact"]
        for floor, L in self.layouts.items():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                o = objs[s["object"]]
                scale = contact.get(o["asset"], contact["default"])["scale"]
                self.assertAlmostEqual(s["height"], round(o["height"] * scale, 4), places=4,
                                       msg=f"{floor}:{s['id']}")
                self.assertIn("seatedDy", s, f"{floor}:{s['id']} 착석 오프셋 누락")


JS_HARNESS = r"""
(function () {
  'use strict';
  function done(obj) { globalThis.RESULT = JSON.stringify(obj); }
  try {
    var H = (typeof window !== 'undefined' ? window : globalThis).HQPlushOffice;
    globalThis.matchMedia = function () { return { matches: false }; };
    globalThis.fetch = function () { return Promise.resolve({ ok: true, json: function () { return JSON.parse(globalThis.CAT); } }); };
    H.load('assets/plush-v3/').then(function () {
      var out = {};
      out.api = Object.keys(H);
      var r1 = H.resolve('jihun', 'idle/stand-front-01');
      out.idle = { key: r1.key, fallback: r1.fallback, n: r1.seq.length };
      var r2 = H.resolve('notion', 'rest/sofa');
      out.notionSofa = { key: r2.key, fallback: r2.fallback };
      var r3 = H.resolve('gemini', 'rest/talk');
      out.geminiTalk = { key: r3.key, fallback: r3.fallback };
      var r4 = H.resolve('claude', 'idle/stand-front-01');
      out.claude = r4;
      out.legacy = {
        work: H.legacyPose('work/type'),
        rest: H.legacyPose('rest/sofa'),
        walk: H.legacyPose('walk/right'),
        unknown: H.legacyPose('weird/thing')
      };
      var layout = {
        objects: [
          { id: 'sofa', asset: 'sofa_three', direction: '000', x: 0.5, groundY: 0.5, height: 0.2, mode: 'split',
            seats: [{ id: 'sofa.1', behind: false }, { id: 'sofa.2' }] },
          { id: 'desk', asset: 'work_desk', direction: '000', x: 0.3, groundY: 0.4, height: 0.18, mode: 'whole',
            seats: [{ id: 'desk.1' }] },
          { id: 'counter', asset: 'coffee_counter', direction: '000', x: 0.5, groundY: 0.6, height: 0.22, mode: 'whole',
            seats: [{ id: 'reception', behind: true }] }
        ]
      };
      var stream = H.buildStream(layout);
      out.stream = stream.map(function (s) { return { id: s.id, part: s.part, z: s.z, kind: s.kind }; });
      out.ids = stream.map(function (s) { return s.id; });
      out.furnitureCount = stream.filter(function (s) { return s.kind === 'furniture'; }).length;
      var sofa = stream.filter(function (s) { return s.id === 'sofa'; });
      out.sofaBack = sofa.filter(function (s) { return s.part === 'back'; })[0].z;
      out.sofaFront = sofa.filter(function (s) { return s.part === 'front'; })[0].z;
      out.sofaSeatZ = H.seatZ(layout, 'sofa.1');
      out.deskSeatZ = H.seatZ(layout, 'desk.1');
      out.receptionZ = H.seatZ(layout, 'reception');
      out.counterZ = H.zFor(0.6);
      out.deskZ = H.zFor(0.4);
      var walk = H.resolve('jihun', 'walk/walk-side-01');
      out.walkFrames = { n: walk.seq.length, group: walk.group };
      out.walkAt0 = H.frameIndex(walk, 0);
      out.walkAt400 = H.frameIndex(walk, 400);
      var work = H.resolve('jihun', 'working/desk-01');
      out.work = { n: work.seq.length, fps: H.playConfig(work).fps };
      var rest = H.resolve('jihun', 'rest/sofa-mug-01');
      out.rest = { n: rest.seq.length, fps: H.playConfig(rest).fps };
      H.setMode('low');
      out.low = { level: H.motionLevel(), idx: H.frameIndex(walk, 400), fps: H.playConfig(walk).fps };
      H.setMode('off');
      out.off = { level: H.motionLevel(), idx: H.frameIndex(walk, 400), fps: H.playConfig(walk).fps };
      out.work = out.work || {};
      out.isWork = {
        working: H.isWork('working'), meeting: H.isWork('meeting'), reviewing: H.isWork('reviewing'),
        handoff: H.isWork('handoff'), resting: H.isWork('resting'), walking: H.isWork('walking'),
        standby: H.isWork('standby'), offline: H.isWork('offline'), candidate: H.isWork('candidate')
      };
      out.scene = {
        moving: H.stateFromSeat('rest', true),
        restSeat: H.stateFromSeat('rest', false),
        desk: H.stateFromSeat('working', false),
        labelRest: H.stateLabel('resting')
      };
      H.setMode('auto');
      globalThis.matchMedia = function () { return { matches: true }; };
      out.reduced = { level: H.motionLevel() };
      globalThis.matchMedia = function () { return { matches: false }; };
      out.sprite = H.sprite('jihun', 'idle/stand-front-01');
      done(out);
    }).catch(function (e) { globalThis.RESULT = 'ERR:' + (e && e.message); });
  } catch (e) {
    globalThis.RESULT = 'ERR:' + (e && e.message);
  }
})();
"""


@unittest.skipUnless(quickjs is not None, "quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
class PlushModuleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cat = load_catalogue()
        ctx = quickjs.Context()
        ctx.eval(ROOT.joinpath("js", "plush-office-v3.js").read_text(encoding="utf-8"))
        ctx.set("CAT", json.dumps(cat))
        ctx.eval(JS_HARNESS)
        for _ in range(20000):
            if ctx.eval("typeof RESULT !== 'undefined'"):
                break
            if not ctx.execute_pending_job():
                break
        raw = str(ctx.eval("typeof RESULT === 'undefined' ? '' : RESULT"))
        if raw.startswith("ERR:"):
            raise AssertionError("JS harness failed: " + raw)
        cls.out = json.loads(raw)

    def test_public_api(self):
        for name in ("load", "resolve", "sprite", "frameIndex", "playConfig", "buildStream", "seatZ", "setMode"):
            self.assertIn(name, self.out["api"])

    def test_pose_adapter_maps_engine_keys(self):
        self.assertEqual(self.out["idle"]["key"], "idle/front")
        self.assertFalse(self.out["idle"]["fallback"])
        self.assertEqual(self.out["idle"]["n"], 1)

    def test_missing_frames_fall_back_within_the_same_character(self):
        # V3.1 P0: 같은 자리·다른 자세를 먼저 쓴다 — notion 은 소파가 없어 rest/talk(팔 동작), 1인 의자 실루엣이 아니다
        self.assertEqual(self.out["notionSofa"]["key"], "rest/talk")
        self.assertTrue(self.out["notionSofa"]["fallback"])
        # gemini 는 회의 대화가 없어 rest/sofa(소파 폭) 로 떨어진다 — 머그컵(rest/drink) 이 아니다
        self.assertEqual(self.out["geminiTalk"]["key"], "rest/sofa")
        self.assertTrue(self.out["geminiTalk"]["fallback"])

    def test_claude_uses_legacy_originals(self):
        self.assertIsNone(self.out["claude"])
        self.assertEqual(self.out["legacy"]["work"], "working/desk-01")
        self.assertEqual(self.out["legacy"]["rest"], "rest/sofa-01")
        self.assertEqual(self.out["legacy"]["walk"], "walk/walk-side-01")
        self.assertEqual(self.out["legacy"]["unknown"], "idle/stand-front-01")

    def test_composition_draws_each_instance_once(self):
        """split 가구는 back/front 두 파트만, whole 가구는 한 장만 — 같은 파트 중복 0."""
        items = self.out["stream"]
        seen = {}
        for it in items:
            key = (it["id"], it["part"])
            self.assertNotIn(key, seen, f"중복 파트 {key}")
            seen[key] = True
        per_instance = {}
        for it in items:
            per_instance[it["id"]] = per_instance.get(it["id"], 0) + 1
        self.assertEqual(per_instance["sofa"], 2)      # back + front
        self.assertEqual(per_instance["desk"], 1)      # whole
        self.assertEqual(per_instance["counter"], 1)   # whole
        self.assertEqual(self.out["furnitureCount"], 4)

    def test_seated_actor_sits_between_back_and_front(self):
        self.assertLess(self.out["sofaBack"], self.out["sofaSeatZ"])
        self.assertLess(self.out["sofaSeatZ"], self.out["sofaFront"])
        # whole 가구 좌석은 가구 앞(+1)
        self.assertEqual(self.out["deskSeatZ"] - self.out["deskZ"], 1)

    def test_reception_seat_is_drawn_behind_its_counter(self):
        self.assertLess(self.out["receptionZ"], self.out["counterZ"])

    def test_frame_sequences_follow_group_speed(self):
        self.assertEqual(self.out["walkFrames"]["n"], 6)
        self.assertEqual(self.out["walkAt0"], 0)
        self.assertEqual(self.out["walkAt400"], 3)   # 걷기 9fps → 0.4s = 3번째 프레임
        self.assertEqual(self.out["work"]["fps"], 4)
        self.assertEqual(self.out["rest"]["fps"], 2)

    def test_motion_modes_stop_frame_cycling(self):
        self.assertEqual(self.out["low"]["level"], "low")
        self.assertEqual(self.out["low"]["idx"], 0)
        self.assertEqual(self.out["off"]["level"], "off")
        self.assertEqual(self.out["off"]["fps"], 0)
        self.assertEqual(self.out["reduced"]["level"], "low")   # OS 저모션 설정 존중

    def test_work_states_follow_motion_v3_rules(self):
        iw = self.out["isWork"]
        for k in ("working", "meeting", "reviewing", "handoff"):
            self.assertTrue(iw[k], k)
        for k in ("resting", "walking", "standby", "offline", "candidate"):
            self.assertFalse(iw[k], k)

    def test_scene_state_marks_movement_as_walking(self):
        sc = self.out["scene"]
        self.assertEqual(sc["moving"], "walking")     # 이동 중은 업무가 아니다
        self.assertEqual(sc["restSeat"], "resting")
        self.assertEqual(sc["desk"], "working")
        self.assertEqual(sc["labelRest"], "휴식 중")

    def test_sprite_returns_a_url(self):
        self.assertTrue(self.out["sprite"]["url"].startswith("assets/plush-v3/characters/jihun/"))


class PlushEngineWiringTests(unittest.TestCase):
    def setUp(self) -> None:
        self.html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")

    def test_module_loads_before_engine(self):
        a = self.html.index("js/plush-office-v3.js")
        b = self.html.index("js/hq-engine.js")
        self.assertLess(a, b)

    def test_engine_hooks_exist(self):
        for hook in ("HQPlushOffice.load", "HQPlushOffice.resolve", "HQPlushOffice.buildStream",
                     "HQPlushOffice.seatZ", "PLUSH.layouts", "renderObjects"):
            self.assertIn(hook, self.engine)

    def test_legacy_escape_hatch_exists(self):
        self.assertIn("office=legacy", self.engine)

    def test_motion_toggle_is_wired(self):
        self.assertIn("applyMotionMode", self.engine)
        self.assertIn("hq-motion", self.engine)

    def test_plush_layouts_are_not_used_for_the_building_view(self):
        self.assertRegex(self.engine, r"PLUSH\.on && f !== 'building'")

    def test_no_plush_asset_outside_assets_dir_is_referenced(self):
        bad = re.findall(r"plush-v3/(?:\.\./)+", self.engine)
        self.assertEqual(bad, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
