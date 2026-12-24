/* Decorative only. No writes to work, chat or session state. */
(function (root) {
  'use strict';
  var endpoint = 'https://api.open-meteo.com/v1/forecast?latitude=37.15&longitude=127.07&current=temperature_2m,weather_code,is_day&timezone=Asia%2FSeoul&timeformat=unixtime';
  var labels = ['집중','고민','기쁨','당황','졸림','미소'];
  function expression(s, live) {
    if (s.off || s.leaving) return -1;
    if (s.sessionKind === 'permission_wait') return 1;
    if (s.sessionKind === 'working') return 0;
    if (live === 'qa_failed' || live === 'quota_limited' || ['stopped','failed'].includes(s.workState)) return 3;
    if (live === 'qa_passed' || s.workState === 'answered') return 2;
    if (['approval','review'].includes(live) || ['debate','waiting','handoff'].includes(s.workState)) return 1;
    if (['working','responding','busy'].includes(live) || ['doing','writing'].includes(s.workState)) return 0;
    if (s.slot && s.slot.kind === 'rest' && !s.moving) return 4;
    if (s.slot && s.slot.kind === 'meeting') return 1;
    if (s.pose === 'work/type' || s.pose === 'work/read') return 0;
    return 5;
  }
  function weather(c, now) {
    if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.temperature_2m) ||
        c.temperature_2m < -70 || c.temperature_2m > 60 ||
        now - c.time*1000 > 3600000 || c.time*1000 - now > 900000) return null;
    var code = c.weather_code, pair;
    if (code === 0) pair = ['맑음',c.is_day ? 'sun' : 'moon'];
    else if ([1,2].includes(code)) pair = [code === 1 ? '대체로 맑음' : '구름 조금','cloud'];
    else if (code === 3) pair = ['흐림','cloud'];
    else if ([45,48].includes(code)) pair = ['안개','fog'];
    else if ([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)) pair = [code < 60 ? '이슬비' : '비','rain'];
    else if ([71,73,75,77,85,86].includes(code)) pair = ['눈','snow'];
    else if ([95,96,99].includes(code)) pair = ['뇌우','storm'];
    else return null;
    return {label:pair[0], sky:pair[1], temp:Math.round(c.temperature_2m)+'°C',
      time:new Date(c.time*1000 + 32400000).toISOString().slice(11,16)};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {expression:expression, weather:weather};
  if (!root || !root.document) return;
  var d = root.document;
  function sticker(host, n) {
    if (!host) return;
    var tag = host.querySelector('.crew-expression');
    if (n < 0) { if (tag) tag.remove(); return; }
    if (!tag) {
      tag = d.createElement('i');
      tag.className = 'crew-expression';
      tag.setAttribute('aria-hidden','true');
      host.append(tag);
    }
    if (tag.dataset.face !== labels[n]) {
      tag.dataset.face = labels[n];
      tag.style.backgroundPosition = [5.172,50,94.828][n%3]+'% '+(n<3 ? 9.375 : 90.625)+'%';
    }
  }
  function install(scene) {
    var shell = d.getElementById('hqSingleOffice'), stage = scene.stage;
    if (!shell || !stage || shell.querySelector('.crew-weather')) return;
    var panel = d.createElement('a'), line = d.createElement('strong'), source = d.createElement('small');
    panel.className = 'crew-weather';
    panel.href = 'https://open-meteo.com/';
    panel.target = '_blank'; panel.rel = 'noopener noreferrer';
    panel.append(line, source); shell.append(panel);
    var windowLayer = d.createElement('div');
    windowLayer.className = 'crew-window'; windowLayer.setAttribute('aria-hidden','true');
    stage.append(windowLayer);
    var next = 0, busy = false, last = null;
    function render() {
      var w = weather(last, Date.now());
      windowLayer.dataset.sky = w ? w.sky : '';
      line.textContent = w ? '오산 '+w.temp+' · '+w.label : '오산 날씨 '+(busy?'확인 중':'미확인');
      source.textContent = (w ? w.time+' · ' : '')+'Open-Meteo';
      panel.title = '오산시 기준 모델 추정치 · 날씨 출처 열기';
    }
    async function update() {
      var now = Date.now();
      if (busy) return;
      if (now < next) { if (last && !weather(last, now)) {last=null;render();} return; }
      busy = true; render();
      var ctrl = new AbortController(), timer = root.setTimeout(function(){ctrl.abort();},8000);
      try {
        var response = await root.fetch(endpoint,{credentials:'omit',referrerPolicy:'no-referrer',signal:ctrl.signal});
        if (!response.ok) throw Error('weather');
        var data = await response.json();
        if (!weather(data.current,Date.now())) throw Error('stale');
        last = data.current;
        next = Date.now()+900000;
      } catch (_) { next = Date.now()+300000; }
      finally { root.clearTimeout(timer); busy=false; render(); }
    }
    function position() {
      var dock = shell.querySelector('.v54-work-dock');
      panel.style.top = Math.max(8, (dock ? dock.getBoundingClientRect().bottom-shell.getBoundingClientRect().top : 56)+8)+'px';
    }
    position();
    root.addEventListener('resize',position);
    if (root.ResizeObserver) {
      var observer = new root.ResizeObserver(position);
      observer.observe(shell);
      var dock = shell.querySelector('.v54-work-dock');
      if (dock) observer.observe(dock);
    }
    function paint() {
      if (d.hidden || shell.hidden || !shell.getClientRects().length || d.documentElement.classList.contains('hq-shell-page')) return;
      var cards = d.querySelectorAll('.v6-gallery[open] article'), head = d.querySelector('.v6-pick__head');
      scene.actors.forEach(function(a,i){
        var s = scene.state[a.id];
        if (!s) return;
        var n = expression(s,scene.liveState[a.id]);
        if (cards[i]) sticker(cards[i],n);
        if (head && scene.selectedActor === a.id) sticker(head,n);
        var show = scene.selectedActor === a.id || scene.hoverActor === a.id || s.sessionKind === 'permission_wait' ||
          (!s.jobDemo && ['failed','answered'].includes(s.workState));
        sticker(s.el, show ? n : -1);
      });
    }
    function refresh() {
      if (!d.hidden && !shell.hidden && !d.documentElement.classList.contains('hq-shell-page')) update();
      paint();
    }
    refresh(); root.setInterval(refresh,30000);
    root.setInterval(paint,500);
    d.addEventListener('visibilitychange',refresh);
    d.addEventListener('click',function(e){
      if (e.target.closest && e.target.closest('.v6-gallery-open,.v6-chip,.v6-actor')) root.requestAnimationFrame(paint);
    });
    if (root.MutationObserver) new root.MutationObserver(refresh).observe(shell,{attributes:true,attributeFilter:['hidden']});
  }
  var tries = 0;
  function boot() {
    if (root.HQOfficeV6Scene) install(root.HQOfficeV6Scene);
    else if (++tries < 120) root.setTimeout(boot,500);
  }
  boot();
})(typeof window === 'undefined' ? null : window);
