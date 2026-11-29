/*!
 * HQ Scene Engine — JH-HQ v2 (P3 레이아웃·카메라·좌석·가림 / P4 상태 머신·이동·업무 이벤트)
 *
 *  · assets/layouts/{building,3f,2f,1f}.json 의 좌석·웨이포인트·가림 사각형을 실제 배경 위에 매핑한다.
 *  · 좌표계는 배경 이미지에 대한 정규화 값(0~1) 하나뿐이다. 프레임은 배경 비율을 유지한 채
 *    스테이지 안에 맞추고(fit), 캐릭터·가림 레이어는 모두 %로 배치하므로
 *    PC(1536×794)와 모바일(390×844)에서 앵커 상대 위치가 어긋나지 않는다.
 *  · 상태 머신: offline → idle → walk_to_seat → sit_down → working → stand_up →
 *    walk_to_meeting → meeting → rest (그리고 walk_to_rest).
 *  · DOM은 stableId 기반 diff 로만 갱신한다(목록 replaceChildren 금지) → 폴링 때 순간이동 없음.
 *  · 애니메이션 위치는 requestAnimationFrame 이 소유한다. 폴링은 목표 상태만 바꾼다.
 */
(function () {
  'use strict';

  var FLOORS = ['building', '3f', '2f', '1f'];
  var AGENTS = { jihun: 1, gpt: 1, pickle1: 1, pickle2: 1, claude: 1, notion: 1, gemini: 1 };
  var WALK_SPEED = 0.185;      // 화면 높이 / 초 (방 하나를 6~8초에 횡단)
  var STAND_MS = 380;
  var SIT_MS = 420;
  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  var MOBILE_MQ = '(max-width: 760px)';

  var S = {
    ready: false,
    floor: 'building',
    mood: 'auto',            // auto | day | night
    effectiveMood: 'day',
    selected: null,
    layouts: {},
    members: [],
    debug: false,
    lastMoodHour: -1,
    placeDirect: false,
    meetFocusUser: null,     // null = 자동(회의 인원 3명 이상), true/false = 사용자가 고정
    meetFocus: false,
    stripSig: ''
  };
  var D = {};
  var A = new Map();          // memberId → actor runtime
  var seatBy = {};            // floorId → {seatId: seat}
  var homeOf = {};            // memberId → {floor, seatId}
  var opts = {};
  var raf = 0;
  var lastTs = 0;
  var fgEntries = [];
  var labelNodes = [];

  /* ─────────────────────────── 유틸 ─────────────────────────── */
  function el(tag, cls, parent) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (parent) parent.appendChild(n);
    return n;
  }
  function pct(v) { return (v * 100).toFixed(3) + '%'; }
  /** 좌석이 촘촘한 곳(대회의실)에서는 이름을 줄여 이름표 폭을 줄인다 */
  var SHORT_NAME = { jihun: '지훈', gpt: 'GPT', pickle1: '피클1', pickle2: '피클2', claude: '클로드', notion: '노션', gemini: '제미니' };
  function shortName(m) {
    var id = m && m.id ? String(m.id) : '';
    if (SHORT_NAME[id]) return SHORT_NAME[id];
    return String(m && m.name || id || '').replace(/\s+/g, '').slice(0, 3);
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function kstHour() {
    try {
      return Number(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false
      }).format(new Date())) % 24;
    } catch (e) { return new Date().getHours(); }
  }
  function isMobile() {
    try { return window.matchMedia(MOBILE_MQ).matches; } catch (e) { return false; }
  }
  function spriteUrl(agent, pose) { return 'assets/characters/' + agent + '/' + pose + '.webp'; }
  function poseFor(agent, seat, kind) {
    var map = seat && seat.poses ? seat.poses : null;
    var p = map && (map[kind] || map.idle);
    if (!p) p = kind === 'working' ? 'working/desk-01' : 'idle/stand-front-01';
    return p;
  }
  function seatPose(agent, seat, state) {
    if (state === 'rest') return poseFor(agent, seat, 'rest');
    if (state === 'meeting') return poseFor(agent, seat, 'meeting');
    /* 오프라인은 자리에 앉은 채 흐리게 — 책상 좌석이면 착석 자세를 유지한다 */
    if (state === 'offline' && seat && seat.kind === 'desk') return poseFor(agent, seat, 'working');
    if (state === 'working') return poseFor(agent, seat, 'working');
    return poseFor(agent, seat, 'idle');
  }
  function relTime(iso) {
    if (!iso) return '—';
    var t = Date.parse(iso);
    if (isNaN(t)) return '—';
    var diff = Math.max(0, Date.now() - t);
    var min = Math.floor(diff / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return min + '분 전';
    var h = Math.floor(min / 60);
    if (h < 24) return h + '시간 전';
    return Math.floor(h / 24) + '일 전';
  }

  /* ─────────────────────── 무대 뼈대 ─────────────────────── */
  function buildStage() {
    D.bar = el('div', 'hq-bar', D.root);
    D.tabs = el('div', 'hq-tabs', D.bar);
    D.tabs.setAttribute('role', 'tablist');
    D.tabs.setAttribute('aria-label', '층 선택');
    FLOORS.forEach(function (f) {
      var b = el('button', 'hq-tab', D.tabs);
      b.type = 'button';
      b.dataset.floor = f;
      b.setAttribute('role', 'tab');
      b.textContent = f === 'building' ? '🏢 전체 사옥'
        : f === '3f' ? '3F 경영전략' : f === '2f' ? '2F 기술혁신' : '1F 업무지원';
      b.addEventListener('click', function () { setFloor(f); });
    });
    D.tools = el('div', 'hq-tools', D.bar);
    D.moodWrap = el('div', 'hq-mood', D.tools);
    D.moodWrap.setAttribute('role', 'group');
    D.moodWrap.setAttribute('aria-label', '낮 / 야경');
    [['auto', '자동'], ['day', '☀️ 낮'], ['night', '🌙 야경']].forEach(function (p) {
      var b = el('button', 'hq-mood__btn', D.moodWrap);
      b.type = 'button';
      b.dataset.mood = p[0];
      b.textContent = p[1];
      b.addEventListener('click', function () { setMood(p[0]); });
    });
    D.meetBtn = el('button', 'hq-meetfocus', D.tools);
    D.meetBtn.type = 'button';
    D.meetBtn.setAttribute('aria-pressed', 'false');
    D.meetBtn.title = '대회의실 확대 — 7명 태그가 겹치지 않게 방을 확대합니다';
    D.meetBtn.textContent = '🔍 대회의실';
    D.meetBtn.hidden = true;
    D.meetBtn.addEventListener('click', function () {
      S.meetFocusUser = !S.meetFocus;
      updateMeetingFocus();
    });
    D.clock = el('span', 'hq-tools__clock', D.tools);

    D.stage = el('div', 'hq-stage', D.root);
    D.stage.dataset.mood = 'day';
    D.frame = el('div', 'hq-frame', D.stage);
    D.frame.style.setProperty('--sh', '600px');

    D.bgDay = el('img', 'hq-bg hq-bg--day', D.frame);
    D.bgDay.alt = ''; D.bgDay.draggable = false;
    D.bgNight = el('img', 'hq-bg hq-bg--night', D.frame);
    D.bgNight.alt = ''; D.bgNight.draggable = false;

    D.overlay = el('div', 'hq-overlay', D.frame);
    D.actors = el('div', 'hq-actors', D.frame);
    D.actors.id = 'hqActors';
    D.fg = el('div', 'hq-fg-layer', D.frame);
    /* 테이블 앞쪽(근경) 좌석은 가림 레이어 위에 그린다 — 회의실 앞자리 인물이 테이블에 가려지지 않게 */
    D.actorsFront = el('div', 'hq-actors hq-actors--front', D.frame);

    D.strip = el('div', 'hq-strip', D.root);
    D.strip.setAttribute('role', 'list');
    D.strip.setAttribute('aria-label', '직원 바로가기 — 누르면 상세가 열립니다');

    D.detail = el('section', 'hq-detail', D.root);
    D.detail.hidden = true;

    D.debug = el('div', 'hq-debug', D.frame);
    D.debug.hidden = true;

    D.live = el('p', 'hq-live', D.root);
    D.live.setAttribute('aria-live', 'polite');
    D.live.setAttribute('aria-atomic', 'true');
  }

  /** 화면 낭독기용 상태 한 줄 (색상만으로 상태를 구분하지 않게 한다) */
  function announce(text) {
    if (D.live) D.live.textContent = text;
  }

  function applyLayout(floorId) {
    var L = S.layouts[floorId];
    if (!L) return;
    D.frame.style.setProperty('--ar', (L.imageSize.w / L.imageSize.h).toFixed(5));
    D.bgDay.src = L.backgrounds.day;
    D.bgNight.src = L.backgrounds.night;
    D.stage.dataset.floor = floorId;
    D.tabs.querySelectorAll('.hq-tab').forEach(function (b) {
      var on = b.dataset.floor === floorId;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', String(on));
    });

    D.fg.textContent = '';
    fgEntries = [];
    (L.seats || []).forEach(function (seat) {
      if (!seat.occluder) return;
      var o = seat.occluder;
      var box = el('div', 'hq-fg', D.fg);
      box.style.left = pct(o.x); box.style.top = pct(o.y);
      box.style.width = pct(o.w); box.style.height = pct(o.h);
      var d1 = el('div', 'hq-fg__img', box); d1.dataset.mood = 'day';
      var d2 = el('div', 'hq-fg__img', box); d2.dataset.mood = 'night';
      fgEntries.push({ day: d1, night: d2, x: o.x, y: o.y });
    });

    D.overlay.textContent = '';
    labelNodes = [];
    if (floorId === 'building') buildBuildingCards(L);
    D.meetBtn.hidden = floorId !== '3f';
    fit();
    updateMeetingFocus();
  }

  function buildBuildingCards(L) {
    (L.bands || []).forEach(function (band) {
      var card = el('button', 'hq-bandcard', D.overlay);
      card.type = 'button';
      card.dataset.floor = band.floor;
      card.style.left = pct(band.cardX);
      card.style.top = pct(band.cardY);
      card.style.width = pct(band.cardW);
      card.addEventListener('click', function () { setFloor(band.floor); });
      el('b', 'hq-bandcard__t', card).textContent = band.label;
      var meta = el('span', 'hq-bandcard__meta', card);
      var line = el('span', 'hq-bandcard__line', card);
      labelNodes.push({ node: card, meta: meta, line: line, floor: band.floor });
    });
  }

  /* 프레임을 배경 비율에 맞춰 스테이지 안에 contain. 좌표계는 %라서 크기와 무관하다. */
  function fit() {
    if (!D.stage || !D.frame) return;
    var L = S.layouts[S.floor];
    if (!L) return;
    var ar = L.imageSize.w / L.imageSize.h;
    var W = D.stage.clientWidth, H = D.stage.clientHeight;
    if (!W || !H) return;
    var w = W, h = W / ar;
    if (h > H) { h = H; w = H * ar; }
    var fw = Math.round(w), fh = Math.round(h);
    D.frame.style.width = fw + 'px';
    D.frame.style.height = fh + 'px';
    D.frame.style.setProperty('--sh', fh + 'px');
    fgEntries.forEach(function (e) {
      var s = 'width:' + fw + 'px;height:' + fh + 'px;margin-left:' + (-e.x * fw).toFixed(1) +
        'px;margin-top:' + (-e.y * fh).toFixed(1) + 'px;background-size:' + fw + 'px ' + fh + 'px;';
      e.day.style.cssText = s + 'background-image:url("' + L.backgrounds.day + '")';
      e.night.style.cssText = s + 'background-image:url("' + L.backgrounds.night + '")';
    });
    if (S.debug) drawDebug();
    updateMeetingFocus();
  }

  function drawDebug() {
    D.debug.textContent = '';
    var L = S.layouts[S.floor];
    if (!L) return;
    (L.seats || []).forEach(function (s) {
      var dot = el('div', 'hq-debug__dot', D.debug);
      dot.style.left = pct(s.groundX); dot.style.top = pct(s.groundY);
      var t = el('span', 'hq-debug__t', D.debug);
      t.style.left = pct(s.groundX); t.style.top = pct(s.groundY);
      t.textContent = s.id;
    });
    ((L.waypoints && L.waypoints.nodes) || []).forEach(function (n) {
      var dot = el('div', 'hq-debug__wp', D.debug);
      dot.style.left = pct(n.x); dot.style.top = pct(n.y);
    });
  }

  /* ─────────────────── 대회의실 확대 · 모바일 스트립 ─────────────────── */
  function meetingCount() {
    return (S.members || []).filter(function (m) { return m.status === 'meeting'; }).length;
  }

  /**
   * 3F 대회의실은 방이 화면에서 작아 7명 이름표가 겹친다.
   * 회의 인원이 3명 이상이면 자동으로, 또는 사용자가 버튼으로 방을 확대한다.
   * 확대는 프레임 자체를 transform 으로 키우고(좌표계는 % 그대로), 방 중심을 화면 중앙에 둔다.
   */
  function updateMeetingFocus() {
    if (!D.frame || !D.stage) return;
    var on = false;
    if (S.floor === '3f') {
      on = S.meetFocusUser === null ? meetingCount() >= 3 : !!S.meetFocusUser;
    }
    var was = S.meetFocus;
    S.meetFocus = on;
    if (D.root) D.root.classList.toggle('is-meetfocus', on);
    if (D.meetBtn) {
      D.meetBtn.hidden = S.floor !== '3f';
      D.meetBtn.setAttribute('aria-pressed', String(on));
      D.meetBtn.classList.toggle('is-on', on);
      D.meetBtn.textContent = on ? '🔍 원래 보기' : '🔍 대회의실';
    }
    if (was !== on && S.floor === '3f') {
      announce('대회의실 확대 ' + (on ? '켜짐 · ' + meetingCount() + '명' : '꺼짐'));
    }
    if (!on) {
      D.frame.style.transform = '';
      D.frame.style.transformOrigin = '';
      return;
    }
    var L = S.layouts['3f'];
    if (!L) return;
    var seats = (L.seats || []).filter(function (s) { return s.kind === 'meeting'; });
    if (!seats.length) return;
    var cx = 0, cy = 0;
    seats.forEach(function (s) { cx += s.anchorX; cy += s.anchorY; });
    cx /= seats.length; cy /= seats.length;
    var fw = parseFloat(D.frame.style.width) || D.frame.clientWidth || 0;
    var fh = parseFloat(D.frame.style.height) || D.frame.clientHeight || 0;
    var sw = D.stage.clientWidth, sh = D.stage.clientHeight;
    if (!fw || !fh || !sw || !sh) return;
    var scale = isMobile() ? 2.35 : 1.95;
    var left = (sw - fw) / 2, top = (sh - fh) / 2;
    var px = left + cx * fw, py = top + cy * fh;
    var tx = sw / 2 - px, ty = sh / 2 - py;
    D.frame.style.transformOrigin = (cx * 100).toFixed(2) + '% ' + (cy * 100).toFixed(2) + '%';
    D.frame.style.transform = 'translate(' + tx.toFixed(1) + 'px,' + ty.toFixed(1) + 'px) scale(' + scale + ')';
  }

  var STRIP_ICON = {
    online: '🟢', busy: '💻', approval: '⁉️', meeting: '🗣️',
    idle: '☕', waiting: '🌙', away: '🚶', offline: '⏸️'
  };
  /** 모바일: 16px 캐릭터 위에 이름표를 겹치지 않고, 무대 아래 44px 버튼 목록으로 보여 준다. */
  function updateStrip() {
    if (!D.strip) return;
    var sig = (S.members || []).map(function (m) { return m.id + ':' + m.name + ':' + m.status; }).join('|');
    if (sig !== S.stripSig) {
      S.stripSig = sig;
      D.strip.innerHTML = (S.members || []).map(function (m) {
        var img = AGENTS[m.id]
          ? '<img class="hq-strip__img" src="assets/avatars/' + m.id + '.png?v=2" alt="" aria-hidden="true" decoding="async">'
          : '<span class="hq-strip__ini" aria-hidden="true">' + esc(String(m.name || m.id).slice(0, 1)) + '</span>';
        return '<button type="button" class="hq-strip__item" data-actor="' + esc(m.id) + '" aria-label="' + esc((m.name || m.id) + ' · ' + (STATUS_LABEL[m.status] || '') + ' · 상세 열기') + '">' +
          img + '<b>' + esc(m.name || m.id) + '</b><i aria-hidden="true">' + (STRIP_ICON[m.status] || '') + '</i></button>';
      }).join('');
      Array.prototype.forEach.call(D.strip.querySelectorAll('[data-actor]'), function (b) {
        b.addEventListener('click', function () { select(b.dataset.actor); });
      });
    }
    Array.prototype.forEach.call(D.strip.querySelectorAll('[data-actor]'), function (b) {
      b.classList.toggle('is-selected', b.dataset.actor === S.selected);
    });
  }

  /* ─────────────────────── 좌석 인덱스 ─────────────────────── */
  function indexLayouts() {
    seatBy = {}; homeOf = {};
    FLOORS.forEach(function (f) {
      var L = S.layouts[f];
      if (!L) return;
      seatBy[f] = {};
      (L.seats || []).forEach(function (s) { seatBy[f][s.id] = s; });
    });
    FLOORS.forEach(function (f) {
      if (f === 'building') return;
      (S.layouts[f].seats || []).forEach(function (s) {
        if (s.owner && !homeOf[s.owner]) homeOf[s.owner] = { floor: f, seatId: s.id };
      });
    });
  }
  function seatOf(floorId, seatId) {
    return (seatBy[floorId] && seatBy[floorId][seatId]) || null;
  }

  /**
   * 실제 데이터(멤버 상태) → 목표 상태·층·좌석.
   * meeting 은 3F 대회의실, rest 는 각 층 라운지, working 은 자기 층 전용석.
   */
  function allocate(members) {
    var out = {};
    var taken = {};
    var order = ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'];
    function rank(m) { var i = order.indexOf(m.id); return i < 0 ? 99 : i; }
    function take(floorId, seat) {
      (taken[floorId] = taken[floorId] || {})[seat.id] = true;
      return seat;
    }
    function freeSeats(floorId, kind) {
      var L = S.layouts[floorId];
      if (!L) return [];
      var used = taken[floorId] || {};
      return (L.seats || []).filter(function (s) {
        return s.kind === kind && !used[s.id] && !s.owner;
      });
    }
    var list = (members || []).slice().sort(function (a, b) {
      var d = rank(a) - rank(b);
      return d !== 0 ? d : String(a.id).localeCompare(String(b.id));
    });

    // 1) 전용석 확보
    list.forEach(function (m) {
      var home = homeOf[m.id];
      var seat = home && seatOf(home.floor, home.seatId);
      if (seat) take(home.floor, seat);
    });
    // 2) 회의 참석자 → 3F 대회의실
    list.filter(function (m) { return m.status === 'meeting'; }).forEach(function (m) {
      var seat = freeSeats('3f', 'meeting')[0];
      if (!seat) { out[m.id] = { floor: '3f', seatId: null, state: 'meeting' }; return; }
      take('3f', seat);
      out[m.id] = { floor: '3f', seatId: seat.id, state: 'meeting' };
    });
    // 3) 휴식 → 자기 층 라운지
    list.filter(function (m) { return m.status === 'idle' || m.status === 'away'; }).forEach(function (m) {
      var home = homeOf[m.id];
      var tries = home ? [home.floor] : [];
      ['3f', '2f', '1f'].forEach(function (f) { if (tries.indexOf(f) < 0) tries.push(f); });
      for (var i = 0; i < tries.length; i++) {
        var seat = freeSeats(tries[i], 'rest')[0];
        if (seat) { take(tries[i], seat); out[m.id] = { floor: tries[i], seatId: seat.id, state: 'rest' }; return; }
      }
      if (home) out[m.id] = { floor: home.floor, seatId: home.seatId, state: 'idle' };
    });
    // 3-b) 1F 온라인 대기 인원 → 리셉션 근무
    list.filter(function (m) { return m.status === 'online'; }).forEach(function (m) {
      var home = homeOf[m.id];
      if (!home || home.floor !== '1f') return;
      var seat = freeSeats('1f', 'reception')[0];
      if (!seat) return;
      take('1f', seat);
      out[m.id] = { floor: '1f', seatId: seat.id, state: 'working' };
    });
    // 4) 나머지 → 전용석에서 업무 / 오프라인
    list.forEach(function (m) {
      if (out[m.id]) return;
      var home = homeOf[m.id];
      var state = m.status === 'offline' ? 'offline' : 'working';
      out[m.id] = home
        ? { floor: home.floor, seatId: home.seatId, state: state }
        : { floor: '2f', seatId: null, state: state };
    });
    return out;
  }

  /* ─────────────────────── 경로 탐색 ─────────────────────── */
  function aspectOf(floorId) {
    var L = S.layouts[floorId];
    return L ? L.imageSize.w / L.imageSize.h : 1.8;
  }
  function nodeMap(L) {
    var map = {};
    ((L.waypoints && L.waypoints.nodes) || []).forEach(function (n) { map[n.id] = n; });
    return map;
  }
  function dist(a, b, ar) {
    var dx = (a.x - b.x) * ar, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function nearestNode(L, pos) {
    var nodes = (L.waypoints && L.waypoints.nodes) || [];
    var best = null, bd = Infinity, ar = L.imageSize.w / L.imageSize.h;
    nodes.forEach(function (n) {
      var d = dist(n, pos, ar);
      if (d < bd) { bd = d; best = n; }
    });
    return best;
  }
  function shortestPath(L, fromPos, toNodeId) {
    var nodes = nodeMap(L);
    var ar = L.imageSize.w / L.imageSize.h;
    var start = nearestNode(L, fromPos);
    if (!start) return null;
    var adj = {};
    ((L.waypoints && L.waypoints.edges) || []).forEach(function (e) {
      (adj[e[0]] = adj[e[0]] || []).push(e[1]);
      (adj[e[1]] = adj[e[1]] || []).push(e[0]);
    });
    var target = nodes[toNodeId] ? toNodeId : start.id;
    var best = {}, prev = {}, done = {};
    Object.keys(nodes).forEach(function (id) { best[id] = Infinity; });
    best[start.id] = 0;
    for (;;) {
      var cur = null, cd = Infinity;
      Object.keys(best).forEach(function (id) {
        if (!done[id] && best[id] < cd) { cd = best[id]; cur = id; }
      });
      if (cur === null || cur === target) break;
      done[cur] = true;
      (adj[cur] || []).forEach(function (nb) {
        var nd = cd + dist(nodes[cur], nodes[nb], ar);
        if (nd < best[nb]) { best[nb] = nd; prev[nb] = cur; }
      });
    }
    if (best[target] === Infinity) return null;
    var ids = [], c = target;
    while (c && c !== start.id) { ids.unshift(c); c = prev[c]; }
    ids.unshift(start.id);
    return ids.map(function (id) { return { x: nodes[id].x, y: nodes[id].y, id: id }; });
  }

  /* ─────────────────────── 액터 ─────────────────────── */
  function actorNode(id) {
    var a = A.get(id);
    if (a) return a;
    var node = document.createElement('button');
    node.type = 'button';
    node.className = 'hq-actor';
    node.dataset.id = id;
    var bubble = el('span', 'hq-actor__bubble', node);
    bubble.hidden = true;
    var icon = el('i', '', bubble);
    var btext = el('b', '', bubble);
    var shadow = el('span', 'hq-actor__shadow', node);
    var flip = el('span', 'hq-actor__flip', node);
    var bob = el('span', 'hq-actor__bob', flip);
    var img = el('img', 'hq-actor__img', bob);
    img.alt = ''; img.draggable = false; img.decoding = 'async';
    var tag = el('span', 'hq-actor__tag', node);
    var tb = el('b', '', tag);
    var ti = el('i', '', tag);
    var pulse = el('span', 'hq-actor__pulse', node);
    pulse.hidden = true;

    a = {
      id: id, node: node, img: img, bubble: bubble, bIcon: icon, bText: btext,
      tag: tb, role: ti, shadow: shadow, pulse: pulse,
      pos: null,
      cur: { floor: null, seatId: null, state: 'idle' },
      desired: null, target: null,
      queue: [], path: null, curPose: '', seated: false,
      walkFlip: false, pulseTimer: 0
    };
    node.addEventListener('click', function (ev) {
      ev.stopPropagation();
      select(id);
    });
    D.actors.appendChild(node);
    A.set(id, a);
    return a;
  }

  /** 가림 레이어 앞/뒤로 액터를 옮긴다(DOM 노드는 그대로라 애니메이션이 끊기지 않는다). */
  function slideLayer(a, front) {
    if (!a || !D.actorsFront) return;
    var want = front ? D.actorsFront : D.actors;
    if (a.node.parentNode !== want) want.appendChild(a.node);
  }

  function setPose(a, pose) {
    if (a.curPose === pose) return;
    a.curPose = pose;
    if (AGENTS[a.id]) {
      a.img.src = spriteUrl(a.id, pose);
      a.img.hidden = false;
      a.node.classList.remove('is-fallback');
    } else {
      a.img.hidden = true;
      a.node.classList.add('is-fallback');
    }
  }
  function setPos(a, x, y) {
    a.pos = { x: x, y: y };
    a.node.style.left = pct(x);
    a.node.style.top = pct(y);
  }
  function setFlip(a, flip) {
    if (a.walkFlip === flip) return;
    a.walkFlip = flip;
    a.node.classList.toggle('is-flip', flip);
  }
  function stateName(d) {
    return d.state === 'meeting' ? 'walk_to_meeting' : d.state === 'rest' ? 'walk_to_rest' : 'walk_to_seat';
  }

  /** 목표 상태 계획: (서기) → 걷기 → 앉기 */
  function plan(a, d) {
    var seat = d.seatId ? seatOf(d.floor, d.seatId) : null;
    a.target = d;
    a.queue = [];
    if (a.cur.floor !== d.floor) {
      var L0 = S.layouts[d.floor];
      var entry = nearestNode(L0, { x: 0.12, y: 0.62 }) || { x: 0.12, y: 0.62 };
      setPos(a, entry.x, entry.y);
      a.cur = { floor: d.floor, seatId: null, state: 'idle' };
      a.seated = false;
      a.path = null;
      a.node.classList.add('is-enter');
      setTimeout(function () { a.node.classList.remove('is-enter'); }, 600);
    }
    a.node.classList.toggle('is-away', d.floor !== S.floor && S.floor !== 'building');
    if (!seat) {
      a.queue.push({ type: 'settle', state: d.state });
      return;
    }
    if (a.seated) {
      var from = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
      a.queue.push({ type: 'pause', ms: STAND_MS, pose: poseFor(a.id, from, 'idle') });
      a.cur.state = 'stand_up';
    } else {
      a.cur.state = stateName(d);
    }
    a.queue.push({ type: 'walk', seat: seat });
    a.queue.push({ type: 'sit', seat: seat, state: d.state === 'offline' ? 'offline' : d.state });
  }

  function reconcile(a) {
    var d = a.desired;
    if (!d) return;
    var busy = a.queue.length > 0;
    if (busy && a.target &&
        a.target.floor === d.floor && a.target.seatId === d.seatId && a.target.state === d.state) return;
    if (!busy && a.cur.floor === d.floor && a.cur.seatId === d.seatId && a.cur.state === d.state) return;
    plan(a, d);
  }

  function stepActor(a, dt) {
    var q = a.queue;
    if (!q.length) return;
    var job = q[0];

    if (job.type === 'settle') {
      a.cur = { floor: a.target.floor, seatId: null, state: a.target.state };
      q.shift();
      return;
    }

    if (job.type === 'pause') {
      job.left = (job.left == null ? job.ms : job.left) - dt * 1000;
      if (job.pose) setPose(a, job.pose);
      if (job.left <= 0) { q.shift(); a.path = null; a.seated = false; }
      return;
    }

    if (job.type === 'walk') {
      var seat = job.seat;
      var L = S.layouts[a.cur.floor];
      if (!a.path) {
        var pts = seat.walkNode && nodeMap(L)[seat.walkNode]
          ? shortestPath(L, a.pos, seat.walkNode) : null;
        var arr = pts ? pts.slice() : [];
        arr.push({ x: seat.groundX, y: seat.groundY });
        arr.unshift({ x: a.pos.x, y: a.pos.y });
        a.path = arr;
        a.cur.state = stateName(a.target || { state: 'working' });
      }
      var ar = aspectOf(a.cur.floor);
      var step = WALK_SPEED * dt;
      while (step > 0 && a.path.length) {
        var nxt = a.path[0];
        var dx = (nxt.x - a.pos.x) * ar, dy = nxt.y - a.pos.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1e-6) { a.path.shift(); continue; }
        if (d <= step) { setPos(a, nxt.x, nxt.y); a.path.shift(); step -= d; }
        else {
          var k = step / d;
          setPos(a, a.pos.x + (dx / ar) * k, a.pos.y + dy * k);
          step = 0;
        }
      }
      var look = a.path.length ? a.path[0] : null;
      if (look) {
        var vx = (look.x - a.pos.x) * ar, vy = look.y - a.pos.y;
        if (Math.abs(vy) > Math.abs(vx) * 0.85 && vy < 0) {
          setPose(a, 'walk/walk-back-01'); setFlip(a, false);
        } else {
          setPose(a, 'walk/walk-side-01'); setFlip(a, vx < 0);
        }
        a.node.classList.add('is-walking');
      }
      if (!a.path.length) {
        a.node.classList.remove('is-walking');
        q.shift();
        if (q.length && q[0].type === 'sit') {
          q[0].from = { x: a.pos.x, y: a.pos.y };
          q[0].left = SIT_MS;
        }
      }
      return;
    }

    if (job.type === 'sit') {
      var st = job.seat;
      job.left = (job.left == null ? SIT_MS : job.left) - dt * 1000;
      var t = clamp(1 - job.left / SIT_MS, 0, 1);
      var e = easeInOut(t);
      var f = job.from || a.pos;
      setPos(a, f.x + (st.anchorX - f.x) * e, f.y + (st.anchorY - f.y) * e);
      setPose(a, seatPose(a.id, st, job.state));
      a.node.dataset.seatState = job.state;
      if (job.left <= 0) {
        setPos(a, st.anchorX, st.anchorY);
        a.cur = { floor: a.target.floor, seatId: st.id, state: job.state };
        a.seated = true;
        a.node.dataset.state = job.state;
        /* 착석 즉시 좌석별 이름표 위치를 적용한다(폴링을 기다리지 않는다) */
        if (st.height) a.node.style.setProperty('--h', st.height);
        a.node.style.setProperty('--ldx', (st.tagDx || 0) + '%');
        a.node.style.setProperty('--ldy', String(st.tagDy || 0));
        a.node.dataset.seatKind = st.kind || '';
        a.node.dataset.seat = a.cur.floor + ':' + st.id;
        slideLayer(a, st.front);
        a.tag.textContent = st.kind === 'meeting' ? shortName(a.member) : ((a.member && a.member.name) || a.id);
        a.node.classList.toggle('is-away', a.cur.floor !== S.floor && S.floor !== 'building');
        q.shift();
        if (!q.length) renderDetail();
      }
      return;
    }
  }

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) { lastTs = ts; return; }
    var dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (!dt) return;
    A.forEach(function (a) {
      if (a.queue.length) stepActor(a, dt);
      if (a.pulseTimer > 0) {
        a.pulseTimer -= dt * 1000;
        if (a.pulseTimer <= 0) a.pulse.hidden = true;
      }
    });
  }

  /* ─────────────────────── 상태 → DOM (diff) ─────────────────────── */
  var STATUS_LABEL = {
    online: '온라인', busy: '업무 중', approval: '승인 대기', meeting: '회의 중',
    idle: '휴식 중', waiting: '합류 대기', away: '자리 비움', offline: '오프라인'
  };
  var STATUS_ICON = {
    online: '🟢', busy: '💻', approval: '⁉️', meeting: '🗣️',
    idle: '☕', waiting: '🌙', away: '🚶', offline: '⏸️'
  };

  function syncActors() {
    var alloc = allocate(S.members);
    var building = S.floor === 'building';
    var present = {};
    var poolUsed = { meeting: 0, rest: 0 };

    S.members.forEach(function (m) {
      var a = actorNode(m.id);
      a.member = m;
      var d = alloc[m.id] || { floor: '2f', seatId: null, state: 'idle' };
      present[m.id] = true;

      if (building) {
        a.node.style.setProperty('--ldx', '0%');
        a.node.style.setProperty('--ldy', '0');
        a.node.dataset.seatKind = '';
        slideLayer(a, false);
        var spot = buildingSpot(m, d, poolUsed);
        a.node.classList.remove('is-away', 'is-walking');
        a.node.classList.add('is-glide');
        a.node.dataset.building = '1';
        a.node.style.setProperty('--h', spot.height);
        if (a.cur.floor !== 'building' || !a.pos) {
          a.queue = []; a.path = null;
          setPos(a, spot.x, spot.y);
        } else {
          setPos(a, spot.x, spot.y);
        }
        a.cur = { floor: 'building', seatId: spot.idx, state: d.state };
        a.desired = d;
        setPose(a, poseFor(m.id, null, 'idle'));
        a.node.dataset.state = d.state;
      } else {
        a.node.classList.remove('is-glide');
        a.node.dataset.building = '';
        var seat0 = d.seatId ? seatOf(d.floor, d.seatId) : null;
        if (!a.pos || S.placeDirect) {
          a.queue = []; a.path = null;
          if (seat0) {
            setPos(a, seat0.anchorX, seat0.anchorY);
            a.cur = { floor: d.floor, seatId: seat0.id, state: d.state };
            a.seated = true;
            setPose(a, seatPose(m.id, seat0, d.state));
          } else {
            var L0 = S.layouts[d.floor];
            var entry = nearestNode(L0, { x: 0.12, y: 0.62 });
            setPos(a, entry ? entry.x : 0.2, entry ? entry.y : 0.6);
            a.cur = { floor: d.floor, seatId: null, state: d.state };
            a.seated = false;
          }
        }
        a.desired = d;
        if (a.pos && (a.cur.floor !== d.floor || a.cur.seatId !== d.seatId || a.cur.state !== d.state)) {
          reconcile(a);
        } else if (a.pos) {
          reconcile(a);
        }
        a.node.classList.toggle('is-away', a.cur.floor !== S.floor);
        var seatNow = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
        var hh = seatNow ? seatNow.height
          : (a.target && a.target.seatId ? (seatOf(a.target.floor, a.target.seatId) || {}).height : 0.14);
        if (hh) a.node.style.setProperty('--h', hh);
        /* 좌석별 이름표 오프셋 — 대회의실처럼 좌석이 촘촘한 곳에서 겹침을 줄인다 */
        a.node.style.setProperty('--ldx', ((seatNow && seatNow.tagDx) || 0) + '%');
        a.node.style.setProperty('--ldy', String((seatNow && seatNow.tagDy) || 0));
        a.node.dataset.seatKind = seatNow ? (seatNow.kind || '') : '';
        a.node.dataset.seat = (a.cur.floor || '') + ':' + (a.cur.seatId || '');
        slideLayer(a, !!(seatNow && seatNow.front));
        a.node.dataset.state = a.cur.state;
      }

      var label = STATUS_LABEL[m.status] || '—';
      var icon = STATUS_ICON[m.status] || '';
      a.node.dataset.status = m.status || 'offline';
      var seatKindNow = a.cur.seatId ? (seatOf(a.cur.floor, a.cur.seatId) || {}).kind : '';
      a.tag.textContent = seatKindNow === 'meeting' ? shortName(m) : (m.name || m.id);
      a.role.textContent = String(m.role || '').split('·')[0].trim();
      a.node.setAttribute('aria-label', (m.name || m.id) + ' · ' + label +
        (m.task ? ' · ' + m.task : '') + ' — 선택');
      a.node.title = (m.name || m.id) + ' · ' + label + '\n' + (m.task || '진행 중인 업무 없음');
      var showBubble = S.selected === m.id && !isMobile() && m.status !== 'offline' && !building;
      a.bubble.hidden = !showBubble;
      if (showBubble) {
        a.bIcon.textContent = icon;
        var txt = String(m.task || label);
        a.bText.textContent = txt.length > 36 ? txt.slice(0, 35) + '…' : txt;
      }
      a.node.classList.toggle('is-selected', S.selected === m.id);
    });

    Array.from(A.keys()).forEach(function (id) {
      if (present[id]) return;
      A.get(id).node.remove();
      A.delete(id);
    });

    if (building) updateBuildingCards(alloc);
    updateStrip();
    updateMeetingFocus();
    S.placeDirect = false;
    renderDetail();
    if (opts.onSynced) { try { opts.onSynced(); } catch (e) {} }
  }

  function buildingSpot(m, d, poolUsed) {
    var L = S.layouts.building;
    if (d.state === 'meeting' && (L.meetingSpots || []).length) {
      var mp = L.meetingSpots[poolUsed.meeting++ % Math.max(1, L.meetingSpots.length)];
      return { x: mp.x, y: mp.y, height: mp.height, idx: 'meet' + poolUsed.meeting };
    }
    if (d.state === 'rest' && (L.restSpots || []).length) {
      var rp = L.restSpots[poolUsed.rest++ % Math.max(1, L.restSpots.length)];
      return { x: rp.x, y: rp.y, height: rp.height, idx: 'rest' + poolUsed.rest };
    }
    var own = (L.memberSpots || []).filter(function (s) { return s.member === m.id; })[0];
    if (own) return { x: own.x, y: own.y, height: own.height, idx: m.id };
    var pool = L.meetingSpots || [];
    var i = Math.abs(hash(m.id)) % Math.max(1, pool.length);
    var sp = pool[i] || { x: 0.5, y: 0.5, height: 0.05 };
    return { x: sp.x, y: sp.y, height: sp.height, idx: 'any' + i };
  }
  function hash(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h;
  }

  function updateBuildingCards(alloc) {
    labelNodes.forEach(function (l) {
      var members = S.members.filter(function (m) {
        var d = alloc[m.id];
        return d && (d.floor === l.floor);
      });
      var active = members.filter(function (m) {
        return m.status === 'busy' || m.status === 'online' || m.status === 'meeting';
      });
      var appr = members.filter(function (m) { return m.status === 'approval'; });
      l.meta.textContent = members.length + '명 · 업무 ' + active.length +
        (appr.length ? ' · 결재 대기 ' + appr.length : '');
      var top = members.filter(function (m) { return m.task; }).slice(0, 2).map(function (m) {
        var t = String(m.task);
        return (m.name || m.id) + ' · ' + (t.length > 16 ? t.slice(0, 15) + '…' : t);
      });
      l.line.textContent = top.length ? top.join(' / ') : '배치된 인원 없음';
    });
  }

  /* ─────────────────────── 상세 패널 ─────────────────────── */
  function renderDetail() {
    var m = S.members.filter(function (x) { return x.id === S.selected; })[0];
    if (!m) { D.detail.hidden = true; document.documentElement.classList.remove('hq-sheet-open'); return; }
    document.documentElement.classList.add('hq-sheet-open');
    var a = A.get(m.id);
    var seat = a && a.cur.seatId && S.floor !== 'building' ? seatOf(a.cur.floor, a.cur.seatId) : null;
    var where = seat ? seat.label
      : (a && a.target && a.target.seatId ? '이동 중 · ' + (S.layouts[a.target.floor] || {}).title
        : (homeOf[m.id] ? (S.layouts[homeOf[m.id].floor] || {}).title : '사옥'));
    var label = STATUS_LABEL[m.status] || '—';
    D.detail.hidden = false;
    D.detail.innerHTML =
      '<div class="hq-detail__who"><span class="hq-detail__dot" data-status="' + esc(m.status) + '"></span>' +
        '<b>' + esc(m.name || m.id) + '</b><i>' + esc(m.role || '') + '</i>' +
        '<em>' + (STATUS_ICON[m.status] || '') + ' ' + esc(label) + '</em></div>' +
      '<p class="hq-detail__task">' + esc(m.task || '진행 중인 업무 없음') + '</p>' +
      '<div class="hq-detail__meta"><span>📍 ' + esc(where) + '</span>' +
        '<span>🕒 ' + esc(relTime(m.updatedAt)) + '</span></div>' +
      '<div class="hq-detail__acts">' +
        '<button type="button" class="btn btn--sm" data-act="edit">상태·업무 편집</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-act="mention">채팅에서 부르기</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-act="close">닫기</button>' +
      '</div>';
    D.detail.querySelector('[data-act="edit"]').addEventListener('click', function () {
      if (opts.onEdit) opts.onEdit(m.id);
    });
    D.detail.querySelector('[data-act="mention"]').addEventListener('click', function () {
      if (opts.onMention) opts.onMention(m.id);
    });
    D.detail.querySelector('[data-act="close"]').addEventListener('click', function () { select(null); });
    document.documentElement.classList.toggle('hq-sheet-open', !D.detail.hidden);
  }

  /* ─────────────────────── 공개 API ─────────────────────── */
  function setFloor(id) {
    if (FLOORS.indexOf(id) < 0) id = '3f';
    if (S.floor === id) return;
    S.floor = id;
    S.placeDirect = true;
    applyLayout(id);
    A.forEach(function (a) { a.node.remove(); });
    A.clear();
    if (S.members.length) syncActors();
    try { localStorage.setItem('hq-floor', id); } catch (e) {}
    if (S.debug) drawDebug();
    var L = S.layouts[id];
    announce((L ? L.title : id) + ' 보기');
    if (opts.onFloor) opts.onFloor(id);
  }

  function effectiveMood() {
    if (S.mood === 'day' || S.mood === 'night') return S.mood;
    var h = kstHour();
    return (h >= 18 || h < 6) ? 'night' : 'day';
  }
  function applyMood() {
    var m = effectiveMood();
    S.effectiveMood = m;
    S.lastMoodHour = kstHour();
    D.stage.dataset.mood = m;
    D.moodWrap.querySelectorAll('.hq-mood__btn').forEach(function (b) {
      var on = b.dataset.mood === S.mood;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    D.clock.textContent = (m === 'night' ? '🌙 ' : '☀️ ') + String(kstHour()).padStart(2, '0') + '시 KST' +
      (S.mood === 'auto' ? ' · 자동' : '');
  }
  function setMood(mode) {
    S.mood = (mode === 'day' || mode === 'night') ? mode : 'auto';
    try { localStorage.setItem('hq-mood', S.mood); } catch (e) {}
    applyMood();
  }

  function select(id) {
    S.selected = id || null;
    A.forEach(function (a) { a.node.classList.toggle('is-selected', a.id === S.selected); });
    syncActors();
    var m = (S.members || []).filter(function (x) { return x.id === S.selected; })[0];
    if (m) {
      var seat = A.get(m.id) && A.get(m.id).cur.seatId ? seatOf(A.get(m.id).cur.floor, A.get(m.id).cur.seatId) : null;
      announce((m.name || m.id) + ' 선택 · ' + (STATUS_LABEL[m.status] || '') + (seat ? ' · ' + seat.label : '') + (m.task ? ' · ' + m.task : ''));
    } else {
      announce('선택 해제');
    }
    if (opts.onSelect) opts.onSelect(S.selected);
    if (m && isMobile() && D.detail) {
      setTimeout(function () {
        try { D.detail.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
      }, 40);
    }
  }

  function sync(members) {
    S.members = members || [];
    if (!S.ready) return;
    syncActors();
  }

  function event(memberId, kind) {
    var a = A.get(memberId);
    if (a) {
      a.pulse.hidden = false;
      a.pulseTimer = 2400;
      a.pulse.dataset.kind = kind || 'task';
      a.pulse.textContent = kind === 'message' ? '💬' : kind === 'meeting' ? '🗣️' : '🔧';
    }
    if (S.selected === memberId) renderDetail();
  }

  function init(options) {
    opts = options || {};
    D.root = typeof opts.container === 'string' ? document.querySelector(opts.container) : opts.container;
    if (!D.root) return Promise.reject(new Error('scene container not found'));
    D.root.classList.add('hq-scene');
    D.root.textContent = '';
    buildStage();
    try {
      var f = localStorage.getItem('hq-floor');
      if (f && FLOORS.indexOf(f) >= 0) S.floor = f;
      var mm = localStorage.getItem('hq-mood');
      if (mm === 'day' || mm === 'night' || mm === 'auto') S.mood = mm;
    } catch (e) {}
    S.debug = /[?&]debug=1/.test(location.search);
    S.placeDirect = true;
    if (prefersReduced()) {
      /* 이동 전환을 짧게 — 위치 변경 자체는 유지하고 시간만 줄인다 */
      WALK_SPEED *= 3.4;
      SIT_MS = 90;
      STAND_MS = 60;
    }

    var loads = FLOORS.map(function (f) {
      return fetch('assets/layouts/' + f + '.json', { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error('layout ' + f + ' ' + r.status); return r.json(); })
        .then(function (doc) { S.layouts[f] = doc; });
    });
    return Promise.all(loads).then(function () {
      S.ready = true;
      indexLayouts();
      applyLayout(S.floor);
      applyMood();
      if (S.members.length) syncActors();
      D.stage.addEventListener('click', function (ev) {
        if (ev.target.closest('.hq-actor') || ev.target.closest('.hq-bandcard')) return;
        select(null);
      });
      window.addEventListener('resize', function () { fit(); });
      if (window.ResizeObserver) {
        try { new ResizeObserver(function () { fit(); }).observe(D.stage); } catch (e) {}
      }
      setInterval(function () {
        if (S.mood !== 'auto') return;
        if (kstHour() !== S.lastMoodHour) applyMood();
      }, 30000);
      if (!raf) raf = requestAnimationFrame(frame);
      D.debug.hidden = !S.debug;
      if (S.debug) drawDebug();
      return S;
    }).catch(function (err) {
      if (D.stage) {
        D.stage.innerHTML = '<div class="hq-scene__error"><b>사옥 장면을 불러오지 못했습니다</b>' +
          '<span>assets/layouts/*.json 을 읽을 수 없습니다. 파일을 직접 열었다면 <code>python3 -m http.server</code> ' +
          '같은 로컬 서버로 열어 주세요.</span></div>';
      }
      throw err;
    });
  }

  /** 명부·비서현황이 쓰는 "지금 어디" 문자열 — 좌석 이름이 단일 출처 */
  function where(id) {
    var a = A.get(id);
    if (!a) return null;
    if (S.floor === 'building') {
      var d = a.desired || {};
      var L = S.layouts[d.floor];
      return L ? L.title : '사옥';
    }
    var seat = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
    if (seat) return seat.label;
    if (a.target && a.target.seatId) {
      var t = seatOf(a.target.floor, a.target.seatId);
      if (t) return '이동 중 · ' + t.label;
    }
    return a.cur.floor ? (S.layouts[a.cur.floor] || {}).title : null;
  }

  window.HQEngine = {
    init: init,
    sync: sync,
    where: where,
    setFloor: setFloor,
    setMood: setMood,
    select: select,
    event: event,
    getFloor: function () { return S.floor; },
    getMood: function () { return S.effectiveMood; },
    setMeetFocus: function (v) { S.meetFocusUser = v; updateMeetingFocus(); },
    getMeetFocus: function () { return S.meetFocus; },
    seatsOf: function (floorId) { return (S.layouts[floorId] || {}).seats || []; },
    _debug: function () {
      var out = { floor: S.floor, alloc: allocate(S.members), actors: [] };
      A.forEach(function (a) { out.actors.push({ id: a.id, cur: a.cur, target: a.target, queue: a.queue.map(function (q) { return q.type; }) }); });
      return out;
    },
    ready: function () { return S.ready; }
  };
})();
