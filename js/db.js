/*!
 * Pickle HQ · db.js  ── 저장소 어댑터
 * ---------------------------------------------------------------------------
 *  · local      : LocalStorage + BroadcastChannel (설정 없이 즉시 시연)
 *  · office_api : AWS 비서실 서버 REST (/api/state · /api/messages · /api/agents · /api/tasks)
 *  · supabase   : Supabase REST API (1.5초 폴링으로 실시간 동기화)
 *  · firebase   : Firebase Realtime Database REST (EventSource 스트리밍)
 *
 *  공통 인터페이스
 *    adapter.read()      -> Promise<doc|null>
 *    adapter.write(doc)  -> Promise<void>
 *    adapter.subscribe(cb) -> unsubscribe()
 *    adapter.test()      -> Promise<{ok, detail}>
 *
 *  문서(doc) 구조는 README.md 의 "데이터 모델" 참고.
 *  전체 문서를 한 행/한 경로에 저장하는 단순 프로토타입 방식이며,
 *  실제 운영에서는 레코드 단위 테이블(hq_messages, hq_tasks ...)로 분리 권장.
 *
 *  ── 보안 ──
 *  API 키는 소스에 하드코딩하지 않습니다. 브라우저 설정 모달에서 입력한 값이
 *  이 브라우저의 localStorage(pickle-hq:config:v1)에만 저장됩니다.
 *  키는 주소 해시(#office_key=...)로 공유하지 말고 설정 모달에서 입력하세요
 *  (해시 부트스트랩은 예전 링크 호환을 위해서만 남겨 둔다).
 * ---------------------------------------------------------------------------
 */
