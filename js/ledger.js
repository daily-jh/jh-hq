/*!
 * HQ Ledger — 결재함 · 보고함 · 자료실 (P5)
 *
 *  · 채팅과 분리된 독립 탭. 대표 화면 상단에 결재 대기 수를 올려 준다(온라인 컨테이너).
 *  · 데이터는 세 갈래다.
 *      1) 서버 GET /api/reports (있으면 최우선, 지금은 401/404 → 폴백)
 *      2) office/workspace/index.json  — 접수→진행→결재→보관 파일 카탈로그(정적)
 *      3) 이 브라우저의 결재 상신·처리 기록(localStorage)
 *    화면은 각 항목에 출처를 표시한다. 서버에 보내지 않은 기록을 '전송됨'으로 표시하지 않는다.
 *  · 권한 가드: 승인·반려는 대표만. 독립 QA 는 검수자만, 작성자 자체 QA 차단.
 *    (실서버에서는 같은 규칙을 서버가 다시 검증해야 한다 — UI 숨김은 보안이 아니다.)
 */
(function () {
  'use strict';

  var WS_URL = 'office/workspace/index.json';
  var STORE = 'pickle-hq:ledger:v1';
  var CATS = ['일일', '주간', '진행', '완료', '장애', '검수', '개선 제안'];

  /* V6.45: 필터 칩을 고정 목록(CATS)만으로 만들면, 보고 데이터에는 있는데 목록에 없는 분류
     (예: 문서·링크)의 보고를 분류로 골라 볼 수 없었다. 실제 데이터의 분류를 뒤에 붙인다.
     순서는 고정 목록 먼저, 새 분류는 가나다순(모듈 로드와 무관하게 같은 순서). */
  function reportCategoryChips(counts) {
    var extra = Object.keys(counts || {}).filter(function (c) {
      return c && c !== '전체' && CATS.indexOf(c) < 0;
    }).sort();
    return ['전체'].concat(CATS, extra);
  }

  var S = {
    ws: null, wsErr: '',
    api: { state: 'idle', status: 0, detail: '', at: null },
    local: { seq: 1, items: [], read: {} },
    reports: [], serverReports: [], serverActor: null, scope: null, generation: 0,
    cat: '전체',
    approvalPhase: '', approvalSource: '', reportSource: '', reportVersion: '',
    q: '',
    author: '',
    unreadOnly: false,
    selReport: null,
    actor: 'jihun',
    pendingDecision: null
  };
  var D = { opts: {} };

  /* ── 유틸 ─────────────────────────────────────────────── */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function nowIso() { return new Date().toISOString(); }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var kst = new Date(d.getTime() + 9 * 3600 * 1000);
    return (kst.getUTCMonth() + 1) + '/' + kst.getUTCDate() + ' ' +
      String(kst.getUTCHours()).padStart(2, '0') + ':' + String(kst.getUTCMinutes()).padStart(2, '0');
  }
  function fmtBytes(n) {
    if (!n && n !== 0) return '—';
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }
  function memberOf(id) { return (D.opts.getMember && D.opts.getMember(id)) || null; }
  function members() { return (D.opts.getMembers && D.opts.getMembers()) || []; }
  function ownerId() { return (D.opts.ownerId && D.opts.ownerId()) || 'jihun'; }
  function toast(msg) { if (D.opts.toast) D.opts.toast(msg); }
  function avatar(id, name) {
    return '<img class="ldg-ava" src="assets/avatars/' + esc(id) + '.png?v=2" alt="" aria-hidden="true" decoding="async" data-fallback="' + esc((name || id || '?').slice(0, 1)) + '">';
  }
  function bindAvatarFallback(root) {
    root.querySelectorAll('img.ldg-ava').forEach(function (img) {
      img.addEventListener('error', function () {
        var s = document.createElement('span');
        s.className = 'ldg-ava ldg-ava--txt';
        s.textContent = img.dataset.fallback || '?';
        img.replaceWith(s);
      }, { once: true });
    });
  }
  function actorName() { var m = memberOf(S.actor); return m ? m.name : S.actor; }
  function isOwnerActor() { return S.actor === ownerId(); }

  /* ── 저장소(localStorage) ─────────────────────────────── */
  function loadLocal() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return;
      var doc = JSON.parse(raw);
      if (doc && Array.isArray(doc.items)) {
        S.local = {
          seq: Number(doc.seq) || 1,
          items: doc.items.filter(function (x) { return x && x.id; }),
          read: doc.read || {}
        };
      }
    } catch (e) { /* private mode */ }
  }
  function saveLocal() {
    try { localStorage.setItem(STORE, JSON.stringify(S.local)); } catch (e) {}
  }
  function pushHistory(item, actor, action, note) {
    item.history = item.history || [];
    item.history.push({ at: nowIso(), actor: actor, action: action, note: note || '' });
    item.updatedAt = nowIso();
  }

  /* ── 불러오기 ─────────────────────────────────────────── */
  function probeServer() {
    var generation=S.generation,scope=ledgerScope();
    var mode = window.HQDB && HQDB.getMode ? HQDB.getMode() : 'local';
    if (mode !== 'office_api' || !HQDB.officeRequest) {
      S.api = { state: 'local', status: 0, detail: '로컬 데모 모드 — 서버 /api/reports 를 호출하지 않았습니다.', at: nowIso() };
      return Promise.resolve([]);
    }
    return HQDB.officeRequest('GET', '/api/reports?limit=100').then(function (data) {
      if(generation!==S.generation||scope!==ledgerScope())return [];
      var list = Array.isArray(data) ? data : data && (data.reports || data.items);
      if (!Array.isArray(list) || list.some(function(r){return !r || !r.id;})) throw Error('보고 목록 응답 형식 미확인');
      S.api = { state: 'ok', status: 200, detail: '서버 응답 수신', at: nowIso() };
      HQDB.officeRequest('GET', '/api/whoami').then(function (who) {
        if(generation!==S.generation||scope!==ledgerScope())return;
        S.serverActor=who&&who.actor&&['owner','agent'].includes(who.role)?{actor:who.actor,role:who.role}:null;
        refreshActors(members(),ownerId());
      }).catch(function(){if(generation===S.generation&&scope===ledgerScope()){S.serverActor=null;refreshActors(members(),ownerId());}});
      return list.map(fromServer).filter(Boolean);
    }).catch(function (err) {
      if(generation!==S.generation||scope!==ledgerScope())return [];
      S.serverActor=null;
      var st = err && err.status;
      S.api = {
        state: st === 401 ? 'unauthorized' : st === 403 ? 'forbidden' : st === 404 ? 'missing' : 'error',
        status: st || 0,
        detail: (err && err.message) || String(err),
        at: nowIso()
      };
      return [];
    });
  }

  function fromServer(r) {
    if (!r || !r.id) return null;
    return {
      id: 'srv:' + String(r.id),
      rawId: String(r.id),
      kind: r.kind || 'report',
      taskId: String(r.task_id || r.taskId || ''),
      title: r.title || '제목 없음',
      authorId: r.author_id || r.authorId || '',
      reviewerId: r.reviewer_id || r.reviewerId || '',
      dept: r.dept || '',
      version: r.version || 'v1',
      versionRecorded: !!r.version,
      status: r.status || 'submitted',
      qa: r.qa || { state: 'none' },
      category: r.category || '진행',
      body: Array.isArray(r.body)?r.body.map(String):r.body?String(r.body).split('\n'):[],
      attachments: (Array.isArray(r.artifact_refs)?r.artifact_refs:Array.isArray(r.attachments)?r.attachments:[]).map(function(f){return typeof f==='string'?{name:f,path:f}:f&&typeof f==='object'?{name:f.filename||f.name||f.id||f.path,path:f.id||f.path}:null;}).filter(Boolean),
      history: r.history || [],
      createdAt: r.created_at || r.createdAt || nowIso(),
      updatedAt: r.updated_at || r.updatedAt || nowIso(),
      source: 'server'
    };
  }

  function upsertServer(rep) {
    var m = fromServer(rep);
    if (!m) return;
    S.serverReports = (S.serverReports || []).filter(function (x) { return x.rawId !== m.rawId; });
    S.serverReports.unshift(m);
  }

  function load() {
    resetScope();
    var generation=++S.generation,scope=ledgerScope();
    if(scope){S.api={state:'idle',status:0,detail:'서버 재조회 중',at:null};S.serverReports=[];S.serverActor=null;renderCore();}
    loadLocal();
    var ws = fetch(WS_URL, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('workspace index ' + r.status);
      return r.json();
    }).catch(function (e) { S.wsErr = e.message || String(e); return null; });
    return Promise.all([ws, probeServer()]).then(function (res) {
      if(generation!==S.generation||scope!==ledgerScope())return;
      S.ws = res[0];
      S.serverReports = res[1] || [];
      render();
    });
  }

  /* ── 항목 만들기 ───────────────────────────────────────── */
  function workspaceReports() {
    var items = (S.ws && S.ws.items) || [];
    return items.map(function (it) {
      var cat = /검수/.test(it.title) ? '검수' : (it.stage === '04_archive' ? '완료' : '진행');
      var statusMap = { '01_inbox': 'submitted', '02_in_progress': 'doing', '03_approval_queue': 'approval_pending', '04_archive': 'archived' };
      return {
        id: 'ws:' + it.task_id + ':' + it.version + ':' + it.stage,
        kind: 'report',
        taskId: it.task_id,
        title: it.title + ' · ' + (it.stage_label || it.stage),
        authorId: it.owner || '',
        reviewerId: it.reviewer === '지훈(대표)' ? ownerId() : (it.reviewer || ''),
        dept: '',
        version: it.version,
        versionRecorded: !!it.version,
        status: statusMap[it.stage] || 'doing',
        category: cat,
        stage: it.stage,
        qa: it.stage === '04_archive'
          ? { state: 'passed', reviewerId: it.reviewer || '', note: '보관본 · 파일 기준' }
          : { state: 'none', note: it.stage === '02_in_progress' ? '진행 초안 · QA 전' : '접수 후보 · QA 전' },
        body: [
          it.headline || '',
          '파일: ' + it.path,
          'SHA-256: ' + it.sha256,
          it.approved_at ? '승인 시각: ' + it.approved_at : ''
        ].filter(Boolean),
        attachments: [{ name: it.path.split('/').pop(), path: it.path, sha256: it.sha256, bytes: it.bytes }],
        history: [
          { at: it.committed_at || it.approved_at || nowIso(), actor: it.owner || 'system', action: it.stage_label + ' 파일 기록', note: it.path }
        ],
        createdAt: it.committed_at || nowIso(),
        updatedAt: it.approved_at || it.committed_at || nowIso(),
        source: 'workspace'
      };
    }).sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  }

  function dailyReport() {
    var st = D.opts.getState && D.opts.getState();
    if (!st) return null;
    var ms = st.members || [], ts = st.tasks || [], msg = st.messages || [];
    var today = new Date().toDateString();
    var work = ms.filter(function (m) { return ['busy', 'online', 'approval'].indexOf(m.status) >= 0; });
    var meet = ms.filter(function (m) { return m.status === 'meeting'; });
    var rest = ms.filter(function (m) { return m.status === 'idle' || m.status === 'away'; });
    var off = ms.filter(function (m) { return m.status === 'offline' || m.status === 'waiting'; });
    var todayMsg = msg.filter(function (m) { return m.at && new Date(m.at).toDateString() === today; });
    var doing = ts.filter(function (t) { return t.status === 'doing'; });
    var todo = ts.filter(function (t) { return t.status === 'todo'; });
    var done = ts.filter(function (t) { return t.status === 'done'; });
    var watch = ts.filter(function (t) { return /후쿠오카|특가|체험단|항공|감시/.test(String(t.title || '')); });
    var pend = approvalItems().filter(function (x) { return x.status === 'approval_pending' || x.status === 'qa_pending'; });
    var d = new Date();
    var lines = [
      '기준 시각: ' + fmtDate(nowIso()) + ' KST',
      '출근 ' + (work.length + meet.length) + '/' + ms.length + '명 · 업무 ' + work.length + ' · 회의 ' + meet.length + ' · 휴식 ' + rest.length + ' · 오프라인 ' + off.length,
      '오늘 메시지 ' + todayMsg.length + '건 (보낸 사람 ' + Object.keys(todayMsg.reduce(function (a, m) { a[m.authorId] = 1; return a; }, {})).length + '명)',
      '업무: 진행 ' + doing.length + ' · 할 일 ' + todo.length + ' · 완료 ' + done.length,
      '자동감시로 보이는 업무 ' + watch.length + '건 (제목에 후쿠오카·특가·체험단·항공·감시 포함)',
      '결재함 대기 ' + pend.length + '건',
      '※ AI가 작성한 보고가 아니라 현재 화면 데이터를 그대로 집계한 값입니다.'
    ];
    return {
      id: 'daily:' + new Date().toISOString().slice(0, 10),
      kind: 'report', taskId: 'DAILY', title: '일일 운영 요약 · ' + (d.getMonth() + 1) + '/' + d.getDate(),
      authorId: 'system', reviewerId: '', dept: '비서실', version: 'auto',
      status: 'reported', category: '일일', qa: { state: 'none', note: '자동 집계' },
      body: lines, attachments: [], history: [], createdAt: nowIso(), updatedAt: nowIso(),
      source: 'state'
    };
  }

  function issueReport() {
    if (S.api.state === 'local' || S.api.state === 'idle' || S.api.state === 'ok') return null;
    /* 401/403 is a key-scope problem, not an outage: keep it out of 자료실 and log once. */
    if (S.api.state === 'unauthorized' || S.api.state === 'forbidden') { if (S.api.logged !== S.api.state) { S.api.logged = S.api.state; try { console.info('[jhq] /api/reports ' + S.api.state + ' (' + (S.api.status || '') + '): 이 키에는 자료실 읽기 권한이 없습니다.'); } catch (e) {} } return null; }
    var label = S.api.state === 'unauthorized' ? '인증 필요(401)'
      : S.api.state === 'forbidden' ? '접근 거부(403)'
      : S.api.state === 'missing' ? '경로 없음(404)' : '연결 실패';
    return {
      id: 'issue:reports-api:' + (S.api.status || 0),
      kind: 'report', taskId: 'OPS-API', title: '보고 API 미응답 · /api/reports ' + label,
      authorId: 'system', reviewerId: '', dept: '시스템', version: 'now',
      status: 'incident', category: '장애', qa: { state: 'none', note: '자동 감지' },
      body: [
        '요청: GET /api/reports?limit=100',
        '결과: ' + (S.api.status ? 'HTTP ' + S.api.status : '응답 없음') + ' · ' + label,
        '내용: ' + String(S.api.detail || '').slice(0, 240),
        '발생: ' + fmtDate(S.api.at) + ' KST',
        '대응: 서버에 /api/reports 가 없으면 docs/aws-server-upgrade-guide.md 의 업그레이드 코드를 적용하면 됩니다. 그때까지 결재함·보고함은 office/workspace 카탈로그와 이 브라우저 기록으로 동작합니다.'
      ],
      attachments: [], history: [{ at: S.api.at, actor: 'system', action: 'API 점검', note: label }],
      createdAt: S.api.at, updatedAt: S.api.at, source: 'system'
    };
  }

  function approvalItems() {
    var server=(S.scope===ledgerScope()&&S.api.state==='ok'?S.serverReports||[]:[]).filter(function(r){return r.kind==='approval';});
    var ws = ((S.ws && S.ws.items) || []).filter(function (it) { return it.stage === '03_approval_queue' || it.stage === '04_archive'; }).map(function (it) {
      return {
        id: 'ws-appr:' + it.task_id + ':' + it.version, kind: 'approval', taskId: it.task_id, title: it.title,
        authorId: it.owner || '', reviewerId: it.reviewer || '', dept: '', version: it.version,
        status: it.stage === '04_archive' ? 'archived' : 'approval_pending',
        qa: { state: 'passed', reviewerId: it.reviewer || '', note: it.stage === '04_archive' ? '보관본 · 승인 기록' : '파일 카탈로그 · QA 통과 기록' },
        body: ['파일: ' + it.path], attachments: [{ name: it.path.split('/').pop(), path: it.path, sha256: it.sha256, bytes: it.bytes }],
        history: [{ at: it.committed_at || nowIso(), actor: it.owner || 'system', action: it.stage === '04_archive' ? '보관 완료' : '결재 대기 파일', note: it.path }],
        createdAt: it.committed_at || nowIso(), updatedAt: it.committed_at || nowIso(), source: 'workspace'
      };
    });
    return server.concat(ws).concat(S.local.items).sort(function (a, b) {
      return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt));
    });
  }

  function workspaceItems(items){var scope=D.opts&&D.opts.getWorkspaceScope?D.opts.getWorkspaceScope():'all';var s=D.opts&&D.opts.getState?D.opts.getState():null;if(scope==='all'||!window.HQWorkspace||!s)return items;var classify=HQWorkspace.classifier(s.tasks,s.messages);return items.filter(function(r){return classify(r)===scope;});}
  function allReports() {
    var out = (S.scope===ledgerScope()&&S.api.state==='ok'?S.serverReports||[]:[]).slice().concat(workspaceReports());
    var d = dailyReport(); if (d) out.push(d);
    var i = issueReport(); if (i) out.push(i);
    return out;
  }

  /* ── 렌더: 통계·탭 배지 ───────────────────────────────── */
  function pendingCounts() {
    var items=workspaceItems(approvalItems()).filter(function(x){return x.source==='server'&&S.api.state==='ok';});
    return {
      qa: items.filter(function (x) { return x.status === 'qa_pending' || x.status === 'submitted'; }).length,
      approval: items.filter(function (x) { return x.status === 'approval_pending'; }).length,
      done: items.filter(function (x) { return x.status === 'approved' || x.status === 'archived'; }).length,
      total: items.filter(function (x) { return ['qa_pending', 'submitted', 'approval_pending'].indexOf(x.status) >= 0; }).length
    };
  }
  function unreadCount() {
    var n = 0;
    workspaceItems(allReports()).forEach(function(r){if(!S.local.read[r.id])n++;});
    return n;
  }
  function paintBadges() {
    var c = pendingCounts();
    var un = unreadCount();var uncertain=!ledgerScope()||S.scope!==ledgerScope()||S.api.state!=='ok';
    var setTxt = function (id, v) { var n = document.getElementById(id); if (n) n.textContent = String(v); };
    setTxt('approvalBadge', uncertain?'미확인':c.total);
    setTxt('reportBadge', un);
    setTxt('apprPending', uncertain?'미확인':c.approval);
    setTxt('apprQa', uncertain?'미확인':c.qa);
    setTxt('apprDone', uncertain?'미확인':c.done);
    setTxt('reportUnread', un);
    setTxt('reportTotal',workspaceItems(allReports()).length);
    var ut = document.getElementById('reportUnreadToggle');
    if (ut) {
      ut.setAttribute('aria-pressed', S.unreadOnly ? 'true' : 'false');
      ut.disabled = !S.unreadOnly && un === 0;
      ut.setAttribute('aria-label', '안 읽은 보고만 보기 · ' + un + '건');
      ut.title = un ? '안 읽은 보고만 보기 (' + un + '건)' : '안 읽은 보고가 없습니다';
    }
    var jn = document.getElementById('approvalJumpN'); if (jn) jn.textContent = uncertain?'미확인':String(c.total);
    var jb = document.getElementById('approvalJump');
    if (jb) {
      jb.classList.toggle('is-zero', !uncertain&&c.total === 0);
      jb.setAttribute('aria-label', '결재함으로 이동 · 대기 ' + c.total + '건 (결재 ' + c.approval + ' · 검수 ' + c.qa + ')');
      jb.title = uncertain?'서버 결재 미확인 · 결재함에서 출처를 확인하세요.':'결재 대기 ' + c.approval + '건 · 검수 대기 ' + c.qa + '건 · 누르면 결재함으로 이동';if(uncertain)jb.setAttribute('aria-label',jb.title);
    }
    var badge = document.getElementById('approvalBadge');
    if (badge) badge.hidden = !uncertain&&c.total === 0;
    var rb = document.getElementById('reportBadge');
    if (rb) rb.hidden = un === 0;
    return c;
  }

  /* ── 렌더: 결재함 ─────────────────────────────────────── */
  function approvalPhase(x) {
    if (['qa_pending','submitted'].includes(x.status))return 'qa';
    if(x.status==='approval_pending')return 'decision';
    if(['supplement','qa_failed','rejected'].includes(x.status))return 'attention';
    if(['approved','archived'].includes(x.status))return 'closed';
    return 'unknown';
  }
  function approvalVisible(items,source,phase){
    return items.filter(function(x){return (!source||x.source===source)&&(!phase||approvalPhase(x)===phase);});
  }
  function reportVisible(r,source,version){
    return (!source||r.source===source)&&(!version||(version==='recorded'?!!r.version&&r.versionRecorded!==false:r.versionRecorded===false||!r.version));
  }
  /* V6.59: 접힌 「필터」 상자의 요약 — 지금 걸린 조건만 짧게 늘어놓는다(없으면 “전체 보고”). */
  var REPORT_SOURCE_LABEL={server:'서버 보고',workspace:'파일 카탈로그',state:'화면 집계'};
  var REPORT_VERSION_LABEL={recorded:'등록 버전 있음',missing:'버전 미등록'};
  function reportFilterLabels(st,authorLabel){
    st=st||{};var out=[];
    if(st.unreadOnly)out.push('안 읽음만');
    if(st.cat&&st.cat!=='전체')out.push(String(st.cat));
    if(st.author)out.push(st.author==='__owner'?'대표 지시':String(authorLabel||st.author));
    if(st.reportSource)out.push(REPORT_SOURCE_LABEL[st.reportSource]||String(st.reportSource));
    if(st.reportVersion)out.push(REPORT_VERSION_LABEL[st.reportVersion]||String(st.reportVersion));
    return out;
  }
  function renderApprovals() {
    if (!D.apprList) return;
    var items=workspaceItems(approvalItems());
    var c=pendingCounts();
    if (D.apprSource) {
      D.apprSource.innerHTML = sourceNote('reports', S.api) +
        '<span class="ldg-src__sep">·</span> 파일 카탈로그 ' + ((S.ws && S.ws.items) || []).length + '건' +
        '<span class="ldg-src__sep">·</span> 이 브라우저 기록 ' + S.local.items.length + '건';
    }
    var serverKnown=!!ledgerScope()&&S.scope===ledgerScope()&&S.api.state==='ok';
    var selected=approvalVisible(items,S.approvalSource,S.approvalPhase);
    var groups=[['attention','보완·반려'],['qa','독립 검수 대기'],['decision','대표 결재 대기'],['closed','승인·보관 기록'],['unknown','상태 확인 필요']];
    if(D.apprPhase)D.apprPhase.value=S.approvalPhase;
    if(D.apprFilterSource)D.apprFilterSource.value=S.approvalSource;
    if(D.apprMatch)D.apprMatch.textContent='조회 범위 '+selected.length+'건 / '+items.length+'건';
    var html='<p class="ldg-evidence-note">'+(serverKnown?'서버 조회 범위(최대 100건) · 상단 통계는 서버 결재만 집계':'서버 결재 상태 미확인 · 파일·로컬 기록은 실제 승인 근거가 아닙니다.')+'</p>';
    if(!selected.length)html+='<p class="ldg-empty">'+(serverKnown?'조회 범위에서 조건에 맞는 기록 없음':'선택한 범위의 기록 없음 · 서버 결재는 미확인')+'</p>';
    groups.forEach(function(g){var rows=selected.filter(function(x){return approvalPhase(x)===g[0];});if(rows.length)html+='<section class="ldg-phase"><h3 class="ldg-sub">'+g[1]+' <span>'+rows.length+'</span></h3>'+rows.map(approvalCard).join('')+'</section>';});
    D.apprList.innerHTML = html;
    bindAvatarFallback(D.apprList);
  }

  function sourceNote(kind, api) {
    var t = {
      local: '로컬 모드 · 서버 호출 없음',
      unauthorized: '서버 401 인증 필요 · 키 종류(구 공용키/신 역할키) 확인 · 파일 카탈로그로 표시',
      forbidden: '서버 403 접근 거부 · 파일 카탈로그로 표시',
      missing: '서버 404 경로 없음(/api/reports 미구현) · 파일 카탈로그로 표시',
      error: '서버 연결 실패 · 파일 카탈로그로 표시',
      ok: '서버 /api/reports 응답 수신',
      idle: '서버 확인 전'
    };
    return '<span class="ldg-src__dot" data-s="' + esc(api.state) + '"></span>' + esc(t[api.state] || api.state);
  }

  function statusChip(item) {
    var map = {
      submitted: ['접수', 'wait'], qa_pending: ['독립 QA 대기', 'qa'], qa_failed: ['QA 실패 · 보완', 'bad'],
      supplement: ['보완 요청', 'bad'], approval_pending: ['결재 대기', 'wait'], approved: ['승인', 'ok'],
      rejected: ['반려', 'bad'], archived: ['보관', 'ok'], doing: ['진행', 'wait'], reported: ['보고', 'ok'],
      incident: ['장애', 'bad']
    };
    var m = map[item.status] || [item.status, 'wait'];
    return '<span class="lchip lchip--' + (item.source==='server'?m[1]:'wait') + '">' + esc(m[0]+(item.source==='server'?'':' 표시')) + '</span>';
  }

  function approvalCard(item) {
    var a = memberOf(item.authorId);
    var rv = memberOf(item.reviewerId);
    var qa = item.qa || {};
    var qaMap = {
      none: ['QA 전', 'wait'], pending: ['QA 진행 중', 'qa'], passed: ['QA 통과', 'ok'],
      failed: ['QA 실패', 'bad'], blocked: ['자체 QA 차단', 'bad']
    };
    var qm = qaMap[qa.state] || ['QA 미기록', 'wait'];
    if(item.source!=='server')qm=['카탈로그·로컬 기록 · 실제 승인 미확인','wait'];
    var atts = (item.attachments || []).map(function (f) {
      return '<li><span class="ldg-file__n">' + esc(f.name || f.path) + '</span>' +
        (f.sha256 ? '<code>' + esc(String(f.sha256).slice(0, 12)) + '…</code>' : '') +
        (f.path ? '<button type="button" class="linkbtn" data-open-file="' + esc(f.path) + '">열기</button>' : '') + '</li>';
    }).join('');
    var canQa = qaActionAllowed(item);
    var canDecide = decisionActionAllowed(item);
    var canResubmit = (item.status === 'supplement' || item.status === 'qa_failed' || item.status === 'rejected') && (!ledgerScope()||(item.source==='server'&&S.api.state==='ok'));
    var hist = (item.history || []).map(function (h) {
      var hh = memberOf(h.actor);
      return '<li><time>' + esc(fmtDate(h.at)) + '</time><b>' + esc(hh ? hh.name : (h.actor === 'system' ? '시스템' : h.actor)) + '</b>' +
        '<span>' + esc(h.action) + (h.note ? ' · ' + esc(h.note) : '') + '</span></li>';
    }).join('');

    return '<article class="appr appr--' + esc(item.status) + '" data-appr="' + esc(item.id) + '">' +
      '<div class="appr__top">' + statusChip(item) +
        '<h3 class="appr__title">' + esc(item.title) + '</h3>' +
        '<span class="appr__ver">' + esc(item.version) + '</span>' +
      '</div>' +
      '<div class="appr__meta">' +
        '<span class="appr__who">' + avatar(item.authorId, a && a.name) + '<b>' + esc(a ? a.name : item.authorId || '—') + '</b>' +
          (item.dept || (a && a.role) ? '<i>' + esc(item.dept || a.role) + '</i>' : '') + '</span>' +
        '<span>업무 <code>' + esc(item.taskId || '—') + '</code></span>' + taskLink(item.taskId) +
        '<span>기안 ' + esc(fmtDate(item.createdAt)) + '</span>' +
        '<span class="appr__src" data-src="' + esc(item.source) + '">' + (item.source === 'server' ? '서버' : item.source === 'workspace' ? '파일 카탈로그' : '로컬 기록') + '</span>' +
      '</div>' +
      '<div class="appr__qa" data-state="' + esc(qa.state || 'none') + '">' +
        '<b>독립 QA</b> <span>' + esc(qm[0]) + '</span>' +
        '<i>검수자 ' + esc(rv ? rv.name : item.reviewerId || '미정') + (qa.note ? ' · ' + esc(qa.note) : '') + '</i>' +
      '</div>' +
      (atts ? '<ul class="ldg-files">' + atts + '</ul>' : '') +
      '<div class="appr__acts">' +
        (canQa ? '<button type="button" class="btn btn--sm" data-qa="pass" data-id="' + esc(item.id) + '">QA 통과</button>' +
                 '<button type="button" class="btn btn--sm btn--ghost" data-qa="fail" data-id="' + esc(item.id) + '">QA 반려</button>' : '') +
        (canDecide ? '<button type="button" class="btn btn--sm btn--primary" data-decide="approve" data-id="' + esc(item.id) + '">승인</button>' +
                     '<button type="button" class="btn btn--sm btn--danger" data-decide="reject" data-id="' + esc(item.id) + '">반려</button>' +
                     '<button type="button" class="btn btn--sm btn--ghost" data-decide="supplement" data-id="' + esc(item.id) + '">보완</button>' : '') +
        (canResubmit ? '<button type="button" class="btn btn--sm" data-resubmit="' + esc(item.id) + '">재상신</button>' : '') +
        '<button type="button" class="btn btn--sm btn--ghost" data-hist="' + esc(item.id) + '" aria-expanded="false">이력</button>' +
      '</div>' +
      '<ol class="appr__hist" hidden>' + (hist || '<li><span>이력 없음</span></li>') + '</ol>' +
    '</article>';
  }

  /* ── 렌더: 보고함 ─────────────────────────────────────── */
  /* V6.15: compare actual registered report records; no inferred revision lineage. */
  var batchUndo=null,visibleReports=[];
  function comparableReports(r,list){
    if(!r||!r.taskId||!r.version||r.versionRecorded===false||!['server','workspace'].includes(r.source))return [];
    return list.filter(function(x){return x.id!==r.id&&x.source===r.source&&x.taskId===r.taskId&&x.authorId===r.authorId&&x.version&&x.versionRecorded!==false&&x.version!==r.version;}).sort(function(a,b){return String(b.updatedAt).localeCompare(String(a.updatedAt));});
  }
  function versionReview(r){
    var candidates=comparableReports(r,S.reports);
    return '<details class="v615-versions"><summary>등록 버전 및 비교 · '+esc(r.versionRecorded===false?'미등록':r.version||'미등록')+'</summary><p class="repd__note">동일 업무·작성자·출처의 다른 버전 기록만 비교합니다. 원본 파일 전체 변경 이력은 아닙니다.</p>'+ (candidates.length?'<label>비교할 기록 <select data-version-choice><option value="">선택하세요</option>'+candidates.map(function(x){return '<option value="'+esc(x.id)+'">'+esc(x.version+' · '+x.title+' · '+fmtDate(x.updatedAt))+'</option>';}).join('')+'</select></label><div data-version-result></div>':'<p class="ldg-empty">비교 가능한 등록 버전이 없습니다.</p>')+'</details>';
  }
  function compareRecords(a,b){
    return '<div class="v615-compare">'+[a,b].map(function(r){return '<section><h4>'+esc(r.version||'미등록')+' · '+esc(r.title)+'</h4><small>'+esc(fmtDate(r.updatedAt))+'</small><pre>'+esc((r.body||[]).join('\n'))+'</pre></section>';}).join('')+'</div>';
  }
  function batchToolbar(list){
    var n=list.filter(function(r){return !S.local.read[r.id];}).length;
    /* V6.60: 390px 묶음 바가 세 줄로 부풀지 않도록 문구를 두 벌로 나눈다.
       좁은 화면에서는 목록 위 「검색 N건 / 전체 M건」과 겹치는 앞부분과 긴 안내를 짧은 말로 바꾼다. */
    return '<div class="v615-batch">'+
      '<span class="v615-batch__count"><span class="v615-batch__scope">현재 검색 결과 '+list.length+'건 · </span>미열람 '+n+'건</span>'+
      '<button type="button" class="btn btn--sm" data-read-visible'+(n?'':' disabled')+'>현재 결과 모두 확인</button>'+
      (batchUndo&&batchUndo.epoch===S.scopeEpoch?'<button type="button" class="btn btn--sm" data-undo-read>실행 취소</button>':'')+
      '<small class="v615-batch__note"><span class="v615-batch__note-full">이 브라우저의 읽음 표시만 변경합니다.</span><span class="v615-batch__note-short">이 브라우저에만 적용</span></small></div>';
  }
  function batchRead(){
    if(S.scope!==ledgerScope())return;
    var ids=visibleReports.filter(function(r){return !S.local.read[r.id];}).map(function(r){return r.id;});if(!ids.length)return;
    var stamp=nowIso();ids.forEach(function(id){S.local.read[id]=stamp;});
    batchUndo={ids:ids,stamp:stamp,epoch:S.scopeEpoch};saveLocal();renderReports();
  }
  function undoBatch(){
    if(!batchUndo||batchUndo.epoch!==S.scopeEpoch||S.scope!==ledgerScope())return;
    batchUndo.ids.forEach(function(id){if(S.local.read[id]===batchUndo.stamp)delete S.local.read[id];});
    batchUndo=null;saveLocal();renderReports();
  }
  function clearReportFilters(focus) {
    S.q = ''; S.cat = '전체'; S.author = ''; S.linkTask = null; S.reportSource=''; S.reportVersion=''; S.unreadOnly=false;
    if (D.repSearch) D.repSearch.value = '';
    renderReports();
    if (focus && D.repSearch) D.repSearch.focus();
  }
  /* V6.23: [최신 글] — 필터를 지우고 가장 최근 보고를 바로 연다. */
  function openLatestReport() {
    S.q = ''; S.cat = '전체'; S.author = ''; S.linkTask = null; S.reportSource=''; S.reportVersion=''; S.unreadOnly=false;
    if (D.repSearch) D.repSearch.value = '';
    var latest = S.reports.slice().sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); })[0];
    renderReports();
    if (!latest) return;
    openReport(latest.id);
    /* V6.62: 좁은 화면은 openReport 가 본문으로 옮겨 간다. 목록 카드로 되돌리면 다시 안 보이게 된다. */
    if (reportDetailStacked()) return;
    var card = D.repList && D.repList.querySelector('[data-report="' + String(latest.id).replace(/"/g, '\\"') + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
    var btn = card && card.querySelector('[data-open-report]');
    if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); } }
  }
  /* V6.60: 독·전체 메뉴의 「미열람 보고 N」 — 자료실을 열면서 안 읽음 필터까지 켠다.
     · 일반 자료실 열기(모드바·해시·업무 연결)는 app.js 가 setUnreadOnly(false, true)로 먼저 풀어
       늘 전체 목록에서 시작한다. 이 함수들은 그 위에서 다시 켜는 쪽만 맡는다.
     · 안 읽은 보고가 0건이면 켜지 않는다 — 켜 봐야 빈 목록이라 죽은 필터가 된다. */
  function unreadOnlyTarget(on, unread) { return on !== false && (Number(unread) || 0) > 0; }
  function setUnreadOnly(on, quiet) {
    var next = unreadOnlyTarget(on, unreadCount());
    S.unreadOnly = next;
    if (next) S.linkTask = null;
    if (!quiet && D.repList) renderReports();
    return next;
  }
  /* 화면을 먼저 옮기고(그때 일반 열기 초기화가 끝난다) 그 다음 안 읽음만 켠다.
     범위(scope)는 넘기지 않는다 — 모드바로 자료실을 열 때와 같은 기본 범위를 그대로 쓴다. */
  /* 결과함은 '받은 답'으로 열리므로, 보고를 찾아온 길은 '보고서' 칸으로 옮긴다. */
  function showReportTab() { if (typeof window !== 'undefined' && window.HQLibrary && window.HQLibrary.show) window.HQLibrary.show('out'); }
  function openReportsUnread() {
    if (D.opts && D.opts.onNavigate) D.opts.onNavigate('reports');
    showReportTab();
    var on = setUnreadOnly(true, true);
    if (on && D.repList) renderReports();
    return on;
  }
  /* V6.59: 「필터」 상자 요약 — 걸린 조건이 없으면 “전체 보고”, 있으면 조건 이름과 개수를 보인다. */
  function paintReportFilterBox() {
    var box = D.repFilterBox;
    if (!box) return;
    var sum = document.getElementById('reportFilterSummary');
    var cnt = document.getElementById('reportFilterCount');
    var labels = reportFilterLabels(S, S.author && S.author !== '__owner' ? ((memberOf(S.author) || {}).name || String(S.author)) : '');
    if (sum) sum.textContent = labels.length ? labels.join(' · ') : '전체 보고';
    if (cnt) { cnt.textContent = String(labels.length); cnt.hidden = !labels.length; }
    box.classList.toggle('has-filter', labels.length > 0);
  }
  function renderReports() {
    if (!D.repList) return;
    S.reports=workspaceItems(allReports());
    if(D.repSource)D.repSource.value=S.reportSource;
    if(D.repVersion)D.repVersion.value=S.reportVersion;
    if(D.repSourceNote)D.repSourceNote.textContent=ledgerScope()&&S.api.state==='ok'?'서버 조회 범위 최대 100건 · 파일·화면 집계 별도':'서버 보고 미확인 · 표시된 기록만 조회';
    var cats = {};
    S.reports.forEach(function (r) { cats[r.category] = (cats[r.category] || 0) + 1; });
    if (D.repFilters) {
      var chips = reportCategoryChips(cats);
      D.repFilters.innerHTML = chips.map(function (c) {
        var n = c === '전체' ? S.reports.length : (cats[c] || 0);
        return '<button type="button" class="lfilter' + (S.cat === c ? ' is-on' : '') + '" data-cat="' + esc(c) + '" aria-pressed="' + (S.cat === c) + '">' +
          esc(c) + '<span>' + n + '</span></button>';
      }).join('');
    }
    /* V6.23: 발신자(작성자) 필터 — 전체 / 대표 지시 / AI별 */
    if (D.repSenders) {
      var byAuthor = {};
      S.reports.forEach(function (r) { var k = String(r.authorId || ''); byAuthor[k] = (byAuthor[k] || 0) + 1; });
      var owner = ownerId();
      var list = [{ id: '', label: '전체', n: S.reports.length }];
      if (byAuthor[owner]) list.push({ id: '__owner', label: '대표 지시', n: byAuthor[owner] });
      Object.keys(byAuthor).forEach(function (id) {
        if (!id || id === owner) return;
        var m = memberOf(id);
        list.push({ id: id, label: m ? m.name : (id === 'system' ? '시스템' : id), n: byAuthor[id] });
      });
      D.repSenders.innerHTML = '<span class="ldg-senders__k">작성자</span>' + list.map(function (c) {
        return '<button type="button" class="lfilter' + (S.author === c.id ? ' is-on' : '') + '" data-author="' + esc(c.id) + '" aria-pressed="' + (S.author === c.id) + '">' +
          esc(c.label) + '<span>' + c.n + '</span></button>';
      }).join('');
    }
    var q = String(S.q || '').trim().toLowerCase();
    var owner = ownerId();
    paintReportFilterBox();
    var list = S.reports.filter(function (r) {
      if(!reportVisible(r,S.reportSource,S.reportVersion))return false;
      if(S.unreadOnly&&S.local.read[r.id])return false;
      if(S.linkTask!=null&&String(r.taskId)!==S.linkTask)return false;
      if (S.cat !== '전체' && r.category !== S.cat) return false;
      if (S.author === '__owner' && String(r.authorId) !== owner) return false;
      if (S.author && S.author !== '__owner' && String(r.authorId) !== S.author) return false;
      if (!q) return true;
      return [r.title, r.taskId, r.category, r.body.join(' '), (memberOf(r.authorId) || {}).name].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    if (D.repMatch) {
      var filtering = !!q || (S.cat && S.cat !== '전체') || !!S.author || !!S.reportSource || !!S.reportVersion || !!S.unreadOnly;
      D.repMatch.textContent = filtering ? '검색 ' + list.length + '건 / 전체 ' + S.reports.length + '건' : '전체 ' + S.reports.length + '건';
    }
    if (!list.length) {
      D.repList.innerHTML = '<p class="ldg-empty">' + (S.unreadOnly && !q && S.cat === '전체' && !S.author && !S.reportSource && !S.reportVersion ? '안 읽은 보고가 없습니다. 필터를 지우면 전체 ' + S.reports.length + '건을 볼 수 있어요.' : '조건에 맞는 보고가 없습니다.' + (q ? ' 검색어: “' + esc(S.q) + '”' : '') + (S.author ? ' · 작성자 필터: “' + esc(S.author === '__owner' ? '대표 지시' : (memberOf(S.author) || {}).name || S.author) + '”' : '')) +
        '<br><button type="button" class="btn btn--sm ldg-search__empty-clear" data-clear-report-filter>검색·필터 지우기</button></p>';
    } else {
      D.repList.innerHTML = list.map(reportCard).join('');
    }
    if(S.linkTask!=null){var filter=document.createElement('div');filter.className='hq-workflow-actions';filter.innerHTML='<small>업무 #'+esc(S.linkTask)+' · 연결된 항목 '+list.length+'건</small><button type="button" data-clear-task-filter>전체 보기</button>';D.repList.prepend(filter);}
    visibleReports=list.slice();D.repList.insertAdjacentHTML('afterbegin',batchToolbar(list));
    bindAvatarFallback(D.repList);
    paintBadges();
    renderReportDetail();
  }

  function reportCard(r) {
    var a = memberOf(r.authorId);
    var unread = !S.local.read[r.id];
    return '<article class="rep' + (unread ? ' is-unread' : '') + (S.selReport === r.id ? ' is-open' : '') + '" data-report="' + esc(r.id) + '">' +
      '<button type="button" class="rep__btn" data-open-report="' + esc(r.id) + '" aria-label="' + esc(r.title) + ' 열기">' +
        '<span class="rep__top"><span class="lchip lchip--cat" data-cat="' + esc(r.category) + '">' + esc(r.category) + '</span>' +
          (unread ? '<span class="rep__new">안 읽음</span>' : '') +
          '<time>' + esc(fmtDate(r.updatedAt)) + '</time></span>' +
        '<b class="rep__title">' + esc(r.title) + '</b>' +
        '<span class="rep__meta">' + (a ? esc(a.name) : (r.source === 'state' ? '자동 집계' : '시스템')) +
          (r.taskId ? ' · <code>' + esc(r.taskId) + '</code>' : '') +
          ' · ' + (r.source === 'server' ? '서버' : r.source === 'workspace' ? '파일' : r.source === 'state' ? '화면 집계' : '시스템') + ' · '+esc(r.version&&r.versionRecorded!==false?r.version:'버전 미등록')+'</span>' +
      '</button></article>';
  }

  function renderReportDetail() {
    if (!D.repDetail) return;
    var r = S.reports.filter(function (x) { return x.id === S.selReport; })[0];
    if (!r) {
      D.repDetail.innerHTML = '<p class="org-detail__empty">보고를 고르면 본문이 여기에 표시됩니다. 읽음 상태는 이 브라우저에 저장됩니다.</p>';
      return;
    }
    var a = memberOf(r.authorId);
    D.repDetail.innerHTML =
      /* V6.62: 좁은 화면에서만 보이는 「목록으로」 — 넓은 화면은 목록이 늘 옆에 있어 필요 없다(CSS 가 숨긴다). */
      '<button type="button" class="repd__back" data-report-back aria-label="자료실 목록으로 돌아가기">‹ 목록으로</button>' +
      '<div class="repd__top"><span class="lchip lchip--cat" data-cat="' + esc(r.category) + '">' + esc(r.category) + '</span>' + statusChip(r) + '</div>' +
      '<h3 class="repd__title">' + esc(r.title) + '</h3>' +
      '<div class="repd__meta"><span>작성 ' + esc(a ? a.name : (r.source === 'state' ? '화면 자동 집계' : '시스템')) + '</span>' +
        '<span>' + esc(fmtDate(r.updatedAt)) + '</span>' +
        (r.taskId ? '<span>업무 <code>' + esc(r.taskId) + '</code></span>' : '') + taskLink(r.taskId) + '</div>' +
      '<div class="repd__body">' + r.body.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' + reportQaActions(r) + versionReview(r) +
      ((r.attachments || []).length ? '<h4 class="ldg-sub ldg-sub--sm">첨부</h4><ul class="ldg-files">' +
        r.attachments.map(function (f) {
          return '<li><span class="ldg-file__n">' + esc(f.name || f.path) + '</span>' +
            (f.path ? '<button type="button" class="linkbtn" data-open-file="' + esc(f.path) + '">열기</button>' : '') + '</li>';
        }).join('') + '</ul>' : '') +
      (r.source === 'state' ? '<p class="repd__note">이 보고는 AI가 작성한 문서가 아니라 현재 화면 데이터를 집계한 값입니다.</p>' : '') +
      (r.source === 'workspace' ? '<p class="repd__note">출처: <code>' + esc((r.attachments[0] || {}).path || 'office/workspace') + '</code> · 공개 GitHub 에 원본을 올리지 않는 규칙을 따릅니다.</p>' : '');
  }

  /* ── 렌더: 자료실 ─────────────────────────────────────── */
  function renderArtifacts() {
    if(!D.artList)return;
    D.artList.innerHTML='<p class="note">서버에 저장한 원본은 통합 자료실에서 확인하세요.</p><button type="button" class="btn btn--primary" data-results-open>자료실 열기 · 등록 · 다운로드</button><details><summary>기존 공개 검수 문서 목록</summary>'+((S.ws&&S.ws.items)||[]).map(function(it){return '<article class="art"><b>'+esc(it.title)+'</b><small> · '+esc(it.version)+'</small><div class="art__meta">'+esc(it.stage_label||it.stage)+'</div><button class="btn btn--sm" type="button" data-open-file="'+esc(it.path)+'">공개 문서 열기</button></article>';}).join('')+'</details>';
  }

  /* ── 권한 가드 ─────────────────────────────────────────── */
  function findItem(id) {
    return approvalItems().concat(S.scope===ledgerScope()?S.serverReports||[]:[]).find(function(x){return x.id===id;})||null;
  }
  function qaActionAllowed(item){return !!item&&['qa_pending','submitted'].includes(item.status)&&(!ledgerScope()||(item.source==='server'&&S.api.state==='ok'))&&!guardQa(item);}
  function decisionActionAllowed(item){return !!item&&item.kind==='approval'&&(!ledgerScope()||(item.source==='server'&&S.api.state==='ok'))&&!guardApprove(item);}
  function reportQaActions(r){return r.kind==='report'&&qaActionAllowed(r)?'<div class="hq-workflow-actions"><button type="button" class="btn btn--sm" data-qa="pass" data-id="'+esc(r.id)+'">QA 통과</button><button type="button" class="btn btn--sm" data-qa="fail" data-id="'+esc(r.id)+'">QA 반려</button></div>':'';}
  function localIdOf(item) { return item && item.source === 'local' ? item.id : null; }
  function mutateLocal(id, fn) {
    var it = S.local.items.filter(function (x) { return x.id === id; })[0];
    if (!it) return null;
    fn(it);
    saveLocal();
    render();
    return it;
  }
  function guardQa(item) {
    if(ledgerScope()&&(!S.serverActor||S.scope!==ledgerScope()))return '서버 역할 인증을 확인해 주세요.';
    if(!['qa_pending','submitted'].includes(item.status))return '검수 대기 상태가 아닙니다.';
    if (S.actor === item.authorId) return '403 · 작성자는 자기 산출물의 QA 를 할 수 없습니다. 검수자(' +
      ((memberOf(item.reviewerId) || {}).name || item.reviewerId || '미정') + ')가 검수합니다.';
    if (!item.reviewerId) return '검수자가 지정되지 않은 안건입니다. 검수자를 먼저 지정해 주세요.';
    if (S.actor !== item.reviewerId) return '403 · 독립 QA 는 검수자(' + ((memberOf(item.reviewerId) || {}).name || item.reviewerId) + ')만 수행할 수 있습니다.';
    return '';
  }
  function guardApprove(item) {
    if(ledgerScope()&&(!S.serverActor||S.scope!==ledgerScope()||S.serverActor.role!=='owner'))return '서버 대표 역할 인증이 필요합니다.';
    if (!isOwnerActor()) return '403 · 최종 승인은 대표(김지훈)만 할 수 있습니다. 현재 행위자: ' + actorName();
    if (!(item.qa && item.qa.state === 'passed')) return '422 · 독립 QA 를 통과해야 결재할 수 있습니다.';
    if (item.status === 'approved' || item.status === 'archived') return '409 · 이미 승인된 버전입니다. 새 버전을 상신해 주세요.';
    if (item.status !== 'approval_pending') return '409 · 지금은 결재 대기 상태가 아닙니다(' + item.status + ').';
    return '';
  }

  /* ── 결정 처리 ─────────────────────────────────────────── */
  function openDecision(mode, id) {
    var item = findItem(id);
    if (!item) return;
    var map = {
      approve: { t: '승인', d: '승인하면 이 버전으로 고정됩니다. 실제 업무 완료는 서버 동기화 결과를 확인해야 합니다.', req: false, cls: 'primary' },
      reject: { t: '반려', d: '반려 사유를 반드시 적어 주세요. 사유와 함께 진행 단계로 돌아갑니다.', req: true, cls: 'danger' },
      supplement: { t: '보완 요청', d: '보완할 점을 적어 주세요. 작성자가 새 버전으로 다시 상신합니다.', req: true, cls: '' },
      qa_fail: { t: 'QA 반려', d: '재현 절차와 실패 항목을 적어 주세요. 작성자가 보완 후 재상신합니다.', req: true, cls: 'danger' }
    };
    var m = map[mode];
    if (!m) return;
    if(mode==='qa_fail'?!qaActionAllowed(item):!decisionActionAllowed(item)){toast('현재 계정 또는 업무 상태에서는 처리할 수 없습니다.');return;}
    S.pendingDecision = { mode: mode, id: id };
    if (D.decTitle) D.decTitle.textContent = m.t + ' · ' + item.title;
    if (D.decHint) D.decHint.textContent = m.d;
    if (D.decReason) { D.decReason.value = ''; D.decReason.placeholder = m.req ? '사유 (필수)' : '메모 (선택)'; }
    if (D.decSubmit) {
      D.decSubmit.textContent = m.t;
      D.decSubmit.className = 'btn ' + (m.cls === 'danger' ? 'btn--danger' : 'btn--primary');
    }
    if (D.decErr) D.decErr.hidden = true;
    if (D.decDialog && D.decDialog.showModal) D.decDialog.showModal();
    setTimeout(function () { if (D.decReason) D.decReason.focus(); }, 40);
  }

  function submitDecision() {
    if(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly()){toast(HQReadonlyGuard.blockedMessage());return;}
    var p = S.pendingDecision;
    if (!p) return;
    var item = findItem(p.id);
    if (!item) return;
    var reason = (D.decReason && D.decReason.value || '').trim();
    var err = '';
    if (p.mode === 'approve' || p.mode === 'reject' || p.mode === 'supplement') err = guardApprove(item);
    else if (p.mode === 'qa_fail') err = guardQa(item);
    if (err) { showDecErr(err); return; }
    if ((p.mode === 'reject' || p.mode === 'supplement' || p.mode === 'qa_fail') && !reason) {
      showDecErr('사유를 입력해야 합니다.'); return;
    }
    var call = null;
    if(ledgerScope()&&(item.source!=='server'||S.api.state!=='ok')){showDecErr('운영 모드에서는 서버에서 확인된 결재만 처리할 수 있습니다.');return;}
    if (item.source === 'server' && S.api.state === 'ok') {
      var payload = {
        decision: p.mode === 'qa_fail' ? 'qa_failed' : p.mode,
        reason: reason,
        version: item.version,
        idem_key: item.id + ':' + item.version + ':' + p.mode
      };
      var path = p.mode === 'qa_fail'
        ? '/api/reports/' + encodeURIComponent(item.rawId) + '/qa'
        : '/api/reports/' + encodeURIComponent(item.rawId) + '/decision';
      if(p.mode==='qa_fail')payload={result:'failed',note:reason,version:item.version,idem_key:payload.idem_key};
      call = HQDB.officeRequest(p.mode==='qa_fail'?'PATCH':'POST', path, payload);
    }
    var finish = function (serverNote) {
      if (item.source === 'local') {
        mutateLocal(item.id, function (it) {
          if (p.mode === 'approve') { it.status = 'approved'; it.approvedAt = nowIso(); pushHistory(it, S.actor, '승인', reason || '승인'); }
          else if (p.mode === 'reject') { it.status = 'rejected'; it.rejectReason = reason; pushHistory(it, S.actor, '반려', reason); }
          else if (p.mode === 'supplement') { it.status = 'supplement'; it.rejectReason = reason; pushHistory(it, S.actor, '보완 요청', reason); }
          else if (p.mode === 'qa_fail') { it.qa = { state: 'failed', reviewerId: S.actor, at: nowIso(), note: reason }; it.status = 'qa_failed'; pushHistory(it, S.actor, 'QA 반려', reason); }
        });
      } else {
        /* 파일 카탈로그·서버 항목은 브라우저에서 원본을 바꿀 수 없다 — 기록만 남긴다 */
        S.local.items.push(mirrorDecision(item, p.mode, reason));
        saveLocal();
        render();
      }
      if (D.decDialog) D.decDialog.close();
      toast((p.mode === 'approve' ? '승인' : p.mode === 'reject' ? '반려' : p.mode === 'supplement' ? '보완 요청' : 'QA 반려') +
        ' 처리했습니다 · ' + (serverNote || '이 브라우저 기록'));
      S.pendingDecision = null;
    };
    if (call) {
      var writeScope=ledgerScope(),writeEpoch=S.scopeEpoch||0;
      call.then(function (res) {
        if(writeScope!==ledgerScope()||writeEpoch!==(S.scopeEpoch||0))return;
        var rep = res && (res.report || res);
        if(!rep||String(rep.id)!==String(item.rawId))throw new Error('서버 결재 ID 확인 실패');
        upsertServer(rep);
        if (D.decDialog) D.decDialog.close();
        toast((p.mode === 'approve' ? '승인' : p.mode === 'reject' ? '반려' : p.mode === 'supplement' ? '보완 요청' : 'QA 반려') +
          ' 처리했습니다 · 서버 기록');
        S.pendingDecision = null;
        render();
      }).catch(function (e) {
        if(writeScope!==ledgerScope()||writeEpoch!==(S.scopeEpoch||0))return;
        showDecErr('서버 처리 실패 · ' + (e.status ? 'HTTP ' + e.status + ' · ' : '') + (e.message || e));
      });
    } else {
      finish();
    }
  }

  function mirrorDecision(item, mode, reason) {
    var base = {
      id: 'mirror:' + item.id + ':' + mode + ':' + Date.now().toString(36),
      kind: 'approval', taskId: item.taskId, title: item.title + ' · 처리 기록 (파일 미변경)',
      authorId: item.authorId, reviewerId: item.reviewerId, dept: item.dept, version: item.version,
      status: mode === 'approve' ? 'approved' : mode === 'qa_fail' ? 'qa_failed' : mode === 'supplement' ? 'supplement' : 'rejected',
      qa: item.qa || { state: 'none' }, body: ['원본 항목: ' + item.id], attachments: item.attachments || [],
      history: (item.history || []).concat([{ at: nowIso(), actor: S.actor, action: mode, note: reason || '' }]),
      createdAt: nowIso(), updatedAt: nowIso(), source: 'local', mirrorOf: item.id
    };
    return base;
  }

  function showDecErr(msg) {
    if (!D.decErr) { toast(msg); return; }
    D.decErr.hidden = false;
    D.decErr.textContent = msg;
  }

  /* ── QA ───────────────────────────────────────────────── */
  function qaPass(id) {
    var item = findItem(id);
    if (!item) return;
    var err = guardQa(item);
    if (err) { toast(err); return; }
    if(ledgerScope()&&(item.source!=='server'||S.api.state!=='ok')){toast('운영 모드에서는 서버 검수만 가능합니다.');return;}
    var act = function () {
      if (item.source === 'local') {
        mutateLocal(id, function (it) {
          it.qa = { state: 'passed', reviewerId: S.actor, at: nowIso(), note: '독립 QA 통과' };
          it.status = 'approval_pending';
          pushHistory(it, S.actor, 'QA 통과', '결재 대기로 상신');
        });
      } else {
        S.local.items.push(mirrorDecision(item, 'qa_pass', '독립 QA 통과'));
        saveLocal(); render();
      }
      toast('QA 통과 · 결재 대기로 올렸습니다');
    };
    if (item.source === 'server' && S.api.state === 'ok') {
      var qaScope=ledgerScope(),qaEpoch=S.scopeEpoch||0;
      HQDB.officeRequest('PATCH', '/api/reports/' + encodeURIComponent(item.rawId) + '/qa', {
        result: 'passed', version: item.version, idem_key: item.id + ':' + item.version + ':qa'
      }).then(function (res) {
        var rep = res && (res.report || res);
        if(qaScope!==ledgerScope()||qaEpoch!==(S.scopeEpoch||0))return;
        if(!rep||String(rep.id)!==String(item.rawId)||!rep.qa||rep.qa.state!=='passed')throw new Error('서버 검수 결과 확인 실패');
        upsertServer(rep);
        render();
        toast('QA 통과 · 서버에 기록했습니다');
      }).catch(function (e) { if(qaScope===ledgerScope()&&qaEpoch===(S.scopeEpoch||0))toast('서버 QA 처리 실패 · '+(e.message||e)); });
    } else act();
  }

  function resubmit(id) {
    var item = findItem(id);
    if (!item) return;
    if (S.actor !== item.authorId) { toast('403 · 작성자만 재상신할 수 있습니다. 현재: ' + actorName()); return; }
    if (item.source !== 'local') { toast('파일 카탈로그 항목은 브라우저에서 새 버전을 만들 수 없습니다. office/workspace 에 새 파일을 등록해 주세요.'); return; }
    mutateLocal(id, function (it) {
      var n = parseInt(String(it.version).replace(/[^0-9]/g, ''), 10) || 1;
      it.version = 'v' + (n + 1);
      it.status = 'qa_pending';
      it.qa = { state: 'pending', reviewerId: it.reviewerId, note: '재상신 · QA 대기' };
      if (it.rejectReason) it.prevRejectReason = it.rejectReason;
      it.rejectReason = '';
      pushHistory(it, S.actor, '재상신', '버전 ' + it.version);
    });
    toast('새 버전으로 재상신했습니다');
  }

  /* ── 상신 ─────────────────────────────────────────────── */
  function submitApproval(e) {
    if (e) e.preventDefault();
    if(window.HQReadonlyGuard&&HQReadonlyGuard.isReadOnly()){toast(HQReadonlyGuard.blockedMessage());return;}
    if (!D.form) return;
    var title = (D.form.title.value || '').trim();
    if (!title) { toast('제목을 입력해 주세요'); D.form.title.focus(); return; }
    var author = D.form.author.value || ownerId();
    var reviewer = D.form.reviewer.value || '';
    if (!reviewer) { toast('검수자를 골라 주세요'); return; }
    if (reviewer === author) { toast('작성자와 검수자는 달라야 합니다'); return; }
    var att = D.form.attach.value;
    var attachments = [];
    if (att) {
      var it = ((S.ws && S.ws.items) || []).filter(function (x) { return x.path === att; })[0];
      if (it) attachments.push({ name: it.path.split('/').pop(), path: it.path, sha256: it.sha256, bytes: it.bytes });
    }
    var payload = {
      kind: 'approval', task_id: (D.form.taskId.value || '').trim() || ('TASK-' + (12 + S.local.seq)),
      title: title, author_id: author, reviewer_id: reviewer, dept: (D.form.dept.value || '').trim(),
      version: 'v1', category: '진행',
      body: [(D.form.note.value || '').trim()].filter(Boolean),
      artifact_refs: attachments.map(function (a) { return a.path; }),
      idem_key: 'ui:' + author + ':' + Date.now().toString(36)
    };
    if(ledgerScope()&&S.api.state!=='ok'){toast('서버 보고 API 미연결 · 초안을 보존합니다.');return;}
    if (S.api.state === 'ok' && HQDB.officeRequest) {
      if(!S.serverActor||S.scope!==ledgerScope()){toast('서버 역할 인증을 확인해 주세요.');return;}
      if(!D.form.taskId.value.trim()){toast('운영 상신은 실제 업무 ID를 입력해 주세요.');return;}
      var createScope=ledgerScope(),createEpoch=S.scopeEpoch||0;
      HQDB.officeRequest('POST', '/api/reports', payload).then(function (res) {
        if(createScope!==ledgerScope()||createEpoch!==(S.scopeEpoch||0))return;
        var rep = res && (res.report || res);
        if(!rep||!rep.id||String(rep.task_id)!==String(payload.task_id))throw new Error('서버 보고·업무 ID 확인 실패');
        upsertServer(rep);
        if (D.form.el) D.form.el.reset();
        if (D.form.author) D.form.author.value = author;
        if (D.form.reviewer) D.form.reviewer.value = reviewer;
        render();
        toast('서버에 상신했습니다 · ' + (rep && rep.id ? rep.id : '접수'));
      }).catch(function (e) {
        if(createScope!==ledgerScope()||createEpoch!==(S.scopeEpoch||0))return;
        toast('서버 상신 실패 · ' + (e.status ? 'HTTP ' + e.status + ' · ' : '') + (e.message || e));
      });
      return;
    }

    var id = 'local:' + uid();
    var now = nowIso();
    var item = {
      id: id, kind: 'approval', taskId: (D.form.taskId.value || '').trim() || ('TASK-' + (12 + S.local.seq)),
      title: title, authorId: author, reviewerId: reviewer, dept: (D.form.dept.value || '').trim(),
      version: 'v1', status: 'qa_pending',
      qa: { state: 'pending', reviewerId: reviewer, note: '독립 QA 대기' },
      body: [(D.form.note.value || '').trim()].filter(Boolean),
      attachments: attachments,
      history: [{ at: now, actor: author, action: '결재 상신', note: '로컬 기록 · 서버 미전송' }],
      createdAt: now, updatedAt: now, source: 'local', delivery: 'local'
    };
    S.local.seq += 1;
    S.local.items.unshift(item);
    saveLocal();
    if (D.form.el) D.form.el.reset();
    if (D.form.author) D.form.author.value = author;
    if (D.form.reviewer) D.form.reviewer.value = reviewer;
    render();
    toast('결재함에 상신했습니다 · 이 브라우저 기록 (서버 미전송)');
  }

  /* ── 이벤트 ───────────────────────────────────────────── */
  function renderCore() {
    paintBadges();
    renderApprovals();
    renderReports();
    renderArtifacts();
  }

  /* 카탈로그가 준비되면 상신 폼의 첨부 목록을 먼저 채운 뒤 그린다 */
  function render() {
    resetScope();
    fillAttachOptions();
    renderCore();
    /* 결재·보고가 바뀌면 사옥 퀵 핀과 브리핑의 실시간 카운트도 같은 순간에 맞춘다 */
    if (window.HQBrief && HQBrief.refresh) { try { HQBrief.refresh(); } catch (e) {} }
    if (window.HQFresh) { try { HQFresh.paint(); } catch (e) {} }
    if (window.HQAIReport && HQAIReport.refresh) { try { HQAIReport.refresh(); } catch (e) {} }
  }

  function bind() {
    if(D.apprPhase)D.apprPhase.addEventListener('change',function(){S.approvalPhase=D.apprPhase.value;renderApprovals();});
    if(D.apprFilterSource)D.apprFilterSource.addEventListener('change',function(){S.approvalSource=D.apprFilterSource.value;renderApprovals();});
    if(D.repSource)D.repSource.addEventListener('change',function(){S.reportSource=D.repSource.value;S.selReport=null;renderReports();});
    if(D.repVersion)D.repVersion.addEventListener('change',function(){S.reportVersion=D.repVersion.value;S.selReport=null;renderReports();});
    if (D.apprList) {
      D.apprList.addEventListener('click', function (e) {
        if(handleTaskLink(e))return;
        var qa = e.target.closest('[data-qa]');
        if (qa) {
          if (qa.dataset.qa === 'pass') qaPass(qa.dataset.id);
          else openDecision('qa_fail', qa.dataset.id);
          return;
        }
        var dec = e.target.closest('[data-decide]');
        if (dec) { openDecision(dec.dataset.decide, dec.dataset.id); return; }
        var hist = e.target.closest('[data-hist]');
        if (hist) {
          var card = hist.closest('.appr');
          var box = card && card.querySelector('.appr__hist');
          if (!box) return;
          box.hidden = !box.hidden;
          hist.setAttribute('aria-expanded', String(!box.hidden));
          return;
        }
        var rs = e.target.closest('[data-resubmit]');
        if (rs) { resubmit(rs.dataset.resubmit); return; }
        var open = e.target.closest('[data-open-file]');
        if (open) openFile(open.dataset.openFile);
      });
    }
    if (D.repFilters) {
      D.repFilters.addEventListener('click', function (e) {
        var b = e.target.closest('[data-cat]');
        if (!b) return;
        S.cat = b.dataset.cat;
        S.linkTask=null;
        renderReports();
      });
    }
    if (D.repSearch) {
      var composing = false;
      D.repSearch.addEventListener('compositionstart', function () { composing = true; });
      D.repSearch.addEventListener('compositionend', function () { composing = false; S.q = D.repSearch.value; S.linkTask = null; renderReports(); });
      D.repSearch.addEventListener('input', function (e) {
        if (composing || (e && e.isComposing)) return;
        S.q = D.repSearch.value;
        S.linkTask=null;
        renderReports();
      });
      D.repSearch.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && D.repSearch.value) { e.preventDefault(); e.stopPropagation(); clearReportFilters(true); }
      });
    }
    if (D.repSenders) {
      D.repSenders.addEventListener('click', function (e) {
        var b = e.target.closest('[data-author]');
        if (!b) return;
        S.author = b.getAttribute('data-author') || '';
        S.linkTask = null;
        renderReports();
      });
    }
    if (D.repLatest) D.repLatest.addEventListener('click', openLatestReport);
    if (D.repUnreadToggle) D.repUnreadToggle.addEventListener('click', function () { S.unreadOnly = !S.unreadOnly; renderReports(); });
    if (!document.__hqReportsShortcutV623 && document.addEventListener) {
      document.__hqReportsShortcutV623 = true;
      document.addEventListener('keydown', function (e) {
        var view = document.getElementById('viewReports');
        if (!view || !view.getClientRects || !view.getClientRects().length) return;
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k') {
          if (e.defaultPrevented) return;
          var active = document.activeElement;
          if (active && active !== document.body && active.matches && active.matches('textarea,input,[contenteditable=true]')) return;
          if (!D.repSearch) return;
          e.preventDefault();
          D.repSearch.focus();
          D.repSearch.select();
        }
      });
    }
    if (D.repList) {
      D.repList.addEventListener('click', function (e) {
        if(e.target.closest('[data-read-visible]')){batchRead();return;}
        if(e.target.closest('[data-undo-read]')){undoBatch();return;}
        if(e.target.closest('[data-clear-task-filter]')){S.linkTask=null;renderReports();return;}
        if(e.target.closest('[data-clear-report-filter]')){clearReportFilters(true);return;}
        var open = e.target.closest('[data-open-report]');
        if (!open) return;
        openReport(open.dataset.openReport);
      });
    }
    if (D.repDetail) {
      D.repDetail.addEventListener('change',function(e){if(!e.target.matches('[data-version-choice]'))return;var a=S.reports.find(function(r){return r.id===S.selReport;}),b=comparableReports(a,S.reports).find(function(r){return r.id===e.target.value;}),out=D.repDetail.querySelector('[data-version-result]');if(out)out.innerHTML=b?compareRecords(a,b):'';});
      D.repDetail.addEventListener('click', function (e) {
        if(e.target.closest('[data-report-back]')){backToReportList();return;}
        if(handleTaskLink(e))return;
        var qa=e.target.closest('[data-qa]');if(qa){if(qa.dataset.qa==='pass')qaPass(qa.dataset.id);else openDecision('qa_fail',qa.dataset.id);return;}
        var open = e.target.closest('[data-open-file]');
        if (open) openFile(open.dataset.openFile);
      });
    }
    if (D.artList) {
      D.artList.addEventListener('click', function (e) {
        var open = e.target.closest('[data-open-file]');
        if (open) openFile(open.dataset.openFile);
        var cp = e.target.closest('[data-copy]');
        if (cp) copyText(cp.dataset.copy);
      });
    }
    var refreshBtn = $('#ledgerRefresh');
    if (refreshBtn) refreshBtn.addEventListener('click', function () { load().then(function () { toast('결재함·보고함을 새로 불러왔습니다'); }); });
    if (D.actor) {
      D.actor.addEventListener('change', function () {
        S.actor = D.actor.value;
        if (D.actorHint) D.actorHint.textContent = actorHint();
        renderApprovals();
      });
    }
    if (D.form && D.form.el) {
      D.form.el.addEventListener('submit', submitApproval);
    }
    if (D.decDialog) {
      D.decDialog.addEventListener('click', function (e) {
        if (e.target === D.decDialog) D.decDialog.close();
      });
    }
    if (D.decSubmit) D.decSubmit.addEventListener('click', submitDecision);
    if (D.decCancel) D.decCancel.addEventListener('click', function () { if (D.decDialog) D.decDialog.close(); });
    var top = $('#decisionCloseTop');
    if (top) top.addEventListener('click', function () { if (D.decDialog) D.decDialog.close(); });
    // Native dialog cancel handles Escape on the topmost modal only.
    if(D.decDialog)D.decDialog.addEventListener('cancel',function(e){e.preventDefault();e.stopPropagation();D.decDialog.close();});
  }

  /* 명부가 바뀌면 행위자·기안자 선택 목록을 다시 채운다(선택값은 유지) */
  function refreshActors(list, owner) {
    list = list || [];
    var sig = (S.serverActor ? 'srv:' + S.serverActor.actor + ':' + S.serverActor.role + '|' : '') +
      list.map(function (m) { return m.id + ':' + m.name + ':' + m.role; }).join('|');
    if (refreshActors._sig === sig) return;
    refreshActors._sig = sig;
    var opts = list.map(function (m) {
      return '<option value="' + esc(m.id) + '">' + esc(m.name) + (m.id === owner ? ' (대표)' : '') + '</option>';
    }).join('');
    var has = function (id) { return list.some(function (m) { return m.id === id; }); };
    if (D.actor) {
      var keep = S.serverActor && has(S.serverActor.actor) ? S.serverActor.actor
        : (has(S.actor) ? S.actor : (has(owner) ? owner : (list[0] || {}).id || 'jihun'));
      D.actor.innerHTML = opts;
      D.actor.value = keep;
      D.actor.disabled = !!ledgerScope()||!!S.serverActor;
      S.actor = keep;
      if (D.actorHint) D.actorHint.textContent = actorHint();
    }
    if (D.form) {
      if (D.form.author) {
        var ka = has(D.form.author.value) ? D.form.author.value : (has(owner) ? owner : (list[0] || {}).id || 'jihun');
        D.form.author.innerHTML = opts;
        D.form.author.value = ka;
      }
      if (D.form.reviewer) {
        var kr = has(D.form.reviewer.value) ? D.form.reviewer.value : (has('pickle2') ? 'pickle2' : (list[0] || {}).id || '');
        D.form.reviewer.innerHTML = opts;
        D.form.reviewer.value = kr;
      }
    }
  }

  function actorHint() {
    var owner = (memberOf(ownerId()) || {}).name || '대표';
    if (S.serverActor) {
      var sm = memberOf(S.serverActor.actor);
      return '서버 인증: ' + (sm ? sm.name : S.serverActor.actor) + ' (' + (S.serverActor.role === 'owner' ? '대표 · 승인 가능' : '에이전트') + ') · 화면의 행위자 전환은 로컬 시험용이며, 서버 권한은 API 키로 판정합니다.';
    }
    if(ledgerScope())return '서버 역할 인증 미확인 · 결재·검수 작업은 차단됩니다.';
    return S.actor === ownerId()
      ? '현재 행위자: ' + owner + ' (대표) · 승인·반려 가능. 작성자 자체 QA 는 차단됩니다.'
      : '현재 행위자: ' + actorName() + ' · 승인 시 403 안내가 뜹니다(대표만 승인). 검수자라면 QA 를 수행할 수 있습니다.';
  }

  function taskLink(id){
    var st=D.opts.getState&&D.opts.getState(),task=(st&&st.tasks||[]).find(function(t){return String(t.id)===String(id);});
    return task?'<button type="button" class="linkbtn" data-ledger-task="'+esc(id)+'">업무 열기</button>':'';
  }
  function handleTaskLink(e){
    var b=e.target.closest('[data-ledger-task]');if(!b)return false;
    if(D.opts.onTask)D.opts.onTask(b.dataset.ledgerTask);return true;
  }
  function showTaskReports(id){
    S.linkTask=String(id);S.cat='전체';S.q='';S.author='';S.selReport=null;S.reportSource='';S.reportVersion='';S.unreadOnly=false;
    if(D.repSearch)D.repSearch.value='';
    if(D.opts.onNavigate)D.opts.onNavigate('reports','all');
    renderReports();
  }
  function draftForTask(task){
    if(!D.form||!task)return;
    if(D.form.title.value.trim()||D.form.taskId.value.trim()||D.form.note.value.trim()){toast('기존 결재 초안을 먼저 확인해 주세요.');return;}
    if(String(task.id).length>D.form.taskId.maxLength){toast('업무 ID 길이가 양식 범위를 초과합니다.');return;}
    D.form.taskId.value=String(task.id);D.form.title.value=String(task.title||'').slice(0,90);
    if(D.opts.onNavigate)D.opts.onNavigate('approval');
    var details=D.form.el.closest('details');if(details)details.open=true;
    D.form.title.focus();toast('업무 연결 결재 초안 · 아직 상신되지 않았습니다.');
  }
  function ledgerScope(){return window.HQDB&&HQDB.getMode&&HQDB.getMode()==='office_api'?JSON.stringify(HQDB.getConfig().office||{}):'';}
  function resetScope(){
    var scope=ledgerScope();if(S.scope===scope)return;
    batchUndo=null;visibleReports=[];S.scope=scope;S.scopeEpoch=(S.scopeEpoch||0)+1;S.generation++;S.serverReports=[];S.serverActor=null;S.selReport=null;S.pendingDecision=null;S.linkTask=null;S.api={state:scope?'idle':'local',status:0,detail:'연결 변경 · 보고 재조회 필요',at:null};
    S.approvalPhase='';S.approvalSource=scope?'server':'';S.reportSource='';S.reportVersion='';
    if(D.decDialog&&D.decDialog.open)D.decDialog.close();
    refreshActors._sig=null;refreshActors(members(),ownerId());
  }
  function openLinkedReport(rawId){
    resetScope();
    var id=String(rawId||'');if(!id)return;
    var known=(S.serverReports||[]).find(function(r){return r.rawId===id;});
    function show(r){S.linkTask=null;S.cat='전체';S.q='';S.author='';S.reportSource='';S.reportVersion='';S.unreadOnly=false;if(D.repSearch)D.repSearch.value='';if(D.opts.onNavigate)D.opts.onNavigate('reports','all');openReport(r.id);}
    if(known){show(known);return;}
    var scope=ledgerScope(),generation=S.generation;if(!scope){toast('서버 연결이 필요합니다.');return;}
    HQDB.officeRequest('GET','/api/reports/'+encodeURIComponent(id)).then(function(res){
      if(scope!==ledgerScope()||generation!==S.generation)return;
      var raw=res&&(res.report||res);if(!raw||String(raw.id)!==id)throw new Error('보고 ID 확인 실패');
      upsertServer(raw);show(fromServer(raw));
    }).catch(function(e){if(scope===ledgerScope()&&generation===S.generation)toast('보고 조회 실패 · '+String(e.message||e));});
  }
  function openReport(id) {
    S.selReport = id;
    if(batchUndo&&batchUndo.epoch===S.scopeEpoch){batchUndo.ids=batchUndo.ids.filter(function(x){return x!==id;});if(!batchUndo.ids.length)batchUndo=null;}
    if (!S.local.read[id]) { S.local.read[id] = nowIso(); saveLocal(); }
    renderReports();
    revealReportDetail();
  }

  /* V6.62: 본문이 목록 아래로 쌓이는 폭(≤1250px)에서는 보고를 눌러도 본문이 목록 끝에 있어
     화면에서는 아무 일도 일어나지 않은 것처럼 보였다. 본문으로 바로 옮겨 가고 본문 위에 「목록으로」를 둔다.
     바꾸는 것은 읽는 동작뿐이며 서버·기록에는 손대지 않는다. */
  function reportDetailStacked() {
    var list = D.repList, detail = D.repDetail;
    if (!list || !detail) return false;
    var l = list.getBoundingClientRect(), d = detail.getBoundingClientRect();
    if (!d.height && !d.width) return false;
    return d.top >= l.bottom - 4;
  }
  function prefersReducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches); } catch (e) { return false; }
  }
  function revealReportDetail() {
    if (!D.repDetail || !reportDetailStacked()) return;
    try { D.repDetail.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
    catch (e) { try { D.repDetail.scrollIntoView(true); } catch (e2) { return; } }
    try { D.repDetail.focus({ preventScroll: true }); } catch (e) {}
  }
  function backToReportList() {
    var card = null;
    if (D.repList && S.selReport) card = D.repList.querySelector('[data-report="' + String(S.selReport).replace(/"/g, '\\"') + '"]');
    if (!card && D.repList) card = D.repList.querySelector('.rep.is-open');
    if (!card) { if (D.repSearch) D.repSearch.focus(); return; }
    try { card.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
    catch (e) { try { card.scrollIntoView(); } catch (e2) {} }
    var btn = card.querySelector('[data-open-report]');
    if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); } }
  }

  function openFile(path) {
    var ref=typeof path==='string'?path:'';
    if(/^art_\d+$/.test(ref)){if(window.HQResults)HQResults.open(ref);else toast('자료실을 먼저 열어 주세요.');return;}
    var known=((S.ws&&S.ws.items)||[]).some(function(x){return x.path===ref;});
    if(!known||!/^office\/workspace\/(01_inbox|02_in_progress|03_approval_queue|04_archive)\/[\p{L}\p{N}_ .-]+\.md$/u.test(ref)){toast('등록된 공개 문서 또는 서버 자료 ID만 열 수 있습니다.');return;}
    if(D.opts.onOpenFile)D.opts.onOpenFile(ref);else window.open(encodeURI(ref),'_blank','noopener,noreferrer');
  }
  function copyText(t) {
    try {
      navigator.clipboard.writeText(t).then(function () { toast('복사했습니다'); }, function () { toast('복사 권한이 없습니다'); });
    } catch (e) { toast('복사할 수 없습니다'); }
  }

  /* ── 초기화 ───────────────────────────────────────────── */
  function init(opts) {
    D.opts = opts || {};
    D.apprList = $('#approvalList');
    D.apprSource = $('#apprSource');
    D.apprPhase=$('#approvalPhase');D.apprFilterSource=$('#approvalFilterSource');D.apprMatch=$('#approvalMatch');
    D.repSource=$('#reportFilterSource');D.repVersion=$('#reportFilterVersion');D.repSourceNote=$('#reportSourceNote');
    D.repList = $('#reportList');
    D.repFilters = $('#reportFilters');
    D.repSenders = $('#reportSenders');
    D.repMatch = $('#reportMatch');
    D.repLatest = $('#reportLatest');
    D.repSearch = $('#reportSearch');
    D.repFilterBox = $('#reportFilterBox');
    D.repUnreadToggle = $('#reportUnreadToggle');
    if (D.repFilterBox) {
      /* 필터 상자는 기본으로 접혀 목록이 먼저 보인다. 펼친 채로 쓰는 사람은 그 선택을 기억한다. */
      try { if (localStorage.getItem('pickle-hq:ledger:filter-open') === '1') D.repFilterBox.open = true; } catch (e) {}
      if (D.repFilterBox.addEventListener) D.repFilterBox.addEventListener('toggle', function () {
        try { localStorage.setItem('pickle-hq:ledger:filter-open', D.repFilterBox.open ? '1' : '0'); } catch (e) {}
      });
    }
    D.repDetail = $('#reportDetail');
    D.artList = $('#artifactList');
    D.actor = $('#ledgerActor');
    D.actorHint = $('#actorHint');
    D.decDialog = $('#decisionDialog');
    D.decTitle = $('#decisionTitle');
    D.decHint = $('#decisionHint');
    D.decReason = $('#decisionReason');
    D.decErr = $('#decisionErr');
    D.decSubmit = $('#decisionSubmit');
    D.decCancel = $('#decisionCancel');

    var membersList = members();
    if (D.actor) {
      D.actor.innerHTML = membersList.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + (m.id === ownerId() ? ' (대표)' : '') + '</option>';
      }).join('');
      D.actor.value = S.actor = ownerId();
    }
    if (D.actorHint) D.actorHint.textContent = actorHint();

    var formEl = $('#approvalForm');
    if (formEl) {
      D.form = {
        el: formEl,
        title: $('#apprTitle'), taskId: $('#apprTask'), author: $('#apprAuthor'), reviewer: $('#apprReviewer'),
        dept: $('#apprDept'), attach: $('#apprAttach'), note: $('#apprNote')
      };
      var optM = membersList.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>';
      }).join('');
      if (D.form.author) { D.form.author.innerHTML = optM; D.form.author.value = ownerId(); }
      if (D.form.reviewer) { D.form.reviewer.innerHTML = optM; D.form.reviewer.value = 'pickle2'; }
    }
    bind();
    return load();
  }

  /* 자료실·보고함에서 쓰는 카탈로그가 준비된 뒤 선택 목록을 채운다 */
  function fillAttachOptions() {
    if (!D.form || !D.form.attach) return;
    var items = (S.ws && S.ws.items) || [];
    D.form.attach.innerHTML = '<option value="">첨부 없음</option>' + items.map(function (it) {
      return '<option value="' + esc(it.path) + '">' + esc(it.task_id + ' ' + it.version + ' · ' + it.stage_label) + '</option>';
    }).join('');
  }

  window.HQLedger = {
    init: init,
    refreshActors: refreshActors,
    render: render,
    reload: load,
    counts: pendingCounts,
    unread: unreadCount,
    apiState: function () { return S.api; },
    reports: function () { return (S.serverReports || []).slice(); },
    openReport: openReport,
    setUnreadOnly: setUnreadOnly,
    openReportsUnread: openReportsUnread,
    openLinkedReport: openLinkedReport,
    showTaskReports: showTaskReports,
    draftForTask: draftForTask
  };
})();
