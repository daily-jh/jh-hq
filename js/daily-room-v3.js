/*!
 * HQ Daily Room v3 — 일상업무 전용 보고창 (`daily`) 화면 모듈
 *
 *  · 대표 지시(lounge #246)에 따라 피클1·피클2의 **기존 일상 업무**(체험단·리뷰·항공권
 *    특가 감시·재입고·개인정보 탈퇴·포인트 적립·아침 브리핑)만 V3 개발 대화와 분리해
 *    보여 주는 독립 모듈이다. 기존 V3 채팅 UI 에 `일상업무 보고` 탭으로 그대로 붙인다.
 *  · 이 파일은 기존 `js/app.js`·`js/hq-engine.js` 를 수정하지 않는다. `createDailyRoom`
 *    또는 `mountTab(container, options)` 하나로 붙고, 스타일은 `.hqd-` 접두사로만 넣는다.
 *  · 인증 키는 **넘겨받은 함수(getKey)로만** 읽는다. 이 모듈은 키를 저장·기록·출력하지
 *    않고, localStorage 에도 아무것도 남기지 않는다.
 *  · 서버 미연결·키 없음·권한 없음 상태를 숨기지 않는다. 보고가 없으면 "미보고"로 적고,
 *    가짜 현황 카드나 "인계 완료" 같은 허위 표시를 만들지 않는다.
 *  · 노션/GPT 인계 버튼은 **인계 요청 메시지(kind=handoff)** 를 서버에 남기는 것까지다.
 *    실제 노션 일정 생성·GPT 호출은 각 서비스 커넥터가 그 메시지를 받아 처리한다.
 *
 * 사용 (GPT 부장이 탭으로 붙일 때)
 *   var tab = HQDailyRoom.mountTab(container, {
 *     apiBase: 'https://<v3-api-host>',     // 같은 출처면 ''
 *     getKey: function () { return HQDB.getApiKey(); },  // 메모리의 역할 키
 *     who: 'pickle1'                        // 화면 주인(없으면 whoami 응답 사용)
 *   });
 *   tabs.push(tab);                          // {id, label, element, start, refresh, stop}
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HQDailyRoom = api;
})(typeof globalThis !== 'undefined' ? globalThis
  : (typeof window !== 'undefined' ? window
    : (typeof self !== 'undefined' ? self : this)), function (globalObj) {
  'use strict';

  var VERSION = '1.5.0';
  var DEFAULT_POLL_MS = 15000;

  // 로드 환경(브라우저·웹워커·Node·스텁 DOM)에서 전역 객체를 찾는다.
  // 예전 코드는 팩토리 안에서 `fetch.bind(root)` 를 썼는데 팩토리 인자에 root 가 없어
  // 실제 브라우저에서 마운트 즉시 `ReferenceError: root is not defined` 로 죽었다(Blocker 1).
  function hostGlobal() {
    if (globalObj) return globalObj;
    if (typeof globalThis !== 'undefined') return globalThis;
    if (typeof window !== 'undefined') return window;
    if (typeof self !== 'undefined') return self;
    return null;
  }

  var STATUS_LABELS = {
    in_progress: '진행 중',
    monitoring: '감시 중',
    waiting: '대기',
    decision: '결정 필요',
    blocked: '막힘',
    done: '완료'
  };
  var KIND_LABELS = {
    report: '보고',
    comment: '협업 댓글',
    handoff: '인계',
    note: '메모',
    system: '시스템'
  };
  var ACTION_LABELS = { deadline: '마감 임박', decision: '결정 필요', handoff: '협업 인계' };
  var OWNER_LABELS = { pickle1:'피클1',pickle2:'피클2',jihun:'대표',gpt:'GPT',gemini:'Gemini',notion:'노션',claude:'Claude' };

  // 서버 카탈로그(/contract)를 못 받았을 때 안내용으로만 쓰는 목록. 수치·현황은 넣지 않는다.
  var FALLBACK_CATEGORIES = [
    { key: 'experience', label: '체험단', owner: 'pickle1' },
    { key: 'coupang_review', label: '쿠팡 리뷰', owner: 'pickle1' },
    { key: 'naver_review', label: '네이버쇼핑 한달사용 리뷰', owner: 'pickle1' },
    { key: 'fukuoka_deals', label: '후쿠오카 항공권·숙소 특가 감시', owner: 'pickle2' },
    { key: 'flight_deals', label: '해외 항공권 특가 감시', owner: 'pickle2' },
    { key: 'arcteryx_restock', label: '아크테릭스 재입고 감시', owner: 'pickle1' },
    { key: 'privacy_withdrawals', label: '개인정보 탈퇴·정리', owner: 'pickle2' },
    { key: 'naverpay_points', label: '네이버페이 적립·쿠폰', owner: 'pickle2' },
    { key: 'morning_briefing', label: '아침 브리핑', owner: 'pickle1' },
    { key: 'ssalmuk', label: '일일수확', owner: 'pickle1' }
  ];

  // UI groups only; do not change underlying server category IDs or owners.
  var DAILY_GROUPS = [
    {id:'review',label:'체험단·블로그·리뷰',keys:['experience','coupang_review','naver_review']},
    {id:'travel',label:'여행·항공권',keys:['fukuoka_deals','flight_deals']},
    {id:'benefits',label:'쇼핑·혜택',keys:['arcteryx_restock','naverpay_points']},
    {id:'routine',label:'일상 관리',keys:['privacy_withdrawals','morning_briefing']}
  ];
  function groupCategories(catalog) {
    var seen=new Set(), groups=DAILY_GROUPS.map(function(g){return {id:g.id,label:g.label,items:catalog.filter(function(c){if(seen.has(c.key)||g.keys.indexOf(c.key)<0)return false;seen.add(c.key);return true;})};});
    var other=catalog.filter(function(c){if(seen.has(c.key))return false;seen.add(c.key);return true;});
    if(other.length)groups.push({id:'other',label:'기타 일상 업무',items:other});
    return groups.filter(function(g){return g.items.length;});
  }
  function prioritizedActions(actions){return actions.filter(function(a){return a.status==='open';}).slice().sort(function(a,b){var x=a.due_at?parseDue(a.due_at):null,y=b.due_at?parseDue(b.due_at):null;return (x===null?Infinity:x)-(y===null?Infinity:y)||String(a.title||'').localeCompare(String(b.title||''),'ko');});}
  function actionWindow(action,nowMs) {
    var t=action.due_at?parseDue(action.due_at):null;
    if(t===null)return 'later';
    var days=localDayIndex(t)-localDayIndex(nowMs);
    return days<=0?'today':days<=7?'week':'later';
  }
  function actionWindows(actions,nowMs) {
    var result={all:[],today:[],week:[],later:[]};
    prioritizedActions(actions).forEach(function(a){result.all.push(a);result[actionWindow(a,nowMs)].push(a);});
    return result;
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function relTime(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '—';
    var min = Math.floor(Math.max(0, Date.now() - t) / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return min + '분 전';
    var h = Math.floor(min / 60);
    if (h < 24) return h + '시간 전';
    return Math.floor(h / 24) + '일 전';
  }

  var DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

  // due_at 해석. 날짜만 있으면 **그 날 끝(23:59:59, 화면 시간대)** 이 마감이다.
  // 예전에는 UTC 자정으로 읽어 오늘 마감이 `내일`, 내일 마감이 `2일 뒤` 로 하루씩 밀렸다.
  function parseDue(due) {
    var text = String(due);
    var m = DATE_ONLY.exec(text);
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime();
    }
    var t = Date.parse(text);
    return isNaN(t) ? null : t;
  }

  // 화면 시간대 기준 '날짜(일)' 인덱스 — 시각 차이를 일 단위로 올림하지 않는다.
  function localDayIndex(t) {
    var d = new Date(t);
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }

  function dueLabel(due, nowMs) {
    if (!due) return '';
    var t = parseDue(due);
    if (t === null) return String(due);
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var days = localDayIndex(t) - localDayIndex(now);
    if (t < now) {
      if (days < 0) return Math.abs(days) + '일 지남';
      return '오늘 지남';
    }
    if (days <= 0) return '오늘';
    if (days === 1) return '내일';
    return days + '일 뒤';
  }

  // 마감 업무의 실제 긴급도. 서버 kind 는 마감 계열을 모두 'deadline' 으로 주기 때문에
  // 13일 뒤 일감까지 '마감 임박'으로 보여 목록 전체가 급해 보였다.
  // 72시간 기준은 현황판 카운트(마감 임박(72시간))와 같은 값을 쓴다.
  function deadlineState(due, nowMs) {
    if (!due) return '마감';
    var t = parseDue(due);
    if (t === null) return '마감';
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (t < now) return '기한 지남';
    var days = localDayIndex(t) - localDayIndex(now);
    if (days <= 0) return '오늘 마감';
    if (days <= 3) return '마감 임박';
    return '마감';
  }

  function actionKindLabel(a, nowMs) {
    var kind = a && a.kind;
    if (kind === 'deadline') return deadlineState(a.due_at, nowMs);
    return ACTION_LABELS[kind] || kind || '업무';
  }

  // 목록 한 줄의 머리표 — 유형 · 담당 · 기한. 기한이 지난 마감 업무에 '기한 지남 · 7일 지남'
  // 처럼 같은 말을 두 번 쓰지 않고 날짜만 덧붙인다.
  function actionMeta(a, nowMs) {
    var kindLabel = actionKindLabel(a, nowMs);
    var owner = OWNER_LABELS[a && a.owner] || (a && a.owner) || '담당 미지정';
    var due = a && a.due_at ? String(a.due_at) : '';
    if (!due) return kindLabel + ' · ' + owner;
    if (kindLabel === '기한 지남' || kindLabel === '오늘 마감') return kindLabel + ' · ' + owner + ' (' + due + ')';
    return kindLabel + ' · ' + owner + ' · ' + dueLabel(due, nowMs) + ' (' + due + ')';
  }

  function DailyApiError(message, status, code, payload) {
    this.name = 'DailyApiError';
    this.message = message;
    this.status = status;
    this.code = code;
    this.payload = payload || null;
  }
  DailyApiError.prototype = Object.create(Error.prototype);
  DailyApiError.prototype.constructor = DailyApiError;

  function createClient(options) {
    options = options || {};
    var apiBase = String(options.apiBase || '').replace(/\/$/, '');
    var getKey = typeof options.getKey === 'function' ? options.getKey : function () { return ''; };
    var fetchImpl = typeof options.fetch === 'function' ? options.fetch : null;

    // fetch 는 호출 시점에 찾는다 — 폴리필이 나중에 붙어도 동작하게.
    function resolveFetch() {
      if (fetchImpl) return fetchImpl;
      var host = hostGlobal();
      var fn = host && typeof host.fetch === 'function' ? host.fetch : null;
      if (!fn && typeof fetch === 'function') fn = fetch;
      if (!fn) return null;
      try {
        return host ? fn.bind(host) : fn;
      } catch (e) {
        return fn;
      }
    }

    function headers(extra) {
      var h = { 'Content-Type': 'application/json' };
      var key = getKey();
      if (key) h['x-api-key'] = key;
      if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
      return h;
    }

    function call(method, path, body, extraHeaders) {
      var impl = resolveFetch();
      if (!impl) {
        return Promise.reject(new DailyApiError('이 화면에서는 fetch 를 쓸 수 없습니다.', 0, 'no_fetch'));
      }
      return impl(apiBase + path, {
        method: method,
        headers: headers(extraHeaders),
        body: body == null ? undefined : JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store'
      }).then(function (res) {
        return res.text().then(function (text) {
          var payload = {};
          try { payload = text ? JSON.parse(text) : {}; } catch (e) { payload = { message: text }; }
          if (!res.ok) {
            throw new DailyApiError(
              payload && payload.message ? payload.message : ('요청 실패 (' + res.status + ')'),
              res.status,
              (payload && payload.error) || 'http_error',
              payload
            );
          }
          return payload;
        });
      });
    }

    return {
      apiBase: apiBase,
      hasKey: function () { return !!getKey(); },
      whoami: function () { return call('GET', '/api/whoami'); },
      contract: function () { return call('GET', '/api/rooms/daily/contract'); },
      getSummary: function () { return call('GET', '/api/daily/summary'); },
      postSummary: function (payload) { return call('POST', '/api/daily/summary', payload); },
      getMessages: function (q) {
        q = q || {};
        var parts = [];
        if (q.since != null) parts.push('since=' + encodeURIComponent(q.since));
        if (q.limit != null) parts.push('limit=' + encodeURIComponent(q.limit));
        if (q.category) parts.push('category=' + encodeURIComponent(q.category));
        if (q.kind) parts.push('kind=' + encodeURIComponent(q.kind));
        return call('GET', '/api/rooms/daily/messages' + (parts.length ? '?' + parts.join('&') : ''));
      },
      postMessage: function (payload, idempotencyKey) {
        return call('POST', '/api/rooms/daily/messages', payload,
          idempotencyKey ? { 'idempotency-key': idempotencyKey } : null);
      }
    };
  }

  var SSALMUK_COMMAND = '@피클1 오늘 설문·출석·경품 응모 바로 실행해 줘';
  function ssalmukNumber(v) { return Number.isSafeInteger(v) && v >= 0 ? v : null; }
  function ssalmukValue(v, unit) { var n = ssalmukNumber(v); return n === null ? '미보고' : n.toLocaleString('ko-KR') + (unit || ''); }
  // 서울 날짜(YYYY-MM-DD) — Intl 이 없는 실행 환경(구형 웹뷰·quickjs 테스트 하네스)에서도
  // 같은 값을 내도록 UTC+9 로 직접 계산하고, 포맷터는 한 번만 만든다.
  var SEOUL_YMD = null;
  function seoulYmd(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (!Number.isFinite(d.getTime())) return '';
    if (SEOUL_YMD === null) {
      SEOUL_YMD = false;
      if (typeof Intl !== 'undefined' && Intl && typeof Intl.DateTimeFormat === 'function') {
        try { SEOUL_YMD = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }); } catch (e) { SEOUL_YMD = false; }
      }
    }
    if (SEOUL_YMD) { try { return SEOUL_YMD.format(d); } catch (e) { SEOUL_YMD = false; } }
    var kst = new Date(d.getTime() + 9 * 3600000);
    var mo = kst.getUTCMonth() + 1, day = kst.getUTCDate();
    return kst.getUTCFullYear() + '-' + (mo < 10 ? '0' : '') + mo + '-' + (day < 10 ? '0' : '') + day;
  }
  function ssalmukDate(iso){if(!iso)return '';return seoulYmd(new Date(iso));}
  // 절대 시각 표기(서버 시각 툴팁용). '2시간 전' 만으로는 언제 갱신됐는지 알 수 없어 함께 보여 준다.
  function seoulStamp(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) return '';
    var kst = new Date(d.getTime() + 9 * 3600000), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return kst.getUTCFullYear() + '-' + p2(kst.getUTCMonth() + 1) + '-' + p2(kst.getUTCDate()) +
      ' ' + p2(kst.getUTCHours()) + ':' + p2(kst.getUTCMinutes()) + ' KST';
  }
  function ssalmukCard(report, options) {
    options = options || {};
    var m = report && report.metrics || {}, d = report && report.details || {};
    var panels = Array.isArray(d.panels) ? d.panels.slice(0,100) : [];
    var events = Array.isArray(d.events) ? d.events.slice(0,100) : [];
    var ready = Array.isArray(m.withdrawable_panels) ? m.withdrawable_panels.filter(function(n){return typeof n === 'string';}) : null;
    var joined = ssalmukNumber(m.joined_panels), total = ssalmukNumber(m.total_panels);
    var stamps=report&&report.metric_updated_at||{},today=ssalmukDate(new Date().toISOString());
    var dailyStamp=ssalmukDate(stamps.today_points),monthlyStamp=ssalmukDate(stamps.month_points);
    var todayValue=dailyStamp===today?ssalmukValue(m.today_points,' P'):'미보고';
    var monthValue=monthlyStamp&&monthlyStamp.slice(0,7)===today.slice(0,7)?ssalmukValue(m.month_points,' P'):'미보고';
    var summary = options.supported === false ? '서버 업데이트 필요' : !report ? '아직 보고 없음' : '최근 보고 ' + relTime(report.updated_at);
    function tile(label,value){return '<div class="hqd-ss-tile"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';}
    var panelHtml = panels.filter(function(p){return p && typeof p.name === 'string';}).map(function(p){
      var points=ssalmukNumber(p.points), threshold=ssalmukNumber(p.threshold);
      var progress=points!==null&&threshold>0?Math.min(100,Math.floor(points/threshold*100)):null;
      var reached=points!==null&&threshold>0&&points>=threshold;
      return '<li class="hqd-ss-row"><div class="hqd-ss-line"><b>'+esc(p.name)+'</b>'+
        (reached?'<span class="hqd-ss-ready">출금 기준 도달</span>':'<span>'+esc(p.status||'상태 미보고')+'</span>')+
        '</div><div class="hqd-ss-line"><span>'+esc(ssalmukValue(points,' P'))+' / '+esc(ssalmukValue(threshold,' P'))+'</span><b>'+esc(progress===null?'미확인':progress+'%')+'</b></div>'+
        (progress===null?'':'<progress max="100" value="'+progress+'" aria-label="'+esc(p.name)+' 출금 기준 달성률">'+progress+'%</progress>')+'</li>';
    }).join('');
    var eventHtml=events.filter(function(e){return e&&typeof e.title==='string';}).slice().sort(function(a,b){return String(a.announce||'9999').localeCompare(String(b.announce||'9999'));}).map(function(e){
      return '<li class="hqd-ss-row"><div class="hqd-ss-line"><b>'+esc(e.title)+'</b></div><span>'+esc(e.prize||'경품 미보고')+'</span><span>발표 '+esc(e.announce||'미정')+'</span></li>';
    }).join('');
    return '<section class="hqd-ss hqd-section" aria-label="일일수확"><header class="hqd-ss-head"><div><h3>🌾 일일수확</h3><small>'+esc(summary)+'</small></div>'+
      '<button type="button" class="hqd-ss-run" data-hqd="ssalmuk-run"'+(options.enabled&&!options.busy?'':' disabled')+'>'+ (options.busy?'요청 전송 중…':'오늘 일일수확 바로 실행')+'</button></header>'+
      '<p class="hqd-ss-hint">11:00 경품 · 18:30 설문 · 19:00 쇼핑 (한국시간) · 피클 보고 기준</p>'+
      '<div class="hqd-ss-tiles">'+tile('오늘 적립액',todayValue)+tile('이번 달 설문 누적',monthValue)+
      tile('가입 패널',joined===null||total===null?'미보고':joined+' / '+total)+tile('응모 경품',ssalmukValue(m.events_applied,' 건'))+'</div>'+
      '<div class="hqd-ss-columns"><div><h4>설문 패널</h4><p class="hqd-ss-hint">'+esc(ready===null?'출금 가능 미보고':ready.length?'출금 가능 '+ready.length+'곳 · '+ready.join(', '):'출금 가능 보고 0곳')+'</p>'+
      '<ul class="hqd-ss-list">'+(panelHtml||'<li class="hqd-ss-row">'+(Array.isArray(d.panels)?'등록된 패널 없음':'패널 상세 미보고')+'</li>')+'</ul></div>'+
      '<div><h4>최근 응모 경품 · 발표일</h4><ul class="hqd-ss-list">'+(eventHtml||'<li class="hqd-ss-row">'+(Array.isArray(d.events)?'응모 내역 없음':'경품 상세 미보고')+'</li>')+'</ul></div></div>'+
      '<p class="hqd-ss-hint" role="status">'+esc(options.notice||(!options.enabled?'대표 역할 키와 서버 연결이 필요합니다.':'라운지에 실행 요청을 남깁니다. 실제 완료 여부는 피클 보고를 확인하세요.'))+'</p></section>';
  }

  var STYLE_ID = 'hqd-styles';
  var CSS = [
    '.hqd .hqd-ss{background:var(--panel,var(--hqd-card));color:var(--text,var(--hqd-strong));border-color:var(--line-2,var(--hqd-line));padding:14px;display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}.hqd-ss-head,.hqd-ss-line{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.hqd-ss-head h3{font-size:17px;margin:0}.hqd-ss small,.hqd-ss-hint,.hqd-ss-row span,.hqd-ss-tile span{font-size:12px;color:var(--muted,var(--hqd-dim))}.hqd-ss-run{min-height:44px;border:1px solid var(--line-2,#a5bdb2);border-radius:10px;background:#27634f;color:#fff;padding:8px 13px;font:inherit;font-weight:700;cursor:pointer}.hqd-ss-run:disabled{opacity:.55;cursor:not-allowed}.hqd-ss-run:focus-visible{outline:2px solid var(--blue,#2267a8);outline-offset:2px}.hqd-ss-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,125px),1fr));gap:8px}.hqd-ss-tile{min-width:0;padding:10px;border:1px solid var(--line-2,var(--hqd-line));border-radius:10px;background:var(--bg-2,var(--hqd-bg));display:grid;gap:4px}.hqd-ss-tile strong{font-size:19px;line-height:1.2;font-variant-numeric:tabular-nums}.hqd-ss-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr));gap:12px}.hqd-ss-columns>div{min-width:0}.hqd-ss-columns h4{font-size:13px;margin:0 0 7px}.hqd-ss-list{list-style:none;margin:4px 0 0;padding:0;display:grid;gap:7px}.hqd-ss-row{border:1px solid var(--line-2,var(--hqd-line));border-radius:9px;padding:9px;display:grid;gap:4px;min-width:0}.hqd-ss-row progress{width:100%;height:10px;accent-color:#29976d}.hqd-ss-row .hqd-ss-ready{color:var(--text,var(--hqd-strong));font-weight:700;border:1px solid #29976d;border-radius:999px;padding:2px 7px}.hqd-ss-hint{margin:0}@media(max-width:520px){.hqd-ss-head{align-items:stretch}.hqd-ss-run{width:100%}.hqd-ss-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.hqd-ss-columns{grid-template-columns:minmax(0,1fr)}}',
    '.hqd-action-filters{display:flex;gap:6px;flex-wrap:wrap;padding:5px 10px 8px}.hqd-action-filters button[aria-pressed=true]{background:var(--hqd-accent);border-color:var(--hqd-accent);color:#fff}.hqd-source{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;font-size:12px}.hqd-source>span{font-weight:700;color:var(--hqd-dim)}.hqd-source-link{color:var(--hqd-accent);text-decoration:none;border:1px solid var(--hqd-line);border-radius:7px;padding:5px 8px}.hqd-source-link:hover{text-decoration:underline}.hqd-feed-warning{padding:6px 10px}',
    '.hqd-compact-groups{padding:0 10px}.hqd-group{border-bottom:1px solid var(--hqd-line)}.hqd-group:last-child{border:0}.hqd-group>summary{cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 2px}.hqd-group>summary b:before{content:"▸ ";color:var(--hqd-dim)}.hqd-group[open]>summary b:before{content:"▾ "}.hqd-group .hqd-grid{padding:0 0 10px}.hqd-inline-more{flex:none;max-width:42%;font-size:11px}.hqd-inline-more summary{cursor:pointer;color:var(--hqd-accent)}.hqd-inline-more .hqd-action-hooks{padding-top:6px}.hqd-action{border:0;border-bottom:1px solid var(--hqd-line);border-radius:0}.hqd-action:last-child{border-bottom:0}.hqd-manage{padding:8px 10px}.hqd-cat{white-space:normal;overflow-wrap:anywhere}',
    '.hqd{--hqd-line:#dfe6e2;--hqd-dim:#6b7a74;--hqd-strong:#1f2b26;--hqd-accent:#2f6b57;',
    '--hqd-warn:#a8621a;--hqd-bad:#a33a3a;--hqd-bg:#f7faf8;--hqd-card:#ffffff;',
    'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;',
    'color:var(--hqd-strong);display:flex;flex-direction:column;gap:10px;min-height:0}',
    '.hqd *{box-sizing:border-box}',
    '.hqd-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '.hqd-title{font-weight:800;font-size:14px;letter-spacing:-.01em}',
    '.hqd-sub{color:var(--hqd-dim);font-size:11.5px}',
    '.hqd-badge{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid var(--hqd-line);background:#fff}',
    '.hqd-badge.is-live{color:#22664f;border-color:#bfe0d2;background:#eef8f3}',
    '.hqd-badge.is-key{color:var(--hqd-warn);border-color:#f0d6b4;background:#fdf5ea}',
    '.hqd-badge.is-off{color:var(--hqd-dim);border-color:var(--hqd-line);background:#f3f5f4}',
    '.hqd-btn{font:inherit;font-size:11.5px;padding:4px 9px;border-radius:8px;border:1px solid var(--hqd-line);',
    'background:#fff;color:var(--hqd-strong);cursor:pointer}',
    '.hqd-btn:hover:not(:disabled){border-color:#b9cbc2;background:#f5f9f7}',
    '.hqd-btn:disabled{opacity:.45;cursor:not-allowed}',
    '.hqd-btn.is-primary{background:var(--hqd-accent);border-color:var(--hqd-accent);color:#fff}',
    '.hqd-banner{border:1px solid #f0d6b4;background:#fdf7ee;color:#7a4a12;border-radius:10px;padding:8px 10px;font-size:12px}',
    '.hqd-banner.is-error{border-color:#ecc4c4;background:#fdf2f2;color:#7d2b2b}',
    '.hqd-section{border:1px solid var(--hqd-line);border-radius:12px;background:var(--hqd-card);overflow:hidden}',
    '.hqd-section>h4{margin:0;padding:8px 10px;font-size:12px;border-bottom:1px solid var(--hqd-line);',
    'background:var(--hqd-bg);display:flex;justify-content:space-between;gap:6px;align-items:center}',
    '.hqd-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;padding:8px}',
    '.hqd-card{border:1px solid var(--hqd-line);border-radius:10px;padding:8px 9px;background:#fff;display:flex;',
    'flex-direction:column;gap:4px;min-width:0}',
    '.hqd-card.is-unreported{background:#fafbfa;border-style:dashed}',
    '.hqd-card-top{display:flex;align-items:center;justify-content:space-between;gap:6px}',
    '.hqd-cat{font-weight:700;font-size:12.5px;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.hqd-status{font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:#eef2f0;color:#3c5148;white-space:nowrap}',
    '.hqd-status[data-s="done"]{background:#e7f4ec;color:#22664f}',
    '.hqd-status[data-s="decision"]{background:#fdf0dc;color:#8a5410}',
    '.hqd-status[data-s="blocked"]{background:#fbe9e9;color:#8d2f2f}',
    '.hqd-status[data-s="monitoring"]{background:#e9f1fb;color:#2b5385}',
    '.hqd-headline{font-size:12px;line-height:1.45;word-break:keep-all}',
    '.hqd-meta{color:var(--hqd-dim);font-size:10.5px;display:flex;gap:6px;flex-wrap:wrap}',
    '.hqd-metrics{display:flex;gap:6px;flex-wrap:wrap}',
    '.hqd-metric{font-size:10.5px;border:1px solid var(--hqd-line);border-radius:6px;padding:0 5px;color:#40544c}',
    '.hqd-actions{list-style:none;margin:0;padding:6px 8px;display:flex;flex-direction:column;gap:6px}',
    '.hqd-action{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;border:1px solid var(--hqd-line);',
    'border-radius:9px;padding:6px 8px;background:#fff}',
    '.hqd-action-main{min-width:0;display:flex;flex-direction:column;gap:2px}',
    '.hqd-action-title{font-size:12px;font-weight:600;word-break:keep-all}',
    '.hqd-action-hooks{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}',
    '.hqd-empty{padding:10px;color:var(--hqd-dim);font-size:11.5px}',
    '.hqd-feed{list-style:none;margin:0;padding:6px 8px;display:flex;flex-direction:column;gap:5px;max-height:220px;overflow:auto}',
    '.hqd-msg{border-bottom:1px dashed var(--hqd-line);padding-bottom:5px}',
    '.hqd-msg:last-child{border-bottom:0;padding-bottom:0}',
    '.hqd-msg-top{display:flex;gap:6px;align-items:center;font-size:10.5px;color:var(--hqd-dim)}',
    '.hqd-msg-sender{font-weight:700;color:var(--hqd-strong)}',
    '.hqd-msg-text{font-size:12px;white-space:pre-wrap;word-break:break-word}',
    '.hqd-compose{display:flex;gap:6px;padding:8px;border-top:1px solid var(--hqd-line);background:var(--hqd-bg)}',
    '.hqd-compose textarea{flex:1;min-height:34px;max-height:90px;resize:vertical;font:inherit;font-size:12px;',
    'padding:6px 8px;border:1px solid var(--hqd-line);border-radius:8px}',
    '.hqd-compose select{font:inherit;font-size:11.5px;border:1px solid var(--hqd-line);border-radius:8px;padding:4px}',
    '.hqd-foot{display:flex;justify-content:space-between;gap:6px;color:var(--hqd-dim);font-size:10.5px;flex-wrap:wrap}',
    '.hqd-toast{border:1px solid #bfe0d2;background:#eef8f3;color:#22664f;border-radius:8px;padding:5px 8px;font-size:11.5px}',
    '@media(max-width:520px){.hqd-grid{grid-template-columns:1fr}.hqd-action{flex-direction:column}.hqd-action-hooks{justify-content:flex-start}}'
  ].join('');

  function injectStyles(doc) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  // Owner updates one action via merge only. No replace, deletion or unverified success.
  function actionPayload(action,status){
    if(!action||!/^act_[A-Za-z0-9]{6,40}$/.test(String(action.action_id||'')))throw Error('업무 ID를 확인할 수 없습니다.');
    var title=String(action.title||'').trim();if(!title||title.length>200)throw Error('업무 제목은 1~200자로 입력해 주세요.');
    var kind=action.kind;if(['deadline','decision','handoff'].indexOf(kind)<0)throw Error('업무 유형을 확인해 주세요.');
    if(['open','done'].indexOf(status)<0)throw Error('업무 상태를 확인해 주세요.');
    var out={action_id:action.action_id,kind:kind,title:title,status:status,owner:action.owner||null,due_at:action.due_at||null,note:String(action.note||'').trim()||null};
    if(kind==='handoff'){if(['gpt','gemini','notion'].indexOf(action.handoff_to)<0)throw Error('협업 대상을 선택해 주세요.');out.handoff_to=action.handoff_to;}
    return out;
  }
  function actionMatches(saved,wanted){return !!(saved&&saved.action_id===wanted.action_id&&saved.status===wanted.status&&saved.title===wanted.title&&saved.kind===wanted.kind&&String(saved.owner||'')===String(wanted.owner||'')&&String(saved.due_at||'')===String(wanted.due_at||'')&&String(saved.note||'')===String(wanted.note||'')&&String(saved.handoff_to||'')===String(wanted.handoff_to||''));}
  function saveAction(client,desired,existing){
    return client.getSummary().then(function(latest){
      if(!latest||!latest.summary||!latest.reader||latest.reader.role!=='owner'||!latest.reader.can_write_summary)throw Error('대표 전용 역할 키로 연결해야 업무를 관리할 수 있습니다.');
      var list=latest.summary.actions||[],old=list.find(function(x){return x.action_id===desired.action_id;});
      if(existing){if(!old)throw Error('업무가 변경되었습니다. 새로고침 후 다시 확인해 주세요.');if(!actionMatches(old,existing))throw Error('업무가 다른 곳에서 변경되었습니다. 새로고침 후 확인해 주세요.');}
      else if(old){if(actionMatches(old,desired))return latest;throw Error('같은 업무 ID가 이미 있습니다. 새로고침 후 확인해 주세요.');}
      return client.postSummary({mode:'merge',actions:[desired],note:latest.summary.note||'',generated_at:latest.summary.generated_at||undefined}).then(function(){return client.getSummary();});
    }).then(function(result){var saved=result&&result.summary&&(result.summary.actions||[]).find(function(x){return x.action_id===desired.action_id;});if(!actionMatches(saved,desired))throw Error('서버에서 저장 결과를 확인하지 못했습니다. 다시 저장하기 전에 새로고침해 주세요.');return result;});
  }
  function createDailyRoom(options) {
    options = options || {};
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    var client = options.client || createClient(options);
    var state = {
      contract: null,
      summary: null,
      summaryOk:false,
      summaryCheckedAt:0,
      messages: [],
      since: 0,
      reader: null,
      connection: 'unknown', // live | key | forbidden | offline | loading
      error: '',
      reason: '',
      notice: '',
      loading: false,
      lastSync: 0,
      draft: '',
      draftCategory: '',
      actionFilter: 'all',
      messagesOk: false,
      pollMs: options.pollMs || DEFAULT_POLL_MS
    };
    var ssalmukBusy=false,ssalmukNotice='',ssalmukSent=false;
    var el = null;
    var parts = null;
    var timer = null;
    var destroyed=false,startPromise=null,refreshPromise=null,active=false,actionDialog=null,actionBusy=false;

    function connectionLabel() {
      switch (state.connection) {
        case 'live': return '서버 연결됨';
        case 'legacy': return '읽기 전용 · 공용키';
        case 'key': return '역할 키 필요';
        case 'forbidden': return '권한 없음';
        case 'offline': return state.reason === 'not_deployed' ? '서버 미적용' : '서버 미연결';
        case 'loading': return '연결 확인 중';
        default: return '상태 미확인';
      }
    }

    function connectionClass() {
      if (state.connection === 'live') return 'is-live';
      if (state.connection === 'legacy') return 'is-key';
      if (state.connection === 'key') return 'is-key';
      return 'is-off';
    }

    // 404·405·501 은 '키가 틀렸다'가 아니라 '서버에 이 API 가 아직 없다'는 뜻이다.
    // 구(舊) AWS 서버는 모르는 /api 경로에도 401 을 주므로 둘을 구분하지 않으면
    // 키를 멀쩡히 넣은 사용자에게 '역할 키를 확인하세요'라고 잘못 안내한다.
    function endpointMissing(err) {
      return !!(err && (err.status === 404 || err.status === 405 || err.status === 501));
    }

    // HTML 오류 페이지(GitHub Pages 의 404 등)를 배너에 그대로 쏟지 않는다.
    function readableMessage(err) {
      var msg = err && err.message != null ? String(err.message) : String(err || '');
      if (!msg) return '';
      if (msg.length > 240 || /<\s*(!doctype|html|head|body|title|p|div)\b/i.test(msg)) {
        return (err && err.status) ? ('요청 실패 (' + err.status + ')') : '';
      }
      return msg;
    }

    function setError(err) {
      if (endpointMissing(err)) {
        state.connection = 'offline';
        state.reason = 'not_deployed';
        state.error = 'AWS 서버에 일상업무 보고창 API 가 아직 없습니다 (' + err.status + ').';
        return;
      }
      // 이미 '보고창 미적용'으로 판정된 서버라면 401 하나로 키 문제로 뒤집지 않는다.
      if (state.reason === 'not_deployed' && err && err.status === 401) return;
      // 공용키(legacy) — 서버가 role=legacy 로 알려 준 401 은 '키 오류'가 아니라 '읽기 전용 연결'이다.
      if (err && (err.code === 'legacy_shared_key' || (err.payload && err.payload.role === 'legacy'))) {
        state.connection = 'legacy';
        state.reason = 'legacy';
        state.error = '';
        return;
      }
      state.error = readableMessage(err);
      if (err && (err.status === 401 || err.code === 'legacy_shared_key_forbidden')) {
        state.connection = 'key';
        state.reason = 'key';
      } else if (err && err.status === 403) {
        state.connection = 'forbidden';
        state.reason = 'forbidden';
      } else {state.connection='offline';state.reason='request_failed';}
    }

    function probe() {
      state.connection='loading';state.reader=null;render();
      return client.whoami().then(function (who) {
        state.reader = who;
        state.connection = 'live';
        state.reason = '';
        return who;
      }).catch(function (err) {
        setError(err);
        // whoami 401 은 '키 없음/키 종류 오류'이지 서버 미연결이 아니다.
        if (!(err && err.status)) { state.connection = 'offline'; state.reason = ''; }
        // 구 서버는 모르는 경로에도 401 을 준다 — 보고창 전용 경로를 한 번 더 확인해
        // '키 문제'와 '보고창 미적용'을 구분한다(있으면 200/401/403, 없으면 404).
        if (err && err.status === 401 && typeof client.contract === 'function') {
          return client.contract().then(function () { return null; }).catch(function (err2) {
            if (endpointMissing(err2)) setError(err2);
            return null;
          });
        }
        return null;
      });
    }

    function refresh() {
      if(destroyed||actionBusy)return Promise.resolve();
      if(refreshPromise)return refreshPromise;
      state.loading=true;
      render();
      var jobs = [
        (state.contract ? Promise.resolve() : client.contract().then(function (c) {
          state.contract = c;
        }).catch(function (err) { if (!state.error) setError(err); })),
        client.getSummary().then(function (res) {
          state.summary = res.summary || null;
          state.summaryOk=!!(res.summary&&Array.isArray(res.summary.actions));state.summaryCheckedAt=Date.now();
          state.reader = res.reader || state.reader;
          // legacy(공용키)는 조회가 성공해도 쓰기 신원이 아니다 — 배지를 '서버 연결됨'으로 바꾸지 않는다.
          if (state.connection !== 'live' && state.connection !== 'legacy') state.connection = 'live';
        }).catch(function (err) { state.summaryOk=false;state.summary=null;state.summaryCheckedAt=Date.now();setError(err); }),
        client.getMessages({ since: state.since, limit: 50 }).then(function (res) {
          var incoming = res.messages || [];
          state.messagesOk=true;
          state.messages = state.messages.concat(incoming).filter(function (m, i, all) {
            return all.findIndex(function (x) { return x.message_id === m.message_id; }) === i;
          });
          if (typeof res.next_since === 'number') state.since = res.next_since;
          state.reader = res.reader || state.reader;
        }).catch(function (err) { state.messagesOk=false;setError(err); })
      ];
      refreshPromise=Promise.all(jobs).then(function () {
        state.loading = false;
        state.lastSync = Date.now();
        if (state.connection === 'live') { state.error = ''; state.reason = ''; }
        render();
      }).finally(function(){refreshPromise=null;});return refreshPromise;
    }

    function start() {
      if(destroyed)return Promise.resolve();
      active=true;if(startPromise)return startPromise;
      injectStyles(doc);
      startPromise=probe().then(function () {
        // 서버에 보고창 API 자체가 없으면(404) 더 두드리지 않고 안내 화면만 유지한다.
        if (state.reason === 'not_deployed') { render(); return state; }
        return refresh();
      }).then(function () {
        if(active&&!destroyed&&!timer&&opts().pollMs!==0) {
          timer = setInterval(function () {
            if (doc && doc.hidden) return;
            if(state.connection==='live'||state.connection==='legacy')refresh();else start();
          }, state.pollMs);
        }
        return state;
      }).finally(function(){startPromise=null;});return startPromise;
    }

    function stop() {
      active=false;
      if (timer) clearInterval(timer);
      timer = null;
    }

    function destroy() {
      destroyed = true;
      if(actionDialog){actionDialog.remove();actionDialog=null;}
      stop();
      if (el && el.parentNode) el.parentNode.removeChild(el);
      el = null;
      parts = null;
    }

    function opts() {
      return { pollMs: state.pollMs };
    }

    function categoryCatalog() {
      if (state.contract && Array.isArray(state.contract.categories) && state.contract.categories.length) {
        return state.contract.categories.map(function(c){return c.key==='ssalmuk'?Object.assign({},c,{label:'일일수확'}):c;});
      }
      return FALLBACK_CATEGORIES;
    }

    function categoryByOwner(owner) {
      return categoryCatalog().filter(function (c) { return c.owner === owner; });
    }

    function summaryCategories() {
      var map = {};
      ((state.summary && state.summary.categories) || []).forEach(function (c) { map[c.key] = c; });
      return map;
    }

    function statusOf(category) {
      return STATUS_LABELS[category.status] || category.status;
    }

    function canWrite() {
      return !!(state.reader && state.reader.can_write);
    }

    function canWriteSummary() {
      return !!(state.reader && state.reader.can_write_summary);
    }

    function canManageActions(){return state.summaryOk&&state.connection==='live'&&!!(state.reader&&state.reader.role==='owner'&&state.reader.can_write_summary);}
    function buttonsDisabled() {
      return state.connection !== 'live' || !canWrite();
    }

    function actionButton(label, action, target, primary) {
      var disabled = buttonsDisabled();
      var reason = state.connection !== 'live'
        ? '서버에 연결되면 인계 요청을 남길 수 있습니다.'
        : (!canWrite() ? '이 계정은 읽기만 됩니다.' : '');
      return '<button class="hqd-btn' + (primary ? ' is-primary' : '') + '"' +
        ' data-hqd-handoff="' + esc(action.action_id) + '" data-hqd-target="' + esc(target) + '"' +
        (disabled ? ' disabled title="' + esc(reason) + '"' : '') + '>' + esc(label) + '</button>';
    }

    function renderCategoryCard(category, reported) {
      if (!reported) {
        return '<div class="hqd-card is-unreported">' +
          '<div class="hqd-card-top"><span class="hqd-cat">' + esc(category.label || category.key) +
          '</span><span class="hqd-status">미보고</span></div>' +
          '<div class="hqd-meta">' + (state.connection === 'live'
            ? '아직 이 카테고리 보고가 없습니다.' : '서버 미연결 — 실제 현황이 아닙니다.') +
          '</div></div>';
      }
      var dictionary=globalObj.HQMobileStatus;
      var metrics=dictionary&&dictionary.metricsForDisplay?dictionary.metricsForDisplay(reported.metrics).slice(0,6):[];
      var metricHtml=metrics.length?'<div class="hqd-metrics">'+metrics.map(function(m){return '<span class="hqd-metric">'+esc(m.label)+' '+esc(m.value)+'</span>';}).join('')+'</div>':'';
      return '<div class="hqd-card" data-category="' + esc(reported.key) + '">' +
        '<div class="hqd-card-top"><span class="hqd-cat">' + esc(reported.label || category.label) +
        '</span><span class="hqd-status" data-s="' + esc(reported.status) + '">' +
        esc(reported.status_label || statusOf(reported)) + '</span></div>' +
        '<div class="hqd-headline">' + esc(reported.headline) + '</div>' + metricHtml +
        '<div class="hqd-meta"><span>' + esc(OWNER_LABELS[reported.owner] || reported.owner || '') +
        '</span><span>' + esc(relTime(reported.updated_at)) + '</span></div></div>';
    }

    function renderOwnerGroup(owner) {
      var reported = summaryCategories();
      var cards = categoryByOwner(owner).map(function (category) {
        return renderCategoryCard(category, reported[category.key]);
      }).join('');
      return '<div class="hqd-section"><h4><span>' + esc(OWNER_LABELS[owner] || owner) +
        ' 일상 업무</span><span class="hqd-sub">' +
        categoryByOwner(owner).filter(function (c) { return reported[c.key]; }).length + '/' +
        categoryByOwner(owner).length + ' 보고</span></h4><div class="hqd-grid">' + cards + '</div></div>';
    }

    function relatedLinks(a,first){var W=globalObj.HQWorkspace;if(!W||!W.taskLinks)return '';var ls=W.taskLinks(a);if(first)ls=ls.slice(0,1);return '<div class="hq-task-links">'+ls.map(function(l){return '<a class="hq-task-link"'+(l.workspaceFallback?' data-notion-open':'')+' href="'+esc(l.url)+'" target="_blank" rel="noopener noreferrer">'+esc(l.label)+' ↗</a>';}).join('')+'</div>';}
    function renderActions() {
      if(!state.summaryOk)return '<p class="hqd-empty">처리할 일 미확인 · 연결 상태를 확인하세요.</p>';
      var actions=(state.summary&&state.summary.actions)||[],windows=actionWindows(actions,Date.now()),open=windows[state.actionFilter]||windows.all,done=actions.filter(function(a){return a.status==='done';});
      var manage='<div class="hqd-manage"><div><b>지금 처리할 일 '+windows.all.length+'건</b><small>마감 · 결정 · 인계를 한곳에서 확인</small></div>'+(canManageActions()?'<button type="button" class="hqd-btn is-primary" data-hqd="add-action">＋ 업무 추가</button>':'<small>읽기 전용</small>')+'</div>';
      var filters='<div class="hqd-action-filters" role="group" aria-label="처리할 일 기한 필터">'+[['all','전체'],['today','오늘·지남'],['week','내일~7일'],['later','이후·미정']].map(function(f){return '<button type="button" class="hqd-btn" data-hqd-filter="'+f[0]+'" aria-pressed="'+(state.actionFilter===f[0])+'">'+f[1]+' '+windows[f[0]].length+'</button>';}).join('')+'</div>';
      var list=open.length?'<ul class="hqd-actions">'+open.map(function(a){var targets=a.kind==='handoff'&&['notion','gpt','gemini'].includes(a.handoff_to)?[a.handoff_to]:['notion','gpt'];var hooks=targets.map(function(t){return actionButton(t==='notion'?'노션 인계':t==='gpt'?'GPT 협업':'Gemini 인계',a,t,true);}).join('');return '<li class="hqd-action"><div class="hqd-action-main"><button type="button" class="hqd-action-title hqd-action-link" data-hqd-detail="'+esc(a.action_id)+'">'+esc(a.title)+'</button><span class="hqd-meta">'+esc(actionMeta(a))+'</span></div><details class="hqd-inline-more" data-hqd-fold="action-'+esc(a.action_id)+'"><summary>연결·인계</summary><div class="hqd-action-hooks">'+relatedLinks(a,true)+hooks+'</div></details></li>';}).join('')+'</ul>':'<div class="hqd-empty">'+(windows.all.length?'이 기한에 해당하는 업무가 없습니다.':'처리할 일이 없습니다.')+'</div>';
      var history=done.length?'<details class="hqd-done" data-hqd-fold="done"><summary>완료 내역 '+done.length+'건</summary><ul class="hqd-actions">'+done.map(function(a){return '<li class="hqd-action"><button type="button" class="hqd-action-link" data-hqd-detail="'+esc(a.action_id)+'">'+esc(a.title)+'</button><small>완료</small></li>';}).join('')+'</ul></details>':'';
      return '<div class="hqd-section">'+manage+filters+list+history+'</div>';
    }

    function openActionDialog(action){
      if(!doc||!doc.body||actionBusy)return;
      if(!action&&!canManageActions())return;
      if(actionDialog){if(actionDialog.open)actionDialog.close();actionDialog.remove();}
      var dlg=doc.createElement('dialog');actionDialog=dlg;dlg.className='hqd-action-dialog';dlg.setAttribute('aria-label',action?'일상업무 상세':'일상업무 추가');
      var editable=canManageActions(),existing=action?actionPayload(action,action.status):null;
      var option=function(v,label,selected){return '<option value="'+esc(v)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';};
      var ownerOptions=['jihun','gpt','gemini','pickle1','pickle2','notion','claude'].map(function(v){return option(v,OWNER_LABELS[v],action?String(action.owner)===v:v==='gpt');}).join('');
      var safeDue=action&&action.due_at?String(action.due_at).slice(0,10):'';
      var id='act_'+(globalObj.crypto&&globalObj.crypto.randomUUID?globalObj.crypto.randomUUID().replace(/-/g,''):Date.now().toString(36)+Math.random().toString(36).slice(2,14));
      dlg.innerHTML='<div class="hqd-action-modal"><header><h2>'+esc(action?action.title:'새 일상업무')+'</h2><button type="button" class="hqd-btn" data-action-close>닫기 ✕</button></header>'+
        (action?'<p class="hqd-action-info">'+esc(actionKindLabel(action))+' · '+esc(action.status==='done'?'완료':'진행 필요')+' · '+esc(OWNER_LABELS[action.owner]||action.owner||'담당 미정')+'</p><dl><dt>마감</dt><dd>'+esc(action.due_at||'미지정')+'</dd><dt>메모</dt><dd>'+esc(action.note||'없음')+'</dd><dt>협업 대상</dt><dd>'+esc(OWNER_LABELS[action.handoff_to]||action.handoff_to||'없음')+'</dd></dl>'+relatedLinks(action,false):
        '<form data-action-form><label>업무 제목<input name="title" maxlength="120" required placeholder="예: 이번 주 방문 예약 확인"></label><label>유형<select name="kind"><option value="deadline">마감 업무</option><option value="decision">확인·결정</option><option value="handoff">협업 인계</option></select></label><label>담당<select name="owner">'+option('','미지정',false)+ownerOptions+'</select></label><label>마감일<input name="due" type="date" value="'+esc(safeDue)+'"></label><label data-action-target hidden>협업 대상<select name="target"><option value="gpt">GPT</option><option value="gemini">Gemini</option><option value="notion">Notion AI</option></select></label><label>메모<textarea name="note" maxlength="400" rows="3" placeholder="개인정보·인증키 입력 금지"></textarea></label><button type="submit" class="hqd-btn is-primary">서버에 추가</button></form>')+
        '<p class="hqd-action-feedback" role="status"></p>'+(action&&editable?'<p class="hqd-action-info">완료 처리하면 진행 목록에서 빠지며 완료 내역에 남습니다. 원본 삭제가 아닙니다.</p><button type="button" class="hqd-btn is-primary" data-action-state="'+(action.status==='done'?'open':'done')+'">'+(action.status==='done'?'진행 목록으로 복원':'완료 처리 · 목록에서 제거')+'</button>':'')+'</div>';
      doc.body.appendChild(dlg);
      var feedback=dlg.querySelector('.hqd-action-feedback');
      function submit(desired){if(actionBusy||destroyed||!canManageActions())return;actionBusy=true;Array.from(dlg.querySelectorAll('button,input,select,textarea')).forEach(function(n){n.disabled=true;});feedback.textContent='서버 저장 및 재조회 중…';
        Promise.resolve(refreshPromise).then(function(){if(destroyed)throw Error('연결이 변경되었습니다.');return saveAction(client,desired,existing);}).then(function(res){if(destroyed||actionDialog!==dlg)return;state.summary=res.summary;state.summaryOk=!!(res.summary&&Array.isArray(res.summary.actions));state.summaryCheckedAt=Date.now();state.reader=res.reader||state.reader;state.notice=desired.status==='done'?'완료 내역으로 이동했습니다.':existing?'진행 목록으로 복원했습니다.':'일상업무가 추가되었습니다.';render();dlg.close();}).catch(function(err){if(!destroyed&&actionDialog===dlg)feedback.textContent=String(err&&err.message||err);}).finally(function(){actionBusy=false;if(actionDialog===dlg)Array.from(dlg.querySelectorAll('button,input,select,textarea')).forEach(function(n){n.disabled=false;});if(!destroyed)refresh();});
      }
      dlg.querySelector('[data-action-close]').addEventListener('click',function(){if(!actionBusy)dlg.close();});dlg.addEventListener('cancel',function(ev){if(actionBusy)ev.preventDefault();});dlg.addEventListener('close',function(){if(actionDialog===dlg)actionDialog=null;dlg.remove();});
      var form=dlg.querySelector('[data-action-form]');if(form){var kind=form.elements.kind;kind.addEventListener('change',function(){dlg.querySelector('[data-action-target]').hidden=kind.value!=='handoff';});form.addEventListener('submit',function(ev){ev.preventDefault();try{submit(actionPayload({action_id:id,title:form.elements.title.value,kind:kind.value,owner:form.elements.owner.value,due_at:form.elements.due.value,note:form.elements.note.value,handoff_to:form.elements.target.value},'open'));}catch(err){feedback.textContent=err.message;}});}
      var change=dlg.querySelector('[data-action-state]');if(change)change.addEventListener('click',function(){try{submit(actionPayload(existing,change.dataset.actionState));}catch(err){feedback.textContent=err.message;}});
      dlg.showModal();
    }

    function renderFeedList() {
      var list = state.messages.slice(-30);
      return (!state.messagesOk?'<div class="hqd-sub hqd-feed-warning">최근 보고 조회 미확인 · 기존 수신 기록만 표시</div>':'')+(list.length ? '<ul class="hqd-feed">' + list.map(function (m) {
        return '<li class="hqd-msg"><div class="hqd-msg-top"><span class="hqd-msg-sender">' +
          esc(OWNER_LABELS[m.sender] || m.sender) + '</span><span>' +
          esc(KIND_LABELS[m.kind] || m.kind) + '</span>' +
          (m.category_label ? '<span>' + esc(m.category==='ssalmuk'||m.category_key==='ssalmuk'||m.category_label==='쌀먹 현황'?'일일수확':m.category_label) + '</span>' : '') +
          (m.handoff_to ? '<span>→ ' + esc(m.handoff_to) + '</span>' : '') +
          '<span>' + esc(relTime(m.created_at)) + '</span></div>' +
          '<div class="hqd-msg-text">' + esc(m.text) + '</div></li>';
      }).join('') + '</ul>' : '<div class="hqd-empty">'+(state.messagesOk?'아직 일상업무 보고가 없습니다.':'수신된 기록 없음 · 조회 미확인')+'</div>');
    }

    function categorySignature() {
      return categoryCatalog().map(function (c) { return c.key; }).join('|');
    }

    function categoryOptionsHtml() {
      return categoryCatalog().map(function (c) {
        return '<option value="' + esc(c.key) + '">' + esc(c.label) + '</option>';
      }).join('');
    }

    // 보고 입력 폼. 한 번 만들면 폴링 갱신 때 다시 만들지 않는다(초안·포커스·커서 유지).
    function composeHtml() {
      return '<div class="hqd-compose">' +
        '<select data-hqd="category" data-hqd-sig="' + esc(categorySignature()) + '">' +
        '<option value="">카테고리</option>' + categoryOptionsHtml() + '</select>' +
        '<textarea data-hqd="text" placeholder="일상업무 보고 (건수·상태만, 개인정보 금지)">' +
        esc(state.draft || '') + '</textarea>' +
        '<button class="hqd-btn is-primary" data-hqd="send">보고</button></div>';
    }

    function feedSectionHtml() {
      var compose = state.connection === 'live' && canWrite() ? composeHtml() : '';
      return '<div class="hqd-section"><h4><span>최근 보고·협업 댓글</span><span class="hqd-sub">' +
        esc(state.messages.length) + '건</span></h4>' + renderFeedList() + compose + '</div>';
    }

    function headHtml() {
      var summary = state.summary;
      return '<div class="hqd-head"><span class="hqd-title">일상업무 보고</span>' +
        '<span class="hqd-badge ' + connectionClass() + '">' + esc(connectionLabel()) + '</span>' +
        (summary && summary.revision ? '<span class="hqd-sub" title="' + esc(seoulStamp(summary.updated_at)) + '">현황판 rev.' + esc(summary.revision) +
          (summary.updated_by ? ' · ' + esc(OWNER_LABELS[summary.updated_by] || summary.updated_by) +
            ' 갱신 ' + esc(relTime(summary.updated_at)) : '') + '</span>' : '') +
        '<span style="flex:1"></span>' +
        '<button class="hqd-btn" data-hqd="refresh"' + (state.loading ? ' disabled' : '') + '>새로고침</button>' +
        '</div>';
    }

    function notionSourcesHtml(){
      var W=globalObj.HQWorkspace;if(!W||!W.taskLinks)return '';
      var links=[['예약·발행','체험단 블로그'],['일상 기록','여행 사진 커피'],['일상 할 일','TASK']].map(function(x){var link=W.taskLinks(x[1]==='TASK'?{title:'TASK',url:'https://app.notion.com/p/41d2747d09b881789415eadbeb236814'}:{title:x[1]})[0];return link?'<a class="hqd-source-link" href="'+esc(link.url)+'" target="_blank" rel="noopener noreferrer">'+esc(x[0])+' ↗</a>':'';}).join('');
      return '<div class="hqd-source"><span>노션 원본</span>'+links+'</div>';
    }
    function statsHtml() {
      if(!state.summaryOk)return notionSourcesHtml()+'<div class="hqd-foot">일상업무 요약 미확인</div>';
      var summary = state.summary;
      var counts = (summary && summary.counts) || {};
      return notionSourcesHtml()+'<div class="hqd-foot"><span>카테고리 ' + esc(counts.categories || 0) +
        ' · 열린 항목 ' + esc(counts.open_actions==null?'미확인':counts.open_actions) + '</span><span>마감 임박(72시간) ' +
        esc(counts.due_soon==null?'미확인':counts.due_soon) + ' · 결정 필요 ' + esc(counts.decisions_open==null?'미확인':counts.decisions_open) +
        ' · 인계 ' + esc(counts.handoffs_open || 0) + '</span></div>';
    }

    function ssalmukSupported(){return !!(state.contract&&Array.isArray(state.contract.categories)&&state.contract.categories.some(function(c){return c.key==='ssalmuk';}));}
    function ssalmukEnabled(){return !destroyed&&state.summaryOk&&state.connection==='live'&&ssalmukSupported()&&!!(state.reader&&state.reader.role==='owner'&&state.reader.can_write)&&typeof options.onSsalmukRun==='function'&&!ssalmukSent;}
    function ssalmukHtml(){return ssalmukCard(state.summaryOk?summaryCategories().ssalmuk:null,{supported:state.contract?ssalmukSupported():undefined,enabled:ssalmukEnabled(),busy:ssalmukBusy,notice:ssalmukNotice});}
    function runSsalmuk(){
      if(ssalmukBusy||!ssalmukEnabled())return;
      ssalmukBusy=true;ssalmukNotice='';render();
      Promise.resolve().then(function(){if(!ssalmukEnabled())throw Error('권한 또는 연결이 변경되었습니다.');return options.onSsalmukRun(SSALMUK_COMMAND);}).then(function(msg){
        if(!msg||msg.id==null)throw Error('메시지 ID 미확인');
        ssalmukSent=true;ssalmukNotice='라운지 요청 저장 완료 · 메시지 #'+msg.id+' · 작업 완료는 아직 미확인';
      }).catch(function(){ssalmukSent=true;ssalmukNotice='전송 결과 미확인 · 중복 요청 방지를 위해 라운지를 먼저 확인하세요.';}).finally(function(){ssalmukBusy=false;if(!destroyed)render();});
    }

    function boardsHtml() {
      var reported=state.summaryOk?summaryCategories():{},catalog=categoryCatalog().slice(),knownKeys=new Set(catalog.map(function(c){return c.key;}));
      Object.keys(reported).forEach(function(k){if(!knownKeys.has(k))catalog.push(reported[k]);});
      catalog=catalog.filter(function(c){return c.key!=='ssalmuk';});
      return '<div class="hqd-section"><h4><span>분야별 보고</span><span class="hqd-sub">'+(state.summaryOk?Object.keys(reported).length+'개 분야 보고':'현황 미확인')+'</span></h4><div class="hqd-compact-groups">'+groupCategories(catalog).map(function(g){var n=g.items.filter(function(c){return !!reported[c.key];}).length;return '<details class="hqd-group" data-hqd-fold="group-'+esc(g.id)+'"><summary><b>'+esc(g.label)+'</b><span class="hqd-sub">'+(state.summaryOk?n+'/'+g.items.length+' 보고':'미확인')+'</span></summary><div class="hqd-grid">'+g.items.map(function(c){return renderCategoryCard(c,reported[c.key]);}).join('')+'</div></details>';}).join('')+'</div></div>';
    }

    function noticeHtml() {
      return state.notice ? '<div class="hqd-toast">' + esc(state.notice) + '</div>' : '';
    }

    function renderBanner() {
      if (state.reason === 'not_deployed') {
        return '<div class="hqd-banner">일상업무 보고창 화면은 준비되었지만 <b>AWS 서버에 V3 보고창 API 가 아직 올라가지 않았습니다</b>' +
          '<br>서버에 <code>server/v3</code> 백엔드를 올리면 이 탭을 다시 열 때 피클1·피클2 현황이 바로 표시됩니다. ' +
          '아래 카테고리는 <b>안내용 목록</b>이며 실제 현황이 아닙니다.</div>';
      }
      if (state.connection === 'offline') {
        return '<div class="hqd-banner">V3 서버에 연결되지 않았습니다. 아래 카테고리는 <b>안내용 목록</b>이며 ' +
          '실제 현황이 아닙니다. 연결되면 피클1·피클2 보고가 여기에 표시됩니다.' +
          (state.error ? ' <span class="hqd-sub">(' + esc(state.error) + ')</span>' : '') + '</div>';
      }
      if (state.connection === 'legacy') {
        return '<div class="hqd-banner"><b>읽기 전용 · 공용키</b> — 지금은 보기만 됩니다. 보고 입력·인계 요청을 하려면 ' +
          '우상단 <b>[AWS 비서실 서버] 설정창</b>에 역할 전용 키(<code>JHQ_KEY_JIHUN</code> 등)를 입력해 연결하세요. ' +
          '공용키는 읽기 전용으로만 동작합니다.</div>';
      }
      if (state.error) {
        return '<div class="hqd-banner is-error">' + esc(state.error) +
          (state.connection === 'key' ? ' — 역할 키(x-api-key)를 확인해 주세요.' : '') + '</div>';
      }
      if (state.connection === 'forbidden') {
        return '<div class="hqd-banner">이 계정은 일상업무 보고창을 읽을 권한이 없습니다. ' +
          '대표가 계정을 활동 중(active)으로 열어야 합니다.</div>';
      }
      return '';
    }

    // 현황판·피드 영역은 parts 단위로만 갱신하고, 보고 입력 폼(persistent compose)은
    // 한 번 만든 DOM 을 그대로 쓴다 — 폴링이 초안·포커스·커서를 지우지 않는다(Major 1).
    function buildSkeleton() {
      if (!el) return;
      el.innerHTML = [
        '<div data-hqd-part="head"></div>',
        '<div data-hqd-part="banner"></div>',
        '<div data-hqd-part="notice"></div>',
        '<div data-hqd-part="stats"></div>',
        '<div data-hqd-part="actions"></div>',
        '<div data-hqd-part="ssalmuk"></div>',
        '<div data-hqd-part="boards"></div>',
        '<div class="hqd-section"><h4><span>최근 보고·협업 댓글</span>' +
          '<span class="hqd-sub" data-hqd-part="feed-count"></span></h4>' +
          '<div data-hqd-part="feed-list"></div>' +
          '<div data-hqd-part="compose"></div></div>'
      ].join('');
      var found = {};
      var nodes = el.querySelectorAll ? el.querySelectorAll('[data-hqd-part]') : [];
      Array.prototype.forEach.call(nodes || [], function (node) {
        var name = node.getAttribute ? node.getAttribute('data-hqd-part') : null;
        if (name) found[name] = node;
      });
      // parts 를 못 만드는 스텁 DOM 에서만 아래 전체 innerHTML 폴백을 쓴다.
      parts = (found.head && found.boards && found['feed-list'] && found.compose) ? found : null;
    }

    function updatePart(name, html) {
      var node = parts && parts[name];
      if (!node) return;
      if (node.__hqdHtml === html) return;
      var opened=new Set(Array.from(node.querySelectorAll?node.querySelectorAll('details[open][data-hqd-fold]'):[]).map(function(n){return n.getAttribute('data-hqd-fold');}));
      node.__hqdHtml = html;
      node.innerHTML = html;
      Array.from(node.querySelectorAll?node.querySelectorAll('details[data-hqd-fold]'):[]).forEach(function(n){n.open=opened.has(n.getAttribute('data-hqd-fold'));});
    }

    function updateFeed(html) {
      var node = parts && parts['feed-list'];
      if (!node) return;
      if (node.__hqdHtml === html) return;
      var scroller = node.querySelector ? node.querySelector('.hqd-feed') : null;
      var top = scroller ? scroller.scrollTop : 0;
      node.__hqdHtml = html;
      node.innerHTML = html;
      var after = node.querySelector ? node.querySelector('.hqd-feed') : null;
      if (after && top) after.scrollTop = top;
    }

    function syncCompose() {
      var node = parts && parts.compose;
      if (!node) return;
      var wanted = state.connection === 'live' && canWrite();
      var textEl = node.querySelector ? node.querySelector('[data-hqd="text"]') : null;
      if (!wanted) {
        // 연결이 끊겨도 초안은 state.draft 에 남아 있다가 다시 연결되면 돌아온다.
        if (textEl) { node.__hqdHtml = ''; node.innerHTML = ''; }
        return;
      }
      if (!textEl) {
        node.__hqdHtml = 'compose';
        node.innerHTML = composeHtml();
        textEl = node.querySelector('[data-hqd="text"]');
        if (textEl) textEl.value = state.draft || '';
        var sel0 = node.querySelector('[data-hqd="category"]');
        if (sel0 && state.draftCategory) sel0.value = state.draftCategory;
        return;
      }
      // 카테고리 목록(계약 도착 등)만 바뀌었으면 select 옵션만 갈아끼우고 입력값은 그대로 둔다.
      var sel = node.querySelector('[data-hqd="category"]');
      if (!sel || !sel.getAttribute) return;
      var signature = categorySignature();
      if (sel.getAttribute('data-hqd-sig') === signature) return;
      var current = sel.value;
      sel.innerHTML = '<option value="">카테고리</option>' + categoryOptionsHtml();
      sel.setAttribute('data-hqd-sig', signature);
      sel.value = current || '';
      if (state.draftCategory) sel.value = state.draftCategory;
    }

    function render() {
      if(typeof options.onSummary==='function'&&!destroyed)options.onSummary(state.summaryOk?state.summary:null,{loading:state.loading,checkedAt:state.summaryCheckedAt,connection:state.connection});
      if (!el) return;
      if (!parts) buildSkeleton();
      if (!parts) {
        // 스텁 DOM·렌더 불가 환경 폴백 — 전체 문자열 한 번에.
        el.innerHTML = headHtml() + renderBanner() + noticeHtml() + statsHtml() +
          renderActions() + ssalmukHtml() + boardsHtml() + feedSectionHtml();
        return;
      }
      updatePart('head', headHtml());
      updatePart('banner', renderBanner());
      updatePart('notice', noticeHtml());
      updatePart('stats', statsHtml());
      updatePart('ssalmuk', ssalmukHtml());
      updatePart('boards', boardsHtml());
      updatePart('actions', renderActions());
      updatePart('feed-count', esc(state.messages.length) + '건');
      updateFeed(renderFeedList());
      syncCompose();
    }

    // 이벤트는 root(el) 에 한 번만 위임해 붙인다 — 재렌더로 리스너가 중복되지 않는다.
    function upToHost(node, attr) {
      while (node && node !== el) {
        if (node.getAttribute && node.getAttribute(attr) != null) return node;
        node = node.parentNode;
      }
      return null;
    }

    function onClick(ev) {
      var target=ev.target;
      var filter=upToHost(target,'data-hqd-filter');if(filter){var key=filter.getAttribute('data-hqd-filter');if(['all','today','week','later'].includes(key)){state.actionFilter=key;render();var next=el.querySelector('[data-hqd-filter="'+key+'"]');if(next&&next.focus)next.focus({preventScroll:true});}return;}
      var detailBtn=upToHost(target,'data-hqd-detail');if(detailBtn){var item=((state.summary&&state.summary.actions)||[]).find(function(a){return a.action_id===detailBtn.getAttribute('data-hqd-detail');});if(item)openActionDialog(item);return;}
      var handoffBtn = upToHost(target, 'data-hqd-handoff');
      if (handoffBtn) {
        if (handoffBtn.disabled) return;
        var actionId = handoffBtn.getAttribute('data-hqd-handoff');
        var targetName = handoffBtn.getAttribute('data-hqd-target');
        var action = ((state.summary && state.summary.actions) || []).filter(function (a) {
          return a.action_id === actionId;
        })[0];
        if (action) requestHandoff(action, targetName);
        return;
      }
      var own = upToHost(target, 'data-hqd');
      if (!own) return;
      var role = own.getAttribute('data-hqd');
      if (role === 'refresh') { if (!own.disabled) refresh(); }
      else if(role==='add-action')openActionDialog(null);
      else if(role==='ssalmuk-run'&&!own.disabled)runSsalmuk();
      else if (role === 'send') submitReport();
    }

    function onInput(ev) {
      var node = ev.target;
      if (node && node.getAttribute && node.getAttribute('data-hqd') === 'text') {
        state.draft = node.value;
      }
    }

    function onChange(ev) {
      var node = ev.target;
      if (node && node.getAttribute && node.getAttribute('data-hqd') === 'category') {
        state.draftCategory = node.value;
      }
    }

    function bindOnce() {
      if (!el || el.__hqdDelegated) return;
      el.__hqdDelegated = true;
      el.addEventListener('click', onClick);
      el.addEventListener('input', onInput);
      el.addEventListener('change', onChange);
    }

    function submitReport() {
      var scope = (parts && parts.compose) || el;
      var textEl = scope.querySelector ? scope.querySelector('[data-hqd="text"]') : null;
      var catEl = scope.querySelector ? scope.querySelector('[data-hqd="category"]') : null;
      var send = scope.querySelector ? scope.querySelector('[data-hqd="send"]') : null;
      var text = textEl ? String(textEl.value || '').trim() : '';
      if (!text) return Promise.resolve();
      if (send && send.disabled) return Promise.resolve();
      if (send) send.disabled = true;
      return client.postMessage({
        text: text,
        kind: state.reader && state.reader.can_write_summary ? 'report' : 'comment',
        category: catEl && catEl.value ? catEl.value : null
      }).then(function () {
        if (textEl) textEl.value = '';
        state.draft = '';
        state.notice = '보고를 남겼습니다.';
        return refresh();
      }).catch(function (err) {
        setError(err);
        render();
      }).then(function () { if (send) send.disabled = false; });
    }

    // 인계는 '요청을 남기는 것'까지다. 실제 노션 일정 생성·GPT 호출은 각 커넥터가 처리한다.
    function requestHandoff(action, target) {
      var text = '[인계] ' + action.title + ' → ' + target +
        (action.owner ? ' (' + (OWNER_LABELS[action.owner] || action.owner) + ')' : '');
      state.notice = '';
      return client.postMessage(
        {
          text: text,
          kind: 'handoff',
          handoff_to: target,
          category: action.category || null,
          client_ref: action.action_id
        },
        'handoff:' + action.action_id + ':' + target
      ).then(function () {
        state.notice = (target === 'notion' ? '노션' : target === 'gpt' ? 'GPT' : target) +
          ' 인계 요청을 보고창에 기록했습니다. 해당 서비스가 처리하면 댓글로 남깁니다.';
        return refresh();
      }).catch(function (err) {
        setError(err);
        render();
      });
    }

    function mount(container) {
      if (!container) throw new Error('mount(container) 가 필요합니다.');
      injectStyles(doc);
      if (!el) {
        el = doc.createElement('div');
        el.className = 'hqd';
        el.setAttribute('data-hqd-room', 'daily');
        el.setAttribute('role', 'region');
        el.setAttribute('aria-label', '일상업무 보고');
        buildSkeleton();
        bindOnce();
      }
      container.appendChild(el);
      render();
      return el;
    }

    return {
      version: VERSION,
      id: 'daily-report',
      label: '일상업무 보고',
      client: client,
      state: state,
      mount: mount,
      element: function () { return el; },
      start: start,
      refresh: refresh,
      stop: stop,
      destroy: destroy,
      requestHandoff: requestHandoff,
      setPollMs: function (ms) { state.pollMs = ms; stop(); if (ms) start(); }
    };
  }

  function mountTab(container, options) {
    var room = createDailyRoom(options || {});
    room.mount(container);
    room.start();
    return {
      id: room.id,
      label: room.label,
      element: container,
      room: room,
      start: room.start,
      refresh: room.refresh,
      stop: room.stop,
      destroy: room.destroy
    };
  }

  return {
    VERSION: VERSION,
    ssalmukCard:ssalmukCard, SSALMUK_COMMAND:SSALMUK_COMMAND,
    createClient: createClient,
    createDailyRoom: createDailyRoom,
    mountTab: mountTab,
    dueLabel: dueLabel,
    deadlineState:deadlineState,actionKindLabel:actionKindLabel,actionMeta:actionMeta,seoulYmd:seoulYmd,
    DailyApiError: DailyApiError,
    actionPayload:actionPayload,actionMatches:actionMatches,saveAction:saveAction,
    STATUS_LABELS: STATUS_LABELS,
    KIND_LABELS: KIND_LABELS,
    ACTION_LABELS: ACTION_LABELS,
    actionWindows:actionWindows,groupCategories:groupCategories,prioritizedActions:prioritizedActions,FALLBACK_CATEGORIES: FALLBACK_CATEGORIES
  };
});
