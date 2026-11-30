"""JH-HQ · legacy(공용키) 읽기 전용 UX 가드(`js/readonly-guard.js`) 단위 테스트.

quickjs 로 실제 JS 파일을 실행해 확인한다:
    · `evaluate()` — legacy(role='legacy')·쓰기 권한 없음(canWrite=false)만 읽기 전용,
      로컬 데모·역할 키(owner/agent, canWrite=true)는 기존 그대로
    · 안내 문구에 '읽기 전용 · 공용키' 배지 라벨과 역할 전용 키(`JHQ_KEY_JIHUN`) 안내가 들어가는지
    · `apply()` — 배지·배너·발신자 상태 표시/숨김, 채팅 입력·전송·발신자 선택 disabled 잠금과 해제
      (전송 중 비활성처럼 다른 이유로 꺼 둔 버튼을 임의로 되살리지 않는지 포함)

quickjs 가 없는 환경에서는 skip 한다. 실브라우저 검증은 `test_readonly_guard_browser.py`.
"""
from __future__ import annotations

import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
JS_PATH = ROOT / "js" / "readonly-guard.js"

try:  # pragma: no cover - 환경 의존
    import quickjs  # type: ignore
except Exception:  # pragma: no cover - 환경 의존
    quickjs = None  # type: ignore


HARNESS = r"""
(function () {
  'use strict';
  var out = {};
  var window = {};
  %(src)s

  var G = window.HQReadonlyGuard;
  if (!G) return JSON.stringify({error: 'HQReadonlyGuard 미노출'});

  function node(extra) {
    var n = {
      hidden: false, disabled: false, textContent: '', attrs: {},
      setAttribute: function (k, v) { this.attrs[k] = String(v); },
      removeAttribute: function (k) { delete this.attrs[k]; }
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) n[k] = extra[k];
    return n;
  }

  var nodes = {
    readonlyBadge: node({hidden: true}),
    readonlyBanner: node({hidden: true}),
    readonlyBannerLabel: node(),
    readonlyBannerDetail: node(),
    senderState: node({hidden: true}),
    chatInput: node(),
    sendBtn: node(),
    senderSelect: node(),
    taskTitle: node(),
    board: node(),
    boardWide: node()
  };
  var controls = [nodes.chatInput, nodes.sendBtn, nodes.senderSelect, nodes.taskTitle];
  var doc = {
    documentElement: {classList: {isRo: null, toggle: function (c, v) { this.isRo = !!v; }}},
    getElementById: function (id) { return nodes[id] || null; },
    querySelectorAll: function (sel) { return sel.indexOf('#chatInput') >= 0 ? controls : []; }
  };

  function snap(label) {
    out[label] = {
      badgeHidden: nodes.readonlyBadge.hidden,
      badgeText: nodes.readonlyBadge.textContent,
      badgeKind: nodes.readonlyBadge.attrs['data-ro-kind'] || '',
      bannerHidden: nodes.readonlyBanner.hidden,
      bannerLabel: nodes.readonlyBannerLabel.textContent,
      bannerDetail: nodes.readonlyBannerDetail.textContent,
      senderHidden: nodes.senderState.hidden,
      senderText: nodes.senderState.textContent,
      inputDisabled: nodes.chatInput.disabled,
      sendDisabled: nodes.sendBtn.disabled,
      senderDisabled: nodes.senderSelect.disabled,
      taskDisabled: nodes.taskTitle.disabled,
      placeholder: nodes.chatInput.attrs.placeholder || '',
      rootReadonly: doc.documentElement.classList.isRo
    };
  }

  // ── evaluate(): 순수 판정 ────────────────────────────────────────
  out.evalLocal = G.evaluate({role: 'legacy', canWrite: false}, 'local');
  out.evalLegacy = G.evaluate({role: 'legacy', canWrite: false}, 'office_api');
  out.evalOwner = G.evaluate({actor: 'jihun', role: 'owner', canWrite: true}, 'office_api');
  out.evalAgent = G.evaluate({actor: 'pickle1', role: 'agent', canWrite: true}, 'office_api');
  out.evalNoWrite = G.evaluate({actor: 'gpt', role: 'agent', canWrite: false}, 'office_api');
  out.evalNull = G.evaluate(null, 'office_api');

  // ── apply(): legacy → 잠금/표시 ─────────────────────────────────
  nodes.sendBtn.disabled = true;           // 전송 중처럼 다른 이유로 이미 꺼 둔 버튼
  G.apply(doc, {role: 'legacy', canWrite: false}, 'office_api');
  out.currentIsReadOnly = G.isReadOnly();
  out.blockedLegacy = G.blockedMessage();
  snap('legacy');

  // 가드가 켜 둔 잠금은 역할 키로 다시 연결되면 풀리지만,
  // 다른 이유로 꺼 둔 버튼은 되살리지 않는다
  G.apply(doc, {actor: 'jihun', role: 'owner', canWrite: true}, 'office_api');
  out.ownerIsReadOnly = G.isReadOnly();
  out.ownerBlocked = G.blockedMessage();
  out.ownerSendStillDisabled = nodes.sendBtn.disabled;
  snap('owner');

  // ── 로컬 데모는 기존 그대로 ─────────────────────────────────────
  G.apply(doc, {role: 'legacy', canWrite: false}, 'local');
  snap('local');

  // ── 역할 키로 다시 연결되면 잠금 해제 ───────────────────────────
  G.apply(doc, {role: 'legacy', canWrite: false}, 'office_api');
  G.apply(doc, {actor: 'jihun', role: 'owner', canWrite: true}, 'office_api');
  snap('reconnected');

  return JSON.stringify(out);
})()
"""


