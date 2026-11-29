/*!
 * HQMotion — JH-HQ v3 "살아 움직이는 오피스" 상태 머신 (v3/office-motion)
 *
 *  책임 범위(단일 소유자):  업무 상태 결정 · 좌석 예약 · 경로 계획 · 동시 이동 간격 · 라벨.
 *  DOM·애니메이션은 js/hq-engine.js 가 계속 소유한다. 이 파일은 "무엇을, 어디서, 어떤 근거로"만 정한다.
 *
 *  ── 거짓 연출 금지 (최우선 규칙) ─────────────────────────────────────────
 *   · working / meeting / reviewing / handoff 는 **실제 업무 상태·이벤트**로만 만든다.
 *       근거: /api/tasks(status=doing) · /api/state.agents[].status · /api/state.messages ·
 *             presence(역할키 인증 시각, HQQuota.connection) · /api/agents 원본 status.
 *   · 근거가 없으면 절대 업무 상태로 승격하지 않는다 → 휴식 중 / 산책 중 / 업무 대기 / 오프라인.
 *   · 휴식·산책은 라벨에 그대로 적고, 업무 통계(isWork)에 넣지 않는다.
 *   · candidate(미검증 모델 후보) · offline 은 돌아다니지 않는다. 제자리에서 명확히 구분만 한다.
 *   · 좌석이 없으면 좌석을 만들지 않는다 — 제자리에서 일하고 그 사실을 라벨에 적는다.
 *
 *  ── 좌석 예약 ────────────────────────────────────────────────────────────
 *   SeatReservation: floorId:seatId → {actorId, at, ttl}. 한 좌석은 한 번에 한 사람만.
 *   매 계획(plan)마다 전체를 원자적으로 다시 잡고(선점 실패 → 다음 후보), 만료(ttl)로 유령 좌석을 회수한다.
 *
 *  ── 경로 · 충돌 ──────────────────────────────────────────────────────────
 *   레이아웃 waypoints 그래프(Dijkstra)로 복도·문을 경유한다. 동시 이동은
 *   (1) 진행 방향 앞사람과의 간격에 따라 속도를 줄이고(pace) (2) 차선 오프셋으로 좌우로 비켜 걷는다.
 */
