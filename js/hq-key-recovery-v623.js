/* V6.23 B1~B3 — 서버 연결 키/오류 복구 안내
   · 키가 비어 있거나(401) 권한이 없거나(403) 서버가 5xx 이면 화면이 조용히 '미확인'으로
     남지 않고, 원인과 함께 [키 다시 입력]·[다시 시도] 버튼을 띄운다.
   · 안내는 V5 오피스 셸 기준으로 독 아래에 붙고, 지도 영역은 그만큼 내려 겹치지 않는다.
   · 쓰기/전송은 하지 않는다. HQConnect(app.js)의 설정창 열기·재조회만 호출한다. */
(function (root) {
  'use strict';
  var d = root.document;

  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  /* 상태 → 안내. 순수 함수(테스트에서 그대로 호출). */
  function issue(status) {
    if (!status || status.mode !== 'office_api') return null;
    var err = status.state === 'error' || status.action === 'rekey';
    if (!err) return null;
    var http = Number(status.httpStatus) || 0;
    var detail = clean(status.detail) || '서버 상태를 확인할 수 없습니다.';
    if (status.action === 'rekey' || http === 401 || http === 403 || (http === 0 && /x-api-key|키/.test(detail))) {
      var title = http === 403 ? '이 키에는 권한이 없습니다 (403)' : http === 401 ? '키가 맞지 않습니다 (401)' : /비어/.test(detail) ? 'API 키가 비어 있습니다' : '키를 다시 입력해 주세요';
      return { kind: 'rekey', title: title, detail: detail, actions: ['rekey', 'retry'] };
    }
    if (http >= 500) return { kind: 'retry', title: '서버 오류 (' + http + ')', detail: detail, actions: ['retry'] };
    return { kind: 'retry', title: '서버에 연결하지 못했습니다', detail: detail, actions: ['retry', 'settings'] };
  }

  var host = null, lastSig = '', dismissed = '', dock = null, viewport = null;

  function measure() {
    if (!dock || !dock.isConnected) dock = d.querySelector('#hqSingleOffice .v54-work-dock');
    if (!viewport || !viewport.isConnected) viewport = d.getElementById('v5MapViewport');
    /* 왼쪽 세로 메뉴(PC)는 위를 차지하지 않으므로 맨 위에 붙인다. */
    var r = dock ? dock.getBoundingClientRect() : null;
    return r && r.width > r.height ? Math.round(r.bottom) : 0;
  }

  function setShifted(on, height) {
    if (!viewport) return;
    if (on) {
      viewport.style.top = (height || 0) + 'px';
      d.documentElement.classList.add('hq-conn-notice');
      d.documentElement.style.setProperty('--hq-conn-notice-h', (height || 0) + 'px');
    } else {
      viewport.style.removeProperty('top');
      d.documentElement.classList.remove('hq-conn-notice');
      d.documentElement.style.removeProperty('--hq-conn-notice-h');
    }
  }

  function mount() {
    if (host && host.isConnected) return host;
    host = d.createElement('section');
    host.id = 'hqConnNotice';
    host.className = 'hq-conn-notice';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    host.innerHTML =
      '<span class="hq-conn-notice__ico" aria-hidden="true">⚠️</span>' +
      '<div class="hq-conn-notice__tx"><b></b><small></small></div>' +
      '<div class="hq-conn-notice__acts"></div>' +
      '<button type="button" class="hq-conn-notice__x" data-conn-dismiss aria-label="연결 안내 닫기">✕</button>';
    host.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-conn-dismiss')) { dismissed = lastSig; hide(); return; }
      var act = b.getAttribute('data-conn-act');
      if (act === 'rekey' && root.HQConnect) root.HQConnect.openKeyEditor();
      else if (act === 'settings' && root.HQConnect) root.HQConnect.openSettings();
      else if (act === 'retry') {
        b.disabled = true;
        b.textContent = '다시 시도 중…';
        var ok = root.HQDB && root.HQDB.refreshOffice && root.HQDB.refreshOffice();
        setTimeout(function () { b.disabled = false; b.textContent = '다시 시도'; }, 4000);
        if (!ok) hide();
      }
    });
    (d.getElementById('hqSingleOffice') || d.body).appendChild(host);
    return host;
  }

  function hide() {
    if (host) host.hidden = true;
    if (host) host.removeAttribute('data-kind');
    setShifted(false);
  }

  function paint(status) {
    var found = issue(status);
    if (!found) { lastSig = ''; hide(); return; }
    var sig = [found.kind, found.title, found.detail].join('|');
    if (sig === dismissed) { hide(); return; }
    if (sig === lastSig && host && !host.hidden) return;
    lastSig = sig;
    var el = mount();
    var top = measure();
    el.style.top = top + 'px';
    el.hidden = false;
    el.setAttribute('data-kind', found.kind);
    el.querySelector('b').textContent = found.title;
    el.querySelector('small').textContent = found.detail;
    var acts = el.querySelector('.hq-conn-notice__acts');
    acts.replaceChildren();
    found.actions.forEach(function (act) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--sm';
      b.setAttribute('data-conn-act', act);
      b.textContent = act === 'rekey' ? '키 다시 입력' : act === 'settings' ? '설정 열기' : '다시 시도';
      acts.appendChild(b);
    });
    setShifted(true, top + Math.round(el.getBoundingClientRect().height));
  }

  function start() {
    if (!root.HQDB || !root.HQDB.onStatus) return;
    root.HQDB.onStatus(function (status) {
      if (d.getElementById('hqSingleOffice')) paint(status);
    });
    setInterval(function () {
      if (root.HQDB && root.HQDB.getStatus) paint(root.HQDB.getStatus());
    }, 4000);
    if (root.addEventListener) root.addEventListener('resize', function () { if (host && !host.hidden) { lastSig = ''; paint(root.HQDB.getStatus()); } });
  }

  var api = { issue: issue };
  root.HQKeyRecovery = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!d) return;
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
})((function () { try { return window; } catch (e) { return this; } })());
