/*!
 * HQ Plush Office v3 — assets/plush-v3 카탈로그 어댑터와 가구·프레임 합성
 *
 * 역할 범위(단일 소유자: 아트 자산 해석)
 *  · V3.0 봉제인형풍 PNG 후보(ZIP 03)를 WebP로 변환한 런타임 카탈로그를 읽는다.
 *  · 기존 엔진의 포즈 키(`idle/stand-front-01` 등)를 새 프레임 시퀀스로 옮긴다(어댑터).
 *  · 프레임 시퀀스(걷기 6, 타이핑 4, 휴식 4 …)의 시간별 프레임 선택을 담당한다.
 *  · 가구 인스턴스를 L2 스트림 규칙(whole 또는 back→actor→front)대로 DOM에 만든다.
 *
 * 하지 않는 일
 *  · 상태 결정(무엇이 업무인가)은 js/hq-engine.js·js/motion-v3.js 가 소유한다. 여기서는
 *    "어떤 그림을 어떤 순서로 그리는가"만 정한다.
 *  · 없는 아트를 만들어 내지 않는다. 후보에 없으면 폴백 프레임을 쓰고 그 사실을 catalogue
 *    조회 결과(resolved.fallback=true)로 남긴다. Claude는 이번 패키지에 없어 기존 원화를 쓴다.
 */