(function () {
  'use strict';

  var VERSION = '3.0.0';

  /* ─────────────────────────── 상태 정의 ─────────────────────────── */
  var ST = {
    WORKING: 'working',       // 실제 진행 중 업무(doing)를 수행
    REVIEWING: 'reviewing',   // 검수·QA·회귀 (작성자와 분리된 검토)
    MEETING: 'meeting',       // 서버 회의 상태 또는 참여자 2인 이상 협업 이벤트
    HANDOFF: 'handoff',       // 대표실로 자료 인계·보고
    RESTING: 'resting',       // 업무 없음 · 좌석에서 휴식 (업무 아님)
    WALKING: 'walking',       // 업무 없음 · 복도 산책 (업무 아님)
    ASSIGNED: 'assigned',     // todo 업무 배정됨 · 아직 착수 전(얼굴 확인 대기)
    BLOCKED: 'blocked',       // 차단·보류된 업무 (움직이지 않는다)
    STANDBY: 'standby',       // 접속했지만 배정된 업무 없음
    CANDIDATE: 'candidate',   // 모델 후보 · 미검증 (업무 배정 금지)
    OFFLINE: 'offline'        // 연결 없음
  };
  var LABEL = {
    working: '업무 중', reviewing: '검수 중', meeting: '회의 중', handoff: '자료 인계',
    resting: '휴식 중', walking: '산책 중', standby: '업무 대기',
    assigned: '배정 대기', blocked: '차단됨',
    candidate: '모델 후보 · 미검증', offline: '오프라인'
  };
  /* "실제 업무"로 볼 수 있는 상태 — 통계·감사(audit)는 이 집합만 업무로 센다. */
  var WORK_STATES = { working: 1, reviewing: 1, meeting: 1, handoff: 1 };
  var ENGINE_STATE = {
    working: 'working', reviewing: 'working', handoff: 'working',
    meeting: 'meeting', resting: 'rest', walking: 'rest',
    standby: 'idle', assigned: 'idle', blocked: 'idle', candidate: 'offline', offline: 'offline'
  };

  /* ─────────────────────────── 방 정의 ─────────────────────────── */
  /* 좌표는 만들지 않는다. 레이아웃에 실제로 있는 좌석 접두사만 쓴다. */
  var ROOM = {
    ceo:       { label: '대표실',        floor: '3f', prefix: '3f.ceo' },
    ops:       { label: '운영총괄실',    floor: '3f', prefix: '3f.ops' },
    meeting:   { label: '대회의실',      floor: '3f', prefix: '3f.meet.' },
    collab:    { label: '경영 협업석',   floor: '3f', prefix: '3f.collab.' },
    system:    { label: '시스템실',      floor: '2f', prefix: '2f.sys' },
    qa:        { label: 'QA검수실',      floor: '2f', prefix: '2f.qa' },
    dev:       { label: '기술개발실',    floor: '2f', prefix: '2f.dev' },
    meet2:     { label: '2F 협업 회의실', floor: '2f', prefix: '2f.meet.' },
    docs:      { label: '문서혁신실',    floor: '1f', prefix: '1f.docs' },
    archive:   { label: '자료실',        floor: '1f', prefix: '1f.archive' },
    reception: { label: '리셉션',        floor: '1f', prefix: '1f.reception' }
  };
  /* 소속(집) 방 — 계정별 기본 자리. 실제 좌석 owner 값과 일치한다. */
  var HOME_ROOM = { jihun: 'ceo', gpt: 'ops', pickle1: 'system', pickle2: 'qa', claude: 'dev', notion: 'docs', gemini: 'archive' };

  /* 업무 제목·역할에서 "어느 실 일인지"를 가려내는 낱말 (근거 있는 분류만) */
  var DOMAIN = [
    { room: 'system',    kw: ['배포', 'Pages', '릴리스', 'CI', '캐시', '인프라', '서버', '백업', '모니터링', '보안', '권한', '키 ', 'CORS', '감사'] },
    { room: 'qa',        kw: ['QA', '검수', '회귀', '재현', '교차 테스트'] },
    { room: 'dev',       kw: ['프론트', '백엔드', 'API', 'DB', '스키마', '코드', '구현', 'UI 구현', '버그'] },
    { room: 'docs',      kw: ['문서', '보고서', '회의록', '매뉴얼', 'SOP', '가이드', '공문'] },
    { room: 'archive',   kw: ['조사', '출처', '자료 수집', '분석', '비교', '벤치마크', '리서치', '시장'] },
    { room: 'ops',       kw: ['기획', '로드맵', '우선순위', '디자인', 'UX', '화면 흐름', '배분', '조정', '통합'] },
    { room: 'ceo',       kw: ['결재', '승인', '대표 보고', '의사결정'] },
    { room: 'reception', kw: ['리셉션', '방문', '안내 데스크'] }
  ];
  var REVIEW_KW = ['QA', '검수', '검증', '회귀', '재현', '리뷰', '독립 테스트', '교차 테스트'];
  var HANDOFF_KW = ['인계', '자료 전달', '보고 완료', '결재 요청', '승인 요청', '보고드립니다'];

  /* 산책 경로 — 좌석·책상을 가로지르지 않는 복도 웨이포인트만 쓴다. */
  var WALK_LOOP = {
    '3f': ['door', 'hall', 'midFront', 'ctrFront', 'meetDoor', 'lowerEast', 'lounge', 'lowerMid'],
    '2f': ['door', 'hall', 'sysFront', 'qaFront', 'devFront', 'lounge', 'meetRoom'],
    '1f': ['door', 'hallW', 'reception', 'hallC', 'hallE', 'lounge', 'cafe']
  };

  /* ─────────────────── 데모 시드 (서버 미연결 로컬 데모 전용) ───────────────────
     실서버(office_api)에서는 절대 쓰지 않는다. 로컬 데모 모드에서만, 그것도 실제 업무
     근거(doing 업무)가 하나도 없을 때만 붙는다 — "전원 업무 대기"로 굳은 화면을 막기 위해서다.
     붙은 데모 업무도 근거(evidence)로 남으므로 audit()의 "근거 없는 업무 상태"에는 걸리지 않는다. */
  var DEMO_TASKS = [
    { id: 'demo-1', title: 'v3 오피스 모션 공동 구현', assignee: 'gpt', collaborators: ['pickle1'], status: 'doing', demo: true },
    { id: 'demo-2', title: 'QA 회귀 · 독립 검증', assignee: 'pickle2', status: 'doing', demo: true },
    { id: 'demo-3', title: '주간 운영 보고서 초안 정리', assignee: 'claude', status: 'todo', demo: true },
    { id: 'demo-4', title: '신규 대시보드 위젯 아이디어 정리', assignee: 'notion', status: 'todo', demo: true }
  ];

  var S = {
    layouts: null,
    ready: false,
    members: [],
    agents: null,           // /api/agents 원본 (candidate 판별용)
    tasks: [],
    messages: [],
    presence: null,
    source: 'local',        // local | office_api | fixture
    demoEnabled: true,      // 로컬 데모 시드 사용 여부(실서버 연결 시 자동으로 꺼진다)
    demoSeedActive: false,  // 이번 계획에 데모 업무를 붙였는가
    viewTasks: null,        // 이번 계획에서 상태 판정에 쓰는 업무 목록(실업무 + 필요 시 데모)
    autoWalk: true,
    userAutoWalk: true,
    viewMode: 'free',      // free | work_only     // 사용자가 산책을 끈 경우(접근성 토글과 별개)
    motionOn: true,        // 모션 켜짐/일시정지
    motionReason: '',      // auto | reduced | user
    plans: 0,
    createdAt: 0,
    lastPlanAt: 0,
    planSig: '',
    alloc: {},
    decisions: {},          // id → decision
    seats: {},              // key → {actorId, at, ttl}
    seatConflicts: 0,
    maxWindow: {},
    patrolAt: {},             // 지금 복도 산책 중인 사람(산책 시작 시각)
    lastWalkAt: {},           // 마지막 산책 시작 시각(쉬는 간격 계산용)
    lastError: ''
  };

  /* ─────────────────────────── 유틸 ─────────────────────────── */
  function now() { return Date.now(); }
  function norm(t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); }
  function cut(t, n) { t = norm(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  function key(floorId, seatId) { return floorId + ':' + seatId; }
  function hash(str) {
    var h = 0, s = String(str);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h;
  }
  function seatsOf(floorId) {
    var L = S.layouts && S.layouts[floorId];
    return (L && L.seats) || [];
  }
  function seatOf(floorId, seatId) {
    var list = seatsOf(floorId), i;
    for (i = 0; i < list.length; i++) if (list[i].id === seatId) return list[i];
    return null;
  }
  function roomSeats(roomId) {
    var room = ROOM[roomId];
    if (!room) return [];
    return seatsOf(room.floor).filter(function (s) { return String(s.id).indexOf(room.prefix) === 0; });
  }
  function ownedSeatOf(memberId) {
    var floorIds = ['3f', '2f', '1f'], i, j, list;
    for (i = 0; i < floorIds.length; i++) {
      list = seatsOf(floorIds[i]);
      for (j = 0; j < list.length; j++) if (list[j].owner === memberId) return { floor: floorIds[i], seat: list[j] };
    }
    return null;
  }
  function homeRoomOf(memberId) {
    var own = ownedSeatOf(memberId);
    if (own) {
      var floorList = ['ceo', 'ops', 'meeting', 'collab', 'system', 'qa', 'dev', 'meet2', 'docs', 'archive', 'reception'];
      for (var i = 0; i < floorList.length; i++) {
        var r = ROOM[floorList[i]];
        if (r.floor === own.floor && String(own.seat.id).indexOf(r.prefix) === 0) return floorList[i];
      }
    }
    return HOME_ROOM[memberId] || null;
  }
  function domainRoom(taskText, roleText) {
    var text = norm(taskText) + ' ' + norm(roleText);
    if (!text.trim()) return null;
    var best = null, bestScore = 0;
    DOMAIN.forEach(function (d) {
      var score = 0;
      d.kw.forEach(function (k) { if (text.indexOf(k) >= 0) score += k.length > 2 ? 2 : 1; });
      if (score > bestScore) { bestScore = score; best = d.room; }
    });
    return best;
  }
  function isReview(text) {
    for (var i = 0; i < REVIEW_KW.length; i++) if (norm(text).indexOf(REVIEW_KW[i]) >= 0) return true;
    return false;
  }
  function isHandoff(text) {
    for (var i = 0; i < HANDOFF_KW.length; i++) if (norm(text).indexOf(HANDOFF_KW[i]) >= 0) return true;
    return false;
  }
  function parseTime(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    var t = Date.parse(v);
    return isNaN(t) ? 0 : t;
  }
  function presenceKind(memberId) {
    try {
      if (window.HQQuota && HQQuota.connection) return HQQuota.connection(memberId, now()).k;
    } catch (e) { /* noop */ }
    return 'unknown';
  }
  function storeMode() {
    try { return (window.HQDB && HQDB.getMode) ? HQDB.getMode() : 'local'; } catch (e) { return 'local'; }
  }
  /** 실서버에 붙어 있는가 — 붙어 있으면 데모 시드는 절대 쓰지 않는다. */
  function liveSource() {
    if (S.source === 'office_api') return true;
    try { return storeMode() === 'office_api'; } catch (e) { return false; }
  }
  function hasDoingTask(list) {
    return (list || []).some(function (t) {
      return t && String(t.status || '').toLowerCase() === 'doing';
    });
  }
  /**
   * 데모 시드 판정 + 적용.
   *  · 실서버(office_api) · 테스트 픽스처 → 사용 안 함
   *  · 로컬 데모 모드에서 실제 doing 업무가 하나도 없을 때만 시연 업무를 붙인다
   */
  function applyDemoSeed() {
    S.demoSeedActive = false;
    S.viewTasks = S.tasks || [];
    if (!S.demoEnabled) return false;
    if (liveSource()) return false;
    if (S.source === 'fixture' || S.source === 'test') return false;
    if (hasDoingTask(S.tasks)) return false;
    if (!S.members || !S.members.length) return false;
    var known = {};
    S.members.forEach(function (m) { if (m && m.id) known[String(m.id)] = 1; });
    var extra = DEMO_TASKS.filter(function (t) {
      return known[String(t.assignee)] || (t.collaborators || []).some(function (c) { return known[String(c)]; });
    });
    if (!extra.length) return false;
    S.demoSeedActive = true;
    S.viewTasks = (S.tasks || []).concat(extra);
    return true;
  }
  /** 상태 판정에 쓰는 업무 목록(계획 시점 스냅샷). */
  function taskList() { return S.viewTasks || S.tasks || []; }
  function actorSnapshot() {
    var out = {};
    try {
      (window.HQEngine && HQEngine.actors ? HQEngine.actors() : []).forEach(function (a) {
        if (a && a.id != null) out[String(a.id)] = a;
      });
    } catch (e) { /* noop */ }
    return out;
  }

  /* ─────────────────────── 좌석 예약 관리자 ─────────────────────── */
  var SeatReservation = {
    reset: function () { S.seats = {}; },
    /** 예약 시도. 이미 다른 사람이 선점했으면 false (2인 동시 배정 원천 차단). */
    reserve: function (actorId, floorId, seatId, ttl) {
      if (!floorId || !seatId) return false;
      var k = key(floorId, seatId);
      var cur = S.seats[k];
      if (cur && cur.actorId !== actorId && cur.ttl > now()) { S.seatConflicts++; return false; }
      S.seats[k] = { actorId: actorId, at: now(), ttl: now() + (ttl || 90000) };
      return true;
    },
    releaseActor: function (actorId) {
      Object.keys(S.seats).forEach(function (k) { if (S.seats[k].actorId === actorId) delete S.seats[k]; });
    },
    sweep: function () {
      var t = now();
      Object.keys(S.seats).forEach(function (k) { if (S.seats[k].ttl <= t) delete S.seats[k]; });
    },
    holder: function (floorId, seatId) {
      var cur = S.seats[key(floorId, seatId)];
      return cur && cur.ttl > now() ? cur.actorId : null;
    },
    list: function () {
      var out = [];
      Object.keys(S.seats).forEach(function (k) {
        var sp = k.split(':');
        out.push({ floor: sp[0], seatId: sp[1], actorId: S.seats[k].actorId, at: S.seats[k].at, ttl: S.seats[k].ttl });
      });
      return out;
    },
    /** 현재 예약 상태에서 한 좌석에 2명 이상이 잡힌 경우(있으면 버그) */
    conflicts: function () {
      var seen = {}, bad = [];
      Object.keys(S.seats).forEach(function (k) {
        if (seen[k] && seen[k] !== S.seats[k].actorId) bad.push(k);
        seen[k] = S.seats[k].actorId;
      });
      return bad;
    }
  };

  /* ─────────────────────── 입력(실제 데이터) ─────────────────────── */
  function ingest(sig) {
    sig = sig || {};
    if (sig.members) S.members = sig.members;
    if (sig.agents) S.agents = sig.agents;
    if (sig.tasks) S.tasks = sig.tasks;
    if (sig.messages) S.messages = sig.messages;
    if ('presence' in sig) S.presence = sig.presence;
    if (sig.source) S.source = sig.source;
    if (sig.layouts) setLayouts(sig.layouts);
    S.planSig = '';
    return S;
  }

  /** 서버 상태를 직접 읽어 신호를 갱신한다(읽기 전용 · 저장/쓰기 없음). */
  function refreshSignals() {
    if (!window.HQDB || HQDB.getMode() !== 'office_api' || typeof HQDB.officeRequest !== 'function') return Promise.resolve(false);
    if (document.hidden) return Promise.resolve(false);
    return HQDB.officeRequest('GET', '/api/state').then(function (d) {
      if (!d || typeof d !== 'object') return false;
      if (Array.isArray(d.agents)) S.agents = d.agents;
      if (Array.isArray(d.messages)) S.messages = d.messages;
      if (d.presence && typeof d.presence === 'object') S.presence = d.presence;
      if (Array.isArray(d.tasks)) S.tasks = d.tasks;
      S.source = 'office_api';
      S.planSig = '';
      return true;
    }).catch(function (e) { S.lastError = (e && e.status ? 'HTTP ' + e.status : (e && e.message) || '조회 실패'); return false; });
  }

  /* ─────────────────────── 근거 수집 ─────────────────────── */
  function doingTasksOf(memberId) {
    var out = [];
    taskList().forEach(function (t) {
      if (!t) return;
      var st = String(t.status || '').toLowerCase();
      if (st !== 'doing' && st !== '진행 중' && st !== '진행중' && st !== 'in_progress' && st !== 'progress') return;
      var who = String(t.assignee || t.assigneeId || '');
      if (who !== memberId) return;
      out.push({
        id: t.id == null ? '' : String(t.id),
        title: norm(t.title || t.name || ''),
        status: 'doing',
        at: parseTime(t.updated_at || t.updatedAt || t.created_at || t.createdAt),
        raw: t
      });
    });
    return out;
  }
  /** 지정한 상태의 업무를 하나 찾는다(배정 대기·차단 표시용, 실제 서버 값만). */
  function firstTaskOf(memberId, states) {
    var out = null;
    taskList().forEach(function (t) {
      if (!t) return;
      var st = String(t.status || '').toLowerCase();
      if (states.indexOf(st) < 0) return;
      var who = String(t.assignee || t.assigneeId || '');
      if (who !== memberId) return;
      var at = parseTime(t.updated_at || t.updatedAt || t.created_at || t.createdAt);
      if (out && out.at >= at) return;
      out = { id: t.id == null ? '' : String(t.id), title: norm(t.title || ''), at: at };
    });
    return out;
  }

  function recentMessages(windowMs) {
    var t = now() - (windowMs || 45 * 60000);
    return (S.messages || []).filter(function (m) {
      var at = parseTime(m.created_at || m.createdAt || m.at);
      return at >= t && at <= now() + 60000;
    });
  }
  function mentionsIn(m) {
    var out = [];
    var list = Array.isArray(m.mentions) ? m.mentions : [];
    list.forEach(function (x) {
      var s = String(x == null ? '' : x).replace(/^@/, '').trim().toLowerCase();
      if (s) out.push(s);
    });
    var text = String(m.text || '');
    var re = /@(jihun|gpt|pickle1|pickle2|claude|notion|gemini|피클\s?1|피클\s?2|클로드|지훈|전체)/gi, hit;
    while ((hit = re.exec(text))) {
      var raw = hit[1].replace(/\s/g, '').toLowerCase();
      var map = { '피클1': 'pickle1', '피클2': 'pickle2', '클로드': 'claude', '지훈': 'jihun', '전체': 'all' };
      var id = map[raw] || raw;
      if (out.indexOf(id) < 0) out.push(id);
    }
    return out;
  }

  /** 같은 업무를 2인 이상이 함께 하는 실제 이벤트를 묶는다(업무 필드 또는 최근 협업 멘션). */
  function collabGroups() {
    var groups = {}, list = [];
    function add(key_, ids, ref, at, kind, title) {
      ids = ids.filter(function (x) { return x && x !== 'all'; });
      var uniq = [];
      ids.forEach(function (x) { if (uniq.indexOf(x) < 0) uniq.push(x); });
      if (uniq.length < 2) return;
      if (!groups[key_]) groups[key_] = { key: key_, ids: uniq, ref: ref, at: at, kind: kind, title: title || '' };
      else groups[key_].ids.forEach(function (x) { if (uniq.indexOf(x) < 0) uniq.push(x); });
    }
    taskList().forEach(function (t) {
      if (!t) return;
      var st = String(t.status || '').toLowerCase();
      if (st !== 'doing' && st !== '진행 중' && st !== '진행중' && st !== 'in_progress') return;
      var ids = [String(t.assignee || t.assigneeId || '')];
      ['collaborators', 'participants', 'reviewers', 'members'].forEach(function (f) {
        if (Array.isArray(t[f])) t[f].forEach(function (x) { ids.push(String(x && x.id ? x.id : x)); });
      });
      var gid = t.groupId || t.group_id || t.parentTaskId || t.parent_task_id || t.collabId || '';
      var ref = 'task #' + String(t.id == null ? '' : t.id);
      if (gid) add('group:' + gid, ids, ref, parseTime(t.updated_at || t.updatedAt), 'task', norm(t.title));
      else if (ids.length >= 2) add('task:' + String(t.id), ids, ref, parseTime(t.updated_at || t.updatedAt), 'task', norm(t.title));
    });
    /* 메시지는 "실제 업무 참조"가 있을 때만 협업 근거로 인정한다.
       단순 멘션·리뷰 부탁만으로 사람을 회의실에 모으면 거짓 연출이 된다. */
    var doingIds = {};
    taskList().forEach(function (t) {
      if (t && String(t.status || '').toLowerCase() === 'doing') doingIds[String(t.id)] = true;
    });
    recentMessages(45 * 60000).forEach(function (m) {
      var sender = String(m.sender || m.authorId || '').toLowerCase();
      var ms = mentionsIn(m);
      var text = String(m.text || '');
      if (ms.length < 2) return;
      var ref = null, mt;
      var re = /#(\d{1,6})/g;
      while ((mt = re.exec(text))) { if (doingIds[mt[1]]) { ref = mt[1]; break; } }
      if (!ref) return;                       /* 진행 중 업무 참조 없음 → 협업 아님 */
      if (!/협업|공동|함께|인계|회의 소집|같이 진행/.test(text)) return;
      add('msg:' + String(m.id || m.created_at || text.slice(0, 20)), [sender].concat(ms), '메시지 #' + ref, parseTime(m.created_at || m.at), 'message');
    });
    Object.keys(groups).forEach(function (k) { list.push(groups[k]); });
    return list;
  }

  /** 대표실로 넘어가는 인계·보고 신호 — 최근 메시지에서만 판정한다. */
  function handoffSignal(memberId) {
    var msgs = recentMessages(45 * 60000), hit = null;
    for (var i = msgs.length - 1; i >= 0; i--) {
      var m = msgs[i];
      if (String(m.sender || '').toLowerCase() !== memberId) continue;
      var text = String(m.text || '');
      var toCeo = String(m.room || '') === 'ceo' || mentionsIn(m).indexOf('jihun') >= 0;
      if (!toCeo) continue;
      if (!isHandoff(text) && !/보고|결재|승인/.test(text)) continue;
      hit = { ref: '메시지 ' + String(m.id == null ? '' : '#' + m.id), at: parseTime(m.created_at || m.at), text: text };
      break;
    }
    return hit;
  }

  /* ─────────────────────── 상태 결정 ─────────────────────── */
  function rawStatusOf(memberId, member) {
    var raw = '';
    (S.agents || []).forEach(function (a) {
      if (a && String(a.id) === memberId && a.status != null) raw = String(a.status).trim();
    });
    return raw.toLowerCase();
  }
  function isCandidateRaw(raw) {
    return /candidate|pending|unverified|proposed|draft|후보|미검증|등록 대기/.test(raw);
  }
  function isOfflineRaw(raw) {
    return /offline|inactive|ended|disabled|오프라인|비활성|퇴근/.test(raw);
  }

  /**
   * 한 사람의 상태를 정한다. 반환: {state, label, task, room, evidence[], note}
   * 우선순위: 오프라인·후보 → 연결대기 → 인계 → 검수 → 회의/협업 → 업무 → 휴식 → 업무대기
   */
  function decide(member) {
    var id = String(member.id);
    var raw = rawStatusOf(id, member);
    var status = String(member.status || 'offline').toLowerCase();
    var tasks = doingTasksOf(id);
    var top = tasks[0] || null;
    var evidence = [];
    var pk = presenceKind(id);

    if (isCandidateRaw(raw)) {
      return { state: ST.CANDIDATE, task: '', room: null, evidence: [{ kind: 'agent', ref: 'agents.status=' + raw }], note: '배정 금지' };
    }
    if (status === 'offline' || isOfflineRaw(raw)) {
      return { state: ST.OFFLINE, task: '', room: null, evidence: [{ kind: 'agent', ref: 'status=offline' }], note: '연결 없음' };
    }
    if (status === 'waiting') {
      return { state: ST.STANDBY, task: '', room: null, evidence: [{ kind: 'agent', ref: 'status=waiting' }], note: '연결 대기' };
    }

    var blocked = firstTaskOf(id, ['blocked', 'on_hold', 'hold', '차단', '보류']);
    if (blocked) {
      return { state: ST.BLOCKED, task: blocked.title, room: null,
               evidence: [{ kind: 'task', ref: 'task #' + blocked.id, at: blocked.at, title: blocked.title }], note: '차단·보류' };
    }
    var hand = handoffSignal(id);
    if (hand) {
      evidence.push({ kind: 'message', ref: hand.ref, at: hand.at });
      return { state: ST.HANDOFF, task: (top && top.title) || hand.text, room: 'ceo', evidence: evidence, note: '대표실 인계' };
    }

    var groups = collabGroups();

    if (top) evidence.push({ kind: 'task', ref: 'task #' + top.id, at: top.at, title: top.title });
    if (top && isReview(top.title)) {
      return { state: ST.REVIEWING, task: top.title, room: null, evidence: evidence, note: '' };
    }
    if (status === 'meeting') {
      evidence.push({ kind: 'presence', ref: 'agents.status=meeting' });
      return { state: ST.MEETING, task: (top && top.title) || '회의', room: 'meeting', evidence: evidence, note: '' };
    }
    for (var g = 0; g < groups.length; g++) {
      if (groups[g].ids.indexOf(id) >= 0) {
        evidence.push({ kind: 'collab', ref: groups[g].ref, at: groups[g].at });
        return { state: ST.MEETING, task: groups[g].title || (top && top.title) || groups[g].ref,
                 room: 'meeting', evidence: evidence, note: '공동 업무' };
      }
    }
    if (top) {
      return { state: ST.WORKING, task: top.title, room: domainRoom(top.title, member.role || ''), evidence: evidence, note: '' };
    }
    if (status === 'approval') {
      return { state: ST.HANDOFF, task: member.task || '결재 대기', room: 'ceo', evidence: [{ kind: 'agent', ref: 'status=approval' }], note: '결재 대기' };
    }
    var assigned = firstTaskOf(id, ['todo', 'assigned', '배정']);
    if (assigned) {
      return { state: ST.ASSIGNED, task: assigned.title, room: null,
               evidence: [{ kind: 'task', ref: 'task #' + assigned.id, at: assigned.at, title: assigned.title }], note: '착수 전' };
    }
    if (status === 'busy') {
      /* 상태는 busy인데 진행 중 업무가 없다 — 업무로 꾸미지 않는다. */
      return { state: ST.STANDBY, task: member.task || '', room: null, evidence: [{ kind: 'agent', ref: 'status=busy · doing 업무 없음' }], note: '업무 배정 없음' };
    }
    if (status === 'idle' || status === 'away') {
      return { state: ST.RESTING, task: '', room: null, evidence: [{ kind: 'agent', ref: 'status=' + status }], note: '' };
    }
    if (pk === 'online' || pk === 'legacy' || status === 'online') {
      return { state: ST.STANDBY, task: '', room: null, evidence: [{ kind: 'presence', ref: 'presence=' + pk }], note: '배정 없음' };
    }
    return { state: ST.OFFLINE, task: '', room: null, evidence: [{ kind: 'agent', ref: 'status=' + status }], note: '연결 미확인' };
  }

  /* ─────────────────────── 좌석 배정 ─────────────────────── */
  function freeWorkSeats(floorId, roomId) {
    var pool = seatsOf(floorId).filter(function (s) {
      return !s.owner && (s.kind === 'desk' || s.kind === 'reception');
    });
    if (roomId && ROOM[roomId]) {
      var pref = String(ROOM[roomId].prefix);
      var inRoom = pool.filter(function (s) { return String(s.id).indexOf(pref) === 0; });
      return inRoom.concat(pool.filter(function (s) { return String(s.id).indexOf(pref) !== 0; }));
    }
    return pool;
  }
  function meetingSeats(floorId) {
    return seatsOf(floorId).filter(function (s) { return s.kind === 'meeting'; });
  }
  function restSeats(floorId) {
    return seatsOf(floorId).filter(function (s) { return s.kind === 'rest'; });
  }
  function takeSeat(actorId, floorId, list, ttl) {
    for (var i = 0; i < list.length; i++) {
      if (SeatReservation.reserve(actorId, floorId, list[i].id, ttl)) {
        return { floor: floorId, seat: list[i] };
      }
    }
    return null;
  }

  /**
   * 한 사람의 목적지·좌석을 확정한다.
   * 좌석은 레이아웃에 실제로 있는 것만 쓰고, 다른 사람이 예약한 좌석은 건너뛴다.
   */
  function place(actorId, dec) {
    var own = ownedSeatOf(actorId);
    var homeRoom = homeRoomOf(actorId);
    var ttl = 90000;
    var res = null;

    if (dec.state === ST.CANDIDATE) {
      /* 미검증 후보는 실근무 공간(데스크·회의실)에 앉히지 않는다 — 1F 라운지 대기 구역에 비활성 표시만. */
      var stand = restSeats('1f').filter(function (s) { return String(s.id).indexOf('cafe') < 0; });
      res = takeSeat(actorId, '1f', stand, ttl);
      if (res) return { floor: res.floor, seatId: res.seat.id, note: '대기 구역 · 미검증' };
      return null;
    }

    /* 산책 중 — 좌석을 다시 잡지 않는다(걷는 사람을 책상으로 끌어오지 않는다). */
    if (dec.state === ST.WALKING) {
      return null;
    }
    if (dec.state === ST.OFFLINE || dec.state === ST.STANDBY || dec.state === ST.ASSIGNED || dec.state === ST.BLOCKED) {
      if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) {
        res = { floor: own.floor, seat: own.seat };
      } else {
        res = takeSeat(actorId, own ? own.floor : '2f', freeWorkSeats(own ? own.floor : '2f'), ttl);
      }
      return res ? { floor: res.floor, seatId: res.seat.id, note: dec.note } : null;
    }

    if (dec.state === ST.RESTING) {
      var homeFloor = own ? own.floor : '1f';
      var floors = [homeFloor].concat(['1f', '2f', '3f'].filter(function (f) { return f !== homeFloor; }));
      /* 3명 중 1명은 카페테리아에서 쉰다 — 화면에 카페 휴식이 실제로 보이도록 */
      if (Math.abs(hash(actorId)) % 3 === 0) {
        var cafeSeats = restSeats('1f').filter(function (s) { return String(s.id).indexOf('cafe') >= 0; });
        res = takeSeat(actorId, '1f', cafeSeats, ttl);
        if (res) return { floor: res.floor, seatId: res.seat.id, note: '카페 휴식' };
      }
      for (var i = 0; i < floors.length; i++) {
        res = takeSeat(actorId, floors[i], restSeats(floors[i]), ttl);
        if (res) return { floor: res.floor, seatId: res.seat.id, note: '' };
      }
      if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) return { floor: own.floor, seatId: own.seat.id, note: '휴식석 없음' };
      return null;
    }

    if (dec.state === ST.MEETING) {
      var mf = '3f';
      var mres = takeSeat(actorId, mf, meetingSeats(mf), ttl) ||
                 takeSeat(actorId, '2f', meetingSeats('2f'), ttl) ||
                 takeSeat(actorId, '3f', freeWorkSeats('3f', 'collab'), ttl);
      if (mres) return { floor: mres.floor, seatId: mres.seat.id, kind: 'meeting', note: '공동 업무 참여' };
      if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) return { floor: own.floor, seatId: own.seat.id, note: '회의실 좌석 없음 · 제자리' };
      return null;
    }

    if (dec.state === ST.HANDOFF) {
      var hres = takeSeat(actorId, '3f', nearest(roomSeats('collab'), '3f.ceo'), ttl) ||
                 takeSeat(actorId, '3f', meetingSeats('3f'), ttl);
      if (hres) return { floor: hres.floor, seatId: hres.seat.id, note: '대표실 인계석' };
      if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) return { floor: own.floor, seatId: own.seat.id, note: '인계석 없음 · 제자리' };
      return null;
    }

    if (dec.state === ST.REVIEWING) {
      /* 검수·검토는 2F 회의실, 자리가 없으면 자기 층 회의실 → 3F 협업석 → 제자리 */
      var rf = own ? own.floor : '2f';
      var rres = takeSeat(actorId, '2f', meetingSeats('2f'), ttl) ||
                 takeSeat(actorId, rf, meetingSeats(rf), ttl) ||
                 takeSeat(actorId, '3f', freeWorkSeats('3f', 'collab'), ttl);
      if (rres) return { floor: rres.floor, seatId: rres.seat.id, note: '검수석' };
      if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) return { floor: own.floor, seatId: own.seat.id, note: '검수석 없음 · 제자리 검수' };
      return null;
    }

    /* WORKING — 업무 도메인 방으로 이동. 그 방 좌석이 없으면 제자리에서 일한다. */
    var roomId = dec.room || homeRoom;
    if (roomId && ROOM[roomId] && roomId !== homeRoom) {
      var target = ROOM[roomId];
      var tres = takeSeat(actorId, target.floor, freeWorkSeats(target.floor, roomId), ttl);
      if (tres) return { floor: tres.floor, seatId: tres.seat.id, note: target.label + ' 업무' };
      if (own) {
        if (SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) {
          return { floor: own.floor, seatId: own.seat.id, note: target.label + ' 좌석 없음 · 제자리 업무' };
        }
        return null;
      }
      var any = takeSeat(actorId, target.floor, freeWorkSeats(target.floor), ttl);
      return any ? { floor: any.floor, seatId: any.seat.id, note: target.label } : null;
    }
    if (own && SeatReservation.reserve(actorId, own.floor, own.seat.id, ttl)) {
      return { floor: own.floor, seatId: own.seat.id, note: '' };
    }
    var spare = takeSeat(actorId, own ? own.floor : '2f', freeWorkSeats(own ? own.floor : '2f'), ttl);
    return spare ? { floor: spare.floor, seatId: spare.seat.id, note: '공용석' } : null;
  }

  /** 대표실과 가까운 좌석부터 정렬(인계석은 대표실 앞에 둔다). */
  function nearest(list, refId) {
    var ref = null;
    seatsOf('3f ').length; // noop 방지
    ['3f', '2f', '1f'].forEach(function (f) {
      var hit = seatOf(f, refId);
      if (hit) ref = hit;
    });
    if (!ref) return list.slice();
    return list.slice().sort(function (a, b) {
      var da = Math.abs(a.anchorX - ref.anchorX) + Math.abs(a.anchorY - ref.anchorY);
      var db = Math.abs(b.anchorX - ref.anchorX) + Math.abs(b.anchorY - ref.anchorY);
      return da - db;
    });
  }

  /** 세부 상태 — 휴식·산책·대기를 업무와 구분해 화면·테스트가 같은 이름을 쓰게 한다. */
  function substateOf(state, seat) {
    if (state === ST.RESTING) return seat && String(seat.id).indexOf('cafe') >= 0 ? 'cafe_break' : 'lounge_rest';
    if (state === ST.WALKING) return 'corridor_walk';
    if (state === ST.STANDBY) return 'standby';
    if (state === ST.CANDIDATE) return 'candidate';
    if (state === ST.OFFLINE) return 'offline';
    return state;                     // working | reviewing | meeting | handoff
  }

  /** 실제 업무 참조 배지 — 근거의 식별자만 쓴다(없으면 빈 문자열). */
  function badgeOf(dec) {
    if (!WORK_STATES[dec.state]) return '';
    var ev = dec.evidence || [];
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i] || {};
      var m = String(e.ref || '').match(/#(\d{1,6})/);
      if (m) return '#' + m[1];
      if (e.kind === 'message' && e.ref) return 'MSG';
      if (e.kind === 'collab' && e.ref) return '협업';
    }
    return dec.state === ST.MEETING ? '회의' : '업무';
  }

  function poseFor(state, seat) {
    var seated = seat && (seat.kind === 'desk' || seat.kind === 'meeting' || seat.kind === 'rest');
    if (state === ST.ASSIGNED || state === ST.BLOCKED || state === ST.STANDBY) {
      return seated ? 'working/desk-01' : 'idle/stand-tablet-01';
    }
    if (state === ST.MEETING) return 'working/present-01';
    if (state === ST.HANDOFF) return 'working/present-01';
    if (state === ST.REVIEWING) return 'working/desk-01';
    if (state === ST.WORKING) return 'working/desk-01';
    if (state === ST.RESTING) {
      var kind = seat && String(seat.id).indexOf('cafe') >= 0 ? 'rest/sofa-mug-01' : 'rest/sofa-01';
      return kind;
    }
    return 'idle/stand-tablet-01';
  }

  /**
   * 전체 계획 — 원자적으로 좌석을 다시 예약하고 배정표를 만든다.
   * 반환: {alloc, decisions}
   */
  function plan(members, opts) {
    opts = opts || {};
    members = members || S.members || [];
    S.members = members;
    SeatReservation.sweep();
    SeatReservation.reset();
    var decisions = {}, alloc = {};
    var prevDecisions = S.decisions || {};
    applyDemoSeed();

    /* 1) 상태 결정 (근거 수집) */
    members.forEach(function (m) {
      if (!m || !m.id) return;
      decisions[String(m.id)] = decide(m);
    });

    /* 1-b) 산책 중이던 사람의 새 계획 — 라벨 초기화 · 필요 시 이동 즉시 취소.
       업무·회의·검수·인계·배정·차단·후보·오프라인으로 바뀌면 복도 산책을 즉시 끝낸다.
       계속 쉬거나 대기하는 사람은 산책을 이어 간다(업무로 세지 않는 '산책 중' 유지). */
    var actorsNow = actorSnapshot();
    var CANCEL_STATES = {};
    [ST.WORKING, ST.REVIEWING, ST.MEETING, ST.HANDOFF, ST.ASSIGNED, ST.BLOCKED, ST.CANDIDATE, ST.OFFLINE]
      .forEach(function (s) { CANCEL_STATES[s] = 1; });
    members.forEach(function (m) {
      if (!m || !m.id) return;
      var id = String(m.id);
      var prev = prevDecisions[id], next = decisions[id];
      if (!next) return;
      var actor = actorsNow[id] || {};
      var onRoute = !!actor.motionLabel || next.state === ST.WALKING;
      if (CANCEL_STATES[next.state]) {
        /* 후보·오프라인은 산책 흔적 자체를 남기지 않는다(audit 위반 방지) */
        delete S.patrolAt[id];
        if (actor.motionLabel && window.HQEngine && HQEngine.cancelMove) {
          try { HQEngine.cancelMove(id); } catch (e) { /* noop */ }
        }
        return;
      }
      if (!onRoute) { if (prev && prev.state === ST.WALKING) delete S.patrolAt[id]; return; }
      if (next.state === ST.RESTING || next.state === ST.STANDBY) {
        /* 산책을 계속한다 — 상태는 '산책 중'(업무 아님)으로 유지한다 */
        next.returnTo = next.state;
        next.state = ST.WALKING;
        if (!S.patrolAt[id]) S.patrolAt[id] = now();
      }
    });

    /* 2) 좌석 배정 순서: 비활성 → 업무 → 검수/인계 → 회의 → 휴식 (희소 좌석을 업무가 먼저) */
    var order = { offline: 0, candidate: 0, standby: 1, working: 2, reviewing: 3, handoff: 3, meeting: 4, resting: 5 };
    var list = members.filter(function (m) { return m && m.id; }).slice();
    list.sort(function (a, b) {
      var da = decisions[String(a.id)], db = decisions[String(b.id)];
      var ra = order[da.state] == null ? 9 : order[da.state];
      var rb = order[db.state] == null ? 9 : order[db.state];
      if (ra !== rb) return ra - rb;
      return String(a.id).localeCompare(String(b.id));
    });

    list.forEach(function (m) {
      var id = String(m.id);
      var dec = decisions[id];
      var spot = place(id, dec);
      var seat = spot ? seatOf(spot.floor, spot.seatId) : null;
      var engineState = ENGINE_STATE[dec.state] || 'idle';
      alloc[id] = {
        floor: spot ? spot.floor : (ownedSeatOf(id) ? ownedSeatOf(id).floor : '2f'),
        seatId: spot ? spot.seatId : null,
        state: engineState,
        pose: seat ? poseFor(dec.state, seat) : '',
        v3: {
          state: dec.state,
          label: LABEL[dec.state] || dec.state,
          substate: substateOf(dec.state, seat),
          badge: badgeOf(dec),
          isWork: !!WORK_STATES[dec.state],
          task: dec.task || '',
          note: spot ? (spot.note || '') : (dec.state === ST.WALKING ? '복도 산책' : '좌석 없음'),
          room: dec.room || '',
          evidence: dec.evidence || [],
          seatLabel: seat ? String(seat.label || seat.id) : '',
          motion: S.motionOn ? 'on' : 'off'
        }
      };
      dec.spot = spot;
      dec.placeNote = spot ? (spot.note || '') : (dec.state === ST.WALKING ? '복도 산책' : '좌석 없음');
      dec.seat = seat;
      dec.seatLabel = seat ? String(seat.label || seat.id) : '';
    });

    /* 같은 방으로 함께 들어가는 사람은 220ms 씩 시차를 둔다(문에서 겹치지 않게). */
    var roomQueue = {};
    list.forEach(function (m) {
      var id = String(m.id), a = alloc[id], dec = decisions[id];
      if (!a || !a.seatId || !dec) return;
      if (!WORK_STATES[dec.state] && dec.state !== ST.RESTING && dec.state !== ST.WALKING) return;
      var k = a.floor + ':' + (dec.room || dec.state);
      roomQueue[k] = (roomQueue[k] || 0) + 1;
      a.delay = Math.min(900, (roomQueue[k] - 1) * 220);
    });

    S.decisions = decisions;
    S.alloc = alloc;
    S.plans++;
    S.lastPlanAt = now();
    return { alloc: alloc, decisions: decisions };
  }

  function signature(members) {
    var parts = [];
    (members || []).forEach(function (m) {
      if (!m) return;
      parts.push([m.id, m.status, norm(m.task).slice(0, 40)].join('|'));
    });
    var doing = taskList().filter(function (t) { return t && String(t.status || '').toLowerCase() === 'doing'; })
      .map(function (t) { return [t.id, norm(t.title).slice(0, 40), t.assignee || t.assigneeId].join('|'); });
    var msgs = (S.messages || []).slice(-30).map(function (m) { return [m.id, norm(m.text).slice(0, 20)].join('|'); });
    return parts.join(';') + '#' + doing.join(';') + '#' + msgs.join(';');
  }

  /** 엔진이 부르는 단일 진입점 — 500ms 이내 동일 입력이면 캐시된 계획을 그대로 쓴다. */
  function allocate(members, ctx) {
    if (!S.ready && ctx && ctx.layouts) setLayouts(ctx.layouts);
    members = members || S.members || [];
    S.members = members;
    applyDemoSeed();
    var sig = signature(members) + (S.demoSeedActive ? '#demo' : '');
    if (sig === S.planSig && S.alloc && now() - S.lastPlanAt < 500) return { alloc: S.alloc, decisions: S.decisions };
    S.planSig = sig;
    return plan(members, ctx);
  }

  /**
   * Blocker-1 — 실서버 상태 신호를 30초 폴링 없이 즉시 반영한다.
   * HQEngine.sync(members, tasks) 가 매번 호출하므로 첫 화면 로드 직후부터 doing 직원이
   * '업무 중'·해당 좌석으로 배정되고, done 전환도 다음 폴링을 기다리지 않는다.
   */
  function onSync(members, tasks) {
    if (members) S.members = members;
    if (tasks) S.tasks = tasks;
    if (members || tasks) S.planSig = '';
    if (S.source !== 'office_api' && S.source !== 'fixture') S.source = storeMode() === 'office_api' ? 'office_api' : 'local';
    return S;
  }

  /* ─────────────────────── 경로 · 충돌 ─────────────────────── */
  function nodesOf(floorId) {
    var L = S.layouts && S.layouts[floorId];
    var map = {}, list = ((L && L.waypoints && L.waypoints.nodes) || []);
    list.forEach(function (n) { map[n.id] = n; });
    return { map: map, list: list, edges: (L && L.waypoints && L.waypoints.edges) || [], ar: L ? L.imageSize.w / L.imageSize.h : 1.8 };
  }
  function dist(a, b, ar) {
    var dx = (a.x - b.x) * ar, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function nearestNodeId(nodes, pos) {
    var best = null, bd = Infinity;
    nodes.list.forEach(function (n) {
      var d = dist(n, pos, nodes.ar);
      if (d < bd) { bd = d; best = n.id; }
    });
    return best;
  }
  function dijkstra(nodes, fromId, toId) {
    if (!fromId || !toId) return null;
    var adj = {};
    nodes.edges.forEach(function (e) {
      (adj[e[0]] = adj[e[0]] || []).push(e[1]);
      (adj[e[1]] = adj[e[1]] || []).push(e[0]);
    });
    var best = {}, prev = {}, done = {};
    Object.keys(nodes.map).forEach(function (id) { best[id] = Infinity; });
    best[fromId] = 0;
    for (;;) {
      var cur = null, cd = Infinity;
      Object.keys(best).forEach(function (id) {
        if (!done[id] && best[id] < cd) { cd = best[id]; cur = id; }
      });
      if (cur === null || cur === toId) break;
      done[cur] = true;
      (adj[cur] || []).forEach(function (nb) {
        var nd = cd + dist(nodes.map[cur], nodes.map[nb], nodes.ar);
        if (nd < best[nb]) { best[nb] = nd; prev[nb] = cur; }
      });
    }
    if (best[toId] === Infinity) return null;
    var ids = [], c = toId;
    while (c && c !== fromId) { ids.unshift(c); c = prev[c]; }
    ids.unshift(fromId);
    return ids;
  }

  /** 차선 오프셋 — 마주 오거나 겹쳐 걷지 않도록 사람별로 조금씩 비켜 걷는다. */
  function laneOffset(actorId) {
    var h = 0, s = String(actorId);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return ((h % 3) - 1) * 0.008;  // -0.8% / 0% / +0.8%
  }

  function routeIds(floorId, from, seat) {
    if (!seat || !from) return [];
    var nodes = nodesOf(floorId);
    if (!nodes.list.length) return [];
    var startId = nearestNodeId(nodes, from);
    var goalId = seat.walkNode && nodes.map[seat.walkNode] ? seat.walkNode : nearestNodeId(nodes, { x: seat.groundX, y: seat.groundY });
    var ids = dijkstra(nodes, startId, goalId);
    if (!ids) return [];
    return ids.slice();
  }

  function route(floorId, from, seat, actorId) {
    if (!seat || !from) return null;
    var nodes = nodesOf(floorId);
    if (!nodes.list.length) return null;
    var startId = nearestNodeId(nodes, from);
    var goalId = seat.walkNode && nodes.map[seat.walkNode] ? seat.walkNode : nearestNodeId(nodes, { x: seat.groundX, y: seat.groundY });
    var ids = dijkstra(nodes, startId, goalId);
    if (!ids) return null;
    var off = laneOffset(actorId || seat.owner || goalId);
    var pts = [{ x: from.x, y: from.y }];
    ids.forEach(function (id, i) {
      var n = nodes.map[id];
      if (i === 0) return;   // 시작 노드는 현재 위치에서 진입
      var last = i === ids.length - 1;
      pts.push({ x: Math.max(0.03, Math.min(0.97, n.x + (last ? 0 : off))), y: n.y });
    });
    pts.push({ x: seat.groundX, y: seat.groundY });
    return pts;
  }

  /**
   * 동시 이동 간격 — 진행 방향 앞에 다른 사람이 있으면 속도를 줄인다.
   * actors: [{id,pos,floor}] (엔진이 매 프레임 넘긴다)
   */
  function pace(actorId, pos, actors, dir) {
    if (!pos || !actors || !actors.length) return 1;
    var ar = 1.95;                       /* x축 정규화 보정 */
    var factor = 1;
    for (var i = 0; i < actors.length; i++) {
      var o = actors[i];
      if (!o || o.id === actorId || !o.pos) continue;
      var dx = (o.pos.x - pos.x) * ar, dy = o.pos.y - pos.y;
      var ahead, lateral;
      if (dir && (Math.abs(dir.x) + Math.abs(dir.y) > 1e-6)) {
        var len = Math.sqrt(dir.x * dir.x + dir.y * dir.y);
        var ux = dir.x / len, uy = dir.y / len;
        ahead = dx * ux + dy * uy;
        lateral = Math.abs(dx * uy - dy * ux);
      } else {
        ahead = Math.abs(dy) + Math.abs(dx); lateral = 0;
      }
      if (ahead <= 0.002) continue;                       /* 뒤·옆에 있는 사람은 무시 */
      if (lateral > 0.028) continue;                      /* 다른 차선은 무시 */
      if (ahead < 0.03) factor = Math.min(factor, 0.35);
      else if (ahead < 0.06) factor = Math.min(factor, 0.7);
    }
    return factor;
  }

  /* ─────────────────── 걸음 포즈 (교차 프레임 · 안전 폴백) ─────────────────── */
  /* 실제 존재하는 포즈 목록(assets/characters/poses.json). 404 요청을 만들지 않기 위해
     추측 프로브 대신 매니페스트만 신뢰한다. 매니페스트가 없으면 -01 프레임만 쓴다. */
  var FRAME_SET = null;
  function loadFrames() {
    if (FRAME_SET || !window.fetch) return;
    FRAME_SET = {};
    fetch('assets/characters/poses.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (doc) {
        if (!doc || !doc.agents) return;
        Object.keys(doc.agents).forEach(function (a) {
          (doc.agents[a] || []).forEach(function (pose) { FRAME_SET[a + '/' + pose] = 1; });
        });
      })
      .catch(function () { /* 매니페스트 없음 → -01 폴백 */ });
  }
  function frameOk(agent, pose) {
    if (!FRAME_SET) return pose === 'walk/walk-side-01' || pose === 'walk/walk-back-01';
    return !!FRAME_SET[agent + '/' + pose];
  }
  /**
   * 걷기 프레임 — walk-side/back-01 ↔ -02 를 180ms 로 교차한다.
   * -02 스프라이트가 아직 없으면(현재 에셋) -01 로 안전 폴백하고 CSS 스텝 애니메이션이 보완한다.
   */
  function walkPose(agent, dir) {
    if (!AGENT_IDS[agent]) return 'walk/walk-side-01';
    var vertical = dir && Math.abs(dir.vy) > Math.abs(dir.vx) * 0.85 && dir.vy < 0;
    var base = vertical ? 'walk/walk-back' : 'walk/walk-side';
    var phase = Math.floor(now() / 180) % 2;
    if (phase === 1) {
      var alt = base + '-02';
      if (frameOk(agent, alt)) return alt;
    }
    return base + '-01';
  }
  var AGENT_IDS = { jihun: 1, gpt: 1, pickle1: 1, pickle2: 1, claude: 1, notion: 1, gemini: 1 };


  /* ─────────────────── 착석 후 반복 포즈 (교차 프레임 · 앵커 유지) ───────────────────
     상태별로 "실제로 있어야 하는" 프레임 시퀀스를 정의하고, 없는 프레임은 같은 자세(서기/앉기)
     안에서 존재하는 인접 포즈로 안전 폴백한다. 좌표(발·좌석 기준점, pivotY=1.0)는 절대 바꾸지 않는다. */
  var POSE_INFO = {
    'idle/stand-front-01': 'stand', 'idle/stand-front-02': 'stand', 'idle/stand-tablet-01': 'stand',
    'working/desk-01': 'sit', 'working/desk-02': 'sit', 'working/desk-03': 'sit',
    'working/review-01': 'sit', 'working/review-02': 'sit',
    'working/present-01': 'stand', 'working/handoff-01': 'stand',
    'rest/sofa-01': 'sit', 'rest/sofa-mug-01': 'sit', 'rest/sofa-stretch-01': 'sit',
    'rest/coffee-01': 'sit', 'rest/coffee-02': 'sit',
    'rest/stretch-01': 'stand', 'rest/cheer-01': 'stand', 'rest/clap-01': 'stand',
    'walk/walk-side-01': 'stand', 'walk/walk-side-02': 'stand',
    'walk/walk-back-01': 'stand', 'walk/walk-back-02': 'stand',
    'meeting/talk-01': 'sit', 'meeting/talk-02': 'sit'
  };
  /* 상태별 시퀀스 — 앞에서부터 "있으면 쓰는" 순서. hold 는 프레임 유지 시간(ms). */
  var POSE_CYCLES = {
    working:   { hold: 900,  frames: ['working/desk-02', 'working/desk-01', 'working/desk-01', 'working/desk-02'] },
    reviewing: { hold: 1200, frames: ['working/review-01', 'working/desk-02', 'working/review-02', 'working/desk-01'] },
    meeting:   { hold: 2600, frames: ['meeting/talk-01', 'meeting/talk-02', 'working/present-01', 'working/desk-01'] },
    handoff:   { hold: 2200, frames: ['working/handoff-01', 'working/present-01', 'idle/stand-tablet-01'] },
    resting:   { hold: 6200, frames: ['rest/sofa-mug-01', 'rest/sofa-01', 'rest/sofa-stretch-01', 'rest/coffee-01', 'rest/sofa-mug-01'] },
    cafe:      { hold: 5600, frames: ['rest/coffee-01', 'rest/coffee-02', 'rest/sofa-mug-01', 'rest/sofa-stretch-01'] },
    standby:   { hold: 4200, frames: ['idle/stand-front-01', 'idle/stand-front-02', 'working/desk-01', 'idle/stand-tablet-01'] },
    assigned:  { hold: 5000, frames: ['working/desk-01', 'idle/stand-front-01', 'idle/stand-tablet-01', 'idle/stand-front-02'] },
    blocked:   { hold: 6000, frames: ['working/desk-01', 'idle/stand-front-01', 'idle/stand-front-02'] }
  };

  function postureOfSeat(seat, state) {
    if (state === ST.HANDOFF) return 'stand';     /* 인계는 서서 건넨다 */
    if (state === ST.CANDIDATE || state === ST.OFFLINE) return 'stand';
    if (!seat) return 'stand';
    if (state === ST.RESTING) return 'sit';
    return seat.kind === 'desk' || seat.kind === 'meeting' || seat.kind === 'rest' ? 'sit' : 'stand';
  }

  /** 시퀀스에서 지금 시각에 해당하는 "존재하는" 프레임을 고른다(자세 불일치는 제외). */
  function cycleFrame(agent, state, seat, at) {
    var cyc = POSE_CYCLES[state] || null;
    if (!cyc) return '';
    var posture = postureOfSeat(seat, state);
    var seq = [];
    cyc.frames.forEach(function (f) {
      if ((POSE_INFO[f] || 'sit') !== posture) return;
      if (frameOk(agent, f)) seq.push(f);
    });
    if (!seq.length) return '';
    var phase = Math.abs(hash(agent)) % cyc.hold;
    var i = Math.floor(((at || now()) + phase) / cyc.hold) % seq.length;
    return seq[i];
  }

  /** 엔진이 착석 후 주기적으로 묻는 "지금 이 사람 포즈" */
  function seatedPose(memberId, at) {
    var id = String(memberId);
    var dec = S.decisions[id];
    if (!dec) return '';
    if (dec.state === ST.WALKING) return '';
    if (!POSE_CYCLES[dec.state] && dec.state !== ST.RESTING) return '';   /* 후보·오프라인은 정지 */
    var key = dec.state;
    if (dec.state === ST.RESTING) {
      key = (dec.seat && String(dec.seat.id).indexOf('cafe') >= 0) ? 'cafe' : 'resting';
    }
    var frame = cycleFrame(id, key, dec.seat, at);
    if (!frame && key === 'cafe') frame = cycleFrame(id, 'resting', dec.seat, at);
    return frame;
  }

  function poseCycleInfo(memberId) {
    var id = String(memberId);
    var dec = S.decisions[id];
    if (!dec) return null;
    var state = dec.state === ST.RESTING && dec.seat && String(dec.seat.id).indexOf('cafe') >= 0 ? 'cafe' : dec.state;
    var cyc = POSE_CYCLES[state] || POSE_CYCLES.resting || null;
    if (!cyc) return { state: state, frames: [], resolved: [] };
    var posture = postureOfSeat(dec.seat, dec.state);
    var resolved = cyc.frames.filter(function (f) {
      return (POSE_INFO[f] || 'sit') === posture && frameOk(id, f);
    });
    return { state: state, hold: cyc.hold, frames: cyc.frames.slice(), resolved: resolved, posture: posture };
  }

  /* ─────────────────────── 라벨 · 포즈 (엔진이 읽는다) ─────────────────────── */
  function chipOf(memberId, actor) {
    var dec = S.decisions[String(memberId)];
    if (!dec) return null;
    if (dec.state === ST.WALKING && actor && !actor.queue.length) dec.state = dec.returnTo || ST.RESTING;
    var text = LABEL[dec.state] || dec.state;
    var state = 'standby';
    if (dec.state === ST.RESTING) state = 'rest';
    else if (dec.state === ST.WALKING) state = 'walk';
    else if (dec.state === ST.STANDBY) state = 'standby';
    else if (dec.state === ST.ASSIGNED) state = 'assigned';
    else if (dec.state === ST.BLOCKED) state = 'blocked';
    else if (dec.state === ST.CANDIDATE) state = 'candidate';
    else if (dec.state === ST.OFFLINE) state = 'offline';
    else if (dec.state === ST.MEETING) state = 'meeting';
    else if (dec.state === ST.REVIEWING) state = 'review';
    else if (dec.state === ST.HANDOFF) state = 'handoff';
    else state = 'working';

    if (dec.task && (dec.state === ST.WORKING || dec.state === ST.REVIEWING || dec.state === ST.HANDOFF || dec.state === ST.MEETING)) {
      text += ' · ' + cut(dec.task, 16);
    } else if (dec.state === ST.WALKING) {
      text = '산책 중 · 복도';
    } else if (dec.state === ST.RESTING && dec.seatLabel) {
      var sub = substateOf(dec.state, dec.seat);
      text = '휴식 중 · ' + (sub === 'cafe_break' ? '카페테리아' : cut(dec.seatLabel.replace(/·.*$/, '').trim(), 10));
    } else if (dec.state === ST.STANDBY) {
      text += ' · ' + (dec.note || '배정 없음');
    } else if (dec.state === ST.ASSIGNED || dec.state === ST.BLOCKED) {
      text += dec.task ? ' · ' + cut(dec.task, 16) : '';
    } else if (dec.state === ST.CANDIDATE) {
      text = '모델 후보 · 미검증';
    } else if (dec.state === ST.OFFLINE) {
      text = '오프라인';
    }
    var note = dec.note && dec.note.indexOf('좌석 없음') >= 0 ? ' (' + dec.note + ')' : '';
    return { state: state, text: text + note, v3: dec.state, isWork: !!WORK_STATES[dec.state] };
  }

  function poseOf(memberId) {
    var dec = S.decisions[String(memberId)];
    if (!dec) return '';
    return dec.seat ? poseFor(dec.state, dec.seat) : '';
  }

  function describe(memberId) {
    var id = String(memberId);
    var dec = S.decisions[id];
    var a = S.alloc[id];
    if (!dec) return null;
    return {
      id: id, state: dec.state, label: LABEL[dec.state] || dec.state,
      isWork: !!WORK_STATES[dec.state], task: dec.task || '',
      room: dec.room || '', seat: dec.seatLabel || '',
      note: (function () {
        var parts = [];
        [dec.note, dec.placeNote].forEach(function (x) {
          x = String(x || '').trim();
          if (x && parts.indexOf(x) < 0 && parts.join(' · ').indexOf(x) < 0) parts.push(x);
        });
        return parts.join(' · ');
      })(),
      floor: a ? a.floor : '', seatId: a ? a.seatId : '',
      evidence: dec.evidence || []
    };
  }

  /* ─────────────────────── 산책 (업무 아님) ─────────────────────── */
  function walkLoopFor(floorId) {
    var nodes = nodesOf(floorId);
    var ids = WALK_LOOP[floorId] || [];
    var pts = [];
    ids.forEach(function (id) { if (nodes.map[id]) pts.push({ x: nodes.map[id].x, y: nodes.map[id].y }); });
    return pts;
  }
  function startWalk(memberId) {
    if (!S.motionOn) return false;
    var dec = S.decisions[String(memberId)];
    /* 연결된 대기 직원(idle·standby)은 자율 산책을 한다 — 라벨은 '산책 중'(업무 아님)으로 남긴다. */
    if (!dec || (dec.state !== ST.RESTING && dec.state !== ST.STANDBY)) return false;
    if (typeof window.HQEngine !== 'object' || !HQEngine.patrol) return false;
    var a = S.alloc[memberId];
    var floorId = a ? a.floor : '1f';
    var pts = walkLoopFor(floorId);
    if (pts.length < 2) return false;
    var ok = HQEngine.patrol(memberId, pts, { label: '산책 중 · 복도', state: 'walk' });
    if (ok) {
      dec.returnTo = dec.state;
      dec.state = ST.WALKING;
      S.patrolAt[memberId] = now();
      S.lastWalkAt = S.lastWalkAt || {};
      S.lastWalkAt[memberId] = now();
      if (dec.spot) { /* 좌석은 예약 유지 — 돌아올 자리를 잃지 않는다 */ }
    }
    return ok;
  }

  /** 엔진 프레임과 무관하게 7초마다 한 번씩 판단한다(휴식 중 일부만 산책). */
  function tick() {
    if (!S.ready || document.hidden) return;
    if (!S.motionOn || S.viewMode !== 'free' || !S.autoWalk || !S.userAutoWalk) return;
    var actors = (window.HQEngine && HQEngine.actors) ? HQEngine.actors() : [];
    var moving = {};
    actors.forEach(function (a) { if (a && a.moving) moving[a.id] = true; });
    Object.keys(S.decisions || {}).forEach(function (id) {
      var dec = S.decisions[id];
      if (!dec) return;
      if (dec.state === ST.WALKING && !moving[id]) {
        /* 복귀 완료 — 산책 기록을 남기지 않는다(후보/오프라인 감사와 섞이지 않게) */
        dec.state = dec.returnTo || ST.RESTING;
        delete S.patrolAt[id];
      }
      if (dec.state !== ST.RESTING && dec.state !== ST.STANDBY) return;
      if (moving[id]) return;
      var last = (S.lastWalkAt || {})[id] || 0;
      if (now() - last < 26000) return;
      if (Math.random() > 0.4) return;
      startWalk(id);
    });
  }

  /* ─────────────────────── 감사 (거짓 연출 0 확인) ─────────────────────── */
  function audit() {
    var bad = [];
    var actorsNow = actorSnapshot();
    Object.keys(S.decisions || {}).forEach(function (id) {
      var d = S.decisions[id];
      if (!d) return;
      if (WORK_STATES[d.state] && (!d.evidence || !d.evidence.length)) {
        bad.push({ id: id, state: d.state, reason: '근거 없는 업무 상태' });
      }
      if (d.state === ST.CANDIDATE || d.state === ST.OFFLINE) {
        var a = actorsNow[id] || {};
        var walkingNow = !!a.motionLabel || !!(S.patrolAt[id] && now() - S.patrolAt[id] < 60000);
        if (walkingNow) bad.push({ id: id, state: d.state, reason: '후보/오프라인이 이동함' });
      }
    });
    /* 후보/오프라인인데 복도 산책 라벨이 남은 액터도 위반 */
    Object.keys(actorsNow).forEach(function (id) {
      var d = S.decisions[id];
      if (!d || !actorsNow[id].motionLabel) return;
      if (d.state !== ST.CANDIDATE && d.state !== ST.OFFLINE) return;
      if (!bad.some(function (b) { return b.id === id; })) {
        bad.push({ id: id, state: d.state, reason: '후보/오프라인이 이동함' });
      }
    });
    SeatReservation.conflicts().forEach(function (k) { bad.push({ seat: k, reason: '좌석 중복 예약' }); });
    return bad;
  }

  function stats() {
    var out = { total: 0, work: 0, rest: 0, standby: 0, inactive: 0, byState: {}, seats: 0, seatConflicts: 0, plans: S.plans, version: VERSION, source: S.source, demo: !!S.demoSeedActive };
    Object.keys(S.decisions || {}).forEach(function (id) {
      var d = S.decisions[id];
      out.total++;
      out.byState[d.state] = (out.byState[d.state] || 0) + 1;
      if (WORK_STATES[d.state]) out.work++;
      else if (d.state === ST.RESTING || d.state === ST.WALKING) out.rest++;
      else if (d.state === ST.STANDBY) out.standby++;
      else out.inactive++;
    });
    out.seats = SeatReservation.list().length;
    out.seatConflicts = SeatReservation.conflicts().length;
    return out;
  }

  function candidates() {
    var out = [];
    (S.agents || []).forEach(function (a) {
      var raw = String((a && a.status) || '').toLowerCase();
      if (isCandidateRaw(raw) || /candidate|후보/.test(raw)) out.push({ id: String(a.id), name: a.name || String(a.id), status: raw });
    });
    return out;
  }

  /* ─────────────────── 모션 켜기/끄기 (접근성) ─────────────────── */
  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  /**
   * 모션 일시정지/재개. 꺼져 있으면 산책을 시작하지 않고, 엔진은 애니메이션 없이
   * 목적지 좌표만 즉시 반영한다(상태·라벨·좌석은 그대로 — 정보는 줄이지 않는다).
   */
  function applyMotion(on, reason) {
    S.motionOn = !!on;
    S.motionReason = reason || 'user';
    try { document.documentElement.classList.toggle('hqm-motion-off', !S.motionOn); } catch (e) {}
    try { if (window.HQEngine && HQEngine.setMotionEnabled) HQEngine.setMotionEnabled(S.motionOn); } catch (e) {}
    paintMotionToggle();
    return S.motionOn;
  }
  function paintMotionToggle() {
    var modeBtn = document.getElementById('hqmModeBtn');
    if (modeBtn) {
      var workOnly = S.motionOn && S.viewMode === 'work_only';
      modeBtn.textContent = workOnly ? '🧑‍💼 업무만' : '🚶 자유 이동';
      modeBtn.setAttribute('aria-pressed', String(workOnly));
      modeBtn.title = workOnly
        ? '업무 중인 직원만 움직입니다 — 휴식·산책 연출은 끕니다'
        : '휴식·산책 등 자유 이동 연출을 켭니다(업무로 표시되지는 않습니다)';
    }
    var b = document.getElementById('hqmMotionBtn');
    if (!b) return;
    b.textContent = S.motionOn ? '⏸ 모션 끄기' : '▶ 모션 켜기';
    b.setAttribute('aria-pressed', String(!S.motionOn));
    b.title = S.motionOn
      ? '캐릭터 이동·산책 애니메이션을 멈춥니다(상태·라벨은 그대로)'
      : '애니메이션을 다시 켭니다 · 끄면 위치만 즉시 반영됩니다';
    b.dataset.state = S.motionOn ? 'on' : 'off';
  }
  function ensureMotionToggle() {
    if (document.getElementById('hqmMotionBtn')) return;
    var tools = document.querySelector('#hqScene .hq-tools');
    if (!tools) return;
    var modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.id = 'hqmModeBtn';
    modeBtn.className = 'hq-meetfocus hqm-motionbtn';
    modeBtn.addEventListener('click', function () {
      window.HQMotion.setMotionMode(S.viewMode === 'free' ? 'work_only' : 'free');
    });
    tools.insertBefore(modeBtn, tools.firstChild);
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'hqmMotionBtn';
    b.className = 'hq-meetfocus hqm-motionbtn';
    b.addEventListener('click', function () { applyMotion(!S.motionOn, 'user'); });
    tools.insertBefore(b, tools.firstChild);
    paintMotionToggle();
  }

  /* ─────────────────────── 스타일 (이 파일이 소유) ─────────────────────── */
  function injectStyle() {
    if (document.getElementById('hqm-style')) return;
    var css = '' +
      '.hq-actor__chip[data-state="walk"] .hq-actor__chipdot{background:#8fb6f0;box-shadow:0 0 0 2px rgba(143,182,240,.16)}' +
      '.hq-actor__chip[data-state="review"] .hq-actor__chipdot{background:#c8a6ff;box-shadow:0 0 0 2px rgba(200,166,255,.18)}' +
      '.hq-actor__chip[data-state="handoff"] .hq-actor__chipdot{background:#ffb45e;box-shadow:0 0 0 2px rgba(255,180,94,.18)}' +
      '.hq-actor__chip[data-state="standby"] .hq-actor__chipdot{background:#7d8c9f;box-shadow:none}' +
      '.hq-actor__chip[data-state="standby"]{opacity:.86}' +
      '.hq-actor__chip[data-state="candidate"]{border-style:dashed;border-color:rgba(200,166,255,.5);opacity:.8}' +
      '.hq-actor__chip[data-state="candidate"] .hq-actor__chipdot{background:transparent;border:1px dashed #c8a6ff;box-shadow:none}' +
      '.hq-actor__chip[data-state="assigned"] .hq-actor__chipdot{background:transparent;border:1px dashed #8fb6f0;box-shadow:none}' +
      '.hq-actor__chip[data-state="blocked"] .hq-actor__chipdot{background:#ff7d7d}' +
      '.hq-actor[data-v3="blocked"]{opacity:.85}' +
      '.hq-actor[data-v3="blocked"] .hq-actor__bob{animation:none !important}' +
      '.hq-actor[data-v3="candidate"]{opacity:.5;filter:grayscale(.55)}' +
      '.hq-actor[data-v3="candidate"] .hq-actor__img{filter:grayscale(1) opacity(.75)}' +
      '.hq-actor[data-v3="offline"]{opacity:.42}' +
      '.hq-actor[data-v3="walking"] .hq-actor__shadow{opacity:.5}' +
      '.hq-actor.is-v3-walk .hq-actor__bob{animation:hqStep .5s ease-in-out infinite}' +
      '@keyframes hqmWork{0%,100%{transform:translateY(0)}50%{transform:translateY(-1px)}}' +
      '.hq-actor[data-v3="working"] .hq-actor__bob,.hq-actor[data-v3="reviewing"] .hq-actor__bob{animation:hqmWork 1.5s ease-in-out infinite;transform-origin:50% 100%}' +
      '.hqm-motionbtn{font-weight:700}' +
      '.hqm-motionbtn[data-state="off"]{border-color:rgba(200,166,255,.55);color:#d9c7ff}' +
      /* offline·candidate 는 반투명 + 모션 0 (활동 중으로 오인되지 않게) */
      '.hq-actor[data-v3="offline"] .hq-actor__bob,.hq-actor[data-v3="candidate"] .hq-actor__bob{animation:none !important}' +
      '.hq-actor[data-v3="offline"] .hq-actor__pulse{display:none}' +
      /* 실제 업무 참조 배지 (task #id · MSG · 협업) */
      '.hq-actor__badge{position:absolute;left:0;bottom:calc(var(--sh) * (var(--h,.14) + var(--ldy,0)) + 16px);' +
      'transform:translateX(-50%);padding:0 4px;border-radius:6px;background:rgba(255,215,106,.92);color:#2b2200;' +
      'font-size:9px;font-weight:800;line-height:1.5;white-space:nowrap;pointer-events:none;z-index:4;' +
      'box-shadow:0 2px 6px rgba(0,0,0,.28)}' +
      '.hq-actor__badge[hidden]{display:none}' +
      /* 모션 일시정지 — 애니메이션만 끄고 정보는 유지한다 */
      'html.hqm-motion-off .hq-actor__bob,html.hqm-motion-off .hq-actor__pulse,html.hqm-motion-off .hq-role__img,' +
      'html.hqm-motion-off .hq-actor__shadow{animation:none !important}' +
      'html.hqm-motion-off .hq-actor__chip,html.hqm-motion-off .hq-actor__tag{transition:none !important}' +
      '@media(prefers-reduced-motion:reduce){.hq-actor[data-v3] .hq-actor__bob{animation:none !important}}';
    var st = document.createElement('style');
    st.id = 'hqm-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ─────────────────────── 공개 API ─────────────────────── */
  function setLayouts(layouts) {
    if (!layouts) return;
    S.layouts = layouts;
    var has = layouts['3f'] && layouts['2f'] && layouts['1f'];
    if (has && !S.ready) {
      S.ready = true;
      S.createdAt = now();
      loadFrames();
      injectStyle();
      S.motionOn = !prefersReduced();
      applyMotion(S.motionOn, prefersReduced() ? 'reduced' : 'auto');
      ensureMotionToggle();
      try {
        var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mq && mq.addEventListener) {
          mq.addEventListener('change', function (ev) { applyMotion(!ev.matches, ev.matches ? 'reduced' : 'auto'); });
        }
      } catch (e) { /* 구형 브라우저는 초기 판정만 */ }
      if (window.HQDB && HQDB.getMode() === 'office_api') {
        S.source = 'office_api';
        refreshSignals();
        setInterval(refreshSignals, 30000);
      }
      setInterval(tick, 7000);
    }
  }

  window.HQMotion = {
    VERSION: VERSION,
    STATES: ST,
    LABELS: LABEL,
    WORK_STATES: WORK_STATES,
    ready: function () { return !!S.ready; },
    setLayouts: setLayouts,
    ingest: ingest,
    onSync: onSync,
    refreshSignals: refreshSignals,
    allocate: allocate,
    plan: plan,
    chipOf: chipOf,
    poseOf: poseOf,
    describe: describe,
    route: route,
    pace: pace,
    walkPose: walkPose,
    seatedPose: seatedPose,
    poseCycle: poseCycleInfo,
    audit: audit,
    stats: stats,
    tick: tick,
    motionEnabled: function () { return S.motionOn; },
    motionReason: function () { return S.motionReason; },
    setMotionEnabled: function (on) { return applyMotion(on, 'user'); },
    /** 'free'(자유 이동) | 'work_only'(업무만) | 'paused'(움직임 정지) */
    setMotionMode: function (mode) {
      if (mode === 'paused') { applyMotion(false, 'user'); return 'paused'; }
      applyMotion(true, 'user');
      S.viewMode = mode === 'work_only' ? 'work_only' : 'free';
      S.autoWalk = S.viewMode === 'free';
      S.userAutoWalk = S.autoWalk;
      paintMotionToggle();
      return S.viewMode;
    },
    motionMode: function () { return S.motionOn ? S.viewMode : 'paused'; },
    toggleMotion: function () { return applyMotion(!S.motionOn, 'user'); },
    reducedMotionPreferred: prefersReduced,
    setAutoWalk: function (v) { S.userAutoWalk = !!v; S.autoWalk = !!v; },
    candidates: candidates,
    reservations: function () { return SeatReservation.list(); },
    conflicts: function () { return SeatReservation.conflicts(); },
    decisions: function () {
      var out = {};
      Object.keys(S.decisions || {}).forEach(function (id) { out[id] = describe(id); });
      return out;
    },
    source: function () { return { source: S.source, plans: S.plans, at: S.lastPlanAt, error: S.lastError, demo: !!S.demoSeedActive }; },
    /** 데모 시드 상태 — 로컬 데모 전용 시연 업무가 지금 붙어 있는가 */
    demo: function () {
      return {
        enabled: !!S.demoEnabled,
        active: !!S.demoSeedActive,
        live: liveSource(),
        mode: storeMode(),
        tasks: S.demoSeedActive ? DEMO_TASKS.map(function (t) { return t.id; }) : []
      };
    },
    setDemo: function (on) { S.demoEnabled = !!on; S.planSig = ''; return S.demoEnabled; },
    /* 테스트·검증용 (자동 산책을 끄고 한 번만 판단) */
    test: {
      reset: function () {
        S.decisions = {}; S.alloc = {}; S.plans = 0; S.planSig = ''; S.patrolAt = {};
        S.lastWalkAt = {};
        S.demoSeedActive = false; S.viewTasks = null;
        SeatReservation.reset();
        S.seatConflicts = 0;
      },
      demoSeed: function () { return DEMO_TASKS.map(function (t) { return { id: t.id, assignee: t.assignee, status: t.status }; }); },
      patrolAt: function () { return Object.keys(S.patrolAt || {}); },
      applyDemo: function () { applyDemoSeed(); return !!S.demoSeedActive; },
      setAutoWalk: function (v) { S.autoWalk = !!v; S.userAutoWalk = !!v; },
      walk: function (id) { return startWalk(String(id)); },
      routeIds: function (floorId, from, seatId) {
        var seat = seatOf(floorId, seatId);
        return seat ? routeIds(floorId, from, seat) : [];
      },
      decisionsRaw: function () { return S.decisions; },
      members: function () { return S.members; },
      planCount: function () { return S.plans; },
      /* 검증용: 아직 아트가 없는 프레임을 "있다"고 선언해 전환 구조를 시험한다(실제 아트 도착 시나리오) */
      setFrames: function (agent, frames) {
        FRAME_SET = FRAME_SET || {};
        FRAME_SET['__test__'] = 1;
        (frames || []).forEach(function (f) { FRAME_SET[agent + '/' + f] = 1; });
      }
    }
  };
})();
