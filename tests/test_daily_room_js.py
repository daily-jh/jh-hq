"""JH-HQ V3.0 — 일상업무 보고창 화면 모듈(`js/daily-room-v3.js`) 동작 테스트.

quickjs(Python 바인딩)로 실제 JS 파일을 실행해 확인한다:
    · UMD 로딩·공개 API(`createClient`·`createDailyRoom`·`mountTab`)
    · API 클라이언트의 경로·헤더(x-api-key)·성공/403 오류 해석
    · 현황판 카드 렌더(카테고리·상태·지표, 미보고 카드), 연결 배지, 읽기 전용 비활성 버튼
    · 인계 버튼이 남기는 메시지(kind=handoff, handoff_to, idempotency-key) 내용
    · 서버 미연결 상태에서 가짜 현황을 만들지 않고 안내 배너만 보여 주는지

quickjs 가 없는 환경에서는 skip 한다(기본 테스트 스위트를 깨지 않기 위해).
네트워크·DOM 실브라우저는 쓰지 않고, 최소 DOM 스텁과 가짜 fetch 만 쓴다.
"""
from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS_PATH = ROOT / "js" / "daily-room-v3.js"

try:  # pragma: no cover - 환경 의존
    import quickjs  # type: ignore
except Exception:  # pragma: no cover - 환경 의존
    quickjs = None  # type: ignore


