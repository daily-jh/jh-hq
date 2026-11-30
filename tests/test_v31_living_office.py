"""JH-HQ V3.1 — 살아 있는 오피스(모델 캐릭터 독립성·좌석 분산·자율 이동·사옥 뷰) 회귀 테스트.

지훈 님 실사용 피드백(2026-11-30)
  "얘네 이상하게 움직이고 / 모델별로 캐릭터 부여하기로 했잖아 / 각 AI가 분신이 아니고
   하나의 캐릭터성을 부여해 / 애들도 자유롭게 안 돌아다니잖아"

고정하는 것
  1) 반투명 분신 금지 — 대기 중에도 opacity 1 (CSS·엔진 양쪽)
  2) 모델 6종 = 독립 캐릭터(이름·직무·성격·소개·좌석). roster 7계정/18역할 계약은 그대로
  3) 캐릭터 좌표 겹침 0 — 모델끼리, 모델과 좌석 사이 모두
  4) 자율 이동 규칙(HQAutoRoam) — 업무·회의 우선, 5~12초 간격, 8~18초 휴식, 걷기 방향
  5) 전체 사옥 뷰 — 새 원본 이미지(building_reference)와 핀·층 카드 정렬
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

try:
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None

ROOT = Path(__file__).resolve().parents[1]
PLUSH = ROOT / "assets" / "plush-v3"
FLOORS = ["3f", "2f", "1f"]
MODEL_CHARACTERS = ["openai-general", "openai-astra", "openai-mini", "gemini-flash", "gemini-pro", "gemini-lite"]
MODEL_NAMES = {"General", "Astra", "Mini", "Flash", "Pro", "Lite"}


def load_layout(floor: str) -> dict:
    return json.loads((PLUSH / "layouts" / f"{floor}.json").read_text(encoding="utf-8"))


def load_building() -> dict:
    return json.loads((ROOT / "assets" / "layouts" / "building.json").read_text(encoding="utf-8"))


def role_characters(engine: str) -> dict:
    m = re.search(r"var ROLE_CHARACTER = \{(.*?)\};", engine, re.S)
    assert m, "ROLE_CHARACTER 표가 없다"
    return dict(re.findall(r"'([^']+)':\s*'([^']+)'", m.group(1)))


def model_table(engine: str) -> dict:
    """MODEL_CHARACTERS 표를 '캐릭터 id → 필드 dict' 로 읽는다(브라우저 없이 계약만)."""
    m = re.search(r"var MODEL_CHARACTERS = \{(.*?)\n  \};", engine, re.S)
    assert m, "MODEL_CHARACTERS 표가 없다"
    body = m.group(1)
    out = {}
    for cid in MODEL_CHARACTERS:
        km = re.search(r"'%s': \{(.*?)\n    \}" % re.escape(cid), body, re.S)
        assert km, f"{cid} 항목이 없다"
        fields = dict(re.findall(r"(\w+): '([^']*)'", km.group(1)))
        for key in ("name", "role", "family", "account", "mood", "desc", "standby", "busy", "rest"):
            assert key in fields, f"{cid}.{key} 누락"
        out[cid] = fields
    return out


class ModelCharacterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")
        cls.css = (ROOT / "css" / "hq-scene.css").read_text(encoding="utf-8")
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.roster = json.loads((ROOT / "assets" / "org" / "roster.json").read_text(encoding="utf-8"))
        cls.models = model_table(cls.engine)
        cls.cat = json.loads((PLUSH / "catalogue.json").read_text(encoding="utf-8"))

    # ── 1. 반투명 분신 금지 ─────────────────────────────────
    def test_role_images_are_fully_opaque(self):
        m = re.search(r"\.hq-role__img\{[^}]*\}", self.css, re.S)
        self.assertIsNotNone(m)
        self.assertIn("opacity:1", m.group(0).replace(" ", ""))
        self.assertNotRegex(m.group(0), r"opacity:\s*\.\d")

    def test_waiting_roles_are_not_faded_or_greyed(self):
        for block in re.findall(r"\.hq-role\.is-waiting[^{]*\{[^}]*\}", self.css, re.S):
            self.assertNotRegex(block, r"opacity:\s*(\.\d+|0\.\d+)", block)
            self.assertNotIn("grayscale", block, block)

    def test_mobile_does_not_fade_role_characters_either(self):
        mobile = self.css[self.css.index("@media (max-width:760px)"):]
        self.assertNotRegex(mobile, r"\.hq-role\.is-waiting\s+\.hq-role__img\{[^}]*opacity:\s*\.\d")
        self.assertNotRegex(mobile, r"\.hq-role__img\{[^}]*opacity:\s*\.\d")

    def test_engine_never_marks_roles_as_waiting_ghosts(self):
        self.assertNotIn("classList.toggle('is-waiting'", self.engine)
        self.assertIn("classList.remove('is-waiting')", self.engine)

    # ── 2. 독립 모델 캐릭터 ─────────────────────────────────
    def test_six_models_have_their_own_identity(self):
        self.assertEqual(set(self.models), set(MODEL_CHARACTERS))
        names = {m["name"] for m in self.models.values()}
        self.assertEqual(names, MODEL_NAMES)
        roles = [m["role"] for m in self.models.values()]
        self.assertEqual(len(roles), len(set(roles)), f"직무 중복: {roles}")
        for cid, m in self.models.items():
            self.assertTrue(m["desc"], cid)
            self.assertTrue(m["mood"], cid)
            self.assertIn(m["account"], ("gpt", "gemini"), cid)
            self.assertIn(cid, self.cat["characters"], cid)

    def test_role_assignment_points_at_model_characters_only(self):
        roles = role_characters(self.engine)
        self.assertEqual(sorted(roles.values()), sorted(MODEL_CHARACTERS))
        self.assertFalse(set(roles.values()) & {"jihun", "gpt", "pickle1", "pickle2", "claude", "notion", "gemini"})

    def test_server_account_contract_is_untouched(self):
        self.assertEqual(self.roster["owner"]["id"], "jihun")
        self.assertEqual(len(self.roster["accounts"]), 6)
        self.assertEqual(sum(len(a.get("roles", [])) for a in self.roster["accounts"]), 18)
        ids = {a["id"] for a in self.roster["accounts"]}
        self.assertEqual(ids, {"gpt", "pickle1", "pickle2", "claude", "notion", "gemini"})

    def test_model_detail_card_and_api_exist(self):
        for token in ("function showModel", "function renderModelDetail", "models: function ()", "_modelRuntime"):
            self.assertIn(token, self.engine)
        self.assertIn(".hq-detail__portrait", self.css)
        self.assertIn('data-model-account', self.engine)


class RoleSeatTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")
        cls.layouts = {f: load_layout(f) for f in FLOORS}
        cls.roles = role_characters(cls.engine)

    def boxes(self, floor):
        L = self.layouts[floor]
        ar = L["imageSize"]["w"] / L["imageSize"]["h"]
        out = {}
        for r in L.get("roleSeats") or []:
            if r["role"] not in self.roles:
                continue
            h = r.get("height", 0.115)
            w = h / ar
            out[r["role"]] = (r["x"] - w / 2, r["y"] - h, r["x"] + w / 2, r["y"])
        return out

    def test_each_model_is_drawn_exactly_once(self):
        seen = []
        for f in FLOORS:
            for r in self.layouts[f].get("roleSeats") or []:
                if r["role"] in self.roles:
                    seen.append(r["role"])
        self.assertEqual(sorted(seen), sorted(self.roles))
        self.assertEqual(len(seen), len(set(seen)), f"역할 좌석 중복: {seen}")

    def test_model_seat_boxes_do_not_overlap(self):
        def hit(a, b):
            return min(a[2], b[2]) - max(a[0], b[0]) > 0.0005 and min(a[3], b[3]) - max(a[1], b[1]) > 0.0005
        for f in FLOORS:
            boxes = self.boxes(f)
            keys = list(boxes)
            for i in range(len(keys)):
                for j in range(i + 1, len(keys)):
                    self.assertFalse(hit(boxes[keys[i]], boxes[keys[j]]), f"{f}: {keys[i]} ↔ {keys[j]} 겹침")

    def test_model_feet_do_not_stand_on_an_account_seat(self):
        """서 있는 캐릭터의 '발자국'이 다른 사람의 좌석 접점과 겹치면 안 된다(전신 사각형은 원근상 겹칠 수 있다)."""
        def hit(a, b):
            return min(a[2], b[2]) - max(a[0], b[0]) > 0.0005 and min(a[3], b[3]) - max(a[1], b[1]) > 0.0005
        def feet(box, height=0.035, frac=0.34):
            cx = (box[0] + box[2]) / 2
            w = (box[2] - box[0]) * frac
            return (cx - w / 2, box[3] - height, cx + w / 2, box[3])
        for f in FLOORS:
            L = self.layouts[f]
            ar = L["imageSize"]["w"] / L["imageSize"]["h"]
            for role, rb in self.boxes(f).items():
                fpb = feet(rb)
                for s in L["seats"]:
                    h = s.get("height", 0.15)
                    w = h / ar
                    sb = (s["anchorX"] - w / 2, s["anchorY"] - h, s["anchorX"] + w / 2, s["anchorY"])
                    self.assertFalse(hit(fpb, feet(sb, height=0.03)), f"{f}: {role} 발이 좌석 {s['id']} 위에 있다")

    def test_model_seats_stay_inside_the_floor(self):
        for f in FLOORS:
            for role, b in self.boxes(f).items():
                self.assertTrue(0 <= b[0] and b[2] <= 1 and 0 <= b[1] and b[3] <= 1, f"{f}:{role} {b}")

    def test_every_floor_has_wander_spots(self):
        for f in FLOORS:
            spots = self.layouts[f].get("modelSpots") or []
            self.assertGreaterEqual(len(spots), 3, f)
            for s in spots:
                self.assertTrue(0 <= s["x"] <= 1 and 0 <= s["y"] <= 1, s)
                self.assertTrue(s.get("label"), s)


class AutoRoamRuleTests(unittest.TestCase):
    """자율 이동 결정 규칙 — 브라우저 없이 같은 모듈을 실행한다."""

    @classmethod
    def setUpClass(cls) -> None:
        if quickjs is None:
            raise unittest.SkipTest("quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
        cls.ctx = quickjs.Context()
        cls.ctx.eval((ROOT / "js" / "hq-roam-v31.js").read_text(encoding="utf-8"))
        cls.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")

    def run_js(self, src):
        self.ctx.eval("globalThis.__r = undefined;")
        self.ctx.eval("(function(){" + src + "\n})();")
        return json.loads(str(self.ctx.eval("JSON.stringify(globalThis.__r)")))

    def test_eligibility_blocks_real_work_and_offline(self):
        out = self.run_js("""
          const R = globalThis.HQAutoRoam;
          const ok = {id:'a', status:'busy', seated:true, queue:0, trans:null, roam:null, seatKind:'desk', evidence:'decoration'};
          globalThis.__r = {
            ok: R.eligible(ok),
            offline: R.eligible({...ok, status:'offline'}),
            waiting: R.eligible({...ok, status:'waiting'}),
            meeting: R.eligible({...ok, status:'meeting'}),
            approval: R.eligible({...ok, status:'approval'}),
            verified: R.eligible({...ok, evidence:'verified'}),
            standing: R.eligible({...ok, seated:false}),
            queued: R.eligible({...ok, queue:2}),
            roaming: R.eligible({...ok, roam:{seatId:'x'}}),
            meetingSeat: R.eligible({...ok, seatKind:'meeting'})
          };""")
        self.assertTrue(out["ok"])
        for key in ("offline", "waiting", "meeting", "approval", "verified", "standing", "queued", "roaming", "meetingSeat"):
            self.assertFalse(out[key], key)

    def test_pick_returns_a_free_rest_seat_and_respects_reservations(self):
        out = self.run_js("""
          const R = globalThis.HQAutoRoam;
          const agents = [{id:'a', status:'busy', seated:true, queue:0, seatKind:'desk', seatId:'d1'},
                          {id:'b', status:'idle', seated:true, queue:0, seatKind:'rest', seatId:'r1'}];
          const seats = [{id:'r1', kind:'rest', label:'라운지1'}, {id:'r2', kind:'rest', label:'라운지2'},
                         {id:'c1', kind:'rest', label:'카페'}, {id:'m1', kind:'meeting', label:'회의'},
                         {id:'k1', kind:'desk', label:'데스크'}];
          const one = R.pick({agents, seats, occupied:{r1:'b'}, reserved:{r2:'a'}, roaming:0, rand:0.3});
          const none = R.pick({agents, seats, occupied:{r1:'b', c1:'x'}, reserved:{r2:'a'}, roaming:0, rand:0.3});
          const busy = R.pick({agents, seats, occupied:{}, reserved:{}, roaming:2, rand:0.3});
          globalThis.__r = {one, none, busy};""")
        self.assertIsNotNone(out["one"])
        self.assertIn(out["one"]["seatId"], {"c1"})       # 놓인 좌석·예약 좌석·데스크/회의석은 제외
        self.assertIsNone(out["none"])
        self.assertIsNone(out["busy"])

    def test_timing_bounds(self):
        out = self.run_js("""
          const R = globalThis.HQAutoRoam;
          globalThis.__r = {gap0: R.nextDelay(0), gap1: R.nextDelay(0.999),
                            dwell0: R.dwell(0), dwell1: R.dwell(0.999)};""")
        self.assertGreaterEqual(out["gap0"], 5000)
        self.assertLessEqual(out["gap1"], 12000)
        self.assertGreaterEqual(out["dwell0"], 8000)
        self.assertLessEqual(out["dwell1"], 18000)

    def test_walk_pose_follows_the_movement_vector(self):
        out = self.run_js("""
          const R = globalThis.HQAutoRoam;
          globalThis.__r = {
            down: R.walkPose(0, .1, 1.8), up: R.walkPose(0, -.1, 1.8),
            left: R.walkPose(-.1, 0, 1.8), right: R.walkPose(.1, 0, 1.8),
            downLeft: R.walkPose(-.02, .08, 1.8), upRight: R.walkPose(.02, -.08, 1.8)
          };""")
        self.assertEqual(out["down"], "walk/walk-front-01")
        self.assertEqual(out["up"], "walk/walk-back-01")
        self.assertEqual(out["left"], "walk/walk-left-01")
        self.assertEqual(out["right"], "walk/walk-right-01")
        self.assertEqual(out["downLeft"], "walk/walk-front-01")
        self.assertEqual(out["upRight"], "walk/walk-back-01")

    def test_engine_wires_the_scheduler_and_respects_motion_mode(self):
        for token in (
            "HQAutoRoam.pick(", "maybeAutoRoam", "tickRoam", "plan(a, { floor: S.floor, seatId: pick.seatId, state: 'rest' })",
            "motionLevel() !== 'full'", "transition/stand-up-01", "transition/sit-down-01",
            "a.roam", "dataset.roam", "resetRoam"
        ):
            self.assertTrue(token in self.engine, token)
        # 실제 업무 상태가 오면 산책 취소
        self.assertIn("m.status === 'meeting' || m.status === 'approval'", self.engine)

    def test_movement_guards_against_stuck_walking(self):
        self.assertIn("walkGuard", self.engine)
        self.assertIn("job.wait > 3000", self.engine)


class BuildingViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.b = load_building()
        cls.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")

    def test_new_building_reference_is_used(self):
        self.assertEqual(self.b["imageSize"], {"w": 1448, "h": 1086})
        for mood in ("day", "night"):
            rel = self.b["backgrounds"][mood]
            self.assertIn("assets/plush-v3/floors/building_", rel)
            self.assertTrue((ROOT / rel).exists(), rel)
        if Image:
            day = Image.open(ROOT / self.b["backgrounds"]["day"])
            self.assertEqual(day.size, (1448, 1086))
            night = Image.open(ROOT / self.b["backgrounds"]["night"])
            self.assertEqual(night.size, day.size)
            self.assertNotEqual((ROOT / self.b["backgrounds"]["day"]).read_bytes()[:200],
                                (ROOT / self.b["backgrounds"]["night"]).read_bytes()[:200])

    def test_pins_align_with_the_three_floors(self):
        pins = {p["id"]: p for p in self.b["pins"]}
        self.assertGreaterEqual(len(pins), 6)
        bands = {"3f": (0.03, 0.30), "2f": (0.30, 0.57), "1f": (0.57, 0.80)}
        for pid, p in pins.items():
            self.assertTrue(0 <= p["x"] <= 1 and 0 <= p["y"] <= 1, pid)
            if pid.startswith("b.meet"):
                self.assertTrue(0.80 <= p["x"] <= 0.97, "대회의실 핀은 오른쪽 회의실 위에 있어야 한다")
        # 각 층 핀이 그 층 띠 안에 있는지(층 사이 여백으로 튀지 않게)
        self.assertLess(pins["b.approval"]["y"], bands["3f"][1])
        self.assertTrue(bands["2f"][0] <= pins["b.system"]["y"] <= bands["2f"][1])
        self.assertTrue(bands["1f"][0] <= pins["b.docs"]["y"] <= bands["1f"][1])
        # 카페 핀은 카페 구역(x .30) 위
        self.assertTrue(0.24 <= pins["b.cafe"]["x"] <= 0.40)

    def test_floor_cards_and_member_spots_cover_the_building(self):
        labels = {b["floor"]: b for b in self.b["bands"]}
        self.assertEqual(set(labels), {"3f", "2f", "1f"})
        for f, b in labels.items():
            self.assertTrue(b["label"].startswith(f[:1].upper() + "F"), b)
            self.assertTrue(0 <= b["cardX"] <= 1 and 0 <= b["cardY"] <= 1)
            self.assertLessEqual(b["cardX"] + b["cardW"], 1)
        members = {m["member"] for m in self.b["memberSpots"]}
        self.assertEqual(members, {"jihun", "gpt", "pickle1", "pickle2", "claude", "notion", "gemini"})
        for m in self.b["memberSpots"]:
            self.assertTrue(0 <= m["x"] <= 1 and 0 <= m["y"] <= 1, m)

    def test_building_view_does_not_slide_characters_through_walls(self):
        self.assertIn("사옥 조감도에서 가구·벽을 지나 미끄러지지 않게 한다", self.engine)
        self.assertNotIn("a.node.classList.add('is-glide')", self.engine)

    def test_scene_uses_the_building_layout(self):
        self.assertIn("'assets/layouts/' + f + '.json'", self.engine)
        self.assertIn("f !== 'building'", self.engine)


if __name__ == "__main__":
    unittest.main(verbosity=2)
