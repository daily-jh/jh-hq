/* JH-HQ V6 S3-2 (claude.fe) — 폰에서 내 업무 보드를 단계별로 한 칸씩 보여 주는 전환 버튼.
 * 폰(600px 이하)에서는 할 일·진행 중·완료 세 칸이 위아래로 쌓여 수천 px 를 내려야 다음 단계가 보인다.
 * 보드 위에 [할 일 n | 진행 중 n | 완료 n] 버튼을 두고 고른 칸만 보이게 한다(PC 는 그대로 세 칸).
 * app.js 가 그린 보드(.lane[data-lane], .lane__n)를 읽기만 하며, 업무 상태나 서버 데이터는 바꾸지 않는다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.HQV6WorkLanes = api; if (root.document) api.mount(root.document); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var LANES = [['todo', '할 일'], ['doing', '진행 중'], ['done', '완료']];
  var KEY = 'jhq:v6:work-lane';

  /* 처음 고를 칸: 저장된 선택 → 진행 중 업무가 있으면 진행 중 → 할 일 */
  function initialLane(counts, saved) {
    if (LANES.some(function (l) { return l[0] === saved; })) return saved;
    return counts && counts.doing > 0 ? 'doing' : 'todo';
  }

  function readCounts(board) {
    var c = { todo: 0, doing: 0, done: 0 }, known = false;
    LANES.forEach(function (l) {
      var n = board && board.querySelector('.lane[data-lane="' + l[0] + '"] .lane__n');
      if (n) { known = true; c[l[0]] = Number(n.textContent) || 0; }
    });
    return known ? c : null;
  }

  function load(store) { try { return store && store.getItem(KEY); } catch (e) { return null; } }
  function save(store, v) { try { if (store) store.setItem(KEY, v); } catch (e) { /* private mode */ } }

  function mount(d) {
    var board = d.getElementById('boardWide');
    if (!board || board.dataset.v6Lanes) return null;
    board.dataset.v6Lanes = 'on';
    var store = (d.defaultView && d.defaultView.sessionStorage) || null;
    var bar = d.createElement('div');
    bar.className = 'v6-lanes';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '업무 단계 고르기');
    var buttons = {};
    LANES.forEach(function (l) {
      var b = d.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.v6Lane = l[0];
      b.setAttribute('aria-controls', 'boardWide');
      b.innerHTML = '<span>' + l[1] + '</span><b>–</b>';
      b.addEventListener('click', function () { select(l[0], true); });
      buttons[l[0]] = b;
      bar.append(b);
    });
    bar.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var i = LANES.findIndex(function (l) { return l[0] === board.dataset.v6Lane; });
      var next = LANES[(i + (e.key === 'ArrowRight' ? 1 : LANES.length - 1)) % LANES.length][0];
      e.preventDefault(); select(next, true); buttons[next].focus();
    });
    board.parentNode.insertBefore(bar, board);

    function select(lane, remember) {
      board.dataset.v6Lane = lane;
      LANES.forEach(function (l) {
        var on = l[0] === lane;
        buttons[l[0]].setAttribute('aria-selected', String(on));
        buttons[l[0]].tabIndex = on ? 0 : -1;
      });
      if (remember) { save(store, lane); bar.scrollIntoView && bar.getBoundingClientRect().top < 0 && bar.scrollIntoView({ block: 'start' }); }
    }

    function refresh() {
      var c = readCounts(board);
      bar.hidden = !c;
      if (!c) return;
      LANES.forEach(function (l) { buttons[l[0]].querySelector('b').textContent = String(c[l[0]]); });
      if (!board.dataset.v6Lane) select(initialLane(c, load(store)), false);
    }

    refresh();
    if (typeof MutationObserver === 'function') new MutationObserver(refresh).observe(board, { childList: true });
    return { bar: bar, select: select, refresh: refresh };
  }

  return Object.freeze({ mount: mount, initialLane: initialLane, readCounts: readCounts, LANES: LANES });
});
