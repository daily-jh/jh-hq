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
    { key: '@아리', cls: 'mention--p1', desc: '피클1 · 기술혁신 과장', member: 'pickle1', aliases:['피클1','pickle1'] },
    { key: '@피클', cls: 'mention--p2', desc: '피클2 · 품질검수 과장', member: 'pickle2', aliases:['피클2','pickle2'] },
    { key: '@이음', cls: 'mention--gpt', desc: 'GPT · 운영총괄 부장', member: 'gpt', aliases:['gpt','지피티'] },
    { key: '@클로', cls: 'mention--cc', desc: 'Claude · 개발·깊은 답', member: 'claude', aliases:['클로드','claude'] },
    { key: '@노티', cls: 'mention--notion', desc: '노션 · 문서·자료관리·요청 전달 (호출형)', member: 'notion', aliases:['notion','노션'] },
    { key: '@제미', cls: 'mention--gemini', desc: '제미나이 · 전략연구 팀장', member: 'gemini', aliases:['제미나이','gemini'] },
    { key: '@뮤즈', cls: 'mention--gpt', desc: 'Meta 뮤즈 · 쇼핑 비교·여행·배달 (예약 확인, 바로 답하지 않음)', member: 'muse', aliases:['muse'] },
    { key: '@전체',  cls: 'mention--all', desc: '전원 호출(개발 채팅)', member: null, aliases:['all'] }
  ];

  var OWNER_ID = 'jihun';

  /* 멤버별 복귀 구역 (회의 종료 후 자기 자리) — 좌석·좌표는 assets/layouts/*.json 이 소유한다 */
  var HOME_ROOM = {
    jihun: 'ceo', gpt: 'ceo', pickle1: 'ceo',
    pickle2: 'ops', claude: 'ops', notion: 'ops', gemini: 'ops'
  };
  var LEGACY_FAKE_IDS = {
    claude_fe: 1, claude_be: 1, claude_welfare: 1,
    gpt_data: 1, gpt_research: 1,
    pickle_infra: 1, pickle_review: 1, pickle_exp: 1
  };

  /* ─────────────────────── 상태 ─────────────────────── */
  var state = null;
  var sceneConnectionChanging=false;
  var ui = {
    tab: 'chat',
    view: 'map',
    selected: null,
    editingId: null,
    editColor: 'mint',
    demo: false,
    meeting: false,
    meetTimer: null,
    senderSig: '',
    lastSenderId: OWNER_ID,
    lastAssignee: 'pickle1'
  };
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
    return new Date(d.getTime()+9*3600000).toISOString().slice(11,16);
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
  // Presence is a display projection only. Never write derived status back to the DB.
  function displayMember(m) {
    if (!m || HQDB.getMode() !== 'office_api') return m;
    if(m.scenePlaceholder||!serverDataKnown())return Object.assign({},m,{scenePlaceholder:true,status:'offline',task:'서버 상태 미확인'});
    if(!window.HQQuota||!HQQuota.connection)return m;
    var c = HQQuota.connection(m.id, Date.now());
    if (c.k === 'online' && (m.status === 'offline' || m.status === 'waiting'))
      return Object.assign({}, m, {status:'online', task: m.task === '연결 대기' ? '' : m.task});
    return m;
  }
  function statusOf(m) {
    var d = displayMember(m);
    var s = STATUS[d && d.status] || STATUS.offline;
    if(d&&d.scenePlaceholder)return Object.assign({},s,{label:'상태 미확인'});
    if (d && HQDB.getMode() === 'office_api' && d.status === 'offline')
      return Object.assign({}, s, {label:'업무 대기'});
    if (d && m && d.status !== m.status && d.status === 'online')
      return Object.assign({}, s, {label:'접속중'});
    return s;
  }
  document.addEventListener('hq:presence-change', function(){
    if (!state || !el) return;
    renderFloor(); renderRail(); renderCrew(); renderQuota();
    if (window.HQOrg) HQOrg.render(state.members);
  });

  /* 현재 위치: 장면 엔진이 계산한 좌석 이름(예: 2F 시스템실 · 데스크)을 그대로 쓴다 */
  function locOf(m) {
    if (window.HQEngine && HQEngine.where) {
      var where = HQEngine.where(m && m.id);
      if (where) return where;
    }
    return roomOf(m).ko;
  }

  function renderText(text) {
    var out = esc(text)
      .replace(/`([^`\n]+)`/g, '<code class="hq-md-code">$1</code>')
      .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>');
    return out.replace(/@(피클\s?1|피클\s?2|pickle\s?1|pickle\s?2|클로드|claude|GPT|지피티|노션|노티|notion|제미나이|gemini|전체|all|김지훈|뮤즈|muse)(?![A-Za-z0-9_])/gi, function (m) {
      var k = m.replace(/\s/g, '');
      var cls = 'mention';
      if (k === '@피클1') cls += ' mention--p1';
      else if (k === '@피클2') cls += ' mention--p2';
      else if (k === '@클로드') cls += ' mention--cc';
      else if (/^@(gpt|지피티)$/i.test(k)) cls += ' mention--gpt';
      else if (/^@(노션|노티|notion)$/i.test(k)) cls += ' mention--notion';
      else if (/^@(제미나이|gemini)$/i.test(k)) cls += ' mention--gemini';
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
    /* 재정제 아바타(192×192, 원형 프레이밍) — P2 원본에서 7명 동일 규칙으로 다시 만든 파일 */
    jihun: 'assets/avatars/jihun.png?v=2',
    gpt: 'assets/avatars/gpt.png?v=2',
    pickle1: 'assets/avatars/pickle1.png?v=2',
    pickle2: 'assets/avatars/pickle2.png?v=2',
    claude: 'assets/avatars/claude.png?v=2',
    notion: 'assets/avatars/notion.png?v=2',
    gemini: 'assets/avatars/gemini.png?v=2'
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
        { id: 'm1', authorId: 'system', text: 'JH-HQ 단층 오피스가 열렸습니다. 캐릭터는 자기 파티션·회의실·라운지를 오가며 상태를 공유합니다.', at: ago(40) },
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
        { id: 't5', title: '단층 오피스 배치 초안 확정', status: 'done', assigneeId: 'jihun', createdAt: ago(120), updatedAt: ago(70) }
      ],
      activity: [
        { id: 'a1', kind: 'system', text: 'JH-HQ 단층 오피스가 문을 열었습니다', at: ago(40) },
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
    return JSON.stringify({ members: doc.members, messages: doc.messages, tasks: doc.tasks, activity: doc.activity, quotas:doc.quotas||{} });
  }

  /* ─────────────────────── 부팅 ─────────────────────── */
  function boot() {
    el = {
      connBtn: $('#connBtn'), connDot: $('#connDot'), connLabel: $('#connLabel'),
      demoBtn: $('#demoBtn'), addMemberBtn: $('#addMemberBtn'), meetingBtn: $('#meetingBtn'),
      memberList: $('#memberList'), scene: $('#hqScene'),
      app: $('#app'), layout: $('#layout'), rail: $('#rail'), modebar: $('#modebar'), panel: $('#panel'),
      meetingPeople: $('#meetingPeople'), meetingAgenda: $('#meetingAgenda'), meetingLog: $('#meetingLog'),
      meetingForm: $('#meetingForm'), meetingInput: $('#meetingInput'), meetPeopleN: $('#meetPeopleN'),
      meetAgendaN: $('#meetAgendaN'), meetMsgN: $('#meetMsgN'), meetCap: $('#meetCap'), meetLive: $('#meetLive'),
      taskForm2: $('#taskForm2'), taskTitle2: $('#taskTitle2'), taskAssignee2: $('#taskAssignee2'), taskRole2: $('#taskRole2'), boardWide: $('#boardWide'),
      questRole: $('#hqQuestRole'),
      workRanks: $('#hqWorkRanks'), workRanksSrc: $('#hqWorkRanksSrc'), workRanksList: $('#hqWorkRanksList'),
      workTodo: $('#workTodo'), workDoing: $('#workDoing'), workDone: $('#workDone'),
      crewGrid: $('#crewGrid'), crewActive: $('#crewActive'), crewMeeting: $('#crewMeeting'), crewIdle: $('#crewIdle'),
      quotaBody: $('#quotaBody'), qMsgTotal: $('#qMsgTotal'), qDoing: $('#qDoing'), qActive: $('#qActive'), quotaNote: $('#quotaNote'),
      memoForm: $('#memoForm'), memoInput: $('#memoInput'), memoSender: $('#memoSender'), memoList: $('#memoList'), memoCount: $('#memoCount'),
      chatJump: $('#chatJump'), chatJumpN: $('#chatJumpN'), officeKeyToggle: $('#officeKeyToggle'),
      statOnline: $('#statOnline'), statDoing: $('#statDoing'), statApproval: $('#statApproval'), statMsg: $('#statMsg'),
      activityList: $('#activityList'),
      tabChat: $('#tabChat'), tabBoard: $('#tabBoard'),
      viewChat: $('#viewChat'), viewBoard: $('#viewBoard'),
      chatScroll: $('#chatScroll'), chatCount: $('#chatCount'), boardCount: $('#boardCount'),
      composer: $('#composer'), chatInput: $('#chatInput'), sendBtn: $('#sendBtn'),
      senderSelect: $('#senderSelect'), mentionBtns: $('#mentionBtns'), mentionPop: $('#mentionPop'),
      readonlyBadge: $('#readonlyBadge'), readonlyBanner: $('#readonlyBanner'),
      readonlyBannerBtn: $('#readonlyBannerBtn'), senderState: $('#senderState'),
      taskForm: $('#taskForm'), taskTitle: $('#taskTitle'), taskAssignee: $('#taskAssignee'), taskRole: $('#taskRole'),
      board: $('#board'),
      clockTime: $('#clockTime'), clockDate: $('#clockDate'),
      dbDialog: $('#dbDialog'), dbForm: $('#dbForm'), dbStatus: $('#dbStatus'),
      memberDialog: $('#memberDialog'), toast: $('#toast'),
      approvalJump: $('#approvalJump'), orgChart: $('#orgChart'), orgDetail: $('#orgDetail'),
      approvalList: $('#approvalList'), reportList: $('#reportList')
    };

    HQDB.init();
    renderRoleOptions();
    HQDB.onStatus(refreshConnectionView);
    HQDB.onChange(handleRemote);

    /* 장면 엔진 — 좌석·카메라·이동·가림의 단일 소유자 */
    if (window.HQEngine) {
      HQEngine.init({
        container: '#hqScene',
        onEdit: function (id) { openMemberDialog(id); },
        onMention: mentionTo,
        onOrder: orderRole,
        onTab: function (view) { setView(view); },
        onSelect: function (id) { ui.selected = id; renderRail(); },
        onSynced: function () { if (state && !renderRail._busy) { renderRail._busy = 1; renderRail(); renderRail._busy = 0; } }
      }).then(function () {
        if (state) {HQEngine.sync(state.members.map(displayMember),state.tasks,state.messages,HQDB.getMode()==='office_api'&&serverDataKnown());syncModelEvidence();}
      }).catch(function (e) {
        console.warn('[HQ] scene engine init failed', e);
      });
    }

    HQWorkspace.setup({onOpen:function(name,scope){var dlg=$('#hqWorkspaceDialog');if(dlg)dlg.dataset.wsIntro=['personal','system'].includes(name)?'1':'0';var note=$('#hqWorkspaceScope');if(note)note.textContent=(scope==='system'?'개편 업무·채팅만 표시':scope==='all'?'전체 업무·채팅 표시':'개편 명시 기록을 제외한 업무·채팅 표시')+' · 서버 권한은 동일 · 전체 기록 보기로 전환 가능';if(state){renderChat();renderHomeChat();renderBoard();renderWorkStats();renderCounts();renderWorkspaceOverview();if(name==='meeting')renderMeeting();}if(name==='chat'){ui.tab='chat';el.tabChat.classList.add('is-active');el.tabBoard.classList.remove('is-active');el.tabChat.setAttribute('aria-selected','true');el.tabBoard.setAttribute('aria-selected','false');el.viewChat.hidden=false;el.viewBoard.hidden=true;}if(name==='personalChat'){var full=$('#homeChatFull');if(full)full.textContent='메인으로 복귀';renderHomeChat();}if(name==='daily')mountDailyRoom();if(name==='crew')renderWorkRanks();if(name==='org'&&window.HQOrg&&state)HQOrg.render(state.members);if(name==='reports'&&window.HQLibrary&&HQLibrary.show)HQLibrary.show(scope==='personal'?'answers':'out');if(name==='reports'&&window.HQLedger&&HQLedger.setUnreadOnly)HQLedger.setUnreadOnly(false,true);if((name==='approval'||name==='reports')&&window.HQLedger)HQLedger.render();},onClose:function(){document.documentElement.classList.remove('is-chat-open');var full=$('#homeChatFull');if(full)full.textContent='대화 전체 보기 ↗';if(state){mountDailyRoom();renderChat();renderBoard();renderCounts();renderHomeChat();if(window.HQLedger)HQLedger.render();}window.dispatchEvent(new Event('resize'));}});
    bindEvents();
    startClock();
    setInterval(pollServerAudit,30000);
    document.addEventListener('visibilitychange',function(){if(!document.hidden){pollServerAudit();if(dailyTab&&dailySig===currentAuditScope())dailyTab.refresh();}});

    HQDB.load().then(function (doc) {
      if (doc && doc.members) {
        state = normalize(doc);
        if (HQDB.getMode() === 'office_api') seedActivityFromDoc(state);
      } else if(HQDB.getMode()==='office_api'){
        state=emptyOfficeState();
      } else {
        state = seedState();
        HQDB.save(state);
      }
      bootOrgAndLedger();
      if (!HQWorkspace.isOpen()) setView('map'); /* 주소(#work 등)로 연 화면을 연결이 끝난 뒤 닫지 않는다 */
      renderAll();
      pollServerAudit();
    }).catch(function () {
      state = HQDB.getMode()==='office_api'?emptyOfficeState():seedState();
      bootOrgAndLedger();
      if (!HQWorkspace.isOpen()) setView('map'); /* 주소(#work 등)로 연 화면을 연결이 끝난 뒤 닫지 않는다 */
      renderAll();
      toast(HQDB.getMode()==='office_api'?'서버 조회 실패 · 실제 업무 데이터 확인 불가':'저장소를 읽지 못해 데모 데이터로 시작했습니다');
    });
  }

  /* P5 조직도·결재함·보고함 — 앱 상태를 콜백으로 넘겨 한 방향으로만 읽게 한다 */
  function bootOrgAndLedger() {
    if (window.HQOrg && !bootOrgAndLedger._org) {
      bootOrgAndLedger._org = true;
      HQOrg.init({
        chart: '#orgChart',
        detail: '#orgDetail',
        onMention: mentionTo,
        onOrder: orderRole,
        onEdit: function (id) { openMemberDialog(id); }
      }).then(function () { if (state) HQOrg.render(state.members); });
    }
    if (window.HQLedger && !bootOrgAndLedger._ledger) {
      bootOrgAndLedger._ledger = true;
      HQLedger.init({
        getState: function () { return state; },
        getMembers: function () { return (state && state.members) || []; },
        getMember: function (id) { return findMember(id); },
        ownerId: function () { return OWNER_ID; },
        toast: toast,
        onNavigate: setView,
        getWorkspaceScope:function(){return HQWorkspace.isOpen()?HQWorkspace.scope():'personal';},
        onTask: function(id){revealWorkflowTarget('task',String(id));},
        onOpenFile: function (path) { window.open(encodeURI(path), '_blank', 'noopener'); }
      }).then(function () {
        if (state) HQLedger.render();
        renderAll();
      });
    }
  }

  function emptyOfficeState(){return {v:1,rev:0,updatedAt:nowIso(),members:[],messages:[],tasks:[],activity:[],quotas:{}};}
  /* 화면에는 지훈이 부르는 이름으로 보인다. AI에게 보내는 글에는 등록된 이름(memberName)을 쓴다. */
  var NICK={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈'};
  function normalize(doc) {
    var existing = {};
    var filtered = (doc.members || []).filter(function (m) {
      if(!m||LEGACY_FAKE_IDS[m.id]||existing[m.id])return false;
      existing[m.id] = 1;
      return true;
    });
    if (HQDB.getMode()!=='office_api'&&!existing.notion) {
      filtered.push({ id: 'notion', name: 'Notion', role: '업무혁신 · 문서·DB·지식', handle: 'Notion AI', initials: 'NT', color: 'lilac', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: nowIso() });
    }
    if (HQDB.getMode()!=='office_api'&&!existing.gemini) {
      filtered.push({ id: 'gemini', name: 'Gemini', role: '전략연구 · 정책·시장·투자정보', handle: 'Google', initials: 'GM', color: 'blue', room: 'ops', status: 'offline', task: '연결 대기', updatedAt: nowIso() });
    }
    doc.members = filtered.map(function (m) {
      return {
        id: m.id || uid(), name: NICK[m.id] || m.name || '이름 없음', regName: m.regName || m.name || '', role: m.role || '', handle: m.handle || '',
        initials: m.initials || initialsOf(m.name), color: COLOR[m.color] ? m.color : 'slate',
        room: ROOM_BY_ID[m.room] ? m.room : (ROOM_ZONE[m.room] ? m.room : 'ops'),
        scenePlaceholder:!!m.scenePlaceholder,status: STATUS[m.status] ? m.status : 'offline',
        task: m.task || '', updatedAt: m.updatedAt || nowIso()
      };
    });
    doc.messages = doc.messages || [];
    doc.tasks = (doc.tasks || []).map(function (t) {
      return {
        id: t.id || uid(), title: t.title || '업무', assigneeId: t.assigneeId || '',
        status: ['todo', 'doing', 'done'].indexOf(t.status) >= 0 ? t.status : 'todo',
        priority: String(t.priority||''), note: String(t.note||t.description||''), url: t.url||t.source_url||'',
        createdAt: t.createdAt || nowIso(), updatedAt: t.updatedAt || nowIso()
      };
    });
    doc.activity = doc.activity || [];
    doc.rev = doc.rev || 1;
    doc.updatedAt = doc.updatedAt || nowIso();
    return doc;
  }

  var sceneLiveMode=null;function refreshConnectionView(st){renderStatus(st);var live=HQDB.getMode()==='office_api'&&serverDataKnown();if(sceneLiveMode!==live){sceneLiveMode=live;if(state){if(HQDB.getMode()==='office_api'){if(live)syncOfficeSender();else applyReadonlyGuard(verifiedIdentity());}renderFloor();renderStats();renderBoard();renderWorkStats();renderMeeting();renderHomeFocus();renderCounts();renderWorkspaceOverview();renderHomeChat();renderActivity();renderCrew();}}}
  function startClock() {
    function tick() {
      var d = new Date(Date.now()+9*3600000);
      if (el.clockTime) el.clockTime.textContent = d.toISOString().slice(11,19);
      if (el.clockDate) {
        var days = ['일', '월', '화', '수', '목', '금', '토'];
        el.clockDate.textContent = (d.getUTCMonth() + 1) + '.' + d.getUTCDate() + ' (' + days[d.getUTCDay()] + ')';
      }
    }
    tick();
    setInterval(tick, 1000);
    setInterval(function(){if(!state||document.hidden)return;refreshConnectionView(HQDB.getStatus());if(HQWorkspace.isOpen()&&HQWorkspace.active()==='meeting')renderMeeting();},5000);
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
    if (HQDB.getMode() === 'office_api') { merged.quotas = normalized.quotas || {}; merged.tasks = normalized.tasks; merged.members=normalized.members; }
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
      if (window.HQEngine) {
        fresh.forEach(function (msg) { HQEngine.event(msg.authorId, 'message'); });
      }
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

  /* ─────────────────────── 렌더 ─────────────────────── */
  function renderAll() {
    if (!state) return;
    renderFloor();
    renderRail();
    renderStats();
    renderHomeFocus();
    renderActivity();
    renderChat();
    renderHomeChat();
    renderHomeChatRoute();
    renderBoard();
    renderCounts();
    renderWorkspaceOverview();
    renderMemberSelects();
    renderMeeting();
    renderWorkStats();
    renderCrew();
    renderQuota();
    renderMemo();
    renderStatus(HQDB.getStatus());
    if (window.HQBrief) { try { HQBrief.refresh(state); } catch (e) {} }
    if (window.HQOrg) HQOrg.render(state.members);
    if (window.HQLedger) HQLedger.render();
    if (window.HQAIReport) { try { HQAIReport.render(state); } catch (e) {} }
    renderOwnerPages();
    if (window.HQFresh) { try { HQFresh.paint(); } catch (e) {} }
  }
  /* 오늘·맡긴 일·결과함(js/v6/owner-pages.js). 질문 상태 표시는 질문창과 같은 저장값을 쓴다. */
  function renderOwnerPages() {
    if (!window.HQOwnerPages || !state) return;
    try {
      var quick = { canWrite: function () { return !actingAsAI() && !sceneConnectionChanging && !(window.HQReadonlyGuard && HQReadonlyGuard.isReadOnly()); }, selected: homeAccounts, select: setHomeAccounts, focus: function () { focusHomeChat(); }, mentions: HQWorkspace.mentionedAccounts, say: toast, today: function () { document.documentElement.classList.remove('hq-shell-chat-open'); HQWorkspace.open('daily', 'personal'); } };
      HQOwnerPages.render(state, { quick: quick, open: function (name) { HQWorkspace.open(name, 'personal'); }, known: function () { return HQDB.getMode() === 'office_api' && serverDataKnown(); }, status: askCardStatus,
        hidden: function (c) { return !!askMarks()['x:' + c.id]; }, skipped: function (cid, id) { return !!askMarks()['w:' + cid + ':' + id]; },
        draft: function (ids, text) { var to = ids.filter(function (k) { return HQWorkspace.personalAccounts[k]; }); askDraft(to.length ? to : ['gemini'], text); },
        setMany: function (ids, next) { ids.forEach(function (id) { if (next) askMarks()['st:' + id] = next; else delete askMarks()['st:' + id]; }); setAskMark('st:-', false); },
        setState: function (id, next) { setAskMark('st:' + id, next); toast(next === 'done' ? '맡긴 일을 완료로 정리했어요.' : '다시 진행 중으로 되돌렸어요.'); } });
    } catch (e) {}
  }

  function renderStatus(st) {
    if (!el.connBtn || !st) return;
    var live = st.mode==='office_api'?st.snapshotFresh===true:(st.state === 'live' || st.state === 'local' || st.state === 'saving');
    el.connBtn.classList.toggle('is-live', !!live && st.mode !== 'local');
    el.connBtn.classList.toggle('is-error', st.state === 'error'||(st.mode==='office_api'&&st.lastFullAt&&!live));
    var names = { office_api: 'AWS API', supabase: 'Supabase', firebase: 'Firebase' };
    var label = st.label || '로컬 데모 모드';
    if (st.state === 'saving' && st.mode !== 'local') label = '동기화 중 · ' + (names[st.mode] || st.mode);
    if (st.mode === 'local' && st.state !== 'error') label = '로컬 데모 모드';
    if(st.mode==='office_api'&&!live&&st.lastFullAt)label='서버 상태 미확인';
    /* V6.23 B3: 오류 원인을 헤더 라벨에서도 구분한다(401/403 → 키, 5xx → 서버). */
    if (st.state === 'error' && st.mode === 'office_api') {
      if (st.action === 'rekey') label = '키 확인 필요';
      else if (Number(st.httpStatus) >= 500) label = '서버 오류 ' + st.httpStatus;
      else if (!st.lastFullAt) label = '서버 연결 필요';
    }
    el.connLabel.textContent = label;
    var sync=$('#hqLastSync');if(sync)sync.textContent=st.mode==='office_api'?(st.lastFullAt?'마지막 전체 수신 '+fmtTime(new Date(st.lastFullAt).toISOString()):'전체 상태 수신 전'):'로컬/별도 저장소';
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
    var reset=$('#resetBtn'); if(reset)reset.disabled=st.mode!=='local';
    var m = String(st.mode);
    $$('[data-meeting-btn]').forEach(function (btn) {
      btn.title = m === 'local' ? '로컬 데모 회의 소집' : '공동 채팅에 회의 요청을 작성합니다. 참석을 강제로 표시하지 않습니다.';
    });
  }

  /* ── 장면 엔진 브리지 ─────────────────────────────────────────
     좌석·카메라·이동·가림은 js/hq-engine.js 가 소유한다. 여기서는 데이터만 넘긴다.
     (상태 머신과 rAF 이동이 위치를 소유하므로 폴링 때 좌표를 다시 쓰지 않는다.) */
  function renderFloor() {
    if (!state) return;
    if (window.HQSingleOffice) HQSingleOffice.sync(state.members.map(displayMember),HQDB.getMode()==='office_api'&&serverDataKnown(),state.tasks,state.messages);
    if (window.HQOfficeV6Live) HQOfficeV6Live.sync(state.members.map(displayMember),HQDB.getMode()==='office_api'&&serverDataKnown());
    if (window.HQEngine && HQEngine.ready()) HQEngine.sync(state.members.map(displayMember),state.tasks,state.messages,HQDB.getMode()==='office_api'&&serverDataKnown());
  }

  function pingAvatar(id) {
    if (window.HQEngine) HQEngine.event(id, 'task');
  }

  /* 구역 하이라이트는 장면 엔진이 좌석 단위로 처리한다 (옛 .zone DOM 없음) */
  function pingZone() {}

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
    if (window.HQEngine) HQEngine.select(ui.selected);
  }

  /* 선택한 멤버를 채팅 입력창에 멘션으로 넣는다 */
  function mentionTo(id) {
    var m = findMember(id);
    if (!m) return;
    if(HQWorkspace.personalAccounts[id]&&(!HQWorkspace.isOpen()||HQWorkspace.scope()==='personal')){focusHomeChat();setHomeAccounts([id]);return;}
    setTab('chat');
    if (el.chatInput) {
      var mention=MENTIONS.find(function(x){return x.member===id;});
      if(id==='claude'){toast('Claude는 현재 운영 제외 상태입니다.');return;}
      var tag = mention ? mention.key : '@' + String(m.name || m.id).replace(/\s/g, '');
      el.chatInput.value = (el.chatInput.value ? el.chatInput.value + ' ' : '') + tag + ' ';
      el.chatInput.focus({ preventScroll: true });
    }
    toast((m.name || m.id) + '님 멘션 초안 · 아직 전송하지 않았습니다');
  }

  /* 통계 */
  function renderHomeDaily(summary,meta){
    renderMobileStatus(summary,meta);
    var host=$('#homeDailyActions');if(!host)return;var source=$('#homeDailySource'),today=$('#homeDueToday'),soon=$('#homeDueSoon'),decision=$('#homeDecisions');
    if(!summary||!Array.isArray(summary.actions)){today.textContent=soon.textContent=decision.textContent='–';source.textContent=meta&&meta.loading?'일상업무 확인 중':'일상업무 미확인 · 서버 연결을 확인하세요';host.innerHTML='';return;}
    var kst=function(d){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);},date=kst(new Date()),open=summary.actions.filter(function(a){return a&&a.status==='open';}),due=open.filter(function(a){return a.kind==='deadline'&&a.due_at;});
    function day(a){var v=String(a.due_at||'');if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;var d=new Date(v);return Number.isFinite(d.getTime())?kst(d):'';}
    today.textContent=due.filter(function(a){return day(a)===date;}).length;
    var counts=summary.counts||{};soon.textContent=Number.isFinite(counts.due_soon)?counts.due_soon:'–';decision.textContent=Number.isFinite(counts.decisions_open)?counts.decisions_open:open.filter(function(a){return a.kind==='decision';}).length;
    source.textContent='일상업무 서버 · '+(summary.updated_at?String(summary.updated_at).slice(0,10):'수신 완료')+' · 서버 등록 마감 (플랫폼 마감 별도 확인)';
    var sorted=open.slice().sort(function(a,b){var x=day(a)||'9999',y=day(b)||'9999';return x.localeCompare(y)||String(a.title).localeCompare(String(b.title));});
    host.innerHTML=sorted.length?sorted.slice(0,5).map(function(a){var d=day(a),delta=d?Math.round((Date.parse(d)-Date.parse(date))/86400000):null,label=delta===null?(a.kind==='decision'?'결정':'기한 미정'):delta<0?'기한 경과 '+Math.abs(delta)+'일':delta===0?'오늘':'D-'+delta;return '<button type="button" class="hq-focus-task" data-home-action="'+esc(a.action_id)+'"><b>'+esc(a.title)+'</b><small>'+esc(label)+'</small></button>';}).join(''):'<p>열린 일정·마감이 없습니다.</p>';
  }
  function renderMobileStatus(summary,meta){
    var host=$('#homeMobileStatus');if(!host||!window.HQMobileStatus)return;
    var data=HQMobileStatus.snapshot(summary,Date.now()),status=$('#homeMobileStatusNote'),grid=$('#homeMobileStatusGrid'),strip=$('#hqMapDailyNote');
    if(!data){status.textContent=meta&&meta.loading?'서버 보고 확인 중':'서버 보고 미확인';grid.textContent='';grid._sig=null;if(strip)strip.textContent=status.textContent;return;}
    var owners={pickle1:'아리',pickle2:'피클',jihun:'대표',gpt:'이음',notion:'노티',gemini:'제미',claude:'클로'};
    function time(t){return t===null?'미확인':new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(t);}
    status.textContent='보고 '+data.counts.reported+'개 · 점검 필요 '+data.counts.attention+'개 · 실행 미확인 '+data.counts.unknown+'개'+(data.revision===null?'':' · 개정 '+data.revision);
    if(strip)strip.textContent='보고 '+data.counts.reported+' · 점검 '+data.counts.attention+' · 실행 미확인 '+data.counts.unknown;
    var html=data.rows.map(function(r){var a=r.fresh;return '<article class="hq-mobile-channel" data-fresh="'+esc(a.state)+'"><header><b>'+esc(r.label)+'</b><small>'+esc(owners[r.owner]||r.owner||'미지정')+'</small></header><p>'+esc(r.headline)+'</p><span class="hq-mobile-state">'+esc(r.status||'상태 미보고')+' · '+esc(a.label)+'</span><small>보고 '+esc(time(a.report))+'<br>최근 성공 '+esc(time(a.last))+'<br>다음 실행 '+esc(time(a.next))+'</small></article>';}).join('');
    if(grid._sig!==html){grid._sig=html;grid.innerHTML=html||'<p>등록된 카테고리 보고가 없습니다.</p>';}
  }
  function renderHomeFocus(){
    var host=$('#homeFocusList');if(!host||!state)return;
    var tasks=state.tasks.filter(workspaceFilter('personal'));
    var counts={todo:0,doing:0,done:0};tasks.forEach(function(t){if(Object.prototype.hasOwnProperty.call(counts,t.status))counts[t.status]++;});
    var st=HQDB.getStatus(),unknown=!serverDataKnown();$('#homeFocusTodo').textContent=unknown?'–':counts.todo;$('#homeFocusDoing').textContent=unknown?'–':counts.doing;$('#homeFocusDone').textContent=unknown?'–':counts.done;
    var status=HQDB.getStatus(),mode=HQDB.getMode();$('#homeFocusSource').textContent=mode==='local'?'로컬 데모 · 실제 업무 아님':status&&status.state==='error'?'연결 오류 · 마지막 수신 데이터':mode==='office_api'?(unknown?'서버 업무 데이터 미확인':'비서실 업무 목록'):'연결된 저장소의 업무';
    function rank(t){var p=String(t.priority||'').toLowerCase();return /^(urgent|critical|p0|긴급)$/.test(p)?0:/^(high|p1|높음|상)$/.test(p)?1:2;}
    var open=tasks.filter(function(t){return t.status==='todo'||t.status==='doing';}).sort(function(a,b){return rank(a)-rank(b)||(a.status==='doing'?0:1)-(b.status==='doing'?0:1)||String(b.updatedAt||'').localeCompare(String(a.updatedAt||''));});
    host.innerHTML=!serverDataKnown()?'<p>업무 목록 미확인 · 서버 연결을 확인하세요.</p>':open.length?open.slice(0,8).map(function(t){var m=findMember(t.assigneeId);return '<button type="button" class="hq-focus-task" data-focus-task="'+esc(t.id)+'"><b>'+esc(t.title)+'</b><small>'+esc((t.status==='doing'?'진행':'할 일')+' · '+(m?m.name:'미배정'))+'</small></button>';}).join(''):'<p>표시할 미완료 업무가 없습니다.</p>';
  }
  function serverDataKnown(){return HQDB.getMode()!=='office_api'||!!(!sceneConnectionChanging&&state&&(HQDB.getStatus()||{}).snapshotFresh);}
  function renderStats() {
    if(!serverDataKnown()){[el.statOnline,el.statDoing,el.statApproval,el.statMsg].forEach(function(n){if(n)n.textContent='–';});return;}
    var knownMembers=state.members.filter(function(m){return !m.scenePlaceholder;});
    var working = knownMembers.filter(function (m) {
      return m.status === 'online' || m.status === 'busy' || m.status === 'meeting' || m.status === 'approval';
    }).length;
    var approval = knownMembers.filter(function (m) { return m.status === 'approval'; }).length;
    if (el.statOnline) el.statOnline.textContent = knownMembers.length?working + '/' + knownMembers.length:'–';
    if (el.statDoing) el.statDoing.textContent = String(state.tasks.filter(workspaceFilter('personal')).filter(function(t){return t.status==='doing';}).length);
    if (el.statApproval) el.statApproval.textContent = String(approval);
    var today = HQCollab.dayKey(new Date().toISOString());
    if (el.statMsg) {
      el.statMsg.textContent = String(state.messages.filter(workspaceFilter('personal')).filter(function (m) {
        return m.at && HQCollab.dayKey(m.at) === today;
      }).length);
    }
  }

  /* 활동 기록 */
  // Server audit events are completed actions, never proof of active worker execution.
  var serverAudit=[],auditScope='',auditBusy=false,auditStatus='',auditCursor=0,auditLastAt=0,modelRuns=[],modelCatalog={},catalogBusy=false,catalogCheckedAt=0,catalogRetryAt=0,catalogFailures=0,auditRetryAt=0,auditFailures=0;
  function currentAuditScope(){
    return HQDB.getMode()==='office_api'?String(HQDB.getConnectionGeneration()):'';
  }
  function auditRecord(e){
    var labels={'report.created':'보고 등록','report.qa':'검수 기록','report.approved':'결재 승인','report.reject':'결재 반려','report.supplement':'보완 요청','report.superseded':'보고 버전 변경','artifact.created':'자료 등록','task.sync':'업무 상태 동기화'};
    if(!e||!Object.prototype.hasOwnProperty.call(labels,e.type)||!e.event_id||!Number.isFinite(Date.parse(e.occurred_at)))return null;
    var actor=String(e.actor||'미확인'),member=findMember(actor);
    return {id:String(e.event_id),at:e.occurred_at,kind:'system',eventType:e.type,text:'[서버 기록] '+(member?member.name:actor)+' · '+labels[e.type]+' · #'+String(e.aggregate_id||''),reportId:e.type.indexOf('report.')===0?String(e.aggregate_id||''):''};
  }
  function syncModelEvidence(){
    if(window.HQEngine&&HQEngine.setModelEvidence)HQEngine.setModelEvidence(currentAuditScope()===auditScope?modelRuns:[],currentAuditScope()===auditScope?modelCatalog:{});
  }
  function retryDelay(err,failures){return Math.min(900000,Math.max(err&&[401,403,404].includes(err.status)?300000:60000,60000*Math.pow(2,Math.min(4,failures-1))));}
  function refreshModelCatalog(scope){
    if(!window.HQModelEvidence||catalogBusy||Date.now()<catalogRetryAt||Date.now()-catalogCheckedAt<60000)return;
    catalogBusy=true;catalogCheckedAt=Date.now();
    HQDB.officeRequest('GET','/api/v3/models').then(function(d){
      if(scope!==currentAuditScope())return;
      catalogFailures=0;catalogRetryAt=0;modelCatalog=HQModelEvidence.catalog(d&&d.models);syncModelEvidence();renderHomeChatRoute();
    }).catch(function(e){if(scope===currentAuditScope()){catalogFailures++;catalogRetryAt=Date.now()+retryDelay(e,catalogFailures);modelCatalog={};syncModelEvidence();renderHomeChatRoute();}}).finally(function(){catalogBusy=false;});
  }
  function pollServerAudit(){
    if(!state||document.hidden)return;
    var scope=currentAuditScope();
    if(scope!==auditScope){if(window.HQSingleOffice&&HQSingleOffice.syncAuditMotion)HQSingleOffice.syncAuditMotion([],false);auditScope=scope;serverAudit=[];auditStatus='';auditCursor=0;auditLastAt=0;modelRuns=[];modelCatalog={};catalogCheckedAt=0;catalogRetryAt=0;catalogFailures=0;auditRetryAt=0;auditFailures=0;syncModelEvidence();renderActivity();}
    if(!scope||auditBusy)return;
    refreshModelCatalog(scope);
    if(Date.now()<auditRetryAt)return;
    auditBusy=true;
    HQDB.officeRequest('GET','/api/events?since='+encodeURIComponent(auditCursor)+'&limit=500').then(function(d){
      if(scope!==currentAuditScope())return;
      if(!d||!Array.isArray(d.events))throw new Error('이벤트 응답 미확인');
      var nextCursor=Number(d.cursor);
      if(!Number.isSafeInteger(nextCursor)||nextCursor<0)throw new Error('이벤트 커서 미확인');
      if(nextCursor<auditCursor){if(window.HQSingleOffice&&HQSingleOffice.syncAuditMotion)HQSingleOffice.syncAuditMotion([],false);serverAudit=[];auditCursor=0;auditLastAt=0;modelRuns=[];syncModelEvidence();return;}
      var byId=new Map(serverAudit.map(function(e){return [e.id,e];}));
      d.events.map(auditRecord).filter(Boolean).forEach(function(e){byId.set(e.id,e);});
      serverAudit=Array.from(byId.values()).sort(function(a,b){return String(a.at).localeCompare(String(b.at));}).slice(-30);
      auditCursor=nextCursor;auditLastAt=Date.now();
      if(window.HQSingleOffice&&HQSingleOffice.syncAuditMotion)HQSingleOffice.syncAuditMotion(d.events,true);
      if(window.HQModelEvidence){modelRuns=HQModelEvidence.merge(modelRuns,d.events,Date.now());syncModelEvidence();}
      auditFailures=0;auditRetryAt=0;auditStatus=d.last_seq>d.cursor?'서버 기록 추가 동기화 대기':'';
      renderActivity();
    }).catch(function(e){
      if(scope!==currentAuditScope())return;
      if(window.HQSingleOffice&&HQSingleOffice.syncAuditMotion)HQSingleOffice.syncAuditMotion([],false);auditFailures++;auditRetryAt=Date.now()+retryDelay(e,auditFailures);serverAudit=[];auditCursor=0;auditLastAt=0;modelRuns=[];syncModelEvidence();auditStatus='서버 활동 기록 미확인 · 재시도 대기';renderActivity();
    }).finally(function(){auditBusy=false;});
  }
  window.HQAuditTimeline={
    snapshot:function(){
      var scope=currentAuditScope(),known=!!(state&&scope&&scope===auditScope&&auditLastAt&&serverDataKnown()&&Date.now()-auditLastAt<=120000);
      return {known:known,at:known?auditLastAt:0,partial:known?auditStatus:'',events:known?serverAudit.filter(workspaceFilter(HQWorkspace.scope())).map(function(e){return {id:e.id,at:e.at,type:e.eventType,text:e.text,reportId:e.reportId};}):[]};
    }
  };
  function renderActivity() {
    if (!el.activityList || !state) return;
    var items = state.activity.concat(currentAuditScope()===auditScope?serverAudit:[]).filter(workspaceFilter('personal')).sort(function(a,b){return String(a.at).localeCompare(String(b.at));}).slice(-30);
    el.activityList.innerHTML = items.map(function (a) {
      return '<li><time>' + fmtTime(a.at) + '</time>' +
        '<i class="fdot fdot--' + esc(a.kind || 'system') + '"></i>' +
        '<span>' + esc(a.text) + (a.reportId?'<button type="button" class="btn btn--sm btn--ghost" data-audit-report="'+esc(a.reportId)+'">보고함</button>':'') + '</span></li>';
    }).join('') || '<li><span>'+ (serverDataKnown()?'활동 기록이 없습니다.':'활동 데이터 미확인')+'</span></li>';
    if(currentAuditScope()&&currentAuditScope()===auditScope&&auditStatus){var note=document.createElement('li');note.textContent=auditStatus;el.activityList.appendChild(note);}
    el.activityList.scrollTop = el.activityList.scrollHeight;
    if (window.HQEngine && HQEngine.feed) {
      HQEngine.feed(items.slice(-3).reverse());
    }
  }

  /* 채팅 */
  function messageReferenceMarkup(msg) {
    var raw=String(msg.text||'');
    var pattern=/\[(회신|메시지|업무) #([A-Za-z0-9._:-]{1,120})\]/g;
    var out=[],match,seen=new Set();
    while((match=pattern.exec(raw))&&out.length<6){
      var kind=match[1]==='업무'?'task':'msg',id=match[2],key=kind+':'+id;
      if(seen.has(key))continue;seen.add(key);
      out.push('<button type="button" data-jump-'+kind+'="'+esc(id)+'">'+(kind==='task'?'업무':'원문')+' #'+esc(id)+'</button>');
    }
    return out.length?'<div class="hq-workflow-actions">'+out.join('')+'</div>':'';
  }
  function revealWorkflowTarget(kind,id){if(kind==='task'){questQuery='';questAssignee='';questRole='';var q=$('#hqQuestSearch'),f=$('#hqQuestAssignee'),r=$('#hqQuestRole');if(q)q.value='';if(f)f.value='';if(r)r.value='';renderBoard();}
    var node;
    if(kind==='task'){
      setView('work','all');
      node=Array.from(el.boardWide.querySelectorAll('[data-task]')).find(function(n){return n.dataset.task===id;});
    } else {
      HQWorkspace.open('chat','all');setTab('chat');
      node=Array.from(el.chatScroll.querySelectorAll('[data-message-id]')).find(function(n){return n.dataset.messageId===id;});
    }
    if(!node){toast('현재 불러온 목록에서 #'+id+' 원본을 찾을 수 없습니다.');return;}
    node.scrollIntoView({block:'center',behavior:'smooth'});
    node.classList.add('hq-workflow-target');
    setTimeout(function(){node.classList.remove('hq-workflow-target');},1800);
  }
  function workspaceFilter(scope){var classify=HQWorkspace.classifier(state.tasks,state.messages);return function(r){return scope==='all'||classify(r)===scope;};}
  var officeJobs = {}, officeWork = {};
  window.HQOfficeAssignments = {
    jobs: function () { return state && serverDataKnown() ? officeJobs : {}; },
    work: function () { return state && serverDataKnown() ? officeWork : {}; },
    source: function () { return !state || !serverDataKnown() ? 'unknown' : HQDB.getMode() === 'office_api' ? 'server' : 'demo'; },
    account: function (id) {
      var role = window.HQTeamRoles && HQTeamRoles.accountOfRole(id);
      var target = HQWorkspace.personalTargets[id];
      var account = role || (target && target.account) || id;
      return Object.prototype.hasOwnProperty.call(HQWorkspace.personalAccounts, account) ? account : null;
    },
    compose: function (id) {
      var account = this.account(id);
      if (!account || actingAsAI() || readOnlyBlocked()) {
        toast('담당자 지정은 대표 쓰기 권한에서 사용할 수 있습니다.');
        return;
      }
      var input = $('#homeChatInput');
      if (!input) return;
      if (input.value.trim()) {
        focusHomeChat();
        toast('작성 중인 지시의 담당자와 초안을 유지합니다. 먼저 전송하거나 비워 주세요.');
        return;
      }
      var role = window.HQTeamRoles && HQTeamRoles.accountOfRole(id);
      var target = HQWorkspace.personalTargets[id];
      homeModelChoices[account] = target && target.account === account && id !== account ? id : '';
      var host = $('#homeChatModels'); if (host) delete host.dataset.accounts;
      focusHomeChat();
      setHomeAccounts([account]);
      if (role) focusHomeChat(HQTeamRoles.orderDraft(id));
    }
  };
  function projectOfficeJobs(tasks, cards, waiting, roles, demo) {
    var jobs = Object.create(null);
    function add(id, job) { if (id) (jobs[id] || (jobs[id] = [])).push(job); }
    function target(account, title) {
      var role = roles && roles.roleOfTitle(title);
      return role && roles.accountOfRole(role) === account ? role : account;
    }
    (cards || []).slice().reverse().forEach(function (c) {
      if (!c.question || c.cancelled) return;
      waiting(c).forEach(function (id) {
        var title = c.text || '';
        add(target(id, title), {key: 'ask-' + c.id, title: title, at: Date.parse(c.question.at),
          team: c.asked.length > 1, demo: demo});
      });
    });
    (tasks || []).forEach(function (t) {
      if (t.status !== 'doing' || !t.assigneeId) return;
      add(target(t.assigneeId, t.title), {key: 'task-' + t.id, title: t.title, doing: true, demo: demo});
    });
    return jobs;
  }
  function syncOfficeJobs(cards) {
    officeJobs = projectOfficeJobs(state.tasks, cards, askWaiting, window.HQTeamRoles, HQDB.getMode() !== 'office_api');
    if (!window.HQOfficeWork || !window.HQAskCards) return;
    var roles = window.HQTeamRoles;
    officeWork = HQOfficeWork.derive({ cards: (cards || []).slice(-100), tasks: state.tasks, members: state.members, now: Date.now(), demo: HQDB.getMode() !== 'office_api',
      waiting: askWaiting, active: function (c) { return askCardStatus(c) === 'active'; },
      skip: function (c, id) { return askCallOnly(id) || !!askMarks()['w:' + c.id + ':' + id]; },
      asked: HQAskCards.asked, isFail: HQAskCards.isFailText, debateMax: HQAskCards.DEBATE_MAX, debateNames: HQAskCards.debateNames,
      target: function (account, title) { var role = roles && roles.roleOfTitle(title); return role && roles.accountOfRole(role) === account ? role : account; } });
  }
  function renderHomeChat(){var phIn=$('#homeChatInput');if(phIn){var ai=actingAsAI(),ph=ai?askName(ui.actorId)+'(으)로 답하는 중 · 쓰면 기다리는 질문 아래에 답이 붙어요':'예: 이번 주 일정 정리해 줘. 소담골 후기 마감도 확인해 줘.';if(phIn.placeholder!==ph)phIn.placeholder=ph;}
    var log=$('#homeChatLog');if(!log||!state)return;var showAcks=$('#homeShowAcks')&&$('#homeShowAcks').checked;var allMessages=state.messages.filter(workspaceFilter('personal')),withoutAcks=allMessages.filter(function(m){return m.authorId===OWNER_ID||!/^\[ACK\b/i.test(String(m.text||'').trim());}),messages=(showAcks?allMessages:withoutAcks).slice(-100),near=log.scrollHeight-log.scrollTop-log.clientHeight<80;
    var jobCards=window.HQAskCards?HQAskCards.group(withoutAcks,OWNER_ID,HQWorkspace):null;
    var cards=window.HQAskCards?(showAcks?HQAskCards.group(allMessages,OWNER_ID,HQWorkspace):jobCards).slice(-100):null;
    syncOfficeJobs(jobCards);renderAskBulk(jobCards);
    var html=cards?renderAskCards(cards):messages.map(function(m){var who=findMember(m.authorId),me=m.authorId===OWNER_ID;return '<article class="hq-personal-msg'+(me?' is-me':'')+'" data-personal-id="'+esc(m.id)+'"><header><b>'+esc(me?'나':who?who.name:String(m.authorId||'비서실'))+'</b><time>'+esc(HQCollab.dayKey(m.at)+' '+fmtTime(m.at))+'</time></header><div>'+renderText(HQWorkspace.personalText(m.text))+'</div></article>';}).join('')||'<p class="hq-personal-empty">'+(serverDataKnown()?'개인 업무 대화가 없습니다.':'대화 데이터 미확인 · 연결 설정을 확인하세요.')+'</p>';
    if(HQDB.getMode()==='local'&&window.HQConnectCard){html=HQConnectCard.chatHTML();var bulk=$('#homeAskBulk');if(bulk)bulk.hidden=true;}
    if(log._html!==html){log._html=html;log.innerHTML=html;log.querySelectorAll('[data-ask-fold]').forEach(function(d){if(askFoldOpen[d.dataset.askFold])d.open=true;});if(near||!log._ready)log.scrollTop=log.scrollHeight;log._ready=true;}
    /* 맨 끝을 보고 있었다면 칸 높이가 바뀌어도(빠른 부탁 단추, 폰 채팅 열기) 끝을 계속 보인다. */
    if(!log._stick&&window.ResizeObserver){var atEnd=true,seenHeight=log.clientHeight;log.addEventListener('scroll',function(){if(log.clientHeight&&log.clientHeight===seenHeight)atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<24;},{passive:true});log._stick=new ResizeObserver(function(){seenHeight=log.clientHeight;if(atEnd&&log.clientHeight)log.scrollTop=log.scrollHeight;});}
    if(log._stick&&log._stickHtml!==html){log._stickHtml=html;log._stick.disconnect();log._stick.observe(log);Array.prototype.slice.call(log.children,-6).forEach(function(n){log._stick.observe(n);});}
    var room=$('#homeChatRoom');if(room){var others=HQDB.getMode()==='local'?0:state.messages.filter(workspaceFilter('system')).length;room.hidden=!others;room.textContent='AI끼리 나눈 대화 '+others+'건은 AI 작업실에 있어요 →';}
  }
  function askName(id){return NICK[id]||memberName(id);}
  function memberName(id){var who=findMember(id);return who?who.regName||who.name:(HQWorkspace.personalTargets[id]?HQWorkspace.personalTargets[id].label.replace(' · 기본 담당',''):String(id||'비서실'));}
  /* 4단계: 내 질문 정리. 질문 접기·AI별 '그만 기다리기'·답 '확인' 표시는 이 기기에만 저장(되돌리기 가능).
     AI들에게도 알리려면 '[질문 취소 #id]' 초안을 보내면 모든 기기에서 취소로 보인다. */
  var ASK_MARK_KEY='hq-ask-marks-v1',askMarkCache=null;
  function askMarks(){if(askMarkCache)return askMarkCache;var v={};try{v=JSON.parse(localStorage.getItem(ASK_MARK_KEY)||'{}')||{};}catch(e){v={};}askMarkCache=v;return v;}
  function setAskMark(k,on){var v=askMarks();if(on)v[k]=on===true?1:on;else delete v[k];try{localStorage.setItem(ASK_MARK_KEY,JSON.stringify(v));}catch(e){}var log=$('#homeChatLog');if(log)log._html=null;renderHomeChat();renderOwnerPages();}
  function askCardStatus(c){var mk=askMarks(),v=c?mk['st:'+c.id]:'';if(v==='done'||v==='hold'||v==='active')return v;return (c&&c.status)||'active';}
  function askWaiting(c){if(askCardStatus(c)!=='active')return [];var mk=askMarks();return c.waiting.filter(function(id){return !askCallOnly(id)&&!mk['w:'+c.id+':'+id];});}
  function askCallOnly(id){return HQAskCards.CALL_ONLY.indexOf(id)>=0;}
  function askLinkedTasks(c){
    if(!state||!state.tasks||!c)return [];
    var ids=[String(c.id)];
    if(c.summary&&c.summary.message)ids.push(String(c.summary.message.id));
    (c.answers||[]).forEach(function(a){ids.push(String(a.message.id));});
    return state.tasks.filter(function(t){
      if(!t||!t.title)return false;
      return ids.some(function(id){return t.title.indexOf('[메시지 #'+id+']')>=0||t.title.indexOf('[#'+id+']')>=0;});
    });
  }
  /* 펼쳐 둔 'AI별 답'은 새 글이 와서 다시 그려도 펼친 채로 둔다. */
  var askFoldOpen={};
  function onAskFold(e){var id=e.target.dataset&&e.target.dataset.askFold;if(id)askFoldOpen[id]=e.target.open;}
  /* 종합은 바로 답하는 AI에게 맡긴다. 클로가 멈춰 있으면 제미. 보내기는 지훈이 누른다. */
  function summaryAccount(){var m=findMember('claude');return m&&/^멈춤 · /.test(m.task||'')?'gemini':'claude';}
  function renderAskCards(cards){
    var today=HQCollab.dayKey(new Date().toISOString()),when=function(m){var day=HQCollab.dayKey(m.at);return (day===today?'오늘':day.slice(0,4)===today.slice(0,4)?day.slice(5).replace('-','/'):day)+' '+fmtTime(m.at);};
    function body(text){var full=String(text||''),short=full.length>220?full.slice(0,200).replace(/\s+\S*$/,'')+'…':'';return '<div class="hq-ask-body">'+renderText(short||full)+'</div>'+(short?'<details><summary>전체 보기</summary><div class="hq-ask-body">'+renderText(full)+'</div></details>':'');}
    var mk=askMarks();
    return cards.map(function(c){
      var q=c.question,st=askCardStatus(c),closed=st==='hold'||st==='done',live=askWaiting(c);
      var entryRow=function(e){var m=e.message;
        if(e.kind==='debate'){var dt=c.debate?c.debate.turns:0,dm=HQAskCards.DEBATE_MAX;return '<section class="hq-ask-ans is-mine is-debate" data-personal-id="'+esc(m.id)+'"><header><b>AI 토론을 열었어요</b><span class="hq-ask-turns">'+(c.debate&&c.debate.concluded?'결론 나옴 ('+dt+'번 주고받음)':dt>=dm?'주고받기 끝 ('+dm+'/'+dm+')':dt+'/'+dm+'번 주고받음')+'</span><time>'+esc(when(m))+'</time></header><div class="hq-ask-body">'+renderText(e.text)+'</div></section>';}
        if(e.kind!=='answer')return '<section class="hq-ask-ans is-mine" data-personal-id="'+esc(m.id)+'"><header><b>'+(e.kind==='summary-request'?'내 종합 요청':'내 추가 요청')+'</b><time>'+esc(when(m))+'</time></header><div class="hq-ask-body">'+renderText(e.text)+'</div></section>';
        var ok=!!mk['ok:'+m.id];
        return '<section class="hq-ask-ans'+(ok?' is-ok':'')+(e.debate?' is-turn':'')+'" data-who="'+esc(m.authorId)+'" data-personal-id="'+esc(m.id)+'"><header><b>'+esc(askName(m.authorId))+(e.debate?'<span class="hq-ask-turnlbl">토론</span>':'')+'</b><time>'+esc(when(m))+'</time><button type="button" class="hq-ask-mini hq-ask-read" data-ask-read="'+esc(c.id+'|'+m.id)+'">크게 보기</button><button type="button" class="hq-ask-mini hq-ask-okbtn" data-ask-ok="'+esc(m.id)+'" aria-pressed="'+ok+'">'+(ok?'✓ 확인함':'확인')+'</button></header>'+body(e.text)+'</section>';};
      var called=closed?[]:c.waiting.filter(function(id){return askCallOnly(id)&&ui.actorId!==id;});
      var waits=c.waiting.filter(function(id){return called.indexOf(id)<0;}).map(function(id){var me=ui.actorId===id&&id!==OWNER_ID,off=!!mk['w:'+c.id+':'+id],key=esc(c.id+'|'+id);
          if(closed)return '<section class="hq-ask-ans is-wait is-off" data-who="'+esc(id)+'"><header><b>'+esc(askName(id))+'</b><span>'+(st==='done'?'완료됨 · 대기 해제':'보류 중 · 대기 해제')+'</span></header></section>';
          if(off)return '<section class="hq-ask-ans is-wait is-off" data-who="'+esc(id)+'"><header><b>'+esc(askName(id))+'</b><span>기다리지 않음</span><button type="button" class="hq-ask-mini" data-ask-wait="'+key+'" data-on="0">되돌리기</button></header></section>';
          return '<section class="hq-ask-ans is-wait" data-who="'+esc(id)+'"><header><b>'+esc(askName(id))+'</b><span>답 기다리는 중</span>'+(me?'<button type="button" class="hq-ask-reply" data-ask-reply="'+esc(c.id)+'">'+esc(askName(id))+'(으)로 답 달기</button>':'<button type="button" class="hq-ask-mini" data-ask-wait="'+key+'" data-on="1" aria-label="'+esc(askName(id))+' 그만 기다리기">그만 기다리기</button>')+'</header></section>';}).join('')
        +(called.length?'<section class="hq-ask-ans is-wait is-call"><header><b>'+esc(called.map(askName).join(', '))+'</b><span>직접 불러야 답해요</span></header></section>':''),rows=c.entries.map(entryRow).join('')+waits;
      if(!q)return '<article class="hq-ask-card is-orphan">'+rows+'</article>';
      if(c.cancelled||mk['x:'+c.id]){var na=c.answers.length;
        return '<article class="hq-ask-card is-cancelled" data-personal-id="'+esc(q.id)+'"><header class="hq-ask-q"><b>취소한 질문</b><time>'+esc(when(q))+'</time></header><div class="hq-ask-qtext">'+esc(c.text||HQWorkspace.personalText(q.text))+'</div><div class="hq-ask-meta">'+(c.cancelled?'AI들에게 취소를 알렸어요':'이 기기에서만 접어 둠')+(na?' · 받은 답 '+na+'건':'')+'</div>'
          +(rows&&na?'<details class="hq-ask-fold"><summary>받은 답 보기</summary><div class="hq-ask-answers">'+rows+'</div></details>':'')
          +(c.cancelled?'':'<div class="hq-ask-acts"><button type="button" data-ask-uncancel="'+esc(c.id)+'">되돌리기</button>'+(c.waiting.length?'<button type="button" data-ask-notify="'+esc(c.id)+'">AI에게 취소 알리기</button>':'')+'</div>')+'</article>';}
      var sum='';
      if(c.summary){var parts=HQAskCards.splitSummary(c.summary.text),sm=c.summary.message;sum='<section class="hq-ask-sum" data-personal-id="'+esc(sm.id)+'"><header><b>종합 답</b><span>'+esc(askName(sm.authorId))+' 정리 · '+esc(when(sm))+'</span><button type="button" class="hq-ask-mini hq-ask-read" data-ask-read="'+esc(c.id+'|'+sm.id)+'">크게 보기</button></header><div class="hq-ask-body">'+renderText(parts.body)+'</div>'+(parts.diff?'<div class="hq-ask-diff"><b>다른 점</b><div class="hq-ask-body">'+renderText(parts.diff)+'</div></div>':'')+'</section>';}
      else if(c.summaryRequest)sum='<section class="hq-ask-sum is-wait"><header><b>종합 답</b><span>정리 기다리는 중</span></header></section>';
      /* V6.72 요약 먼저: 결론·종합·AI별 첫 문장을 맨 위에 두고, 그 근거가 된 답은 접는다. 뒤에 새로 온 글은 펼쳐 둔다. */
      var br=HQAskCards.brief(c),oldSum='';
      if(br&&br.kind==='conclusion'){var cm=br.answer.message;if(c.summary)oldSum=sum;sum='<section class="hq-ask-sum"><header><b>토론 결론</b><span>'+esc(askName(cm.authorId))+' 정리 · '+esc(when(cm))+'</span><button type="button" class="hq-ask-mini hq-ask-read" data-ask-read="'+esc(c.id+'|'+cm.id)+'">크게 보기</button></header><div class="hq-ask-body">'+renderText(br.answer.text)+'</div></section>'+(c.summary?'':sum);}
      else if(br&&br.kind==='lines')sum='<section class="hq-ask-lines"><b>답마다 첫 문장</b><ul>'+br.lines.map(function(l){return '<li data-who="'+esc(l.who)+'"><b>'+esc(askName(l.who))+'</b> '+renderText(l.line)+'</li>';}).join('')+'</ul></section>'+sum;
      if(br&&br.folded.length){var fa=br.folded.filter(function(e){return e.kind==='answer';}).length;rows='<details class="hq-ask-fold" data-ask-fold="'+esc(c.id)+'"><summary>'+(fa?'AI별 답 '+fa+'건 보기':'지난 글 보기')+'</summary><div class="hq-ask-answers">'+oldSum+br.folded.map(entryRow).join('')+'</div></details>'+br.rest.map(entryRow).join('')+waits;}
      var steps=closed?null:HQAskCards.stage(c,live),track=steps?'<ol class="hq-ask-steps" aria-label="진행 단계">'+steps.map(function(s){return '<li class="is-'+s.state+'"'+(s.state==='now'?' aria-current="step"':'')+'><span>'+esc(s.name)+(s.state==='done'?'<i class="sr-only"> 끝남</i>':'')+'</span>'+(s.note?'<small>'+esc(s.note)+'</small>':'')+'</li>';}).join('')+'</ol>':'';
      var acts=[];
      if(!c.summary&&!c.summaryRequest&&c.answers.length>=2&&!(br&&br.kind==='conclusion'&&!br.rest.length))acts.push('<button type="button" data-ask-sum="'+esc(c.id)+'">종합 요청</button>');
      var base=c.summary?c.summary.message:(c.answers.length?c.answers[c.answers.length-1].message:null);
      if(base)acts.push('<button type="button" data-ask-task="'+esc(base.id)+'">업무로 만들기</button>','<button type="button" data-ask-notion="'+esc(base.id)+'">노션에 저장</button>');
      acts.push('<button type="button" data-ask-follow="'+esc(c.id)+'">이어서 묻기</button>');
      acts.push('<button type="button" data-ask-debate="'+esc(c.id)+'" aria-expanded="'+!!(debatePick&&debatePick.id===c.id)+'">AI 토론</button>');
      var stateBtns=closed?'<button type="button" class="hq-ask-mini hq-ask-stbtn is-active" data-ask-state="'+esc(c.id)+'|active">다시 진행</button>':'<button type="button" class="hq-ask-mini hq-ask-stbtn is-done" data-ask-state="'+esc(c.id)+'|done">완료</button><button type="button" class="hq-ask-mini hq-ask-stbtn is-hold" data-ask-state="'+esc(c.id)+'|hold">보류</button>';
      var tidy=stateBtns+(live.length>=2?'<button type="button" class="hq-ask-mini" data-ask-waitall="'+esc(c.id)+'">모두 그만 기다리기</button>':'')+'<button type="button" class="hq-ask-mini" data-ask-cancel="'+esc(c.id)+'">질문 취소</button>';
      var n=c.answeredBy.length,meta=closed?((n?'답 '+n+'명 · ':'')+(st==='done'?'완료됨':'보류 중 · 대기 해제')):(n?'답 '+n+'명'+(live.length?' · '+live.length+'명 기다리는 중':''):(live.length?live.length+'명에게 물어봄 · 아직 답 없음':(c.waiting.length>called.length?'기다리기 끝냄':'아직 답 없음')));
      var stLabel=st==='done'?'완료':st==='hold'?'보류':'진행 중';
      return '<article class="hq-ask-card'+(closed?' is-'+st:'')+'" data-personal-id="'+esc(q.id)+'"><header class="hq-ask-q"><b>내 질문 <span class="hq-ask-status is-'+st+'">'+stLabel+'</span></b><time>'+esc(when(q))+'</time></header><div class="hq-ask-qtext">'+renderText(c.text||HQWorkspace.personalText(q.text))+'</div>'+track+'<div class="hq-ask-meta"'+(track?' hidden':'')+'>'+esc(meta)+'</div>'+sum+(rows?'<div class="hq-ask-answers">'+rows+'</div>':'')+'<div class="hq-ask-acts">'+acts.join('')+'</div>'+debatePanel(c)+'<div class="hq-ask-tidy">'+tidy+'</div></article>';
    }).join('');
  }
  /* V6.51 AI 토론 버튼: 고른 순서대로 두 AI가 [토론 #질문번호]로 주고받는다(서버 응답기가 최대 6번에서 끊음). 초안만 넣고 보내기는 지훈이 누른다. */
  var debatePick=null;
  function debatePanel(c){if(!debatePick||debatePick.id!==c.id)return '';var o=debatePick.order,live=HQAskCards.DEBATE_LIVE,names=HQAskCards.debateNames;
    var chips=Object.keys(names).map(function(k){var i=o.indexOf(k);return '<button type="button" class="hq-debate-chip" data-ask-debate-pick="'+esc(c.id+'|'+k)+'" aria-pressed="'+(i>=0)+'">'+(i>=0?'<i>'+(i===0?'먼저':'상대')+'</i>':'')+esc(names[k])+'</button>';}).join('');
    var warn=o.length===2&&live.indexOf(o[0])<0?'<p class="hq-debate-warn">먼저 말할 AI가 Claude나 Gemini여야 바로 시작돼요. '+esc(names[o[0]])+'(이)가 먼저면 직접 확인할 때 시작해요.</p>':'';
    return '<div class="hq-debate" role="group" aria-label="AI 토론 설정"><p class="hq-debate-help">두 AI를 고르세요. 먼저 고른 AI가 의견을 내고 상대에게 묻습니다. 최대 6번 안에 한 명이 결론으로 정리해요. Claude·Gemini는 바로 답해요.</p><div class="hq-debate-chips">'+chips+'</div>'+warn+'<div class="hq-debate-acts"><button type="button" class="hq-debate-go" data-ask-debate-go="'+esc(c.id)+'"'+(o.length===2?'':' disabled')+'>토론 글 넣기</button><button type="button" class="hq-ask-mini" data-ask-debate="'+esc(c.id)+'">닫기</button></div></div>';}
  /* V6.51 밀린 답변 한번에 정리: 답을 기다리는 진행 중 질문을 모두 완료로 표시(이 기기, 되돌리기 가능). */
  var askBulkUndo=null,askBulkConfirm=false;
  function askPending(cards){var mk=askMarks();return (cards||[]).filter(function(c){return c.question&&!c.cancelled&&!mk['x:'+c.id]&&askCardStatus(c)==='active'&&askWaiting(c).length>0;});}
  /* 자동응답 AI가 서버에 스스로 남긴 멈춤 사유(responder-core idleNow)를 그대로 보여 준다. 추정하지 않는다. */
  function aiStops(){if(HQDB.getMode()!=='office_api'||!serverDataKnown())return [];return ['claude','gemini'].map(findMember).filter(function(m){return m&&/^멈춤 · /.test(m.task||'');}).map(function(m){return askName(m.id)+' '+m.task;});}
  function renderAskBulk(cards){var bar=$('#homeAskBulk');if(!bar)return;var pend=askPending(cards),n=pend.length,html='',stops=aiStops().map(function(s){return '<span class="hq-ai-stop" role="status">'+esc(s)+'</span>';}).join('');
    if(askBulkUndo)html='<span>질문 '+askBulkUndo.length+'건을 완료로 정리했어요.</span><button type="button" class="hq-ask-mini" data-ask-bulk="undo">되돌리기</button><button type="button" class="hq-ask-mini" data-ask-bulk="dismiss" aria-label="알림 닫기">✕</button>';
    else if(n&&askBulkConfirm)html='<div class="hq-bulk-confirm" role="alertdialog" aria-label="밀린 질문 정리 확인"><b>답을 기다리는 질문 '+n+'건을 완료로 정리할까요?</b><p>더 기다리지 않고 완료로 표시해요. 늦게 온 답은 그대로 붙고, 이 기기에만 적용돼요. 연결 업무는 그대로 둬요.</p><div><button type="button" class="hq-bulk-go" data-ask-bulk="go">'+n+'건 정리</button><button type="button" class="hq-ask-mini" data-ask-bulk="cancel">취소</button></div></div>';
    else if(n)html='<span>답을 기다리는 질문 '+n+'건</span><button type="button" class="hq-ask-mini hq-bulk-open" data-ask-bulk="ask">한번에 정리</button>';
    html=stops+html;bar.hidden=!html;if(bar._html!==html){bar._html=html;bar.innerHTML=html;var go=bar.querySelector('[data-ask-bulk=go]');if(go)go.focus({preventScroll:true});}}
  function onAskBulk(e){var b=e.target.closest('[data-ask-bulk]');if(!b||!state)return;var act=b.dataset.askBulk;
    if(act==='ask'){askBulkConfirm=true;}
    else if(act==='cancel'){askBulkConfirm=false;}
    else if(act==='dismiss'){askBulkUndo=null;}
    else if(act==='go'){var pend=askPending(HQAskCards.group(state.messages.filter(workspaceFilter('personal')),OWNER_ID,HQWorkspace)),mk=askMarks();askBulkUndo=pend.map(function(c){return {id:c.id,prev:mk['st:'+c.id]||null};});pend.forEach(function(c){mk['st:'+c.id]='done';});askBulkConfirm=false;setAskMark('st:-',false);toast('밀린 질문 '+pend.length+'건을 완료로 정리했어요.');return;}
    else if(act==='undo'){var mk2=askMarks();(askBulkUndo||[]).forEach(function(u){if(u.prev)mk2['st:'+u.id]=u.prev;else delete mk2['st:'+u.id];});var k=(askBulkUndo||[]).length;askBulkUndo=null;setAskMark('st:-',false);toast(k+'건을 다시 진행 중으로 되돌렸어요.');return;}
    var bar=$('#homeAskBulk');if(bar)bar._html=null;renderHomeChat();}
  function askCard(id){var cards=HQAskCards.group(state.messages.filter(workspaceFilter('personal')),OWNER_ID,HQWorkspace);for(var i=0;i<cards.length;i++){var c=cards[i];if(c.id===id)return c;}return null;}
  function askDraft(accounts,draft){if(readOnlyBlocked()){focusHomeChat();return;}var input=$('#homeChatInput');if(input&&input.value.trim()){focusHomeChat();toast('작성 중인 글을 먼저 보내거나 비워 주세요.');return;}setHomeAccounts(accounts);focusHomeChat(draft);toast('초안을 넣었습니다. 확인하고 보내기를 누르세요.');}
  function onAskAction(e){
    var b=e.target.closest('[data-ask-debate],[data-ask-debate-pick],[data-ask-debate-go],[data-ask-read],[data-ask-sum],[data-ask-task],[data-ask-notion],[data-ask-follow],[data-ask-reply],[data-ask-wait],[data-ask-waitall],[data-ask-ok],[data-ask-cancel],[data-ask-uncancel],[data-ask-notify],[data-ask-state]');if(!b||!state)return;
    if(b.dataset.askDebate!==undefined&&b.hasAttribute('data-ask-debate')){var did=b.dataset.askDebate;debatePick=debatePick&&debatePick.id===did?null:{id:did,order:['claude','gemini']};var lg=$('#homeChatLog');if(lg)lg._html=null;renderHomeChat();return;}
    if(b.dataset.askDebatePick){var dp=b.dataset.askDebatePick.split('|');if(debatePick&&debatePick.id===dp[0]){var o=debatePick.order,i=o.indexOf(dp[1]);if(i>=0)o.splice(i,1);else{if(o.length>=2)o.shift();o.push(dp[1]);}var lg2=$('#homeChatLog');if(lg2)lg2._html=null;renderHomeChat();var again=document.querySelector('[data-ask-debate-pick="'+dp[0]+'|'+dp[1]+'"]');if(again)again.focus({preventScroll:true});}return;}
    if(b.dataset.askDebateGo){var dc=askCard(b.dataset.askDebateGo);if(!dc||!debatePick||debatePick.order.length!==2)return;var ord=debatePick.order.slice();debatePick=null;var lg3=$('#homeChatLog');if(lg3)lg3._html=null;renderHomeChat();askDraft(ord.filter(function(k){return HQWorkspace.personalAccounts[k];}),HQAskCards.debateDraft(dc,ord));return;}
    if(b.dataset.askState){var sp=b.dataset.askState.split('|'),sid=sp[0],next=sp[1],sc=askCard(sid);setAskMark('st:'+sid,next);var linked=askLinkedTasks(sc),moved=0;linked.forEach(function(t){var lane=null;if(next==='done'&&t.status!=='done')lane='done';else if(next==='hold'&&t.status==='doing')lane='todo';else if(next==='active'&&t.status==='todo')lane='doing';if(lane){moveTask(t.id,lane);moved++;}});toast(next==='done'?'질문을 완료 처리했어요.'+(moved?' (연결 업무 '+moved+'건 완료)':''):next==='hold'?'질문을 보류했어요. 답 대기를 해제했습니다.'+(moved?' (진행 중 업무 '+moved+'건 대기 전환)':''):'질문을 다시 진행 상태로 되돌렸어요.');return;}
    if(b.dataset.askRead){var rp=b.dataset.askRead.split('|'),rc=askCard(rp[0]);if(!rc||!window.HQChatV65)return;var rm=null,rt='';
      if(rc.summary&&String(rc.summary.message.id)===rp[1]){var sp2=HQAskCards.splitSummary(rc.summary.text);rm=rc.summary.message;rt=sp2.body+(sp2.diff?'\n\n**다른 점**\n'+sp2.diff:'');}
      else rc.entries.forEach(function(en){if(String(en.message.id)===rp[1]){rm=en.message;rt=en.text;}});
      if(rm)HQChatV65.openReader({title:askName(rm.authorId)+'의 답',meta:HQCollab.dayKey(rm.at)+' '+fmtTime(rm.at)+' · #'+rm.id,question:rc.text||(rc.question?HQWorkspace.personalText(rc.question.text):''),text:rt});return;}
    if(b.dataset.askWait){var wp=b.dataset.askWait.split('|');setAskMark('w:'+wp[0]+':'+wp[1],b.dataset.on==='1');return;}
    if(b.dataset.askWaitall){var wc=askCard(b.dataset.askWaitall);if(wc){wc.waiting.forEach(function(id){askMarks()['w:'+wc.id+':'+id]=1;});setAskMark('w:'+wc.id+':-',false);toast('이 질문은 더 기다리지 않아요. 늦게 온 답은 그대로 붙어요.');}return;}
    if(b.dataset.askOk){setAskMark('ok:'+b.dataset.askOk,b.getAttribute('aria-pressed')!=='true');return;}
    if(b.dataset.askCancel){setAskMark('x:'+b.dataset.askCancel,true);toast('질문을 접었어요. 되돌리기도 할 수 있어요.');return;}
    if(b.dataset.askUncancel){setAskMark('x:'+b.dataset.askUncancel,false);return;}
    if(b.dataset.askNotify){var nc=askCard(b.dataset.askNotify),nto=nc?nc.waiting.filter(function(k){return HQWorkspace.personalAccounts[k];}):[];if(nc)askDraft(nto.length?nto:['gpt'],HQAskCards.cancelDraft(nc));return;}
    if(b.dataset.askReply){var input0=$('#homeChatInput');if(input0&&input0.value.trim()&&!/^\[#/.test(input0.value.trim())){focusHomeChat();toast('작성 중인 글을 먼저 보내거나 비워 주세요.');return;}if(input0)input0.value='';focusHomeChat(aiReplyLabel(b.dataset.askReply));toast('답 머리말을 넣었습니다. 내용을 쓰고 보내기를 누르세요.');return;}
    if(b.dataset.askSum){var c=askCard(b.dataset.askSum);if(c)askDraft([summaryAccount()],HQAskCards.summaryDraft(c,memberName));return;}
    if(b.dataset.askFollow){var fc=askCard(b.dataset.askFollow),to=fc?fc.asked.filter(function(k){return HQWorkspace.personalAccounts[k];}):[];askDraft(to.length?to:['gemini'],'[회신 #'+b.dataset.askFollow+'] ');return;}
    var id=b.dataset.askTask||b.dataset.askNotion,msg=state.messages.find(function(m){return String(m.id)===String(id);});if(!msg)return;
    if(b.dataset.askNotion){askDraft(['pickle1'],'[회신 #'+msg.id+'] 이 답을 노션 TASK에 정리해 저장하고, 저장한 페이지 링크를 회신해 주세요.');return;}
    HQWorkspace.open('work','personal');var t=el.taskTitle2;if(!t)return;if(t.value.trim()){toast('기존 업무 초안을 먼저 저장하거나 지워 주세요.');return;}
    t.value=('[메시지 #'+msg.id+'] '+HQAskCards.splitSummary(HQAskCards.answerText(msg.text)).body.replace(/[*`#]/g,'').replace(/\s+/g,' ')).slice(0,120);refreshRoutingPreview();t.focus();toast('업무 초안 생성 · 담당자를 고르고 업무 추가를 누르세요.');
  }
  function focusHomeChat(draft){if(window.HQSingleOffice&&HQSingleOffice.isActive()){if(!HQWorkspace.isOpen()||HQWorkspace.active()!=='personalChat')HQWorkspace.open('personalChat','personal');}else if(HQWorkspace.isOpen())HQWorkspace.close();var layout=$('#layout');if(layout&&layout.classList.contains('is-expand')){$('#expandBtn').click();}var input=$('#homeChatInput');if(!input)return;if(draft&&readOnlyBlocked()){var feedback=$('#homeChatFeedback');if(feedback)feedback.textContent='읽기 전용 · 역할 전용 키로 연결하면 확인 요청을 보낼 수 있습니다.';input.scrollIntoView({block:'nearest'});return;}if(draft){if(input.value.trim()&&input.value.trim()!==draft){toast('기존 개인 채팅 초안을 먼저 확인해 주세요.');}else input.value=draft;}input.scrollIntoView({block:'nearest'});input.focus({preventScroll:true});}
  var homeModelChoices={};
  /* 쓰던 글은 이 기기에 둔다. 폰에서 앱이 다시 열려도 이어 쓸 수 있다. */
  var HOME_DRAFT_KEY='hq-home-draft-v1',draftTimer=0;
  function saveHomeDraft(){clearTimeout(draftTimer);var input=$('#homeChatInput');if(!input)return;try{if(input.value.trim())localStorage.setItem(HOME_DRAFT_KEY,JSON.stringify({text:input.value,ids:homeAccounts()}));else localStorage.removeItem(HOME_DRAFT_KEY);}catch(e){}}
  function restoreHomeDraft(){var input=$('#homeChatInput'),v=null;try{v=JSON.parse(localStorage.getItem(HOME_DRAFT_KEY)||'null');}catch(e){}if(!input||input.value||!v||typeof v.text!=='string'||!v.text.trim())return;input.value=v.text.slice(0,1900);var ids=Array.isArray(v.ids)?v.ids.filter(function(k){return !!HQWorkspace.personalAccounts[k];}):[];if(ids.length)setHomeAccounts(ids);input.dispatchEvent(new Event('input',{bubbles:true}));}
  function homeAccounts(){return Array.from(document.querySelectorAll('[data-home-account]:checked')).map(function(n){return n.dataset.homeAccount;});}
  // 전체 = 바로 부를 수 있는 AI 전원. 뮤즈는 따로 골라야 한다.
  function isBroadcast(ids){return HQWorkspace.broadcastAccounts.every(function(k){return ids.includes(k);});}
  /* 처음에는 마지막에 보낸 AI, 없으면 바로 답하는 제미를 고른다. 자동으로 고른 동안 처음 누른 AI는 더하거나 빼지 않고 그 AI로 정한다.
     @전체와, 불러도 답이 오지 않는 AI만 고른 경우는 기억하지 않는다. */
  var HOME_LAST_KEY='hq-home-last-ai-v1',homeAutoPick=false;
  function restoreHomeAccounts(){var ids=[];try{ids=JSON.parse(localStorage.getItem(HOME_LAST_KEY)||'[]');}catch(e){}ids=Array.isArray(ids)?ids.filter(function(k){return !!HQWorkspace.personalAccounts[k];}):[];setHomeAccounts(ids.length?ids:['gemini']);homeAutoPick=true;}
  function rememberHomeAccounts(ids,text){if(/^\[/.test(text)||isBroadcast(ids)||!ids.some(function(k){return !askCallOnly(k);}))return;try{localStorage.setItem(HOME_LAST_KEY,JSON.stringify(ids));}catch(e){}}
  function setHomeAccounts(ids){homeAutoPick=false;document.querySelectorAll('[data-home-account]').forEach(function(n){n.checked=ids.includes(n.dataset.homeAccount);});renderHomeChatRoute();}
  function homeTargetIds(){return homeAccounts().map(function(k){var choice=HQWorkspace.personalTargets[homeModelChoices[k]];return choice&&choice.account===k?homeModelChoices[k]:k;});}
  function renderHomeChatModels(accounts){var host=$('#homeChatModels');if(!host)return;var sig=accounts.join('|'),ro=!!(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly());if(host.dataset.accounts!==sig){host.innerHTML=accounts.map(function(account){var groups={};HQWorkspace.modelsFor(account).forEach(function(x){(groups[x.group]||(groups[x.group]=[])).push(x);});var label=askName(account);return '<label><span>'+esc(label)+'</span><select data-home-model="'+esc(account)+'" aria-label="'+esc(label)+' 모델"><option value="">기본 / 자동</option>'+Object.keys(groups).map(function(group){return '<optgroup label="'+esc(group)+'">'+groups[group].map(function(x){return '<option value="'+esc(x.id)+'">'+esc(x.label)+'</option>';}).join('')+'</optgroup>';}).join('')+'</select></label>';}).join('');host.dataset.accounts=sig;host.querySelectorAll('[data-home-model]').forEach(function(s){s.value=homeModelChoices[s.dataset.homeModel]||'';});}host.querySelectorAll('[data-home-model]').forEach(function(s){s.disabled=ro;});}
  function renderHomeChatRoute(){var note=$('#homeChatRouteNote'),all=$('#homeChatAll'),summary=$('#homeChatSelected');if(!note||!HQWorkspace.personalTargets)return;var accounts=homeAccounts();renderHomeChatModels(accounts);var names=accounts.map(askName);var meta=$('#homeChatAccountMeta');if(meta)meta.textContent=names.length?'선택 '+names.length+'명 · '+names.join(' · '):'담당 비서 선택 필요';if(summary){summary.textContent=isBroadcast(accounts)?'전체 '+accounts.length+'명':accounts.length?names.join(' · ')+' ('+accounts.length+'명)':'선택 없음';summary.title=names.join(', ');}if(all)all.setAttribute('aria-pressed',String(isBroadcast(accounts)));var picker=$('#homeChatRecipients'),ro=!!(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly());if(picker){picker.setAttribute('aria-disabled',String(ro));if(ro)picker.open=false;}var specified=homeTargetIds().filter(function(k){return HQWorkspace.personalTargets[k].model;}).length;note.textContent=!accounts.length?'@클로처럼 멘션하면 자동으로 선택돼요.':accounts.length+'명에게 메시지 1건 공동 전달'+(specified?' · 모델 지정 '+specified+'건(실행 별도 확인)':'')+(catalogFailures?' · 서버 모델 목록 미확인':'');}
  /* AI 전용 키(예: 웹 화면으로 일하는 Gemini)로 접속하면 이 입력칸은 '답하기' 칸이 된다:
     그 AI를 기다리는 가장 최근 질문에 [#번호 · 이름] 머리말을 붙여 보내 질문 카드 아래에 답이 달린다. */
  function aiReplyLabel(qid){return '[#'+qid+' · '+askName(ui.actorId)+'] ';}
  function aiWaitingCard(){if(!window.HQAskCards)return null;var cards=HQAskCards.group(state.messages.filter(workspaceFilter('personal')),OWNER_ID,HQWorkspace);for(var i=cards.length-1;i>=0;i--){if(cards[i].question&&!cards[i].cancelled&&cards[i].waiting.indexOf(ui.actorId)>=0)return cards[i];}return null;}
  function aiPayload(text){var s=String(text||'').trim();if(/^\[#[0-9A-Za-z._:-]+/.test(s))return s;var c=aiWaitingCard();if(c)return aiReplyLabel(c.id)+s;return '[개인 업무] '+s;}
  function actingAsAI(){return HQDB.getMode()==='office_api'&&ui.actorId&&ui.actorId!==OWNER_ID&&!!findMember(ui.actorId);}
  function sendHomeChat(){var input=$('#homeChatInput'),button=$('#homeChatSend'),status=$('#homeChatFeedback');if(!state||!input||!input.value.trim()||officeSending)return;if(readOnlyBlocked()){status.textContent='읽기 전용 연결입니다. 역할 전용 키로 연결해 주세요.';return;}var original=input.value.trim(),payload;
    /* 연결되지 않은 기기에서는 저장한 척하지 않는다. 쓴 글은 그대로 두고 연결 칸을 보여 준다. */
    if(HQDB.getMode()==='local'){saveHomeDraft();status.textContent='아직 보내지 않았어요. 서버에 연결하면 바로 보낼 수 있어요. 쓴 글은 그대로 있어요.';if(window.HQConnectCard)HQConnectCard.focus();return;}
    if(HQDB.getMode()==='office_api'&&!serverDataKnown()){saveHomeDraft();status.textContent='서버와 잠시 끊겨서 보내지 않았어요. 쓴 글은 그대로 있어요. 다시 연결되면 보내기를 눌러 주세요.';HQDB.refreshOffice();return;}
    if(actingAsAI()){payload=aiPayload(original);if(payload.length>2000){status.textContent='메시지는 2,000자 이내로 입력해 주세요.';return;}submitOfficeChat(input,'lounge',button,{scope:'personal',payload:payload,onResult:function(ok,msg){status.textContent=ok?askName(ui.actorId)+' 이름으로 답을 올렸습니다.':msg;}});return;}
    if(HQDB.getMode()==='office_api'&&window.HQAskCards){var debate;try{debate=HQAskCards.debateCommand(original);}catch(err){status.textContent=err.message;return;}
      if(debate){payload='[개인 업무] '+debate.topic;if(payload.length>2000){status.textContent='2,000자 이내로 입력해 주세요.';return;}
        submitOfficeChat(input,'lounge',button,{scope:'personal',payload:payload,
          followUp:function(msg){return HQWorkspace.personalMultiPayload(HQAskCards.debateDraft({id:msg.id},debate.order),debate.order);},
          onResult:function(ok,msg){status.textContent=ok?(msg||'토론을 열었어요. 최대 6번 안에 한 명이 결론으로 정리해요.'):msg;}});return;}}
    var named=HQWorkspace.mentionedAccounts(original),sentTo=named.length?named:homeAccounts();
    try{payload=HQWorkspace.personalMultiPayload(original,homeTargetIds());}catch(err){status.textContent=err.message;return;}
    if(HQDB.getMode()==='office_api'){submitOfficeChat(input,'lounge',button,{scope:'personal',payload:payload,onResult:function(ok,msg){if(ok)rememberHomeAccounts(sentTo,original);status.textContent=ok?sentTo.map(askName).join('·')+'에게 보냈어요. 답이 오면 여기에 보여요.':msg;}});return;}
    commit(function(s){s.messages.push({id:'msg_'+uid(),authorId:OWNER_ID,text:payload,at:nowIso(),room:'lounge'});});input.value='';status.textContent='이 저장소에 남겼어요. AI에게는 전달되지 않아요.';
  }
  function renderChat() {
    if (!el.chatScroll) return;
    var nearBottom = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 80;
    var lastDay=null, repliesById=HQCollab.replyIndex(state.messages);
    var visible=state.messages.filter(workspaceFilter(HQWorkspace.scope()));
    var lastT=0;visible=visible.map(function(m,i){var t=Date.parse(m.at);if(Number.isFinite(t))lastT=t;return {m:m,t:Number.isFinite(t)?t:lastT,i:i};}).sort(function(a,b){return a.t-b.t||a.i-b.i;}).map(function(x){return x.m;});
    var html=visible.map(function(msg){
      var day=HQCollab.dayKey(msg.at),header=day!==lastDay?'<div class="msg msg--sys"><span>'+esc(HQCollab.dayLabel(day,new Date().toISOString()))+'</span></div>':'';
      lastDay=day;
      var m = msg.authorId === 'system' ? null : findMember(msg.authorId);
      if (!m) {
        return header+'<div class="msg msg--sys" data-message-id="'+esc(msg.id)+'"><span>' + esc(msg.authorId==='system'?'시스템':String(msg.authorId||'미확인 발신자')) + ' · ' + esc(msg.text) + '</span></div>';
      }
      var me = m.id === OWNER_ID;
      var replies=repliesById[String(msg.id)]||[];
      return header+'<div class="msg' + (me ? ' msg--me' : '') + '" data-message-id="' + esc(msg.id) + '" data-sender="' + esc(m.id) + '">' +
        '<span class="msg__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
        '<div class="msg__body">' +
          '<div class="msg__meta"><b><i class="msg__sdot" aria-hidden="true"></i>' + esc(m.name) + '</b>' +
            (m.role ? '<span class="msg__role">' + esc(m.role) + '</span>' : '') +
            (function(){var head=window.HQTeamRoles?HQTeamRoles.parseReplyHeader(msg.text):null;return head?roleTagMarkup(head.roleId):'';})() +
            '<time datetime="' + esc(msg.at) + '">' + fmtTime(msg.at) + '</time></div>' +
          '<div class="msg__bubble">' + renderText(msg.text) + '</div>' + messageReferenceMarkup(msg) +
           '<div class="hq-workflow-actions"><small>#' + esc(msg.id) + '</small>' + (replies.length ? '<button type="button" data-jump-msg="'+esc(replies[replies.length-1].id)+'">연결 회신 '+replies.length+'건</button>' : '') + '<button type="button" data-reply-msg="' + esc(msg.id) + '">회신</button><button type="button" data-task-msg="' + esc(msg.id) + '">업무 등록</button>'+(HQDB.getMode()==='office_api'&&window.HQReceipts&&HQReceipts.validId(msg.id)?'<button type="button" data-receipt-msg="'+esc(msg.id)+'">수신·응답</button>':'')+'</div>' +
          (window.HQNotionHandoff ? HQNotionHandoff.markup(msg,HQDB.getMode()) : '') +
        '</div>' +
      '</div>';
    }).join('');
    if(el.chatScroll._html!==html){el.chatScroll._html=html;el.chatScroll.innerHTML=html;}
    if (nearBottom) el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
  }

  function dayLabel() {
    var d = new Date();
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + days[d.getDay()] + ') · 오늘';
  }

  /* 보드 */
  /* V6.13 read-only queue projection. Scope follows the existing board. */
  function renderCollaborationQueue(){
    var host=$('#hqCollaborationQueue');if(!host)return;
    var known=state&&serverDataKnown(), mode=HQDB.getMode(), scope=HQWorkspace.scope();
    if(!known){host.textContent='업무 데이터 미확인 · 서버 연결을 확인하세요.';host._queueSig=null;return;}
    var visible=workspaceFilter(scope), groups=Object.create(null);
    (state.tasks||[]).filter(function(t){return t&&visible(t)&&(t.status==='todo'||t.status==='doing');}).forEach(function(t){
      var id=t.assigneeId||'',m=id&&findMember(id),g=groups[id]||(groups[id]={id:id,name:m?m.name:id||'미배정',tasks:[]});g.tasks.push(t);
    });
    var rows=Object.keys(groups).map(function(id){return groups[id];}).sort(function(a,b){return b.tasks.length-a.tasks.length||a.name.localeCompare(b.name,'ko');});
    var sig=JSON.stringify([mode,scope,rows]);if(sig===host._queueSig)return;host._queueSig=sig;
    var expanded=new Set(Array.from(host.querySelectorAll('details[open]')).map(function(n){return n.dataset.queueGroup;}));
    host.innerHTML='<p class="hq-queue-note">'+(mode==='office_api'?'서버 수신 기록 기준':mode==='local'?'로컬 예시 기록':'연결 저장소 기록 기준')+' · 업무 순서 및 의존관계는 별도 확인</p>'+(!rows.length?'<div class="hq-queue-empty"><b>대기 업무 없음</b><p>현재 분류에 진행 또는 할 일로 등록된 업무가 없습니다.</p></div>':rows.map(function(g){
      var doing=g.tasks.filter(function(t){return t.status==='doing';}).length;
      return '<details class="hq-queue-group" data-queue-group="'+esc(g.id)+'"'+(expanded.has(g.id)?' open':'')+'><summary><b>'+esc(g.name)+'</b><span>진행 '+doing+' · 할 일 '+(g.tasks.length-doing)+'</span></summary><div class="hq-queue-items">'+g.tasks.slice().sort(function(a,b){return (a.status==='doing'?0:1)-(b.status==='doing'?0:1);}).map(function(t){return '<button type="button" data-queue-task="'+esc(t.id)+'"><span>'+esc(t.title||'제목 없음')+'</span><small>'+esc(t.status==='doing'?'진행 등록':'할 일')+'</small></button>';}).join('')+'</div></details>';
    }).join(''));
  }
  function renderBoard() {
    renderCollaborationQueue();
    var html = boardMarkup();
    if (el.board&&el.board._html!==html){el.board._html=html;el.board.innerHTML=html;}
    if (el.boardWide&&el.boardWide._html!==html){el.boardWide._html=html;el.boardWide.innerHTML=html;}
    var f=$('#hqQuestAssignee');if(f&&state){var opts='<option value="">전체 담당</option>'+state.members.filter(function(m){return !m.scenePlaceholder;}).map(function(m){return '<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>';}).join('');if(f._html!==opts){f._html=opts;f.innerHTML=opts;f.value=questAssignee;}}
  }

  /** 작업실 상단 통계 */
  function renderWorkStats() {
    if (!state || !el.workTodo) return;
    if(!serverDataKnown()){[el.workTodo,el.workDoing,el.workDone].forEach(function(n){if(n)n.textContent='–';});return;}
    var c = { todo: 0, doing: 0, done: 0 };
    (state.tasks||[]).filter(workspaceFilter(HQWorkspace.scope())).forEach(function(t){c[t.status]=(c[t.status]||0)+1;});
    el.workTodo.textContent = String(c.todo);
    if (el.workDoing) el.workDoing.textContent = String(c.doing);
    if (el.workDone) el.workDone.textContent = String(c.done);
  }

  var questQuery='',questAssignee='',questRole='';
  /* V6.62: 지금 걸린 검색·담당·역할을 사람이 읽는 말로 돌려준다(보드 첫 줄 안내에 쓴다). */
  function boardFilterLabels(){
    var labels=[],q=String(questQuery||'').trim();
    if(q)labels.push('검색 “'+q+'”');
    if(questAssignee){var m=findMember(questAssignee);labels.push('담당 '+(m?m.name:questAssignee));}
    if(questRole){
      /* 역할 칸의 값은 id(gpt.ux)다. 화면에는 고른 칸의 한글 이름(UX)을 쓴다. */
      var sel=$('#hqQuestRole'),picked='';
      if(sel&&sel.selectedOptions&&sel.selectedOptions[0])picked=String(sel.selectedOptions[0].textContent||'').trim();
      labels.push('역할 '+(picked||questRole));
    }
    return labels;
  }
  /* V6.62: 검색·필터로 빈 줄이 생겼는데 “비어 있음”만 보이면 업무가 사라진 것처럼 보였다.
     몇 건이 걸렸는지 말하고, 한 번에 풀 수 있는 「조건 지우기」를 보드 첫 줄에 둔다. */
  function boardMarkup() {
    if(!serverDataKnown())return '<p class="board__hint">업무 목록 미확인 · 서버 연결과 데이터 수신을 확인하세요.</p>';
    var ro=!!(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly());
    var lock=ro?' disabled aria-disabled="true"':'';
    var visible=workspaceFilter(HQWorkspace.scope());
    var filters=boardFilterLabels(),filtering=filters.length>0,shown=0;
    var scopeTotal=state.tasks.filter(visible).length;
    var lanes=LANES.map(function (lane) {
      var pool=state.tasks.filter(function(t){return t.status===lane.id&&visible(t)&&(!questRole||(window.HQTeamRoles&&HQTeamRoles.roleOfTitle(t.title)===questRole));});
      var tasks=HQWorkflow44.taskFilter(pool,questQuery,questAssignee);
      shown+=tasks.length;
      var cards = tasks.map(function (t) {
        var m = findMember(t.assigneeId);
        var roleId=window.HQTeamRoles?HQTeamRoles.roleOfTitle(t.title):'';
        var shownTitle=roleId?HQTeamRoles.stripRoleTag(t.title):t.title;
        return '<article class="tcard" draggable="'+(ro?'false':'true')+'" data-task="' + esc(t.id) + '">' +
          (roleId?'<div class="tcard__roletag">'+roleTagMarkup(roleId)+'</div>':'')+
          (window.HQV6TaskEvidence?'<div class="tcard__v6">'+HQV6TaskEvidence.chipHTML(t,state.messages)+'</div>':'')+
          '<button type="button" class="tcard__title tcard__detail" data-act="detail" title="업무 상세 및 관련 링크">' + esc(shownTitle) + '</button>' + messageReferenceMarkup({text:shownTitle}) +
          '<div class="tcard__meta"><span class="hq-quest-priority" data-rank="'+HQWorkflow44.priority(t).rank+'">'+esc(HQWorkflow44.priority(t).label)+'</span>' +
            (m ? '<span class="tcard__who" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
                 '<span class="tcard__name">' + esc(m.name) + '</span>'
               : '<span class="tcard__name">담당 미정</span>') +
          '</div>' +
          '<details class="hq-quest-options"><summary>관련 자료·협업</summary><div class="hq-task-links tcard__links">'+taskLinkHtml(t)+'</div>'+'<div class="hq-workflow-actions"><button type="button" data-act="artifacts">결과물</button><small>업무 #'+esc(t.id)+'</small><button type="button" data-act="reports">관련 보고·결재</button><button type="button" data-act="approval-draft"' + lock + '>결재 초안</button></div>'+
          '<div class="hq-workflow-actions"><button type="button" data-act="meeting-draft"'+lock+'>협의 요청</button><button type="button" data-act="handoff-draft"'+lock+'>업무 인계</button></div>'+
          '</details><div class="tcard__actions">' +
            (lane.id !== 'todo' ? '<button type="button" data-act="back" title="이전 단계" aria-label="이전 단계"' + lock + '>‹</button>' : '') +
            (lane.id !== 'done' ? '<button type="button" data-act="next" title="다음 단계" aria-label="다음 단계"' + lock + '>'+(lane.id==='todo'?'진행 등록':'완료 등록')+'</button>' : '') +
            '<button type="button" data-act="chat" title="관련 업무 진행상황 요청" aria-label="관련 업무 진행상황 요청"' + lock + '>회신 요청</button>' +
             (HQDB.getMode()!=='office_api'?'<button type="button" data-act="del" title="삭제" aria-label="삭제">✕</button>':'') +
          '</div>' +
        '</article>';
      }).join('');
      return '<section class="lane lane--' + lane.id + '" data-lane="' + lane.id + '">' +
        '<header class="lane__head"><span class="lane__dot"></span><h3>' + lane.label + '</h3><span class="lane__n">' + tasks.length + '</span></header>' +
        '<div class="lane__body">' + (cards || '<p class="lane__empty">' + (filtering ? '조건에 맞는 업무 없음' : '비어 있음') + '</p>') + '</div>' +
      '</section>';
    }).join('');
    var note = filtering ? '<p class="board__filter-note" role="status">' +
      '<b>조건에 맞는 업무 ' + shown + '건</b><span>· 전체 ' + scopeTotal + '건</span>' +
      '<span class="board__filter-what">' + esc(filters.join(' · ')) + '</span>' +
      (shown ? '' : '<span class="board__filter-what">업무 번호·제목·담당을 확인해 보세요.</span>') +
      '<button type="button" class="btn btn--sm" data-board-clear>조건 지우기</button></p>' : '';
    return note + lanes + '<p class="board__hint">업무 제목을 누르면 상세와 관련 링크가 열립니다. 카드를 끌어 옮기거나 › 버튼으로 단계를 바꿀 수 있습니다.</p>';
  }
  /* V6.62: 필터 줄의 「초기화」와 보드 첫 줄의 「조건 지우기」가 같은 일을 한다. */
  function resetBoardFilters(){
    questQuery='';questAssignee='';questRole='';
    var q=$('#hqQuestSearch'),f=$('#hqQuestAssignee'),r=$('#hqQuestRole');
    if(q)q.value='';if(f)f.value='';if(r)r.value='';
    renderBoard();
    if(q){try{q.focus();}catch(e){}}
  }

  var selectedWorkspaceTask=null;
  function taskLinkHtml(task){return HQWorkspace.taskLinks(task).map(function(link){return '<a class="hq-task-link"'+(link.workspaceFallback?' data-notion-open':'')+' href="'+esc(link.url)+'" target="_blank" rel="noopener noreferrer"'+(link.workspaceFallback?'':' title="'+esc(link.url)+'"')+'>'+esc(link.label)+' ↗</a>';}).join('');}
  function showWorkspaceTask(id){var t=state&&state.tasks.find(function(x){return String(x.id)===String(id);});if(!t)return;selectedWorkspaceTask=String(t.id);var m=findMember(t.assigneeId);var roleId=window.HQTeamRoles?HQTeamRoles.roleOfTitle(t.title):'';$('#workspaceTaskTitle').textContent=roleId?HQTeamRoles.stripRoleTag(t.title):t.title;$('#workspaceTaskBody').innerHTML=(roleId?'<section class="hq-brief-field"><b>역할</b><p class="tcard__role-meta">'+roleTagMarkup(roleId)+' <code>'+esc(roleId)+'</code></p></section>':'')+'<section class="hq-brief-field"><b>담당 · 상태</b><p>'+esc(m?m.name:'담당 미정')+' · '+esc(t.status==='doing'?'진행 중':t.status==='done'?'완료':'할 일')+' · 우선순위 '+esc(HQWorkflow44.priority(t).label)+'</p></section>'+(window.HQV6TaskEvidence?HQV6TaskEvidence.detailHTML(t,state.messages):'')+((t.note||t.description)?'<section class="hq-brief-field"><b>업무 내용</b><p>'+esc(t.note||t.description)+'</p></section>':'')+'<section class="hq-brief-field"><b>관련 링크</b><div class="hq-task-links">'+taskLinkHtml(t)+'</div></section>';var dlg=$('#workspaceTaskDetail');if(!dlg.open)dlg.showModal();}
  function renderWorkspaceOverview(){
    var host=$('#hqWorkspaceIntro');if(!host||host.hidden||!state)return;
    if(!serverDataKnown()){host.innerHTML='<p>업무 데이터 미확인 · 마지막 수신 이후 서버 상태를 확인해 주세요.</p>';return;}
    var scope=HQWorkspace.scope(),tasks=state.tasks.filter(workspaceFilter(scope));
    var open=tasks.filter(function(t){return t.status!=='done';});var counts={todo:0,doing:0,done:0};tasks.forEach(function(t){counts[t.status]=(counts[t.status]||0)+1;});
    host.innerHTML='<div class="hq-ws-summary"><span>할 일 <b>'+counts.todo+'</b></span><span>진행 <b>'+counts.doing+'</b></span><span>완료 <b>'+counts.done+'</b></span></div><h3>진행할 업무</h3>'+(open.length?open.slice(0,12).map(function(t){var m=findMember(t.assigneeId);return '<div class="hq-ws-task-row"><button type="button" class="hq-ws-task" data-ws-task="'+esc(t.id)+'"><b>'+esc(t.title)+'</b><small>#'+esc(t.id)+' · '+esc(m?m.name:'담당 미정')+' · '+(t.status==='doing'?'진행 중':'할 일')+'</small></button><div class="hq-task-links">'+taskLinkHtml(t)+'</div></div>';}).join(''):'<p>현재 이 분류에 표시할 미완료 업무가 없습니다.</p>')+'<p class="note">분류되지 않은 기존 기록은 내 업무에 남습니다. 모든 업무는 전체 메뉴의 AI 작업 보드에서 볼 수 있어요.</p>';
  }
  function renderCounts() {
    if(!serverDataKnown()){[$('#hqPersonalCount'),$('#hqSystemCount'),el.chatCount,el.chatJumpN,el.boardCount].forEach(function(n){if(n)n.textContent='–';});return;}
    var scope=HQWorkspace.scope();
    var personal=workspaceFilter('personal'),system=workspaceFilter('system'),visible=workspaceFilter(scope);
    var pc=$('#hqPersonalCount'),sc=$('#hqSystemCount');if(pc)pc.textContent=state.tasks.filter(function(t){return t.status!=='done'&&personal(t);}).length;if(sc)sc.textContent=state.tasks.filter(function(t){return t.status!=='done'&&system(t);}).length;
    if(el.chatCount)el.chatCount.textContent=String(state.messages.filter(function(m){return visible(m);}).length);
    if(el.chatJumpN)el.chatJumpN.textContent=String(state.messages.filter(personal).length);
    if(el.boardCount)el.boardCount.textContent=String(state.tasks.filter(function(t){return t.status!=='done'&&visible(t);}).length);
  }

  function renderMemberSelects() {
    var assignable = state.members.filter(function(m){return !m.scenePlaceholder&&(['jihun','gpt','pickle1','pickle2','notion','gemini'].indexOf(m.id)>=0 || (HQDB.getMode()==='local' && m.id==='claude'));});
    var sig = HQDB.getMode()+'|'+state.members.map(function (m) { return m.id + ':' + m.name + ':'+!!m.scenePlaceholder; }).join('|');
    if (sig === ui.senderSig) {refreshRoutingPreview();return;}
    ui.senderSig = sig;

    if (el.senderSelect) {
      el.senderSelect.innerHTML = state.members.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + (m.role ? ' · ' + esc(m.role) : '') + '</option>';
      }).join('');
      el.senderSelect.value = findMember(ui.lastSenderId) ? ui.lastSenderId : (state.members[0] && state.members[0].id);
      syncOfficeSender();
    }
    if (el.taskAssignee) {
      var keepAssignee=el.taskAssignee.value;
      el.taskAssignee.innerHTML = '<option value="__auto__">자동 담당 분류</option>' + assignable.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>';
      }).join('');
      el.taskAssignee.value=assignable.some(function(m){return m.id===keepAssignee;})?keepAssignee:'__auto__';
    }
    if (el.taskAssignee2) {
      var keepAssignee2=el.taskAssignee2.value;
      el.taskAssignee2.innerHTML = el.taskAssignee ? el.taskAssignee.innerHTML : '';
      el.taskAssignee2.value=assignable.some(function(m){return m.id===keepAssignee2;})?keepAssignee2:'__auto__';
    }
    refreshRoutingPreview();
    if (window.HQLedger && HQLedger.refreshActors) HQLedger.refreshActors(state.members, OWNER_ID);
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
    if(HQDB.getMode()!=='local') {
      if(readOnlyBlocked())return;setView('meeting','personal');var input=el.meetingInput;if(!input.value.trim())input.value='[회의 요청] @전체 안건: ';input.focus();
      return;
    }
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
    $$('[data-home-ws]').forEach(function(b){b.addEventListener('click',function(){var n=b.dataset.homeWs;if(n==='chat'){focusHomeChat();}else setView(n,n==='system'?'system':'personal');});});
    $('#homeChatRecipients').querySelector('summary').addEventListener('click',function(e){if(readOnlyBlocked())e.preventDefault();});
    restoreHomeAccounts();
    $('#homeChatChecks').addEventListener('change',function(e){var n=e.target;if(homeAutoPick&&n.dataset.homeAccount){setHomeAccounts([n.dataset.homeAccount]);return;}homeAutoPick=false;renderHomeChatRoute();});
    $('#homeChatModels').addEventListener('change',function(ev){var s=ev.target;if(s.dataset.homeModel){homeModelChoices[s.dataset.homeModel]=s.value;renderHomeChatRoute();}});
    $('#homeChatPickDone').addEventListener('click',function(){$('#homeChatRecipients').open=false;$('#homeChatInput').focus();});
    $('#homeChatAll').addEventListener('click',function(){if(readOnlyBlocked())return;setHomeAccounts(isBroadcast(homeAccounts())?[]:HQWorkspace.broadcastAccounts);});
    document.addEventListener('pointerdown',function(ev){var picker=$('#homeChatRecipients');if(picker.open&&!picker.contains(ev.target)&&!ev.target.closest('#homeChatAll'))picker.open=false;});
    $('#homeChatForm').addEventListener('submit',function(e){e.preventDefault();sendHomeChat();});
    renderHomeChatRoute();
    // 입력한 @멘션을 담당 비서 체크에 바로 반영: 멘션이 있으면 멘션한 비서만 체크된다.
    $('#homeChatInput').addEventListener('input',function(){if(!HQWorkspace.mentionedAccounts)return;var want=HQWorkspace.mentionedAccounts(this.value),cur=homeAccounts();if(want.length&&(want.length!==cur.length||want.some(function(k){return cur.indexOf(k)<0;})))setHomeAccounts(want);});
    $('#homeChatInput').addEventListener('input',function(){clearTimeout(draftTimer);draftTimer=setTimeout(saveHomeDraft,400);});
    window.addEventListener('pagehide',saveHomeDraft);document.addEventListener('visibilitychange',function(){if(document.hidden)saveHomeDraft();});
    restoreHomeDraft();
    $('#homeChatInput').addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();sendHomeChat();}});
    $('#homeChatLog').addEventListener('click',onAskAction);
    $('#homeChatLog').addEventListener('toggle',onAskFold,true);
    if($('#homeAskBulk'))$('#homeAskBulk').addEventListener('click',onAskBulk);
    $('#homeChatRoom').addEventListener('click',function(){HQWorkspace.open('chat','system');});
    $('#homeChatFull').addEventListener('click',function(){if(HQWorkspace.active()==='personalChat')HQWorkspace.close();else HQWorkspace.open('personalChat','personal');});
    document.addEventListener('hq:personal-draft',function(e){focusHomeChat(e.detail&&e.detail.text);});
    document.addEventListener('hq:actor-command',function(e){var t=e.detail||{},id=t.account,role=t.role||'',input=$('#homeChatInput');if(!state||!input||!HQWorkspace.personalAccounts[id])return;if(role&&(!window.HQTeamRoles||HQTeamRoles.accountOfRole(role)!==id))return;HQWorkspace.open('personalChat','personal');if(readOnlyBlocked()){focusHomeChat();return;}if(input.value.trim()){focusHomeChat();toast('작성 중인 업무 지시를 먼저 전송하거나 비워 주세요. 기존 담당자와 초안을 유지합니다.');return;}delete homeModelChoices[id];var host=$('#homeChatModels');if(host)delete host.dataset.accounts;setHomeAccounts([id]);focusHomeChat(role?HQTeamRoles.orderDraft(role):'');toast((role?'역할 '+role:HQWorkspace.personalAccounts[id])+' · 담당 비서 선택 완료');});
    $('#hqWorkspaceAll').addEventListener('click',function(){var v=HQWorkspace.active();HQWorkspace.open(v==='system'||v==='personal'?'work':v,'all');});
    $('#hqWorkspaceSettings').addEventListener('click',openDbDialog);
    $('#hqWorkspaceIntro').addEventListener('click',function(e){var b=e.target.closest('[data-ws-task]');if(b)showWorkspaceTask(b.dataset.wsTask);});
    $('#hqCollaborationQueue').addEventListener('click',function(e){var b=e.target.closest('[data-queue-task]');if(b)showWorkspaceTask(b.dataset.queueTask);});
    $('#homeShowAcks').addEventListener('change',renderHomeChat);
    $('#homeDailyActions').addEventListener('click',function(e){var b=e.target.closest('[data-home-action]');if(!b)return;setView('daily','personal');var id=b.dataset.homeAction;requestAnimationFrame(function(){var target=Array.from(document.querySelectorAll('[data-hqd-detail]')).find(function(x){return x.getAttribute('data-hqd-detail')===id;});if(target)target.click();});});
    $('#homeFocusList').addEventListener('click',function(e){var b=e.target.closest('[data-focus-task]');if(b)showWorkspaceTask(b.dataset.focusTask);});
    $('#hqQuestSearch').addEventListener('input',function(){questQuery=this.value;renderBoard();});$('#hqQuestAssignee').addEventListener('change',function(){questAssignee=this.value;renderBoard();});$('#hqQuestRole')&&$('#hqQuestRole').addEventListener('change',function(){questRole=this.value;renderBoard();});$('#hqQuestReset').addEventListener('click',function(){resetBoardFilters();});
    Array.prototype.forEach.call([el.board,el.boardWide],function(host){if(!host||host._clearWired)return;host._clearWired=true;host.addEventListener('click',function(e){if(!e.target.closest('[data-board-clear]'))return;resetBoardFilters();});});
    var workRanksReload=$('#hqWorkRanksReload');if(workRanksReload)workRanksReload.addEventListener('click',function(){renderWorkRanks(true);});
    $('#workspaceTaskFiles').addEventListener('click',function(){if(selectedWorkspaceTask&&window.HQResults){$('#workspaceTaskDetail').close();HQResults.openTask(selectedWorkspaceTask);}});
    $('#workspaceTaskClose').addEventListener('click',function(){$('#workspaceTaskDetail').close();});
    $('#workspaceTaskBoard').addEventListener('click',function(){$('#workspaceTaskDetail').close();if(selectedWorkspaceTask)revealWorkflowTarget('task',selectedWorkspaceTask);});
    el.connBtn.addEventListener('click', function () { openDbDialog(); });
    /* V6.23 B2: 키 재입력·재시도 진입점(앱 밖 모듈도 쓸 수 있게 노출) */
    window.HQConnect = {
      openSettings: function () { openDbDialog(); },
      openKeyEditor: function () { openDbDialog({ focusKey: true }); },
      retry: function () { return HQDB.refreshOffice(); },
      connectWithKey: function (key, say) { var c = HQDB.getConfig(); c.mode = 'office_api'; c.office = { baseUrl: (c.office && c.office.baseUrl) || window.HQConnectCard.SERVER, key: String(key || '').trim(), pollMs: (c.office && c.office.pollMs) || 5000 }; return connectWith(c, say); },
      disconnect: function () { HQDB.useLocal(); renderStatus(HQDB.getStatus()); syncOfficeSender(); renderFloor(); toast('서버 연결을 해제하고 로컬 데모로 바꿨습니다. 저장된 키는 설정창에서 지울 수 있습니다.'); }
    };
    /* 읽기 전용 배지·배너 — 누르면 [AWS 비서실 서버] 설정창으로 바로 이동 */
    var refresh=$('#hqRefreshState');if(refresh)refresh.addEventListener('click',function(){if(!HQDB.refreshOffice())openDbDialog();});
    document.querySelectorAll('[data-connect-write]').forEach(function(btn){btn.addEventListener('click',function(){openDbDialog();});});
    [el.readonlyBadge, el.readonlyBannerBtn,$('#readonlyChatBannerBtn')].forEach(function (btn) {
      if (!btn) return;
      btn.addEventListener('click', function () {
        openDbDialog();
        var key = $('#officeKey');
        if (key) setTimeout(function () { try { key.focus({ preventScroll: true }); } catch (e) { key.focus(); } }, 60);
      });
    });
    if(el.activityList)el.activityList.addEventListener('click',function(e){var b=e.target.closest('[data-audit-report]');if(!b)return;if(window.HQLedger)HQLedger.openLinkedReport(b.dataset.auditReport);});
    var harvestJump = $('#harvestJump');
    if (harvestJump) harvestJump.addEventListener('click', function () {
      setView('daily','personal');
      requestAnimationFrame(function(){
        var target=$('#dailyRoomBody .hqd-ss')||$('#dailyRoomBody');
        if(target){target.scrollIntoView({block:'start',behavior:'auto'});}
      });
    });
    if (el.approvalJump) {
      el.approvalJump.addEventListener('click', function () {
        setView('approval','personal');
      });
    }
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
        window.dispatchEvent(new Event('resize'));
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
      el.chatJump.addEventListener('click',function(){focusHomeChat();});
    }
    if(el.meetingAgenda)el.meetingAgenda.addEventListener('click',function(e){var b=e.target.closest('[data-meeting-task]');if(!b)return;var task=state.tasks.find(function(t){return String(t.id)===b.dataset.meetingTask;});if(task)collaborationDraft(task,'meeting');});
    $('#hqMeetingSession').addEventListener('change',function(e){if(e.target.id==='hqMeetingSelect'){selectedMeetingId=e.target.value;renderMeetingSession(serverDataKnown());}});
    $('#hqMeetingSession').addEventListener('click',function(e){var b=e.target.closest('[data-session-action],[data-session-receipt]');if(!b)return;if(b.dataset.sessionAction){meetingEvent(b.dataset.sessionAction);return;}var rm=state.messages.find(function(m){return String(m.id)===b.dataset.sessionReceipt;});if(rm&&window.HQReceipts)HQReceipts.open({id:rm.id,text:rm.text,scope:currentAuditScope,identity:HQDB.officeIdentity,request:HQDB.officeRequest,name:function(id){var m=findMember(id);return m?m.name:id;},toast:toast});});
    if(el.meetingLog)el.meetingLog.addEventListener('click',function(e){var jump=e.target.closest('[data-jump-msg],[data-jump-task]');if(jump){revealWorkflowTarget(jump.dataset.jumpTask?'task':'msg',jump.dataset.jumpTask||jump.dataset.jumpMsg);return;}var b=e.target.closest('[data-meeting-receipt]');if(!b||!window.HQReceipts)return;var rm=state.messages.find(function(m){return String(m.id)===b.dataset.meetingReceipt;});if(rm)HQReceipts.open({id:rm.id,text:rm.text,scope:currentAuditScope,identity:HQDB.officeIdentity,request:HQDB.officeRequest,name:function(id){var m=findMember(id);return m?m.name:id;},toast:toast});});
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
    /* 첫 화면은 채팅 탭이 열려 있다 — 모바일 '비서실 채팅' 버튼을 바로 숨긴다(P7 QA D2) */
    document.documentElement.classList.toggle('is-chat-open', !el.viewChat.hidden);

    el.chatScroll.addEventListener('click',function(e){
      var receipt=e.target.closest('[data-receipt-msg]');
      if(receipt&&window.HQReceipts){var rm=state.messages.find(function(m){return String(m.id)===receipt.dataset.receiptMsg;});if(rm)HQReceipts.open({id:rm.id,text:rm.text,scope:currentAuditScope,identity:HQDB.officeIdentity,request:HQDB.officeRequest,name:function(id){var m=findMember(id);return m?m.name:id;},toast:toast});return;}
      var jump=e.target.closest('[data-jump-msg],[data-jump-task]');
      if(jump){revealWorkflowTarget(jump.dataset.jumpTask?'task':'msg',jump.dataset.jumpTask||jump.dataset.jumpMsg);return;}
      var b=e.target.closest('[data-reply-msg],[data-task-msg]');
      if(!b)return;
      var id=b.dataset.replyMsg||b.dataset.taskMsg;
      var msg=state.messages.find(function(m){return String(m.id)===String(id);});
      if(!msg)return;
      if(b.dataset.replyMsg) {
        var mention=MENTIONS.find(function(x){return x.member===msg.authorId;});
        openChatDraft((mention?mention.key+' ':'')+'[회신 #'+msg.id+'] ', '원문 ID가 포함된 회신 초안입니다. 아직 전송하지 않았습니다.');
      } else {
        setView('work');
        if(el.taskTitle2.value.trim()){toast('기존 업무 초안을 먼저 저장하거나 지워 주세요.');return;}
        el.taskTitle2.value=('[메시지 #'+msg.id+'] '+String(msg.text||'').replace(/\s+/g,' ')).slice(0,120);
        refreshRoutingPreview();
        el.taskTitle2.focus();
        toast('업무 초안 생성 · 담당자를 선택하고 업무 추가를 누르세요.');
      }
    });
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
    el.taskAssignee.addEventListener('change', refreshRoutingPreview);
    el.taskTitle.addEventListener('input', refreshRoutingPreview);
    if (el.taskForm2) {
      el.taskForm2.addEventListener('submit', function (e) {
        e.preventDefault();
        addTask(el.taskTitle2, el.taskAssignee2);
      });
    }
    if (el.taskAssignee2) {
      el.taskAssignee2.addEventListener('change', refreshRoutingPreview);
      el.taskTitle2.addEventListener('input', refreshRoutingPreview);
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
    if(!HQWorkspace.isOpen()||HQWorkspace.active()!=='chat')HQWorkspace.open('chat',HQWorkspace.isOpen()?HQWorkspace.scope():'personal');
    ui.tab=tab;
    var chat = tab === 'chat';
    el.tabChat.classList.toggle('is-active', chat);
    el.tabBoard.classList.toggle('is-active', !chat);
    el.tabChat.setAttribute('aria-selected', String(chat));
    el.tabBoard.setAttribute('aria-selected', String(!chat));
    el.viewChat.hidden = !chat;
    el.viewBoard.hidden = chat;
    /* 채팅 패널이 열린 동안은 모바일 '비서실 채팅' 버튼을 숨긴다(P7 QA D2) */
    document.documentElement.classList.toggle('is-chat-open', chat);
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

  /* ── 읽기 전용(공용키) UX 가드 ─────────────────────────────────
     서버가 확인한 신원이 legacy 이거나 쓰기 권한이 없으면 배지·잠금을 걸고,
     쓰기 경로에서는 서버 호출 전에 막아 '눌렀는데 나중에 토스트' 혼란을 없엔다. */
  /* 이미 확인한 신원은 잠깐 끊겨도 유지한다. 쓰던 글과 입력칸이 사라지지 않게 한다.
     키가 거절되거나(401·403) 다른 서버로 바꾸면 버리고 처음처럼 다시 확인한다. */
  var verified=null;
  function verifiedIdentity(){return verified&&verified.gen===HQDB.getConnectionGeneration()&&(HQDB.getStatus()||{}).action!=='rekey'?verified.identity:null;}
  function applyReadonlyGuard(identity) {
    if (!window.HQReadonlyGuard) return null;
    var st=window.HQReadonlyGuard.apply(document,identity,HQDB.getMode());var note=$('#homeChatStatus');if(note)note.textContent=st.readOnly?st.label:HQDB.getMode()==='office_api'?(identity&&identity.canWrite?(serverDataKnown()?'서버 연결됨':'다시 연결하는 중'):'인증 확인 중'):'서버 연결 전';
    /* legacy 는 발신자를 고를 수 있으면 정상 로그인처럼 보인다 — 선택 자체를 잠근다 */
    if(st&&st.readOnly&&el.senderSelect)el.senderSelect.disabled=true;renderHomeChatRoute();if(state){renderBoard();}
    return st;
  }
  function readOnlyBlocked() {
    if(HQDB.getMode()==='office_api'&&sceneConnectionChanging){toast('서버 연결 변경 중입니다.');return true;}
    if (!(window.HQReadonlyGuard && window.HQReadonlyGuard.isReadOnly())) return false;
    toast(window.HQReadonlyGuard.blockedMessage());
    return true;
  }

  function syncOfficeSender() {
    if (!el.senderSelect) return;
    if (HQDB.getMode() !== 'office_api') {
      el.senderSelect.disabled = false;
      applyReadonlyGuard(null);   /* 로컬 데모·다른 저장소는 기존 그대로 */
      return;
    }
    /* 신원 확인 전에는 발신자를 잠근다 — 공용키인데 '지훈'으로 열려 정상 로그인처럼 보이던 함정 */
    el.senderSelect.disabled = true;
    applyReadonlyGuard(verifiedIdentity());
    if(!serverDataKnown())return;
    var cfg = JSON.stringify(HQDB.getConfig().office || {});
    HQDB.officeIdentity().then(function(identity){
      if (HQDB.getMode() !== 'office_api' || !serverDataKnown() || cfg !== JSON.stringify(HQDB.getConfig().office || {})) return;
      verified={gen:HQDB.getConnectionGeneration(),identity:identity};
      var st = applyReadonlyGuard(identity);
      if (st && st.readOnly) return;   /* 읽기 전용은 발신자 선택도 잠근 채 둔다 */
      if (identity && identity.actor && findMember(identity.actor) && !findMember(identity.actor).scenePlaceholder) {
        el.senderSelect.value = identity.actor;
        ui.lastSenderId = identity.actor;
        ui.actorId = identity.actor; renderHomeChat();
        el.senderSelect.disabled = true;
        return;
      }
      applyReadonlyGuard(null);el.senderSelect.disabled=true;
    }).catch(function(){if(HQDB.getMode()==='office_api'&&cfg===JSON.stringify(HQDB.getConfig().office||{}))applyReadonlyGuard(verifiedIdentity());});
  }
  function currentSender() {
    return findMember(el.senderSelect.value) || state.members[0];
  }
  var officeSending = false;
  /* 보내기 실패를 할 일 중심으로 말한다. 서버에 들어갔는지 모르는 실패와 확실한 거절을 나눈다. */
  function sendFailText(e){
    var s=Number(e&&e.status)||0,m=String(e&&e.message||e);
    if(s===401||s===403)return '이 키로는 보낼 수 없어요. 연결 설정에서 키를 확인해 주세요.';
    if(/중복 방지를 위해/.test(m))return '보내졌는지 확인하지 못했어요. 대화에 이 글이 없으면 다시 보내 주세요.';
    return m;
  }
  function submitOfficeChat(input,room,button,options) {
    options=options||{};
    if (officeSending || !input.value.trim()) return;
    if(readOnlyBlocked())return;
    var original=input.value.trim(),text;try{text=options.payload||HQWorkspace.tagged(original,options.scope||HQWorkspace.scope(),2000);}catch(e){toast(e.message);return;}var selected=currentSender();
    if (!selected) return;
    officeSending = true;var sendingScope=currentAuditScope();
    if (button) {button.disabled = true;button.setAttribute('aria-busy','true');button.dataset.hqActionState='pending';}
    var second=null,warn='';
    HQDB.sendOfficeMessage(selected.id, text, room).then(function(msg){
      if(!msg||!options.followUp||sendingScope!==currentAuditScope())return msg;
      /* 토론: 주제 글이 저장된 뒤 그 번호로 시작 글을 보낸다. 실패해도 주제를 다시 보내지 않게 한다. */
      return Promise.resolve().then(function(){return HQDB.sendOfficeMessage(selected.id,options.followUp(msg),room);})
        .then(function(m){second=m;},function(){warn='주제는 올라갔지만 토론 시작은 확인하지 못했어요. 대화에 없으면 카드의 AI 토론 버튼으로 열어 주세요.';}).then(function(){return msg;});
    }).then(function(msg){
      if(!msg||sendingScope!==currentAuditScope())return;
      if(button)button.dataset.hqActionState='success';
      if(options.onResult)options.onResult(true,warn);
      if(input.value.trim()===original)input.value='';
      if(input===$('#homeChatInput'))saveHomeDraft();
      if (input === el.chatInput) { autosize(); hideMentionPop(); }
      if (!state.messages.some(function(m){return String(m.id)===String(msg.id);})) state.messages.push(msg);
      if (second && !state.messages.some(function(m){return String(m.id)===String(second.id);})) state.messages.push(second);
      state.messages.sort(function(a,b){return String(a.at).localeCompare(String(b.at));});
      ui.lastSenderId = msg.authorId;
      pushActivity(state,'message',(findMember(msg.authorId)||{name:msg.authorId}).name+'님 메시지 저장 완료');
      renderAll();
      toast('서버 저장 완료 · 메시지 #' + msg.id);
    }).catch(function(e){
      if(sendingScope===currentAuditScope()){if(button)button.dataset.hqActionState='error';var why=sendFailText(e);if(options.onResult)options.onResult(false,why);toast(why);}
    }).finally(function(){
      officeSending=false;
      if(button){button.removeAttribute('aria-busy');button.disabled=!!(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly());if(sendingScope!==currentAuditScope()||button.dataset.hqActionState==='pending')delete button.dataset.hqActionState;var outcome=button.dataset.hqActionState;setTimeout(function(){if(button.dataset.hqActionState===outcome&&button.getAttribute('aria-busy')!=='true')delete button.dataset.hqActionState;},1800);}
    });
  }

  var lastSentSig = '';
  var lastSentAt = 0;

  function sendMessage() {
    if (!state) return;
    if (HQDB.getMode() === 'office_api') { submitOfficeChat(el.chatInput, 'lounge', el.sendBtn); return; }
    var text=el.chatInput.value.trim();if(!text)return;try{text=HQWorkspace.tagged(text,HQWorkspace.scope(),2000);}catch(e){toast(e.message);return;}
    var author=currentSender();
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

  function collaborationDraft(task,kind){
    if(readOnlyBlocked())return;
    var mention=kind==='meeting'?MENTIONS.find(function(m){return m.member===task.assigneeId;}):null;
    openChatDraft(HQCollab.draft(kind,task.id,mention?mention.key:'',task.title),'협업 초안입니다. 대상과 내용을 확인한 뒤 전송하세요.');
  }
  function openChatDraft(prefix,notice){
    if(readOnlyBlocked())return;
    setTab('chat');
    var t=el.chatInput;
    t.value=(t.value.trim()?t.value+'\n':'')+prefix;
    t.focus({preventScroll:true});t.setSelectionRange(t.value.length,t.value.length);
    autosize();hideMentionPop();
    if(el.panel)el.panel.scrollIntoView({block:'nearest'});
    if(notice)toast(notice);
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
      return !q || [mn.key.slice(1)].concat(mn.aliases||[]).some(function(k){return k.toLowerCase().indexOf(q)===0});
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
  var taskSending = false;
  function mutateLiveTask(id,data,onSuccess) {
    if(readOnlyBlocked())return;
    if(taskSending){toast('업무 저장 중입니다.');return;}
    taskSending=true;
    var buttons=$$('#taskForm button[type="submit"],#taskForm2 button[type="submit"],#board [data-act="next"],#board [data-act="back"],#boardWide [data-act="next"],#boardWide [data-act="back"]');
    var prior=buttons.map(function(b){return b.disabled;});buttons.forEach(function(b){b.disabled=true;});
    HQDB.mutateOfficeTask(id,data).then(function(task){
      if(!task)return;
      state.tasks=state.tasks.filter(function(t){return String(t.id)!==String(task.id);}).concat([task]);
      pushActivity(state,'task','서버 업무 #'+task.id+' 저장 완료 · '+task.title);
      renderAll();
      if(onSuccess)onSuccess(task);
      toast('서버 업무 #'+task.id+' 저장 완료');
    }).catch(function(e){toast(String(e&&e.message||e));}).finally(function(){
      taskSending=false;buttons.forEach(function(b,i){b.disabled=prior[i];});
      if(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly())applyReadonlyGuard({role:'legacy',canWrite:false});
    });
  }
  /* ── V4.17 역할(편제 단일 출처 assets/org/roster.json) ── */
  function roleOf(roleId){return window.HQTeamRoles&&HQTeamRoles.jobMap?HQTeamRoles.jobMap[roleId]:null;}
  function roleTitle(title){return window.HQTeamRoles?HQTeamRoles.stripRoleTag(title):title;}
  function roleTagMarkup(roleId,plain){
    var job=roleOf(roleId);if(!job)return '';
    return '<span class="hq-role-badge'+(job.character?' hq-role-badge--office':'')+'" title="'+esc(roleId)+' · '+esc(job.scope||'')+'"'+(plain?' data-role-only="1"':'')+'><b>'+esc(job.title)+'</b> · '+esc(job.parentName)+'</span>';
  }
  function effectiveRole(roleEl,title,route){
    var picked=roleEl&&roleEl.value;
    if(picked&&roleOf(picked))return picked;
    var inTitle=window.HQTeamRoles?HQTeamRoles.roleOfTitle(title):'';
    if(inTitle)return inTitle;
    return route&&route.state==='suggested'&&roleOf(route.role)?route.role:'';
  }
  /** 업무 폼의 역할 선택지를 편제 18직무로 채운다(계정별 묶음). */
  function renderRoleOptions(){
    if(!window.HQTeamRoles||!HQTeamRoles.jobs)return;
    [el.taskRole,el.taskRole2].forEach(function(sel){
      if(!sel||sel._filled)return;
      var groups={};
      HQTeamRoles.jobs.forEach(function(job){(groups[job.parent]||(groups[job.parent]=[])).push(job);});
      sel.innerHTML='<option value="">역할 자동</option>'+HQTeamRoles.accounts.filter(function(a){return groups[a];}).map(function(a){
        return '<optgroup label="'+esc(HQTeamRoles.accountName[a])+'">'+groups[a].map(function(job){
          return '<option value="'+esc(job.id)+'">'+esc(job.title)+'</option>';}).join('')+'</optgroup>';
      }).join('');
      sel._filled=true;
    });
    if(el.questRole&&!el.questRole._filled){
      var byParent={};
      HQTeamRoles.jobs.forEach(function(job){(byParent[job.parent]||(byParent[job.parent]=[])).push(job);});
      el.questRole.innerHTML='<option value="">전체 역할</option>'+Object.keys(byParent).map(function(a){
        return '<optgroup label="'+esc(HQTeamRoles.accountName[a]||a)+'">'+byParent[a].map(function(job){
          return '<option value="'+esc(job.id)+'">'+esc(job.title)+'</option>';}).join('')+'</optgroup>';
      }).join('');
      el.questRole._filled=true;
    }
  }
  /** 역할 상세 카드의 '이 역할로 지시' — 채팅 입력창에 [역할id] @상위계정 을 채운다(전송은 대표가). */
  function orderRole(roleId){
    if(!window.HQTeamRoles)return;
    var job=HQTeamRoles.jobMap[roleId];
    if(!job){toast('알 수 없는 역할입니다.');return;}
    var draft=HQTeamRoles.orderDraft(roleId);
    if(HQWorkspace.isOpen()&&HQWorkspace.scope()!=='personal'){setTab('chat');openChatDraft(draft,'['+roleId+'] 역할 지시 초안 · 대상을 확인하고 보내세요');return;}
    setHomeAccounts([job.parent]);
    focusHomeChat(draft);
    toast('['+job.title+'] 역할 지시 초안을 채웠습니다 · 전송은 직접 확인하세요');
  }

  function routingFor(title,select){
    if(!window.HQAutoRoute||!state||!select)return {state:'unavailable'};
    return HQAutoRoute.classify(title,state.members,Array.from(select.options).map(function(o){return o.value;}));
  }
  function refreshRoutingPreview(){
    [[el.taskTitle,el.taskAssignee],[el.taskTitle2,el.taskAssignee2]].forEach(function(pair){
      var title=pair[0],select=pair[1];if(!title||!select)return;
      var option=Array.from(select.options).find(function(o){return o.value==='__auto__';});
      if(!option)return;
      var roleEl=pair[1]===el.taskAssignee2?el.taskRole2:el.taskRole;
      var route=routingFor(roleTitle(title.value),pair[1]),member=route.account&&findMember(route.account),roleId=route.role||'';
      var eff=effectiveRole(roleEl,title.value,route),effJob=roleOf(eff);
      var effAssignable=effJob&&Array.from(pair[1].options).some(function(o){return o.value===effJob.parent;});
      option.textContent=route.state==='suggested'?'자동 · '+(member?member.name:route.account)+' / '+route.label+(roleId?' ['+roleId+']':'')
        :effAssignable?'자동 · 역할 고정 · '+HQTeamRoles.accountName[effJob.parent]+' / '+effJob.title+' ['+eff+']'
        :route.state==='unavailable'?'자동 · 담당 확인 필요 ('+route.label+')':'자동 담당 분류';
      select.title='계정 배정과 역할 표기만 합니다. 모델 실행 및 비용 승인과는 별개입니다.';
    });
  }
  function addTask(titleEl, assignEl) {
    titleEl = titleEl || el.taskTitle;
    assignEl = assignEl || el.taskAssignee;
    if (!titleEl) return;
    var originalTitle=titleEl.value.trim();if(!originalTitle){titleEl.focus();return;}var title;try{title=HQWorkspace.tagged(originalTitle,HQWorkspace.scope(),120);}catch(e){toast(e.message);return;}
    var roleEl = assignEl===el.taskAssignee2 ? el.taskRole2 : el.taskRole;
    var assigneeId = assignEl ? assignEl.value : '';
    var route=null,roleId='';
    if(assigneeId==='__auto__'){
      route=routingFor(roleTitle(title),assignEl);
      var picked=roleEl&&roleEl.value&&roleOf(roleEl.value)?roleEl.value:'';
      roleId=effectiveRole(roleEl,title,route);
      var roleParent=roleId&&window.HQTeamRoles?HQTeamRoles.accountOfRole(roleId):'';
      var parentAssignable=!!roleParent&&Array.from(assignEl.options).some(function(o){return o.value===roleParent;});
      if(roleId&&parentAssignable)assigneeId=roleParent;
      else if(!roleId&&route.state==='suggested')assigneeId=route.account;
      else{toast(roleId?'선택한 역할의 상위 계정이 지금 배정 가능한 명부에 없습니다. 담당자를 직접 선택해 주세요.':'자동 배정 가능한 담당 계정을 확인하지 못했습니다. 담당자를 직접 선택해 주세요.');return;}
    } else {
      roleId=effectiveRole(roleEl,title,null);
      if(roleId&&window.HQTeamRoles&&HQTeamRoles.accountOfRole(roleId)!==assigneeId){toast('선택한 역할의 상위 계정은 '+HQTeamRoles.accountName[HQTeamRoles.accountOfRole(roleId)]+'입니다. 담당자를 함께 맞춰 주세요.');return;}
    }
    if(!assigneeId){toast('담당자를 선택해 주세요.');return;}
    if(window.HQTeamRoles&&roleId)title=HQTeamRoles.tagTitle(title,roleId,120);
    if (HQDB.getMode()==='office_api') {
      mutateLiveTask(null,{title:title,assigneeId:assigneeId,status:'todo'},function(){
        ui.lastAssignee=assigneeId;
        if(titleEl.value.trim()===originalTitle){titleEl.value='';if(roleEl)roleEl.value='';}
        refreshRoutingPreview();
        titleEl.focus();
      });
      return;
    }
    commit(function (s) {
      s.tasks.push({ id: 'task_' + uid(), title: title, status: 'todo', assigneeId: assigneeId, createdAt: nowIso(), updatedAt: nowIso() });
      var m = findMember(assigneeId);
      pushActivity(s, 'task', (m ? m.name : '담당자') + '님 업무가 추가되었습니다 · ' + (window.HQTeamRoles?HQTeamRoles.stripRoleTag(title):title));
    });
    ui.lastAssignee = assigneeId;
    titleEl.value = '';
    if(roleEl)roleEl.value='';
    refreshRoutingPreview();
    titleEl.focus();
    toast('업무를 추가했습니다');
  }

  function moveTask(id, status) {
    if (!status || LANES.every(function (l) { return l.id !== status; })) return;
    var task = state.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task || task.status === status) return;
    if(HQDB.getMode()==='office_api'){
      mutateLiveTask(task.id,{title:task.title,assigneeId:task.assigneeId,status:status});return;
    }
    var laneLabel = (LANES.filter(function (l) { return l.id === status; })[0] || {}).label || status;
    commit(function (s) {
      var t = s.tasks.filter(function (x) { return x.id === id; })[0];
      if (!t) return;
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
  function openDbDialog(opts) {
    opts=opts||{};
    var cfg = HQDB.getConfig();
    $$('input[name="dbmode"]', el.dbForm).forEach(function (r) { r.checked = r.value === cfg.mode; });
    $('#officeUrl').value = (cfg.office && cfg.office.baseUrl) || '';
    $('#officeKey').value = opts.focusKey ? '' : ((cfg.office && cfg.office.key) || '');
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
    if (!el.dbDialog.open) el.dbDialog.showModal();
    if (opts.focusKey) {
      /* V6.23 B2: 유효하지 않은 키를 지우고 바로 다시 입력하게 한다. */
      var keyEl = $('#officeKey');
      if (keyEl) { try { keyEl.focus({ preventScroll: true }); keyEl.select(); } catch (e) { try { keyEl.focus(); } catch (_) {} } }
      dbStatusLine('err', 'x-api-key를 다시 입력해 주세요. 입력한 키는 이 브라우저에만 저장됩니다.');
    }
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

  function dbStatusLine(kind, text, opts) {
    el.dbStatus.hidden = false;
    el.dbStatus.className = 'dlg__status ' + kind;
    el.dbStatus.textContent = text;
    /* V6.23 B2: 401/403/빈 키는 바로 다시 입력할 수 있게 버튼을 붙인다. */
    if (opts && opts.rekey) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--sm';
      btn.textContent = '키 다시 입력';
      btn.addEventListener('click', function () {
        var keyEl = $('#officeKey');
        if (!keyEl) return;
        keyEl.value = '';
        keyEl.focus();
        dbStatusLine('wait', '새 x-api-key를 입력한 뒤 [연결 테스트] 또는 [저장 후 적용]을 누르세요.');
      });
      el.dbStatus.appendChild(btn);
    }
    /* V6.23.2 P2-1: 본문이 길어도 상태 문구가 스크롤 밖에 숨어 조용히 실패한 것처럼 보이지 않게 한다. */
    if (window.HQDBStatus && window.HQDBStatus.reveal) window.HQDBStatus.reveal(el.dbStatus);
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
      if (!r.ok && r.action === 'rekey') { dbStatusLine('err', '연결 실패 · ' + r.detail, { rekey: true }); return; }
      dbStatusLine(r.ok ? 'ok' : 'err', (r.ok ? (r.readOnly?'연결됨 · 읽기 전용 · ':r.identityUnknown?'연결됨 · 권한 미확인 · ':'연결 성공 · ') : '연결 실패 · ') + r.detail);
    }).catch(function (e) {
      dbStatusLine('err', '연결 실패 · ' + e.message);
    }).then(function () { $('#testBtn').disabled = false; });
  }

  function applyConnection() { return connectWith(collectDbForm(), dbStatusLine); }
  /* 설정창과 연결 칸(js/v6/connect-card.js)이 같은 길로 연결한다. say(종류, 문구, 옵션) */
  function connectWith(cfg, say) {
    var bad = validateDb(cfg), done = false;
    if (bad) { say('err', bad); return Promise.resolve(false); }

    $('#applyBtn').disabled = true;
    say('wait', '연결하고 데이터를 동기화하는 중…');
    sceneConnectionChanging=true;renderFloor();
    return HQDB.apply(cfg).then(function (r) {
      if (!r.ok) { say('err', '적용 실패 · ' + r.error, { rekey: /x-api-key|401|403|키/.test(String(r.error || '')) }); return; }
      if (r.doc && r.doc.members) {
        if (cfg.mode === 'office_api') {
          state = normalize(clone(r.doc));   // 서버가 원본 — 로컬 시드를 섞지 않는다
          seedActivityFromDoc(state);
        } else {
          state = normalize(mergeDocs(state, r.doc));
        }
      }
      sceneConnectionChanging=false;
      return (cfg.mode==='office_api'?Promise.resolve():HQDB.save(state)).then(function () {
        done = true;
        if (el.dbDialog.open) el.dbDialog.close();
        renderAll();
        syncOfficeSender();
        if(window.HQReceipts)HQReceipts.close();
        if(dailyTab&&dailySig!==currentAuditScope()){dailyTab.destroy();dailyTab=null;dailySig='';renderHomeDaily(null,{loading:true});}
        mountDailyRoom();
        if(window.HQLedger&&HQLedger.reload)HQLedger.reload();
        pollServerAudit();
        toast(cfg.mode === 'local' ? '로컬 데모 모드로 전환했습니다'
          : cfg.mode === 'office_api' ? 'AWS 비서실 서버에 연결했습니다'
          : '실시간 DB에 연결했습니다');
      });
    }).catch(function (e) {
      say('err', '적용 실패 · ' + e.message);
    }).then(function () { sceneConnectionChanging=false;renderFloor();$('#applyBtn').disabled = false; return done; });
  }

  function resetDemo() {
    if(HQDB.getMode()!=='local'){toast('데모 초기화는 로컬 데모 모드에서만 가능합니다.');return;}
    if (!window.confirm('이 브라우저의 데모 데이터를 처음 상태로 되돌릴까요?\n(실시간 DB에 연결된 경우에는 화면의 데이터가 다시 저장됩니다.)')) return;
    HQDB.resetLocal();
    state = seedState();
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

  /* ── 탭 전환 ── */
  var VIEW_INFO = {
    map:      { rail: true },
    org:      { rail: false },
    approval: { rail: false },
    reports:  { rail: false },
    daily:    { rail: false },
    asks:     { rail: false },
    aireport: { rail: false },
    meeting:  { rail: false },
    work:    { rail: false },
    crew:    { rail: false },
    quota:   { rail: false },
    memo:    { rail: false }
  };

  function setView(name,scope){
    if(name==='home'||name==='map'){if(HQWorkspace.isOpen())HQWorkspace.close();ui.view=name;var layout=$('#layout');layout.classList.toggle('is-office',name==='map');if(name==='home'){layout.classList.remove('is-expand');var expand=$('#expandBtn');if(expand)expand.textContent='⛶ 크게 보기';}$$('.modebar__btn').forEach(function(b){var selected=b.dataset.view===name;b.classList.toggle('is-active',selected);b.setAttribute('aria-selected',String(selected));});if(state)mountDailyRoom();requestAnimationFrame(function(){window.dispatchEvent(new Event('resize'));if(state&&window.HQEngine&&HQEngine.ready())HQEngine.sync(state.members.map(displayMember),state.tasks,state.messages,HQDB.getMode()==='office_api'&&serverDataKnown());});return;}
    if(!VIEW_INFO[name]&&name!=='chat'&&name!=='personal'&&name!=='system')return;
    var chosen=scope||(HQWorkspace.isOpen()?HQWorkspace.scope():['org','crew','quota','system'].includes(name)?'system':'personal');
    HQWorkspace.open(name,chosen);
  }

  /* ── 일상업무 보고 탭 (js/daily-room-v3.js · HQDailyRoom) ──────────────
     · 탭을 처음 열 때만 붙이고, 다른 탭으로 나가면 폴링을 멈춘다.
     · 서버 주소·역할 키는 앱이 이미 쓰는 설정(HQDB)에서 그대로 읽는다.
       모듈은 키를 저장·기록하지 않고 getKey() 호출로만 읽는다.
     · v3 API 가 없는 서버(404)·키 없음·권한 없음이어도 모듈이 안내 배너만
       보여 주도록 되어 있다 — 여기서는 마운트만 담당한다. */
  var dailyTab = null;
  var dailySig = '';

  function dailyApiBase() {
    try {
      return String((window.HQDB && HQDB.getEndpoint) ? (HQDB.getEndpoint() || '') : '').replace(/\/+$/, '');
    } catch (e) { return ''; }
  }

  function dailyKey() {
    try {
      var cfg = (window.HQDB && HQDB.getConfig) ? HQDB.getConfig() : null;
      return (cfg && cfg.office && cfg.office.key) || '';
    } catch (e) { return ''; }
  }

  function mountDailyRoom() {
    var host = $('#dailyRoomBody');
    if (!host) return null;
    if (!window.HQDailyRoom || typeof window.HQDailyRoom.mountTab !== 'function') {
      if (!host.getAttribute('data-hqd-fallback')) {
        host.setAttribute('data-hqd-fallback', '1');
        host.innerHTML = '<p class="note note--dim">일상업무 보고 모듈(js/daily-room-v3.js)을 불러오지 못했습니다. 새로고침해 주세요.</p>';
      }
      return null;
    }
    var sig=currentAuditScope();
    if(!sig){renderHomeDaily(null,{connection:'offline'});if(dailyTab){dailyTab.destroy();dailyTab=null;dailySig='';}host.textContent='서버에 연결되면 지훈님 할 일이 여기에 보여요.';return null;}
    if (dailyTab && sig !== dailySig) {
      /* 설정에서 서버·키를 바꿨으면 새 설정으로 다시 붙인다 */
      try { dailyTab.destroy(); } catch (e) {}
      host.innerHTML = '';
      dailyTab = null;
    }
    if (!dailyTab) {
      host.textContent='';var mountedKey=dailyKey();
      dailyTab = window.HQDailyRoom.mountTab(host, {
        apiBase: dailyApiBase(),
        getKey: function(){return mountedKey;},
        pollMs: 30000,
        onSsalmukRun:function(command){
          if(sig!==currentAuditScope()||HQDB.getMode()!=='office_api'||readOnlyBlocked())return Promise.reject(Error('서버 연결 또는 권한 변경'));
          return HQDB.officeIdentity().then(function(identity){
            if(sig!==currentAuditScope()||!identity||identity.actor!=='jihun'||!identity.canWrite)throw Error('대표 역할 키 필요');
            return HQDB.sendOfficeMessage(identity.actor,command,'lounge');
          }).then(function(msg){
            if(sig!==currentAuditScope()||!msg||msg.id==null)throw Error('전송 확인 불가');
            if(state&&!state.messages.some(function(m){return String(m.id)===String(msg.id);}))state.messages.push(msg);
            if(state)renderAll();
            return msg;
          });
        },
        onSummary:function(summary,meta){if(sig===currentAuditScope())renderHomeDaily(summary,meta);}
      });
      dailySig = sig;
    } else {
      try { dailyTab.start(); } catch (e) {}
    }
    return dailyTab;
  }

  function stopDailyRoom() {
    if (!dailyTab) return;
    try { dailyTab.stop(); } catch (e) {}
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
  function strategyMessages(){return HQCollab.meetingItems(state.messages||[]);}

  var selectedMeetingId='',meetingEventsBusy=false;
  function renderMeetingSession(known){
    var host=$('#hqMeetingSession');if(!host)return;
    var sessions=known&&HQDB.getMode()==='office_api'?HQWorkflow44.sessions(state.messages):[],s=sessions.find(function(x){return x.id===selectedMeetingId;})||sessions.find(function(x){return !x.closed;})||sessions[0];
    selectedMeetingId=s?s.id:'';
    if(!s){host._html=null;host.innerHTML='<p class="note">'+(known?'회의 요청을 등록하면 요청별 입실·퇴실 기록을 확인할 수 있습니다.':'회의 요청 기록 미확인')+'</p>';return;}
    var can=known&&!meetingEventsBusy&&!HQReadonlyGuard.isReadOnly(),html='<label>회의 요청 <select id="hqMeetingSelect">'+sessions.slice(0,20).map(function(x){return '<option value="'+esc(x.id)+'"'+(x.id===s.id?' selected':'')+'>#'+esc(x.id)+' · '+(x.closed?'종료':'요청 기록')+' · '+esc(String(x.request.text||'').slice(0,55))+'</option>';}).join('')+'</select></label>';
    var people=Object.entries(s.people);html+='<p>'+(s.closed?'종료된 회의 · 마지막 선언 기록 '+people.length+'명':'입실 선언 '+people.filter(function(x){return x[1].joined;}).length+'명 · 종료 기록 없음')+'</p>';
    html+='<div class="hq-session-people">'+(people.length?people.map(function(x){var m=findMember(x[0]);return '<span>'+esc(m?m.name:x[0])+' · '+(x[1].joined?'입실':'퇴실')+' · '+esc(fmtTime(x[1].at))+'</span>';}).join(''):'<span>입실·퇴실 선언 기록 없음</span>')+'</div>';
    html+='<div class="hq-workflow-actions"><button type="button" data-session-receipt="'+esc(s.id)+'">수신·수락 기록</button>'+(!s.closed&&can?['입실','퇴실','종료'].map(function(x){return '<button type="button" data-session-action="'+x+'">'+x+' 기록</button>';}).join(''):'')+'</div>';
    html+='<small>서버에 저장된 본인 선언 기록입니다. 실제 AI 실행·접속 또는 수락 여부와는 별도입니다.</small>';
    if(host._html!==html){host._html=html;host.innerHTML=html;}
  }
  async function meetingEvent(action){
    if(meetingEventsBusy||readOnlyBlocked()||!serverDataKnown())return;
    var s=HQWorkflow44.sessions(state.messages).find(function(x){return x.id===selectedMeetingId;});if(!s||s.closed)return;
    var request=s.id,scope=currentAuditScope();if(action==='종료'&&!window.confirm('이 회의 요청에 종료 기록을 남기시겠습니까?'))return;meetingEventsBusy=true;renderMeetingSession(true);
    try{var who=await HQDB.officeIdentity();if(scope!==currentAuditScope()||!who||!who.canWrite)throw Error('권한 확인 필요');
      if(action==='종료'&&who.actor!=='jihun')throw Error('회의 종료 기록은 대표만 등록할 수 있습니다.');
      if(action!=='종료'&&s.people[who.actor]&&s.people[who.actor].joined===(action==='입실'))throw Error('이미 동일한 상태로 기록되어 있습니다.');
      if(action==='퇴실'&&(!s.people[who.actor]||!s.people[who.actor].joined))throw Error('먼저 입실을 기록하세요.');
      var latest=HQWorkflow44.sessions(state.messages).find(function(x){return x.id===request;});if(!latest||latest.closed||!serverDataKnown())throw Error('회의 또는 서버 상태가 변경되었습니다.');
      var msg=await HQDB.sendOfficeMessage(who.actor,HQWorkflow44.eventText(action,request),who.role==='agent'?'lounge':'strategy');
      if(scope!==currentAuditScope())return;if(!state.messages.some(function(m){return String(m.id)===String(msg.id);}))state.messages.push(msg);renderFloor();renderMeeting();toast('서버 회의 '+action+' 기록 저장 완료');
    }catch(e){if(scope===currentAuditScope())toast(e.message||'회의 기록 실패');}finally{meetingEventsBusy=false;if(scope===currentAuditScope())renderMeetingSession(serverDataKnown());}
  }
  function renderMeeting() {
    if (!state || !el.meetingAgenda) return;

    var demo=HQDB.getMode()==='local',known=serverDataKnown();renderMeetingSession(known);var scene=HQCollab.meetingScene(state.members,state.messages,Date.now(),known,demo),present=scene.attendees;
    if(el.meetPeopleN)el.meetPeopleN.textContent=known?String(present.length):'–';
    if(el.meetCap)el.meetCap.textContent=!known?'서버 회의 상태 미확인':demo?'로컬 데모 · 실제 회의 아님':present.length?'서버에 회의 중으로 등록된 인원 '+present.length+'명 · 실제 발언은 아래 기록 확인':'회의 중으로 등록된 인원 없음 · 회의 요청과 발언은 별도 기록';
    if(el.meetLive){el.meetLive.textContent=!known?'미확인':demo?'데모':present.length?'회의 상태 수신':'회의 대기';el.meetLive.dataset.active=known&&present.length&&!demo?'1':'0';}
    if(el.meetingPeople){var seats=present.slice(0,7).map(function(m){var known=/^(jihun|gpt|pickle1|pickle2|claude|notion|gemini)$/.test(m.id),body=known?(m.id==='claude'?'assets/characters/claude/rest/sofa-01.webp':'assets/plush-v3/characters/'+m.id+'/rest/chair/01.webp'):'',avatar=known?'<img class="meeting__body" src="'+esc(body)+'" alt="" decoding="async">':'<span class="meeting__initial">'+esc((m.name||m.id).slice(0,2))+'</span>';return '<div class="meeting__seat">'+avatar+'<b>'+esc(m.name||m.id)+'</b></div>';});while(seats.length<7)seats.push('<div class="meeting__seat is-empty"><i></i><span>빈 좌석</span></div>');var sig=seats.join('');if(el.meetingPeople._sig!==sig){el.meetingPeople._sig=sig;el.meetingPeople.innerHTML=sig;}if(present.length>7)el.meetCap.textContent+=' · 외 '+(present.length-7)+'명: '+present.slice(7).map(function(m){return m.name||m.id;}).join(', ');}
    var speakers=$('#meetingSpeakers');if(speakers){var recent=scene.speakers.map(function(x){var m=findMember(x.id);return '<div class="meeting__speaker"><b>'+esc(m?m.name:x.id)+'</b><span>'+esc(x.text)+' · '+esc(fmtTime(x.at))+'</span></div>';}).join('');speakers.innerHTML=recent?'<b>최근 5분 발언·요청 기록</b>'+recent:'';}

    var agenda=known?scene.log.filter(function(m){return /\[회의 요청\]/.test(String(m.text||''));}).slice(-6).reverse():[];
    if(el.meetAgendaN)el.meetAgendaN.textContent=known?String(agenda.length):'–';
    el.meetingAgenda.innerHTML=agenda.length?agenda.map(function(m,i){var who=findMember(m.authorId);return '<li><span class="agenda__no">'+String(i+1).padStart(2,'0')+'</span><div class="agenda__tx"><b>'+esc(String(m.text||'').replace(/\[회의 요청\]/,'').trim())+'</b><i>'+esc(who?who.name:m.authorId)+' · '+esc(fmtTime(m.at))+'</i></div><em>요청 기록</em></li>';}).join(''):'<li class="agenda__empty">'+(known?'등록된 회의 요청 없음':'회의 안건 미확인')+'</li>';

    var msgs = scene.log;
    if (el.meetMsgN) el.meetMsgN.textContent = known?String(msgs.length):'–';
    if (el.meetingLog) {
      var nearEnd=el.meetingLog.scrollHeight-el.meetingLog.scrollTop-el.meetingLog.clientHeight<80;
      var logHtml = msgs.length ? msgs.map(function (msg) {
        var m = msg.authorId === 'system' ? null : findMember(msg.authorId);
        return '<div class="mrow' + (m ? '' : ' mrow--sys') + '"' + (m ? ' data-sender="' + esc(m.id) + '"' : '') + '>' +
          (m ? '<span class="mrow__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' : '') +
          '<div class="mrow__b"><div class="mrow__meta"><b>' + (m ? '<i class="msg__sdot" aria-hidden="true"></i>' + esc(m.name) : '시스템') + '</b>' +
          '<time>' + fmtTime(msg.at) + '</time></div>' +
          '<div class="mrow__tx">' + renderText(msg.text) + '</div>'+messageReferenceMarkup(msg)+'<div class="hq-workflow-actions"><button type="button" data-jump-msg="'+esc(msg.id)+'">원문 #'+esc(msg.id)+'</button>'+(HQDB.getMode()==='office_api'&&window.HQReceipts&&HQReceipts.validId(msg.id)?'<button type="button" data-meeting-receipt="'+esc(msg.id)+'">수신·응답</button>':'')+'</div></div></div>';
      }).join('') : '<p class="agenda__empty">'+(known?'아직 회의실 메시지가 없습니다.':'회의 메시지 미확인 · 서버 연결을 확인하세요.')+'</p>';
      if(el.meetingLog._html!==logHtml){el.meetingLog._html=logHtml;el.meetingLog.innerHTML=logHtml;if(nearEnd)el.meetingLog.scrollTop=el.meetingLog.scrollHeight;}
    }
  }

  function sendMeetingMessage() {
    if (!state || !el.meetingInput) return;
    if (HQDB.getMode() === 'office_api') { submitOfficeChat(el.meetingInput, 'strategy', el.meetingForm.querySelector('button[type=submit]')); return; }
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
  /* ── 오늘 역할별 작업시간 순위 — worklog 실측만 표시(기록 없으면 '미집계') ── */
  var workRankCache={at:0,result:null,loading:false,token:0};
  var WORKLOG_SOURCE={server:'서버 worklog(/api/v3/worklog)에서 읽었습니다',published:'게시된 집계(assets/org/worklog.json)에서 읽었습니다',none:'미집계 · 오늘 worklog 기록을 찾지 못했습니다'};
  function paintWorkRanks(result){
    if(!el.workRanksList||!el.workRanksSrc)return;
    var sum=result&&result.summary?result.summary:{rows:[],unmeasuredRoles:[],state:'none',day:''};
    var src=WORKLOG_SOURCE[result&&result.source?result.source:'none']||WORKLOG_SOURCE.none;
    var total=sum.totalSeconds?window.HQWorklog.format(sum.totalSeconds):'0분';
    el.workRanksSrc.dataset.state=sum.state;
    el.workRanksSrc.textContent=(sum.day||'')+' · '+src+(sum.state==='measured'?' · 합계 '+total+' · 역할 '+sum.measuredRoles+'개':'')+(sum.state==='none'&&result&&result.error?' ('+result.error+')':'');
    if(!sum.rows.length){
      el.workRanksList.innerHTML='<li class="hq-ranks__empty">기록이 있는 역할이 없습니다. 감시 실행이 worklog 를 남기면 여기에 실측 순위가 나옵니다. 기록 없는 역할 '+sum.unmeasuredRoles.length+'개는 ‘미집계’입니다.</li>';
      return;
    }
    el.workRanksList.innerHTML=sum.rows.map(function(row,i){
      var job=window.HQTeamRoles?HQTeamRoles.jobMap[row.role]:null;
      return '<li><span class="n">'+(i+1)+'</span><span class="who"><b>'+esc(job?job.title+' · '+job.parentName:row.role)+'</b><small>'+esc(row.role)+' · 작업 '+row.count+'건</small></span><span class="t">'+esc(window.HQWorklog.format(row.seconds))+'</span></li>';
    }).join('');
  }
  function renderWorkRanks(force){
    if(!el.workRanks||!window.HQWorklog)return;
    if(!force&&workRankCache.result&&Date.now()-workRankCache.at<180000){paintWorkRanks(workRankCache.result);return;}
    if(workRankCache.loading)return;
    workRankCache.loading=true;var token=++workRankCache.token;
    if(el.workRanksSrc){el.workRanksSrc.dataset.state='loading';el.workRanksSrc.textContent='작업시간 원장을 읽는 중입니다…';}
    HQWorklog.load({
      day:HQWorklog.dayKey(new Date()),
      roles:window.HQTeamRoles?HQTeamRoles.jobs:[],
      officeRequest:HQDB.getMode()==='office_api'?function(m,p){return HQDB.officeRequest(m,p);}:null
    }).then(function(result){
      if(token!==workRankCache.token)return;
      workRankCache.result=result;workRankCache.at=Date.now();workRankCache.loading=false;paintWorkRanks(result);
    }).catch(function(err){
      if(token!==workRankCache.token)return;
      workRankCache.loading=false;paintWorkRanks({source:'none',error:String(err&&err.message||err),summary:{rows:[],unmeasuredRoles:[],state:'none',day:HQWorklog.dayKey(new Date())}});
    });
  }

  function renderCrew() {
    if (!state || !el.crewGrid) return;
    if(!serverDataKnown()){[el.crewActive,el.crewMeeting,el.crewIdle].forEach(function(n){if(n)n.textContent='–';});el.crewGrid.innerHTML='<p>직원 상태 미확인</p>';return;}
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

  /* V6 오피스맵에서 캐릭터를 눌러 상태를 바꿀 때 쓰는 창구(서버 연결 시 PATCH 로 저장된다). */
  window.HQCrewStatus = {
    has: function (id) { return !!findMember(id); },
    get: function (id) { var m = findMember(id); return m ? m.status : null; },
    apply: function (id, key) { applyCrewStatus(id, key); return !!findMember(id); }
  };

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
    var totalMsg = 0, away = 0, active = 0;
    state.members.forEach(function (m) {
      var c = counts[m.id] || 0;
      totalMsg += c;
      if (m.status === 'busy' || m.status === 'online' || m.status === 'meeting') active++;
    });
    away = (state.tasks || []).filter(function (t) { return t.status === 'doing'; }).length;
    if (el.qMsgTotal) el.qMsgTotal.textContent = String(totalMsg);
    if (el.qDoing) el.qDoing.textContent = String(away);
    if (el.qActive) el.qActive.textContent = active + '/' + state.members.length;

    el.quotaBody.innerHTML = state.members.filter(function (m) { return m.id !== "jihun"; }).map(function (m) {
      var s = statusOf(m), c = counts[m.id] || 0;
      var mine = (state.tasks || []).filter(function (t) { return t.assigneeId === m.id; });
      var myDoing = mine.filter(function (t) { return t.status === 'doing'; }).length;
      return '<div class="qrow" data-agent-id="' + esc(m.id) + '" style="--c:' + colorOf(m) + '">' +
        '<div class="qrow__who"><span class="qrow__ava" style="--c:' + colorOf(m) + '">' + charSvg(m) + '</span>' +
          '<span class="qrow__name"><b>' + esc(m.name) + '</b><i>' + esc(m.role || '—') + '</i></span></div>' +
         '<div class="qrow__bar" data-token-quota="' + esc(m.id) + '"></div>' +
        '<div class="qrow__task"><b>' + mine.length + '</b><span>담당 · 진행 ' + myDoing + '</span></div>' +
        '<div class="qrow__state"><span class="badge badge--' + s.cls + '">' + s.icon + ' ' + s.label + '</span></div>' +
      '</div>';
    }).join('');
    var api = (window.HQLedger && HQLedger.apiState) ? HQLedger.apiState() : { state: 'idle', status: 0, detail: '' };
    HQQuota.set(HQDB.getMode() === 'office_api' ? state.quotas : null, {
      mode: HQDB.getMode(),
      apiState: api.state,
      detail: '서버에 연결하면 /api/state.quotas 의 계정별 잔여 토큰을 표시합니다.'
    });
    if (el.quotaNote) {
      el.quotaNote.innerHTML =
        '<b>읽는 법</b> — <span class="qlegend" data-quota-state="live">실측</span> 서버가 준 잔여 토큰 · ' +
        '<span class="qlegend" data-quota-state="old">오래된 값</span> 10분 넘은 마지막 관측 · ' +
        '<span class="qlegend" data-quota-state="stale">갱신 대기</span> 리셋 시각이 지남 · ' +
        '<span class="qlegend" data-quota-state="missing">미수신</span> 응답에 없음 · ' +
        '<span class="qlegend" data-quota-state="unsupported">미지원</span> 형식이 계약과 다름. ' +
        '추정치를 실측처럼 섞지 않으며, API 호출 한도(RPM/TPM)와 구독 메시지 한도는 별개로 봅니다. ' +
        '출처·관측 시각은 <code>quotas[agentId]</code>의 <code>source</code>·<code>observed_at</code> 값입니다.';
    }
  }

  /* ── 메모 (localStorage) ── */
  var MEMO_KEY = 'pickle-hq:memo:v1';
  var memos = null;

  function loadMemos() {
    if (memos) return memos;
    try {
      var raw = localStorage.getItem(MEMO_KEY);
      /* 예전에 자동으로 넣던 예시 메모 두 개는 AI가 쓴 글처럼 보여서 뺀다. 지훈이 쓴 메모만 남긴다. */
      var list = JSON.parse(raw || '[]');
      memos = Array.isArray(list) ? list.filter(function (x) { return x && x.text && !/^memo_seed_[12]$/.test(x.id); }) : [];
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
      var jump=e.target.closest('[data-jump-msg],[data-jump-task]');
      if(jump){revealWorkflowTarget(jump.dataset.jumpTask?'task':'msg',jump.dataset.jumpTask||jump.dataset.jumpMsg);return;}
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var card = btn.closest('[data-task]');
      if (!card) return;
      var task = state.tasks.filter(function (t) { return String(t.id) === String(card.dataset.task); })[0];
      if (!task) return;
      var act = btn.dataset.act;
      if(act==='detail'){showWorkspaceTask(task.id);return;}
      if(act==='artifacts'){if(window.HQResults)HQResults.openTask(task.id);return;}
      if(act!=='reports'&&readOnlyBlocked())return;
      if (act === 'next') moveTask(task.id, task.status === 'todo' ? 'doing' : 'done');
      else if (act === 'back') moveTask(task.id, task.status === 'done' ? 'doing' : 'todo');
      else if (act === 'del') removeTask(task.id);
      else if(act==='meeting-draft'||act==='handoff-draft'){collaborationDraft(task,act==='meeting-draft'?'meeting':'handoff');}
      else if(act==='reports'&&window.HQLedger){HQLedger.showTaskReports(task.id);}
      else if(act==='approval-draft'&&window.HQLedger){HQLedger.draftForTask(task);}
      else if (act === 'chat') {
        var mn=MENTIONS.find(function(x){return x.member===task.assigneeId;});
        openChatDraft((mn?mn.key+' ':'')+'[업무 #'+task.id+'] 진행상황·막힌 사항·다음 단계 회신 부탁드립니다. ', '업무 연결 회신 초안입니다. 아직 전송하지 않았습니다.');
      }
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
