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
    tasks: [],
    roster: null,            // assets/org/roster.json — 역할 분신의 단일 출처
    pinCounts: {},           // 퀵 핀 카운트(화면이 실제 데이터로 채운다)
    debug: false,
    lastMoodHour: -1,
    placeDirect: false,
    meetFocusUser: null,     // null = 자동(회의 인원 3명 이상), true/false = 사용자가 고정
    meetFocus: false,
    stripSig: '',
    memberSig: {},           // memberId → 'status|task' (변화 감지)
    roleSig: {},             // roleId  → 'state|text'
    chipTick: 0
  };
  var D = {};
  var A = new Map();          // memberId → actor runtime
  var R = new Map();          // roleId → 역할 분신 runtime
  var P = new Map();          // pinId → 퀵 핀 runtime
  var seatBy = {};            // floorId → {seatId: seat}
  var homeOf = {};            // memberId → {floor, seatId}
  var opts = {};
  var raf = 0;
  var lastTs = 0;
  var fgEntries = [];
  var labelNodes = [];
  var chipRaf = 0;
  var walkers = [];            /* 동시 이동 간격 계산용 — 매 프레임 갱신 */
  var motionOff = false;       /* 모션 일시정지(접근성 토글) */

  /** v3 모션 엔진 — 상태·좌석·경로 결정만 위임하고 DOM·애니메이션은 이 파일이 유지한다. */
  function motion() {
    var M = window.HQMotion;
    return (M && M.allocate) ? M : null;
  }

  /* 역할 분신 — 상위 계정에 종속된 전문 역할(독립 토큰·병렬 실행 아님).
     진행 중 업무가 걸리지 않았을 때도 '지금 맡은 역할의 대기/모니터링'을 구체적으로 보여 준다. */
  var ROLE_STANDBY = {
    'gpt.plan': '로드맵·우선순위 정리 대기',
    'gpt.ux': '화면 흐름·검수 기준 대기',
    'gpt.coord': '작업 배분·인계 정리 대기',
    'pickle1.infra': '서버·백업 모니터링',
    'pickle1.security': '키·권한 점검 대기',
    'pickle1.deploy': '배포 큐 감시 · 대기',
    'pickle2.qa': '회귀 검사 대기',
    'pickle2.schedule': '마감·브리핑 감시',
    'pickle2.life': '체험단·항공권 감시',
    'claude.fe': '화면 구현 대기',
    'claude.be': 'API·스키마 대기',
    'claude.api': 'OpenAPI 계약 점검',
    'notion.docs': '보고서·회의록 정리 대기',
    'notion.db': '업무 DB 동기화 대기',
    'notion.knowledge': '자료 색인 대기',
    'gemini.research': '출처 수집 대기',
    'gemini.analysis': '비교표·요약 대기',
    'gemini.strategy': '선택지·리스크 정리 대기'
  };
  /* 업무 제목에서 역할을 가려내는 낱말 — 실제 업무(tasks)와 역할을 잇는 유일한 규칙 */
  var ROLE_KEYWORDS = {
    'gpt.plan': ['기획', '로드맵', '우선순위', '일정 설계'],
    'gpt.ux': ['UX', 'UI', '디자인', '화면 흐름', '검수 기준'],
    'gpt.coord': ['배분', '조정', '인계', '분류'],
    'pickle1.infra': ['인프라', '서버', '백업', '모니터링'],
    'pickle1.security': ['보안', '권한', '키 ', 'CORS', '감사'],
    'pickle1.deploy': ['배포', 'Pages', '릴리스', 'CI', '캐시'],
    'pickle2.qa': ['QA', '검수', '회귀', '재현'],
    'pickle2.schedule': ['일정', '브리핑', '마감', '캘린더'],
    'pickle2.life': ['체험단', '항공', '리뷰', '포인트', '감시', '특가'],
    'claude.fe': ['프론트', '화면', 'UI', '앱'],
    'claude.be': ['백엔드', 'API', '서버', 'DB'],
    'claude.api': ['OpenAPI', '계약', '오류', '규격'],
    'notion.docs': ['문서', '보고서', '회의록', '매뉴얼'],
    'notion.db': ['DB', '동기화', '카탈로그', '노션'],
    'notion.knowledge': ['지식', '색인', '자료'],
    'gemini.research': ['조사', '출처', '검색', '자료 수집'],
    'gemini.analysis': ['분석', '비교', '계산', '요약'],
    'gemini.strategy': ['전략', '리스크', '시나리오', '선택지']
  };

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
    D.roles = el('div', 'hq-roles', D.frame);
    D.actors = el('div', 'hq-actors', D.frame);
    D.actors.id = 'hqActors';
    D.fg = el('div', 'hq-fg-layer', D.frame);
    /* 퀵 핀 — 사옥/층 위 주요 구역 바로가기(알약형 + 실제 카운트 빨간 점) */
    D.pins = el('div', 'hq-pins', D.frame);
    D.pins.setAttribute('role', 'group');
    D.pins.setAttribute('aria-label', '주요 구역 바로가기');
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

    /* 모바일 실시간 활동 스트립 — 마지막 활동 1~2건을 무대 아래에 계속 흘린다 */
    D.livefeed = el('div', 'hq-livefeed', D.root);
    D.livefeed.setAttribute('role', 'status');
    D.livefeed.setAttribute('aria-live', 'polite');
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
    buildPins(floorId);
    placeRoles(floorId);
    fit();
    updateMeetingFocus();
    scheduleChips();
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

  /* ─────────────────── 퀵 핀 (구역 바로가기) ─────────────────── */
  function buildPins(floorId) {
    if (!D.pins) return;
    D.pins.textContent = '';
    P.clear();
    var L = S.layouts[floorId];
    ((L && L.pins) || []).forEach(function (p) {
      var b = el('button', 'hq-pin', D.pins);
      b.type = 'button';
      b.dataset.pin = p.id;
      b.dataset.metric = p.metric || '';
      b.style.left = pct(p.x);
      b.style.top = pct(p.y);
      var ico = el('i', 'hq-pin__ico', b);
      ico.textContent = p.icon || '•';
      ico.setAttribute('aria-hidden', 'true');
      var tx = el('b', 'hq-pin__tx', b);
      tx.textContent = p.label || p.id;
      var n = el('span', 'hq-pin__n', b);
      n.hidden = true;
      var dot = el('i', 'hq-pin__dot', b);
      dot.hidden = true;
      dot.setAttribute('aria-hidden', 'true');
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        goPin(p);
      });
      P.set(p.id, { def: p, node: b, n: n, dot: dot });
    });
    updatePins();
  }

  function goPin(p) {
    var t = p.target || {};
    if (t.floor && t.floor !== S.floor) setFloor(t.floor);
    if (t.focus) {
      select(t.focus);
      return;
    }
    if (t.view && opts.onTab) {
      try { opts.onTab(t.view); } catch (e) {}
    }
  }

  function updatePins() {
    P.forEach(function (pin) {
      var metric = pin.def.metric || '';
      var raw = S.pinCounts[metric];
      var n = typeof raw === 'number' ? raw : 0;
      pin.n.hidden = n <= 0;
      pin.n.textContent = n > 99 ? '99+' : String(n);
      pin.dot.hidden = n <= 0;
      pin.node.classList.toggle('is-alert', n > 0);
      pin.node.setAttribute('aria-label', (pin.def.label || pin.def.id) +
        (n > 0 ? ' · 대기 ' + n + '건' : ' · 대기 없음') + ' — 눌러서 이동');
      pin.node.title = (pin.def.label || pin.def.id) + (n > 0 ? ' · ' + n + '건' : ' · 대기 없음');
    });
  }

  /* ─────────────────── 역할 분신 (roster.json 18역할) ─────────────────── */
  function rosterRole(roleId) {
    var roster = S.roster;
    if (!roster || !Array.isArray(roster.accounts)) return null;
    for (var i = 0; i < roster.accounts.length; i++) {
      var rs = roster.accounts[i].roles || [];
      for (var j = 0; j < rs.length; j++) {
        if (rs[j] && rs[j].id === roleId) {
          return { role: rs[j], account: roster.accounts[i] };
        }
      }
    }
    return null;
  }

  function buildRoles() {
    if (!D.roles) return;
    D.roles.textContent = '';
    R.clear();
    ['3f', '2f', '1f'].forEach(function (f) {
      var L = S.layouts[f];
      if (!L) return;
      (L.roleSeats || []).forEach(function (rs) {
        var meta = rosterRole(rs.role);
        var parentId = rs.parent || (meta && meta.account && meta.account.id) || '';
        var node = document.createElement('button');
        node.type = 'button';
        node.className = 'hq-role';
        node.dataset.role = rs.role;
        node.dataset.floor = f;
        node.dataset.parent = parentId;
        node.style.left = pct(rs.x);
        node.style.top = pct(rs.y);
        node.style.setProperty('--h', String(rs.height || 0.11));
        D.roles.appendChild(node);
        var chip = el('span', 'hq-role__chip', node);
        var dot = el('i', 'hq-role__dot', chip);
        var chipText = el('b', '', chip);
        var tag = el('span', 'hq-role__tag', node);
        var tb = el('b', '', tag);
        var ti = el('i', '', tag);
        var img = el('img', 'hq-role__img', node);
        img.alt = ''; img.draggable = false; img.decoding = 'async';
        (function (parent, roleId) {
          node.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (parent) select(parent);
          });
          function on(on) {
            var rr = R.get(roleId);
            if (!rr) return;
            rr.hover = on;
            scheduleChips();
          }
          node.addEventListener('mouseenter', function () { on(true); });
          node.addEventListener('mouseleave', function () { on(false); });
          node.addEventListener('focus', function () { on(true); });
          node.addEventListener('blur', function () { on(false); });
        })(parentId, rs.role);
        R.set(rs.role, {
          id: rs.role, seat: rs, floor: f, parent: parentId,
          node: node, chip: chip, dot: dot, chipText: chipText,
          tag: tb, tagBox: tag, sub: ti, img: img, pose: '', text: '', state: '', hover: false
        });
      });
    });
    refreshRoles();
  }

  /**
   * 상위 계정의 "지금 하는 일"을 역할 단위로 나눈다.
   *  1) 업무보드의 진행 중 업무 + 서버 task_summary 를 후보 문장으로 쓴다(둘 다 실제 데이터).
   *  2) 그 문장에서 역할 낱말이 가장 앞에 나오는 역할 2개까지만 "「업무」" 로 집어 준다.
   *     (한 사람의 문장 하나가 3개 역할에 동시에 붙어 사무실이 글자로 덮이는 것을 막는다)
   *  3) 걸리는 업무가 없으면 역할별 대기·모니터링 문구를 쓴다.
   */
  function roleMatches(parent) {
    var pool = [];
    (S.tasks || []).forEach(function (t) {
      if (t && t.status === 'doing' && t.assigneeId === parent.id && t.title) pool.push(String(t.title));
    });
    if (parent.task) pool.push(String(parent.task));
    var cand = [];
    pool.forEach(function (text) {
      Object.keys(ROLE_KEYWORDS).forEach(function (rid) {
        if (rid.indexOf(parent.id + '.') !== 0) return;
        var keys = ROLE_KEYWORDS[rid] || [];
        for (var k = 0; k < keys.length; k++) {
          var i = keys[k] ? text.indexOf(keys[k]) : -1;
          if (i >= 0) { cand.push({ id: rid, idx: i, text: text }); return; }
        }
      });
    });
    cand.sort(function (a, b) { return a.idx - b.idx; });
    var out = {};
    var used = {};
    cand.forEach(function (c) {
      if (used[c.id] || Object.keys(out).length >= 2) return;
      used[c.id] = true;
      out[c.id] = c.text;
    });
    return out;
  }

  function roleActivity(r, parent, matches) {
    if (!parent || parent.status === 'offline' || parent.status === 'waiting') {
      return { text: '연결대기 · 일준비', state: 'waiting' };
    }
    var hit = matches && matches[r.id];
    if (hit) {
      var t = String(hit).replace(/\s+/g, ' ').trim();
      return { text: '「' + (t.length > 16 ? t.slice(0, 15) + '…' : t) + '」', state: 'working' };
    }
    if (parent.status === 'meeting') return { text: '회의 자료 준비 · 대기', state: 'meeting' };
    if (parent.status === 'idle' || parent.status === 'away') {
      return { text: '복귀 대기 · ' + roleTitle(r), state: 'rest' };
    }
    return { text: ROLE_STANDBY[r.id] || (roleTitle(r) + ' · 모니터링'), state: 'working' };
  }

  function roleTitle(r) {
    var meta = rosterRole(r.id);
    return (meta && meta.role && meta.role.title) || (r.seat && r.seat.role) || r.id;
  }

  function rolePose(agent, state) {
    if (state === 'rest') return 'rest/sofa-mug-01';
    if (state === 'waiting') return 'idle/stand-front-01';
    if (state === 'meeting') return 'idle/stand-tablet-01';
    return 'working/desk-01';
  }

  function refreshRoles() {
    var byId = {};
    (S.members || []).forEach(function (m) { byId[m.id] = m; });
    var matchCache = {};
    R.forEach(function (r) {
      var meta = rosterRole(r.id);
      var parent = byId[r.parent] || null;
      if (parent && !matchCache[parent.id]) matchCache[parent.id] = roleMatches(parent);
      var act = roleActivity(r, parent, parent ? matchCache[parent.id] : null);
      var title = (meta && meta.role && meta.role.title) || r.id;
      if (AGENTS[r.parent]) {
        var pose = rolePose(r.parent, act.state);
        if (r.pose !== pose) { r.pose = pose; r.img.src = spriteUrl(r.parent, pose); }
        r.img.hidden = false;
      } else {
        r.img.hidden = true;
      }
      r.node.dataset.state = act.state;
      r.state = act.state;
      r.node.dataset.parentStatus = parent ? parent.status : 'offline';
      r.node.classList.toggle('is-waiting', act.state === 'waiting');
      if (r.text !== act.text) {
        r.text = act.text;
        r.chipText.textContent = act.text;
        r.chip.classList.add('is-flash');
        (function (chip) { setTimeout(function () { chip.classList.remove('is-flash'); }, 1600); })(r.chip);
      }
      r.tag.textContent = title + (act.state === 'waiting' ? ' · 대기' : '');
      r.sub.textContent = (meta && meta.account && meta.account.name) || r.parent;
      r.chip.dataset.state = act.state;
      r.node.setAttribute('aria-label', title + ' · ' + act.text +
        ' · ' + ((meta && meta.account && meta.account.name) || r.parent) + '님의 역할 분신');
      r.node.title = title + ' · ' + act.text + '\n' +
        ((S.roster && S.roster.rules && S.roster.rules.kind) || '가상 역할은 상위 계정에 종속된 전문 역할입니다.');
      S.roleSig[r.id] = act.state + '|' + act.text;
    });
  }

  /** 현재 층의 역할 분신만 보인다. 사옥(전체 보기)에서는 각 층 밴드 안에 작게 배치한다. */
  function placeRoles(floorId) {
    var BAND = {
      '3f': { top: 0.115, h: 0.26 }, '2f': { top: 0.405, h: 0.26 }, '1f': { top: 0.695, h: 0.255 }
    };
    var BX = { left: 0.045, w: 0.93 };
    R.forEach(function (r) {
      var onFloor = r.floor === floorId;
      var onBuilding = floorId === 'building';
      if (onFloor) {
        r.node.hidden = false;
        r.node.classList.remove('is-building');
        r.node.style.left = pct(r.seat.x);
        r.node.style.top = pct(r.seat.y);
        r.node.style.setProperty('--h', String(r.seat.height || 0.11));
      } else if (onBuilding) {
        var b = BAND[r.floor];
        if (!b) { r.node.hidden = true; return; }
        r.node.hidden = false;
        r.node.classList.add('is-building');
        r.node.style.left = pct(BX.left + r.seat.x * BX.w);
        r.node.style.top = pct(b.top + r.seat.y * b.h);
        r.node.style.setProperty('--h', String((r.seat.height || 0.11) * 0.42));
      } else {
        r.node.hidden = true;
      }
    });
    scheduleChips();
  }

  /* ─────────────────── 상태 칩 (지금 하는 일 한 줄) ─────────────────── */
  function shortTask(text, max) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }
  function chipStateOf(m) {
    if (!m) return 'offline';
    if (m.status === 'offline' || m.status === 'waiting') return 'offline';
    if (m.status === 'approval') return 'approval';
    if (m.status === 'meeting') return 'meeting';
    if (m.status === 'idle' || m.status === 'away') return 'rest';
    return 'working';
  }
  function chipTextOf(m) {
    if (!m) return '—';
    if (m.status === 'offline' || m.status === 'waiting') return '업무 대기';
    var t = shortTask(m.task, 18);
    return t || (m.status === 'online' ? '접속중 · 업무 대기' : (STATUS_LABEL[m.status] || '대기'));
  }
  /** 모바일에서 칩을 먼저 보여 줄 '지금 바쁜 사람' — 지금 보고 있는 층에 있는 사람 우선. */
  function topWorkers() {
    var rank = { approval: 5, meeting: 4, busy: 3, online: 2, idle: 1, away: 1, waiting: 0, offline: 0 };
    var all = (S.members || []).slice();
    var here = all.filter(function (m) {
      if (S.floor === 'building') return true;
      var h = homeOf[m.id];
      return !h || h.floor === S.floor;
    });
    var pool = here.length ? here : all;
    return pool.sort(function (a, b) {
      return (rank[b.status] || 0) - (rank[a.status] || 0);
    }).slice(0, 1).map(function (m) { return m.id; });
  }

  /** 칩끼리·이름표와 겹치지 않게 정리 — 선택 · 진행 중 우선, 겹치는 낮은 우선순위는 술긴다. */
  function layoutChips() {
    if (!D.actors) return;
    var mobile = isMobile();
    var building = S.floor === 'building';
    var top = mobile ? topWorkers() : [];

    /* 이름표가 서로 겹치면 좌석 오프셋만으로는 부족하다(작은 화면에서 특히).
       낮은 쪽 이름표를 한 계단씩 위로 올려 계단식으로 정리한다(전환 없이 즉시 측정). */
    var pairs = [];
    A.forEach(function (a) {
      if (a.node.classList.contains('is-away')) return;
      var t = a.node.querySelector('.hq-actor__tag');
      if (t && t.offsetParent !== null && getComputedStyle(t).display !== 'none') pairs.push({ a: a, t: t });
    });
    function hitRect(a, b) {
      if (!a || !b) return false;
      var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return w > 1 && h > 1;
    }
    var hits = hitRect;
    function overlapPair() {
      var rs = pairs.map(function (pp) { return pp.t.getBoundingClientRect(); });
      for (var i = 0; i < pairs.length; i++) {
        for (var j = i + 1; j < pairs.length; j++) {
          var ra = rs[i], rb = rs[j];
          var ow = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          var oh = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ow > 1 && oh > 1) return { lower: ra.top >= rb.top ? pairs[i].a : pairs[j].a, oh: oh };
        }
      }
      return null;
    }
    var moved = false;
    for (var pass = 0; pass < 8; pass++) {
      var hitPair = overlapPair();
      if (!hitPair) break;
      var lower = hitPair.lower;
      var next = Math.min(0.24, (lower.extraLdy || 0) + 0.06);
      if (next === (lower.extraLdy || 0)) break;
      lower.extraLdy = next;
      lower.node.classList.add('no-tag-anim');
      var st0 = lower.cur.seatId ? seatOf(lower.cur.floor, lower.cur.seatId) : null;
      lower.node.style.setProperty('--ldy', String(next + ((st0 && st0.tagDy) || 0)));
      moved = true;
    }
    if (moved) {
      setTimeout(function () {
        A.forEach(function (a) { a.node.classList.remove('no-tag-anim'); });
      }, 40);
    }

    /* 1) 고정 라벨(이름표)을 먼저 확정한다 — 칩은 라벨을 피해 숨어야 한다. */
    var actorTagRects = [];
    var actorTagRect = {};
    pairs.forEach(function (pp) {
      var rc = pp.t.getBoundingClientRect();
      if (rc.width) { actorTagRects.push(rc); actorTagRect[pp.a.id] = rc; }
    });

    var roleTagRects = [];
    var roleTagRect = {};
    if (!mobile && !building) {
      var rtags = [];
      R.forEach(function (r) {
        if (r.floor !== S.floor || r.node.hidden || !r.tagBox) return;
        r.tagBox.hidden = false;
        rtags.push(r);
      });
      var measured = [];
      rtags.forEach(function (r) {
        measured.push({
          r: r, rect: r.tagBox.getBoundingClientRect(),
          pri: (S.selected === r.parent ? 30 : 0) + (r.state === 'waiting' ? 4 : 10)
        });
      });
      var blocked = actorTagRects.slice();
      measured.sort(function (a, b) { return b.pri - a.pri; });
      measured.forEach(function (it) {
        if (!it.rect || !it.rect.width) { it.r.tagBox.hidden = true; return; }
        var bad = false;
        for (var i = 0; i < blocked.length && !bad; i++) bad = hits(it.rect, blocked[i]);
        if (bad) it.r.tagBox.hidden = true;
        else { roleTagRects.push(it.rect); roleTagRect[it.r.id] = it.rect; blocked.push(it.rect); }
      });
    }

    /* 2) 상태 칩 — 라벨(이름표)과 다른 칩을 모두 피한다. */
    var list = [];
    A.forEach(function (a) {
      var m = a.member;
      if (!m) return;
      var seat = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
      var meetingSeat = seat && seat.kind === 'meeting';
      var away = a.node.classList.contains('is-away');
      var show = !building && !away;
      if (mobile) show = show && (S.selected === a.id || top.indexOf(a.id) >= 0);
      if (meetingSeat) show = show && S.selected === a.id;
      a.chip.hidden = !show;
      if (show) {
        var pri = (S.selected === a.id ? 100 : 0) + (m.status === 'approval' ? 40 : m.status === 'busy' ? 30 :
          m.status === 'meeting' ? 20 : m.status === 'online' ? 10 : 0);
        list.push({ node: a.chip, pri: pri, own: actorTagRect[a.id] });
      }
    });
    R.forEach(function (r) {
      var matched = r.state === 'working' && String(r.text || '').charAt(0) === '「';
      var show = !mobile && !building && r.floor === S.floor &&
        (r.hover || (S.selected && S.selected === r.parent) || matched);
      r.chip.hidden = !show;
      if (show) {
        list.push({
          node: r.chip, own: roleTagRect[r.id], hover: !!r.hover,
          pri: (S.selected && S.selected === r.parent ? 70 : 0) + (r.hover ? 30 : 0) + (matched ? 12 : 0)
        });
      }
    });
    if (!list.length) return;
    list.forEach(function (it) { it.rect = it.node.getBoundingClientRect(); });
    list.sort(function (x, y) { return y.pri - x.pri; });
    var obstacles = actorTagRects.concat(roleTagRects);
    var keep = [];
    list.forEach(function (it) {
      var r = it.rect;
      if (!r || !r.width) { it.node.hidden = true; return; }
      /* 마우스를 올린 역할의 1줄 칩은 다른 이름표와 겹치더라도 반드시 보여 준다(호버 피드백) */
      if (it.hover) { keep.unshift(r); return; }
      var bad = false;
      for (var i = 0; i < obstacles.length && !bad; i++) {
        if (it.own && obstacles[i] === it.own) continue;
        bad = hits(r, obstacles[i]);
      }
      for (var j = 0; j < keep.length && !bad; j++) bad = hits(r, keep[j]);
      if (bad) it.node.hidden = true;
      else keep.push(r);
    });
    /* 무대 밖으로 나간 칩은 앵커 쪽으로 붙여 잘리지 않게 한다(모바일 가장자리) */
    if (D.frame) {
      var fr = D.frame.getBoundingClientRect();
      list.forEach(function (it) {
        if (it.node.hidden || !it.rect || !it.rect.width) return;
        it.node.classList.toggle('is-edge-l', it.rect.left < fr.left + 2);
        it.node.classList.toggle('is-edge-r', it.rect.right > fr.right - 2);
      });
    }
  }

  function scheduleChips() {
    if (chipRaf) return;
    chipRaf = requestAnimationFrame(function () {
      chipRaf = 0;
      try { layoutChips(); } catch (e) {}
    });
  }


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
    /* v3 모션 엔진이 있으면 좌석 예약·상태 판정을 그쪽이 단일 소유한다(거짓 연출 금지 규칙 포함). */
    var M = motion();
    if (M) {
      try {
        var res = M.allocate(members, { layouts: S.layouts });
        if (res && res.alloc) return res.alloc;
      } catch (e) {
        if (window.console && console.warn) console.warn('[hq] motion allocate 실패 — 기본 배치로 대체', e);
      }
    }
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
    var chip = el('span', 'hq-actor__chip', node);
    var cdot = el('i', 'hq-actor__chipdot', chip);
    var ctext = el('b', '', chip);
    var pulse = el('span', 'hq-actor__pulse', node);
    pulse.hidden = true;
    /* 실제 업무 참조 배지 — task #id / 메시지 #id (근거가 있을 때만 값이 들어간다) */
    var badge = el('span', 'hq-actor__badge', node);
    badge.hidden = true;

    a = {
      id: id, node: node, img: img, bubble: bubble, bIcon: icon, bText: btext,
      tag: tb, role: ti, shadow: shadow, pulse: pulse, badge: badge,
      chip: chip, chipDot: cdot, chipText: ctext,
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
    /* Major-1 — 새 계획이 들어오면 복도 산책 라벨·잔여 경로를 먼저 지운다.
       ('산책 중 · 복도'가 책상에 앉은 직원 라벨로 굳는 원인) */
    a.motionLabel = '';
    a.motionState = '';
    a.path = null;
    a.node.classList.remove('is-walking');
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
    if (d.delay) a.queue.push({ type: 'pause', ms: d.delay });   // 같은 방 동시 진입 시차
    a.queue.push({ type: 'walk', seat: seat });
    a.queue.push({ type: 'sit', seat: seat, state: d.state === 'offline' ? 'offline' : d.state, pose: d.pose || '' });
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

  /** 목적 좌석까지의 경로 — v3 엔진이 있으면 복도·문 경유 경로를 받아 쓴다. */
  function buildWalkPath(a, seat) {
    if (!seat) return [{ x: a.pos.x, y: a.pos.y }];
    var M = motion();
    if (M && M.route) {
      try {
        var r = M.route(a.cur.floor, a.pos, seat, a.id);
        if (r && r.length) return r;
      } catch (e) { /* 아래 기본 경로로 대체 */ }
    }
    var L = S.layouts[a.cur.floor];
    var pts = seat.walkNode && nodeMap(L)[seat.walkNode] ? shortestPath(L, a.pos, seat.walkNode) : null;
    var arr = pts ? pts.slice() : [];
    arr.push({ x: seat.groundX, y: seat.groundY });
    arr.unshift({ x: a.pos.x, y: a.pos.y });
    return arr;
  }

  /** 경로를 따라 한 프레임 이동한다. 다 걷으면 true. */
  function advanceWalking(a, dt) {
    var ar = aspectOf(a.cur.floor);
    if (motionOff) {
      /* 모션 일시정지/감속 모드 — 애니메이션 없이 목적지로 즉시 이동한다(위치는 정확히 유지). */
      var last = a.path.length ? a.path[a.path.length - 1] : null;
      if (last) setPos(a, last.x, last.y);
      a.path = [];
      return true;
    }
    var M = motion();
    var factor = 1;
    var head = a.path.length ? a.path[0] : null;
    var dir = head ? { x: head.x - a.pos.x, y: head.y - a.pos.y } : null;
    if (M && M.pace && walkers.length > 1) {
      try { factor = M.pace(a.id, a.pos, walkers, dir); } catch (e) { factor = 1; }
    }
    var step = WALK_SPEED * dt * factor;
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
      var vertical = Math.abs(vy) > Math.abs(vx) * 0.85 && vy < 0;
      if (M && M.walkPose) {
        /* 교차 프레임(-01↔-02) 시도 — 없는 프레임이면 -01 로 안전 폴백한다 */
        setPose(a, M.walkPose(a.id, { vx: vx, vy: vy }));
      } else {
        setPose(a, vertical ? 'walk/walk-back-01' : 'walk/walk-side-01');
      }
      setFlip(a, !vertical && vx < 0);
      a.node.classList.add('is-walking');
    }
    return !a.path.length;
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
      if (!a.path) {
        a.path = buildWalkPath(a, job.seat);
        a.cur.state = stateName(a.target || { state: 'working' });
      }
      if (advanceWalking(a, dt)) {
        a.node.classList.remove('is-walking');
        q.shift();
        if (q.length && q[0].type === 'sit') {
          q[0].from = { x: a.pos.x, y: a.pos.y };
          q[0].left = SIT_MS;
        }
      }
      return;
    }

    /* 복도 산책·자유 이동 — 좌석과 무관한 경로. 업무가 아니며 라벨로 구분한다. */
    if (job.type === 'route') {
      if (!a.path) a.path = job.pts.slice();
      if (advanceWalking(a, dt)) {
        a.node.classList.remove('is-walking');
        q.shift();
        if (!q.length) {
          a.motionLabel = '';
          a.motionState = '';
          if (a.desired) { a.target = null; plan(a, a.desired); }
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
      setPose(a, job.pose || seatPose(a.id, st, job.state));
      a.node.dataset.seatState = job.state;
      if (job.left <= 0) {
        setPos(a, st.anchorX, st.anchorY);
        a.cur = { floor: a.target.floor, seatId: st.id, state: job.state };
        a.seated = true;
        a.node.dataset.state = job.state;
        /* 착석 즉시 좌석별 이름표 위치를 적용한다(폴링을 기다리지 않는다) */
        if (st.height) a.node.style.setProperty('--h', st.height);
        a.node.style.setProperty('--ldx', (st.tagDx || 0) + '%');
        a.node.style.setProperty('--ldy', String((st.tagDy || 0) + (a.extraLdy || 0)));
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
    walkers = [];
    A.forEach(function (a) {
      if (a.queue.length && a.pos) walkers.push({ id: a.id, pos: a.pos, floor: a.cur.floor });
    });
    var MP = motion();
    A.forEach(function (a) {
      if (a.queue.length) stepActor(a, dt);
      /* 착석 후 반복 포즈 — 타이핑/읽기/검수/회의/커피 프레임을 상태에 맞춰 교차한다.
         좌표(발·좌석 앵커)는 건드리지 않고 이미지 프레임만 바꾼다. */
      if (MP && MP.seatedPose && !motionOff && !a.queue.length && a.pos && (ts - (a.poseAt || 0) >= 320)) {
        a.poseAt = ts;
        var sp = '';
        try { sp = MP.seatedPose(a.id, Date.now()); } catch (e) { sp = ''; }
        if (sp) setPose(a, sp);
      }
      if (a.pulseTimer > 0) {
        a.pulseTimer -= dt * 1000;
        if (a.pulseTimer <= 0) a.pulse.hidden = true;
      }
    });
  }

  /* ─────────────────────── 상태 → DOM (diff) ─────────────────────── */
  var STATUS_LABEL = {
    online: '온라인', busy: '업무 중', approval: '승인 대기', meeting: '회의 중',
    idle: '휴식 중', waiting: '합류 대기', away: '자리 비움', offline: '업무 대기'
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
        if (a.pos && a.motionLabel) {
          /* 복도 산책 중 — 좌석 계획으로 끊지 않는다. 새 업무 계획이 오면 motion-v3 가 먼저 취소한다. */
        } else if (a.pos && (a.cur.floor !== d.floor || a.cur.seatId !== d.seatId || a.cur.state !== d.state)) {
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
        a.node.style.setProperty('--ldy', String(((seatNow && seatNow.tagDy) || 0) + (a.extraLdy || 0)));
        a.node.dataset.seatKind = seatNow ? (seatNow.kind || '') : '';
        a.node.dataset.seat = (a.cur.floor || '') + ':' + (a.cur.seatId || '');
        slideLayer(a, !!(seatNow && seatNow.front));
        a.node.dataset.state = a.cur.state;
      }

      var label = STATUS_LABEL[m.status] || '—';
      var icon = STATUS_ICON[m.status] || '';
      a.node.dataset.status = m.status || 'offline';
      /* v3 모션 상태 — 오프라인/후보/대기와 실제 업무를 DOM에서도 구분한다 */
      var M3 = motion();
      if (M3) {
        var v3 = d.v3 || {};
        a.node.dataset.v3 = v3.state || '';
        a.node.dataset.substate = v3.substate || '';
        var badgeText = v3.badge || '';
        a.badge.hidden = !badgeText;
        if (badgeText) a.badge.textContent = badgeText;
        a.node.classList.toggle('is-v3-walk', v3.state === 'walking');
        a.node.classList.toggle('is-v3-candidate', v3.state === 'candidate');
        /* Major-1 — 계획이 이미 산책이 아니면 산책 라벨을 남겨 두지 않는다 */
        if (a.motionLabel && v3.state !== 'walking') { a.motionLabel = ''; a.motionState = ''; }
      }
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

      /* ── 상태 칩: 지금 하는 일 한 줄 + 상태 색 점 ── */
      var cs = chipStateOf(m);
      var ct = chipTextOf(m);
      var MC = motion();
      if (MC) {
        var mv = MC.chipOf(m.id, a);
        if (mv) { cs = mv.state; ct = mv.text; }
        if (a.motionLabel) { cs = a.motionState || 'walk'; ct = a.motionLabel; }
      }
      a.chip.dataset.state = cs;
      if (a.chipText.textContent !== ct) a.chipText.textContent = ct;
      a.chip.hidden = true;                 // 표시 여부는 layoutChips 가 겹침을 보고 정한다

      /* ── 폴링 변화 감지 → 포즈·칩·말풍선을 그 자리에서 바꿉니다(새로고침 없음) ── */
      var sig = String(m.status || '') + '|' + String(m.task || '');
      var prevSig = S.memberSig[m.id];
      if (prevSig && prevSig !== sig) {
        var parts = prevSig.split('|');
        var changed = parts[0] !== String(m.status || '') ? '상태' : '업무';
        a.chip.classList.add('is-flash');
        (function (chip) { setTimeout(function () { chip.classList.remove('is-flash'); }, 2000); })(a.chip);
        event(m.id, 'task');
        if (!isMobile() && !building && m.status !== 'offline') {
          a.bubble.hidden = false;
          a.bIcon.textContent = '↻';
          a.bText.textContent = changed === '업무' ? shortTask(m.task || '업무 변경', 30) : (STATUS_LABEL[m.status] || '상태 변경');
          clearTimeout(a.liveTimer);
          a.liveTimer = setTimeout(function () {
            if (S.selected !== m.id) a.bubble.hidden = true;
            renderDetail();
          }, 4500);
        }
      }
      S.memberSig[m.id] = sig;
    });

    Array.from(A.keys()).forEach(function (id) {
      if (present[id]) return;
      A.get(id).node.remove();
      A.delete(id);
    });

    if (building) updateBuildingCards(alloc);
    updateStrip();
    updateMeetingFocus();
    refreshRoles();
    scheduleChips();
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

  function sync(members, tasks) {
    S.members = members || [];
    if (tasks) S.tasks = tasks;
    /* Blocker-1 — 서버/로컬 상태를 30초 폴링 없이 모션 엔진에 즉시 넘긴다.
       첫 화면 로드 직후 doing 직원이 '업무 중'으로 배정되고, done 전환도 바로 풀린다. */
    var M = motion();
    if (M && M.onSync) {
      try { M.onSync(S.members, S.tasks); } catch (e) { /* 모션 미준비 시 폴링이 보완 */ }
    }
    if (!S.ready) return;
    syncActors();
  }

  /** 화면이 실제 데이터로 퀵 핀 카운트를 갱신한다(결재 대기·진행 업무·회의 인원·안 읽은 보고). */
  function setPinCounts(counts) {
    S.pinCounts = counts || {};
    if (S.ready) updatePins();
  }

  /** 모바일 하단 실시간 활동 스트립 — 최신 활동 몇 건을 그대로 보여 준다. */
  function feed(items) {
    if (!D.livefeed) return;
    var list = (items || []).slice(0, 3);
    D.livefeed.innerHTML = list.length ? list.map(function (a) {
      return '<span class="hq-livefeed__i"><i data-kind="' + esc(a.kind || 'system') + '"></i>' +
        '<b>' + esc(a.text || '') + '</b><time>' + esc(relTime(a.at)) + '</time></span>';
    }).join('') : '<span class="hq-livefeed__i"><i data-kind="system"></i><b>활동 기록을 기다리는 중입니다</b></span>';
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
    /* 편제(역할 분신)는 레이아웃과 별도로 읽는다 — 실패해도 장면은 그대로 뜨게 한다 */
    var rosterLoad = fetch('assets/org/roster.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('roster ' + r.status); return r.json(); })
      .then(function (doc) { S.roster = doc; })
      .catch(function () { S.roster = null; });
    return Promise.all(loads.concat([rosterLoad])).then(function () {
      S.ready = true;
      indexLayouts();
      if (window.HQMotion && HQMotion.setLayouts) {
        try { HQMotion.setLayouts(S.layouts); } catch (e) {}
      }
      buildRoles();
      applyLayout(S.floor);
      applyMood();
      if (S.members.length) syncActors();
      D.stage.addEventListener('click', function (ev) {
        if (ev.target.closest('.hq-actor') || ev.target.closest('.hq-bandcard') || ev.target.closest('.hq-pin') || ev.target.closest('.hq-role')) return;
        select(null);
      });
      window.addEventListener('resize', function () { fit(); scheduleChips(); });
      if (window.ResizeObserver) {
        try { new ResizeObserver(function () { fit(); scheduleChips(); }).observe(D.stage); } catch (e) {}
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
    setPinCounts: setPinCounts,
    feed: feed,
    pins: function () {
      var out = [];
      P.forEach(function (p) { out.push({ id: p.def.id, metric: p.def.metric, count: S.pinCounts[p.def.metric] || 0 }); });
      return out;
    },
    roles: function () {
      var out = [];
      R.forEach(function (r) {
        out.push({ id: r.id, floor: r.floor, parent: r.parent, state: r.state, text: r.text, visible: !r.node.hidden });
      });
      return out;
    },
    getFloor: function () { return S.floor; },
    getMood: function () { return S.effectiveMood; },
    setMeetFocus: function (v) { S.meetFocusUser = v; updateMeetingFocus(); },
    /** 현재 액터의 위치·상태 — v3 모션 엔진이 산책 대상을 고를 때 쓴다(읽기 전용). */
    actors: function () {
      var out = [];
      A.forEach(function (a) {
        out.push({
          id: a.id, floor: a.cur.floor, seatId: a.cur.seatId, state: a.cur.state,
          pos: a.pos ? { x: a.pos.x, y: a.pos.y } : null,
          moving: a.queue.length > 0, at: a.atFloor || null,
          motionLabel: a.motionLabel || '', motionState: a.motionState || ''
        });
      });
      return out;
    },
    /** Major-2 — 산책·이동을 즉시 취소한다(후보/오프라인 전환 시). 좌석 재배치는 다음 동기화가 맡는다. */
    cancelMove: function (id) {
      var a = A.get(String(id));
      if (!a) return false;
      var had = a.queue.length > 0 || !!a.motionLabel || !!a.path;
      a.queue = [];
      a.path = null;
      a.motionLabel = '';
      a.motionState = '';
      a.seated = false;
      a.node.classList.remove('is-walking');
      /* 자리에서 일어난 상태로 본다 — 다음 계획이 현재 위치에서 좌석까지 다시 걷게 한다 */
      if (a.cur && a.cur.seatId) a.cur = { floor: a.cur.floor, seatId: null, state: a.cur.state };
      return had;
    },
    /** 복도 산책 등 좌석 밖 이동을 큐에 넣는다. 이미 이동 중이면 false. */
    patrol: function (id, pts, opt) {
      var a = A.get(String(id));
      if (!a || !pts || pts.length < 2) return false;
      if (a.queue.length || motionOff) return false;
      opt = opt || {};
      a.motionLabel = opt.label || '산책 중';
      a.motionState = opt.state || 'walk';
      a.path = null;
      a.seated = false;
      a.queue = [{ type: 'route', pts: pts.slice() }];
      a.node.classList.add('is-walking');
      /* 첫 프레임 전에도 걷는 자세로 — 앉은 포즈에 '산책 중' 라벨이 붙지 않게 */
      var M = motion();
      setPose(a, (M && M.walkPose) ? M.walkPose(a.id, { vx: pts[0].x - a.pos.x, vy: pts[0].y - a.pos.y }) : 'walk/walk-side-01');
      /* 폴링을 기다리지 않고 칩을 바로 바꾼다 — 산책이 업무로 보이면 안 된다 */
      a.chip.dataset.state = a.motionState;
      if (a.chipText.textContent !== a.motionLabel) a.chipText.textContent = a.motionLabel;
      a.chip.hidden = false;
      return true;
    },
    /** 접근성: 모션 일시정지/재개. 꺼져 있으면 애니메이션 없이 즉시 위치만 반영한다. */
    setMotionEnabled: function (on) {
      motionOff = !on;
      if (D.root) D.root.classList.toggle('is-motion-off', motionOff);
      if (motionOff) {
        A.forEach(function (a) {
          a.motionLabel = '';
          a.motionState = '';
          if (a.queue.length) { a.path = a.path ? [a.path[a.path.length - 1]] : []; }
          a.node.classList.remove('is-walking');
        });
      }
      return !motionOff;
    },
    motionEnabled: function () { return !motionOff; },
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
