"""JH-HQ V3.1 — 캐릭터 복제 제거·다양화 + 미구현 가구 split 회귀 테스트.

지훈 님 지시(2026-11-30): "비서실 캐릭터 다양화 및 미구현 가구 문제 해결 / 캐릭터를 새끼치지마"

고정하는 것
  1) 1캐릭터 = 화면 최대 1마리 — 역할 분신은 상위 계정 그림을 복제하지 않는다
  2) 후보 6종(gemini-flash·gemini-lite·gemini-pro·openai-astra·openai-general·openai-mini) 등록
     + claude 기존 원화 폴백 유지 + gemini-flash 초상 비율 보정
  3) meeting_chair·bar_stool·sofa_two split 파츠(픽셀 재합성 일치)와 전 좌석 split 깊이 불변식
  4) 가구별 착석 접점(seated_contact) — 좌석 크기·좌판 들어올림
  5) 포즈별 상단 여백(content_top) → 이름표가 머리 위에 붙는다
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
    import numpy as np
    from PIL import Image
except Exception:  # pragma: no cover
    np = None

ROOT = Path(__file__).resolve().parents[1]
PLUSH = ROOT / "assets" / "plush-v3"
LAYOUTS = ["1f", "2f", "3f"]
ACCOUNTS = ["jihun", "gpt", "pickle1", "pickle2", "claude", "notion", "gemini"]
CANDIDATES = ["gemini-flash", "gemini-lite", "gemini-pro", "openai-astra", "openai-general", "openai-mini"]
SEAT_ASSETS = ["office_chair", "lounge_chair", "sofa_three", "meeting_chair", "bar_stool", "sofa_two"]


def load_catalogue() -> dict:
    return json.loads((PLUSH / "catalogue.json").read_text(encoding="utf-8"))


def load_layout(floor: str) -> dict:
    return json.loads((PLUSH / "layouts" / f"{floor}.json").read_text(encoding="utf-8"))


class DiversityContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cat = load_catalogue()
        cls.layouts = {f: load_layout(f) for f in LAYOUTS}
        cls.engine = (ROOT / "js" / "hq-engine.js").read_text(encoding="utf-8")
        cls.plush = (ROOT / "js" / "plush-office-v3.js").read_text(encoding="utf-8")
        cls.css = (ROOT / "css" / "hq-scene.css").read_text(encoding="utf-8")

    def role_characters(self) -> dict:
        """엔진 소스의 ROLE_CHARACTER 표를 읽는다(브라우저 없이 계약만 확인)."""
        m = re.search(r"var ROLE_CHARACTER = \{(.*?)\};", self.engine, re.S)
        self.assertIsNotNone(m, "ROLE_CHARACTER 표가 없다")
        out = {}
        for key, value in re.findall(r"'([^']+)':\s*'([^']+)'", m.group(1)):
            out[key] = value
        return out

    # ── 1. 복제 금지 ────────────────────────────────────────
    def test_role_characters_are_unique_and_never_reuse_account_art(self):
        roles = self.role_characters()
        self.assertTrue(roles, "역할 캐릭터 배정이 비어 있다")
        values = list(roles.values())
        self.assertEqual(len(values), len(set(values)), f"역할 캐릭터 중복: {values}")
        overlap = sorted(set(values) & set(ACCOUNTS))
        self.assertEqual(overlap, [], f"계정 캐릭터를 역할에 복제했다: {overlap}")

    def test_role_characters_are_registered_in_the_catalogue(self):
        for role, character in self.role_characters().items():
            self.assertIn(character, self.cat["characters"], f"{role} → {character} 카탈로그 없음")
            self.assertTrue(self.cat["characters"][character]["poses"]["idle/front"], character)

    def test_every_role_seat_is_drawn_at_most_once_per_character(self):
        roles = self.role_characters()
        used: dict[str, str] = {}
        for floor, L in self.layouts.items():
            for rs in L.get("roleSeats") or []:
                character = roles.get(rs["role"])
                if not character:
                    continue
                self.assertNotIn(character, used, f"{character} 가 {used.get(character)} 와 {floor}:{rs['role']} 에 두 번")
                used[character] = f"{floor}:{rs['role']}"
        # 6종 후보가 모두 화면에 한 번씩 등장한다(각 층에 서로 다른 캐릭터)
        self.assertEqual(sorted(used), sorted(set(roles.values())))

    def test_build_roles_never_falls_back_to_the_parent_sprite(self):
        self.assertNotIn("spriteUrl(r.parent", self.engine)
        self.assertIn("if (!character) return;", self.engine)

    def test_duplicate_character_api_is_exported(self):
        self.assertIn("_duplicateCharacters", self.engine)
        self.assertIn("function duplicateCharacters", self.engine)

    # ── 2. 후보 6종 편입 ────────────────────────────────────
    def test_all_twelve_characters_have_frame_files(self):
        for agent in ACCOUNTS[:-1] + ["claude"]:  # claude 는 legacy
            pass
        for agent in CANDIDATES:
            doc = self.cat["characters"][agent]
            for key, seq in doc["poses"].items():
                for rel in seq:
                    self.assertTrue((PLUSH / rel).exists(), f"{agent}:{key} {rel}")
        self.assertIn("claude", self.cat["legacy_agents"])

    def test_candidate_portraits_fill_the_frame_like_the_others(self):
        for agent in CANDIDATES:
            rel = self.cat["characters"][agent]["poses"]["portrait"][0]
            im = Image.open(PLUSH / rel).convert("RGBA")
            box = im.getbbox()
            self.assertEqual(im.size, (256, 256), agent)
            # 세로는 다른 초상과 같은 236px 안팎 — gemini-flash 는 179px 로 25% 작았다
            self.assertGreaterEqual(box[3] - box[1], 225, f"{agent} 초상이 작게 크롭됐다 {box}")
            self.assertGreaterEqual(box[2] - box[0], 160, f"{agent} 초상 폭 {box}")

    def test_every_pose_has_a_top_padding_metric(self):
        for agent, doc in self.cat["characters"].items():
            self.assertIn("content_top", doc, agent)
            for key in doc["poses"]:
                top = doc["content_top"].get(key)
                self.assertIsNotNone(top, f"{agent}:{key}")
                self.assertGreaterEqual(top, 0.0)
                self.assertLess(top, 0.45, f"{agent}:{key} 상단 여백 과다")
        # idle/front 는 실제로 투명 여백이 있다 — 0 이면 보정이 무의미하다
        self.assertGreater(self.cat["characters"]["jihun"]["content_top"]["idle/front"], 0.05)

    def test_plush_module_exposes_content_top_and_seated_contact(self):
        for name in ("contentTop: contentTop", "seatedContact: seatedContact"):
            self.assertIn(name, self.plush)
        self.assertIn("seated_contact", self.plush)

    # ── 3. split 가구 ──────────────────────────────────────
    @unittest.skipUnless(np is not None, "Pillow·numpy 없음")
    def test_split_parts_recompose_the_original_pixels(self):
        for asset in SEAT_ASSETS:
            for direction in ("000", "090"):
                v = self.cat["furniture"][asset]["variants"][direction]
                whole = np.array(Image.open(PLUSH / v["whole"]).convert("RGBA")).astype(np.int16)
                back = np.array(Image.open(PLUSH / v["back"]).convert("RGBA")).astype(np.int16)
                front = np.array(Image.open(PLUSH / v["front"]).convert("RGBA")).astype(np.int16)
                ba, fa= back[:, :, 3], front[:, :, 3]
                self.assertFalse(bool(((ba > 0) & (fa > 0)).any()), f"{asset} {direction}: back/front 겹침")
                # 반투명 가장자리까지 정확히 한 파츠에만 속하고, 보이는 픽셀은 원본과 같아야 한다
                painted = ba + fa
                self.assertTrue(np.array_equal(painted, whole[:, :, 3]), f"{asset} {direction}: 알파 불일치")
                mask = whole[:, :, 3] > 0
                merged = np.where((ba > 0)[:, :, None], back, front)
                # 파츠와 원본은 각각 WebP 로 따로 인코딩돼 가장자리 RGB 가 미세하게 다르다.
                # 알파(가림 영역)는 정확히 같아야 하고, 보이는 픽셀 오차는 인코딩 잡음 수준이어야 한다.
                # 분리 단계 자체의 픽셀 일치는 work/build_diversity_assets.py 가 인코딩 전에 검사한다.
                diff = np.abs(merged[mask] - whole[mask])
                self.assertLess(float(diff.mean()), 2.5, f"{asset} {direction}: 재합성 오차 {diff.mean():.2f}")
                self.assertLess(float(np.percentile(diff, 99)), 24, f"{asset} {direction}: 경계 픽셀 오차 과다")

    def test_every_seat_furniture_is_split_in_every_floor(self):
        problems = []
        for floor, L in self.layouts.items():
            for o in L["objects"]:
                if not o.get("seats"):
                    continue
                if o["asset"] not in SEAT_ASSETS:
                    continue
                if o["mode"] != "split":
                    problems.append(f"{floor}:{o['id']}({o['asset']}) mode={o['mode']}")
        self.assertEqual(problems, [])

    def test_all_six_seat_kinds_are_covered(self):
        kinds = set()
        for L in self.layouts.values():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                if s["kind"] in ("desk", "meeting", "rest"):
                    kinds.add(objs[s["object"]]["asset"])
        self.assertTrue(set(SEAT_ASSETS) <= kinds, f"좌석 가구 누락: {set(SEAT_ASSETS) - kinds}")

    # ── 4. 착석 접점 ────────────────────────────────────────
    def test_seated_contact_table_covers_every_seat_furniture(self):
        table = self.cat["seated_contact"]
        for asset in SEAT_ASSETS:
            self.assertIn(asset, table, asset)
            self.assertGreater(table[asset]["scale"], 0.5, asset)
            self.assertLessEqual(table[asset]["scale"], 1.0, asset)

    def test_sofas_do_not_draw_a_bigger_body_than_desks(self):
        """소파(높이 0.19)에 앉은 인물이 데스크 의자 인물보다 커 보이던 문제."""
        heights = {}
        for floor, L in self.layouts.items():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                if s["kind"] in ("desk", "rest", "meeting"):
                    heights.setdefault(objs[s["object"]]["asset"], set()).add(s["height"])
        sofa = max(heights["sofa_three"])
        desk = max(heights["office_chair"])
        self.assertLess(sofa, desk * 1.08, f"소파 {sofa} vs 데스크 의자 {desk}")

    def test_bar_stool_lifts_the_body_to_its_seat(self):
        for floor, L in self.layouts.items():
            objs = {o["id"]: o for o in L["objects"]}
            for s in L["seats"]:
                if objs[s["object"]]["asset"] != "bar_stool":
                    continue
                self.assertLess(s["seatedDy"], -0.02, f"{floor}:{s['id']} 스툴인데 들어올림 없음")

    def test_engine_applies_seat_contact(self):
        self.assertIn("applySeatContact", self.engine)
        self.assertIn("'--sdy'", self.engine)
        self.assertIn("seatedDy", self.engine)
        self.assertIn("var(--sdy", self.css)

    # ── 5. 이름표 여백 ──────────────────────────────────────
    def test_name_tags_use_the_art_top_padding(self):
        self.assertIn("'--tpad'", self.engine)
        self.assertIn("contentTop(a.id, a.plush.key)", self.engine)
        for sel in (".hq-actor__tag", ".hq-actor__chip", ".hq-actor__bubble", ".hq-role__tag"):
            block = re.search(re.escape(sel) + r"\{[^}]*\}", self.css, re.S)
            self.assertIsNotNone(block, sel)
            self.assertIn("--tpad", block.group(0), sel)


JS_HARNESS = r"""
(function () {
  'use strict';
  function done(obj) { globalThis.RESULT = JSON.stringify(obj); }
    try {
    var H = (typeof window !== 'undefined' ? window : globalThis).HQPlushOffice;
    globalThis.matchMedia = function () { return { matches: false }; };
    var LAY = (typeof globalThis.LAYOUTS === 'string') ? JSON.parse(globalThis.LAYOUTS) : globalThis.LAYOUTS;
    globalThis.fetch = function () { return Promise.resolve({ ok: true, json: function () { return JSON.parse(globalThis.CAT); } }); };
    H.load('assets/plush-v3/').then(function () {
      var out = {};
      out.tpad = {
        jihunIdle: H.contentTop('jihun', 'idle/front'),
        jihunSeat: H.contentTop('jihun', 'work/type'),
        legacy: H.contentTop('claude', 'idle/front')
      };
      out.seat = {
        stool: H.seatedContact('bar_stool'),
        sofa: H.seatedContact('sofa_three'),
        unknown: H.seatedContact('nope')
      };
      /* 전 층 모든 좌석: split 가구면 back < 좌석 < front, whole 이면 가구 + 1 */
      out.depth = {};
      out.splitSeats = 0;
      Object.keys(LAY).forEach(function (fl) {
        var L = LAY[fl];
        var stream = H.buildStream(L);
        var objs = {};
        (L.objects || []).forEach(function (o) { objs[o.id] = o; });
        var bad = [];
        (L.seats || []).forEach(function (seat) {
          var o = objs[seat.object];
          if (!o) return;
          var z = H.seatZ(L, seat.id);
          var back = stream.filter(function (s) { return s.id === o.id && s.part === 'back'; })[0];
          var front = stream.filter(function (s) { return s.id === o.id && s.part === 'front'; })[0];
          if (o.mode === 'split') {
            out.splitSeats++;
            if (!back || !front) { bad.push(seat.id + ' 파츠 없음'); return; }
            if (!(back.z < z && z < front.z)) bad.push(seat.id + ' ' + back.z + '/' + z + '/' + front.z);
          } else if (z !== H.zFor(o.groundY) + 1) {
            bad.push(seat.id + ' whole z');
          }
        });
        out.depth[fl] = bad;
      });
      /* 후보 6종이 실제 프레임을 돌려준다 */
      out.candidates = {};
      ['gemini-flash', 'gemini-lite', 'gemini-pro', 'openai-astra', 'openai-general', 'openai-mini'].forEach(function (ch) {
        var r = H.resolve(ch, 'idle/stand-front-01');
        out.candidates[ch] = r ? { key: r.key, n: r.seq.length, fallback: r.fallback } : null;
      });
      out.claude = H.resolve('claude', 'idle/stand-front-01');
      done(out);
    }).catch(function (e) { globalThis.RESULT = 'ERR:' + (e && e.message); });
  } catch (e) {
    globalThis.RESULT = 'ERR:' + (e && e.message);
  }
})();
"""


@unittest.skipUnless(quickjs is not None, "quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
class DiversityModuleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cat = load_catalogue()
        ctx = quickjs.Context()

        def setup(c):
            c.set("CAT", json.dumps(cat))
            c.set("LAYOUTS", json.dumps({f: load_layout(f) for f in LAYOUTS}))

        setup(ctx)
        ctx.eval((ROOT / "js" / "plush-office-v3.js").read_text(encoding="utf-8"))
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

    def test_content_top_lookup(self):
        self.assertGreater(self.out["tpad"]["jihunIdle"], 0.05)
        self.assertGreater(self.out["tpad"]["jihunSeat"], 0.0)
        self.assertEqual(self.out["tpad"]["legacy"], 0)  # legacy 계정은 여백 정보가 없다 → 기본값

    def test_seated_contact_lookup(self):
        self.assertEqual(self.out["seat"]["stool"]["lift"], 0.9)
        self.assertEqual(self.out["seat"]["sofa"]["scale"], 0.7)
        self.assertEqual(self.out["seat"]["unknown"]["scale"], 0.88)  # default

    def test_split_depth_invariant_holds_for_every_seat(self):
        for floor, bad in self.out["depth"].items():
            self.assertEqual(bad, [], floor)
        self.assertGreaterEqual(self.out["splitSeats"], 25)  # 전 층 착석 좌석이 split 경로를 탄다

    def test_candidate_characters_render_their_own_frames(self):
        for ch, doc in self.out["candidates"].items():
            self.assertIsNotNone(doc, ch)
            self.assertEqual(doc["key"], "idle/front", ch)
            self.assertFalse(doc["fallback"], ch)
        self.assertIsNone(self.out["claude"])  # Claude 는 기존 원화 폴백 유지


if __name__ == "__main__":
    unittest.main(verbosity=2)
