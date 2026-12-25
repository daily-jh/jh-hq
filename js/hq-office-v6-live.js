/* V6 오피스맵을 라이브 사이트(#v5Stage)에 올리는 연결 모듈.
   - 그림맵·바닥 슬롯·일과 연출은 hq-office-v6.js 가 담당하고, 여기서는 마운트와 실제 상태 전달만 한다.
   - 실제 상태(서버 확인 데이터)가 있을 때만 연출을 덮어쓴다. 서버 미확인이면 전원 auto(연출).
   - 되돌리기: 주소에 ?office=v5 를 붙이면 기존 V5 장면을 그대로 쓴다. */
(function (root) {
  'use strict';
  var d = root.document;
  if (!d) return;
  var params = new URLSearchParams(root.location.search);
  if (params.get('office') === 'v5') return;
  var scene = null, pending = null, lastKey = '', lastLive = {}, localLive = {};
  var MAP = { busy: 'working', working: 'working', review: 'working', reporting: 'working',
    approval_pending: 'approval', responding: 'responding', quota_limited: 'quota_limited',
    qa_passed: 'qa_passed', qa_failed: 'qa_failed', meeting: 'meeting', approval: 'approval', idle: 'idle', waiting: 'idle', away: 'away', offline: 'offline' };

  function toLive(list, known) {
    var out = {};
    if (!known || !Array.isArray(list)) return out;
    list.forEach(function (m) {
      if (!m || !m.id || m.scenePlaceholder) return;
      var v = MAP[m.status];
      /* 끝난 뒤에도 남아 있는 '업무 중'은 실제 업무로 보이지 않게 한다. */
      if ((v === 'working' || v === 'responding') && root.HQOfficeWork && !root.HQOfficeWork.busyIsCurrent(m, Date.now())) return;
      if (v) out[m.id] = v;
    });
    return out;
  }
  function apply(live) {
    lastLive = live;
    if (!scene) { pending = live; return; }
    var now = Date.now(), merged = Object.assign({}, live);
    Object.keys(localLive).forEach(function (id) {
      var o = localLive[id];
      if (o.until && now > o.until) { delete localLive[id]; return; }
      merged[id] = o.v;
    });
    live = merged;
    var key = JSON.stringify(live);
    if (key === lastKey) return;
    lastKey = key;
    scene.actors.forEach(function (a) { scene.setLive(a.id, live[a.id] || 'auto'); });
  }
  function mount() {
    var stage = d.getElementById('v5Stage');
    if (!stage || !root.HQOfficeV6) return;
    var host = d.createElement('div');
    host.className = 'v6-live-host';
    stage.appendChild(host);
    stage.dataset.office = 'v6';
    /* V5 가 레이아웃을 불러온 뒤 stage 를 비우므로(replaceChildren) 사라지면 다시 붙인다. */
    if (root.MutationObserver) {
      new root.MutationObserver(function () {
        if (host.parentNode !== stage && stage.dataset.office === 'v6') stage.appendChild(host);
      }).observe(stage, { childList: true });
    }
    root.HQOfficeV6.boot({ stage: host }).then(function (s) {
      scene = s;
      root.HQOfficeV6Scene = s;
      if (pending) apply(pending);
      var lastPress = null;
      s.onPick = function (id, anchor, ev) {
        var previous = lastPress, api = root.HQOfficeAssignments;
        lastPress = ev && ev.pointerType === 'mouse' ? {id:id, at:ev.timeStamp, x:ev.clientX, y:ev.clientY} : null;
        if (lastPress && previous && previous.id === id && ev.timeStamp - previous.at < 380 &&
            Math.hypot(previous.x - ev.clientX, previous.y - ev.clientY) < 7 && api && api.account(id)) {
          lastPress = null; closePicker(); api.compose(id); return;
        }
        openPicker(id, anchor, stage);
      };
      buildShiftBar(stage.parentNode && stage.closest ? (stage.closest('#hqSingleOffice') || stage.parentNode) : stage);
    }).catch(function () {
      stage.dataset.office = 'v5';
      if (host.parentNode) host.parentNode.removeChild(host);
    });
  }
  /* ── 캐릭터를 눌러 상태 변경 ─────────────────────────────
     실제 멤버는 app.js(HQCrewStatus)로 저장 → 서버 연결 시 PATCH. 보조 역할처럼 멤버 목록에 없는 캐릭터는 이 화면에서만 바뀐다. */
  var PICK = [['busy', '업무', 'working'], ['meeting', '회의', 'meeting'], ['approval', '결재 대기', 'approval'],
    ['idle', '휴식', 'idle'], ['away', '자리 비움', 'away'], ['offline', '오프라인', 'offline']];
  var picker = null, pickerAnchor = null, pickerTimer = null, pickerPlace = null;
  function elapsedLabel(ms) {
    var mins = Math.max(0, Math.floor(ms / 60000));
    var days = Math.floor(mins / 1440), hours = Math.floor(mins % 1440 / 60), rest = mins % 60;
    return (days ? days + '일 ' : '') + (hours ? hours + '시간 ' : '') + ((!days && !hours) || rest ? rest + '분' : '');
  }
  function placePicker(box, anchor, host) {
    var hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    var vp = root.visualViewport, vx = vp ? vp.offsetLeft : 0, vy = vp ? vp.offsetTop : 0;
    var vw = vp ? vp.width : root.innerWidth, vh = vp ? vp.height : root.innerHeight;
    var leftEdge = Math.max(hr.left, vx) + 8, rightEdge = Math.min(hr.right, vx + vw) - 8;
    var topEdge = Math.max(hr.top, vy) + 8, bottomEdge = Math.min(hr.bottom, vy + vh) - 12;
    var dock = host.querySelector('.v54-work-dock');
    var dr = dock && dock.getClientRects().length ? dock.getBoundingClientRect() : null;
    if (dr && dr.width > dr.height) topEdge = Math.max(topEdge, dr.bottom + 8); /* 왼쪽 세로 메뉴는 위를 가리지 않는다 */
    var mobile = vw <= 600, width = Math.max(0, Math.min(mobile ? 420 : 300, rightEdge - leftEdge));
    var maxHeight = Math.max(0, bottomEdge - topEdge);
    box.style.width = width + 'px'; box.style.maxHeight = maxHeight + 'px';
    var h = Math.min(box.offsetHeight, maxHeight);
    var left = mobile ? (leftEdge + rightEdge - width) / 2 : Math.max(leftEdge, Math.min(rightEdge - width, ar.left + ar.width / 2 - width / 2));
    var top = mobile ? bottomEdge - h : ar.bottom + 6;
    if (!mobile && top + h > bottomEdge) top = ar.top - h - 6;
    top = Math.max(topEdge, Math.min(bottomEdge - h, top));
    box.style.left = (left - hr.left) + 'px'; box.style.top = (top - hr.top) + 'px';
  }
  function closePicker(restoreFocus) {
    if (pickerTimer) { root.clearInterval(pickerTimer); pickerTimer = null; }
    if (pickerPlace) {
      root.removeEventListener('resize', pickerPlace);
      if (root.visualViewport) { root.visualViewport.removeEventListener('resize', pickerPlace); root.visualViewport.removeEventListener('scroll', pickerPlace); }
      pickerPlace = null;
    }
    if (picker) { picker.remove(); picker = null; }
    if (scene) scene.markActor('selected', null);
    if (restoreFocus === true && pickerAnchor && pickerAnchor.isConnected && !pickerAnchor.hidden) pickerAnchor.focus({preventScroll:true});
    pickerAnchor = null;
  }
  d.addEventListener('pointerdown', function (ev) { if (picker && !picker.contains(ev.target)) closePicker(); }, true);
  d.addEventListener('keydown', function (ev) { if (picker && ev.key === 'Escape') { ev.preventDefault(); closePicker(true); } }, true);
  function locate(id) {
    var state = scene.state[id];
    if (!state || state.off) return;
    closePicker();
    var stage = d.getElementById('v5Stage');
    stage.dispatchEvent(new root.CustomEvent('hq:locate', {detail:{x:state.x+(state.ox||0), y:state.y-state.cfg.h/2}}));
    (state.chip.hidden ? state.el : state.chip).focus({preventScroll:true});
    state.el.classList.add('v6-located');
    root.clearTimeout(state.locateTimer);
    state.locateTimer = root.setTimeout(function(){ state.el.classList.remove('v6-located'); }, 2500);
  }
  function node(tag, label, cls) {
    var el = d.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    if (tag === 'button') el.type = 'button';
    return el;
  }
  function describe(state) {
    var info = scene.chipText(state), api = root.HQOfficeAssignments;
    var source = api && api.source ? api.source() : 'unknown';
    if (state.off) return '지도 밖';
    if (info.kind === 'observed') return '세션 · ' + info.text;
    if (state.jobDemo || (source === 'demo' && state.jobLabel)) return '예시 · ' + info.text;
    if (info.kind === 'staged') return '일과 · ' + info.text;
    return (source === 'server' && !localLive[state.cfg.id] ? '연결 · ' : '화면 · ') + info.text;
  }
  function buildGallery(bar) {
    var trigger = node('button','캐릭터 도감','v6-gallery-open');
    trigger.setAttribute('aria-haspopup','dialog');
    bar.append(trigger);
    var modal = node('dialog',null,'v6-gallery');
    modal.setAttribute('aria-label','캐릭터 도감');
    var header = node('header'), close = node('button','닫기'), grid = node('div',null,'v6-gallery-grid');
    header.append(node('h2','캐릭터 도감'),close);
    modal.append(header,node('p','일과는 지도 연출입니다. 업무 지시를 누르면 개인 채팅이 열립니다.'),grid);
    d.body.append(modal);
    var timer;
    close.onclick = function(){ modal.close(); };
    modal.addEventListener('close',function(){ root.clearInterval(timer); });
    trigger.onclick = function(){
      closePicker();
      grid.replaceChildren();
      var api = root.HQOfficeAssignments;
      var kit = {jihun:'clipboard',gpt:'notebook',pickle1:'folder',pickle2:'phone',
        claude:'headset',notion:'binder',gemini:'paper-stack',muse:'tablet',
        'gpt.plan':'clipboard','gpt.ux':'tablet','pickle1.infra':'laptop-open',
        'claude.fe':'laptop-open','claude.be':'headset','pickle2.life':'camera'};
      var cards = scene.actors.map(function(a){
        var card = node('article'), image = node('img'), status = node('small'), actions = node('div');
        var find = node('button','위치 보기'), state = scene.state[a.id];
        image.alt = ''; image.draggable = false;
        image.onerror = function(){ image.onerror = null; image.src = state.img.src; };
        image.src = root.HQOfficeV6.spriteFor(a,'idle/front',0);
        var desk = scene.slotDoc.slots.find(function(slot){return slot.kind === 'work' && slot.member === a.id;});
        var area = desk ? desk.label.split('·').slice(0,-1).join('·') : '';
        var prop = node('img',null,'v6-kit'), title = node('span'), zone = node('small',area);
        prop.alt = ''; prop.onerror = function(){prop.hidden = true;};
        prop.src = 'assets/plush-v3/props/' + (kit[a.id] || 'folder') + '.webp';
        card.append(image,prop,node('strong',a.name),zone,status,title);
        find.onclick = function(){ if (!state.off) { modal.close(); locate(a.id); } };
        actions.append(find);
        if (api && api.account(a.id)) {
          var chat = node('button','업무 지시');
          chat.onclick = function(){ modal.close(); api.compose(a.id); };
          actions.append(chat);
        }
        card.append(actions); grid.append(card);
        return function(jobs){
          var job = (jobs[a.id] || [])[0];
          title.textContent = job && job.title || '';
          title.hidden = !title.textContent;
          status.textContent = describe(state);
          find.disabled = !!state.off;
        };
      });
      function refresh(){
        var jobs = api ? api.jobs() : {};
        cards.forEach(function(update){ update(jobs); });
      }
      refresh(); timer = root.setInterval(refresh,2000);
      modal.showModal(); modal.scrollTop = 0;
    };
  }
  function openPicker(id, anchor, stage) {
    closePicker();
    var actor = scene.actors.filter(function (a) { return a.id === id; })[0];
    if (!actor || !scene.state[id] || scene.state[id].off) return;
    scene.markActor('selected', id); pickerAnchor = anchor;
    var crew = root.HQCrewStatus, real = !!(crew && crew.has(id));
    var cur = real ? crew.get(id) : (localLive[id] ? PICK.filter(function (p) { return p[2] === localLive[id].v; }).map(function (p) { return p[0]; })[0] : null);
    var box = d.createElement('div');
    box.className = 'v6-pick'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', actor.name + ' 상태 변경');
    var head = d.createElement('div'); head.className = 'v6-pick__head';
    // Keep a stable front view even while the actor moves away.
    var portrait = d.createElement('img');
    portrait.className = 'v6-pick__portrait';
    portrait.alt = ''; portrait.draggable = false;
    portrait.onerror = function () {
      var fallback = scene.state[id] && scene.state[id].img.getAttribute('src');
      if (fallback && fallback !== portrait.getAttribute('src')) {
        portrait.onerror = function () { portrait.hidden = true; };
        portrait.src = fallback;
      } else portrait.hidden = true;
    };
    portrait.src = root.HQOfficeV6.spriteFor(actor, 'idle/front', 0);
    head.append(portrait);
    var identity = node('div',null,'v6-identity'), zoom = node('button','위치 확대');
    zoom.onclick = function(){ locate(id); };
    identity.append(node('b',actor.name),node('small',describe(scene.state[id])),zoom);
    head.append(identity);
    var x = d.createElement('button'); x.type = 'button'; x.className = 'v6-pick__x'; x.setAttribute('aria-label', '닫기'); x.textContent = '×';
    x.addEventListener('click', function () { closePicker(true); }); head.append(x);
    box.append(head);
    var assignments = root.HQOfficeAssignments;
    if (!assignments || !assignments.account(id)) {
      pickerTimer = root.setInterval(function(){
        if (scene.state[id].off) { closePicker(); return; }
        identity.querySelector('small').textContent = describe(scene.state[id]);
      },1000);
    } else {
      var command = d.createElement('button');
      command.type = 'button'; command.className = 'v6-pick__auto';
      command.textContent = actor.name + '에게 업무 지시';
      command.onclick = function () { closePicker(); assignments.compose(id); };
      box.append(command);
      var details = d.createElement('details'), summary = d.createElement('summary'), list = d.createElement('div');
      details.className = 'v6-pick__jobs'; details.open = (assignments.jobs()[id] || []).length <= 3;
      details.append(summary, list); box.append(details);
      var sessionNote=d.createElement('p');sessionNote.className='v6-session-picker';sessionNote.textContent='세션 미확인 · 실행권과 별개';box.append(sessionNote);
      var jobSig = '', previousCount = (assignments.jobs()[id] || []).length;
      function refreshJobs() {
        var jobs = assignments.jobs()[id] || [], now = Date.now(), st = scene.state[id];
        var obs=root.HQSessionObservation&&root.HQSessionObservation.account(id,now);sessionNote.textContent=(obs?obs.label:'세션 미확인')+' · 업무 실행권·결재와 별개';
        if (!st || st.off) { closePicker(); return; }
        identity.querySelector('small').textContent = describe(st);
        var status = st.jobLabel || (jobs.length ? '회신 대기' : '담당 업무 없음');
        var rows = jobs.map(function (job) {
          var elapsed = Number.isFinite(job.at) ? ' · 지시 후 ' + elapsedLabel(now - job.at) : '';
          return (job.doing ? '진행 중' : '회신 대기') + elapsed + ' · ' + (job.title || '제목 없음');
        });
        if (previousCount <= 3 && jobs.length > 3) details.open = false;
        previousCount = jobs.length;
        var sig = JSON.stringify([status, rows]);
        if (sig === jobSig) return;
        jobSig = sig;
        summary.textContent = status + ' · ' + jobs.length + '건';
        list.replaceChildren();
        rows.forEach(function (row) { var line = d.createElement('div'); line.textContent = row; list.append(line); });
        if (!rows.length) { var empty = d.createElement('div'); empty.textContent = '현재 확인 가능한 진행·미회신 업무가 없습니다.'; list.append(empty); }
      }
      refreshJobs();
      if (pickerTimer) root.clearInterval(pickerTimer);
      pickerTimer = root.setInterval(refreshJobs, 1000);
    }
    var grid = d.createElement('div'); grid.className = 'v6-pick__grid';
    PICK.forEach(function (p) {
      var btn = d.createElement('button'); btn.type = 'button'; btn.textContent = p[1];
      btn.setAttribute('aria-pressed', String(cur === p[0]));
      btn.addEventListener('click', function () {
        /* 실제 멤버도 서버 반영이 돌아올 때까지 90초간 화면에 먼저 보여 준다. */
        if (real) crew.apply(id, p[0]);
        localLive[id] = { v: p[2], until: real ? Date.now() + 90000 : 0 };
        lastKey = '';
        apply(lastLive);
        closePicker();
      });
      grid.append(btn);
    });
    box.append(grid);
    var auto = d.createElement('button'); auto.type = 'button'; auto.className = 'v6-pick__auto';
    auto.textContent = real ? '고르면 실제 상태로 저장돼요' : '자동 일과로 되돌리기 (화면 전용)';
    auto.disabled = real;
    auto.addEventListener('click', function () { delete localLive[id]; lastKey = ''; apply(lastLive); closePicker(); });
    box.append(auto);
    var host = stage.closest ? (stage.closest('#hqSingleOffice') || stage.parentNode) : stage.parentNode;
    box.style.overflowY = 'auto';
    host.append(box);
    picker = box;
    pickerPlace = function () { if (picker === box) placePicker(box, anchor, host); };
    pickerPlace();
    root.addEventListener('resize', pickerPlace);
    if (root.visualViewport) { root.visualViewport.addEventListener('resize', pickerPlace); root.visualViewport.addEventListener('scroll', pickerPlace); }
    box.addEventListener('toggle', pickerPlace, true);
    x.focus({preventScroll:true});
  }
  /* ── 출근/퇴근 버튼 (연출 전용, 오늘 하루만 기억) ─────────── */
  var SHIFT_KEY = 'hq-v6-shift';
  function today() { return root.HQOfficeV6.kstDayKey(new Date()); }
  function loadShift() {
    try { var v = JSON.parse(root.localStorage.getItem(SHIFT_KEY) || 'null'); return v && v.day === today() ? v.mode : null; } catch (e) { return null; }
  }
  function saveShift(mode) {
    try { if (mode) root.localStorage.setItem(SHIFT_KEY, JSON.stringify({ day: today(), mode: mode })); else root.localStorage.removeItem(SHIFT_KEY); } catch (e) { /* 저장 불가해도 화면은 동작 */ }
  }
  function buildShiftBar(parent) {
    var bar = d.createElement('div');
    bar.className = 'v6-shift-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '오피스 일과');
    /* 평소에는 지금 모드만 보이는 작은 버튼 하나 — 펼친 묶음이 카페 자리를 가리지 않게 한다. */
    var toggle = d.createElement('button'), menu = d.createElement('div');
    toggle.type = 'button'; toggle.className = 'v6-shift-toggle';
    menu.className = 'v6-shift-menu'; menu.id = 'v6ShiftMenu'; menu.hidden = true;
    toggle.setAttribute('aria-controls', menu.id);
    bar.append(toggle, menu); buildGallery(bar);
    function open(on) { menu.hidden = !on; toggle.setAttribute('aria-expanded', String(on)); }
    open(false);
    toggle.addEventListener('click', function () { open(menu.hidden); });
    d.addEventListener('pointerdown', function (ev) { if (!menu.hidden && !bar.contains(ev.target)) open(false); }, true);
    bar.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !menu.hidden) { ev.stopPropagation(); open(false); toggle.focus(); } });
    var buttons = {};
    [['in', '출근'], ['out', '퇴근'], ['brief', '대회의실 소집'], ['desk', '자리 복귀'], ['break', '휴식'], ['auto', '자동 일과']].forEach(function (b) {
      var btn = d.createElement('button');
      btn.type = 'button'; btn.dataset.shift = b[0]; btn.textContent = b[1];
      btn.title = b[1] + ' · 다시 누르면 자동 일과';
      btn.addEventListener('click', function () {
        var next = b[0] === 'auto' || scene.shift === b[0] ? null : b[0];
        set(next); open(false); toggle.focus({ preventScroll: true });
      });
      menu.appendChild(btn); buttons[b[0]] = btn;
    });
    function set(mode) { show(scene.setShift(mode)); }
    function show(m) {
      saveShift(m);
      toggle.textContent = '일과 · ' + (m ? buttons[m].textContent : '자동') + ' ▾';
      Object.keys(buttons).forEach(function (k) { buttons[k].setAttribute('aria-pressed', String(k === m || (k === 'auto' && m === null))); });
    }
    scene.onShift = show; /* 자정을 넘기면 장면이 자동 일과로 되돌린다 */
    parent.appendChild(bar);
    /* 줌 버튼 묶음(.v54-camera) 바로 위에 붙인다. 위치는 화면 크기에 따라 바뀌므로 매번 잰다. */
    function place() {
      var cam = d.querySelector('#hqSingleOffice .v54-camera');
      var box = parent.getBoundingClientRect();
      if (!cam || !cam.offsetParent) { bar.style.left = '14px'; bar.style.bottom = ''; bar.style.top = '14px'; return; }
      var r = cam.getBoundingClientRect();
      bar.style.top = '';
      bar.style.left = Math.round(r.left - box.left) + 'px';
      bar.style.bottom = Math.round(box.bottom - r.top + 8) + 'px';
    }
    place();
    root.addEventListener('resize', place);
    root.setTimeout(place, 600);
    root.setTimeout(place, 2000);
    set(loadShift());
  }
  root.HQOfficeV6Live = {
    sync: function (list, known) { apply(toLive(list, known)); },
    toLive: toLive
  };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mount); else mount();
})(typeof window !== 'undefined' ? window : this);