(function (global) {
  'use strict';

  var CONFIG_KEY = 'pickle-hq:config:v1';
  var STATE_KEY = 'pickle-hq:state:v1';
  var CHANNEL_NAME = 'pickle-hq';

  var DEFAULT_CONFIG = {
    mode: 'local',
    office: { baseUrl: '', key: '', pollMs: 5000 },
    supabase: { url: '', key: '', table: 'hq_state', rowId: 'main' },
    firebase: { url: '', path: 'hq' }
  };

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function nowIso() { return new Date().toISOString(); }
  /* V6.23: 연결 오류를 화면이 구분해 안내할 수 있도록 이유(kind)와 HTTP 상태를 함께 남긴다. */
  function connectionError(message, kind, status) {
    var e = new Error(message);
    e.status = status == null ? 0 : status;
    e.kind = kind || 'network';
    e.missingKey = kind === 'missing_key';
    return e;
  }
  function healthDetail(e) {
    if (!e) return '전체 상태 조회 실패 · 마지막 수신 기록';
    var s = Number(e.status) || 0;
    if (e.missingKey || e.kind === 'missing_key' || e.code === 'missing_api_key') return 'x-api-key가 비어 있습니다 — 설정에서 키를 다시 입력하세요.';
    if (s === 401) return 'x-api-key가 맞지 않습니다(401) — 설정에서 키를 다시 입력하세요.';
    if (s === 403) return '이 키에는 이 화면의 권한이 없습니다(403) — 역할 전용 키를 입력하세요.';
    if (s === 404) return '서버 경로를 찾지 못했습니다(404) — Base URL을 확인하세요.';
    if (s >= 500) return '서버 오류(HTTP ' + s + ') — 잠시 후 다시 시도하세요.';
    if (s === 0) return '서버에 연결할 수 없습니다 — 주소·HTTPS·네트워크를 확인하세요.';
    return '전체 상태 조회 실패 · 마지막 수신 기록';
  }
  function healthAction(e) {
    if (!e) return 'retry';
    var s = Number(e.status) || 0;
    if (e.missingKey || e.kind === 'missing_key' || e.code === 'missing_api_key' || s === 401 || s === 403) return 'rekey';
    return 'retry';
  }
  function trimSlash(u) { return String(u || '').trim().replace(/\/+$/, ''); }
  function merge(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i] || {};
      for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function readConfig() {
    try {
      var raw = global.localStorage.getItem(CONFIG_KEY);
      if (!raw) return clone(DEFAULT_CONFIG);
      var c = JSON.parse(raw) || {};
      return {
        mode: c.mode || 'local',
        office: merge(clone(DEFAULT_CONFIG.office), c.office),
        supabase: merge(clone(DEFAULT_CONFIG.supabase), c.supabase),
        firebase: merge(clone(DEFAULT_CONFIG.firebase), c.firebase)
      };
    } catch (e) {
      return clone(DEFAULT_CONFIG);
    }
  }
  function writeConfig(cfg) {
    try { global.localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch (e) { /* private mode */ }
  }

  /** 설정 모달을 거치지 않고 해시로 넘겨받은 접속 정보를 저장하고 주소창에서 지운다. */
  function bootstrapFromHash() {
    var raw = String(global.location.hash || '').replace(/^#/, '');
    if (!raw) return false;
    var params = {};
    raw.split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i < 0 ? kv : kv.slice(0, i);
      var v = i < 0 ? '' : kv.slice(i + 1);
      try { k = decodeURIComponent(k); v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { /* 원문 유지 */ }
      params[String(k).toLowerCase()] = v;
    });
    var url = params.api_url || params.base_url || params.office_url || '';
    var key = params.api_key || params.office_key || '';
    if (!url && !key) return false;
    var cur = readConfig();
    if (url) { cur.office.baseUrl = trimSlash(url); cur.mode = 'office_api'; }
    if (key) cur.office.key = key;
    writeConfig(cur);
    try {
      global.history.replaceState(null, '', global.location.pathname + global.location.search);
    } catch (e) {
      try { global.location.hash = ''; } catch (e2) {}
    }
    return true;
  }
  var bootstrappedFromHash = bootstrapFromHash();

  /* ══════════════════════════ LOCAL ══════════════════════════ */
  function LocalAdapter() {
    this.mode = 'local';
    this._channel = null;
  }
  LocalAdapter.prototype._ch = function () {
    if (this._channel) return this._channel;
    try {
      if ('BroadcastChannel' in global) this._channel = new global.BroadcastChannel(CHANNEL_NAME);
    } catch (e) { this._channel = null; }
    return this._channel;
  };
  LocalAdapter.prototype.test = function () {
    try {
      global.localStorage.setItem('pickle-hq:probe', '1');
      global.localStorage.removeItem('pickle-hq:probe');
      return Promise.resolve({ ok: true, detail: '브라우저 저장소(LocalStorage) 사용 가능' });
    } catch (e) {
      return Promise.resolve({ ok: false, detail: '브라우저 저장소를 사용할 수 없습니다 (시크릿 모드 등)' });
    }
  };
  LocalAdapter.prototype.read = function () {
    try {
      var raw = global.localStorage.getItem(STATE_KEY);
      return Promise.resolve(raw ? JSON.parse(raw) : null);
    } catch (e) {
      return Promise.resolve(null);
    }
  };
  LocalAdapter.prototype.write = function (doc) {
    try { global.localStorage.setItem(STATE_KEY, JSON.stringify(doc)); } catch (e) { /* ignore quota */ }
    var ch = this._ch();
    if (ch) { try { ch.postMessage({ type: 'state', doc: doc }); } catch (e) {} }
    return Promise.resolve();
  };
  LocalAdapter.prototype.subscribe = function (cb) {
    var self = this;
    var offs = [];

    function onStorage(e) {
      if (e.key !== STATE_KEY || !e.newValue) return;
      try { cb(JSON.parse(e.newValue)); } catch (err) {}
    }
    global.addEventListener('storage', onStorage);
    offs.push(function () { global.removeEventListener('storage', onStorage); });

    var ch = self._ch();
    if (ch) {
      var onMsg = function (e) {
        if (e && e.data && e.data.type === 'state' && e.data.doc) cb(e.data.doc);
      };
      ch.addEventListener('message', onMsg);
      offs.push(function () { ch.removeEventListener('message', onMsg); });
    }
    return function () { offs.forEach(function (f) { try { f(); } catch (e) {} }); };
  };

  /* ══════════════════════════ AWS 비서실 서버 (office_api) ══════════════════════════ */
  /*
   *  서버 스펙(지훈 님 제공)
   *    GET   {baseUrl}/api/state            -> { agents, messages, tasks }
   *    GET   {baseUrl}/api/messages?since=<last_id>&limit=100
   *    POST  {baseUrl}/api/messages         { sender, text, room, mentions }
   *    PATCH {baseUrl}/api/agents/{id}      { room, status, task_summary }
   *    POST  {baseUrl}/api/tasks            { title, assignee, status, priority }
   *    PATCH {baseUrl}/api/tasks/{id}       { status, ... }
   *  헤더: x-api-key, Content-Type: application/json
   *
   *  UI 문서(members/messages/tasks) <-> 서버 필드 변환은 아래 별칭표에서 처리한다.
   *  room/status 값이 한국어("전략회의실", "업무 중")여도 받아들이고, 서버로 되돌려 보낼 때는
   *  서버에서 처음 본 표기를 그대로 재사용한다(어휘 왕복 보존).
   */

  function officeKey(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/[\s_\-·./]/g, '');
  }
  function aliasIndex(pairs) {
    var idx = {};
    pairs.forEach(function (pair) {
      pair[1].forEach(function (alias) { idx[officeKey(alias)] = pair[0]; });
    });
    return idx;
  }

  var OFFICE_PROFILE = {
    jihun:          { handle: 'DAILY-JH',    initials: 'JH', color: 'gold' },
    pickle1:        { handle: '@kimjihun13', initials: 'P1', color: 'mint' },
    pickle2:        { handle: '@jihun9',     initials: 'P2', color: 'blue' },
    claude:         { handle: 'Anthropic',   initials: 'CA', color: 'coral' },
    gpt:            { handle: 'OpenAI',      initials: 'GA', color: 'slate' }
  };
  /* V4.17: 옛 가짜 직원 8명 목록은 제거 — 편제 단일 출처(assets/org/roster.json)로 대체했다.
     화면에 서는 13명은 서버 계정 7 + 편제의 캐릭터 역할 6 이다. 명부에 없는 사람을 지어내지 않는다. */
  var OFFICE_COLOR_CYCLE = ['lilac', 'mint', 'blue', 'gold', 'coral', 'slate'];

  var OFFICE_ROOM_ALIAS = aliasIndex([
    ['ceo',      ['ceo', 'ceo office', 'ceooffice', 'office', '대표이사', '대표이사 임원실', '임원실', '사장실', '대표실']],
    ['strategy', ['strategy', 'strategy room', 'meeting', 'meeting room', '회의', '전략', '전략회의실', '대회의실', '회의실']],
    ['ops',      ['ops', 'operation', 'operations', 'operations desk', 'ai 비서실', '비서실', '오퍼레이션', '운영', '운영실']],
    ['rnd',      ['rnd', 'r&d', 'r&dlab', 'rndlab', 'lab', '리서치·개발실', '리서치개발실', '개발실', '연구소', '랩']],
    ['lounge',   ['lounge', '휴식', '휴게', '라운지', '임원 라운지', '카페', 'cafe', '휴게실', 'break room']]
  ]);

  var OFFICE_STATUS_ALIAS = aliasIndex([
    ['online',  ['online', 'active', 'available', 'on', 'ok', '온라인', '출근', '접속', '정상']],
    ['busy',     ['busy', 'working', 'work', 'in_progress', 'inprogress', 'progress', '업무 중', '업무중', '작업 중', '작업중', '바쁨', '진행 중', '진행중']],
    ['approval', ['approval', 'approve', '승인 대기', '승인대기', '결재 대기', '결재대기', '승인요청']],
    ['meeting',  ['meeting', 'in_meeting', 'inmeeting', 'conference', '회의 중', '회의중', '회의']],
    ['idle',    ['idle', 'break', 'rest', 'coffee', 'lunch', '휴식', '휴식 중', '휴식중', '쉬는 중', '쉬는중', '점심']],
    ['away',    ['away', 'out', 'absent', '자리 비움', '자리비움', '외출', '부재 중', '부재중']],
    ['waiting', ['waiting', 'pending', 'ready', '합류 대기', '합류대기', '대기', '대기 중', '대기중']],
    ['offline', ['offline', 'off', 'inactive', 'ended', '오프라인', '종료', '비활성', '퇴근']]
  ]);

  var OFFICE_TASK_ALIAS = aliasIndex([
    ['todo',  ['todo', 'to do', 'pending', 'backlog', 'new', 'open', '할 일', '할일', '대기', '예정']],
    ['doing', ['doing', 'in_progress', 'inprogress', 'progress', 'working', 'active', '진행 중', '진행중', '진행', '작업 중', '작업중']],
    ['done',  ['done', 'complete', 'completed', 'finished', 'closed', '완료', '끝', '종료']]
  ]);

  var OFFICE_MEMBER_ALIAS = aliasIndex([
    ['jihun',   ['jihun', '지훈', '김지훈', '대표', '대표이사', 'ceo']],
    ['pickle1', ['pickle1', 'pickle 1', '피클1', '피클 1', '아리']],
    ['pickle2', ['pickle2', 'pickle 2', '피클2', '피클 2', '피클']],
    ['claude',  ['claude', '클로드', '클로', 'claude.ai']],
    ['gpt',     ['gpt', '지피티', '이음', 'chatgpt', 'openai']]
  ]);

  /* 서버가 한국어 어휘를 쓰는 경우, 아직 보지 못한 값도 같은 어휘로 돌려보낸다. */
  var OFFICE_KO = {
    room: { ceo: '대표이사 임원실', strategy: '전략회의실', ops: 'AI 비서실', rnd: 'R&D LAB', lounge: '임원 라운지' },
    status: { online: '온라인', busy: '업무 중', meeting: '회의 중', idle: '휴식 중', away: '자리 비움', waiting: '대기 중', offline: '오프라인' },
    task: { todo: '할 일', doing: '진행 중', done: '완료' }
  };
  function hasKo(v) { return /[\u3131-\uD79D]/.test(String(v || '')); }

  function officeInitials(name, id) {
    var s = String(name || id || '?').trim();
    if (/^[A-Za-z]/.test(s)) return s.replace(/\s+/g, '').slice(0, 2).toUpperCase();
    return s.slice(0, 1) || '?';
  }

  function OfficeApiAdapter(cfg) {
    this.mode = 'office_api';
    this.cfg = cfg || {};
    this.base = trimSlash(this.cfg.baseUrl || this.cfg.url || '');
    this.pollMs = Math.min(30000, Math.max(1000, Number(this.cfg.pollMs) || 2000));
    this._timer = null;
    this._busy = false;
    this._stopped = false;
    this._seq = 0;
    this._rev = 0;
    this._cb = null;
    this._lastSig = '';this._fullAt=0;this._failureCount=0;this._health=null;
    this._lastRemote = null;   // 마지막 서버 스냅샷(UI 문서 형태)
    this._lastMsgId = null;
    this._rawRoom = {};        // uiRoom -> 서버 표기
    this._rawStatus = {};      // uiStatus -> 서버 표기
    this._rawTaskStatus = {};  // uiTaskStatus -> 서버 표기
    this._taskDialect=null;this._taskEpoch=0;
    this._memberIdOf = null;
    this._sentMsg = {};        // 한 번 보낸 메시지 id (중복 POST 방지)
    this._sentTask = {};
    this._sentOps = {};
    this._chain = null;
    this._refreshTimer = null;
    this._connectAt = Date.now();
    this._ko = false;          // 서버가 한국어 어휘를 쓰는지(학습된 표기 기준)
  }

  OfficeApiAdapter.prototype._headers = function (withBody) {
    var h = { 'Accept': 'application/json' };
    if (this.cfg.key) h['x-api-key'] = this.cfg.key;
    if (withBody) h['Content-Type'] = 'application/json';
    return h;
  };

  OfficeApiAdapter.prototype._request = function (method, path, body) {
    /* V6.23 B1: 키가 비어 있으면 서버를 두드리지 않고 바로 이유를 돌려준다(조용한 실패 방지). */
    if (!this.cfg.key) {
      var missing = connectionError('x-api-key가 비어 있습니다.', 'missing_key', 0);
      missing.code = 'missing_api_key';
      return Promise.reject(missing);
    }
    var opt = { method: method, headers: this._headers(!!body) };
    if (body !== undefined && body !== null) opt.body = JSON.stringify(body);
    /* 모바일에서 네트워크가 바뀌거나 앱이 잠깐 백그라운드로 가면 fetch 가 끝나지 않을 수 있다.
       그러면 _busy 가 풀리지 않아 폴링이 멈추고 '서버 상태 미확인'이 계속 뜬다 → 시간 제한을 둔다. */
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? global.setTimeout(function () { ctl.abort(); }, method === 'GET' ? 12000 : 20000) : null;
    if (ctl) opt.signal = ctl.signal;
    return fetch(this.base + path, opt).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        if (t) { try { data = JSON.parse(t); } catch (e) { data = t; } }
        if (!res.ok) {
          var msg = '';
          if (data && typeof data === 'object') msg = data.error || data.message || data.detail || '';
          else if (typeof data === 'string') msg = data;
          var err = new Error('AWS API ' + method + ' ' + path + ' 실패 (' + res.status + ')' +
            (msg ? ' · ' + String(msg).replace(/\s+/g, ' ').slice(0, 140) : ''));
          err.status = res.status;
          err.code = (data && typeof data === 'object' && data.error) ? String(data.error) : '';
          err.body = (data && typeof data === 'object') ? data : null;
          throw err;
        }
        return data;
      });
    }).finally(function () { if (timer) global.clearTimeout(timer); });
  };

  OfficeApiAdapter.prototype.test = function () {
    if (!this.base) return Promise.resolve({ ok: false, detail: 'Base URL을 입력해 주세요.' });
    var self=this;
    return this._request('GET', '/api/state').then(function (data) {
      if (!data || typeof data !== 'object') return { ok: false, detail: '응답이 JSON이 아닙니다 — Base URL을 확인하세요.' };
      var a = Array.isArray(data.agents) ? data.agents.length : 0;
      var m = Array.isArray(data.messages) ? data.messages.length : 0;
      var t = Array.isArray(data.tasks) ? data.tasks.length : 0;
      if (!Array.isArray(data.agents) || !Array.isArray(data.messages) || !Array.isArray(data.tasks)) {
        return { ok: false, detail: '응답에 agents·messages·tasks 가 없습니다 — 서버 버전/경로를 확인하세요.' };
      }
      var detail='비서실 서버 응답 확인 · 에이전트 '+a+' · 메시지 '+m+' · 업무 '+t;
      return self._resolveIdentity().then(function(identity){return {ok:true,readOnly:!identity.canWrite,detail:detail+(identity.canWrite?' · 역할 인증 확인 (실제 쓰기 미시험)':' · 읽기 전용 · 역할 키 필요')};}).catch(function(){return {ok:true,identityUnknown:true,detail:detail+' · 계정 권한 미확인 · 쓰기 가능 여부 미검증'};});
    }).catch(function (e) {
      if (e && (e.missingKey || e.kind === 'missing_key' || e.code === 'missing_api_key')) return { ok: false, action: 'rekey', detail: 'x-api-key가 비어 있습니다 — 서버에서 발급한 키를 입력해 주세요.' };
      if (e && e.status === 401) return { ok: false, action: 'rekey', detail: '인증 실패(401) — 키가 맞지 않습니다. 키 종류(역할 전용 키 / 공용키)와 앞뒤 공백을 확인하고 다시 입력하세요. 공용키는 읽기 전용이라 whoami·쓰기가 401 이고, 쓰기(채팅·결재·업무 변경)는 역할 키(JHQ_KEY_*)로만 됩니다.' };
      if (e && e.status === 403) return { ok: false, action: 'rekey', detail: '접근 거부(403) — 이 키에는 요청한 작업 권한이 없습니다. 역할 전용 키로 연결하거나 서버 CORS 허용 헤더를 확인하세요.' };
      if (e && e.status === 404) return { ok: false, action: 'retry', detail: '경로 없음(404) — Base URL 뒤에 /api 가 붙는지 확인하세요.' };
      if (e && e.status >= 500) return { ok: false, action: 'retry', detail: '서버 오류(HTTP ' + e.status + ') — 서버가 잠시 응답하지 못했습니다. 잠시 후 다시 시도하세요.' };
      var msg = e && e.message ? e.message : String(e);
      if (/Failed to fetch|NetworkError|Load failed|네트워크/i.test(msg)) {
        msg = '서버에 연결할 수 없습니다 — 주소·HTTPS·CORS(Access-Control-Allow-Headers: x-api-key)를 확인하세요.';
      }
      return { ok: false, detail: msg };
    });
  };

  /* ── 서버 → UI 문서 ───────────────────────────────────────── */
  OfficeApiAdapter.prototype._roomId = function (raw, id) {
    var k = officeKey(raw);
    var hit = OFFICE_ROOM_ALIAS[k];
    if (hit) {
      this._rawRoom[hit] = String(raw).trim() || hit;
      if (hasKo(raw)) this._ko = true;
      return hit;
    }
    if (!k) return 'ops';
    // 모르는 구역: UI 기본 구역으로 두되, 그 에이전트의 표기는 보존
    if (id) this._rawRoom[id] = String(raw).trim();
    return 'ops';
  };
  OfficeApiAdapter.prototype._toRawRoom = function (uiRoom) {
    if (this._rawRoom[uiRoom]) return this._rawRoom[uiRoom];
    return this._ko ? (OFFICE_KO.room[uiRoom] || uiRoom) : uiRoom;
  };
  OfficeApiAdapter.prototype._statusId = function (raw) {
    var k = officeKey(raw);
    if (!k) return 'offline';
    var hit = OFFICE_STATUS_ALIAS[k];
    if (hit) {
      this._rawStatus[hit] = String(raw).trim() || hit;
      if (hasKo(raw)) this._ko = true;
      return hit;
    }
    return 'offline';
  };
  OfficeApiAdapter.prototype._toRawStatus = function (uiStatus) {
    if (this._rawStatus[uiStatus]) return this._rawStatus[uiStatus];
    return this._ko ? (OFFICE_KO.status[uiStatus] || uiStatus) : uiStatus;
  };
  OfficeApiAdapter.prototype._taskStatusId = function (raw) {
    var hit = OFFICE_TASK_ALIAS[officeKey(raw)];
    if (hit) {
      this._rawTaskStatus[hit] = String(raw).trim() || hit;
      if(this._taskDialect==null)this._taskDialect=hasKo(raw)?'ko':'en';
      return hit;
    }
    return 'todo';
  };
  OfficeApiAdapter.prototype._toRawTaskStatus = function (uiStatus) {
    if (this._rawTaskStatus[uiStatus]) return this._rawTaskStatus[uiStatus];
    return this._taskDialect==='ko' ? (OFFICE_KO.task[uiStatus] || uiStatus) : uiStatus;
  };

  OfficeApiAdapter.prototype._toMessage = function (m) {
    var sender = m.sender;
    var authorId = sender == null ? 'system' : String(sender).trim();
    if (authorId !== 'system' && this._memberIdOf) authorId = this._memberIdOf(authorId) || 'system';
    var at = m.created_at || m.createdAt || m.at || nowIso();
    return {
      id: m.id == null ? ('srv_' + String(at)) : String(m.id),
      authorId: authorId,
      text: String(m.text == null ? '' : m.text),
      at: at,
      room: m.room ? String(m.room) : '',
      mentions: Array.isArray(m.mentions) ? m.mentions : []
    };
  };

  OfficeApiAdapter.prototype._docFromState = function (data) {
    var self = this;
    if(!data||!Array.isArray(data.agents)||!Array.isArray(data.messages)||!Array.isArray(data.tasks))throw new Error('서버 업무 데이터 형식 미확인');
    var agents = data.agents;
    var messages = Array.isArray(data.messages) ? data.messages : [];
    var tasks = Array.isArray(data.tasks) ? data.tasks : [];

    var byId = {}, byName = {};
    agents.forEach(function (a) {
      var id = String(a && a.id != null ? a.id : '');
      if (!id) return;
      byId[id] = a;
      if (a.name) byName[officeKey(a.name)] = id;
    });

    this._memberIdOf = function (value) {
      var s = String(value == null ? '' : value).trim();
      if (!s) return '';
      if (byId[s]) return s;
      var lc = s.toLowerCase();
      if (byId[lc]) return lc;
      var k = officeKey(s);
      if (byName[k]) return byName[k];
      if (OFFICE_MEMBER_ALIAS[k]) return OFFICE_MEMBER_ALIAS[k];
      return s;
    };

    var serverIds = {};
    var members = agents.map(function (a, i) {
      var id = String(a.id);
      serverIds[id] = true;
      var prof = OFFICE_PROFILE[id] || {};
      var name = String(a.name || id);
      return {
        id: id,
        name: name,
        role: String(a.role || ''),
        handle: String(a.handle || prof.handle || ''),
        initials: prof.initials || officeInitials(name, id),
        color: prof.color || OFFICE_COLOR_CYCLE[i % OFFICE_COLOR_CYCLE.length],
        room: self._roomId(a.room, id),
        status: self._statusId(a.status),
        task: String(a.task_summary == null ? (a.task == null ? '' : a.task) : a.task_summary),
        updatedAt: a.updated_at || a.updatedAt || nowIso()
      };
    });
    this._serverAgents = serverIds;

    var msgs = messages.map(function (m) { return self._toMessage(m || {}); })
      .sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });

    var tks = tasks.map(function (t, i) {
      var id = t.id == null ? ('srvtask_' + i) : String(t.id);
      return {
        id: id,
        title: String(t.title || '업무'),
        status: self._taskStatusId(t.status),
        assigneeId: self._memberIdOf(t.assignee || t.assigneeId || '') || '',
        priority: t.priority == null ? '' : String(t.priority),
        note:String(t.note||t.description||''),url:String(t.url||t.source_url||''),
        createdAt: t.created_at || t.createdAt || t.updated_at || nowIso(),
        updatedAt: t.updated_at || t.updatedAt || nowIso()
      };
    });

    this._rev += 1;
    return {
      v: 1,
      rev: this._rev,
      updatedAt: nowIso(),
      members: members,
      quotas: data.quotas || {},
      messages: msgs,
      tasks: tks,
      activity: []
    };
  };

  OfficeApiAdapter.prototype._rememberMsgWatermark = function (doc) {
    var last = (doc.messages || [])[doc.messages.length - 1];
    if (last && last.id) this._lastMsgId = last.id;
  };

  OfficeApiAdapter.prototype.read = function () {
    var self = this;
    return this._request('GET', '/api/state').then(function (data) {
      var doc = self._docFromState(data || {});
      self._lastRemote = clone(doc);
      self._rememberMsgWatermark(doc);
      self._connectAt = self._connectAt || Date.now();
      self._markFull();return doc;
    });
  };

  /* ── UI 문서 → 서버 요청 ──────────────────────────────────── */
  OfficeApiAdapter.prototype._mentionIds = function (text) {
    var t = String(text || '');
    var out = [];
    if (/@\s*(아리|피클\s?1|pickle\s?1)(?![A-Za-z0-9_])/i.test(t)) out.push('pickle1');
    if (/@\s*(피클\s?2|피클(?!\s?[12])|pickle\s?2)(?![A-Za-z0-9_])/i.test(t)) out.push('pickle2');
    if (/@\s*(클로드|클로|claude)(?![A-Za-z0-9_])/i.test(t)) out.push('claude');
    if (/@\s*(gpt|지피티|이음)(?![A-Za-z0-9_])/i.test(t)) out.push('gpt');
    if (/@\s*(김지훈|지훈|대표|jihun)(?![A-Za-z0-9_])/i.test(t)) out.push('jihun');
    if (/@\s*(노션|노티|notion)(?![A-Za-z0-9_])/i.test(t)) out.push('notion');
    if (/@\s*(제미나이|제미니|제미|gemini)(?![A-Za-z0-9_])/i.test(t)) out.push('gemini');
    if (/@\s*(전체|all|everyone)(?![A-Za-z0-9_])/i.test(t)) {if(/^\[개인 업무\]/.test(t)){out.push('gpt','gemini','pickle1','pickle2','notion','claude');}else out.push('all');}
    return Array.from(new Set(/^\[개인 업무\]/.test(t)?out.filter(function(x){return ['gpt','gemini','pickle1','pickle2','notion','claude'].includes(x);}):out));
  };

  // Role identity is verified by the server, never inferred from the selected avatar.
  OfficeApiAdapter.prototype._resolveIdentity = function () {
    var self = this;
    if (self._identity) return Promise.resolve(self._identity);
    if (self._identityPromise) return self._identityPromise;
    self._identityPromise = self._request('GET', '/api/whoami').then(function (d) {
      if (!d || !['owner','agent','legacy'].includes(d.role) || (d.role !== 'legacy' && typeof d.actor !== 'string'))
        throw new Error('계정 인증 응답을 확인할 수 없습니다.');
      self._identity = { actor: typeof d.actor==='string'?d.actor:'', role: d.role, canWrite: d.role !== 'legacy' && d.can_write !== false };
      return self._identity;
    }).catch(function (e) {
      if (e.status !== 401) throw e;
      // v3 서버는 whoami 에서 공용키를 401 {error:'legacy_shared_key', role:'legacy'} 로 돌려준다.
      // 그 응답을 보고 읽기 전용(legacy) 신원으로 바로 확정한다(화면이 정상 로그인처럼 보이지 않게).
      if (e.code === 'legacy_shared_key' || (e.body && e.body.role === 'legacy')) {
        self._identity = { actor: '', role: 'legacy', canWrite: false };
        return self._identity;
      }
      // 구 서버 호환 — 예전 공용키는 whoami 401 뒤 /api/state 읽기만 성공한다.
      return self._request('GET', '/api/state').then(function () {
        self._identity = { actor: '', role: 'legacy', canWrite: false };
        return self._identity;
      });
    }).finally(function () { self._identityPromise = null; });
    return self._identityPromise;
  };

  OfficeApiAdapter.prototype.sendMessage = function (selected, text, room) {
    var self = this;
    return self._resolveIdentity().then(function (identity) {
      if (!identity.canWrite) throw new Error('읽기 전용 계정입니다. 쓰기 권한이 있는 역할 키로 연결하세요.');
      var sender = identity.actor;
      if (!sender || !self._serverAgents || !self._serverAgents[sender])
        throw new Error('서버 직원 명부에 등록된 발신자를 확인할 수 없습니다.');
      if (identity.role === 'agent' && room !== 'lounge')
        throw new Error('AI 직원 계정은 공동 라운지에서만 채팅할 수 있습니다.');
      var payload={sender:sender,text:text,room:room,mentions:self._mentionIds(text)};
      if(payload.mentions.length && (!global.HQMessageReadback || typeof global.HQMessageReadback.verify!=='function'))
        throw new Error('수신자 검증 모듈을 불러오지 못했습니다. 페이지를 새로고침하세요.');
      return self._request('POST','/api/messages',payload).then(function(raw){
        if(!payload.mentions.length)return raw;
        return global.HQMessageReadback.verify(payload,raw,function(mid){
          return self._request('GET','/api/messages?since='+encodeURIComponent(String(mid-1))+'&limit=1');
        });
      }).catch(function(e){
        self._refreshSoon();
        if(e&&e.status>=400&&e.status<500)throw e;
        throw new Error(String(e&&e.message||'메시지 전송 결과 미확인')+' · 중복 방지를 위해 대화 기록을 확인하세요.');
      });
    }).then(function (raw) {
      if (!raw || raw.id == null) throw new Error('서버가 메시지 ID를 반환하지 않았습니다. 재전송 전 대화를 확인하세요.');
      var msg = self._toMessage(raw);
      if (self._lastRemote && !self._lastRemote.messages.some(function(m){return String(m.id)===String(msg.id);}))
        self._lastRemote.messages.push(msg);
      self._refreshSoon();
      return msg;
    });
  };

  // Explicit task mutation: no optimistic IDs or whole-document diff.
  OfficeApiAdapter.prototype.mutateTask = function(id,data){
    var self=this,requested=data.status||'todo';
    return self._resolveIdentity().then(function(identity){
      if(!identity.canWrite)throw Error('읽기 전용 계정입니다.');
      if(!id&&(!data.assigneeId||!self._serverAgents||!self._serverAgents[data.assigneeId]||data.assigneeId==='claude'))throw Error('현재 운영 명부의 배정 가능 담당자를 선택하세요.');
      return self._request(id?'PATCH':'POST',id?'/api/tasks/'+encodeURIComponent(id):'/api/tasks',id?{status:self._toRawTaskStatus(requested)}:self._toBackendTask(data));
    }).then(function(raw){
      raw=raw&&(raw.task||raw);
      if(!raw||raw.id==null||(id&&String(raw.id)!==String(id)))throw Error('서버 업무 ID 확인 실패. 재시도 전 작업실을 확인하세요.');
      var taskId=String(raw.id);
      // A PATCH response alone is not proof that /api/state persisted the change.
      self._taskEpoch=(self._taskEpoch||0)+1;
      return self._request('GET','/api/state').then(function(snapshot){
        var list=snapshot&&snapshot.tasks;
        if(!Array.isArray(list))throw Error('업무 저장 결과 재조회 실패');
        var confirmed=list.find(function(t){return t&&String(t.id)===taskId;});
        if(!confirmed||OFFICE_TASK_ALIAS[officeKey(confirmed.status)]!==requested)throw Error('서버 업무 상태가 저장되지 않았습니다. 재시도 전 작업실을 확인하세요.');
        var task={id:taskId,title:String(confirmed.title||raw.title||data.title||'업무'),status:self._taskStatusId(confirmed.status),assigneeId:self._memberIdOf?self._memberIdOf(confirmed.assignee||confirmed.assigneeId||''):String(confirmed.assignee||confirmed.assigneeId||''),priority:String(confirmed.priority||''),createdAt:confirmed.created_at||confirmed.createdAt||nowIso(),updatedAt:confirmed.updated_at||confirmed.updatedAt||nowIso()};
        self._taskEpoch++;
        if(self._lastRemote)self._lastRemote.tasks=(self._lastRemote.tasks||[]).filter(function(t){return String(t.id)!==task.id;}).concat([task]);
        self._refreshSoon();return task;
      });
    }).catch(function(e){self._refreshSoon();throw e;});
  };

  OfficeApiAdapter.prototype._toBackendMessage = function (m, doc) {
    var member = (doc.members || []).filter(function (x) { return x.id === m.authorId; })[0];
    return {
      sender: String(m.authorId || 'system'),
      text: String(m.text || ''),
      room: this._toRawRoom(m.room || 'lounge'),
      mentions: this._mentionIds(m.text)
    };
  };

  OfficeApiAdapter.prototype._toBackendTask = function (t) {
    var body = {
      title: String(t.title || ''),
      assignee: String(t.assigneeId || ''),
      status: this._toRawTaskStatus(t.status || 'todo')
    };
    if (t.priority) body.priority = t.priority;
    return body;
  };

  OfficeApiAdapter.prototype._diff = function (base, doc) {
    var self = this;
    var ops = [];
    var baseMsg = {}, baseMem = {}, baseTask = {};
    (base.messages || []).forEach(function (m) { baseMsg[String(m.id)] = m; });
    (base.members || []).forEach(function (m) { baseMem[String(m.id)] = m; });
    (base.tasks || []).forEach(function (t) { baseTask[String(t.id)] = t; });

    /* 1) 새 메시지 */
    (doc.messages || []).forEach(function (m) {
      var key = String(m.id);
      if (baseMsg[key] || self._sentMsg[key]) return;
      if (!m.text) return;
      // 시스템 안내문과 접속 이전에 만들어진 로컬 시드/데모 메시지는 서버로 보내지 않는다.
      if (!m.authorId || m.authorId === 'system') return;
      var at = Date.parse(m.at || '') || 0;
      if (at && at < self._connectAt - 120000) return;
      self._sentMsg[key] = true;
      ops.push({ kind: 'message', data: self._toBackendMessage(m, doc) });
    });

    /* 2) 에이전트 상태(구역·상태·업무 요약) — 서버에 있는 에이전트만 PATCH */
    (doc.members || []).forEach(function (m) {
      var b = baseMem[String(m.id)];
      if (!b) return;                      // 멤버 추가는 서버 API 미지원 → 로컬에만 반영
      var patch = {};
      if (String(m.room) !== String(b.room)) patch.room = self._toRawRoom(m.room);
      if (String(m.status) !== String(b.status)) patch.status = self._toRawStatus(m.status);
      if (String(m.task || '') !== String(b.task || '')) patch.task_summary = String(m.task || '');
      if (Object.keys(patch).length) ops.push({ kind: 'agent_patch', id: String(m.id), data: patch });
    });

    /* 3) 업무 */
    (doc.tasks || []).forEach(function (t) {
      var key = String(t.id);
      var b = baseTask[key];
      if (!b) {
        if (self._sentTask[key]) return;
        self._sentTask[key] = true;
        ops.push({ kind: 'task_create', data: self._toBackendTask(t) });
        return;
      }
      var patch = {};
      if (String(t.status) !== String(b.status)) patch.status = self._toRawTaskStatus(t.status);
      if (String(t.title || '') !== String(b.title || '')) patch.title = String(t.title || '');
      if (String(t.assigneeId || '') !== String(b.assigneeId || '')) patch.assignee = String(t.assigneeId || '');
      if (Object.keys(patch).length) ops.push({ kind: 'task_patch', id: key, data: patch });
    });

    /* 4) 같은 요청의 즉시 재전송(폴링 되감김) 방지 */
    var out = [];
    var now = Date.now();
    Object.keys(self._sentOps).forEach(function (sig) {
      if (now - self._sentOps[sig] > 8000) delete self._sentOps[sig];
    });
    ops.forEach(function (op) {
      var sig = op.kind + ':' + (op.id || '') + ':' + JSON.stringify(op.data || {});
      if (self._sentOps[sig]) return;
      self._sentOps[sig] = now;
      out.push(op);
    });
    return out;
  };

  OfficeApiAdapter.prototype._runOp = function (op) {
    if (op.kind === 'message') return this._request('POST', '/api/messages', op.data);
    if (op.kind === 'agent_patch') {
      if (this._serverAgents && !this._serverAgents[op.id]) return Promise.resolve();
      return this._request('PATCH', '/api/agents/' + encodeURIComponent(op.id), op.data);
    }
    if (op.kind === 'task_create') return this._request('POST', '/api/tasks', op.data);
    if (op.kind === 'task_patch') return this._request('PATCH', '/api/tasks/' + encodeURIComponent(op.id), op.data);
    return Promise.resolve(null);
  };

  OfficeApiAdapter.prototype._runOps = function (ops) {
    var self = this;
    var run = (this._chain || Promise.resolve()).then(function () {
      return ops.reduce(function (p, op) {
        return p.then(function () { return self._runOp(op); });
      }, Promise.resolve(null));
    });
    this._chain = run.catch(function () { /* 다음 요청이 이전 실패에 막히지 않도록 */ });
    return run.then(function () { self._refreshSoon(); });
  };

  /** 서버가 반영한 결과를 곧바로 다시 읽어 UI와 스냅샷을 맞춘다. */
  OfficeApiAdapter.prototype._refreshSoon = function () {
    var self = this;
    if (this._refreshTimer || this._stopped) return;
    this._refreshTimer = global.setTimeout(function () {
      self._refreshTimer = null;
      self._poll(true);
    }, 450);
  };

  OfficeApiAdapter.prototype.write = function (docIn) {
    var base = this._lastRemote;
    if (!base || !docIn) return Promise.resolve();
    var ops = this._diff(base, clone(docIn));
    if (!ops.length) return Promise.resolve();
    return this._runOps(ops);
  };

  /* ── 폴링 ──────────────────────────────────────────────────── */
  OfficeApiAdapter.prototype._sig = function (doc) {
    return JSON.stringify({
      quotas: doc.quotas,
      m: (doc.members || []).map(function (x) { return [x.id,x.name,x.room,x.status,x.task,x.role,x.scenePlaceholder]; }),
      ms: (doc.messages || []).map(function (x) { return [x.id,x.text,x.authorId,x.room,x.at,x.mentions]; }),
      t: (doc.tasks || []).map(function (x) { return [x.id,x.title,x.status,x.assigneeId,x.priority,x.note,x.url,x.updatedAt]; })
    });
  };

  OfficeApiAdapter.prototype._fetchMessages = function () {
    var self = this;
    if (!this._lastMsgId || !this._lastRemote) return Promise.resolve(null);
    var q = '/api/messages?since=' + encodeURIComponent(this._lastMsgId) + '&limit=100';
    return this._request('GET', q).then(function (data) {
      var list = Array.isArray(data) ? data : (data && (data.messages || data.data || data.items)) || [];
      if (!list.length) return null;
      var doc = clone(self._lastRemote);
      var known = {};
      (doc.messages || []).forEach(function (m) { known[String(m.id)] = true; });
      var added = 0;
      list.forEach(function (raw) {
        var msg = self._toMessage(raw || {});
        if (known[String(msg.id)]) return;
        known[String(msg.id)] = true;
        doc.messages.push(msg);
        added += 1;
      });
      if (!added) return null;
      doc.messages.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
      doc.rev = (doc.rev || 0) + 1;
      doc.updatedAt = nowIso();
      self._lastRemote = clone(doc);
      self._rememberMsgWatermark(doc);
      return doc;
    });
  };

  OfficeApiAdapter.prototype._fetchFull = function () {
    var self=this,epoch=this._taskEpoch||0;
    return this._request('GET','/api/state').then(function(data){
      if(epoch!==(self._taskEpoch||0))return null;
      var doc=self._docFromState(data||{});
      self._lastRemote = clone(doc);
      self._rememberMsgWatermark(doc);
      return doc;
    });
  };

  OfficeApiAdapter.prototype._markFull=function(){this._fullAt=Date.now();this._failureCount=0;if(this._health&&!this._stopped)this._health(true,this._fullAt);};
  OfficeApiAdapter.prototype._markFailure=function(e){this._failureCount++;if(e&&[401,403].includes(e.status))this._identity=null;if(this._health&&!this._stopped)this._health(false,this._fullAt,e);};

  /* 폴링 타이머는 켜고 끌 수 있게 분리한다(비활성 탭에서 일시중지). */
  OfficeApiAdapter.prototype._startTimer = function () {
    var self = this;
    this._stopTimer();
    this._timer = global.setInterval(function () { self._poll(false); }, this.pollMs);
  };
  OfficeApiAdapter.prototype._stopTimer = function () {
    if (this._timer) { global.clearInterval(this._timer); this._timer = null; }
  };

  OfficeApiAdapter.prototype._poll = function (force) {
    var self = this;
    if (this._busy || this._stopped) return;
    // 비활성 탭(document.hidden)에서는 서버를 두드리지 않는다 — 복귀 시 즉시 재조회.
    if (global.document && global.document.hidden) return;
    this._busy = true;
    this._seq += 1;
    this._fetchFull().then(function (doc) {
      if(!doc||self._stopped)return;
      self._emit(doc);self._markFull();
    }).catch(function (e) {
      if(self._stopped)return;self._markFailure(e);
      // A message-only read cannot revalidate agent/task state.
      if(e&&[401,403].includes(e.status))return;
      return self._fetchMessages().then(function (doc) { if (doc) self._emit(doc); }).catch(function () {});
    }).finally(function () { self._busy = false; });
  };

  OfficeApiAdapter.prototype._emit = function (doc) {
    if (!doc || this._stopped) return;
    var sig = this._sig(doc);
    if (sig === this._lastSig) return;
    this._lastSig = sig;
    if (this._cb) this._cb(doc);
  };

  OfficeApiAdapter.prototype.subscribe = function (cb) {
    var self = this;
    this._stopped = false;
    this._cb = cb;
    this._poll(true);
    if (!(global.document && global.document.hidden)) this._startTimer();

    this._onVisibility = function () {
      if (self._stopped) return;
      if (global.document && global.document.hidden) {
        self._stopTimer();                 // 탭이 가려지면 폴링 일시중지
      } else {
        self._stopTimer();
        self._poll(true);                  // 탭 복귀 → 즉시 재조회
        self._startTimer();
      }
    };
    if (global.document) global.document.addEventListener('visibilitychange', this._onVisibility);

    return function () {
      self._stopped = true;
      self._cb = null;
      self._stopTimer();
      if (self._onVisibility && global.document) {
        global.document.removeEventListener('visibilitychange', self._onVisibility);
        self._onVisibility = null;
      }
      if (self._refreshTimer) { global.clearTimeout(self._refreshTimer); self._refreshTimer = null; }
    };
  };

  /* ══════════════════════════ SUPABASE ══════════════════════════ */
  function SupabaseAdapter(cfg) {
    this.mode = 'supabase';
    this.cfg = cfg || {};
    this.base = trimSlash(this.cfg.url) + '/rest/v1/' + encodeURIComponent(this.cfg.table || 'hq_state');
    this.rowId = this.cfg.rowId || 'main';
    this._timer = null;
    this._last = null;
    this._busy = false;
  }
  SupabaseAdapter.prototype._headers = function (extra) {
    return merge({
      'apikey': this.cfg.key,
      'Authorization': 'Bearer ' + this.cfg.key
    }, extra);
  };
  SupabaseAdapter.prototype._check = function (res, what) {
    if (res.ok) return res;
    return res.text().then(function (t) {
      var msg = t || '';
      try { var j = JSON.parse(t); if (j && (j.message || j.hint)) msg = j.message + (j.hint ? ' · ' + j.hint : ''); } catch (e) {}
      throw new Error('Supabase ' + what + ' 실패 (' + res.status + ') ' + String(msg).slice(0, 180));
    });
  };
  SupabaseAdapter.prototype.test = function () {
    var self = this;
    if (!this.cfg.url || !this.cfg.key) {
      return Promise.resolve({ ok: false, detail: 'URL과 anon key를 입력해 주세요.' });
    }
    return fetch(this.base + '?select=id&limit=1', { headers: this._headers() })
      .then(function (r) { return self._check(r, '연결'); })
      .then(function (r) { return r.json(); })
      .then(function () { return { ok: true, detail: '테이블 응답 확인 (' + self.cfg.table + ')' }; })
      .catch(function (e) { return { ok: false, detail: e.message }; });
  };
  SupabaseAdapter.prototype.read = function () {
    var self = this;
    return fetch(this.base + '?id=eq.' + encodeURIComponent(this.rowId) + '&select=data,updated_at', {
      headers: this._headers()
    })
      .then(function (r) { return self._check(r, '읽기'); })
      .then(function (r) { return r.json(); })
      .then(function (rows) {
        if (!rows || !rows.length) return null;
        var row = rows[0];
        if (!row.data) return null;
        if (!row.data.updatedAt && row.updated_at) row.data.updatedAt = row.updated_at;
        return row.data;
      });
  };
  SupabaseAdapter.prototype.write = function (doc) {
    var self = this;
    var body = [{ id: this.rowId, data: doc, updated_at: nowIso() }];
    return fetch(this.base + '?on_conflict=id', {
      method: 'POST',
      headers: this._headers({
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal'
      }),
      body: JSON.stringify(body)
    }).then(function (r) { return self._check(r, '쓰기'); }).then(function () {});
  };
  SupabaseAdapter.prototype.subscribe = function (cb) {
    var self = this;
    var alive = true;

    function tick() {
      if (self._busy) return;
      self._busy = true;
      self.read()
        .then(function (doc) {
          if (!alive || !doc) return;
          var sig = String(doc.updatedAt || '') + '|' + String(doc.rev || 0);
          var first = self._last === null;
          self._last = sig;
          if (!first) cb(doc);
        })
        .catch(function () { /* 네트워크 오류는 다음 폴링에서 재시도 */ })
        .then(function () { self._busy = false; });
    }
    tick();
    this._timer = global.setInterval(tick, 1500);
    return function () { alive = false; global.clearInterval(self._timer); };
  };

  /* ══════════════════════════ FIREBASE RTDB ══════════════════════════ */
  function FirebaseAdapter(cfg) {
    this.mode = 'firebase';
    this.cfg = cfg || {};
    var base = trimSlash(this.cfg.url);
    if (!/\.json(\?|$)/.test(base)) {
      var path = String(this.cfg.path || 'hq').replace(/^\/+|\/+$/g, '');
      base += '/' + (path ? path : 'hq') + '.json';
    }
    this.base = base;
    this._timer = null;
    this._last = null;
  }
  FirebaseAdapter.prototype.test = function () {
    var self = this;
    if (!this.cfg.url) return Promise.resolve({ ok: false, detail: 'Firebase RTDB URL을 입력해 주세요.' });
    return fetch(this.base, { headers: { 'Accept': 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw new Error('Firebase 응답 ' + r.status + ' — URL과 보안 규칙을 확인하세요.');
        return r.json();
      })
      .then(function () { return { ok: true, detail: 'REST 응답 확인 (' + self.base + ')' }; })
      .catch(function (e) { return { ok: false, detail: e.message }; });
  };
  FirebaseAdapter.prototype.read = function () {
    return fetch(this.base, { headers: { 'Accept': 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw new Error('Firebase 읽기 실패 (' + r.status + ')');
        return r.json();
      })
      .then(function (doc) { return doc || null; });
  };
  FirebaseAdapter.prototype.write = function (doc) {
    return fetch(this.base, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc)
    }).then(function (r) {
      if (!r.ok) throw new Error('Firebase 쓰기 실패 (' + r.status + ') — 쓰기 규칙을 확인하세요.');
    });
  };
  FirebaseAdapter.prototype.subscribe = function (cb) {
    var self = this;
    var es = null;
    var stopped = false;

    function startPolling() {
      if (self._timer || stopped) return;
      var tick = function () {
        self.read().then(function (doc) {
          if (stopped || !doc) return;
          var sig = String(doc.updatedAt || '') + '|' + String(doc.rev || 0);
          if (self._last === null) { self._last = sig; return; }
          if (sig !== self._last) { self._last = sig; cb(doc); }
        }).catch(function () {});
      };
      self._timer = global.setInterval(tick, 2000);
    }

    try {
      es = new global.EventSource(this.base);
      es.onmessage = function (e) {
        if (!e.data || e.data === 'null') return;
        try {
          var payload = JSON.parse(e.data);
          var doc = payload && payload.data !== undefined ? payload.data : payload;
          if (doc && doc.members) {
            self._last = String(doc.updatedAt || '') + '|' + String(doc.rev || 0);
            cb(doc);
          }
        } catch (err) { /* 무시 */ }
      };
      es.onerror = function () {
        // 스트리밍이 막힌 환경(프록시 등)에서는 폴링으로 대체
        if (es && es.readyState === 2) { try { es.close(); } catch (e) {} startPolling(); }
      };
    } catch (e) {
      startPolling();
    }

    return function () {
      stopped = true;
      if (es) { try { es.close(); } catch (e) {} }
      if (self._timer) global.clearInterval(self._timer);
    };
  };

  /* ══════════════════════════ MANAGER ══════════════════════════ */
  var status = { mode: 'local', state: 'idle', label: '로컬 데모 모드', detail: '' };
  var statusSubs = [];
  var dataSubs = [];
  var cfg = readConfig();
  var adapter = null;
  var connectionGeneration = 0;
  var detach = null;
  var saveTimer = null;
  var pending = null;
  var saving = false;

  var MODE_NAME = {
    local: '로컬',
    office_api: 'AWS API',
    supabase: 'Supabase',
    firebase: 'Firebase'
  };

  function setStatus(patch) {
    status = merge({}, status, patch);
    statusSubs.forEach(function (fn) { try { fn(clone(status)); } catch (e) {} });
  }

  function labelFor(mode) {
    if (mode === 'office_api') return 'AWS 비서실 서버';
    if (mode === 'supabase') return '실시간 연결 · Supabase';
    if (mode === 'firebase') return '실시간 연결 · Firebase';
    return '로컬 데모 모드';
  }

  function build(c) {
    if (c.mode === 'office_api' && c.office && c.office.baseUrl) return new OfficeApiAdapter(c.office);
    if (c.mode === 'supabase' && c.supabase.url && c.supabase.key) return new SupabaseAdapter(c.supabase);
    if (c.mode === 'firebase' && c.firebase.url) return new FirebaseAdapter(c.firebase);
    return new LocalAdapter();
  }

  function attach() {
    if (detach) { try { detach(); } catch (e) {} detach = null; }
    var active=adapter;
    if(active.mode==='office_api')active._health=function(ok,at,e){if(adapter!==active)return;var patch=ok?{state:'live',label:labelFor(active.mode),detail:'',lastFullAt:at,snapshotFresh:true,action:'',httpStatus:0}:{state:'error',label:'서버 상태 미확인',detail:healthDetail(e),lastFullAt:at,snapshotFresh:false,action:healthAction(e),httpStatus:Number(e&&e.status)||0};if(status.state!==patch.state||status.snapshotFresh!==patch.snapshotFresh||status.detail!==patch.detail)setStatus(patch);else status=merge({},status,patch);};
    detach = active.subscribe(function (doc) {
      if(adapter!==active)return;
      if (active.mode!=='office_api'&&status.state === 'connecting') setStatus({ state: 'live', label: labelFor(active.mode), detail: '' });
      dataSubs.forEach(function (fn) { try { fn(doc); } catch (e) {} });
    });
  }

  function flush() {
    if (saving) { saveTimer = global.setTimeout(flush, 120); return; }
    if (!pending) return;
    var doc = pending; pending = null;
    saving = true;
    setStatus({ state: 'saving' });
    adapter.write(doc).then(function () {
      saving = false;
      setStatus({ state: 'live', label: labelFor(adapter.mode), detail: '' });
    }).catch(function (e) {
      saving = false;
      setStatus({ state: 'error', label: '저장 실패 · ' + MODE_NAME[adapter.mode], detail: e.message });
    });
  }

  var HQDB = {
    DEFAULT_CONFIG: clone(DEFAULT_CONFIG),
    bootstrappedFromHash: bootstrappedFromHash,

    init: function (c) {
      cfg = c || readConfig();
      adapter = build(cfg);connectionGeneration++;
      setStatus({
        mode: adapter.mode,
        state: adapter.mode === 'local' ? 'local' : 'connecting',
        label: adapter.mode === 'local' ? '로컬 데모 모드' : labelFor(adapter.mode) + ' 연결 중',
        detail: '',snapshotFresh:false,lastFullAt:0,action:'',httpStatus:0
      });
      /* V6.23 B1: AWS 모드를 골랐는데 주소가 비어 로컬로 떨어지는 경우를 조용히 넘기지 않는다. */
      if (cfg.mode === 'office_api' && adapter.mode !== 'office_api') setStatus({state:'error',label:'서버 주소 필요',detail:'AWS 서버 Base URL이 비어 있습니다 — 연결 설정에서 주소와 키를 입력하세요.',action:'rekey',httpStatus:0});
      attach();
      return this;
    },

    getConfig: function () { return clone(cfg); },
    getConnectionGeneration: function () { return connectionGeneration; },
    getMode: function () { return adapter ? adapter.mode : 'local'; },
    getStatus: function () { var st=clone(status);if(adapter&&adapter.mode==='office_api'){st.lastFullAt=adapter._fullAt||0;st.snapshotFresh=!!st.snapshotFresh&&Date.now()-st.lastFullAt<=Math.max(15000,adapter.pollMs*3);}return st; },
    refreshOffice: function(){if(!adapter||adapter.mode!=='office_api')return false;adapter._poll(true);return true;},
    getEndpoint: function () {
      if (!adapter) return '';
      return adapter.base || '';
    },

    /**
     * 현재 연결된 AWS 서버로 임의 경로를 호출한다(결재함·보고함·자료실용).
     * 서버가 아닌 모드에서는 status 0 · code 'no_server' 로 거절해, 화면이 '서버 미연결'을
     * 거짓 성공 없이 표시할 수 있게 한다.
     */
    officeRequest: function (method, path, body) {
      if (!adapter || adapter.mode !== 'office_api' || typeof adapter._request !== 'function') {
        var err = new Error('서버 미연결 · ' + (adapter ? adapter.mode : 'local') + ' 모드');
        err.status = 0;
        err.code = 'no_server';
        return Promise.reject(err);
      }
      var active=adapter,generation=connectionGeneration;
      return active._request(method,path,body).then(function(result){if(adapter!==active||generation!==connectionGeneration){var err=new Error('서버 연결이 변경되었습니다.');err.code='connection_changed';throw err;}return result;});
    },

    // Binary result delivery uses the current authenticated adapter. No credentials in URLs.
    officeArtifactDownload: function (id) {
      if(!adapter||adapter.mode!=='office_api'||!/^art_\d+$/.test(String(id)))return Promise.reject(new Error('자료 번호 또는 서버 연결 확인 필요'));
      var active=adapter;
      return fetch(active.base+'/api/artifacts/'+encodeURIComponent(id)+'/download',{method:'GET',headers:active._headers(false),cache:'no-store',redirect:'error',credentials:'omit'}).then(function(r){
        if(!r.ok)throw new Error('다운로드 실패 (HTTP '+r.status+')');
        if(adapter!==active)throw new Error('서버 연결이 변경되었습니다.');
        return r.blob();
      }).then(function(blob){if(adapter!==active)throw new Error('서버 연결이 변경되었습니다.');return blob;});
    },
    officeArtifactUpload: function (file,taskId) {
      if(!adapter||adapter.mode!=='office_api')return Promise.reject(new Error('AWS 서버 연결 필요'));
      if(!file||!file.name||file.size<=0||file.size>50*1024*1024)return Promise.reject(new Error('파일은 0바이트 초과, 50MB 이하만 등록할 수 있습니다.'));
      if(/\.(?:html?|svg|xhtml|php|sh|exe|cmd|bat|js|mjs|ps1)$/i.test(file.name))return Promise.reject(new Error('실행 가능한 파일 형식은 등록할 수 없습니다.'));
      var active=adapter;
      return active._resolveIdentity().then(function(identity){
        if(adapter!==active||!identity||identity.canWrite!==true||['owner','agent'].indexOf(identity.role)<0)throw new Error('역할 전용 키와 쓰기 권한이 필요합니다.');
        var headers=active._headers(false);headers['Content-Type']=file.type||'application/octet-stream';headers['x-file-name']=encodeURIComponent(file.name);headers['x-task-id']=String(taskId||'').trim().slice(0,40);headers['x-visibility']='private';
        return fetch(active.base+'/api/artifacts',{method:'POST',headers:headers,body:file,cache:'no-store',redirect:'error',credentials:'omit'});
      }).then(function(r){if(!r.ok)throw new Error('등록 실패 (HTTP '+r.status+')');return r.json();}).then(function(data){
        if(adapter!==active)throw new Error('서버 연결이 변경되었습니다. 기존 서버의 자료실을 확인하세요.');
        if(!data||!data.artifact||!data.artifact.id)throw new Error('등록 응답을 확인할 수 없습니다. 다시 올리기 전에 목록을 확인하세요.');
        return data.artifact;
      });
    },

    officeIdentity: function () {
      if (!adapter || adapter.mode !== 'office_api') return Promise.resolve(null);
      var active=adapter,generation=connectionGeneration;
      return active._resolveIdentity().then(function(identity){if(adapter!==active||generation!==connectionGeneration){var err=new Error('서버 연결이 변경되었습니다.');err.code='connection_changed';throw err;}return identity;});
    },
    sendOfficeMessage: function (sender, text, room, reelText) {
      if (!adapter || adapter.mode !== 'office_api') return Promise.reject(new Error('AWS 서버 미연결'));
      var active = adapter;
      return active.sendMessage(sender, text, room).then(function (msg) {
        if (adapter !== active) return null;
        if (room === 'lounge' && typeof reelText === 'string' && global.HQReelDownload && msg) Promise.resolve(global.HQReelDownload.start(active, reelText, msg.id, function(){return adapter===active;})).catch(function(){});
        return msg;
      });
    },
    mutateOfficeTask: function (id, data) {
      if (!adapter || adapter.mode !== 'office_api') return Promise.reject(new Error('AWS 서버 미연결'));
      var active = adapter;
      return active.mutateTask(id,data).then(function(task){return adapter===active ? task : null;});
    },
    onStatus: function (fn) { statusSubs.push(fn); fn(clone(status)); return function () {}; },
    onChange: function (fn) { dataSubs.push(fn); return function () {}; },

    load: function () {
      var active=adapter;return active.read().catch(function(e){if(active.mode==='office_api'&&adapter===active)active._markFailure(e);throw e;});
    },

    /** 즉시 저장(디바운스). 실패해도 UI는 계속 동작. */
    save: function (doc) {
      pending = doc;
      setStatus({ state: 'saving' });
      if (saveTimer) global.clearTimeout(saveTimer);
      saveTimer = global.setTimeout(flush, 180);
      return Promise.resolve();
    },

    /** 새 설정으로 교체하고 원격 문서를 읽어온다. */
    apply: function (next) {
      var cand = build(next);
      return cand.test().then(function (t) {
        if (!t.ok) return { ok: false, error: t.detail };
        return cand.read().then(function (doc) {
          cfg = {
            mode: next.mode,
            office: merge(clone(DEFAULT_CONFIG.office), next.office),
            supabase: merge(clone(DEFAULT_CONFIG.supabase), next.supabase),
            firebase: merge(clone(DEFAULT_CONFIG.firebase), next.firebase)
          };
          writeConfig(cfg);
          adapter = cand;connectionGeneration++;
          attach();
          setStatus({ mode: adapter.mode, state: 'live', label: labelFor(adapter.mode), detail: t.detail || '',snapshotFresh:adapter.mode==='office_api',lastFullAt:adapter._fullAt||0 });
          return { ok: true, doc: doc, detail: t.detail || '' };
        });
      }).catch(function (e) {
        return { ok: false, error: e.message || String(e) };
      });
    },

    test: function (next) {
      var cand = build(next);
      return cand.test();
    },

    /** 로컬 데모 데이터 초기화 */
    resetLocal: function () {
      try { global.localStorage.removeItem(STATE_KEY); } catch (e) {}
      if (adapter && adapter.mode === 'local') {
        var ch = adapter._ch && adapter._ch();
        if (ch) { try { ch.postMessage({ type: 'reset' }); } catch (e) {} }
      }
    },

    /** 로컬 저장소로 되돌리기 */
    useLocal: function () {
      cfg = merge(clone(DEFAULT_CONFIG), { office: cfg.office, supabase: cfg.supabase, firebase: cfg.firebase, mode: 'local' });
      writeConfig(cfg);
      adapter = new LocalAdapter();connectionGeneration++;
      attach();
      setStatus({ mode: 'local', state: 'local', label: '로컬 데모 모드', detail: '',snapshotFresh:false,lastFullAt:0 });
    }
  };

  global.HQDB = HQDB;

  /* 다른 탭에서 초기화를 알린 경우 */
  try {
    if ('BroadcastChannel' in global) {
      var bc = new global.BroadcastChannel(CHANNEL_NAME);
      bc.addEventListener('message', function (e) {
        if (e && e.data && e.data.type === 'reset') {
          dataSubs.forEach(function (fn) { try { fn(null); } catch (err) {} });
        }
      });
    }
  } catch (e) {}
})(window);