def _load():
    src = JS_PATH.read_text(encoding="utf-8")
    return HARNESS % {"src": src}


@unittest.skipIf(quickjs is None, "quickjs 없음 — 단위 테스트 skip")
class ReadonlyGuardUnitTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        ctx = quickjs.Context()
        raw = ctx.eval(_load())
        cls.out = json.loads(raw)

    def test_01_module_exposed(self):
        self.assertNotIn("error", self.out)

    def test_02_local_demo_unchanged(self):
        self.assertFalse(self.out["evalLocal"]["readOnly"])
        self.assertEqual(self.out["evalLocal"]["kind"], "")

    def test_03_legacy_is_readonly_with_label(self):
        legacy = self.out["evalLegacy"]
        self.assertTrue(legacy["readOnly"])
        self.assertEqual(legacy["kind"], "legacy")
        self.assertEqual(legacy["label"], "읽기 전용 · 공용키")
        self.assertEqual(legacy["sender"], "읽기 전용(공용키)")
        self.assertIn("JHQ_KEY_JIHUN", legacy["detail"])
        self.assertIn("공용키는 읽기 전용", legacy["detail"])

    def test_04_role_keys_keep_writing(self):
        self.assertFalse(self.out["evalOwner"]["readOnly"])
        self.assertFalse(self.out["evalAgent"]["readOnly"])
        self.assertFalse(self.out["evalNull"]["readOnly"])

    def test_05_no_write_key_is_readonly_without_legacy_label(self):
        st = self.out["evalNoWrite"]
        self.assertTrue(st["readOnly"])
        self.assertEqual(st["kind"], "no_write")
        self.assertNotEqual(st["label"], "읽기 전용 · 공용키")

    def test_06_apply_shows_badge_banner_and_locks_composer(self):
        s = self.out["legacy"]
        self.assertTrue(s["rootReadonly"])
        self.assertFalse(s["badgeHidden"])
        self.assertEqual(s["badgeText"], "읽기 전용 · 공용키")
        self.assertEqual(s["badgeKind"], "legacy")
        self.assertFalse(s["bannerHidden"])
        self.assertEqual(s["bannerLabel"], "읽기 전용 · 공용키")
        self.assertIn("역할 전용 키", s["bannerDetail"])
        self.assertFalse(s["senderHidden"])
        self.assertEqual(s["senderText"], "읽기 전용(공용키)")
        self.assertTrue(s["inputDisabled"])
        self.assertTrue(s["sendDisabled"])
        self.assertTrue(s["senderDisabled"])
        self.assertTrue(s["taskDisabled"])
        self.assertIn("읽기 전용(공용키)", s["placeholder"])
        self.assertTrue(self.out["currentIsReadOnly"])
        self.assertIn("JHQ_KEY_JIHUN", self.out["blockedLegacy"])

    def test_07_owner_hides_guard_and_unlocks(self):
        s = self.out["owner"]
        self.assertFalse(s["rootReadonly"])
        self.assertTrue(s["badgeHidden"])
        self.assertTrue(s["bannerHidden"])
        self.assertTrue(s["senderHidden"])
        self.assertFalse(s["inputDisabled"])
        self.assertFalse(s["taskDisabled"])
        self.assertNotIn("읽기 전용(공용키)", s["placeholder"])
        self.assertFalse(self.out["ownerIsReadOnly"])
        self.assertEqual(self.out["ownerBlocked"], "")
        # 가드가 켜 두지 않은(전송 중 등 다른 이유의) 비활성은 그대로 둔다
        self.assertTrue(self.out["ownerSendStillDisabled"])

    def test_08_local_mode_clears_guard(self):
        s = self.out["local"]
        self.assertFalse(s["rootReadonly"])
        self.assertTrue(s["badgeHidden"])
        self.assertFalse(s["inputDisabled"])

    def test_09_reconnect_unlocks_after_legacy(self):
        s = self.out["reconnected"]
        self.assertFalse(s["inputDisabled"])
        self.assertTrue(s["badgeHidden"])
        self.assertTrue(s["senderHidden"])

    def test_10_settings_copy_dropped_old_shared_key_advice(self):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("구 공용키로, 신 서버에 붙였다면", html)
        self.assertNotIn("서버 교체 전이면 구 공용키로", html)
        self.assertIn("공용키는 읽기 전용으로만 동작", html)
        self.assertIn("JHQ_KEY_JIHUN", html)
        self.assertNotIn("#api_url=…&amp;api_key=…` 해시로 접속하면 자동 저장", html)
        self.assertIn("id=\"readonlyBadge\"", html)
        self.assertIn("id=\"readonlyBanner\"", html)
        self.assertIn("id=\"senderState\"", html)


if __name__ == "__main__":
    unittest.main()
