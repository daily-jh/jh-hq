/*!
 * Pickle HQ · readonly-guard.js ── legacy(공용키) 읽기 전용 UX 가드
 * ---------------------------------------------------------------------------
 *  서버 연결(office_api) 모드에서 계정 신원이 `legacy`(공용키) 이거나 쓰기 권한이
 *  없으면, 화면이 정상 로그인처럼 보이던 함정을 없앤다.
 *
 *   · 상단 배지(`#readonlyBadge`)·채팅 입력창 위 배너(`#readonlyBanner`)에
 *     **읽기 전용 · 공용키** 를 표시하고, 누르면 [AWS 비서실 서버] 설정창을 연다.
 *   · 발신자 선택(`#senderSelect`)·채팅 입력·전송·업무 추가/상태 변경·회의 메시지 등
 *     쓰기 UI 를 `disabled` 로 잠근다. (전송을 누른 뒤에야 토스트가 뜨던 혼란 제거)
 *   · 로컬 데모 모드는 기존 그대로 — 이 모듈은 office_api 신원에만 반응한다.
 *
 *  app.js 는 `HQDB.officeIdentity()` 결과를 `apply(document, identity, mode)` 로 넘기고,
 *  쓰기 경로에서는 `isReadOnly()` / `blockedMessage()` 로 한 번 더 막는다.
 *  이 파일은 DOM 이 없는 환경(테스트)에서도 `evaluate()` 만으로 동작해야 한다.
 * ---------------------------------------------------------------------------
 */
