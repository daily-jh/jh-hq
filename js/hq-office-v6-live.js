/* V6 오피스맵을 라이브 사이트(#v5Stage)에 올리는 연결 모듈.
   - 그림맵·바닥 슬롯·일과 연출은 hq-office-v6.js 가 담당하고, 여기서는 마운트와 실제 상태 전달만 한다.
   - 실제 상태(서버 확인 데이터)가 있을 때만 연출을 덮어쓴다. 서버 미확인이면 전원 auto(연출).
   - 되돌리기: 주소에 ?office=v5 를 붙이면 기존 V5 장면을 그대로 쓴다. */
(function (root) {
  'use strict';
  var d = root.document;
  if (!d) return;
  var params = new URLSearchParams(root.location.search);
  if (params.get('office') === 'v5') return;
  var scene = null, pending = null, lastKey = '';
  var MAP = { busy: 'working', working: 'working', review: 'working', reporting: 'working',
    meeting: 'meeting', approval: 'approval', idle: 'idle', waiting: 'idle', away: 'away', offline: 'offline' };

  function toLive(list, known) {
    var out = {};
    if (!known || !Array.isArray(list)) return out;
    list.forEach(function (m) {
      if (!m || !m.id || m.scenePlaceholder) return;
      var v = MAP[m.status];
      if (v) out[m.id] = v;
    });
    return out;
  }
  function apply(live) {
    if (!scene) { pending = live; return; }
    var key = JSON.stringify(live);
    if (key === lastKey) return;
    lastKey = key;
    scene.actors.forEach(function (a) { scene.setLive(a.id, live[a.id] || 'auto'); });
  }
  function mount() {
    var stage = d.getElementById('v5Stage');
    if (!stage || !root.HQOfficeV6) return;
    var host = d.createElement('div');
    host.className = 'v6-live-host';
    stage.appendChild(host);
    stage.dataset.office = 'v6';
    /* V5 가 레이아웃을 불러온 뒤 stage 를 비우므로(replaceChildren) 사라지면 다시 붙인다. */
    if (root.MutationObserver) {
      new root.MutationObserver(function () {
        if (host.parentNode !== stage && stage.dataset.office === 'v6') stage.appendChild(host);
      }).observe(stage, { childList: true });
    }
    root.HQOfficeV6.boot({ stage: host }).then(function (s) {
      scene = s;
      root.HQOfficeV6Scene = s;
      if (pending) apply(pending);
      buildShiftBar(stage.parentNode && stage.closest ? (stage.closest('#hqSingleOffice') || stage.parentNode) : stage);
    }).catch(function () {
      stage.dataset.office = 'v5';
      if (host.parentNode) host.parentNode.removeChild(host);
    });
  }
  /* ── 출근/퇴근 버튼 (연출 전용, 오늘 하루만 기억) ─────────── */
  var SHIFT_KEY = 'hq-v6-shift';
  function today() { return root.HQOfficeV6.kstDayKey(new Date()); }
  function loadShift() {
    try { var v = JSON.parse(root.localStorage.getItem(SHIFT_KEY) || 'null'); return v && v.day === today() ? v.mode : null; } catch (e) { return null; }
  }
  function saveShift(mode) {
    try { if (mode) root.localStorage.setItem(SHIFT_KEY, JSON.stringify({ day: today(), mode: mode })); else root.localStorage.removeItem(SHIFT_KEY); } catch (e) { /* 저장 불가해도 화면은 동작 */ }
  }
  function buildShiftBar(parent) {
    var bar = d.createElement('div');
    bar.className = 'v6-shift-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '출근·퇴근 (연출)');
    var buttons = {};
    [['in', '출근'], ['out', '퇴근']].forEach(function (b) {
      var btn = d.createElement('button');
      btn.type = 'button'; btn.dataset.shift = b[0]; btn.textContent = b[1];
      btn.title = b[0] === 'in' ? '전원 출근 (다시 누르면 자동 일과)' : '전원 퇴근, 피클1·피클2만 상시 운영 (다시 누르면 자동 일과)';
      btn.addEventListener('click', function () {
        var next = scene.shift === b[0] ? null : b[0];
        set(next);
      });
      bar.appendChild(btn); buttons[b[0]] = btn;
    });
    function set(mode) {
      var m = scene.setShift(mode);
      saveShift(m);
      Object.keys(buttons).forEach(function (k) { buttons[k].setAttribute('aria-pressed', String(k === m)); });
    }
    parent.appendChild(bar);
    /* 줌 버튼 묶음(.v54-camera) 바로 위에 붙인다. 위치는 화면 크기에 따라 바뀌므로 매번 잰다. */
    function place() {
      var cam = d.querySelector('#hqSingleOffice .v54-camera');
      var box = parent.getBoundingClientRect();
      if (!cam || !cam.offsetParent) { bar.style.left = '14px'; bar.style.bottom = ''; bar.style.top = '14px'; return; }
      var r = cam.getBoundingClientRect();
      bar.style.top = '';
      bar.style.left = Math.round(r.left - box.left) + 'px';
      bar.style.bottom = Math.round(box.bottom - r.top + 8) + 'px';
    }
    place();
    root.addEventListener('resize', place);
    root.setTimeout(place, 600);
    root.setTimeout(place, 2000);
    set(loadShift());
  }
  root.HQOfficeV6Live = {
    sync: function (list, known) { apply(toLive(list, known)); },
    toLive: toLive
  };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mount); else mount();
})(typeof window !== 'undefined' ? window : this);