(function (root) {
  'use strict';

  var BASE = 'assets/plush-v3/';
  var VERSION = '3.1.0';

  /* 기존 엔진 포즈 키 → 카탈로그 시퀀스 키 */
  var POSE_MAP = {
    'idle/stand-front-01': 'idle/front',
    'idle/stand-front-02': 'idle/three-quarter',
    'idle/stand-tablet-01': 'work/read',
    'idle/stand-back-01': 'idle/back',
    'working/desk-01': 'work/type',
    'working/present-01': 'work/present',
    'working/review-01': 'work/review',
    'working/handoff-01': 'work/handoff',
    'rest/sofa-01': 'rest/sofa',
    'rest/sofa-mug-01': 'rest/drink',
    'rest/sofa-stretch-01': 'rest/talk',
    'rest/stretch-01': 'rest/talk',
    'rest/cheer-01': 'rest/talk',
    'rest/clap-01': 'rest/talk',
    'rest/chair-01': 'rest/chair',
    'walk/walk-side-01': 'walk/right',
    'walk/walk-right-01': 'walk/right',
    'walk/walk-back-01': 'walk/back',
    'walk/walk-front-01': 'walk/front',
    'walk/walk-left-01': 'walk/left',
    'transition/sit-down-01': 'transition/sit-down',
    'transition/stand-up-01': 'transition/stand-up'
  };

  /* 같은 그림을 두 번 그리지 않으려는 폴백 사슬 — 이번 ZIP의 53개 미제작 프레임을 메운다.
     휴식 자세는 '같은 자리·다른 자세' 순서다. 소파(rest/sofa)가 없으면 소파에서 몸을 돌리는
     rest/talk 이 1순위, 1인 의자 실루엣 rest/chair 는 마지막이다(그 반대도 같다).
     V3.1 P0: notion 소파 14석·gemini 회의 11석의 오매핑을 이 순서로 해소한다. */
  var FALLBACK = {
    'rest/sofa': ['rest/talk', 'rest/drink', 'rest/chair'],
    'rest/talk': ['rest/sofa', 'rest/drink', 'rest/chair'],
    'rest/chair': ['rest/sofa', 'rest/drink'],
    'rest/drink': ['rest/chair', 'rest/sofa'],
    'work/read': ['work/review', 'work/type', 'idle/three-quarter'],
    'work/review': ['work/read', 'work/type'],
    'work/handoff': ['work/present', 'work/read'],
    'work/present': ['work/handoff', 'work/read'],
    'work/type': ['work/sit', 'work/read'],
    'work/sit': ['work/type'],
    'walk/left': ['walk/right'],
    'walk/front': ['walk/back', 'walk/right'],
    'idle/back': ['idle/three-quarter', 'idle/front'],
    'idle/blink': ['idle/front'],
    'transition/sit-down': ['work/sit'],
    'transition/stand-up': ['idle/front']
  };

  /* 카탈로그에 없는 계정(Claude — 이번 ZIP 미포함)은 기존 main 원화를 그대로 쓴다.
     플뤄시 포즈 키를 기존 엔진 포즈 키로 되돌리는 표. main의 13개 원화에 있는 키만 쓴다. */
  var LEGACY_OF = {
    'idle/front': 'idle/stand-front-01',
    'idle/three-quarter': 'idle/stand-front-02',
    'idle/back': 'idle/stand-front-02',
    'idle/blink': 'idle/stand-front-01',
    'work/read': 'idle/stand-tablet-01',
    'work/type': 'working/desk-01',
    'work/sit': 'working/desk-01',
    'work/present': 'working/present-01',
    'work/review': 'working/desk-01',
    'work/handoff': 'working/present-01',
    'rest/sofa': 'rest/sofa-01',
    'rest/drink': 'rest/sofa-mug-01',
    'rest/talk': 'rest/sofa-stretch-01',
    'rest/chair': 'rest/sofa-01',
    'walk/right': 'walk/walk-side-01',
    'walk/left': 'walk/walk-side-01',
    'walk/back': 'walk/walk-back-01',
    'walk/front': 'walk/walk-back-01',
    'transition/sit-down': 'working/desk-01',
    'transition/stand-up': 'idle/stand-front-01'
  };

  /* 포즈 그룹별 재생 속도(ms/프레임)와 반복 규칙 */
  var PLAY = {
    'walk': { fps: 9, loop: true },
    'work': { fps: 4, loop: true },
    'rest': { fps: 2, loop: true },
    'idle': { fps: 1.6, loop: true },
    'transition': { fps: 7, loop: false }
  };
  /* 업무 자세 중 손이 실제로 움직이는 동작 — 저모션에서는 첫 프레임으로 고정한다 */
  var WORK_MOTION = { 'work/type': 1, 'work/read': 1, 'work/review': 1, 'work/handoff': 1, 'work/present': 1, 'work/sit': 1 };
  /* 루프 이음매가 큰 시퀀스는 4→1 로 튀지 않게 왕복(1-2-3-4-3-2)으로 재생한다.
     근거: 인계 보고서 §7-3 시퀀스 첫↔끝 프레임 차 — gemini work/type 31.5(매 프레임 재생 중).
     gemini-lite work/sit(29.4)는 미등록 후보 계정이라 카탈로그에 없다(원칙: 후보 활성화 금지). */
  var PINGPONG = { gemini: { 'work/type': 1 }, 'gemini-lite': { 'work/sit': 1 } };
  /* 상태 칩 배경 아이콘(namespace ui/state 9종) — 칩 상태 이름 → UI 자산 이름 */
  var UI_STATE_OF = {
    working: 'working', meeting: 'meeting', rest: 'rest', idle: 'idle', offline: 'offline',
    approval: 'review', review: 'review', reporting: 'review',
    assigned: 'assigned', blocked: 'blocked', done: 'done'
  };

  var C = {
    catalogue: null,
    ready: false,
    mode: 'auto',            // auto | low | off  (저모션 · 모션 끄기)
    scale: 0.16,             // 캐릭터 캔버스 높이 = 무대 높이의 16%
    foot: 32 / 512           // 원본 앵커 (256,480): 캔버스 아래 32px가 남는다
  };

  function url(rel) { return BASE + rel; }

  function load(base) {
    if (C.ready) return Promise.resolve(C.catalogue);
    var at = base || BASE;
    return fetch(at + 'catalogue.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('catalogue ' + r.status); return r.json(); })
      .then(function (doc) {
        C.catalogue = doc;
        C.ready = true;
        return doc;
      });
  }

  function setMode(mode) {
    C.mode = (mode === 'low' || mode === 'off') ? mode : 'auto';
    return C.mode;
  }
  function mode() { return C.mode; }
  function reduced() {
    try {
      var mm = root && root.matchMedia;
      return !!(mm && mm.call(root, '(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }
  /** 실제 재생 여부 — 모션 끄기/저모션/OS 설정을 한 곳에서 판단한다 */
  function motionLevel() {
    if (C.mode === 'off') return 'off';
    if (C.mode === 'low' || reduced()) return 'low';
    return 'full';
  }

  function agentPoses(agent) {
    var c = C.catalogue;
    if (!c) return null;
    return (c.characters && c.characters[agent]) || null;
  }

  /**
   * 포즈 첫 프레임의 알파 상단 여백(캔버스 높이 대비).
   *  캐릭터 아트는 위쪽에 투명 여백이 있어(약 17%) 이름표·말풍선이 머리 위로 떠 보인다.
   *  엔진이 이 값을 --tpad 로 받아 이름표를 머리 높이까지 내린다.
   */
  function contentTop(agent, key) {
    var ch = agentPoses(agent);
    if (!ch || !ch.content_top) return 0;
    var k = POSE_MAP[key] || key;
    var v = ch.content_top[k];
    return typeof v === 'number' ? v : 0;
  }

  /** 가구별 착석 접점(catalogue.seated_contact) — 좌석 배율·들어올림의 단일 출처 */
  function seatedContact(asset) {
    var c = C.catalogue;
    var t = (c && c.seated_contact) || {};
    return t[asset] || t['default'] || { scale: 0.88, lift: 0 };
  }

  /* ───────────────── 상태 분류 (업무 / 비업무) ─────────────────
     v3/office-motion 의 규칙을 그대로 따른다: 근거가 있는 업무 상태만 isWork=true,
     휴식·산책·대기·오프라인은 업무 통계에 넣지 않는다. */
  var WORK_STATES = { working: 1, reviewing: 1, meeting: 1, handoff: 1 };
  var STATE_LABEL = {
    working: '업무 중', reviewing: '검수 중', meeting: '회의 중', handoff: '자료 인계',
    resting: '휴식 중', walking: '산책 중', standby: '업무 대기', assigned: '배정 대기',
    blocked: '차단됨', candidate: '모델 후보 · 미검증', offline: '오프라인'
  };
  /** 엔진 좌석 상태(working/meeting/rest/idle/offline) → v3 상태 이름 */
  var ENGINE_TO_STATE = {
    working: 'working', meeting: 'meeting', rest: 'resting', idle: 'standby', offline: 'offline'
  };
  function isWork(state) { return WORK_STATES[state] === 1; }
  function stateLabel(state) { return STATE_LABEL[state] || ''; }
  function stateFromSeat(seatState, moving) {
    if (moving) return 'walking';
    return ENGINE_TO_STATE[seatState] || 'standby';
  }

  /**
   * 엔진 포즈 키 → { seq, key, fallback, group } */
  function resolve(agent, poseKey) {
    var ch = agentPoses(agent);
    if (!ch) return null;                       // Claude 등 카탈로그에 없는 계정 → 기존 원화
    var key = POSE_MAP[poseKey] || poseKey;
    var tried = [key].concat(FALLBACK[key] || []);
    for (var i = 0; i < tried.length; i++) {
      var seq = ch.poses && ch.poses[tried[i]];
      if (seq && seq.length) {
        return {
          agent: agent, key: tried[i], group: tried[i].split('/')[0],
          seq: seq.map(url), fallback: i > 0, requested: key
        };
      }
    }
    var idle = ch.poses && ch.poses['idle/front'];
    if (!idle || !idle.length) return null;
    return { agent: agent, key: 'idle/front', group: 'idle', seq: idle.map(url), fallback: true, requested: key };
  }

  /** 정지 포즈 URL (애니메이션 없이 한 장) */
  function sprite(agent, poseKey, frameIndex) {
    var r = resolve(agent, poseKey);
    if (!r) return null;
    var seq = r.seq || [];
    var i = Math.max(0, Math.min(seq.length - 1, frameIndex || 0));
    return { url: seq[i], count: seq.length, fallback: r.fallback, group: r.group, key: r.key };
  }

  /** 상태 + 시간 → 프레임 인덱스. 저모션/끄기에서는 항상 0번(대표 프레임). */
  function frameIndex(resolved, elapsedMs) {
    if (!resolved) return 0;
    var n = (resolved.seq || []).length;
    if (n <= 1) return 0;
    var lvl = motionLevel();
    if (lvl !== 'full') return 0;
    var play = PLAY[resolved.group] || { fps: 3, loop: true };
    var i = Math.floor((elapsedMs || 0) / (1000 / play.fps));
    if (i < 0) i = 0;
    if (!play.loop) return i > n - 1 ? n - 1 : i;      // 전환 4프레임은 마지막에서 멈춘다
    if (PINGPONG[resolved.agent] && PINGPONG[resolved.agent][resolved.key]) {
      var cyc = n * 2 - 2;                              // 1-2-3-4-3-2 왕복
      var k = i % cyc;
      return k >= n ? cyc - k : k;
    }
    return i % n;
  }
  /** 전환 시퀀스 재생 시간(ms) — 프레임 수 / fps */
  function transitionMs(resolved, fallbackMs) {
    var n = resolved && resolved.seq ? resolved.seq.length : 0;
    var play = PLAY.transition;
    if (!n) return fallbackMs == null ? 570 : fallbackMs;
    return Math.round((n / play.fps) * 1000);
  }

  /** 플뤄시 포즈 키 → 기존 main 원화 포즈 키 (카탈로그에 없는 계정용) */
  function legacyPose(poseKey) {
    if (LEGACY_OF[poseKey]) return LEGACY_OF[poseKey];
    var g = String(poseKey || '').split('/')[0];
    if (g === 'work') return 'working/desk-01';
    if (g === 'rest') return 'rest/sofa-01';
    if (g === 'walk') return 'walk/walk-side-01';
    return 'idle/stand-front-01';
  }

  function playConfig(resolved) {
    if (!resolved) return { fps: 0, loop: false };
    if (motionLevel() !== 'full') return { fps: 0, loop: false };
    var p = PLAY[resolved.group] || { fps: 3, loop: true };
    if (resolved.group === 'work' && !WORK_MOTION[resolved.key]) return { fps: 0, loop: false };
    return p;
  }

  /* ───────────────── 가구·L2 스트림 ───────────────── */

  function furn(asset, direction) {
    var c = C.catalogue;
    var f = c && c.furniture && c.furniture[asset];
    if (!f) return null;
    var dir = direction || '000';
    var v = f.variants[dir];
    var alias = false;
    /* 계약(layout_contract.furniture_direction_aliases): 090이 '미제작(missing)'으로 등록된
       가구는 000 파일을 공유한다. 존재하는 빈 껍데기(missing:true)를 그대로 쓰면 가구가 사라진다. */
    if ((!v || v.missing === true) && f.variants['000']) {
      if (dir !== '000') alias = true;
      v = f.variants['000'];
    }
    if (!v) return null;
    return {
      asset: asset, direction: (alias ? '000' : dir), requested: dir, alias: alias,
      whole: v.whole ? url(v.whole) : null,
      back: v.back ? url(v.back) : null,
      front: v.front ? url(v.front) : null,
      missing: !!v.missing
    };
  }
  function uiState(name) {
    var c = C.catalogue;
    var p = c && c.ui && c.ui.state && c.ui.state[name];
    return p ? url(p) : null;
  }
  /** 칩 상태 이름(working·approval …) → ui/state 자산 URL */
  function uiStateFor(chipState) {
    var name = UI_STATE_OF[chipState];
    if (!name) return null;
    var p = uiState(name);
    return p ? { name: name, url: p } : null;
  }

  /**
   * 깊이 정렬 키 — groundY(0~1)를 10단위 격자로 옮긴다.
   * 한 가구 안에서 back(+0) → 착석 캐릭터(+1) → front(+2) 순서가 유지되도록 10칸을 비워 둔다.
   */
  var DEPTH_STEP = 10;
  function zFor(groundY, bias) {
    return Math.round((groundY || 0) * 10000) * DEPTH_STEP + (bias || 0);
  }

  /**
   * L2 객체 스트림을 만든다. 가구 1개 = whole 파트 1장, 또는 back→front 2장.
   * 좌석이 붙은 가구는 좌석이 채워졌을 때 back(뒤)과 front(앞) 사이에 캐릭터가 들어간다.
   * 같은 instanceId를 두 번 그리지 않는다(테스트가 이 불변식을 검사한다).
   */
  function buildStream(layout) {
    var out = [];
    var seen = {};
    ((layout && layout.objects) || []).forEach(function (o, idx) {
      if (seen[o.id]) return;
      seen[o.id] = 1;
      var art = furn(o.asset, o.direction || '000');
      /* V3.1: 가구 z 는 groundY 격자 그대로 쓴다. 예전에는 idx%3 를 더했는데,
         착석 캐릭터(좌석 z = 가구 z + 1)보다 등받이(back)가 위로 올라가 소파·의자
         뒤에 선 것처럼 보였다(1F 라운지 소파 실화면 확인). back(+0) → 캐릭터(+1) → front(+2)
         순서를 가구 인스턴스마다 고정한다. 같은 groundY 가구는 DOM 순서로 판단한다. */
      var z = zFor(o.groundY);
      if (!art || art.missing) {
        out.push({ id: o.id, kind: 'missing', asset: o.asset, direction: o.direction || '000', z: z });
        return;
      }
      if (o.mode === 'split' && art.back && art.front) {
        out.push({ id: o.id, kind: 'furniture', part: 'back', src: art.back, z: z, x: o.x, y: o.groundY, h: o.height });
        out.push({ id: o.id, kind: 'furniture', part: 'front', src: art.front, z: z + 2, x: o.x, y: o.groundY, h: o.height });
      } else {
        out.push({ id: o.id, kind: 'furniture', part: 'whole', src: art.whole, z: z, x: o.x, y: o.groundY, h: o.height });
        if (art.back || art.front) {
          out.push({ id: o.id, kind: 'notice', reason: 'split art exists but whole mode chosen',
                     z: z, mode: o.mode || 'whole' });
        }
      }
    });
    return out;
  }

  /** 좌석이 occupied 일 때 캐릭터가 들어갈 z — split 가구의 back 과 front 사이.
   *  behind 좌석(리셉션 카운터 뒤)은 가구보다 뒤에 그린다. */
  function seatZ(layout, seatId) {
    var o = null, hit = null;
    ((layout && layout.objects) || []).forEach(function (ob) {
      if (o) return;
      var seats = ob.seats || [];
      for (var i = 0; i < seats.length; i++) {
        if (seats[i].id === seatId) { o = ob; hit = seats[i]; return; }
      }
    });
    if (!o) return null;
    if (hit && hit.behind) return zFor(o.groundY) - 1;
    return zFor(o.groundY) + 1;
  }

  root.HQPlushOffice = {
    VERSION: VERSION,
    POSE_MAP: POSE_MAP,
    FALLBACK: FALLBACK,
    load: load,
    ready: function () { return C.ready; },
    catalogue: function () { return C.catalogue; },
    resolve: resolve,
    legacyPose: legacyPose,
    contentTop: contentTop,
    seatedContact: seatedContact,
    isWork: isWork,
    stateLabel: stateLabel,
    stateFromSeat: stateFromSeat,
    WORK_STATES: WORK_STATES,
    sprite: sprite,
    frameIndex: frameIndex,
    transitionMs: transitionMs,
    playConfig: playConfig,
    furniture: furn,
    uiState: uiState,
    uiStateFor: uiStateFor,
    UI_STATE_OF: UI_STATE_OF,
    PINGPONG: PINGPONG,
    buildStream: buildStream,
    seatZ: seatZ,
    zFor: zFor,
    setMode: setMode,
    mode: mode,
    motionLevel: motionLevel,
    scale: function (v) { if (typeof v === 'number') C.scale = v; return C.scale; },
    foot: function () { return C.foot; }
  };
})(typeof window !== 'undefined' ? window : this);
