(function () {
  var btn = document.getElementById('campusToggle');
  var view = document.getElementById('campusView');
  var old = document.querySelector('.floorwrap');
  if (!btn || !view || !old) return;

  var MEETING_SPOTS = [
    [61.0, 22.0], [71.0, 19.5], [80.0, 22.0], [61.0, 32.5], [71.0, 35.0], [80.0, 32.5]
  ];
  var LOUNGE_SPOTS = [
    [76.5, 68.5], [83.5, 68.5], [86.0, 74.5], [74.5, 77.5], [80.5, 79.0], [86.0, 80.5]
  ];

  var ROOM_VIEWS = {
    ceo: {
      bg: 'assets/room-ceo.png?v=1',
      alt: '대표실 클로즈업 — 집무 책상 및 한강뷰',
      seats: [[52.0, 56.0]]
    },
    meeting: {
      bg: 'assets/room-meeting.png?v=1',
      alt: '대회의실 클로즈업 — 타원형 테이블 및 화이트보드',
      seats: [[36.0, 54.0], [48.0, 48.0], [60.0, 52.0], [40.0, 68.0], [52.0, 72.0], [63.0, 64.0]]
    },
    desks: {
      bg: 'assets/room-desks.png?v=1',
      alt: '업무 파티션 6부스 클로즈업 — 독립 워크스테이션',
      seats: [[24.0, 42.0], [48.0, 40.0], [73.0, 39.0], [22.0, 71.0], [49.0, 70.0], [76.0, 68.0]]
    },
    lounge: {
      bg: 'assets/room-lounge.png?v=1',
      alt: '라운지 클로즈업 — 소파 휴식 공간',
      seats: [[41.0, 50.0], [56.0, 47.0], [67.0, 54.0], [38.0, 64.0], [55.0, 72.0], [66.0, 68.0]]
    }
  };

  var ISO_MAP = {
    jihun: 'assets/iso-jihun-sit.png',
    pickle1: 'assets/iso-pickle1-sit.png',
    pickle2: 'assets/iso-pickle2-sit.png',
    gpt: 'assets/iso-gpt-sit.png',
    claude: 'assets/iso-claude-sit.png',
    notion: 'assets/iso-notion-sit.png',
    gemini: 'assets/iso-gemini-sit.png'
  };

  var collabPeer = null; // { fromId, toId } when sharing work

  var ROOM_LABELS = [
    { zone: 'ceo', text: '대표실', pos: [17.0, 10.0] },
    { zone: 'meeting', text: '회의실', pos: [60.0, 10.0] },
    { zone: 'desks', text: '업무존', pos: [14.0, 41.0] },
    { zone: 'lounge', text: '라운지', pos: [74.0, 52.0] }
  ];

  var ZONES = [
    { id: 'ceo', label: '대표실', members: ['jihun'], seats: [[25.5, 35.5]] },
    { id: 'meeting', label: '대회의실', members: [], seats: MEETING_SPOTS },
    { id: 'desks', label: '업무 파티션', members: ['gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'], seats: [[20.0, 58.5], [36.0, 58.5], [52.0, 58.5], [20.0, 79.0], [36.0, 79.0], [52.0, 79.0]] },
    { id: 'lounge', label: '라운지', members: [], seats: LOUNGE_SPOTS }
  ];

  var selected = 'all';
  var activeActorId = null;
  var moodOverride = null;
  var lastKey = '';

  function autoMood() {
    var h = new Date().getHours();
    return (h >= 18 || h < 6) ? 'night' : 'day';
  }

  function readActors() {
    return Array.from(document.querySelectorAll('#actors .ava')).map(function (el) {
      var tag = el.querySelector('.ava__tag b');
      var prop = el.querySelector('.ava__prop');
      var speech = el.querySelector('.ava__bubble b');
      var img = el.querySelector('.ava__ch img');
      return {
        id: el.dataset.id,
        status: el.dataset.status || 'online',
        name: tag ? tag.textContent : el.dataset.id,
        task: el.dataset.task || "등록된 업무가 없습니다.",
        label: el.dataset.statusLabel,
        icon: prop && !prop.hidden ? prop.textContent : '',
        speech: speech ? speech.textContent.trim() : '',
        imgSrc: img ? img.getAttribute('src') : '',
        ch: el.querySelector('.ava__ch'),
        sourceEl: el
      };
    });
  }

  function zoneMembers(zone, actors) {
    return actors.filter(function (a) {
      if (a.status === 'meeting') return zone.id === 'meeting';
      if (a.status === 'idle' || a.status === 'away') return zone.id === 'lounge';
      return zone.members.indexOf(a.id) !== -1;
    });
  }

  function summarizeList(list) {
    if (!list.length) return '대기 중';
    return list.map(function (a) {
      var st = a.status === 'busy' ? '💻' : (a.status === 'meeting' ? '🗣️' : (a.status === 'idle' ? '☕' : (a.status === 'offline' ? '⏸️' : '🟢')));
      var txt = a.speech && a.status !== 'offline' ? ' · ' + a.speech : '';
      return st + ' ' + a.name + txt;
    }).join('  |  ');
  }

  function renderBuilding(stage, actors) {
    var wrap = document.createElement('div');
    wrap.className = 'campus-building';

    var bg = document.createElement('img');
    bg.className = 'campus-bg';
    bg.src = 'assets/campus-hq.png?v=1';
    bg.alt = '전체 빌딩 한눈에 보기 — 3F 임원·회의 / 2F 6계정 전문실 / 1F 라운지·인프라';
    wrap.append(bg);

    var floors = [
      { title: '3F · 임원 · 운영총괄 · 회의', target: 'ceo', top: '16%', members: actors.filter(function (a) { return a.id === 'jihun' || a.id === 'gpt' || a.status === 'meeting'; }) },
      { title: '2F · 6계정 실무 (인프라 · 지원 · 기술 · 혁신 · 전략)', target: 'desks', top: '46%', members: actors.filter(function (a) { return ['pickle1', 'pickle2', 'claude', 'notion', 'gemini'].indexOf(a.id) !== -1 && a.status !== 'idle' && a.status !== 'meeting'; }) },
      { title: '1F · 대형 라운지 · 시스템 운영실 · 자료실', target: 'lounge', top: '76%', members: actors.filter(function (a) { return a.status === 'idle'; }) }
    ];

    floors.forEach(function (fl) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'campus-floor-pill';
      card.style.top = fl.top;
      card.innerHTML = '<b>' + fl.title + '</b><span>' + summarizeList(fl.members) + '</span>';
      card.onclick = function () { selected = fl.target; render(true); };
      wrap.append(card);
    });

    stage.append(wrap);
  }

  function render(force) {
    var actors = readActors();
    var mood = moodOverride || autoMood();
    var key = selected + '|' + mood + '|' + (activeActorId || '') + '|' + (collabPeer ? collabPeer.fromId + '>' + collabPeer.toId : '') + '|' + actors.map(function (a) {
      return JSON.stringify([a.id, a.name, a.status, a.task, a.icon, a.speech]);
    }).join(',');
    if (!force && key === lastKey) return;
    lastKey = key;
    view.replaceChildren();

    var nav = document.createElement('div');
    nav.className = 'campus-tabs';
    var counts = {
      all: actors.length,
      ceo: zoneMembers(ZONES[0], actors).length,
      meeting: zoneMembers(ZONES[1], actors).length,
      desks: zoneMembers(ZONES[2], actors).length,
      lounge: zoneMembers(ZONES[3], actors).length
    };
    [['all', '전체 오피스'], ['ceo', '대표실'], ['meeting', '대회의실'], ['desks', '업무 파티션'], ['lounge', '라운지'], ['building', '🏢 전체 빌딩']].forEach(function (pair) {
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'btn btn--sm';
      var cnt = counts[pair[0]];
      t.textContent = pair[1] + (typeof cnt === 'number' ? ' ' + cnt : '');
      t.setAttribute('aria-pressed', String(pair[0] === selected));
      t.onclick = function () { selected = pair[0]; render(true); };
      nav.append(t);
    });

    var moodBtn = document.createElement('button');
    moodBtn.type = 'button';
    moodBtn.className = 'btn btn--sm btn--ghost campus-mood-btn';
    moodBtn.textContent = mood === 'night' ? '🌙 야경' : '☀️ 낮';
    moodBtn.title = '낮/야경 배경 전환';
    moodBtn.onclick = function () { moodOverride = (mood === 'night' ? 'day' : 'night'); render(true); };
    nav.append(moodBtn);
    view.append(nav);

    var stage = document.createElement('div');
    stage.className = 'campus-stage';
    stage.dataset.zone = selected;
    stage.dataset.mood = mood;

    if (selected === 'building') {
      renderBuilding(stage, actors);
    } else if (ROOM_VIEWS[selected]) {
      var rv = ROOM_VIEWS[selected];
      var canvas = document.createElement('div');
      canvas.className = 'campus-canvas campus-canvas--room';

      var bg = document.createElement('img');
      bg.className = 'campus-bg';
      bg.src = rv.bg;
      bg.alt = rv.alt;
      canvas.append(bg);

      var targetZone = ZONES.find(function (z) { return z.id === selected; });
      var list = targetZone ? zoneMembers(targetZone, actors) : [];
      list.forEach(function (m, idx) {
        var seatIndex = targetZone.members.length ? targetZone.members.indexOf(m.id) : idx;
        var spot = rv.seats[seatIndex % rv.seats.length];
        var actor = document.createElement('button');
        actor.type = 'button';
        actor.className = 'campus-actor campus-actor--room' + (activeActorId === m.id ? ' is-focused' : '');
        actor.dataset.id = m.id;
        actor.dataset.status = m.status;
        actor.style.left = spot[0] + '%';
        actor.style.top = spot[1] + '%';
        actor.title = m.name + ' · ' + targetZone.label + (m.speech ? ' — ' + m.speech : '');
        actor.onclick = function () {
          activeActorId = m.id;
          render(true);
          var det = view.querySelector(".campus-detail");
          if (det && det.focus) det.focus({ preventScroll: true });
        };

        var isMobileRoom = window.innerWidth <= 760;
        if ((activeActorId === m.id && (m.speech || m.task)) || (!isMobileRoom && m.id === 'jihun' && m.speech)) {
          var bubble = document.createElement('span');
          bubble.className = 'campus-actor__speech';
          var rawText = m.speech || ('🔧 ' + m.task);
          bubble.textContent = rawText.length > 22 ? rawText.slice(0, 21) + '…' : rawText;
          actor.append(bubble);
        }

        var art = document.createElement('img');
        art.className = 'campus-actor__img';
        art.src = ISO_MAP[m.id] || m.imgSrc;
        art.alt = '';
        art.draggable = false;
        actor.append(art);

        var tag = document.createElement('span');
        tag.className = 'campus-actor__tag';
        tag.textContent = (m.icon ? m.icon + ' ' : '') + m.name;
        actor.append(tag);

        canvas.append(actor);
      });

      stage.append(canvas);
    } else {
      var canvas = document.createElement('div');
      canvas.className = 'campus-canvas';

      var bg = document.createElement('img');
      bg.className = 'campus-bg';
      bg.src = 'assets/office-v34-day.png?v=1';
      bg.alt = '밝은 3D 아이소메트릭 오피스 — 대표실 · 대회의실 · 6인 업무존 · 라운지';
      canvas.append(bg);

      ROOM_LABELS.forEach(function (rm) {
        var lbl = document.createElement('span');
        lbl.className = 'campus-room-label' + (selected !== 'all' && rm.zone !== selected ? ' is-dim' : '');
        lbl.style.left = rm.pos[0] + '%';
        lbl.style.top = rm.pos[1] + '%';
        lbl.textContent = rm.text;
        canvas.append(lbl);
      });

      var seatLookup = {};
      ZONES.forEach(function (zone) {
        var list = zoneMembers(zone, actors);
        list.forEach(function (m, idx) {
          var seatIndex = zone.members.length ? zone.members.indexOf(m.id) : idx;
          seatLookup[m.id] = zone.seats[seatIndex % zone.seats.length];
        });
      });

      ZONES.forEach(function (zone) {
        var dim = selected !== 'all' && zone.id !== selected;
        var list = zoneMembers(zone, actors);

        list.forEach(function (m, idx) {
          var seatIndex = zone.members.length ? zone.members.indexOf(m.id) : idx;
          var spot = zone.seats[seatIndex % zone.seats.length];
          var isCollab = collabPeer && collabPeer.fromId === m.id && seatLookup[collabPeer.toId];
          if (isCollab) {
            spot = [seatLookup[collabPeer.toId][0] + 4.5, seatLookup[collabPeer.toId][1] + 2.5];
          }

          var actor = document.createElement('button');
          actor.type = 'button';
          actor.className = 'campus-actor' + (dim ? ' is-dim' : '') + (activeActorId === m.id ? ' is-focused' : '');
          actor.dataset.id = m.id;
          actor.dataset.status = m.status;
          actor.style.left = spot[0] + '%';
          actor.style.top = spot[1] + '%';
          actor.title = m.name + ' · ' + zone.label + (m.speech ? ' — ' + m.speech : '');
          actor.onclick = function () {
            activeActorId = m.id;
            render(true);
            var det = view.querySelector(".campus-detail");
            if (det && det.focus) det.focus({ preventScroll: true });
          };

          var isMobile = window.innerWidth <= 760;
          if (isCollab || (activeActorId === m.id && (m.speech || m.task)) || (!isMobile && m.id === 'jihun' && m.speech)) {
            var bubble = document.createElement('span');
            bubble.className = 'campus-actor__speech';
            var rawText = isCollab ? '📋 업무 공유 중' : (m.speech || ('🔧 ' + m.task));
            bubble.textContent = rawText.length > 18 ? rawText.slice(0, 17) + '…' : rawText;
            actor.append(bubble);
          }

          var art = document.createElement('img');
          art.className = 'campus-actor__img';
          art.src = ISO_MAP[m.id] || m.imgSrc;
          art.onerror = function () { this.onerror = null; this.src = m.imgSrc; };
          art.alt = '';
          art.draggable = false;
          actor.append(art);

          var tag = document.createElement('span');
          tag.className = 'campus-actor__tag';
          tag.textContent = (m.icon ? m.icon + ' ' : '') + m.name;
          actor.append(tag);

          var bar = document.createElement('span');
          bar.className = 'campus-actor__bar';
          var fill = document.createElement('i');
          var pct = m.status === 'busy' ? 72 : (m.status === 'meeting' ? 55 : (m.status === 'offline' ? 0 : 28));
          fill.style.width = pct + '%';
          bar.append(fill);
          actor.append(bar);

          canvas.append(actor);
        });
      });

      stage.append(canvas);
    }

    view.append(stage);

    var member = actors.find(function (a) { return a.id === activeActorId; });
    if (member && selected !== 'building') {
      var detail = document.createElement('section');
      detail.className = 'campus-detail';
      detail.tabIndex = -1;
      detail.setAttribute('aria-label', '선택한 멤버 업무');
      var title = document.createElement('strong');
      title.textContent = member.name + ' · ' + member.label;
      var task = document.createElement('p');
      task.textContent = member.task;
      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn btn--sm';
      edit.textContent = '상태·업무 편집';
      edit.onclick = function () { member.sourceEl.click(); };
      detail.append(title, task, edit);
      view.append(detail);
    }
    var quota = document.createElement('div');
    quota.className = 'campus-quota';
    actors.filter(function (a) { return a.id !== 'jihun'; }).forEach(function (a) {
      var row = document.createElement('div');
      row.className = 'campus-quota__item';
      var name = document.createElement('b');
      name.textContent = a.name;
      var value = document.createElement('span');
      value.dataset.tokenQuota = a.id;
      row.append(name, value);
      quota.append(row);
    });
    HQQuota.paint(quota);
    view.append(quota);

    var note = document.createElement('p');
    note.className = 'campus-note';
    note.textContent = selected === 'building'
      ? '전체 빌딩 한눈에 보기 · 층 카드 클릭 시 해당 구역으로 바로 이동합니다'
      : '대표 지시 → GPT 지휘 → 피클1·2 실행 → 교차 검수 · 시간대별 낮/야경 자동 전환';
    view.append(note);
  }

  btn.onclick = function () {
    var on = view.hidden;
    view.hidden = !on;
    old.hidden = on;
    btn.setAttribute('aria-expanded', String(on));
    btn.textContent = on ? '기존 1층 맵' : '통유리 오피스';
    if (on) render(true);
    else window.dispatchEvent(new Event('resize'));
  };

  var timer;
  var actorsEl = document.getElementById('actors');
  if (actorsEl) {
    new MutationObserver(function () {
      if (view.hidden) return;
      clearTimeout(timer);
      timer = setTimeout(render, 180);
    }).observe(actorsEl, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-status', 'data-seat', 'data-task'] });
  }

  if (!view.hidden) render(true);

  function updateCollabPositions() {
    if (selected !== 'all') return;
    var canvas = view.querySelector('.campus-canvas');
    if (!canvas) return;
    var actors = readActors();
    var seatLookup = {};
    ZONES.forEach(function (zone) {
      var list = zoneMembers(zone, actors);
      list.forEach(function (m, idx) {
        var seatIndex = zone.members.length ? zone.members.indexOf(m.id) : idx;
        seatLookup[m.id] = zone.seats[seatIndex % zone.seats.length];
      });
    });
    canvas.querySelectorAll('.campus-actor').forEach(function (el) {
      var id = el.dataset.id;
      var spot = seatLookup[id];
      if (!spot) return;
      var isCollab = collabPeer && collabPeer.fromId === id && seatLookup[collabPeer.toId];
      if (isCollab) {
        el.style.left = (seatLookup[collabPeer.toId][0] + 4.5) + '%';
        el.style.top = (seatLookup[collabPeer.toId][1] + 2.5) + '%';
      } else {
        el.style.left = spot[0] + '%';
        el.style.top = spot[1] + '%';
      }
    });
  }

  setInterval(function () {
    if (document.hidden || view.hidden || selected !== 'all') return;
    var active = readActors().filter(function (a) { return a.status === 'busy' || a.status === 'online'; });
    if (active.length < 2) { collabPeer = null; return; }
    if (collabPeer) {
      collabPeer = null;
    } else {
      var from = active[Math.floor(Math.random() * active.length)];
      var others = active.filter(function (a) { return a.id !== from.id; });
      var to = others[Math.floor(Math.random() * others.length)];
      collabPeer = { fromId: from.id, toId: to.id };
    }
    updateCollabPositions();
  }, 9000);
})();
