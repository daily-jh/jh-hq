/* V6.23.2 P2-1 — 설정창 연결 상태(#dbStatus) 가시성 보완
   · 설정창 본문이 길어 상태 문구가 스크롤 아래에 숨어 있으면 "조용한 실패"처럼 보인다.
   · 상태가 본문(스크롤 영역)이나 창 밖으로 밀려 있을 때만 부드럽게 끌어와 보이게 한다.
   · 이미 보이면(하단 고정 CSS로 붙어 있으면) 스크롤을 건드리지 않는다 — 입력 중 화면이 튀지 않게.
   · DOM을 직접 찾거나 만들지 않고, 넘겨받은 요소만 다룬다. 서버 호출은 없다. */
(function (root) {
  'use strict';
  var MARGIN = 2;

  /* 상태 문구가 스크롤 영역 안에 온전히 들어와 있는지(2px 여유) */
  function fullyVisible(rect, box) {
    if (!rect || !box) return false;
    return rect.top >= box.top - MARGIN && rect.bottom <= box.bottom + MARGIN;
  }

  /* 요소가 창 밖으로 나가 있는지 */
  function outsideWindow(rect, height) {
    if (!rect || !height) return false;
    return rect.top < 0 || rect.bottom > height;
  }

  function reveal(el, win) {
    if (!el || el.hidden) return false;
    win = win || root;
    var scroller = el.parentElement;
    if (!scroller || typeof scroller.getBoundingClientRect !== 'function') return false;
    var rect = el.getBoundingClientRect();
    var box = scroller.getBoundingClientRect();
    var height = win.innerHeight || 0;
    if (fullyVisible(rect, box) && !outsideWindow(rect, height)) return false;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    } catch (e) {
      try { el.scrollIntoView(); } catch (e2) {}
    }
    return true;
  }

  var api = { fullyVisible: fullyVisible, outsideWindow: outsideWindow, reveal: reveal };
  root.HQDBStatus = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})((function () { try { return window; } catch (e) { return this; } })());
