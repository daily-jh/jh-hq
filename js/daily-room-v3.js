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
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HQDailyRoom = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var DEFAULT_POLL_MS = 15000;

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
  var OWNER_LABELS = { pickle1: '피클1', pickle2: '피클2', jihun: '대표' };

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
    { key: 'morning_briefing', label: '아침 브리핑', owner: 'pickle1' }
  ];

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

  function dueLabel(due) {
    if (!due) return '';
    var t = Date.parse(due.length === 10 ? due + 'T23:59:59+09:00' : due);
    if (isNaN(t)) return due;
    var days = Math.ceil((t - Date.now()) / 86400000);
    if (days < 0) return Math.abs(days) + '일 지남';
    if (days === 0) return '오늘';
    if (days === 1) return '내일';
    return days + '일 뒤';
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
    var fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(root) : null);

    function headers(extra) {
      var h = { 'Content-Type': 'application/json' };
      var key = getKey();
      if (key) h['x-api-key'] = key;
      if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
      return h;
    }

    function call(method, path, body, extraHeaders) {
      if (!fetchImpl) {
        return Promise.reject(new DailyApiError('이 화면에서는 fetch 를 쓸 수 없습니다.', 0, 'no_fetch'));
      }
      return fetchImpl(apiBase + path, {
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

  var STYLE_ID = 'hqd-styles';
  var CSS = [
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

  function createDailyRoom(options) {
    options = options || {};
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    var client = options.client || createClient(options);
    var state = {
      contract: null,
      summary: null,
      messages: [],
      since: 0,
      reader: null,
      connection: 'unknown', // live | key | forbidden | offline | loading
      error: '',
      notice: '',
      loading: false,
      lastSync: 0,
      pollMs: options.pollMs || DEFAULT_POLL_MS
    };
    var el = null;
    var timer = null;
    var destroyed = false;

    function connectionLabel() {
      switch (state.connection) {
        case 'live': return '서버 연결됨';
        case 'key': return '역할 키 필요';
        case 'forbidden': return '권한 없음';
        case 'offline': return '서버 미연결';
        case 'loading': return '연결 확인 중';
        default: return '상태 미확인';
      }
    }

    function connectionClass() {
      if (state.connection === 'live') return 'is-live';
      if (state.connection === 'key') return 'is-key';
      return 'is-off';
    }

    function setError(err) {
      state.error = err && err.message ? err.message : String(err || '');
      if (err && (err.status === 401 || err.code === 'legacy_shared_key_forbidden')) {
        state.connection = 'key';
      } else if (err && err.status === 403) {
        state.connection = 'forbidden';
      }
    }

    function probe() {
      state.connection = 'loading';
      return client.whoami().then(function (who) {
        state.reader = who;
        state.connection = 'live';
        return who;
      }).catch(function (err) {
        setError(err);
        // whoami 401 은 '키 없음/키 종류 오류'이지 서버 미연결이 아니다.
        if (!(err && err.status)) state.connection = 'offline';
        return null;
      });
    }

    function refresh() {
      if (destroyed) return Promise.resolve();
      state.loading = true;
      render();
      var jobs = [
        (state.contract ? Promise.resolve() : client.contract().then(function (c) {
          state.contract = c;
        }).catch(function (err) { if (!state.error) setError(err); })),
        client.getSummary().then(function (res) {
          state.summary = res.summary || null;
          state.reader = res.reader || state.reader;
          if (state.connection !== 'live') state.connection = 'live';
        }).catch(function (err) { setError(err); }),
        client.getMessages({ since: state.since, limit: 50 }).then(function (res) {
          var incoming = res.messages || [];
          state.messages = state.messages.concat(incoming).filter(function (m, i, all) {
            return all.findIndex(function (x) { return x.message_id === m.message_id; }) === i;
          });
          if (typeof res.next_since === 'number') state.since = res.next_since;
          state.reader = res.reader || state.reader;
        }).catch(function (err) { setError(err); })
      ];
      return Promise.all(jobs).then(function () {
        state.loading = false;
        state.lastSync = Date.now();
        if (state.connection === 'live') state.error = '';
        render();
      });
    }

    function start() {
      if (destroyed) return Promise.resolve();
      injectStyles(doc);
      return probe().then(function () {
        return refresh();
      }).then(function () {
        if (!timer && state.connection === 'live' && opts().pollMs !== 0) {
          timer = setInterval(function () {
            if (doc && doc.hidden) return;
            refresh();
          }, state.pollMs);
        }
        return state;
      });
    }

    function stop() {
      if (timer) clearInterval(timer);
      timer = null;
    }

    function destroy() {
      destroyed = true;
      stop();
      if (el && el.parentNode) el.parentNode.removeChild(el);
      el = null;
    }

    function opts() {
      return { pollMs: state.pollMs };
    }

    function categoryCatalog() {
      if (state.contract && Array.isArray(state.contract.categories) && state.contract.categories.length) {
        return state.contract.categories;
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
      var metrics = reported.metrics || {};
      var metricKeys = Object.keys(metrics).slice(0, 6);
      var metricHtml = metricKeys.length
        ? '<div class="hqd-metrics">' + metricKeys.map(function (k) {
          return '<span class="hqd-metric">' + esc(k) + ' ' + esc(metrics[k]) + '</span>';
        }).join('') + '</div>'
        : '';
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

    function renderActions() {
      var actions = (state.summary && state.summary.actions) || [];
      var open = actions.filter(function (a) { return a.status === 'open'; });
      var groups = ['deadline', 'decision', 'handoff'];
      var body = groups.map(function (kind) {
        var items = open.filter(function (a) { return a.kind === kind; });
        var list = items.length ? '<ul class="hqd-actions">' + items.map(function (a) {
          var hooks = '';
          if (kind === 'handoff' && a.handoff_to === 'notion') {
            hooks = actionButton('노션에 인계', a, 'notion', true);
          } else if (kind === 'handoff' && a.handoff_to === 'gpt') {
            hooks = actionButton('GPT에 협업 요청', a, 'gpt', true);
          } else if (kind === 'handoff' && a.handoff_to === 'gemini') {
            hooks = actionButton('Gemini에 인계', a, 'gemini', true);
          } else {
            hooks = actionButton('노션에 인계', a, 'notion') + actionButton('GPT에 협업 요청', a, 'gpt');
          }
          return '<li class="hqd-action"><div class="hqd-action-main">' +
            '<span class="hqd-action-title">' + esc(a.title) + '</span>' +
            '<span class="hqd-meta">' + (a.owner ? esc(OWNER_LABELS[a.owner] || a.owner) : '담당 미지정') +
            (a.due_at ? ' · ' + esc(dueLabel(a.due_at)) + ' (' + esc(a.due_at) + ')' : '') +
            '</span></div><div class="hqd-action-hooks">' + hooks + '</div></li>';
        }).join('') + '</ul>' : '<div class="hqd-empty">없음</div>';
        return '<div class="hqd-section"><h4><span>' + esc(ACTION_LABELS[kind]) + '</span>' +
          '<span class="hqd-sub">' + items.length + '건</span></h4>' + list + '</div>';
      }).join('');
      return body;
    }

    function renderFeed() {
      var list = state.messages.slice(-30);
      var body = list.length ? '<ul class="hqd-feed">' + list.map(function (m) {
        return '<li class="hqd-msg"><div class="hqd-msg-top"><span class="hqd-msg-sender">' +
          esc(OWNER_LABELS[m.sender] || m.sender) + '</span><span>' +
          esc(KIND_LABELS[m.kind] || m.kind) + '</span>' +
          (m.category_label ? '<span>' + esc(m.category_label) + '</span>' : '') +
          (m.handoff_to ? '<span>→ ' + esc(m.handoff_to) + '</span>' : '') +
          '<span>' + esc(relTime(m.created_at)) + '</span></div>' +
          '<div class="hqd-msg-text">' + esc(m.text) + '</div></li>';
      }).join('') + '</ul>' : '<div class="hqd-empty">아직 일상업무 보고가 없습니다.</div>';
      var compose = '';
      if (state.connection === 'live' && canWrite()) {
        var optionsHtml = categoryCatalog().map(function (c) {
          return '<option value="' + esc(c.key) + '">' + esc(c.label) + '</option>';
        }).join('');
        compose = '<div class="hqd-compose">' +
          '<select data-hqd="category"><option value="">카테고리</option>' + optionsHtml + '</select>' +
          '<textarea data-hqd="text" placeholder="일상업무 보고 (건수·상태만, 개인정보 금지)"></textarea>' +
          '<button class="hqd-btn is-primary" data-hqd="send">보고</button></div>';
      }
      return '<div class="hqd-section"><h4><span>최근 보고·협업 댓글</span><span class="hqd-sub">' +
        state.messages.length + '건</span></h4>' + body + compose + '</div>';
    }

    function renderBanner() {
      if (state.connection === 'offline') {
        return '<div class="hqd-banner">V3 서버에 연결되지 않았습니다. 아래 카테고리는 <b>안내용 목록</b>이며 ' +
          '실제 현황이 아닙니다. 연결되면 피클1·피클2 보고가 여기에 표시됩니다.' +
          (state.error ? ' <span class="hqd-sub">(' + esc(state.error) + ')</span>' : '') + '</div>';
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

    function render() {
      if (!el) return;
      var summary = state.summary;
      var counts = (summary && summary.counts) || {};
      var head = '<div class="hqd-head"><span class="hqd-title">일상업무 보고</span>' +
        '<span class="hqd-badge ' + connectionClass() + '">' + esc(connectionLabel()) + '</span>' +
        (summary && summary.revision ? '<span class="hqd-sub">현황판 rev.' + esc(summary.revision) +
          (summary.updated_by ? ' · ' + esc(OWNER_LABELS[summary.updated_by] || summary.updated_by) +
            ' ' + esc(relTime(summary.updated_at)) : '') + '</span>' : '') +
        '<span style="flex:1"></span>' +
        '<button class="hqd-btn" data-hqd="refresh"' + (state.loading ? ' disabled' : '') + '>새로고침</button>' +
        '</div>';
      var stats = '<div class="hqd-foot"><span>카테고리 ' + esc(counts.categories || 0) +
        ' · 열린 항목 ' + esc(counts.open_actions || 0) + '</span><span>마감 임박 ' +
        esc(counts.due_soon || 0) + ' · 결정 필요 ' + esc(counts.decisions_open || 0) +
        ' · 인계 ' + esc(counts.handoffs_open || 0) + '</span></div>';
      var notice = state.notice ? '<div class="hqd-toast">' + esc(state.notice) + '</div>' : '';
      var body = !summary && state.connection === 'live'
        ? '<div class="hqd-empty">현황판이 아직 비어 있습니다. 피클1·피클2 보고가 올라오면 카드가 채워집니다.</div>'
        : '';
      el.innerHTML = head + renderBanner() + notice +
        (state.connection === 'live' || state.connection === 'key' ? stats : '') +
        renderOwnerGroup('pickle1') + renderOwnerGroup('pickle2') + body +
        renderActions() + renderFeed();
      bind();
    }

    function bind() {
      if (!el) return;
      var refreshBtn = el.querySelector('[data-hqd="refresh"]');
      if (refreshBtn) refreshBtn.addEventListener('click', function () { refresh(); });
      Array.prototype.forEach.call(el.querySelectorAll('[data-hqd-handoff]'), function (btn) {
        btn.addEventListener('click', function () {
          var actionId = btn.getAttribute('data-hqd-handoff');
          var target = btn.getAttribute('data-hqd-target');
          var action = ((state.summary && state.summary.actions) || []).filter(function (a) {
            return a.action_id === actionId;
          })[0];
          if (action) requestHandoff(action, target);
        });
      });
      var send = el.querySelector('[data-hqd="send"]');
      if (send) {
        send.addEventListener('click', function () {
          var textEl = el.querySelector('[data-hqd="text"]');
          var catEl = el.querySelector('[data-hqd="category"]');
          var text = textEl ? textEl.value.trim() : '';
          if (!text) return;
          send.disabled = true;
          client.postMessage({
            text: text,
            kind: state.reader && state.reader.can_write_summary ? 'report' : 'comment',
            category: catEl && catEl.value ? catEl.value : null
          }).then(function () {
            if (textEl) textEl.value = '';
            state.notice = '보고를 남겼습니다.';
            return refresh();
          }).catch(function (err) {
            setError(err);
            render();
          }).then(function () { send.disabled = false; });
        });
      }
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
    createClient: createClient,
    createDailyRoom: createDailyRoom,
    mountTab: mountTab,
    DailyApiError: DailyApiError,
    STATUS_LABELS: STATUS_LABELS,
    KIND_LABELS: KIND_LABELS,
    ACTION_LABELS: ACTION_LABELS,
    FALLBACK_CATEGORIES: FALLBACK_CATEGORIES
  };
});
