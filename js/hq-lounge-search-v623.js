/* V6.23 — 합동 비서실(라운지) 빠른 검색·발신자 필터·최신 글 바로가기
   · 이미 불러온 메시지 DOM만 걸러 보여 준다. 서버 재조회·전송·수정은 하지 않는다.
   · 한국어 IME 조합 중에는 거르지 않고 compositionend 뒤에 한 번만 적용한다.
   · Ctrl/⌘+K 로 검색 포커스, Esc 로 검색어 지우기(검색어가 없으면 포커스만 해제).
   · 라운지 패널은 워크스페이스 대화상자로 이동할 수 있으므로 DOM 참조를 매번 다시 찾는다. */
(function (root) {
  'use strict';
  var d = root.document;

  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  /* 검색어가 비어 있으면 모두 통과. 여러 단어는 모두 포함해야 한다. */
  function matches(text, query) {
    var q = norm(query);
    if (!q) return true;
    var hay = norm(text);
    return q.split(' ').every(function (w) { return hay.indexOf(w) >= 0; });
  }

  var ui = null, chat = null, observer = null, composing = false, applyTimer = 0;

  function q(sel, at) { return (at || d).querySelector(sel); }

  function build() {
    var view = d.getElementById('viewChat');
    if (!view) return null;
    var box = d.createElement('div');
    box.className = 'lq-search';
    box.setAttribute('role', 'search');
    box.setAttribute('aria-label', '라운지 메시지 검색과 발신자 필터');
    box.innerHTML =
      '<div class="lq-search__row">' +
        '<label class="lq-search__field" for="loungeSearch"><span class="lq-search__ico" aria-hidden="true">🔍</span>' +
        '<input id="loungeSearch" type="search" inputmode="search" autocomplete="off" placeholder="라운지 검색 · 발신자·내용" aria-label="라운지 메시지 검색" aria-controls="chatScroll"></label>' +
        '<output class="lq-search__count" id="loungeSearchCount" role="status" aria-live="polite">전체 0건</output>' +
        '<button type="button" class="btn btn--sm lq-search__jump" id="loungeJumpLatest" aria-label="검색을 지우고 가장 최근 메시지로 이동">최신 글</button>' +
        '<button type="button" class="lq-search__x" id="loungeSearchClear" aria-label="검색어 지우기" hidden>✕</button>' +
      '</div>' +
      '<div class="lq-search__chips" id="loungeSenders" role="group" aria-label="발신자 필터"></div>' +
      '<p class="lq-search__empty" id="loungeSearchEmpty" hidden role="status">일치하는 메시지가 없습니다.</p>';
    var scroll = d.getElementById('chatScroll');
    if (scroll && scroll.parentNode === view) view.insertBefore(box, scroll);
    else view.insertBefore(box, view.firstChild);
    return box;
  }

  function ensure() {
    var view = d.getElementById('viewChat');
    if (!view) return null;
    if (!ui || !ui.isConnected || ui.parentNode !== view) ui = build();
    chat = d.getElementById('chatScroll');
    if (chat && !observer) {
      observer = new root.MutationObserver(function () {
        if (applyTimer) return;
        applyTimer = (root.requestAnimationFrame || setTimeout)(function () { applyTimer = 0; apply(); }, 0);
      });
      observer.observe(chat, { childList: true });
    }
    return ui;
  }

  function messageNodes() {
    if (!chat) chat = d.getElementById('chatScroll');
    if (!chat) return [];
    return Array.prototype.slice.call(chat.querySelectorAll('[data-message-id]'));
  }

  function senderOf(node) {
    if (node.dataset.sender) return node.dataset.sender;
    if (node.classList.contains('msg--sys')) return 'system';
    return '';
  }

  function senderLabel(id) {
    if (id === 'system') return '시스템';
    var node = messageNodes().filter(function (n) { return n.dataset.sender === id; })[0];
    var name = node && q('.msg__meta b', node);
    return name ? name.textContent.trim() : id;
  }

  function activeSender() {
    var on = ui && ui.querySelector('#loungeSenders [aria-pressed="true"]');
    return on ? on.getAttribute('data-sender') : '';
  }

  function buildChips() {
    var host = ui.querySelector('#loungeSenders');
    if (!host) return;
    var counts = {}, order = [];
    messageNodes().forEach(function (n) {
      var id = senderOf(n);
      if (!counts[id]) { counts[id] = 0; order.push(id); }
      counts[id] += 1;
    });
    var ownerSeen = order.indexOf('jihun') >= 0;
    var sig = JSON.stringify([counts, order]);
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    var keep = activeSender();
    host.replaceChildren();
    var chips = [{ id: '', label: '전체', n: messageNodes().length }];
    if (ownerSeen) chips.push({ id: 'owner', label: '대표 지시', n: counts.jihun || 0 });
    order.forEach(function (id) {
      if (id === 'jihun') return;
      chips.push({ id: id, label: senderLabel(id), n: counts[id] || 0 });
    });
    chips.forEach(function (c) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'lq-chip';
      b.setAttribute('data-sender', c.id);
      b.setAttribute('aria-pressed', String(c.id === keep));
      b.textContent = c.label;
      var s = d.createElement('span');
      s.textContent = String(c.n);
      b.appendChild(s);
      host.appendChild(b);
    });
  }

  /* 필터 상태에 맞춰 메시지와 날짜 머리글을 숨긴다. 반환: 보이는 메시지 수 */
  function apply() {
    if (!ensure()) return 0;
    if (!chat) return 0;
    var input = ui.querySelector('#loungeSearch');
    var query = composing ? '' : input.value;
    var sender = activeSender();
    var nodes = messageNodes();
    var shown = 0, lastDayHeader = null, dayHasVisible = false;
    var empty = ui.querySelector('#loungeSearchEmpty');
    var count = ui.querySelector('#loungeSearchCount');
    var clearBtn = ui.querySelector('#loungeSearchClear');

    function settleDayHeader() {
      if (lastDayHeader) lastDayHeader.classList.toggle('is-search-hidden', !dayHasVisible);
    }
    Array.prototype.forEach.call(chat.children, function (node) {
      if (node.classList && node.classList.contains('msg--sys') && !node.hasAttribute('data-message-id')) {
        settleDayHeader();
        lastDayHeader = node; dayHasVisible = false;
        node.classList.remove('is-search-hidden');
        return;
      }
      if (!node.hasAttribute || !node.hasAttribute('data-message-id')) return;
      var text = (node.querySelector('.msg__bubble') || node).textContent || '';
      var id = senderOf(node);
      var want = sender === '' ? true : sender === 'owner' ? id === 'jihun' : id === sender;
      var ok = want && matches(text + ' ' + senderLabel(id), query);
      node.classList.toggle('is-search-hidden', !ok);
      if (ok) { shown += 1; dayHasVisible = true; }
    });
    settleDayHeader();

    var filtering = !!norm(query) || !!sender;
    if (count) count.textContent = filtering ? '검색 ' + shown + '건 / 전체 ' + nodes.length + '건' : '전체 ' + nodes.length + '건';
    if (clearBtn) clearBtn.hidden = !norm(input.value) && !sender;
    if (empty) {
      empty.hidden = !(filtering && shown === 0);
      if (!empty.hidden) empty.textContent = '일치하는 메시지가 없습니다' + (norm(input.value) ? ' · “' + input.value.trim() + '”' : '') + (sender ? ' · 발신자 필터를 확인하세요.' : '.');
    }
    return shown;
  }

  function clearSearch(focus) {
    if (!ui) return;
    var input = ui.querySelector('#loungeSearch');
    input.value = '';
    var all = ui.querySelector('#loungeSenders [data-sender=""]');
    if (all) {
      Array.prototype.forEach.call(ui.querySelectorAll('#loungeSenders [data-sender]'), function (b) {
        b.setAttribute('aria-pressed', String(b === all));
      });
    }
    apply();
    if (focus) input.focus();
  }

  function jumpLatest() {
    if (!ensure()) return;
    clearSearch(false);
    var nodes = messageNodes();
    if (!nodes.length) return;
    var last = nodes[nodes.length - 1];
    if (last.scrollIntoView) last.scrollIntoView({ block: 'end', behavior: root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (chat) chat.scrollTop = chat.scrollHeight;
    last.classList.remove('is-search-hit');
    void last.offsetWidth;
    last.classList.add('is-search-hit');
    setTimeout(function () { last.classList.remove('is-search-hit'); }, 1600);
    if (last.setAttribute) { last.setAttribute('tabindex', '-1'); try { last.focus({ preventScroll: true }); } catch (e) {} }
  }

  function panelVisible() {
    var view = d.getElementById('viewChat');
    return !!(view && view.getClientRects().length && ui);
  }

  function bind() {
    if (!ui) return;
    var input = ui.querySelector('#loungeSearch');
    if (!input || input.dataset.bound) return;
    input.dataset.bound = '1';
    input.addEventListener('compositionstart', function () { composing = true; });
    input.addEventListener('compositionend', function () { composing = false; apply(); });
    input.addEventListener('input', function (e) { if (composing || (e && e.isComposing)) return; apply(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        /* 검색 입력에서 Esc는 브라우저가 입력만 비우고 대화상자를 닫지 않는다.
           검색어가 있으면 지우고, 없으면 패널(대화상자)을 닫는다. */
        e.preventDefault();
        e.stopPropagation();
        if (input.value) { clearSearch(true); return; }
        input.blur();
        var dlg = input.closest && input.closest('dialog');
        if (dlg && dlg.open && root.HQWorkspace) root.HQWorkspace.close();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var shown = apply();
        if (shown === 1) {
          var hit = messageNodes().filter(function (n) { return !n.classList.contains('is-search-hidden'); })[0];
          if (hit && hit.scrollIntoView) hit.scrollIntoView({ block: 'center' });
        }
      }
    });
    ui.querySelector('#loungeSenders').addEventListener('click', function (e) {
      var b = e.target.closest('[data-sender]');
      if (!b) return;
      Array.prototype.forEach.call(ui.querySelectorAll('#loungeSenders [data-sender]'), function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      apply();
    });
    ui.querySelector('#loungeSearchClear').addEventListener('click', function () { clearSearch(true); });
    ui.querySelector('#loungeJumpLatest').addEventListener('click', jumpLatest);
    if (chat && !chat.dataset.lqBound) {
      chat.dataset.lqBound = '1';
      chat.addEventListener('input', function () { apply(); });
    }
  }

  function mount() {
    if (!ensure()) return;
    bind();
    buildChips();
    apply();
  }

  function shortcut(e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k') {
      if (e.defaultPrevented || !panelVisible()) return;
      var active = d.activeElement;
      if (active && active !== d.body && active.matches && active.matches('textarea,input,[contenteditable=true]')) return;
      e.preventDefault();
      var input = ui.querySelector('#loungeSearch');
      input.focus();
      input.select();
    }
  }

  function start() {
    mount();
    d.addEventListener('keydown', shortcut, true);
    root.setInterval(function () { if (panelVisible()) mount(); }, 1500);
  }

  var api = { matches: matches };
  root.HQLoungeSearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!d) return;
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
})((function () { try { return window; } catch (e) { return this; } })());
