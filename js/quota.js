// /api/state.quotas is keyed by office account ID. Values describe one measured limit window.
(function () {
  var samples = {};
  function paint(root) {
    root.querySelectorAll('[data-token-quota]').forEach(function (el) {
      var q = samples[el.dataset.tokenQuota];
      if (!q || !Number.isSafeInteger(q.remaining_tokens) || q.remaining_tokens < 0 ||
          typeof q.source !== 'string' || !q.source.trim() || !Number.isFinite(Date.parse(q.observed_at))) {
        el.textContent = '잔여량 미수신';
        return;
      }
      var ago = Date.now() - Date.parse(q.observed_at);
      var expired = q.resets_at && Date.parse(q.resets_at) <= Date.now();
      var amount = q.remaining_tokens.toLocaleString('ko-KR') + ' 토큰';
      var stamp = new Date(q.observed_at).toLocaleString('ko-KR', {timeZone:'Asia/Seoul'});
      el.textContent = expired ? '갱신 대기' : (ago > 60000 ? '마지막 관측 ' : '') + amount;
      var meta = document.createElement('small');
      meta.style.display = 'block';
      meta.textContent = q.source + (q.window ? ' · ' + q.window : '') + ' · ' + stamp + ' KST';
      el.append(meta);
    });
  }
  window.HQQuota = {
    set: function (values) { samples = values || {}; paint(document); },
    paint: paint
  };
  setInterval(function () { if (!document.hidden) paint(document); }, 5000);
})();
