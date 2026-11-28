/*!
 * Pickle HQ · app.js
 * 한 층짜리 대기업 본사 오피스 컨셉 합동 비서실 — UI / 상태 / 상호작용
 *  · 캐릭터는 좌석(seat) 슬롯으로 이동한다: 자기 파티션 책상 / 회의실 좌석 / 라운지 소파·바
 *  · 회의 소집(meeting) · 휴식(idle) 상태가 좌석표를 바꾼다
 */
(function () {
  'use strict';

  /* ─────────────────────── 상수 ─────────────────────── */
  var ROOMS = [
    { id: 'ceo',      no: '01', en: 'CEO OFFICE',          ko: '대표이사 임원실',      note: '의사결정 · 승인', zone: 'ceo' },
    { id: 'strategy', no: '02', en: 'STRATEGY & MEETING',  ko: '대회의실',             note: '회의 · 공유',     zone: 'strategy' },
    { id: 'ops',      no: '03', en: 'AI OPERATIONS',       ko: 'AI 오퍼레이션 존',      note: '상시 운영 · 실행', zone: 'ops' },
    { id: 'rnd',      no: '04', en: 'AI OPERATIONS · LAB', ko: 'AI 오퍼레이션 존',      note: '리서치 · 개발',   zone: 'ops' },
    { id: 'lounge',   no: '05', en: 'EXECUTIVE LOUNGE',    ko: '휴식공간 · 카페',       note: '대기 · 브리핑',   zone: 'lounge' }
  ];
  var ROOM_BY_ID = {};
  ROOMS.forEach(function (r) { ROOM_BY_ID[r.id] = r; });
  var ROOM_ZONE = {};
  ROOMS.forEach(function (r) { ROOM_ZONE[r.id] = r.zone; });

  var STATUS = {
    online:   { label: '온라인',    cls: 'online',   icon: '✨', seat: 'desk' },
    busy:     { label: '업무 중',   cls: 'busy',     icon: '💻', seat: 'desk' },
    approval: { label: '승인 대기', cls: 'approval', icon: '⁉️', seat: 'desk' },
    meeting:  { label: '회의 중',   cls: 'meeting',  icon: '🗣️', seat: 'meeting' },
    idle:     { label: '휴식 중',   cls: 'idle',     icon: '☕', seat: 'lounge' },
    waiting:  { label: '합류 대기', cls: 'waiting',  icon: '🌙', seat: 'desk' },
    away:     { label: '자리 비움', cls: 'away',     icon: '🚶', seat: 'lounge' },
    offline:  { label: '오프라인',  cls: 'offline',  icon: '😴', seat: 'desk' }
  };

  var COLORS = [
    { id: 'mint',  v: '#5fe3ae' },
    { id: 'blue',  v: '#7aa7ff' },
    { id: 'gold',  v: '#e7c67f' },
    { id: 'coral', v: '#f39a7d' },
    { id: 'lilac', v: '#b8a6ff' },
    { id: 'slate', v: '#9db0c9' }
  ];
  var COLOR = {};
  COLORS.forEach(function (c) { COLOR[c.id] = c.v; });

  var LANES = [
    { id: 'todo',  label: '할 일' },
    { id: 'doing', label: '진행 중' },
    { id: 'done',  label: '완료' }
  ];

  var MENTIONS = [
    { key: '@피클1', cls: 'mention--p1', desc: '수석비서', member: 'pickle1' },
    { key: '@피클2', cls: 'mention--p2', desc: '전략비서', member: 'pickle2' },
    { key: '@클로드', cls: 'mention--cc', desc: 'R&D LAB', member: 'claude' },
    { key: '@GPT',   cls: 'mention--gpt', desc: 'R&D LAB', member: 'gpt' },
    { key: '@전체',  cls: 'mention--all', desc: '전원 호출', member: null }
  ];

  var OWNER_ID = 'jihun';

  /* ── 층(floor) 기하: 모든 좌표는 층 전체에 대한 % ── */
  var ZONES = {
    ceo:      { x: 1.5,  y: 1.8, w: 28.6, h: 48.6 },
    strategy: { x: 31.9, y: 1.8, w: 37.6, h: 48.6 },
    lounge:   { x: 71.3, y: 1.8, w: 27.2, h: 48.6 },
    ops:      { x: 1.5,  y: 53.2, w: 97.0, h: 43.2 }
  };

  function ZP(zone, x, y) {
    var z = ZONES[zone];
    return { x: +(z.x + z.w * x / 100).toFixed(3), y: +(z.y + z.h * y / 100).toFixed(3), zone: zone };
  }

  /* 좌석 슬롯: 임원실(ceo/exec) · 자기 책상(desk0~9) · 회의실(meet0~7) · 라운지(lounge0~6) */
  var SEATS = {
    ceoDesk: ZP('ceo', 48, 52),
    exec0:   ZP('ceo', 34, 82),
    exec1:   ZP('ceo', 64, 82),
    desk0: ZP('ops', 10, 32), desk1: ZP('ops', 30, 32), desk2: ZP('ops', 50, 32), desk3: ZP('ops', 70, 32), desk4: ZP('ops', 90, 32),
    desk5: ZP('ops', 10, 74), desk6: ZP('ops', 30, 74), desk7: ZP('ops', 50, 74), desk8: ZP('ops', 70, 74), desk9: ZP('ops', 90, 74),
    meet0: ZP('strategy', 26, 36), meet1: ZP('strategy', 46, 36), meet2: ZP('strategy', 66, 36), meet3: ZP('strategy', 82, 54),
    meet4: ZP('strategy', 66, 78), meet5: ZP('strategy', 46, 78), meet6: ZP('strategy', 26, 78), meet7: ZP('strategy', 18, 54),
    lounge0: ZP('lounge', 18, 30), lounge1: ZP('lounge', 36, 30), lounge2: ZP('lounge', 74, 42), lounge3: ZP('lounge', 74, 58),
    lounge4: ZP('lounge', 32, 82), lounge5: ZP('lounge', 52, 82), lounge6: ZP('lounge', 72, 82)
  };
  var SEAT_ZONE = {
    ceoDesk: 'ceo', exec0: 'ceo', exec1: 'ceo',
    desk0: 'ops', desk1: 'ops', desk2: 'ops', desk3: 'ops', desk4: 'ops',
    desk5: 'ops', desk6: 'ops', desk7: 'ops', desk8: 'ops', desk9: 'ops',
    meet0: 'strategy', meet1: 'strategy', meet2: 'strategy', meet3: 'strategy',
    meet4: 'strategy', meet5: 'strategy', meet6: 'strategy', meet7: 'strategy',
    lounge0: 'lounge', lounge1: 'lounge', lounge2: 'lounge', lounge3: 'lounge',
    lounge4: 'lounge', lounge5: 'lounge', lounge6: 'lounge'
  };

  /* ── 3D 오피스(assets/office-3d.png · 1327×1185) 좌표 ── */
  var IMG3D = { w: 1327, h: 1185 };
  var SEATS_3D = {
    ceoDesk: { x: 25.4, y: 21.5 },
    exec0:   { x: 21.3, y: 35.5 },
    exec1:   { x: 28.6, y: 35.5 },
    desk0:   { x: 22.0, y: 58.5 },
    desk1:   { x: 36.0, y: 58.5 },
    desk2:   { x: 50.0, y: 58.5 },
    desk3:   { x: 63.8, y: 58.5 },
    desk4:   { x: 76.2, y: 58.5 },
    desk5:   { x: 20.8, y: 75.5 },
    desk6:   { x: 35.0, y: 75.5 },
    desk7:   { x: 50.0, y: 75.5 },
    desk8:   { x: 64.5, y: 75.5 },
    desk9:   { x: 77.5, y: 75.5 },
    meet0:   { x: 43.3, y: 25.0 },
    meet1:   { x: 50.3, y: 21.5 },
    meet2:   { x: 55.4, y: 25.0 },
    meet3:   { x: 57.5, y: 30.0 },
    meet4:   { x: 56.8, y: 35.5 },
    meet5:   { x: 50.3, y: 39.2 },
    meet6:   { x: 44.2, y: 35.5 },
    meet7:   { x: 42.8, y: 30.0 },
    lounge0: { x: 74.5, y: 19.5 },
    lounge1: { x: 78.5, y: 19.5 },
    lounge2: { x: 85.8, y: 25.0 },
    lounge3: { x: 85.8, y: 30.5 },
    lounge4: { x: 76.8, y: 36.2 },
    lounge5: { x: 80.8, y: 36.2 },
    lounge6: { x: 84.5, y: 36.2 }
  };

  /* 3D 이미지 위 반투명 플로팅 배지(방 이름) */
  var BADGES_3D = [
    { x: 14.5, y: 42.5, label: '대표이사 임원실', sub: '01', color: '#e7c67f' },
    { x: 44.0, y: 43.0, label: '대회의실',       sub: '02', color: '#7aa7ff', delay: '-1.7s' },
    { x: 73.0, y: 43.0, label: '휴식 라운지',     sub: '05', color: '#5fe3ae', delay: '-3.3s' },
    { x: 44.0, y: 49.0, label: '시스템 구축 · AI 오퍼레이션 존', sub: '03', color: '#b8a6ff', delay: '-4.6s' }
  ];

  var DESK_KEYS = ['desk0', 'desk1', 'desk2', 'desk3', 'desk4', 'desk5', 'desk6', 'desk7', 'desk8', 'desk9', 'exec0', 'exec1'];
  var MEET_KEYS = ['meet0', 'meet1', 'meet2', 'meet3', 'meet4', 'meet5', 'meet6', 'meet7'];
  var LOUNGE_KEYS = ['lounge0', 'lounge1', 'lounge2', 'lounge3', 'lounge4', 'lounge5', 'lounge6'];

  /* 멤버별 전용석 · 복귀 구역 (대표 + 실제 6계정) */
  var HOME_SEAT = {
    jihun: 'ceoDesk',
    gpt: 'exec0', pickle1: 'exec1',
    pickle2: 'desk0', claude: 'desk1', notion: 'desk2', gemini: 'desk3'
  };
  var HOME_ROOM = {
    jihun: 'ceo', gpt: 'ceo', pickle1: 'ceo',
    pickle2: 'ops', claude: 'ops', notion: 'ops', gemini: 'ops'
  };
  var SEAT_LABEL = {
    ceoDesk: '대표이사 데스크', exec0: '운영총괄석 (GPT)', exec1: '시스템운영석 (피클1)',
    desk0: '운영지원석 (피클2)', desk1: '기술개발석 (Claude)', desk2: '업무혁신석 (Notion)', desk3: '전략연구석 (Gemini)'
  };
  var LEGACY_FAKE_IDS = {
    claude_fe: 1, claude_be: 1, claude_welfare: 1,
    gpt_data: 1, gpt_research: 1,
    pickle_infra: 1, pickle_review: 1, pickle_exp: 1
  };

  /* ── 가구 배치표 (구역 안 % 좌표) ── */
  var FURN = [
    /* 01 CEO OFFICE — 유리 파티션 · L자 임원 데스크 · 듀얼 모니터 · 응접 소파 */
    { z: 'ceo', c: 'f-wall f-wall--r', x: 96.4, y: 0, w: 3.6, h: 100 },
    { z: 'ceo', c: 'f-wall f-wall--b', x: 0, y: 96.4, w: 58, h: 3.6 },
    { z: 'ceo', c: 'f-wall f-wall--b', x: 70, y: 96.4, w: 30, h: 3.6 },
    { z: 'ceo', c: 'f-rug', x: 33, y: 40, w: 42, h: 36 },
    { z: 'ceo', c: 'f-desk f-desk--v', x: 5, y: 24, w: 14, h: 54 },
    { z: 'ceo', c: 'f-desk f-desk--h', x: 5, y: 24, w: 62, h: 14 },
    { z: 'ceo', c: 'f-mon f-mon--lg', x: 17, y: 14, w: 14, h: 13 },
    { z: 'ceo', c: 'f-mon f-mon--lg', x: 33, y: 14, w: 14, h: 13 },
    { z: 'ceo', c: 'f-lamp2', x: 7, y: 17, w: 6, h: 8 },
    { z: 'ceo', c: 'f-chair f-chair--exec', x: 40, y: 40, w: 18, h: 18 },
    { z: 'ceo', c: 'f-sofa', x: 59, y: 66, w: 33, h: 19 },
    { z: 'ceo', c: 'f-ctable f-ctable--round', x: 64, y: 49, w: 22, h: 13 },
    { z: 'ceo', c: 'f-shelf', x: 73, y: 17, w: 19, h: 6 },
    { z: 'ceo', c: 'f-art', x: 49, y: 12, w: 15, h: 8 },
    { z: 'ceo', c: 'f-chair f-chair--guest', x: 46, y: 45, w: 12, h: 12 },
    { z: 'ceo', c: 'f-plant', x: 2.5, y: 80, w: 10, h: 16 },
    { z: 'ceo', c: 'f-plant', x: 67, y: 26, w: 7, h: 11 },

    /* 02 대회의실 — 유리 파티션 · 대형 회의 테이블 6석 · 프레젠테이션 스크린 · 화이트보드 */
    { z: 'strategy', c: 'f-wall f-wall--r', x: 96.4, y: 0, w: 3.6, h: 100 },
    { z: 'strategy', c: 'f-wall f-wall--b', x: 0, y: 96.4, w: 54, h: 3.6 },
    { z: 'strategy', c: 'f-wall f-wall--b', x: 66, y: 96.4, w: 34, h: 3.6 },
    { z: 'strategy', c: 'f-screen', x: 30, y: 4.5, w: 46, h: 11 },
    { z: 'strategy', c: 'f-board', x: 1.2, y: 30, w: 4.5, h: 28 },
    { z: 'strategy', c: 'f-table', x: 13, y: 40, w: 74, h: 30 },
    { z: 'strategy', c: 'f-lap', x: 30, y: 50, w: 9, h: 5 },
    { z: 'strategy', c: 'f-lap', x: 55, y: 56, w: 9, h: 5 },
    { z: 'strategy', c: 'f-cup', x: 44, y: 46, w: 3.4, h: 4.4 },
    { z: 'strategy', c: 'f-cup', x: 62, y: 47, w: 3.4, h: 4.4 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 25, y: 28, w: 12, h: 10 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 45, y: 28, w: 12, h: 10 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 65, y: 28, w: 12, h: 10 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 25, y: 68, w: 12, h: 10 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 45, y: 68, w: 12, h: 10 },
    { z: 'strategy', c: 'f-chair f-chair--meet', x: 65, y: 68, w: 12, h: 10 },
    { z: 'strategy', c: 'f-plant', x: 88, y: 80, w: 9, h: 16 },

    /* 05 라운지 · 카페 — 소파 · 원형 커피 테이블 · 에스프레소 바 · 대형 관엽식물 · 시티뷰 */
    { z: 'lounge', c: 'f-window', x: 93, y: 0, w: 7, h: 100 },
    { z: 'lounge', c: 'f-wall f-wall--b', x: 0, y: 96.4, w: 38, h: 3.6 },
    { z: 'lounge', c: 'f-wall f-wall--b', x: 50, y: 96.4, w: 50, h: 3.6 },
    { z: 'lounge', c: 'f-rug', x: 6, y: 44, w: 46, h: 32 },
    { z: 'lounge', c: 'f-sofa f-sofa--long', x: 3, y: 58, w: 50, h: 19 },
    { z: 'lounge', c: 'f-ctable f-ctable--round', x: 17, y: 36, w: 28, h: 16 },
    { z: 'lounge', c: 'f-bar', x: 54, y: 6, w: 39, h: 17 },
    { z: 'lounge', c: 'f-machine', x: 61, y: 8, w: 15, h: 11 },
    { z: 'lounge', c: 'f-cup', x: 82, y: 7, w: 4, h: 6 },
    { z: 'lounge', c: 'f-cup', x: 88, y: 7, w: 4, h: 6 },
    { z: 'lounge', c: 'f-stool', x: 59, y: 26, w: 9, h: 8 },
    { z: 'lounge', c: 'f-stool', x: 73, y: 26, w: 9, h: 8 },
    { z: 'lounge', c: 'f-plant f-plant--big', x: 76, y: 70, w: 16, h: 24 },
    { z: 'lounge', c: 'f-art', x: 20, y: 9, w: 20, h: 9 },
    { z: 'lounge', c: 'f-chair f-chair--guest', x: 47, y: 43, w: 12, h: 12 },
    { z: 'lounge', c: 'f-plant', x: 45, y: 26, w: 7, h: 11 },
    { z: 'lounge', c: 'f-plant', x: 4, y: 34, w: 9, h: 14 }
  ];

  /* ─────────────────────── 상태 ─────────────────────── */
  var state = null;
  var ui = {
    tab: 'chat',
    view: 'map',
    mapMode: '3d',
    selected: null,
    editingId: null,
    editColor: 'mint',
    demo: false,
    meeting: false,
    meetTimer: null,
    senderSig: '',
    lastSenderId: OWNER_ID,
    lastAssignee: 'pickle1',
    seatKey: {},
    seatPos: {}
  };
  var avatarNodes = {};
  var zoneTimers = {};
  var el = {};

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  /* ─────────────────────── 유틸 ─────────────────────── */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function nowIso() { return new Date().toISOString(); }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function initialsOf(name) {
    var s = String(name || '?').trim();
    if (/^[A-Za-z]/.test(s)) return s.replace(/\s+/g, '').slice(0, 2).toUpperCase();
    return s.slice(0, 1) || '?';
  }
  function colorOf(m) { return COLOR[m && m.color] || COLOR.slate; }
  function findMember(id) { return memberIn(state, id); }
  function memberIn(doc, id) {
    return ((doc && doc.members) || []).filter(function (m) { return m.id === id; })[0] || null;
  }
  function roomOf(m) { return ROOM_BY_ID[m && m.room] || ROOMS[2]; }
  function statusOf(m) { return STATUS[m && m.status] || STATUS.offline; }

  /* 현재 위치: 3D 오피스 플로팅 배지와 같은 이름을 쓴다 → 명부·비서현황·지도가 한 좌표계로 읽힌다 */
  var ZONE_LABEL = { ceo: '대표이사 임원실', strategy: '대회의실', ops: 'AI 워크스테이션', lounge: '휴식 라운지' };
  function locOf(m) {
    var key = (ui.seatKey && ui.seatKey[m.id]) || HOME_SEAT[m.id];
    var zone = SEAT_ZONE[key] || (ROOM_BY_ID[m && m.room] || ROOMS[2]).zone;
    return ZONE_LABEL[zone] || roomOf(m).ko;
  }

  function renderText(text) {
    var out = esc(text);
    return out.replace(/@(피클\s?1|피클\s?2|클로드|GPT|gpt|전체|김지훈)/g, function (m) {
      var k = m.replace(/\s/g, '');
      var cls = 'mention';
      if (k === '@피클1') cls += ' mention--p1';
      else if (k === '@피클2') cls += ' mention--p2';
      else if (k === '@클로드') cls += ' mention--cc';
      else if (k.toLowerCase() === '@gpt') cls += ' mention--gpt';
      else if (k === '@전체') cls += ' mention--all';
      return '<span class="' + cls + '">' + m + '</span>';
    });
  }

  function toast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.toast.classList.remove('is-on'); }, 2600);
  }

  /* ─────────────────────── 캐릭터 (인라인 SVG) ─────────────────────── */
  var CHAR_KIND = { jihun: 'ceo', pickle1: 'p1', pickle2: 'p2', claude: 'cc', gpt: 'gt' };

  function shadow() {
    return '<ellipse cx="32" cy="75" rx="15" ry="3.2" fill="#000" opacity=".26"/>';
  }

  /** ㅍ 모양 몸체 공통 뼈대 */
  function pickleBody(o) {
    var ink = o.ink || '#0c2a23';
    return '<svg viewBox="0 0 64 80" class="ch' + (o.cls ? ' ' + o.cls : '') + '" aria-hidden="true">' +
      shadow() +
      (o.back || '') +
      '<g opacity=".92">' +
        '<rect x="15" y="34" width="13" height="34" rx="6.5" fill="' + o.main + '"/>' +
        '<rect x="36" y="34" width="13" height="34" rx="6.5" fill="' + o.main + '"/>' +
      '</g>' +
      '<rect x="5" y="10" width="54" height="32" rx="16" fill="' + o.main + '"/>' +
      '<rect x="10" y="14" width="44" height="8.5" rx="4.2" fill="#fff" opacity=".32"/>' +
      '<ellipse cx="23" cy="27" rx="4" ry="4.7" fill="' + ink + '"/>' +
      '<ellipse cx="41" cy="27" rx="4" ry="4.7" fill="' + ink + '"/>' +
      '<circle cx="24.4" cy="25.3" r="1.3" fill="#fff" opacity=".92"/>' +
      '<circle cx="42.4" cy="25.3" r="1.3" fill="#fff" opacity=".92"/>' +
      (o.mouth || '<path d="M27.4 33.2q4.6 4.2 9.2 0" fill="none" stroke="' + ink + '" stroke-width="2" stroke-linecap="round"/>') +
      '<ellipse cx="15.4" cy="32" rx="3.2" ry="1.9" fill="#ff9fb0" opacity=".45"/>' +
      '<ellipse cx="48.6" cy="32" rx="3.2" ry="1.9" fill="#ff9fb0" opacity=".45"/>' +
      (o.front || '') +
      '</svg>';
  }

  function p1Svg() {   /* 피클 1 — 민트 · 헤드셋 + 넥타이 */
    return pickleBody({
      main: '#8ef0c6',
      ink: '#0c2a23',
      back: '<path d="M7 32V22C7 9.5 18 3 32 3s25 6.5 25 19v10" fill="none" stroke="#12463a" stroke-width="2.8" stroke-linecap="round"/>',
      front: '<rect x="4" y="21" width="6" height="12" rx="3" fill="#12463a"/>' +
             '<rect x="54" y="21" width="6" height="12" rx="3" fill="#12463a"/>' +
             '<path d="M55 32c3.6 2.6 3.2 8.2-.6 10.6" fill="none" stroke="#12463a" stroke-width="2" stroke-linecap="round"/>' +
             '<circle cx="53.6" cy="43.4" r="1.9" fill="#12463a"/>' +
             '<path d="M32 43.4l3.4 4.4L32 56.6l-3.4-8.8z" fill="#ffd479"/>'
    });
  }

  function p2Svg() {   /* 피클 2 — 스카이블루 · 안경 + 서류 */
    return pickleBody({
      main: '#a8d2ff',
      ink: '#122a44',
      front: '<g fill="#fff" fill-opacity=".18" stroke="#122a44" stroke-width="1.9">' +
               '<rect x="14.5" y="21.5" width="13" height="11" rx="4"/>' +
               '<rect x="36.5" y="21.5" width="13" height="11" rx="4"/>' +
               '<path d="M27.5 26.5h9" fill="none"/>' +
               '<path d="M14.5 25H9" fill="none"/><path d="M49.5 25H55" fill="none"/>' +
             '</g>' +
             '<g transform="rotate(-9 21 60)">' +
               '<rect x="11" y="50" width="17" height="21" rx="2" fill="#eef4ff" opacity=".92"/>' +
               '<path d="M14 55h11M14 59h11M14 63h7" stroke="#9db6d8" stroke-width="1.5" stroke-linecap="round"/>' +
             '</g>'
    });
  }

  function ccSvg() {   /* Claude — 테라코타 · 둥근 안경 + 노트북 */
    return pickleBody({
      main: '#f0a482',
      ink: '#3a1d13',
      front: '<g fill="none" stroke="#3a1d13" stroke-width="1.9">' +
               '<circle cx="23" cy="27" r="6.2"/><circle cx="41" cy="27" r="6.2"/><path d="M29.2 27h5.6"/>' +
             '</g>' +
             '<g>' +
               '<rect x="11" y="58" width="42" height="12" rx="3" fill="#7c3f2a"/>' +
               '<rect x="15" y="50" width="34" height="10" rx="2" fill="#0e2a33"/>' +
               '<path d="M18 53h12M18 56h8" stroke="#5ef0c6" stroke-width="1.4" stroke-linecap="round" opacity=".85"/>' +
               '<rect x="28" y="68" width="8" height="2" rx="1" fill="#5a2c1d"/>' +
             '</g>'
    });
  }

  function gtSvg() {   /* GPT — 틸 · 코드 포인트 */
    return pickleBody({
      main: '#7fe0d0',
      ink: '#0a2f2b',
      back: '<path d="M8 30V20C8 9 19 3 32 3s24 6 24 17v10" fill="none" stroke="#0d4a41" stroke-width="2.6" stroke-linecap="round"/>',
      front: '<rect x="5" y="20" width="5.6" height="11" rx="2.8" fill="#0d4a41"/>' +
             '<rect x="53.4" y="20" width="5.6" height="11" rx="2.8" fill="#0d4a41"/>' +
             '<g fill="none" stroke="#0a2f2b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
               '<path d="M26.5 53l-5 5.5 5 5.5"/><path d="M37.5 53l5 5.5-5 5.5"/><path d="M34 51.5l-4 15"/>' +
             '</g>'
    });
  }

  function ceoSvg() {  /* 김지훈 대표 — 다크 네이비 정장 · 넥타이 */
    return '<svg viewBox="0 0 64 80" class="ch ch--ceo" aria-hidden="true">' +
      shadow() +
      '<path d="M11 46c0-7 9-12 21-12s21 5 21 12l2 22c-13 4-33 4-46 0z" fill="#22304d"/>' +
      '<path d="M26 35.5 32 45l6-9.5z" fill="#eef4ff"/>' +
      '<path d="M32 43.6l3.4 4.6L32 60.4l-3.4-12.2z" fill="#e7c67f"/>' +
      '<path d="M11 46c-3 1-4 4-3.4 7l1.6 9c.4 2 3 2.4 3.8.4l2-6z" fill="#1b2740"/>' +
      '<path d="M53 46c3 1 4 4 3.4 7l-1.6 9c-.4 2-3 2.4-3.8.4l-2-6z" fill="#1b2740"/>' +
      '<path d="M18 34.5 26 36l6 10-8 3-8-9z" fill="#2b3b57"/>' +
      '<path d="M46 34.5 38 36l-6 10 8 3 8-9z" fill="#2b3b57"/>' +
      '<rect x="17" y="10" width="30" height="29" rx="12.5" fill="#f6cfae"/>' +
      '<path d="M16 23c0-11 7-17 16-17s16 6 16 17c-4-7-9-10-16-10s-12 3-16 10z" fill="#1b2233"/>' +
      '<ellipse cx="17.6" cy="26" rx="2.6" ry="3.2" fill="#eebd99"/>' +
      '<ellipse cx="46.4" cy="26" rx="2.6" ry="3.2" fill="#eebd99"/>' +
      '<ellipse cx="26" cy="25.5" rx="2.3" ry="2.8" fill="#242c3e"/>' +
      '<ellipse cx="38" cy="25.5" rx="2.3" ry="2.8" fill="#242c3e"/>' +
      '<circle cx="26.9" cy="24.4" r=".85" fill="#fff" opacity=".9"/>' +
      '<circle cx="38.9" cy="24.4" r=".85" fill="#fff" opacity=".9"/>' +
      '<path d="M23 20.6q3-1.6 6 0M35 20.6q3-1.6 6 0" fill="none" stroke="#1b2233" stroke-width="1.4" stroke-linecap="round"/>' +
      '<path d="M28.6 31.4q3.4 2.8 6.8 0" fill="none" stroke="#8c5a3c" stroke-width="1.7" stroke-linecap="round"/>' +
      '<ellipse cx="21.4" cy="30" rx="2.6" ry="1.6" fill="#f19a92" opacity=".45"/>' +
      '<ellipse cx="42.6" cy="30" rx="2.6" ry="1.6" fill="#f19a92" opacity=".45"/>' +
      '</svg>';
  }

  function genericSvg(m) {
    var c = colorOf(m) || '#9db0c9';
    return pickleBody({ main: c, ink: '#0e1a24', cls: 'ch--gen' });
  }

  /* 실바니안 패밀리 스타일 플로킹 미니어처 인형 (투명 PNG) — 대표 + 실제 6계정 */
  var AVATAR_IMG = {
    jihun: 'assets/avatar-jihun.png?v=2',
    gpt: 'assets/avatar-gpt.png',
    pickle1: 'assets/avatar-pickle1.png',
    pickle2: 'assets/avatar-pickle2.png',
    claude: 'assets/avatar-claude.png',
    notion: 'assets/avatar-notion.png',
    gemini: 'assets/avatar-gemini.png'
  };

  function charImg(m) {
    var src = AVATAR_IMG[m && m.id];
    if (!src) return null;
    return '<img class="ch ch--img" src="' + src + '" alt="" aria-hidden="true" draggable="false" decoding="async">';
  }

  function charSvg(m) {
    var img = charImg(m);
    if (img) return img;
    /* 사용자가 추가한 멤버는 기존 인라인 SVG로 폴백 */
    var kind = CHAR_KIND[m && m.id];
    if (kind === 'ceo') return ceoSvg();
    if (kind === 'p1') return p1Svg();
    if (kind === 'p2') return p2Svg();
    if (kind === 'cc') return ccSvg();
    if (kind === 'gt') return gtSvg();
    return genericSvg(m);
  }

  /* ─────────────────────── 시드 데이터 ─────────────────────── */
  function seedState() {
    var t = Date.now();
    function ago(min) { return new Date(t - min * 60000).toISOString(); }
    return {
      v: 1,
      rev: 1,
      updatedAt: new Date(t).toISOString(),
      members: [
        { id: 'jihun',   name: '김지훈', role: '대표이사',                           handle: 'DAILY-JH',    initials: 'JH', color: 'gold',  room: 'ceo', status: 'online', task: '오늘의 의사결정 검토', updatedAt: ago(45) },
        { id: 'gpt',     name: 'GPT',    role: '운영총괄 · 기획·디자인·통합검수',     handle: 'OpenAI',      initials: 'GP', color: 'slate', room: 'ceo', status: 'busy',   task: 'UI/UX 설계 · 통합 검수', updatedAt: ago(10) },
        { id: 'pickle1', name: '피클1',  role: '시스템운영 · 인프라·배포·보안',       handle: '@kimjihun13', initials: 'P1', color: 'mint',  room: 'ceo', status: 'busy',   task: 'Pages 배포 · API/보안 운영', updatedAt: ago(5) },
        { id: 'pickle2', name: '피클2',  role: '운영지원 · 독립QA·생활·일정',         handle: '@jihun9',     initials: 'P2', color: 'blue',  room: 'ops', status: 'busy',   task: '교차 QA · 체험단·항공권 감시', updatedAt: ago(9) },
        { id: 'claude',  name: 'Claude', role: '기술개발 · 아키텍처·풀스택',          handle: 'Anthropic',   initials: 'CL', color: 'coral', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: ago(15) },
        { id: 'notion',  name: 'Notion', role: '업무혁신 · 문서·DB·지식',             handle: 'Notion AI',   initials: 'NT', color: 'lilac', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: ago(20) },
        { id: 'gemini',  name: 'Gemini', role: '전략연구 · 정책·시장·투자정보',       handle: 'Google',      initials: 'GM', color: 'blue',  room: 'ops', status: 'offline',   task: '연결 대기', updatedAt: ago(30) }
      ],
      messages: [
        { id: 'm1', authorId: 'system', text: '합동 비서실 42층이 개설되었습니다. 캐릭터는 자기 파티션·회의실·라운지를 오가며 상태를 공유합니다.', at: ago(40) },
        { id: 'm2', authorId: 'pickle1', text: '지훈 님, 아침 브리핑 초안 올려두었습니다. 확인 부탁드립니다.', at: ago(18), room: 'ops' },
        { id: 'm3', authorId: 'jihun', text: '@피클1 확인했어. 오늘 일정 요약도 같이 붙여줘.', at: ago(16), room: 'ceo' },
        { id: 'm4', authorId: 'pickle2', text: '@전체 주간 전략 보고서 정리 중입니다. 15시까지 공유하겠습니다.', at: ago(9), room: 'ops' },
        { id: 'm5', authorId: 'system', text: 'Claude · GPT가 각자 워크스테이션에 착석했습니다.', at: ago(4) },
        { id: 'm6', authorId: 'pickle1', text: '대회의실 안건 올렸습니다 — ① 후쿠오카 항공권 갈아타기 감시 ② 체험단 주 10건 상한 유지 ③ 노션 트래커 동기화.', at: ago(26), room: 'strategy' },
        { id: 'm7', authorId: 'claude', text: '회의실 스크린에 리서치 초안 3건 띄웠습니다. 준비되면 시작하시죠.', at: ago(11), room: 'strategy' }
      ],
      tasks: [
        { id: 't1', title: '주간 업무 보고서 취합', status: 'todo', assigneeId: 'pickle2', createdAt: ago(60), updatedAt: ago(60) },
        { id: 't2', title: '신규 대시보드 위젯 아이디어 정리', status: 'todo', assigneeId: 'claude', createdAt: ago(52), updatedAt: ago(52) },
        { id: 't3', title: '합동 비서실 프로토타입 검수', status: 'doing', assigneeId: 'pickle1', createdAt: ago(46), updatedAt: ago(20) },
        { id: 't4', title: 'AWS 비서실 API 연동 테스트', status: 'doing', assigneeId: 'gpt', createdAt: ago(44), updatedAt: ago(12) },
        { id: 't5', title: '42층 인테리어 배치 초안 확정', status: 'done', assigneeId: 'jihun', createdAt: ago(120), updatedAt: ago(70) }
      ],
      activity: [
        { id: 'a1', kind: 'system', text: '42층 합동 비서실이 문을 열었습니다', at: ago(40) },
        { id: 'a2', kind: 'message', text: '피클 1님이 메시지를 보냈습니다', at: ago(18) },
        { id: 'a3', kind: 'task', text: '피클 1님 업무가 진행 중으로 이동했습니다', at: ago(20) },
        { id: 'a4', kind: 'move', text: 'Claude님이 자기 워크스테이션에 착석했습니다', at: ago(12) },
        { id: 'a5', kind: 'system', text: 'Claude · GPT 워크스테이션 모니터가 켜졌습니다', at: ago(4) }
      ]
    };
  }

  /* ─────────────────────── 병합(다중 사용자) ─────────────────────── */
  function mergeById(a, b) {
    var map = new Map();
    (a || []).concat(b || []).forEach(function (o) {
      if (!o || !o.id) return;
      var prev = map.get(o.id);
      if (!prev) { map.set(o.id, o); return; }
      var pn = prev.updatedAt || prev.at || '';
      var on = o.updatedAt || o.at || '';
      if (on >= pn) map.set(o.id, o);
    });
    return Array.from(map.values());
  }
  function mergeDocs(a, b) {
    if (!a) return b;
    if (!b) return a;
    var newer = String(b.updatedAt || '') > String(a.updatedAt || '') ? b : a;
    var out = JSON.parse(JSON.stringify(newer));
    out.members = mergeById(a.members, b.members);
    out.messages = mergeById(a.messages, b.messages).sort(function (x, y) { return String(x.at).localeCompare(String(y.at)); });
    out.tasks = mergeById(a.tasks, b.tasks);
    out.activity = mergeById(a.activity, b.activity).sort(function (x, y) { return String(x.at).localeCompare(String(y.at)); }).slice(-80);
    out.rev = Math.max(a.rev || 0, b.rev || 0);
    return out;
  }
  function stripMeta(doc) {
    if (!doc) return '';
    return JSON.stringify({ members: doc.members, messages: doc.messages, tasks: doc.tasks, activity: doc.activity });
  }

  /* ─────────────────────── 부팅 ─────────────────────── */
  function boot() {
    el = {
      connBtn: $('#connBtn'), connDot: $('#connDot'), connLabel: $('#connLabel'),
      demoBtn: $('#demoBtn'), addMemberBtn: $('#addMemberBtn'), meetingBtn: $('#meetingBtn'),
      memberList: $('#memberList'), floor: $('#floor'), actors: $('#actors'),
      app: $('#app'), layout: $('#layout'), rail: $('#rail'), modebar: $('#modebar'), panel: $('#panel'),
      floor3d: $('#floor3d'), plan: $('#plan'), badges3d: $('#badges3d'), officeImg: $('#officeImg'),
      mapModeToggle: $('#mapModeToggle'),
      meetingPeople: $('#meetingPeople'), meetingAgenda: $('#meetingAgenda'), meetingLog: $('#meetingLog'),
      meetingForm: $('#meetingForm'), meetingInput: $('#meetingInput'), meetPeopleN: $('#meetPeopleN'),
      meetAgendaN: $('#meetAgendaN'), meetMsgN: $('#meetMsgN'), meetCap: $('#meetCap'), meetLive: $('#meetLive'),
      taskForm2: $('#taskForm2'), taskTitle2: $('#taskTitle2'), taskAssignee2: $('#taskAssignee2'), boardWide: $('#boardWide'),
      workTodo: $('#workTodo'), workDoing: $('#workDoing'), workDone: $('#workDone'),
      crewGrid: $('#crewGrid'), crewActive: $('#crewActive'), crewMeeting: $('#crewMeeting'), crewIdle: $('#crewIdle'),
      quotaBody: $('#quotaBody'), qMsgTotal: $('#qMsgTotal'), qDoing: $('#qDoing'), qActive: $('#qActive'),
      memoForm: $('#memoForm'), memoInput: $('#memoInput'), memoSender: $('#memoSender'), memoList: $('#memoList'), memoCount: $('#memoCount'),
      chatJump: $('#chatJump'), chatJumpN: $('#chatJumpN'), officeKeyToggle: $('#officeKeyToggle'),
      statOnline: $('#statOnline'), statDoing: $('#statDoing'), statApproval: $('#statApproval'), statMsg: $('#statMsg'),
      activityList: $('#activityList'),
      tabChat: $('#tabChat'), tabBoard: $('#tabBoard'),
      viewChat: $('#viewChat'), viewBoard: $('#viewBoard'),
      chatScroll: $('#chatScroll'), chatCount: $('#chatCount'), boardCount: $('#boardCount'),
      composer: $('#composer'), chatInput: $('#chatInput'), sendBtn: $('#sendBtn'),
      senderSelect: $('#senderSelect'), mentionBtns: $('#mentionBtns'), mentionPop: $('#mentionPop'),
      taskForm: $('#taskForm'), taskTitle: $('#taskTitle'), taskAssignee: $('#taskAssignee'),
      board: $('#board'),
      clockTime: $('#clockTime'), clockDate: $('#clockDate'),
      dbDialog: $('#dbDialog'), dbForm: $('#dbForm'), dbStatus: $('#dbStatus'),
      memberDialog: $('#memberDialog'), toast: $('#toast')
    };

    buildFloor();
    buildBadges();
    applyMapMode(readMapMode(), true);

    var lastWinW = window.innerWidth;
    var fitRaf = 0;
    function scheduleFit3d() {
      if (fitRaf) return;
      fitRaf = requestAnimationFrame(function () { fitRaf = 0; fit3d(); });
    }
    if (window.ResizeObserver && el.floor) {
      try { new ResizeObserver(function () { scheduleFit3d(); }).observe(el.floor); } catch (e) {}
    }
    window.addEventListener('resize', function () {
      var w = window.innerWidth;
      if (w !== lastWinW) { lastWinW = w; scheduleFit3d(); }
    });

    HQDB.init();
    HQDB.onStatus(renderStatus);
    HQDB.onChange(handleRemote);

    bindEvents();
    startClock();

    HQDB.load().then(function (doc) {
      if (doc && doc.members) {
        state = normalize(doc);
        if (HQDB.getMode() === 'office_api') seedActivityFromDoc(state);
      } else {
        state = seedState();
        HQDB.save(state);
      }
      setView(ui.view);
      renderAll();
      fit3d();
    }).catch(function () {
      state = seedState();
      setView(ui.view);
      renderAll();
      toast('저장소를 읽지 못해 데모 데이터로 시작했습니다');
    });
  }

  function normalize(doc) {
    var existing = {};
    var filtered = (doc.members || []).filter(function (m) {
      if (!m || LEGACY_FAKE_IDS[m.id]) return false;
      existing[m.id] = 1;
      return true;
    });
    if (!existing.notion) {
      filtered.push({ id: 'notion', name: 'Notion', role: '업무혁신 · 문서·DB·지식', handle: 'Notion AI', initials: 'NT', color: 'lilac', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: nowIso() });
    }
    if (!existing.gemini) {
      filtered.push({ id: 'gemini', name: 'Gemini', role: '전략연구 · 정책·시장·투자정보', handle: 'Google', initials: 'GM', color: 'blue', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: nowIso() });
    }
    doc.members = filtered.map(function (m) {
      return {
        id: m.id || uid(), name: m.name || '이름 없음', role: m.role || '', handle: m.handle || '',
        initials: m.initials || initialsOf(m.name), color: COLOR[m.color] ? m.color : 'slate',
        room: ROOM_BY_ID[m.room] ? m.room : (ROOM_ZONE[m.room] ? m.room : 'ops'),
        status: STATUS[m.status] ? m.status : 'offline',
        task: m.task || '', updatedAt: m.updatedAt || nowIso()
      };
    });
    doc.messages = doc.messages || [];
    doc.tasks = (doc.tasks || []).map(function (t) {
      return {
        id: t.id || uid(), title: t.title || '업무', assigneeId: t.assigneeId || '',
        review: t.review || null,
        status: ['todo', 'doing', 'done'].indexOf(t.status) >= 0 ? t.status : 'todo',
        createdAt: t.createdAt || nowIso(), updatedAt: t.updatedAt || nowIso()
      };
    });
    doc.activity = doc.activity || [];
    doc.rev = doc.rev || 1;
    doc.updatedAt = doc.updatedAt || nowIso();
    return doc;
  }

  function startClock() {
    function tick() {
      var d = new Date();
      if (el.clockTime) el.clockTime.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
      if (el.clockDate) {
        var days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
        el.clockDate.textContent = (d.getMonth() + 1) + '.' + d.getDate() + ' ' + days[d.getDay()] + ' · KST';
      }
    }
    tick();
    setInterval(tick, 1000);
    setInterval(function () {
      if (document.hidden || !state || !state.members) return;
      var pool = state.members.filter(function (m) {
        return m.id !== 'jihun' && m.status !== 'away' && m.status !== 'offline' && m.status !== 'meeting';
      });
      if (!pool.length) return;
      var pick = pool[Math.floor(Math.random() * pool.length)];
      var spots = [
        SEATS_3D.lounge0, SEATS_3D.lounge1,
        SEATS_3D.meet0, SEATS_3D.meet2,
        { x: 52, y: 48 }, { x: 42, y: 66 }, { x: 65, y: 58 }
      ].filter(Boolean);
      if (!spots.length) return;
      var dest = spots[Math.floor(Math.random() * spots.length)];
      ui.roamPos = ui.roamPos || {};
      ui.roamPos[pick.id] = { x: dest.x + (Math.random() * 4 - 2), y: dest.y + (Math.random() * 3 - 1.5) };
      var node = avatarNodes[pick.id];
      if (node) {
        node.classList.add('is-walk');
        setTimeout(function () { if (node) node.classList.remove('is-walk'); }, 1100);
      }
      renderFloor();
      setTimeout(function () {
        if (!ui.roamPos) return;
        delete ui.roamPos[pick.id];
        var n2 = avatarNodes[pick.id];
        if (n2) {
          n2.classList.add('is-walk');
          setTimeout(function () { if (n2) n2.classList.remove('is-walk'); }, 1100);
        }
        renderFloor();
      }, 6500);
    }, 7500);
  }

  /* ─────────────────────── 층 · 가구 ─────────────────────── */
  function buildFloor() {
    /* 구역 기하 */
    Object.keys(ZONES).forEach(function (id) {
      var z = ZONES[id];
      var node = $('.zone[data-zone="' + id + '"]');
      if (!node) return;
      node.style.left = z.x + '%';
      node.style.top = z.y + '%';
      node.style.width = z.w + '%';
      node.style.height = z.h + '%';
    });

    /* 가구 */
    FURN.forEach(function (f) {
      var host = $('[data-furn="' + f.z + '"]');
      if (!host) return;
      var d = document.createElement('div');
      d.className = f.c;
      d.style.left = f.x + '%';
      d.style.top = f.y + '%';
      d.style.width = f.w + '%';
      d.style.height = f.h + '%';
      d.setAttribute('aria-hidden', 'true');
      host.appendChild(d);
    });

    /* AI 오퍼레이션 존 — 개인 파티션 워크스테이션 4석 */
    var ops = $('[data-furn="ops"]');
    if (ops) {
      for (var i = 0; i < 4; i++) {
        var ws = document.createElement('div');
        ws.className = 'ws';
        ws.dataset.desk = String(i);
        ws.style.left = (i * 25 + 0.7) + '%';
        ws.style.top = '11%';
        ws.style.width = '23.6%';
        ws.style.height = '85%';
        ws.innerHTML =
          '<div class="ws__panel"></div>' +
          '<div class="ws__plate"><b></b><i>WORKSTATION 0' + (i + 1) + '</i></div>' +
          '<div class="ws__mon ws__mon--l"><span></span></div>' +
          '<div class="ws__mon ws__mon--r"><span></span></div>' +
          '<div class="ws__desk"></div>' +
          '<div class="ws__lamp"><i></i></div>' +
          '<div class="ws__cab"><b></b><b></b></div>' +
          '<div class="ws__chair"></div>' +
          '<div class="ws__mat"></div>';
        ops.appendChild(ws);
      }
    }
  }

  /* ─────────────────────── 커밋 ─────────────────────── */
  function commit(mut, opts) {
    if (!state) return;
    mut(state);
    state.rev = (state.rev || 0) + 1;
    state.updatedAt = nowIso();
    renderAll();
    if (opts && opts.zone) pingZone(opts.zone);
    if (opts && opts.avatar) pingAvatar(opts.avatar);
    HQDB.save(state);
  }

  function handleRemote(doc) {
    if (!doc || !doc.members) return;
    var normalized = normalize(doc);
    var merged = mergeDocs(state, normalized);
    if (stripMeta(merged) === stripMeta(state)) return;

    if (HQDB.getMode() === 'office_api') {
      // 서버가 원본이므로 되쓰지 않는다. 원격 변경만 활동 기록에 남긴다.
      // Match each optimistic local message to at most one server acknowledgement.
      var acknowledged = new Set();
      var remoteMessages = normalized.messages || [];
      merged.messages = merged.messages.filter(function (m) {
        if (!String(m.id).startsWith('msg_')) return true;
        var match = remoteMessages.find(function (r) {
          return !acknowledged.has(String(r.id)) && !String(r.id).startsWith('msg_') &&
            r.authorId === m.authorId && r.text === m.text &&
            Math.abs(Date.parse(r.at) - Date.parse(m.at)) <= 15000;
        });
        if (!match) return true;
        acknowledged.add(String(match.id));
        return false;
      });
      pushRemoteActivity(state, merged);
      state = merged;
      renderAll();
      return;
    }
    state = merged;
    renderAll();
    if (stripMeta(merged) !== stripMeta(normalized)) HQDB.save(state);
  }

  function pushActivity(s, kind, text) {
    s.activity = (s.activity || []).concat([{ id: uid(), kind: kind, text: text, at: nowIso() }]).slice(-80);
  }

  /** AWS 모드: 서버에서 온 변경(새 메시지·이동·상태)을 활동 기록으로 남긴다. */
  function pushRemoteActivity(prev, next) {
    if (!prev || !next) return;
    var knownMsg = {};
    (prev.messages || []).forEach(function (m) { knownMsg[String(m.id)] = true; });
    var fresh = (next.messages || []).filter(function (m) { return !knownMsg[String(m.id)]; });
    if (fresh.length) {
      var shown = fresh.slice(-3);
      shown.forEach(function (msg) {
        var m = memberIn(next, msg.authorId);
        var text = String(msg.text || '').replace(/\s+/g, ' ');
        pushActivity(next, 'message', (m ? m.name : '서버') + '님 메시지 · ' + (text.length > 42 ? text.slice(0, 42) + '…' : text));
      });
      if (fresh.length > shown.length) pushActivity(next, 'message', '새 메시지 ' + (fresh.length - shown.length) + '건이 더 도착했습니다');
    }

    var prevMem = {};
    (prev.members || []).forEach(function (m) { prevMem[m.id] = m; });
    (next.members || []).forEach(function (m) {
      var b = prevMem[m.id];
      if (!b) { pushActivity(next, 'member', m.name + '님이 서버에서 합류했습니다'); return; }
      if (b.room !== m.room) pushActivity(next, 'move', m.name + '님이 ' + roomOf(m).ko + '(으)로 이동했습니다');
      else if (b.status !== m.status) pushActivity(next, 'member', m.name + '님 상태 · ' + statusOf(m).label);
      else if (String(b.task || '') !== String(m.task || '')) pushActivity(next, 'member', m.name + '님 업무 · ' + String(m.task || '').slice(0, 40));
    });

    var prevTask = {};
    (prev.tasks || []).forEach(function (t) { prevTask[t.id] = t; });
    (next.tasks || []).forEach(function (t) {
      var b = prevTask[t.id];
      if (!b) pushActivity(next, 'task', '새 업무가 등록되었습니다 · ' + String(t.title || '').slice(0, 40));
      else if (b.status !== t.status) pushActivity(next, 'task', '업무 단계가 바뀌었습니다 · ' + String(t.title || '').slice(0, 40));
    });
  }

  /* ─────────────────────── 좌석 배치 ─────────────────────── */
  function allocSeats(members) {
    var taken = {};
    var out = {};
    var desk = [];

    function claim(keys) {
      for (var i = 0; i < keys.length; i++) {
        if (!taken[keys[i]]) { taken[keys[i]] = true; return keys[i]; }
      }
      return keys[keys.length - 1];
    }

    (members || []).forEach(function (m) {
      var st = statusOf(m);
      if (st.seat === 'meeting') out[m.id] = claim(MEET_KEYS);
      else if (st.seat === 'lounge') out[m.id] = claim(LOUNGE_KEYS);
      else desk.push(m);
    });

    desk.forEach(function (m) {
      var prefs = [];
      if (HOME_SEAT[m.id]) prefs.push(HOME_SEAT[m.id]);
      if (m.room === 'ceo') prefs.push('ceoDesk');
      prefs = prefs.concat(DESK_KEYS).concat(LOUNGE_KEYS);
      out[m.id] = claim(prefs);
    });

    return out;
  }

  /* ─────────────────────── 렌더 ─────────────────────── */
  function renderAll() {
    if (!state) return;
    renderFloor();
    renderRail();
    renderStats();
    renderActivity();
    renderChat();
    renderBoard();
    renderCounts();
    renderMemberSelects();
    renderMeeting();
    renderWorkStats();
    renderCrew();
    renderQuota();
    renderMemo();
    renderStatus(HQDB.getStatus());
  }

  function renderStatus(st) {
    if (!el.connBtn || !st) return;
    var live = st.state === 'live' || st.state === 'local' || st.state === 'saving';
    el.connBtn.classList.toggle('is-live', !!live && st.mode !== 'local');
    el.connBtn.classList.toggle('is-error', st.state === 'error');
    var names = { office_api: 'AWS API', supabase: 'Supabase', firebase: 'Firebase' };
    var label = st.label || '로컬 데모 모드';
    if (st.state === 'saving' && st.mode !== 'local') label = '동기화 중 · ' + (names[st.mode] || st.mode);
    if (st.mode === 'local' && st.state !== 'error') label = '로컬 데모 모드';
    el.connLabel.textContent = label;
    var tip = '데이터베이스 설정 — ' + label;
    if (HQDB.getEndpoint()) tip += '\n' + HQDB.getEndpoint();
    if (st.detail) tip += '\n' + st.detail;
    el.connBtn.title = tip;
    if (el.demoBtn) {
      var localMode = st.mode === 'local';
      el.demoBtn.disabled = !localMode || ui.demo;
      el.demoBtn.title = localMode
        ? '캐릭터 이동·회의 소집·메시지 변화를 시연합니다'
        : '데모 시나리오는 로컬 데모 모드에서만 실행됩니다';
    }
    var m = String(st.mode);
    $$('[data-meeting-btn]').forEach(function (btn) {
      btn.title = m === 'local' ? '전원을 대회의실로 부릅니다' : '전원을 대회의실로 부르고 서버에 상태를 기록합니다';
    });
  }

  /* 층 위 캐릭터 */
  var ROLE_PROPS = {jihun:'📋',gpt:'🧭',pickle1:'🔧',pickle2:'🔍',claude:'📐',notion:'📚',gemini:'🔎'};
  function avatarProp(m) {
    if (m.status === 'busy') return ROLE_PROPS[m.id] || '💻';
    return {online:'',approval:'❗',meeting:'💬',idle:'☕',waiting:'⏳',away:'',offline:''}[m.status] || '';
  }
  function ensureAvatar(m) {
    var node = avatarNodes[m.id];
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.className = 'ava';
      node.dataset.id = m.id;
      node.innerHTML =
        '<span class="ava__bubble"><i></i><b></b></span>' +
        '<span class="ava__ch"></span><span class="ava__prop" aria-hidden="true"></span>' +
        '<span class="ava__tag"></span>';
      /* 클릭 = 상세·상태 편집 (라벨과 실제 동작을 일치시킨다) */
      node.addEventListener('click', function () {
        ui.selected = m.id;
        renderRail();
        renderFloor();
        openMemberDialog(m.id);
      });
      el.actors.appendChild(node);
      avatarNodes[m.id] = node;
    }
    var st = statusOf(m);
    node.dataset.status = m.status || 'offline';
    node.dataset.seat = st.seat;
    node.dataset.task = m.task || '';
    node.dataset.statusLabel = st.label;
    node.style.setProperty('--c', colorOf(m));
    if (node._charFor !== m.id) {
      node.querySelector('.ava__ch').innerHTML = charSvg(m);
      node._charFor = m.id;
    }
    node.querySelector('.ava__prop').textContent = avatarProp(m);
    var bub = node.querySelector('.ava__bubble');
    bub.querySelector('i').textContent = st.icon;
    var active = ['busy','meeting','approval'].includes(m.status);
    var taskText = String(m.task || '').trim();
    bub.querySelector('b').textContent = active ? (taskText ? Array.from(taskText).slice(0,24).join('') + (Array.from(taskText).length>24?'…':'') : st.label) : '';
    bub.hidden = !active;
    node.querySelector('.ava__prop').hidden = !active;
    node.querySelector('.ava__tag').innerHTML = '<b>' + esc(m.name) + '</b>' + (m.role ? '<i>' + esc(String(m.role).split('·')[0].trim()) + '</i>' : '');
    node.title = m.name + (m.role ? ' · ' + m.role : '') + '\n' + st.label + ' · ' + (m.task || '진행 중인 업무 없음');
    node.setAttribute('aria-label', m.name + ' 상세 · 상태 편집 열기');
    node.classList.toggle('is-selected', ui.selected === m.id);
    return node;
  }

  function renderFloor() {
    if (!state) return;
    var seats = allocSeats(state.members);
    var seatMap = ui.mapMode === '3d' ? SEATS_3D : SEATS;

    Object.keys(avatarNodes).forEach(function (id) {
      if (!findMember(id)) {
        avatarNodes[id].remove();
        delete avatarNodes[id];
      }
    });

    state.members.forEach(function (m) {
      var node = ensureAvatar(m);
      var key = seats[m.id] || 'desk0';
      var pos = seatMap[key] || seatMap.desk0;
      var roam = HQDB.getStatus().mode === 'local' && ui.roamPos && ui.roamPos[m.id];
      var tx = roam ? roam.x : pos.x;
      var ty = roam ? roam.y : pos.y;
      var prevKey = ui.seatKey[m.id];
      node.style.left = tx + '%';
      node.style.top = ty + '%';
      if (prevKey && prevKey !== key) {
        node.classList.remove('is-walk');
        void node.offsetWidth;
        node.classList.add('is-walk');
        setTimeout(function () { node.classList.remove('is-walk'); }, 1100);
      }
      ui.seatKey[m.id] = key;
      ui.seatPos[m.id] = { x: tx, y: ty };
    });

    /* 구역별 인원 · 워크스테이션 이름표 · 모니터 불빛 */
    var byZone = { ceo: 0, strategy: 0, ops: 0, lounge: 0 };
    var deskOwner = {};
    state.members.forEach(function (m) {
      var zone = SEAT_ZONE[ui.seatKey[m.id]] || 'ops';
      byZone[zone] = (byZone[zone] || 0) + 1;
      var key = ui.seatKey[m.id];
      if (key && key.indexOf('desk') === 0) deskOwner[key] = m;
      if (key === 'ceoDesk') deskOwner.ceoDesk = m;
    });
    Object.keys(byZone).forEach(function (z) {
      var badge = $('[data-count="' + z + '"]');
      if (badge) badge.textContent = byZone[z];
    });

    $$('.ws').forEach(function (ws) {
      var i = Number(ws.dataset.desk);
      var key = 'desk' + i;
      var owner = deskOwner[key] || null;
      var homeId = Object.keys(HOME_SEAT).filter(function (id) { return HOME_SEAT[id] === key; })[0];
      var home = homeId ? findMember(homeId) : null;
      var who = owner || home;
      var plate = ws.querySelector('.ws__plate b');
      if (plate) plate.textContent = who ? who.name + ' 전용석' : SEAT_LABEL[key];
      var st = who ? statusOf(who) : null;
      var active = !!(owner && owner.status && owner.status !== 'offline' && owner.status !== 'away' && owner.status !== 'idle');
      ws.classList.toggle('is-active', active);
      ws.classList.toggle('is-hot', !!(owner && owner.id === ui.selected));
      ws.dataset.status = who ? who.status : 'offline';
    });

    /* 선택된 멤버의 구역 하이라이트 */
    $$('.zone').forEach(function (z) {
      var sel = ui.selected && ui.seatKey[ui.selected] ? SEAT_ZONE[ui.seatKey[ui.selected]] : null;
      z.classList.toggle('is-selected-room', !!sel && z.dataset.zone === sel);
    });
  }

  function pingAvatar(id) {
    var node = avatarNodes[id];
    if (!node) return;
    node.classList.remove('is-ping');
    void node.offsetWidth;
    node.classList.add('is-ping');
    setTimeout(function () { node && node.classList.remove('is-ping'); }, 1200);
  }

  function pingZone(zoneId) {
    var zone = $('.zone[data-zone="' + zoneId + '"]');
    if (!zone) return;
    zone.classList.add('is-hot');
    clearTimeout(zoneTimers[zoneId]);
    zoneTimers[zoneId] = setTimeout(function () {
      zone.classList.remove('is-hot');
      zoneTimers[zoneId] = null;
    }, 2200);
  }

  /* 명부 */
  function renderRail() {
    if (!el.memberList) return;
    el.memberList.innerHTML = state.members.map(function (m) {
      var st = statusOf(m), roomKo = locOf(m);
      return '<article class="mcard' + (ui.selected === m.id ? ' is-selected' : '') + '" data-id="' + esc(m.id) + '" tabindex="0">' +
        '<button class="mcard__edit" type="button" data-edit="' + esc(m.id) + '" title="프로필 편집" aria-label="' + esc(m.name) + ' 편집">✎</button>' +
        '<div class="mcard__top">' +
          '<span class="mcard__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
          '<div class="mcard__id">' +
            '<div class="mcard__name">' + esc(m.name) + '</div>' +
            '<div class="mcard__handle">' + (m.role ? '<b>' + esc(m.role) + '</b> · ' : '') + esc(m.handle || '—') + '</div>' +
          '</div>' +
          '<span class="badge badge--' + st.cls + '">' + st.icon + ' ' + st.label + '</span>' +
        '</div>' +
        '<div class="mcard__room">▸ <b>' + esc(roomKo) + '</b></div>' +
        '<div class="mcard__task">' + esc(m.task || '진행 중인 업무 없음') + '</div>' +
      '</article>';
    }).join('');
  }

  function selectMember(id) {
    ui.selected = (ui.selected === id) ? null : id;
    renderRail();
    renderFloor();
  }

  /* 통계 */
  function renderStats() {
    var working = state.members.filter(function (m) {
      return m.status === 'online' || m.status === 'busy' || m.status === 'meeting' || m.status === 'approval';
    }).length;
    var approval = state.members.filter(function (m) { return m.status === 'approval'; }).length;
    if (el.statOnline) el.statOnline.textContent = working + '/' + state.members.length;
    if (el.statDoing) el.statDoing.textContent = String(state.tasks.filter(function (t) { return t.status === 'doing'; }).length);
    if (el.statApproval) el.statApproval.textContent = String(approval);
    var today = new Date().toDateString();
    if (el.statMsg) {
      el.statMsg.textContent = String(state.messages.filter(function (m) {
        return m.at && new Date(m.at).toDateString() === today;
      }).length);
    }
  }

  /* 활동 기록 */
  function renderActivity() {
    if (!el.activityList) return;
    var items = state.activity.slice(-30);
    el.activityList.innerHTML = items.map(function (a) {
      return '<li><time>' + fmtTime(a.at) + '</time>' +
        '<i class="fdot fdot--' + esc(a.kind || 'system') + '"></i>' +
        '<span>' + esc(a.text) + '</span></li>';
    }).join('') || '<li><span>활동 기록이 없습니다.</span></li>';
    el.activityList.scrollTop = el.activityList.scrollHeight;
  }

  /* 채팅 */
  function renderChat() {
    if (!el.chatScroll) return;
    var nearBottom = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 80;
    var html = '<div class="msg msg--sys"><span>' + esc(dayLabel()) + '</span></div>';
    html += state.messages.map(function (msg) {
      var m = msg.authorId === 'system' ? null : findMember(msg.authorId);
      if (!m) {
        return '<div class="msg msg--sys"><span>' + esc(msg.text) + '</span></div>';
      }
      var me = m.id === OWNER_ID;
      return '<div class="msg' + (me ? ' msg--me' : '') + '">' +
        '<span class="msg__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
        '<div class="msg__body">' +
          '<div class="msg__meta"><b>' + esc(m.name) + '</b>' +
            (m.role ? '<span class="msg__role">' + esc(m.role) + '</span>' : '') +
            '<time datetime="' + esc(msg.at) + '">' + fmtTime(msg.at) + '</time></div>' +
          '<div class="msg__bubble">' + renderText(msg.text) + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    el.chatScroll.innerHTML = html;
    if (nearBottom) el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
  }

  function dayLabel() {
    var d = new Date();
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + days[d.getDay()] + ') · 오늘';
  }

  /* 보드 */
  function renderBoard() {
    var counts = {todo: 0, doing: 0, queue: 0, done: 0};
    state.tasks.forEach(function (task) {
      counts[task.review && task.review.stage === 'pending' ? 'queue' : task.status]++;
    });
    document.querySelectorAll('.office-pipe').forEach(function (bar) {
      bar.textContent = ['접수 ' + counts.todo, '진행 ' + counts.doing,
        HQDB.getMode() !== 'local' ? '결재함 미연동' : '결재함 ' + counts.queue,
        '완료 ' + counts.done].join('  →  ');
    });
    var html = boardMarkup();
    if (el.board) el.board.innerHTML = html;
    if (el.boardWide) el.boardWide.innerHTML = html;
  }

  /** 작업실 상단 통계 */
  function renderWorkStats() {
    if (!state || !el.workTodo) return;
    var c = { todo: 0, doing: 0, done: 0 };
    (state.tasks || []).forEach(function (t) { c[t.status] = (c[t.status] || 0) + 1; });
    el.workTodo.textContent = String(c.todo);
    if (el.workDoing) el.workDoing.textContent = String(c.doing);
    if (el.workDone) el.workDone.textContent = String(c.done);
  }

  function reviewActions(t) {
    if (HQDB.getMode() !== 'local' || t.status !== 'doing') return '';
    if (t.review && t.review.stage === 'pending') {
      return '<button type="button" data-act="approve">승인</button><button type="button" data-act="reject">반려</button>';
    }
    return '<button type="button" data-act="submit">결재 상신</button>';
  }

  function reviewTask(task, action) {
    if (HQDB.getMode() !== 'local' || task.status !== 'doing') return;
    var review = task.review || { version: 0 };
    if ((action === 'submit') === (review.stage === 'pending')) return;
    var reason = '';
    if (action === 'reject') {
      reason = (window.prompt('수정이 필요한 내용을 입력해 주세요.') || '').trim();
      if (!reason) return;
    }
    commit(function () {
      var version = review.version + (action === 'submit' ? 1 : 0);
      var stage = {submit: 'pending', approve: 'approved', reject: 'rejected'}[action];
      task.review = {version: version, stage: stage, reason: reason};
      if (action === 'approve') task.status = 'done';
      task.updatedAt = nowIso();
      pushActivity(state, 'task', task.title + ' v' + version + ' · ' +
        {submit: '결재 상신', approve: '승인', reject: '반려'}[action] + (reason ? ' · ' + reason : ''));
    });
  }

  function boardMarkup() {
    return LANES.map(function (lane) {
      var tasks = state.tasks.filter(function (t) { return t.status === lane.id; });
      var cards = tasks.map(function (t) {
        var m = findMember(t.assigneeId);
        return '<article class="tcard" draggable="true" data-task="' + esc(t.id) + '">' +
          '<div class="tcard__title">' + esc(t.title) + '</div>' +
          '<div class="tcard__meta">' +
            (m ? '<span class="tcard__who" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
                 '<span class="tcard__name">' + esc(m.name) + '</span>'
               : '<span class="tcard__name">담당 미정</span>') +
          '</div>' +
          (t.review ? '<small>v' + esc(String(t.review.version)) + ' · ' + esc(({pending:'결재 대기',approved:'승인',rejected:'반려',reopened:'재개'})[t.review.stage] || '') + ' ' + esc(t.review.reason || '') + '</small>' : '') +
          '<div class="review-actions">' + reviewActions(t) + '</div>' +
          '<div class="tcard__actions">' +
            (lane.id !== 'todo' ? '<button type="button" data-act="back" title="이전 단계" aria-label="이전 단계">‹</button>' : '') +
            (lane.id !== 'done' ? '<button type="button" data-act="next" title="다음 단계" aria-label="다음 단계">›</button>' : '') +
            '<button type="button" data-act="del" title="삭제" aria-label="삭제">✕</button>' +
          '</div>' +
        '</article>';
      }).join('');
      return '<section class="lane lane--' + lane.id + '" data-lane="' + lane.id + '">' +
        '<header class="lane__head"><span class="lane__dot"></span><h3>' + lane.label + '</h3><span class="lane__n">' + tasks.length + '</span></header>' +
        '<div class="lane__body">' + (cards || '<p class="lane__empty">비어 있음</p>') + '</div>' +
      '</section>';
    }).join('') + '<p class="board__hint">카드를 끌어 옮기거나 › 버튼으로 단계를 바꿀 수 있습니다.</p>';
  }

  function renderCounts() {
    if (el.chatCount) el.chatCount.textContent = String(state.messages.length);
    if (el.chatJumpN) el.chatJumpN.textContent = String(state.messages.length);
    if (el.boardCount) el.boardCount.textContent = String(state.tasks.filter(function (t) { return t.status !== 'done'; }).length);
  }

  function renderMemberSelects() {
    var assignable = state.members.filter(function(m){return ['jihun','gpt','pickle1','pickle2'].indexOf(m.id)>=0;});
    var sig = state.members.map(function (m) { return m.id + ':' + m.name; }).join('|');
    if (sig === ui.senderSig) return;
    ui.senderSig = sig;

    if (el.senderSelect) {
      el.senderSelect.innerHTML = state.members.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + (m.role ? ' · ' + esc(m.role) : '') + '</option>';
      }).join('');
      el.senderSelect.value = findMember(ui.lastSenderId) ? ui.lastSenderId : (state.members[0] && state.members[0].id);
    }
    if (el.taskAssignee) {
      el.taskAssignee.innerHTML = assignable.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>';
      }).join('');
      if (findMember(ui.lastAssignee)) el.taskAssignee.value = ui.lastAssignee;
    }
    if (el.taskAssignee2) {
      el.taskAssignee2.innerHTML = el.taskAssignee ? el.taskAssignee.innerHTML : '';
      if (findMember(ui.lastAssignee)) el.taskAssignee2.value = ui.lastAssignee;
    }
    if (el.memoSender) {
      var keep = el.memoSender.value;
      el.memoSender.innerHTML = state.members.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + (m.role ? ' · ' + esc(m.role) : '') + '</option>';
      }).join('');
      el.memoSender.value = findMember(keep) ? keep : (findMember(OWNER_ID) ? OWNER_ID : (state.members[0] && state.members[0].id));
    }
  }

  function renderMentionButtons() {
    if (!el.mentionBtns) return;
    el.mentionBtns.innerHTML = MENTIONS.map(function (mn) {
      return '<button type="button" data-mention="' + esc(mn.key) + '">' + esc(mn.key) + '</button>';
    }).join('');
  }

  /* ─────────────────────── 회의 소집 ─────────────────────── */
  function setMember(id, patch, text, kind) {
    commit(function (s) {
      var m = s.members.filter(function (x) { return x.id === id; })[0];
      if (!m) return;
      Object.assign(m, patch);
      m.updatedAt = nowIso();
      if (text) pushActivity(s, kind || 'move', text);
    }, { zone: ROOM_ZONE[patch.room] || 'strategy', avatar: id });
  }

  function conveneMeeting(autoEndMs) {
    if (!state) return;
    if (ui.meeting) { endMeeting(); return; }
    ui.meeting = true;
    setMeetingBtn(true);
    pushActivity(state, 'system', '회의가 소집되었습니다 · 대회의실');
    renderActivity();
    state.members.forEach(function (m, i) {
      setTimeout(function () {
        if (!ui.meeting) return;
        setMember(m.id, { status: 'meeting', room: 'strategy' }, m.name + '님이 대회의실로 이동했습니다');
      }, 160 + i * 230);
    });
    if (autoEndMs) {
      clearTimeout(ui.meetTimer);
      ui.meetTimer = setTimeout(function () { endMeeting(true); }, autoEndMs);
    }
  }

  function endMeeting(fromTimer) {
    if (!ui.meeting) return;
    ui.meeting = false;
    clearTimeout(ui.meetTimer);
    ui.meetTimer = null;
    setMeetingBtn(false);
    pushActivity(state, 'system', '회의가 끝났습니다. 각자 자리로 복귀합니다');
    renderActivity();
    state.members.forEach(function (m, i) {
      setTimeout(function () {
        if (ui.meeting) return;
        var home = HOME_ROOM[m.id] || 'ops';
        setMember(m.id, { status: 'busy', room: home }, m.name + '님이 ' + roomOf({ room: home }).ko + '(으)로 복귀했습니다');
      }, 140 + i * 210);
    });
  }

  function setMeetingBtn(on) {
    $$('[data-meeting-btn]').forEach(function (btn) {
      btn.classList.toggle('is-on', on);
      var l = btn.querySelector('.btn__label');
      if (l) l.textContent = on ? '회의 종료' : '회의 소집';
      var i = btn.querySelector('.btn__ico');
      if (i) i.textContent = on ? '🛑' : '🗣️';
    });
  }

  /* ─────────────────────── 이벤트 ─────────────────────── */
  function bindEvents() {
    renderMentionButtons();

    el.connBtn.addEventListener('click', openDbDialog);
    el.demoBtn.addEventListener('click', runDemo);
    el.addMemberBtn.addEventListener('click', function () { openMemberDialog(null); });
    $$('[data-meeting-btn]').forEach(function (b) {
      b.addEventListener('click', function () { conveneMeeting(0); });
    });
    var expandBtn = $('#expandBtn');
    if (expandBtn) {
      expandBtn.addEventListener('click', function () {
        var layout = $('.layout');
        if (!layout) return;
        var on = layout.classList.toggle('is-expand');
        expandBtn.textContent = on ? '◫ 기본 보기' : '⛶ 크게 보기';
        requestAnimationFrame(fit3d);
      });
    }

    /* 6개 탭 · 3D/도면 토글 */
    $$('.modebar__btn').forEach(function (b) {
      b.addEventListener('click', function () { setView(b.dataset.view); });
    });
    if (el.modebar) {
      el.modebar.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var list = $$('.modebar__btn');
        var i = list.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        var n = (i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length;
        list[n].focus();
        setView(list[n].dataset.view);
      });
    }
    if (el.mapModeToggle) {
      el.mapModeToggle.addEventListener('click', function (e) {
        var b = e.target.closest('[data-mapmode]');
        if (!b) return;
        applyMapMode(b.dataset.mapmode);
        toast(b.dataset.mapmode === '3d' ? '3D 오피스로 전환했습니다' : '도면 뷰로 전환했습니다');
      });
    }
    if (el.officeKeyToggle) {
      el.officeKeyToggle.addEventListener('click', function () {
        var shown = el.officeKeyToggle.getAttribute('aria-pressed') === 'true';
        el.officeKeyToggle.setAttribute('aria-pressed', String(!shown));
        el.officeKeyToggle.setAttribute('aria-label', shown ? 'API 키 보기' : 'API 키 숨기기');
        var key = $('#officeKey');
        if (key) key.type = shown ? 'password' : 'text';
      });
    }
    if (el.chatJump) {
      el.chatJump.addEventListener('click', function () {
        setTab('chat');
        el.panel.scrollIntoView({ behavior: 'smooth', block: 'end' });
        setTimeout(function () { el.chatInput.focus({ preventScroll: true }); }, 280);
      });
    }
    if (el.meetingForm) {
      el.meetingForm.addEventListener('submit', function (e) {
        e.preventDefault();
        sendMeetingMessage();
      });
    }
    if (el.crewGrid) {
      el.crewGrid.addEventListener('click', function (e) {
        var sb = e.target.closest('[data-set-status]');
        if (sb) { applyCrewStatus(sb.dataset.member, sb.dataset.setStatus); return; }
        var sv = e.target.closest('[data-task-save]');
        if (sv) { saveCrewTask(sv.dataset.taskSave); return; }
        var ed = e.target.closest('[data-edit]');
        if (ed) { ui.selected = ed.dataset.edit; renderRail(); openMemberDialog(ed.dataset.edit); }
      });
      el.crewGrid.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var inp = e.target.closest('[data-task-input]');
        if (!inp) return;
        e.preventDefault();
        saveCrewTask(inp.dataset.taskInput);
      });
    }
    if (el.memoForm) {
      el.memoForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitMemo();
      });
    }
    if (el.memoInput) {
      el.memoInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          submitMemo();
        }
      });
    }
    if (el.memoList) {
      el.memoList.addEventListener('click', function (e) {
        var d = e.target.closest('[data-del-memo]');
        if (d) deleteMemo(d.dataset.delMemo);
      });
    }

    el.memberList.addEventListener('click', function (e) {
      var edit = e.target.closest('[data-edit]');
      if (edit) { openMemberDialog(edit.dataset.edit); return; }
      var card = e.target.closest('.mcard');
      if (card) selectMember(card.dataset.id);
    });
    el.memberList.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var card = e.target.closest('.mcard');
      if (!card) return;
      e.preventDefault();
      openMemberDialog(card.dataset.id);
    });

    el.tabChat.addEventListener('click', function () { setTab('chat'); });
    el.tabBoard.addEventListener('click', function () { setTab('board'); });

    el.composer.addEventListener('submit', function (e) {
      e.preventDefault();
      sendMessage();
    });
    el.chatInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { hideMentionPop(); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
    el.chatInput.addEventListener('input', function () {
      autosize();
      updateMentionPop();
    });
    el.senderSelect.addEventListener('change', function () {
      ui.lastSenderId = el.senderSelect.value;
    });
    el.mentionBtns.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mention]');
      if (!b) return;
      insertMention(b.dataset.mention);
    });
    el.mentionPop.addEventListener('mousedown', function (e) {
      var b = e.target.closest('[data-mention]');
      if (!b) return;
      e.preventDefault();
      insertMention(b.dataset.mention);
    });
    document.addEventListener('click', function (e) {
      if (el.mentionPop && !el.mentionPop.hidden && !el.mentionPop.contains(e.target) && e.target !== el.chatInput) hideMentionPop();
    });

    el.taskForm.addEventListener('submit', function (e) {
      e.preventDefault();
      addTask(el.taskTitle, el.taskAssignee);
    });
    el.taskAssignee.addEventListener('change', function () { ui.lastAssignee = el.taskAssignee.value; });
    if (el.taskForm2) {
      el.taskForm2.addEventListener('submit', function (e) {
        e.preventDefault();
        addTask(el.taskTitle2, el.taskAssignee2);
      });
    }
    if (el.taskAssignee2) {
      el.taskAssignee2.addEventListener('change', function () { ui.lastAssignee = el.taskAssignee2.value; });
    }

    bindBoardEvents(el.board);
    if (el.boardWide) bindBoardEvents(el.boardWide);

    $$('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        var d = document.getElementById(b.dataset.close);
        if (d && d.open) d.close();
      });
    });

    $$('input[name="dbmode"]', el.dbForm).forEach(function (r) {
      r.addEventListener('change', syncModeFields);
    });
    $('#testBtn').addEventListener('click', testConnection);
    $('#applyBtn').addEventListener('click', applyConnection);
    $('#resetBtn').addEventListener('click', resetDemo);

    $('#mSave').addEventListener('click', saveMember);
    $('#mDelete').addEventListener('click', deleteMember);
    $('#mColors').addEventListener('click', function (e) {
      var b = e.target.closest('[data-color]');
      if (!b) return;
      ui.editColor = b.dataset.color;
      $$('#mColors [data-color]').forEach(function (x) { x.classList.toggle('is-on', x.dataset.color === ui.editColor); });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') hideMentionPop();
    });
  }

  function setTab(tab) {
    ui.tab = tab;
    var chat = tab === 'chat';
    el.tabChat.classList.toggle('is-active', chat);
    el.tabBoard.classList.toggle('is-active', !chat);
    el.tabChat.setAttribute('aria-selected', String(chat));
    el.tabBoard.setAttribute('aria-selected', String(!chat));
    el.viewChat.hidden = !chat;
    el.viewBoard.hidden = chat;
    if (chat) {
      el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
      el.chatInput.focus({ preventScroll: true });
    }
  }

  /* ─────────────────────── 채팅 동작 ─────────────────────── */
  function autosize() {
    var t = el.chatInput;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 150) + 'px';
  }

  function currentSender() {
    return findMember(el.senderSelect.value) || state.members[0];
  }

  var lastSentSig = '';
  var lastSentAt = 0;

  function sendMessage() {
    if (!state) return;
    var text = el.chatInput.value.trim();
    if (!text) return;
    var author = currentSender();
    if (!author) return;
    var now = Date.now();
    var sig = author.id + '|' + text;
    if (sig === lastSentSig && now - lastSentAt < 2500) return;
    lastSentSig = sig;
    lastSentAt = now;

    el.chatInput.value = '';
    autosize();
    hideMentionPop();
    if (el.sendBtn) {
      el.sendBtn.disabled = true;
      setTimeout(function () { if (el.sendBtn) el.sendBtn.disabled = false; }, 550);
    }

    commit(function (s) {
      s.messages.push({ id: 'msg_' + uid(), authorId: author.id, text: text, at: nowIso(), room: author.room || 'ops' });
      pushActivity(s, 'message', author.name + '님이 메시지를 보냈습니다');
    }, { zone: ROOM_ZONE[author.room] || 'ops', avatar: author.id });
    ui.lastSenderId = author.id;
    el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    el.chatInput.focus({ preventScroll: true });
  }

  function insertMention(key) {
    var t = el.chatInput;
    var val = t.value;
    var caret = t.selectionStart == null ? val.length : t.selectionStart;
    var before = val.slice(0, caret).replace(/@[^\s@]*$/, '');
    var after = val.slice(caret);
    var needsSpace = before.length > 0 && !/\s$/.test(before);
    t.value = before + (needsSpace ? ' ' : '') + key + ' ' + after.replace(/^\s+/, '');
    var pos = (before + (needsSpace ? ' ' : '') + key + ' ').length;
    t.setSelectionRange(pos, pos);
    t.focus({ preventScroll: true });
    hideMentionPop();
    autosize();
  }

  function updateMentionPop() {
    if (!el.mentionPop) return;
    var t = el.chatInput;
    var caret = t.selectionStart == null ? t.value.length : t.selectionStart;
    var before = t.value.slice(0, caret);
    var m = before.match(/@([^\s@]*)$/);
    if (!m) { hideMentionPop(); return; }
    var q = m[1].toLowerCase();
    var list = MENTIONS.filter(function (mn) {
      return !q || mn.key.slice(1).toLowerCase().indexOf(q) === 0;
    });
    if (!list.length) { hideMentionPop(); return; }
    el.mentionPop.innerHTML = list.map(function (mn) {
      return '<button type="button" data-mention="' + esc(mn.key) + '"><span>' + esc(mn.key) + '</span><small>' + esc(mn.desc) + '</small></button>';
    }).join('');
    el.mentionPop.hidden = false;
  }

  function hideMentionPop() {
    if (el.mentionPop) el.mentionPop.hidden = true;
  }

  /* ─────────────────────── 업무 보드 동작 ─────────────────────── */
  function addTask(titleEl, assignEl) {
    titleEl = titleEl || el.taskTitle;
    assignEl = assignEl || el.taskAssignee;
    if (!titleEl) return;
    var title = titleEl.value.trim();
    if (!title) { titleEl.focus(); return; }
    var assigneeId = assignEl ? assignEl.value : '';
    commit(function (s) {
      s.tasks.push({ id: 'task_' + uid(), title: title, status: 'todo', assigneeId: assigneeId, createdAt: nowIso(), updatedAt: nowIso() });
      var m = findMember(assigneeId);
      pushActivity(s, 'task', (m ? m.name : '담당자') + '님 업무가 추가되었습니다 · ' + title);
    });
    ui.lastAssignee = assigneeId;
    titleEl.value = '';
    titleEl.focus();
    toast('업무를 추가했습니다');
  }

  function moveTask(id, status) {
    if (!status || LANES.every(function (l) { return l.id !== status; })) return;
    var task = state.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task || task.status === status) return;
    if (task.review && (task.review.stage === 'pending' || (task.review.stage === 'rejected' && status === 'done'))) { toast('결재 대기 중입니다. 승인 또는 반려를 선택해 주세요.'); return; }
    var laneLabel = (LANES.filter(function (l) { return l.id === status; })[0] || {}).label || status;
    commit(function (s) {
      var t = s.tasks.filter(function (x) { return x.id === id; })[0];
      if (!t) return;
      if (t.review && t.review.stage === 'approved') t.review = {version: t.review.version, stage: 'reopened'};
      t.status = status;
      t.updatedAt = nowIso();
      pushActivity(s, 'task', '업무가 ' + laneLabel + '(으)로 이동 · ' + t.title);
    }, { zone: 'ops' });
  }

  function removeTask(id) {
    var task = state.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task) return;
    if (HQDB.getMode() === 'office_api') {
      toast('AWS API 모드에는 업무 삭제 API가 없습니다. 서버에서 처리해 주세요.');
      return;
    }
    if (!window.confirm('이 업무를 삭제할까요?\n\n' + task.title)) return;
    commit(function (s) {
      s.tasks = s.tasks.filter(function (t) { return t.id !== id; });
      pushActivity(s, 'task', '업무가 삭제되었습니다 · ' + task.title);
    });
    toast('업무를 삭제했습니다');
  }

  /* ─────────────────────── 멤버 편집 ─────────────────────── */
  function buildMemberSelects() {
    $('#mRoom').innerHTML = ROOMS.filter(function (r, i, a) {
      return a.map(function (x) { return x.zone; }).indexOf(r.zone) === i || r.id === 'rnd';
    }).map(function (r) {
      return '<option value="' + r.id + '">' + esc(r.no + ' · ' + r.ko) + '</option>';
    }).join('');
    $('#mStatus').innerHTML = Object.keys(STATUS).map(function (k) {
      return '<option value="' + k + '">' + STATUS[k].icon + ' ' + STATUS[k].label + '</option>';
    }).join('');
    $('#mColors').innerHTML = COLORS.map(function (c) {
      return '<button type="button" data-color="' + c.id + '" style="--c:' + c.v + '" title="' + c.id + '" aria-label="' + c.id + ' 색상"></button>';
    }).join('');
  }

  function openMemberDialog(id) {
    buildMemberSelects();
    var m = id ? findMember(id) : null;
    ui.editingId = m ? m.id : null;
    ui.editColor = m ? (COLOR[m.color] ? m.color : 'slate') : 'mint';
    $('#memberTitle').textContent = m ? '멤버 편집' : '멤버 추가';
    $('#mName').value = m ? m.name : '';
    $('#mRole').value = m ? m.role : '';
    $('#mHandle').value = m ? m.handle : '';
    $('#mInitials').value = m ? (m.initials || '') : '';
    $('#mRoom').value = m ? m.room : 'ops';
    $('#mStatus').value = m ? m.status : 'waiting';
    $('#mTask').value = m ? m.task : '';
    $('#mDelete').hidden = !m;
    $$('#mColors [data-color]').forEach(function (b) { b.classList.toggle('is-on', b.dataset.color === ui.editColor); });
    el.memberDialog.showModal();
    setTimeout(function () { $('#mName').focus(); }, 30);
  }

  function saveMember() {
    var name = $('#mName').value.trim();
    if (!name) { toast('이름을 입력해 주세요'); $('#mName').focus(); return; }
    var status = $('#mStatus').value;
    var room = $('#mRoom').value;
    if (status === 'meeting') room = 'strategy';
    else if (status === 'idle' || status === 'away') room = 'lounge';
    var data = {
      name: name,
      role: $('#mRole').value.trim(),
      handle: $('#mHandle').value.trim(),
      initials: ($('#mInitials').value.trim() || initialsOf(name)).slice(0, 2),
      room: room,
      status: status,
      task: $('#mTask').value.trim(),
      color: ui.editColor,
      updatedAt: nowIso()
    };
    if (ui.editingId) {
      var prev = findMember(ui.editingId);
      if (!prev) return;
      var prevRoom = prev.room, prevStatus = prev.status;
      commit(function (s) {
        var m = s.members.filter(function (x) { return x.id === ui.editingId; })[0];
        if (!m) return;
        Object.assign(m, data);
        if (prevRoom !== data.room) pushActivity(s, 'move', m.name + '님이 ' + roomOf(m).ko + '(으)로 이동했습니다');
        else if (prevStatus !== data.status) pushActivity(s, 'member', m.name + '님 상태 · ' + statusOf(m).label);
        else pushActivity(s, 'member', m.name + '님 프로필이 갱신되었습니다');
      }, { zone: ROOM_ZONE[data.room] || 'ops', avatar: ui.editingId });
      toast('저장했습니다');
    } else {
      if (HQDB.getMode() === 'office_api') {
        toast('AWS API 모드에서는 멤버 추가가 서버에 반영되지 않습니다. 서버에서 등록해 주세요.');
      }
      var newId = 'member_' + uid();
      ui.lastSenderId = newId;
      ui.senderSig = '';
      commit(function (s) {
        s.members.push(Object.assign({ id: newId }, data));
        pushActivity(s, 'member', data.name + '님이 ' + roomOf(data).ko + '에 합류했습니다');
      }, { zone: ROOM_ZONE[data.room] || 'ops', avatar: newId });
      toast('멤버를 추가했습니다');
    }
    el.memberDialog.close();
  }

  function deleteMember() {
    var m = findMember(ui.editingId);
    if (!m) return;
    if (state.members.length <= 1) { toast('최소 한 명은 남겨야 합니다'); return; }
    if (HQDB.getMode() === 'office_api') {
      toast('AWS API 모드에는 멤버 삭제 API가 없습니다. 서버에서 처리해 주세요.');
      return;
    }
    if (!window.confirm(m.name + ' 님을 명부에서 제외할까요?\n\n남은 업무는 "담당 미정"으로 표시됩니다.')) return;
    commit(function (s) {
      s.members = s.members.filter(function (x) { return x.id !== m.id; });
      pushActivity(s, 'member', m.name + '님이 명부에서 제외되었습니다');
    });
    el.memberDialog.close();
    toast('명부에서 제외했습니다');
  }

  /* ─────────────────────── DB 설정 ─────────────────────── */
  function openDbDialog() {
    var cfg = HQDB.getConfig();
    $$('input[name="dbmode"]', el.dbForm).forEach(function (r) { r.checked = r.value === cfg.mode; });
    $('#officeUrl').value = (cfg.office && cfg.office.baseUrl) || '';
    $('#officeKey').value = (cfg.office && cfg.office.key) || '';
    $('#officePoll').value = (cfg.office && cfg.office.pollMs) || 2000;
    $('#sbUrl').value = cfg.supabase.url || '';
    $('#sbKey').value = cfg.supabase.key || '';
    $('#sbTable').value = cfg.supabase.table || 'hq_state';
    $('#sbRow').value = cfg.supabase.rowId || 'main';
    $('#fbUrl').value = cfg.firebase.url || '';
    $('#fbPath').value = cfg.firebase.path || 'hq';
    el.dbStatus.hidden = true;
    el.dbStatus.className = 'dlg__status';
    syncModeFields();
    el.dbDialog.showModal();
  }

  function syncModeFields() {
    var mode = ($$('input[name="dbmode"]', el.dbForm).filter(function (r) { return r.checked; })[0] || {}).value || 'local';
    $('#officeFields').hidden = mode !== 'office_api';
    $('#sbFields').hidden = mode !== 'supabase';
    $('#fbFields').hidden = mode !== 'firebase';
  }

  function collectDbForm() {
    var mode = ($$('input[name="dbmode"]', el.dbForm).filter(function (r) { return r.checked; })[0] || {}).value || 'local';
    return {
      mode: mode,
      office: {
        baseUrl: $('#officeUrl').value.trim().replace(/\/+$/, ''),
        key: $('#officeKey').value.trim(),
        pollMs: Number($('#officePoll').value) || 2000
      },
      supabase: {
        url: $('#sbUrl').value.trim(),
        key: $('#sbKey').value.trim(),
        table: $('#sbTable').value.trim() || 'hq_state',
        rowId: $('#sbRow').value.trim() || 'main'
      },
      firebase: {
        url: $('#fbUrl').value.trim(),
        path: $('#fbPath').value.trim() || 'hq'
      }
    };
  }

  function dbStatusLine(kind, text) {
    el.dbStatus.hidden = false;
    el.dbStatus.className = 'dlg__status ' + kind;
    el.dbStatus.textContent = text;
  }

  function validateDb(cfg) {
    if (cfg.mode === 'office_api') {
      if (!cfg.office.baseUrl) return 'AWS 서버 Base URL을 입력해 주세요. (예: https://15-165-23-228.sslip.io)';
      if (!/^https?:\/\//i.test(cfg.office.baseUrl)) return 'Base URL은 http:// 또는 https:// 로 시작해야 합니다.';
      if (!cfg.office.key) return 'x-api-key를 입력해 주세요.';
      return '';
    }
    if (cfg.mode === 'supabase' && (!cfg.supabase.url || !cfg.supabase.key)) return 'Supabase URL과 anon key를 모두 입력해 주세요.';
    if (cfg.mode === 'firebase' && !cfg.firebase.url) return 'Firebase RTDB URL을 입력해 주세요.';
    return '';
  }

  function testConnection() {
    var cfg = collectDbForm();
    var bad = validateDb(cfg);
    if (bad) { dbStatusLine('err', bad); return; }
    dbStatusLine('wait', '연결 확인 중…');
    $('#testBtn').disabled = true;
    HQDB.test(cfg).then(function (r) {
      dbStatusLine(r.ok ? 'ok' : 'err', (r.ok ? '연결 성공 · ' : '연결 실패 · ') + r.detail);
    }).catch(function (e) {
      dbStatusLine('err', '연결 실패 · ' + e.message);
    }).then(function () { $('#testBtn').disabled = false; });
  }

  function applyConnection() {
    var cfg = collectDbForm();
    var bad = validateDb(cfg);
    if (bad) { dbStatusLine('err', bad); return; }

    $('#applyBtn').disabled = true;
    dbStatusLine('wait', '연결하고 데이터를 동기화하는 중…');
    HQDB.apply(cfg).then(function (r) {
      if (!r.ok) { dbStatusLine('err', '적용 실패 · ' + r.error); return; }
      if (r.doc && r.doc.members) {
        if (cfg.mode === 'office_api') {
          state = normalize(clone(r.doc));   // 서버가 원본 — 로컬 시드를 섞지 않는다
          seedActivityFromDoc(state);
        } else {
          state = normalize(mergeDocs(state, r.doc));
        }
      }
      return HQDB.save(state).then(function () {
        el.dbDialog.close();
        renderAll();
        toast(cfg.mode === 'local' ? '로컬 데모 모드로 전환했습니다'
          : cfg.mode === 'office_api' ? 'AWS 비서실 서버에 연결했습니다'
          : '실시간 DB에 연결했습니다');
      });
    }).catch(function (e) {
      dbStatusLine('err', '적용 실패 · ' + e.message);
    }).then(function () { $('#applyBtn').disabled = false; });
  }

  function resetDemo() {
    if (!window.confirm('이 브라우저의 데모 데이터를 처음 상태로 되돌릴까요?\n(실시간 DB에 연결된 경우에는 화면의 데이터가 다시 저장됩니다.)')) return;
    HQDB.resetLocal();
    state = seedState();
    avatarNodes = {};
    ui.seatKey = {};
    if (el.actors) el.actors.innerHTML = '';
    renderAll();
    HQDB.save(state);
    el.dbDialog.close();
    toast('데모 데이터를 초기화했습니다');
  }

  /* ─────────────────────── 데모 시나리오 ─────────────────────── */
  function runDemo() {
    if (HQDB.getMode() !== 'local') { toast('데모 시나리오는 로컬 데모 모드에서만 실행됩니다'); return; }
    if (ui.demo) return;
    ui.demo = true;
    el.demoBtn.disabled = true;
    setTab('chat');

    var steps = [
      { delay: 500, run: function () {
        commit(function (s) {
          var m = s.members.filter(function (x) { return x.id === 'pickle1'; })[0];
          m.task = '회의 자료 정리 · R&D 합류 브리핑'; m.updatedAt = nowIso();
          s.messages.push({ id: 'msg_' + uid(), authorId: 'pickle1', text: '@전체 잠시 후 대회의실에서 주간 점검 회의 시작합니다. 자료 공유드렸습니다.', at: nowIso() });
          pushActivity(s, 'message', '피클 1님이 회의를 소집했습니다');
        }, { zone: 'ops', avatar: 'pickle1' });
      }},
      { delay: 900, run: function () { conveneMeeting(0); } },
      { delay: 1900, run: function () {
        commit(function (s) {
          var m = s.members.filter(function (x) { return x.id === 'claude'; })[0];
          m.task = '리서치 결과 브리핑'; m.updatedAt = nowIso();
          s.messages.push({ id: 'msg_' + uid(), authorId: 'claude', text: '@피클1 리서치 초안 3건 정리해서 회의실 스크린에 띄웠습니다. 검토 부탁드립니다.', at: nowIso() });
          pushActivity(s, 'message', 'Claude님이 메시지를 보냈습니다');
        }, { zone: 'strategy', avatar: 'claude' });
      }},
      { delay: 1600, run: function () {
        commit(function (s) {
          var m = s.members.filter(function (x) { return x.id === 'gpt'; })[0];
          m.task = '연동 테스트 결과 공유'; m.updatedAt = nowIso();
          s.messages.push({ id: 'msg_' + uid(), authorId: 'gpt', text: '@전체 AWS 비서실 API 연동 테스트 통과했습니다. 상태·채팅·업무 모두 정상입니다.', at: nowIso() });
          pushActivity(s, 'member', 'GPT님이 연동 결과를 공유했습니다');
        }, { zone: 'strategy', avatar: 'gpt' });
      }},
      { delay: 1500, run: function () {
        commit(function (s) {
          var t = s.tasks.filter(function (x) { return x.id === 't4'; })[0];
          if (t) { t.status = 'done'; t.updatedAt = nowIso(); }
          s.tasks.push({ id: 'task_' + uid(), title: '주간 점검 회의 액션 아이템 정리', status: 'doing', assigneeId: 'pickle2', createdAt: nowIso(), updatedAt: nowIso() });
          pushActivity(s, 'task', '회의 액션 아이템 업무가 추가되었습니다');
        }, { zone: 'strategy' });
      }},
      { delay: 1700, run: function () {
        commit(function (s) {
          var m = s.members.filter(function (x) { return x.id === 'pickle2'; })[0];
          m.task = '주간 전략 보고서 15시 공유'; m.updatedAt = nowIso();
          s.messages.push({ id: 'msg_' + uid(), authorId: 'pickle2', text: '@전체 회의 정리했습니다. 액션 아이템은 제가 15시까지 공유하겠습니다.', at: nowIso() });
          pushActivity(s, 'message', '피클 2님이 메시지를 보냈습니다');
        }, { zone: 'strategy', avatar: 'pickle2' });
      }},
      { delay: 1500, run: function () { endMeeting(true); } },
      { delay: 2100, run: function () {
        commit(function (s) {
          var m = s.members.filter(function (x) { return x.id === 'pickle1'; })[0];
          m.task = '회의 액션 아이템 실행 · 브리핑 반영'; m.updatedAt = nowIso();
          s.messages.push({ id: 'msg_' + uid(), authorId: 'pickle1', text: '@지훈 준비된 액션 아이템으로 오후 일정 정리해 두겠습니다.', at: nowIso() });
          pushActivity(s, 'member', '피클 1님이 자리로 복귀해 업무를 재개했습니다');
        }, { zone: 'ops', avatar: 'pickle1' });
        ui.demo = false;
        el.demoBtn.disabled = false;
        toast('데모 시나리오가 끝났습니다');
      }}
    ];

    var i = 0;
    (function next() {
      if (i >= steps.length) return;
      var st = steps[i++];
      setTimeout(function () { st.run(); next(); }, st.delay);
    })();
  }

  /* ══════════════════════════════════════════════════════════
     V2 — 3D 오피스 · 6개 탭 · 회의실/비서현황/AI 한도/메모
     ══════════════════════════════════════════════════════════ */

  /* ── 3D / 도면 모드 ── */
  function readMapMode() {
    try {
      var v = localStorage.getItem('pickle-hq:mapmode:v1');
      return v === 'plan' ? 'plan' : '3d';
    } catch (e) { return '3d'; }
  }

  /** 3D 이미지를 floor 안에 비율 그대로(contain) 넣고, 캐릭터 층을 같은 사각형에 맞춘다. */
  function fit3d() {
    if (!el.floor || !el.floor3d) return;
    var W = el.floor.clientWidth, H = el.floor.clientHeight;
    if (!W || !H) return;
    var ratio = IMG3D.w / IMG3D.h;
    var w = W, h = W / ratio;
    if (h > H) { h = H; w = H * ratio; }
    w = Math.round(w); h = Math.round(h);
    var l = Math.round((W - w) / 2), t = Math.round((H - h) / 2);
    el.floor3d.style.left = l + 'px';
    el.floor3d.style.top = t + 'px';
    el.floor3d.style.width = w + 'px';
    el.floor3d.style.height = h + 'px';

    if (!el.actors) return;
    if (ui.mapMode === '3d') {
      el.actors.style.left = l + 'px';
      el.actors.style.top = t + 'px';
      el.actors.style.width = w + 'px';
      el.actors.style.height = h + 'px';
      el.actors.style.right = 'auto';
      el.actors.style.bottom = 'auto';
      el.actors.style.setProperty('--avaW', Math.max(20, Math.round(w * 0.046)) + 'px');
    } else {
      ['left', 'top', 'width', 'height', 'right', 'bottom'].forEach(function (k) { el.actors.style[k] = ''; });
      el.actors.style.removeProperty('--avaW');
    }
  }

  function applyMapMode(mode, silent) {
    ui.mapMode = '3d';
    if (el.floor) {
      el.floor.classList.toggle('floor--3d', ui.mapMode === '3d');
      el.floor.classList.toggle('floor--plan', ui.mapMode === 'plan');
    }
    if (el.floor3d) el.floor3d.hidden = ui.mapMode !== '3d';
    if (el.plan) el.plan.hidden = ui.mapMode !== 'plan';
    var pill = $('.hpill');
    if (pill) pill.textContent = ui.mapMode === '3d' ? '3D' : '도면';
    $$('#mapModeToggle button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.mapmode === ui.mapMode);
      b.setAttribute('aria-pressed', String(b.dataset.mapmode === ui.mapMode));
    });
    if (!silent) {
      try { localStorage.setItem('pickle-hq:mapmode:v1', ui.mapMode); } catch (e) {}
    }
    fit3d();
    renderFloor();
  }

  function buildBadges() {
    if (!el.badges3d) return;
    el.badges3d.innerHTML = BADGES_3D.map(function (b) {
      return '<span class="badge3d" style="left:' + b.x + '%;top:' + b.y + '%;--c:' + b.color +
        (b.delay ? ';animation-delay:' + b.delay : '') + '">' +
        '<i></i>' + esc(b.label) + '<u>' + esc(b.sub) + '</u></span>';
    }).join('');
  }

  /* ── 탭 전환 ── */
  var VIEW_INFO = {
    map:     { rail: true },
    meeting: { rail: false },
    work:    { rail: false },
    crew:    { rail: false },
    quota:   { rail: false },
    memo:    { rail: false }
  };

  function setView(name) {
    if (!VIEW_INFO[name]) name = 'map';
    ui.view = name;
    if (el.app) el.app.dataset.view = name;
    if (el.layout) el.layout.dataset.view = name;
    $$('.modebar__btn').forEach(function (b) {
      var on = b.dataset.view === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) { try { b.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }
    });
    $$('.view').forEach(function (v) { v.hidden = v.dataset.view !== name; });
    var showRail = !!VIEW_INFO[name].rail;
    if (el.rail) el.rail.hidden = !showRail;
    if (el.layout) el.layout.classList.toggle('is-norail', !showRail);
    try { localStorage.setItem('pickle-hq:view:v1', name); } catch (e) {}
    if (name === 'map') {
      requestAnimationFrame(function () { fit3d(); renderFloor(); });
    }
    if (el.panel) el.panel.hidden = false;
  }

  /* ── 공통 유틸 ── */
  function relTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var diff = Math.max(0, Date.now() - d.getTime());
    var min = Math.floor(diff / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return min + '분 전';
    var h = Math.floor(min / 60);
    if (h < 24) return h + '시간 전';
    return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + fmtTime(iso);
  }

  function todayMsgCounts() {
    var today = new Date().toDateString();
    var out = {};
    (state.messages || []).forEach(function (msg) {
      if (!msg.at || new Date(msg.at).toDateString() !== today) return;
      out[msg.authorId] = (out[msg.authorId] || 0) + 1;
    });
    return out;
  }

  /** 서버(AWS) 스냅샷을 처음 받았을 때, 이미 쌓여 있던 메시지·업무·상태로 활동 기록을 채운다. */
  function seedActivityFromDoc(doc) {
    if (!doc || (doc.activity || []).length) return doc;
    var acts = [];
    (doc.messages || []).slice(-14).forEach(function (msg) {
      if (!msg.at) return;
      var m = memberIn(doc, msg.authorId);
      var text = String(msg.text || '').replace(/\s+/g, ' ');
      acts.push({
        id: 'seed_msg_' + msg.id, kind: 'message', at: msg.at,
        text: (m ? m.name : '시스템') + '님 메시지 · ' + (text.length > 42 ? text.slice(0, 42) + '…' : text)
      });
    });
    (doc.tasks || []).forEach(function (t) {
      if (!t.updatedAt) return;
      var who = memberIn(doc, t.assigneeId);
      var lane = (LANES.filter(function (l) { return l.id === t.status; })[0] || {}).label || t.status;
      acts.push({
        id: 'seed_task_' + t.id, kind: 'task', at: t.updatedAt,
        text: '업무 ' + lane + ' · ' + String(t.title || '').slice(0, 40) + (who ? ' (' + who.name + ')' : '')
      });
    });
    (doc.members || []).forEach(function (m) {
      if (!m.updatedAt) return;
      acts.push({ id: 'seed_mem_' + m.id, kind: 'member', at: m.updatedAt, text: m.name + '님 · ' + statusOf(m).label + ' · ' + roomOf(m).ko });
    });
    acts.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
    doc.activity = acts.slice(-26);
    return doc;
  }

  /* ── 회의실 ── */
  function strategyMessages() {
    return (state.messages || []).filter(function (msg) {
      return msg.room === 'strategy' || /회의|안건/.test(String(msg.text || ''));
    }).slice(-30);
  }

  function renderMeeting() {
    if (!state || !el.meetingAgenda) return;

    var present = state.members.filter(function (m) { return m.status === 'meeting'; });
    if (el.meetPeopleN) el.meetPeopleN.textContent = present.length + '/' + state.members.length;
    if (el.meetCap) el.meetCap.textContent = present.length ? '참석 ' + present.length + '명' : '대기 중 — 회의 소집 전';
    if (el.meetLive) el.meetLive.classList.toggle('is-off', !present.length);
    if (el.meetingPeople) {
      el.meetingPeople.innerHTML = state.members.map(function (m) {
        var inRoom = m.status === 'meeting';
        return '<span class="mperson' + (inRoom ? ' is-in' : '') + '" style="--c:' + colorOf(m) + '" title="' + esc(m.name + ' · ' + statusOf(m).label) + '">' +
          '<span class="mperson__ch">' + charSvg(m) + '</span><b>' + esc(m.name) + '</b></span>';
      }).join('');
    }

    var doing = (state.tasks || []).filter(function (t) { return t.status === 'doing'; });
    var todo = (state.tasks || []).filter(function (t) { return t.status === 'todo'; });
    var agenda = doing.concat(todo).slice(0, 6);
    if (el.meetAgendaN) el.meetAgendaN.textContent = String(agenda.length);
    el.meetingAgenda.innerHTML = agenda.length ? agenda.map(function (t, i) {
      var m = findMember(t.assigneeId);
      return '<li><span class="agenda__no">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<div class="agenda__tx"><b>' + esc(t.title) + '</b><i>' +
        (m ? '담당 ' + esc(m.name) : '담당 미정') + ' · ' + esc(relTime(t.updatedAt)) + '</i></div>' +
        '<em class="' + (t.status === 'todo' ? 'is-todo' : '') + '">' + (t.status === 'doing' ? '진행 중' : '할 일') + '</em></li>';
    }).join('') : '<li class="agenda__empty">진행 중 업무가 없습니다. 아래 회의실 메시지로 안건을 남겨 보세요.</li>';

    var msgs = strategyMessages();
    if (el.meetMsgN) el.meetMsgN.textContent = String(msgs.length);
    if (el.meetingLog) {
      el.meetingLog.innerHTML = msgs.length ? msgs.map(function (msg) {
        var m = msg.authorId === 'system' ? null : findMember(msg.authorId);
        return '<div class="mrow' + (m ? '' : ' mrow--sys') + '">' +
          (m ? '<span class="mrow__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' : '') +
          '<div class="mrow__b"><div class="mrow__meta"><b>' + (m ? esc(m.name) : '시스템') + '</b>' +
          '<time>' + fmtTime(msg.at) + '</time></div>' +
          '<div class="mrow__tx">' + renderText(msg.text) + '</div></div></div>';
      }).join('') : '<p class="agenda__empty">아직 회의실 메시지가 없습니다.</p>';
      el.meetingLog.scrollTop = el.meetingLog.scrollHeight;
    }
  }

  function sendMeetingMessage() {
    if (!state || !el.meetingInput) return;
    var text = el.meetingInput.value.trim();
    if (!text) return;
    var author = currentSender() || findMember(OWNER_ID);
    if (!author) return;
    commit(function (s) {
      s.messages.push({ id: 'msg_' + uid(), authorId: author.id, text: text, at: nowIso(), room: 'strategy' });
      pushActivity(s, 'message', author.name + '님이 대회의실에 안건을 남겼습니다');
    }, { zone: 'strategy', avatar: author.id });
    el.meetingInput.value = '';
    el.meetingInput.focus();
  }

  /* ── 비서현황 ── */
  function renderCrew() {
    if (!state || !el.crewGrid) return;
    var counts = todayMsgCounts();
    var st = { active: 0, meeting: 0, idle: 0 };
    state.members.forEach(function (m) {
      if (m.status === 'busy' || m.status === 'online') st.active++;
      else if (m.status === 'meeting') st.meeting++;
      else if (m.status === 'idle' || m.status === 'away') st.idle++;
    });
    if (el.crewActive) el.crewActive.textContent = String(st.active + st.meeting) + '/' + state.members.length;
    if (el.crewMeeting) el.crewMeeting.textContent = String(st.meeting);
    if (el.crewIdle) el.crewIdle.textContent = String(st.idle);

    el.crewGrid.innerHTML = state.members.map(function (m) {
      var s = statusOf(m), roomKo = locOf(m);
      var doing = (state.tasks || []).filter(function (t) { return t.assigneeId === m.id && t.status === 'doing'; }).length;
      var quick = ['busy', 'approval', 'meeting', 'idle', 'away'].map(function (k) {
        return '<button type="button" data-set-status="' + k + '" data-member="' + esc(m.id) + '" class="' + (m.status === k ? 'is-on' : '') + '" title="' + esc(STATUS[k].label) + '(으)로 변경">' +
          STATUS[k].icon + ' ' + STATUS[k].label + '</button>';
      }).join('');
      return '<article class="ccard' + (m.status === 'meeting' ? ' is-meeting' : '') + '" data-id="' + esc(m.id) + '">' +
        '<div class="ccard__head">' +
          '<span class="ccard__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
          '<div class="ccard__id"><b>' + esc(m.name) + '</b><i>' + esc(m.role || '—') + (m.handle ? ' · ' + esc(m.handle) : '') + '</i></div>' +
          '<span class="badge badge--' + s.cls + '">' + s.icon + ' ' + s.label + '</span>' +
        '</div>' +
        '<dl class="ccard__rows">' +
          '<div><dt>현재 작업</dt><dd>' + esc(m.task || '진행 중인 업무 없음') + '</dd></div>' +
          '<div><dt>현재 위치</dt><dd>' + esc(roomKo) + '</dd></div>' +
          '<div><dt>마지막 업데이트</dt><dd>' + esc(relTime(m.updatedAt)) + ' · ' + esc(fmtTime(m.updatedAt)) + '</dd></div>' +
          '<div><dt>오늘 메시지 · 업무</dt><dd>' + (counts[m.id] || 0) + '건 · 진행 ' + doing + '</dd></div>' +
        '</dl>' +
        '<div class="ccard__quick" role="group" aria-label="' + esc(m.name) + ' 상태 변경">' + quick + '</div>' +
        '<div class="ccard__foot">' +
          '<input type="text" maxlength="80" data-task-input="' + esc(m.id) + '" placeholder="진행 업무 한 줄" value="' + esc(m.task || '') + '" aria-label="' + esc(m.name) + ' 진행 업무">' +
          '<button type="button" class="btn btn--sm" data-task-save="' + esc(m.id) + '">저장</button>' +
          '<button type="button" class="btn btn--sm btn--ghost" data-edit="' + esc(m.id) + '">프로필</button>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function applyCrewStatus(id, key) {
    var m = findMember(id);
    if (!m || !STATUS[key]) return;
    var patch = { status: key };
    if (key === 'meeting') patch.room = 'strategy';
    else if (key === 'idle' || key === 'away') patch.room = 'lounge';
    else patch.room = HOME_ROOM[id] || 'ops';
    setMember(id, patch, m.name + '님 상태 · ' + STATUS[key].label);
    toast(m.name + '님 상태를 ' + STATUS[key].label + '(으)로 바꿨습니다');
    if (key === 'meeting' && !ui.meeting) {
      ui.meeting = true;
      setMeetingBtn(true);
    }
  }

  function saveCrewTask(id) {
    var m = findMember(id);
    if (!m) return;
    var input = $('[data-task-input="' + String(id).replace(/"/g, '\\"') + '"]', el.crewGrid);
    if (!input) return;
    var v = input.value.trim();
    commit(function (s) {
      var node = s.members.filter(function (x) { return x.id === id; })[0];
      if (!node) return;
      node.task = v;
      node.updatedAt = nowIso();
      pushActivity(s, 'member', node.name + '님 업무 · ' + (v || '없음'));
    }, { avatar: id });
    toast('업무를 저장했습니다');
  }

  /* ── AI 한도 ── */
  function renderQuota() {
    if (!state || !el.quotaBody) return;
    var counts = todayMsgCounts();
    var max = 1, totalMsg = 0, away = 0, active = 0;
    state.members.forEach(function (m) {
      var c = counts[m.id] || 0;
      totalMsg += c;
      if (c > max) max = c;
      if (m.status === 'busy' || m.status === 'online' || m.status === 'meeting') active++;
    });
    away = (state.tasks || []).filter(function (t) { return t.status === 'doing'; }).length;
    if (el.qMsgTotal) el.qMsgTotal.textContent = String(totalMsg);
    if (el.qDoing) el.qDoing.textContent = String(away);
    if (el.qActive) el.qActive.textContent = active + '/' + state.members.length;

    el.quotaBody.innerHTML = state.members.map(function (m) {
      var s = statusOf(m), c = counts[m.id] || 0;
      var mine = (state.tasks || []).filter(function (t) { return t.assigneeId === m.id; });
      var myDoing = mine.filter(function (t) { return t.status === 'doing'; }).length;
      var pct = c ? Math.max(6, Math.round(c / max * 100)) : 0;
      return '<div class="qrow" style="--c:' + colorOf(m) + '">' +
        '<div class="qrow__who"><span class="qrow__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
          '<span class="qrow__name"><b>' + esc(m.name) + '</b><i>' + esc(m.role || '—') + '</i></span></div>' +
        '<div class="qrow__bar"><div class="qrow__nums"><b>' + c + '</b><span>건 · 오늘</span></div>' +
          '<div class="qbar"><i style="width:' + pct + '%"></i></div></div>' +
        '<div class="qrow__task"><b>' + mine.length + '</b><span>담당 · 진행 ' + myDoing + '</span></div>' +
        '<div class="qrow__state"><span class="badge badge--' + s.cls + '">' + s.icon + ' ' + s.label + '</span></div>' +
      '</div>';
    }).join('');
  }

  /* ── 메모 (localStorage) ── */
  var MEMO_KEY = 'pickle-hq:memo:v1';
  var memos = null;

  function loadMemos() {
    if (memos) return memos;
    try {
      var raw = localStorage.getItem(MEMO_KEY);
      if (raw === null) {
        // 처음 열었을 때만 예시 메모를 넣어 둔다(이후에는 사용자가 지우고 쓴 것만 남는다).
        memos = [
          { id: 'memo_seed_1', authorId: 'pickle1', at: new Date(Date.now() - 52 * 60000).toISOString(), text: '회의는 대회의실 탭에서 소집하시면 전원이 자동으로 착석합니다. 회의록은 회의실 메시지에 그대로 쌓입니다.' },
          { id: 'memo_seed_2', authorId: 'pickle2', at: new Date(Date.now() - 21 * 60000).toISOString(), text: '체험단 신청 상한은 주 10건 내외 유지 — 좋은 건만 골라 넘깁니다. 업무는 작업실 보드에서 옮겨 주세요.' }
        ];
        saveMemosLocal();
        return memos;
      }
      var list = JSON.parse(raw);
      memos = Array.isArray(list) ? list.filter(function (x) { return x && x.text; }) : [];
    } catch (e) { memos = []; }
    return memos;
  }

  function saveMemosLocal() {
    try { localStorage.setItem(MEMO_KEY, JSON.stringify(memos.slice(-100))); } catch (e) {}
  }

  function submitMemo() {
    if (!el.memoInput) return;
    var text = el.memoInput.value.trim();
    if (!text) { el.memoInput.focus(); return; }
    loadMemos();
    var authorId = (el.memoSender && findMember(el.memoSender.value)) ? el.memoSender.value : OWNER_ID;
    memos.push({ id: 'memo_' + uid(), text: text, authorId: authorId, at: nowIso() });
    saveMemosLocal();
    el.memoInput.value = '';
    el.memoInput.focus();
    renderMemo();
    toast('메모를 남겼습니다');
  }

  function deleteMemo(id) {
    loadMemos();
    var hit = memos.filter(function (x) { return x.id === id; })[0];
    if (!hit) return;
    if (!window.confirm('이 메모를 삭제할까요?\n\n' + String(hit.text).slice(0, 60))) return;
    memos = memos.filter(function (x) { return x.id !== id; });
    saveMemosLocal();
    renderMemo();
    toast('메모를 삭제했습니다');
  }

  function renderMemo() {
    if (!el.memoList) return;
    var list = loadMemos().slice().sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    if (el.memoCount) el.memoCount.textContent = String(list.length);
    el.memoList.innerHTML = list.length ? list.map(function (mm) {
      var m = mm.authorId === 'system' ? null : findMember(mm.authorId);
      return '<article class="mcard2" data-memo="' + esc(mm.id) + '">' +
        '<button class="mcard2__del" type="button" data-del-memo="' + esc(mm.id) + '" title="메모 삭제" aria-label="메모 삭제">✕</button>' +
        '<div class="mcard2__meta">' +
          (m ? '<span class="mcard2__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' : '') +
          '<b>' + esc(m ? m.name : '시스템') + '</b><time>' + esc(relTime(mm.at)) + '</time>' +
        '</div>' +
        '<div class="mcard2__tx">' + esc(mm.text) + '</div>' +
      '</article>';
    }).join('') : '<p class="memo__empty">아직 메모가 없습니다.<br>왼쪽 칸에 첫 메모를 남겨 보세요.</p>';
  }

  /* ── 보드 이벤트(패널 · 작업실 공통) ── */
  function bindBoardEvents(node) {
    if (!node) return;
    node.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var card = btn.closest('[data-task]');
      if (!card) return;
      var task = state.tasks.filter(function (t) { return t.id === card.dataset.task; })[0];
      if (!task) return;
      var act = btn.dataset.act;
      if (['submit','approve','reject'].includes(act)) reviewTask(task, act);
      else if (act === 'next') moveTask(task.id, task.status === 'todo' ? 'doing' : 'done');
      else if (act === 'back') moveTask(task.id, task.status === 'done' ? 'doing' : 'todo');
      else if (act === 'del') removeTask(task.id);
    });

    node.addEventListener('dragstart', function (e) {
      var card = e.target.closest('.tcard');
      if (!card) return;
      e.dataTransfer.setData('text/plain', card.dataset.task);
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('is-dragging');
    });
    node.addEventListener('dragend', function (e) {
      var card = e.target.closest('.tcard');
      if (card) card.classList.remove('is-dragging');
      $$('.lane', node).forEach(function (l) { l.classList.remove('is-over'); });
    });
    node.addEventListener('dragover', function (e) {
      var lane = e.target.closest('.lane');
      if (!lane) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      $$('.lane', node).forEach(function (l) { l.classList.toggle('is-over', l === lane); });
    });
    node.addEventListener('dragleave', function (e) {
      var lane = e.target.closest('.lane');
      if (lane && !lane.contains(e.relatedTarget)) lane.classList.remove('is-over');
    });
    node.addEventListener('drop', function (e) {
      var lane = e.target.closest('.lane');
      if (!lane) return;
      e.preventDefault();
      var id = e.dataTransfer.getData('text/plain');
      lane.classList.remove('is-over');
      moveTask(id, lane.dataset.lane);
    });
  }

  /* ─────────────────────── 시작 ─────────────────────── */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