HARNESS = r"""
(function () {
  'use strict';
  var out = {};
  function iso(offsetMs) { return new Date(Date.now() - (offsetMs || 0)).toISOString(); }

  var summary = {
    summary: {
      room: 'daily', revision: 3, generated_at: iso(60000), updated_at: iso(120000),
      updated_by: 'pickle1', note: null,
      categories: [
        { key: 'experience', label: '체험단', owner: 'pickle1', status: 'monitoring',
          status_label: '감시 중', headline: '체험단 225건 대기 / 12곳 당첨',
          metrics: { waiting: 225, won: 12 }, note: null,
          updated_at: iso(120000), updated_by: 'pickle1' }
      ],
      actions: [
        { action_id: 'act_aaaa1111', kind: 'decision', kind_label: '결정 필요',
          title: '온천 숙소 진행 여부', owner: 'jihun', due_at: '2099-12-31',
          handoff_to: null, note: null, status: 'open',
          created_at: iso(300000), updated_at: iso(300000), created_by: 'pickle1' },
        { action_id: 'act_bbbb2222', kind: 'handoff', kind_label: '협업 인계',
          title: '탈퇴 일정 노션 반영', owner: 'pickle2', due_at: null,
          handoff_to: 'notion', note: null, status: 'open',
          created_at: iso(300000), updated_at: iso(300000), created_by: 'pickle2' }
      ],
      counts: { categories: 1, open_actions: 2, due_soon: 0, decisions_open: 1,
                handoffs_open: 1, categories_by_status: { monitoring: 1 } },
      handoffs: { notion: [{ action_id: 'act_bbbb2222', title: '탈퇴 일정 노션 반영' }],
                  gpt: [], gemini: [] }
    },
    reader: { actor: 'pickle1', role: 'report_subject', can_write: true,
              can_write_summary: true }
  };
  var contract = {
    room: 'daily',
    categories: [
      { key: 'experience', label: '체험단', owner: 'pickle1' },
      { key: 'fukuoka_deals', label: '후쿠오카 항공권·숙소 특가 감시', owner: 'pickle2' }
    ]
  };
  var feed = {
    room: 'daily', count: 1, since: 0, next_since: 7,
    messages: [{ seq: 7, message_id: 'dm_1', room: 'daily', sender: 'pickle1',
                 kind: 'report', category: 'experience', category_label: '체험단',
                 handoff_to: null, text: '체험단 225건 대기 / 12곳 당첨',
                 created_at: iso(180000) }],
    reader: summary.reader
  };

  function makeDoc() {
    var head = { appendChild: function () {} };
    return {
      hidden: false,
      head: head,
      documentElement: { appendChild: function () {} },
      getElementById: function () { return null; },
      createElement: function (tag) {
        return {
          tagName: tag, className: '', id: '', textContent: '', style: {},
          children: [], innerHTML: '',
          setAttribute: function (k, v) { this[k] = v; },
          appendChild: function (c) { this.children.push(c); },
          addEventListener: function () {},
          querySelector: function () { return null; },
          querySelectorAll: function () { return []; },
          removeChild: function () {}
        };
      }
    };
  }
  function makeContainer() {
    return { children: [], appendChild: function (c) { this.children.push(c); } };
  }

  function fakeClient(reader, opts) {
    opts = opts || {};
    var sent = [];
    var rejected = null;
    function ok(value) { return rejected ? Promise.reject(rejected) : Promise.resolve(value); }
    return {
      sent: sent,
      whoami: function () { return ok(reader); },
      contract: function () { return rejected ? Promise.reject(rejected) : Promise.resolve(contract); },
      getSummary: function () { return ok(opts.noSummary ? { summary: {
        room: 'daily', revision: 0, categories: [], actions: [],
        counts: { categories: 0, open_actions: 0 } }, reader: reader } : {
        summary: summary.summary, reader: reader }); },
      getMessages: function () { return ok({ room: 'daily', messages: [], next_since: 0,
        reader: reader }); },
      postMessage: function (payload, key) {
        sent.push({ payload: payload, key: key });
        return Promise.resolve({ room: 'daily', message: { seq: 8 }, idempotent: false });
      }
    };
  }

  function error(status, code, message) {
    var err = new Error(message);
    err.status = status;
    err.code = code;
    return err;
  }

  async function main() {
    out.version = HQDailyRoom.VERSION;
    out.api = Object.keys(HQDailyRoom).sort();

    // 카드 지표는 js/hq-mobile-status-v419.js 의 사전을 쓴다. 하네스에서는 그 사전만
    // 같은 모양으로 대신 세워 지표 렌더 경로를 그대로 검사한다.
    globalThis.HQMobileStatus = {
      metricsForDisplay: function (metrics) {
        return Object.keys(metrics || {}).slice(0, 6).map(function (k) {
          return { label: k, value: String(metrics[k]) };
        });
      }
    };

    // 1) API 클라이언트 — 경로·헤더·오류 해석
    var captures = [];
    var responses = [
      { ok: true, status: 200, body: { room: 'daily', messages: [], next_since: 0 } },
      { ok: false, status: 403, body: { error: 'legacy_shared_key_forbidden', message: '공용키 금지' } }
    ];
    function fakeFetch(url, init) {
      captures.push({ url: url, init: init });
      var res = responses.shift();
      return Promise.resolve({
        ok: res.ok, status: res.status,
        text: function () { return Promise.resolve(JSON.stringify(res.body)); }
      });
    }
    var client = HQDailyRoom.createClient({
      apiBase: 'https://example.invalid/', getKey: function () { return 'secret-role-key'; },
      fetch: fakeFetch
    });
    await client.getMessages({ since: 3, limit: 5 });
    var failed = null;
    try { await client.getSummary(); } catch (e) { failed = e; }
    out.client = {
      url: captures[0].url,
      method: captures[0].init.method,
      keyHeader: captures[0].init.headers['x-api-key'],
      errorStatus: failed && failed.status,
      errorCode: failed && failed.code,
      errorMessage: failed && failed.message
    };

    // 2) 연결 됨 + 보고 카드 렌더
    var c1 = fakeClient(summary.reader);
    var room = HQDailyRoom.createDailyRoom({ document: makeDoc(), client: c1, pollMs: 0 });
    var box = makeContainer();
    room.mount(box);
    await room.start();
    var html = box.children[0].innerHTML;
    out.live = {
      connection: room.state.connection,
      hasHeadline: html.indexOf('체험단 225건 대기 / 12곳 당첨') >= 0,
      hasStatus: html.indexOf('감시 중') >= 0,
      hasMetric: html.indexOf('waiting 225') >= 0,
      unreportedCard: html.indexOf('미보고') >= 0,
      badge: html.indexOf('서버 연결됨') >= 0,
      hasNotionHook: html.indexOf('노션 인계') >= 0,
      hasGptHook: html.indexOf('GPT 협업') >= 0,
      compose: html.indexOf('data-hqd="send"') >= 0,
      noFakeHandoff: html.indexOf('인계 완료') < 0
    };

    // 3) 인계 요청이 남기는 메시지
    var action = summary.summary.actions[0];
    await room.requestHandoff(action, 'notion');
    var sent = c1.sent[0];
    out.handoff = {
      count: c1.sent.length,
      kind: sent.payload.kind,
      target: sent.payload.handoff_to,
      clientRef: sent.payload.client_ref,
      idempotencyKey: sent.key,
      textHasTitle: sent.payload.text.indexOf('온천 숙소 진행 여부') >= 0,
      notice: room.state.notice
    };

    // 4) 읽기 전용 계정 — 인계 버튼 비활성
    var readerOnly = { actor: 'claude', role: 'reader', can_write: false, can_write_summary: false };
    var room2 = HQDailyRoom.createDailyRoom({ document: makeDoc(),
      client: fakeClient(readerOnly), pollMs: 0 });
    var box2 = makeContainer();
    room2.mount(box2);
    await room2.start();
    var html2 = box2.children[0].innerHTML;
    out.readOnly = {
      connection: room2.state.connection,
      disabled: html2.indexOf('disabled') >= 0,
      hasHook: html2.indexOf('노션 인계') >= 0,
      noCompose: html2.indexOf('data-hqd="send"') < 0
    };

    // 5) 서버 미연결 — 안내만, 가짜 카드 없음
    var offlineClient = fakeClient(null);
    offlineClient.whoami = function () { return Promise.reject(error(0, 'no_fetch', '연결 실패')); };
    offlineClient.getSummary = function () {
      return Promise.reject(error(0, 'no_fetch', '연결 실패'));
    };
    offlineClient.getMessages = function () {
      return Promise.reject(error(0, 'no_fetch', '연결 실패'));
    };
    var room3 = HQDailyRoom.createDailyRoom({ document: makeDoc(), client: offlineClient,
      pollMs: 0 });
    var box3 = makeContainer();
    room3.mount(box3);
    await room3.start();
    var html3 = box3.children[0].innerHTML;
    out.offline = {
      connection: room3.state.connection,
      banner: html3.indexOf('V3 서버에 연결되지 않았습니다') >= 0,
      noRealNumbers: html3.indexOf('225건') < 0,
      unreported: html3.indexOf('미보고') >= 0
    };

    // 6) mountTab 계약 — 탭으로 바로 붙일 수 있는 형태
    var tab = HQDailyRoom.mountTab(makeContainer(),
      { document: makeDoc(), client: fakeClient(summary.reader), pollMs: 0 });
    out.tab = { id: tab.id, label: tab.label, hasRefresh: typeof tab.refresh === 'function',
                hasStop: typeof tab.stop === 'function' };
    await tab.start();
    tab.stop();

    // 7) fetch 주입 없이 기본 호출 — 전역 fetch 만 있는 환경에서 마운트·폴링·요청이 돈다.
    //    (수정 전에는 팩토리 안 `fetch.bind(root)` 가 ReferenceError: root is not defined 로 죽었다)
    var globalCalls = [];
    globalThis.fetch = function (url, init) {
      globalCalls.push({ url: url, init: init });
      var body = {};
      if (url.indexOf('/api/whoami') >= 0) body = summary.reader;
      else if (url.indexOf('/contract') >= 0) body = contract;
      else if (url.indexOf('/api/daily/summary') >= 0) body = { summary: summary.summary, reader: summary.reader };
      else body = { room: 'daily', messages: [], next_since: 0, reader: summary.reader };
      return Promise.resolve({
        ok: true, status: 200,
        text: function () { return Promise.resolve(JSON.stringify(body)); }
      });
    };
    var threw = null;
    var noInjectTab = null;
    var noInjectHost = makeContainer();
    try {
      noInjectTab = HQDailyRoom.mountTab(noInjectHost,
        { apiBase: '', getKey: function () { return 'global-key'; }, document: makeDoc(), pollMs: 0 });
      await noInjectTab.start();
    } catch (e) { threw = String(e && (e.stack || e.message) || e); }
    out.defaultCall = {
      threw: threw,
      connection: noInjectTab ? noInjectTab.room.state.connection : null,
      requests: globalCalls.length,
      keyHeader: globalCalls[0] ? globalCalls[0].init.headers['x-api-key'] : null,
      headline: noInjectHost.children[0]
        ? String(noInjectHost.children[0].innerHTML).indexOf('체험단 225건') >= 0 : false
    };
    if (noInjectTab) noInjectTab.stop();

    // 8) 마감 라벨 — 화면 날짜 기준(하루 밀리지 않음)
    var fixedNow = new Date(2026, 10, 29, 20, 53, 0).getTime();
    out.due = {
      today: HQDailyRoom.dueLabel('2026-11-29', fixedNow),
      tomorrow: HQDailyRoom.dueLabel('2026-11-30', fixedNow),
      twoDays: HQDailyRoom.dueLabel('2026-12-01', fixedNow),
      yesterday: HQDailyRoom.dueLabel('2026-11-28', fixedNow),
      tonight: HQDailyRoom.dueLabel('2026-11-29T23:00:00+09:00', fixedNow),
      empty: HQDailyRoom.dueLabel('', fixedNow)
    };

    // 8-b) 마감 업무의 긴급도 라벨 — 13일 뒤 일감을 '마감 임박'으로 보이지 않는다.
    out.deadline = {
      overdue2: HQDailyRoom.deadlineState('2026-11-27', fixedNow),
      today: HQDailyRoom.deadlineState('2026-11-29', fixedNow),
      inTwo: HQDailyRoom.deadlineState('2026-12-01', fixedNow),
      inThree: HQDailyRoom.deadlineState('2026-12-02', fixedNow),
      inFour: HQDailyRoom.deadlineState('2026-12-03', fixedNow),
      far: HQDailyRoom.deadlineState('2026-12-21', fixedNow),
      noDue: HQDailyRoom.deadlineState(null, fixedNow),
      badDue: HQDailyRoom.deadlineState('invalid', fixedNow),
      kindDeadline: HQDailyRoom.actionKindLabel({ kind: 'deadline', due_at: '2026-12-21' }, fixedNow),
      kindDecision: HQDailyRoom.actionKindLabel({ kind: 'decision', due_at: '2026-12-21' }, fixedNow),
      kindHandoff: HQDailyRoom.actionKindLabel({ kind: 'handoff', due_at: null }, fixedNow),
      metaOverdue: HQDailyRoom.actionMeta({ kind: 'deadline', owner: 'pickle1', due_at: '2026-11-27' }, fixedNow),
      metaToday: HQDailyRoom.actionMeta({ kind: 'deadline', owner: 'pickle1', due_at: '2026-11-29' }, fixedNow),
      metaSoon: HQDailyRoom.actionMeta({ kind: 'deadline', owner: 'pickle1', due_at: '2026-12-01' }, fixedNow),
      metaFar: HQDailyRoom.actionMeta({ kind: 'deadline', owner: 'pickle2', due_at: '2026-12-21' }, fixedNow),
      metaNoOwner: HQDailyRoom.actionMeta({ kind: 'decision', owner: '', due_at: null }, fixedNow)
    };

    // 8-c) 서울 날짜 — Intl 이 없어도 같은 값(이 하네스에는 Intl 없음)
    out.seoul = {
      hasIntl: typeof Intl !== 'undefined',
      morning: HQDailyRoom.seoulYmd(new Date('2026-11-29T20:00:00+09:00')),
      lateNight: HQDailyRoom.seoulYmd(new Date('2026-11-29T23:30:00+09:00')),
      utcPreviousDay: HQDailyRoom.seoulYmd(new Date('2026-11-29T16:00:00Z')),
      invalid: HQDailyRoom.seoulYmd(new Date('invalid'))
    };

    // 9) 운영 AWS 서버가 아직 v3 를 모를 때 — whoami 401 + 보고창 경로 404.
    //    키는 맞는데 '역할 키를 확인하세요'로 잘못 안내하지 않고 '서버 미적용'으로 보여 준다.
    globalThis.fetch = function (url) {
      var status = 401, body = { error: 'unauthorized' };
      if (url.indexOf('/api/rooms/daily/contract') >= 0 || url.indexOf('/api/daily/summary') >= 0 ||
          url.indexOf('/api/rooms/daily/messages') >= 0) {
        status = 404;
        body = { error: 'not found' };
      }
      return Promise.resolve({
        ok: false, status: status,
        text: function () { return Promise.resolve(JSON.stringify(body)); }
      });
    };
    var legacyHost = makeContainer();
    var legacyTab = HQDailyRoom.mountTab(legacyHost,
      { apiBase: '', getKey: function () { return 'role-key-1'; }, document: makeDoc(), pollMs: 0 });
    await legacyTab.start();
    var legacyHtml = legacyHost.children[0] ? String(legacyHost.children[0].innerHTML) : '';
    out.legacyServer = {
      connection: legacyTab.room.state.connection,
      reason: legacyTab.room.state.reason,
      badge: legacyHtml.indexOf('서버 미적용') >= 0,
      banner: legacyHtml.indexOf('아직 올라가지 않았습니다') >= 0,
      noKeyHint: legacyHtml.indexOf('역할 키(x-api-key)를 확인') < 0,
      unreported: legacyHtml.indexOf('미보고') >= 0,
      noHtmlDump: legacyHtml.indexOf('<!DOCTYPE') < 0 && legacyHtml.indexOf('<html') < 0
    };
    legacyTab.stop();

    // 10) HTML 오류 페이지(정적 호스팅 404) — 배너에 HTML 원문을 쏟지 않는다.
    globalThis.fetch = function () {
      return Promise.resolve({
        ok: false, status: 404,
        text: function () { return Promise.resolve('<!DOCTYPE html><html><head><title>404</title></head><body><h1>404</h1></body></html>'); }
      });
    };
    var htmlHost = makeContainer();
    var htmlTab = HQDailyRoom.mountTab(htmlHost,
      { apiBase: '', getKey: function () { return ''; }, document: makeDoc(), pollMs: 0 });
    await htmlTab.start();
    var htmlHtml = htmlHost.children[0] ? String(htmlHost.children[0].innerHTML) : '';
    out.htmlErrorPage = {
      connection: htmlTab.room.state.connection,
      noHtml: htmlHtml.indexOf('<title>') < 0 && htmlHtml.indexOf('<body>') < 0,
      banner: htmlHtml.indexOf('아직 올라가지 않았습니다') >= 0
    };
    htmlTab.stop();

    // 11) legacy 공용키(읽기 전용) — whoami 는 401(사람 아님)이지만 보고창 조회는 200.
    //     키를 다시 넣으라고 막지 않고 '서버 연결됨' + 읽기 전용으로 보여야 한다(2026-11-29 승인).
    var legacyReader = {
      actor: 'legacy_shared_key', role: 'reader', credential: 'legacy_shared_key',
      state: 'legacy_read_only', can_write: false, can_write_summary: false
    };
    globalThis.fetch = function (url) {
      if (url.indexOf('/api/whoami') >= 0) {
        return Promise.resolve({
          ok: false, status: 401,
          text: function () {
            return Promise.resolve(JSON.stringify({ error: 'legacy_shared_key', role: 'legacy' }));
          }
        });
      }
      var body;
      if (url.indexOf('/contract') >= 0) body = contract;
      else if (url.indexOf('/api/daily/summary') >= 0) body = { summary: summary.summary, reader: legacyReader };
      else body = { room: 'daily', messages: summary.messages || [], next_since: 0, reader: legacyReader };
      return Promise.resolve({
        ok: true, status: 200,
        text: function () { return Promise.resolve(JSON.stringify(body)); }
      });
    };
    var sharedHost = makeContainer();
    var sharedTab = HQDailyRoom.mountTab(sharedHost,
      { apiBase: '', getKey: function () { return 'shared-key-1'; }, document: makeDoc(), pollMs: 0 });
    await sharedTab.start();
    var sharedHtml = sharedHost.children[0] ? String(sharedHost.children[0].innerHTML) : '';
    out.sharedKey = {
      connection: sharedTab.room.state.connection,
      // 공용키는 '서버 연결됨'이 아니라 읽기 전용임을 글자로 밝힌다(안 C).
      readonlyLabel: sharedHtml.indexOf('읽기 전용 · 공용키') >= 0,
      liveLabel: sharedHtml.indexOf('서버 연결됨') >= 0,
      headline: sharedHtml.indexOf('체험단 225건') >= 0,
      noCompose: sharedHtml.indexOf('data-hqd="text"') < 0,
      noKeyHint: sharedHtml.indexOf('역할 키(x-api-key)를 확인') < 0,
      noOffline: sharedHtml.indexOf('V3 서버에 연결되지 않았습니다') < 0,
      canWrite: !!(sharedTab.room.state.reader && sharedTab.room.state.reader.can_write)
    };
    sharedTab.stop();

    room.stop();
    room2.stop();
    room3.stop();
    return out;
  }

  main().then(function (value) { globalThis.RESULT = JSON.stringify(value); },
              function (err) { globalThis.RESULT = 'ERR:' + (err && (err.stack || err.message) || err); });
})();
"""


