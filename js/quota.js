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
    if (q.resets_at && Date.parse(q.resets_at) <= Date.now()) {
      return { k: 'stale', label: '갱신 대기 · 리셋 시각 지남', amount: q.remaining_tokens };
    }
    var age = Math.max(0, Date.now() - at);
    if (age > 10 * 60000) return { k: 'old', label: '오래된 값 · ' + minutes(age) + '분 전', amount: q.remaining_tokens, at: at };
    return { k: 'live', label: (age < 60000 ? seconds(age) + '초 전' : minutes(age) + '분 전'), amount: q.remaining_tokens, at: at };
  }

  function paint(root) {
    (root || document).querySelectorAll('[data-token-quota]').forEach(function (el) {
      var q = samples[el.dataset.tokenQuota];
      var st = judge(q);
      el.dataset.quotaState = st.k;
      el.textContent = '';
      var main = document.createElement('b');
      main.className = 'qrow__amount';
      main.textContent = (st.amount === undefined ? st.label : st.amount.toLocaleString('ko-KR') + ' 토큰');
      el.appendChild(main);
      var meta = document.createElement('small');
      meta.className = 'qrow__meta';
      if (st.amount === undefined) {
        meta.textContent = ctx.mode === 'office_api' && ctx.apiState === 'ok'
          ? '서버가 계정별 잔여량을 주지 않았습니다 (추정 표시 없음)'
          : (ctx.detail || '서버가 연결되면 계정별 실측값을 표시합니다');
        el.appendChild(meta);
        return;
      }
      meta.textContent = [
        st.label,
        q.source + (q.window ? ' · ' + q.window : '') + (q.scope ? ' · ' + q.scope : ''),
        kStamp(q.observed_at)
      ].filter(Boolean).join(' · ');
      el.appendChild(meta);
    });
  }

  window.HQQuota = {
    set: function (values, nextCtx) {
      samples = values || {};
      if (nextCtx) ctx = nextCtx;
      paint(document);
    },
    setContext: function (next) { ctx = Object.assign({}, ctx, next || {}); },
    paint: paint,
    judge: judge
  };
  setInterval(function () { if (!document.hidden) paint(document); }, 5000);
})();
