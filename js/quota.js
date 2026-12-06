/*!
 * HQ Quota — /api/state.quotas 실측 표시 (P6)
 *
 *  · 하드코딩 비율(72/55/28/0 등)을 쓰지 않는다. 서버가 준 한 창(window)의 값만 그린다.
 *  · 값의 상태를 구분한다:  실측 / 오래된 값 / 갱신 대기 / 미수신 / 미지원 / 서버 미연결.
 *  · 추정치를 실제값처럼 섞지 않는다. 값이 없으면 '없음'이라고 쓴다.
 */
(function () {
  'use strict';

  var samples = {};
  var ctx = { mode: 'local', apiState: 'idle', detail: '' };
  var live = null, lastError = '', pending = false, lastTry = 0, identity = '', generation = 0;
  var MAX_AGE = 45000, probe=null, observations=[];

  // Read raw server state, not the UI's merged local/demo records. No additional provider calls.
  function resetIfChanged() {
    var db = window.HQDB;
    var cfg = db && db.getConfig ? db.getConfig() : null;
    var next = cfg && cfg.mode === 'office_api' ? JSON.stringify([cfg.office.baseUrl, cfg.office.key]) : '';
    if (next !== identity) { identity = next; generation++; live = null; lastError = ''; lastTry = 0; probe=null; observations=[]; pending=false; }
  }
  function refresh(force) {
    resetIfChanged();
    if (!identity || document.hidden || pending || (!force && Date.now() - lastTry < 15000)) return;
    pending = true; lastTry = Date.now(); var g = generation, started=performance.now();
    window.HQDB.officeRequest('GET', '/api/state').then(function (d) {
      if (g !== generation) return;
      if (!d || !Array.isArray(d.agents) || !Array.isArray(d.messages) || !Array.isArray(d.tasks)) throw new Error('invalid state');
      var latest = {};
      d.messages.forEach(function (m) {
        var t = Date.parse(m.created_at || m.createdAt || m.at);
        if (typeof m.sender === 'string' && Number.isFinite(t) && t <= Date.now() + 60000 && (!latest[m.sender] || latest[m.sender] < t)) latest[m.sender] = t;
      });
      live = { at: Date.now(), agents: d.agents.map(function(a){return String(a.id);}), latest: latest, quotas: d.quotas || {}, presence: d.presence && typeof d.presence === 'object' ? d.presence : null };
      lastError = ''; recordProbe(true,started,200);
    }).catch(function(e){ if (g === generation) {lastError = e && e.status ? 'HTTP ' + e.status : '조회 실패';recordProbe(false,started,e&&e.status); } }).finally(function(){ resetIfChanged(); if(g===generation){pending = false; paint(document);} });
  }
  function recordProbe(ok,started,status){probe={ok:ok,at:Date.now(),ms:Math.max(0,Math.round(performance.now()-started)),status:Number.isInteger(status)?status:null};observations.push(probe);observations=observations.slice(-30);}
  var REAL_IDS = ['jihun','gpt','claude','pickle1','pickle2','notion','gemini'];
  var lastPresenceSig = '';
  function connection(id, now) {
    if (REAL_IDS.indexOf(id) < 0) return {k:'virtual', label:'가상 직무'};
    if (ctx.mode !== 'office_api') return {k:'unknown', label:'데모 · 미확인'};
    if (!live || now-live.at > MAX_AGE || lastError) return {k:'unknown', label:'접속 확인 대기'};
    if (live.agents.indexOf(id) < 0) return {k:'unknown', label:'명부 미등록'};
    var p = live.presence && live.presence[id];
    if (p && p.source === 'role_key' && Number.isFinite(p.age_seconds) && p.age_seconds >= 0) {
      var age = p.age_seconds + Math.max(0,(now-live.at)/1000);
      if (age <= 420) return {k:'online', label:'접속중 · 최근 인증 활동'};
      return {k:'away', label:'연결 이력 확인 · 대기 · ' + kStamp(p.last_seen)};
    }
    if (live.latest[id]) return {k:'legacy', label:'메시지 활동 확인 · ' + kStamp(live.latest[id]) + ' · 현재 인증 미확인'};
    return {k:'unknown', label: live.presence ? '접속 미확인' : '접속 추적 미연동'};
  }
  function paintConnections(now) {
    var sig = REAL_IDS.map(function(id){return connection(id,now).k;}).join('|');
    if (sig !== lastPresenceSig) {
      lastPresenceSig = sig;
      document.dispatchEvent(new CustomEvent('hq:presence-change'));
    }
    var active = document.getElementById('qActive');
    if (active) active.textContent = ctx.mode==='office_api'&&live&&now-live.at<=MAX_AGE&&!lastError&&live.presence?REAL_IDS.filter(function(id){return connection(id,now).k==='online';}).length + '/7':'미확인';
    document.querySelectorAll('.mcard[data-id], .ccard[data-id], .hq-actor[data-id], .qrow[data-agent-id]').forEach(function(card){
      var id = card.dataset.id || card.dataset.agentId;
      var c = connection(id,now);
      card.dataset.hqPresence = c.k;
      if (card.classList.contains('hq-actor')) return;
      var tag = card.querySelector('.hq-presence-label');
      if (!tag) {
        tag = document.createElement('small'); tag.className = 'hq-presence-label';
        var target = card.querySelector('.mcard__task, .ccard__rows, .qrow__state') || card;
        target.appendChild(tag);
      }
      tag.textContent = c.label;
      tag.dataset.hqPresence = c.k;
    });
  }
  function evidence(id, now) {
    if (ctx.mode !== 'office_api') return '데모 · 실제 접속 미확인';
    if (!live || now - live.at > MAX_AGE || lastError) return '실제 활동 미확인' + (lastError ? ' · ' + lastError : '');
    if (live.agents.indexOf(id) < 0) return '서버 명부 미등록';
    var at = live.latest[id];
    if (!at) return '명부 등록 · 최근 조회 범위 내 메시지 없음';
    return '서버 메시지 ' + kStamp(at) + ' · ' + (now-at < 15*60000 ? '최근 15분 활동 기록' : '과거 활동 기록') + ' (현재 접속 보장 아님)';
  }

  function minutes(ms) { return Math.max(0, Math.round(ms / 60000)); }
  function seconds(ms) { return Math.max(0, Math.round(ms / 1000)); }
  function kStamp(iso) {
    try {
      return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' KST';
    } catch (e) { return iso; }
  }

  /** 값 하나의 상태를 판정한다. 반환: {k, label, amount} */
  function judge(q) {
    if (!q) {
      if (ctx.mode !== 'office_api') return { k: 'noserver', label: '서버 미연결 · 로컬 모드' };
      if (ctx.apiState === 'unauthorized' || ctx.apiState === 'forbidden') return { k: 'missing', label: '미수신 · 서버 인증 필요' };
      if (ctx.apiState === 'error' || ctx.apiState === 'missing') return { k: 'missing', label: '미수신 · 서버 응답 없음' };
      return { k: 'missing', label: '미수신 · 응답에 quotas 없음' };
    }
    var valid = Number.isSafeInteger(q.remaining_tokens) && q.remaining_tokens >= 0 &&
      typeof q.source === 'string' && q.source.trim().length > 0 &&
      Number.isFinite(Date.parse(q.observed_at));
    if (!valid) return { k: 'unsupported', label: '미지원 · 형식 불충분' };
    var at = Date.parse(q.observed_at);
    if (at > Date.now() || (q.resets_at && !Number.isFinite(Date.parse(q.resets_at)))) return {k:'unsupported',label:'관측 시각 미확인'};
    if (q.resets_at && Date.parse(q.resets_at) <= Date.now()) {
      return { k: 'stale', label: '갱신 대기 · 리셋 시각 지남', amount: q.remaining_tokens };
    }
    var age = Math.max(0, Date.now() - at);
    if (age > 10 * 60000) return { k: 'old', label: '오래된 값 · ' + minutes(age) + '분 전', amount: q.remaining_tokens, at: at };
    return { k: 'live', label: (age < 60000 ? seconds(age) + '초 전' : minutes(age) + '분 전'), amount: q.remaining_tokens, at: at };
  }

  function paint(root) {
    resetIfChanged();
    var now = Date.now();
    paintConnections(now);
    var summary = document.getElementById('quotaEvidence');
    if (summary) summary.textContent = ctx.mode !== 'office_api' ? '로컬 데모 · 실제 서버 미확인' : (live && now-live.at <= MAX_AGE && !lastError ? 'AWS 상태 조회 성공 · ' + kStamp(live.at) + ' · 접속중=최근 7분 역할키 인증 요청 성공, 상시 세션 아님' : 'AWS 상태 조회 ' + (lastError || (pending ? '중' : '대기')) + ' · 실시간 접속 미확인');
    (root || document).querySelectorAll('[data-token-quota]').forEach(function (el) {
      var fresh = ctx.mode === 'office_api' && live && now-live.at <= MAX_AGE && !lastError;
      var q = fresh ? live.quotas[el.dataset.tokenQuota] : null;
      var st = judge(q);
      if (!q && ctx.mode === 'office_api') st = {k:'missing', label: fresh ? '잔여 한도 미제공' : '잔여 한도 확인 대기'};
      el.dataset.quotaState = st.k;
      el.textContent = '';
      var main = document.createElement('b');
      main.className = 'qrow__amount';
      main.textContent = (st.amount === undefined ? st.label : st.amount.toLocaleString('ko-KR') + ' 토큰'+(st.k==='live'?' · 관측값':' · 과거 관측값'));
      el.appendChild(main);
      var meta = document.createElement('small');
      meta.className = 'qrow__meta';
      if (st.amount === undefined) {
        meta.textContent = evidence(el.dataset.tokenQuota, now) + ' · ' + (fresh ? '공급자 한도 데이터 없음' : '실측 없음');
        el.appendChild(meta);
        return;
      }
      meta.textContent = [
        st.label,
        q.source + (q.window ? ' · ' + q.window : '') + (q.scope ? ' · ' + q.scope : ''),
        kStamp(q.observed_at), evidence(el.dataset.tokenQuota, now)
      ].filter(Boolean).join(' · ');
      el.appendChild(meta);
    });
  }

  document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-quota-usage]');if(b&&window.HQWorkspace&&window.HQAIReport&&HQAIReport.openUsage){HQWorkspace.open('aireport','personal');HQAIReport.openUsage();}});
  window.HQQuota = {
    set: function (values, nextCtx) {
      samples = values || {};
      if (nextCtx) ctx = nextCtx;
      refresh(false);
      paint(document);
    },
    setContext: function (next) { ctx = Object.assign({}, ctx, next || {}); },
    paint: paint,
    judge: judge, refresh: refresh, evidence: evidence, connection: connection,
    diagnostics: function(){resetIfChanged();return {pending:pending,last:probe?Object.assign({},probe):null,history:observations.map(function(x){return Object.assign({},x);})};}
  };
  setInterval(function () { if (!document.hidden) { refresh(false); paint(document); } }, 5000);
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) refresh(false); });
})();
