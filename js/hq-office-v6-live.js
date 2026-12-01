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
    }).catch(function () {
      stage.dataset.office = 'v5';
      if (host.parentNode) host.parentNode.removeChild(host);
    });
  }
  root.HQOfficeV6Live = {
    sync: function (list, known) { apply(toLive(list, known)); },
    toLive: toLive
  };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mount); else mount();
})(typeof window !== 'undefined' ? window : this);