def _run_harness() -> dict:
    ctx = quickjs.Context()
    ctx.eval("globalThis.setInterval=function(){return 1;};globalThis.clearInterval=function(){};")
    ctx.eval(JS_PATH.read_text(encoding="utf-8"))
    ctx.eval(HARNESS)
    for _ in range(10000):
        if ctx.eval("typeof RESULT !== 'undefined'"):
            break
        if not ctx.execute_pending_job():
            break
    raw = ctx.eval("typeof RESULT === 'undefined' ? '' : RESULT")
    result = str(raw)
    if result.startswith("ERR:"):
        raise AssertionError("JS harness failed: " + result)
    return json.loads(result)


@unittest.skipUnless(quickjs is not None, "quickjs 가 없어 JS 모듈 테스트를 건너뜁니다")
class DailyRoomJsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.out = _run_harness()

    def test_module_loads_with_public_api(self):
        self.assertEqual(self.out["version"], "1.5.0")
        for name in ("createClient", "createDailyRoom", "mountTab", "DailyApiError", "dueLabel",
                     "deadlineState", "actionKindLabel", "actionMeta", "seoulYmd"):
            self.assertIn(name, self.out["api"])

    def test_default_mount_uses_global_fetch_without_injection(self):
        """Blocker 1 회귀 — fetch·client 주입 없이 mountTab 기본 호출만으로 동작한다."""
        default = self.out["defaultCall"]
        self.assertIsNone(default["threw"], default["threw"])
        self.assertEqual(default["connection"], "live")
        self.assertGreaterEqual(default["requests"], 3)  # whoami + contract + summary + messages
        self.assertEqual(default["keyHeader"], "global-key")
        self.assertTrue(default["headline"])

    def test_due_label_is_not_a_day_off(self):
        due = self.out["due"]
        self.assertEqual(due["today"], "오늘")
        self.assertEqual(due["tomorrow"], "내일")
        self.assertEqual(due["twoDays"], "2일 뒤")
        self.assertEqual(due["yesterday"], "1일 지남")
        self.assertEqual(due["tonight"], "오늘")
        self.assertEqual(due["empty"], "")

    def test_deadline_state_uses_real_due_date(self):
        """13일 뒤 마감까지 '마감 임박'으로 보이던 라벨을 실제 기한으로 다시 계산한다."""
        d = self.out["deadline"]
        self.assertEqual(d["overdue2"], "기한 지남")
        self.assertEqual(d["today"], "오늘 마감")
        self.assertEqual(d["inTwo"], "마감 임박")
        self.assertEqual(d["inThree"], "마감 임박")
        self.assertEqual(d["inFour"], "마감")
        self.assertEqual(d["far"], "마감")
        self.assertEqual(d["noDue"], "마감")
        self.assertEqual(d["badDue"], "마감")
        self.assertEqual(d["kindDeadline"], "마감")
        self.assertEqual(d["kindDecision"], "결정 필요")
        self.assertEqual(d["kindHandoff"], "협업 인계")

    def test_action_meta_does_not_repeat_lateness(self):
        d = self.out["deadline"]
        self.assertEqual(d["metaOverdue"], "기한 지남 · 피클1 (2026-11-27)")
        self.assertEqual(d["metaToday"], "오늘 마감 · 피클1 (2026-11-29)")
        self.assertEqual(d["metaSoon"], "마감 임박 · 피클1 · 2일 뒤 (2026-12-01)")
        self.assertEqual(d["metaFar"], "마감 · 피클2 · 22일 뒤 (2026-12-21)")
        self.assertEqual(d["metaNoOwner"], "결정 필요 · 담당 미지정")

    def test_seoul_date_does_not_need_intl(self):
        """Intl 이 없는 실행 환경(구형 웹뷰·이 하네스)에서도 일일수확 날짜가 서울 기준이다."""
        seoul = self.out["seoul"]
        self.assertFalse(seoul["hasIntl"], "하네스에 Intl 이 생기면 대체 경로를 검사하지 못합니다")
        self.assertEqual(seoul["morning"], "2026-11-29")
        self.assertEqual(seoul["lateNight"], "2026-11-29")
        self.assertEqual(seoul["utcPreviousDay"], "2026-11-30")
        self.assertEqual(seoul["invalid"], "")

    def test_client_uses_daily_paths_headers_and_reads_errors(self):
        client = self.out["client"]
        self.assertEqual(client["url"], "https://example.invalid/api/rooms/daily/messages"
                                        "?since=3&limit=5")
        self.assertEqual(client["method"], "GET")
        self.assertEqual(client["keyHeader"], "secret-role-key")
        self.assertEqual(client["errorStatus"], 403)
        self.assertEqual(client["errorCode"], "legacy_shared_key_forbidden")
        self.assertEqual(client["errorMessage"], "공용키 금지")

    def test_summary_cards_render_without_pretending(self):
        live = self.out["live"]
        self.assertEqual(live["connection"], "live")
        self.assertTrue(live["hasHeadline"])
        self.assertTrue(live["hasStatus"])
        self.assertTrue(live["hasMetric"])
        self.assertTrue(live["unreportedCard"])  # 보고 안 된 카테고리는 '미보고'
        self.assertTrue(live["badge"])
        self.assertTrue(live["hasNotionHook"])
        self.assertTrue(live["hasGptHook"])
        self.assertTrue(live["compose"])
        self.assertTrue(live["noFakeHandoff"])

    def test_handoff_button_records_request_only(self):
        handoff = self.out["handoff"]
        self.assertEqual(handoff["count"], 1)
        self.assertEqual(handoff["kind"], "handoff")
        self.assertEqual(handoff["target"], "notion")
        self.assertEqual(handoff["clientRef"], "act_aaaa1111")
        self.assertEqual(handoff["idempotencyKey"], "handoff:act_aaaa1111:notion")
        self.assertTrue(handoff["textHasTitle"])
        self.assertIn("인계 요청을 보고창에 기록했습니다", handoff["notice"])
        self.assertNotIn("완료", handoff["notice"])

    def test_read_only_account_sees_disabled_hooks(self):
        read_only = self.out["readOnly"]
        self.assertEqual(read_only["connection"], "live")
        self.assertTrue(read_only["disabled"])
        self.assertTrue(read_only["hasHook"])
        self.assertTrue(read_only["noCompose"])

    def test_offline_shows_guidance_without_fake_status(self):
        offline = self.out["offline"]
        self.assertEqual(offline["connection"], "offline")
        self.assertTrue(offline["banner"])
        self.assertTrue(offline["noRealNumbers"])
        self.assertTrue(offline["unreported"])

    def test_mount_tab_contract(self):
        tab = self.out["tab"]
        self.assertEqual(tab["id"], "daily-report")
        self.assertEqual(tab["label"], "일상업무 보고")
        self.assertTrue(tab["hasRefresh"])
        self.assertTrue(tab["hasStop"])

    def test_missing_v3_backend_is_not_a_key_problem(self):
        """운영 AWS 서버에 v3 가 아직 없을 때(404)를 키 오류로 오인하지 않는다."""
        legacy = self.out["legacyServer"]
        self.assertEqual(legacy["connection"], "offline")
        self.assertEqual(legacy["reason"], "not_deployed")
        self.assertTrue(legacy["badge"])
        self.assertTrue(legacy["banner"])
        self.assertTrue(legacy["noKeyHint"])
        self.assertTrue(legacy["unreported"])
        self.assertTrue(legacy["noHtmlDump"])

    def test_legacy_shared_key_reads_without_reentering_a_key(self):
        """공용키는 whoami 401 이지만 보고창 조회는 열린다 — 키 재입력 없이 '읽기 전용 · 공용키'로 표시."""
        shared = self.out["sharedKey"]
        self.assertEqual(shared["connection"], "legacy")
        self.assertTrue(shared["readonlyLabel"])
        self.assertFalse(shared["liveLabel"])
        self.assertTrue(shared["headline"])
        self.assertTrue(shared["noCompose"])
        self.assertTrue(shared["noKeyHint"])
        self.assertTrue(shared["noOffline"])
        self.assertFalse(shared["canWrite"])

    def test_html_error_page_is_not_dumped_into_banner(self):
        html = self.out["htmlErrorPage"]
        self.assertEqual(html["connection"], "offline")
        self.assertTrue(html["noHtml"])
        self.assertTrue(html["banner"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