(function (global) {
  'use strict';

  var LEGACY_LABEL = '읽기 전용 · 공용키';
  var NOWRITE_LABEL = '읽기 전용';
  var SENDER_LEGACY = '읽기 전용(공용키)';
  var SENDER_NOWRITE = '읽기 전용';
  var SETTINGS_HINT = '우상단 [AWS 비서실 서버] 설정창에서 역할 전용 키(JHQ_KEY_JIHUN 등)를 입력해 연결하세요. 공용키는 읽기 전용으로만 동작합니다.';
  var LEGACY_DETAIL = '대표 전용 키로 연결하면 업무 지시와 수정이 가능합니다.';
  var NOWRITE_DETAIL = '쓰기 권한이 있는 역할 키로 연결하세요.';
  var READONLY_PLACEHOLDER = '읽기 전용(공용키) — 쓰기 권한이 있는 역할 키로 연결하면 전송할 수 있습니다.';
  var WRITE_PLACEHOLDER = '@피클1 처럼 멘션해 지시하세요. Enter 전송 · Shift+Enter 줄바꿈';

  /* 쓰기 UI — 읽기 전용일 때 disabled 로 잠그는 요소 */
  var WRITE_SELECTORS = [
    '#homeChatInput', '#homeChatSend', '[data-home-account]', '#homeChatAll', '[data-home-model]', '#homeChatPickDone',
    '#chatInput',
    '#sendBtn',
    '#senderSelect',
    '#mentionBtns button',
    '#taskTitle',
    '#taskAssignee',
    '#taskForm button[type="submit"]',
    '#taskTitle2',
    '#taskAssignee2',
    '#taskForm2 button[type="submit"]',
    '#meetingInput',
    '#meetingForm button[type="submit"]',
    '[data-meeting-btn]'
  ];

  var current = emptyState();

  function emptyState() {
    return { readOnly: false, kind: '', label: '', detail: '', sender: '' };
  }

  /** 신원·모드 → 읽기 전용 상태. 순수 함수(부작용 없음). */
  function evaluate(identity, mode) {
    if (mode !== 'office_api') return emptyState();
    if(!identity||!['owner','agent','legacy'].includes(identity.role)||(identity.role!=='legacy'&&typeof identity.canWrite!=='boolean'))return {readOnly:true,kind:'unverified',label:'권한 미확인',detail:'역할 키 인증을 확인해 주세요.',sender:'인증 확인 필요'};
    var legacy = identity.role === 'legacy';
    var noWrite = identity.canWrite === false;
    if (!legacy && !noWrite) return emptyState();
    if (legacy) {
      return { readOnly: true, kind: 'legacy', label: LEGACY_LABEL, detail: LEGACY_DETAIL, sender: SENDER_LEGACY };
    }
    return { readOnly: true, kind: 'no_write', label: NOWRITE_LABEL, detail: NOWRITE_DETAIL, sender: SENDER_NOWRITE };
  }

  function isReadOnly() { return !!current.readOnly; }

  function state() {
    return {
      readOnly: !!current.readOnly, kind: current.kind,
      label: current.label, detail: current.detail, sender: current.sender
    };
  }

  /** 쓰기 경로에서 그대로 토스트로 띄울 수 있는 안내 문구. 읽기 전용이 아니면 ''. */
  function blockedMessage() {
    return current.readOnly ? (current.label + ' — ' + current.detail) : '';
  }

  function byId(doc, id) {
    return doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
  }

  function setText(node, text) {
    if (!node) return;
    node.textContent = text;
  }

  function setHidden(node, hidden) {
    if (node) node.hidden = !!hidden;
  }

  /* 소유자가 아닌 요소(전송 버튼의 전송 중 비활성 등)의 상태를 덮어쓰지 않는다. */
  function setLocked(node, on) {
    if (!node) return;
    if (!('disabled' in node) && typeof node.disabled !== 'boolean') return;
    if (on) {
      if (!node.__hqRoLock) node.__hqRoLock = node.disabled === true ? 'was' : 'set';
      node.disabled = true;
      if (typeof node.setAttribute === 'function') node.setAttribute('aria-disabled', 'true');
      return;
    }
    if (node.__hqRoLock === 'set') {
      node.disabled = false;
      if (typeof node.removeAttribute === 'function') node.removeAttribute('aria-disabled');
    }
    node.__hqRoLock = '';
  }

  function eachNode(doc, selector, fn) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return;
    var list;
    try { list = doc.querySelectorAll(selector); } catch (e) { list = []; }
    if (!list) return;
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }

  /**
   * 화면에 읽기 전용 상태를 반영한다.
   * @param {Document} doc
   * @param {object|null} identity  HQDB.officeIdentity() 결과 ({role, actor, canWrite})
   * @param {string} mode           HQDB.getMode()
   * @returns {object} evaluate() 결과
   */
  function apply(doc, identity, mode) {
    var st = evaluate(identity, mode);
    current = st;
    if (!doc) return st;

    var root = doc.documentElement;
    if (root && root.classList && typeof root.classList.toggle === 'function') {
      root.classList.toggle('hq-readonly', !!st.readOnly);
    }

    var badge = byId(doc, 'readonlyBadge');
    if (badge) {
      setHidden(badge, !st.readOnly);
      badge.setAttribute('data-ro-kind', st.kind);
      if (st.readOnly) {
        setText(badge, st.label);
        badge.setAttribute('title', st.label + ' — ' + st.detail);
        badge.setAttribute('aria-label', st.label + ' · AWS 비서실 서버 설정 열기');
      }
    }

    ['readonlyBanner','readonlyChatBanner'].forEach(function(id){
      var banner=byId(doc,id);if(!banner)return;setHidden(banner,!st.readOnly);banner.setAttribute('data-ro-kind',st.kind);
      if(st.readOnly){setText(byId(doc,id+'Label'),st.label);setText(byId(doc,id+'Detail'),st.detail);}
    });

    ['homeWriteHelp','boardWriteHelp','meetingWriteHelp'].forEach(function(id){var n=byId(doc,id);setHidden(n,!st.readOnly);if(n&&n.querySelector){var t=n.querySelector('span');if(t)t.textContent=st.label;}});
    var senderState = byId(doc, 'senderState');
    if (senderState) {
      setHidden(senderState, !st.readOnly);
      if (st.readOnly) setText(senderState, st.sender);
    }

    var input = byId(doc, 'chatInput');
    if (input && typeof input.setAttribute === 'function') {
      input.setAttribute('placeholder', st.readOnly ? READONLY_PLACEHOLDER : WRITE_PLACEHOLDER);
      input.setAttribute('aria-readonly', st.readOnly ? 'true' : 'false');
    }

    eachNode(doc, WRITE_SELECTORS.join(','), function (node) { setLocked(node, !!st.readOnly); });

    ['board', 'boardWide'].forEach(function (id) {
      var node = byId(doc, id);
      if (!node || typeof node.setAttribute !== 'function') return;
      if (st.readOnly) node.setAttribute('data-ro', '1');
      else node.removeAttribute('data-ro');
    });

    return st;
  }

  global.HQReadonlyGuard = {
    VERSION: '1.0.0',
    LEGACY_LABEL: LEGACY_LABEL,
    NOWRITE_LABEL: NOWRITE_LABEL,
    evaluate: evaluate,
    apply: apply,
    isReadOnly: isReadOnly,
    state: state,
    blockedMessage: blockedMessage
  };
})(typeof window !== 'undefined' ? window : this);
