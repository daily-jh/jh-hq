/*!
 * Pickle HQ · brief.js  ── 아침 브리핑 스냅샷 카드 + 사옥 퀵 핀 카운트
 * ---------------------------------------------------------------------------
 *  · assets/briefing.json 을 그대로 읽어 대시보드 상단 배너를 그린다(없으면 배너를 숨긴다).
 *  · 배지·버튼은 모두 기존 탭(.modebar__btn[data-view])으로 이동한다.
 *  · 퀵 핀의 빨간 점은 화면이 실제로 가진 데이터(결재 대기·진행 업무·회의 인원·안 읽은 보고)로
 *    채운다 — 정적 숫자를 핀에 적지 않는다.
 * ---------------------------------------------------------------------------
 */
(function (global) {
  'use strict';

  var S = { data: null, state: null, counts: {}, timer: 0, built: false };
  var el = {};

  function $(sel) { return document.querySelector(sel); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 탭 이동은 화면의 기존 핸들러를 그대로 쓴다(중복 구현 없음) */
  function goTab(view) {
    if (!view) return;
    var btn = document.querySelector('.modebar__btn[data-view="' + view + '"]');
    if (btn) btn.click();
  }

  /* ── 퀵 핀 카운트 : 화면이 실제로 가진 데이터 ─────────────────── */
  function pinCounts(state) {
    var counts = {};
    var appr = (global.HQLedger && HQLedger.counts) ? HQLedger.counts() : null;
    counts.approval = appr ? (Number(appr.total) || 0) : 0;
    counts.reports = (global.HQLedger && HQLedger.unread) ? (Number(HQLedger.unread()) || 0) : 0;
    var doing = {};
    ((state && state.tasks) || []).forEach(function (t) {
      if (!t || t.status !== 'doing') return;
      var id = String(t.assigneeId || '');
      if (!id) return;
      doing[id] = (doing[id] || 0) + 1;
    });
    ['gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'].forEach(function (id) {
      counts['doing:' + id] = doing[id] || 0;
    });
    counts['doing:2f'] = (doing.pickle1 || 0) + (doing.pickle2 || 0) + (doing.claude || 0);
    counts['doing:1f'] = (doing.notion || 0) + (doing.gemini || 0);
    counts.meeting = ((state && state.members) || []).filter(function (m) { return m && m.status === 'meeting'; }).length;
    return counts;
  }

  function paintPins() {
    if (!global.HQEngine || !HQEngine.setPinCounts) return;
    S.counts = pinCounts(S.state);
    HQEngine.setPinCounts(S.counts);
  }

  /* ── 브리핑 배너 ─────────────────────────────────────────────── */
  function chipHtml(it) {
    return '<button type="button" class="brief__chip" data-tab="' + esc(it.tab || 'map') + '"' +
      ' data-brief-id="'+esc(it.id)+'" data-tone="' + esc(it.tone || 'info') + '" role="listitem" title="' + esc(it.note || it.label) + '">' +
      '<i aria-hidden="true">' + esc(it.icon || '•') + '</i>' +
      '<span>' + esc(it.label) + '</span>' +
      '<b' + (it.live ? ' data-live="' + esc(it.live) + '"' : '') + '>' + esc(it.value || '') + '</b>' +
      '</button>';
  }

  var selectedItem=null;
  function detail(it){var dlg=$('#briefDetailDialog');if(!dlg||!it)return;selectedItem=it;$('#briefDetailTitle').textContent=it.label;$('#briefDetailStamp').textContent='브리핑 기준 '+(S.data.stamp||'미확인')+' · 저장된 정보';var host=$('#briefDetailBody'),rows=[['현재 표시',it.value],['상세 내용',it.note],['다음 조치',it.next_action],['확인 기준',it.source_note]];host.innerHTML=rows.filter(function(r){return r[1];}).map(function(r){return '<section class="hq-brief-field"><b>'+esc(r[0])+'</b><p>'+esc(r[1])+'</p></section>';}).join('')+('<section class="hq-brief-field"><b>관련 링크</b><div class="hq-task-links">'+(global.HQWorkspace?HQWorkspace.taskLinks(it).map(function(l){return '<a class="hq-task-link"'+(l.workspaceFallback?' data-notion-open':'')+' href="'+esc(l.url)+'" target="_blank" rel="noopener noreferrer">'+esc(l.label)+' ↗</a>';}).join(''):'')+'</div></section>')+'<p class="note">최신 완료 여부와 추가 정보는 실제 보고 또는 비서 회신에서 확인해 주세요.</p>';if(!dlg.open)dlg.showModal();}
  function build(doc) {
    el.bar = $('#briefBar');
    if (!el.bar) return;
    el.title = $('#briefTitle');
    el.sub = $('#briefSub');
    el.stamp = $('#briefStamp');
    el.chips = $('#briefChips');
    el.acts = $('#briefActs');
    el.live = $('#briefLive');
    var items = (doc.items || []).slice();
    if (el.title) el.title.textContent = doc.headline || ('지훈 대표님, 오늘 챙길 ' + items.length + '건이 준비돼 있어요');
    if (el.sub) el.sub.textContent = doc.summary || '';
    if (el.stamp) el.stamp.textContent = 'SNAPSHOT · ' + (doc.stamp || '');
    if (el.chips) {
      el.chips.innerHTML = items.map(chipHtml).join('') +
        (doc.live ? '<button type="button" class="brief__chip brief__chip--live" data-tab="' +
          esc(doc.live.tab || 'approval') + '" data-tone="live" role="listitem"' +
          ' title="결재함의 실제 대기 건수 — 데이터가 바뀌면 바로 반영됩니다">' +
          '<i aria-hidden="true">' + esc(doc.live.icon || '🗳️') + '</i>' +
          '<span>' + esc(doc.live.label || '결재 대기') + '</span>' +
          '<b data-live="' + esc(doc.live.metric || 'approval') + '">0</b></button>' : '');
    }
    if (el.acts) {
      el.acts.innerHTML = (doc.actions || []).map(function (a) {
        return '<button type="button" class="brief__act" data-tab="' + esc(a.tab) + '">' +
          '<i aria-hidden="true">' + esc(a.icon || '→') + '</i>' + esc(a.label) + '</button>';
      }).join('');
    }
    el.bar.addEventListener('click', function (ev) {
      var t=ev.target.closest('[data-tab]');if(!t)return;var item=(S.data.items||[]).find(function(i){return i.id===t.dataset.briefId;});if(item)detail(item);else goTab(t.dataset.tab);
    });
    $('#briefDetailClose').addEventListener('click',function(){$('#briefDetailDialog').close();});
    $('#briefDetailRelated').addEventListener('click',function(){if(!selectedItem)return;$('#briefDetailDialog').close();goTab(selectedItem.tab||'daily');});
    $('#briefDetailAsk').addEventListener('click',function(){if(!selectedItem)return;$('#briefDetailDialog').close();document.dispatchEvent(new CustomEvent('hq:personal-draft',{detail:{text:selectedItem.label+' 관련 현재 진행 상황과 필요한 다음 조치를 확인해 줘.'}}));});
    el.bar.hidden = false;
    S.built = true;
    paintLive();
  }

  /** 실제 카운트로 채우는 배지(결재 대기 등) — 서버 결재 API가 없으면 '임시'임을 밝힌다. */
  function paintLive() {
    if (!S.built) return;
    var nodes = document.querySelectorAll('#briefChips [data-live]');
    Array.prototype.forEach.call(nodes, function (n) {
      var key = n.dataset.live;
      var v = S.counts[key];
      var chip = n.closest('.brief__chip');
      var api = (global.HQLedger && HQLedger.apiState) ? HQLedger.apiState() : null;
      var provisional = !!(api && ['local', 'missing', 'unauthorized', 'forbidden', 'error'].indexOf(api.state) >= 0);
      n.textContent = (typeof v === 'number') ? (v > 99 ? '99+' : String(v)) : '—';
      if (chip) {
        chip.classList.toggle('is-alert', typeof v === 'number' && v > 0);
        chip.classList.toggle('is-provisional', provisional);
        if (key === 'approval') {
          chip.title = provisional
            ? (api && api.state === 'local'
              ? '로컬 데모 모드 — 서버 결재함(/api/reports)이 없어 이 브라우저 기록 기준 임시 숫자입니다'
              : '결재 API 미응답(' + (api && api.status ? api.status : '—') + ') — 파일 카탈로그·이 브라우저 기록 기준 임시 숫자입니다')
            : '결재함의 실제 대기 건수 — 데이터가 바뀌면 바로 반영됩니다';
          var label = chip.querySelector('span');
          if (label) label.textContent = provisional ? '결재 대기 · 임시' : '결재 대기';
        }
      }
    });
  }

  function load() {
    if (!global.fetch) return;
    fetch('assets/briefing.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (doc) {
        if (!doc || !Array.isArray(doc.items)) return;
        S.data = doc;
        build(doc);
        paintPins();
      })
      .catch(function () { /* 브리핑 파일이 없으면 배너 없이 그대로 동작한다 */ });
  }

  function refresh(state) {
    if (state) S.state = state;
    paintPins();
    paintLive();
  }

  function init() {
    if (S.timer) return;
    load();
    /* 결재함·보고함은 서버에서 늦게 도착한다 — 핀·배지 숫자를 주기적으로 다시 맞춘다 */
    S.timer = global.setInterval(function () {
      if (document.hidden) return;
      paintPins();
      paintLive();
    }, 5000);
  }

  global.HQBrief = { init: init, refresh: refresh, pinCounts: pinCounts };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
