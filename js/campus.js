(function () {
  var btn = document.getElementById('campusToggle');
  var view = document.getElementById('campusView');
  var old = document.querySelector('.floorwrap');
  if (!btn || !view || !old) return;

  var LOUNGE_SPOTS = [
    [13, 81], [22, 79], [31, 82], [40, 78], [49, 82],
    [57, 78], [18, 72], [29, 71], [39, 70], [49, 71]
  ];

  var ZONES = [
    { id: 'ceo', floor: '3F', label: '3F · 대표실', x: 16, y: 15, members: ['jihun'], seats: [[15, 29]] },
    { id: 'ops_dir', floor: '3F', label: '3F · 운영총괄실 (GPT)', x: 37, y: 15, members: ['gpt'], seats: [[37, 29]] },
    { id: 'meeting', floor: '3F', label: '3F · 대회의실', x: 58, y: 15, members: [], seats: [[52, 27], [58, 26], [64, 27], [54, 32], [62, 32]] },
    { id: 'dev_lead', floor: '3F', label: '3F · 기술개발실 (Claude)', x: 82, y: 15, members: ['claude'], seats: [[82, 29]] },

    { id: 'sys_ops', floor: '2F', label: '2F · 시스템운영 (피클1)', x: 18, y: 41, members: ['pickle1'], seats: [[18, 53]] },
    { id: 'support', floor: '2F', label: '2F · 운영지원 (피클2)', x: 38, y: 41, members: ['pickle2'], seats: [[38, 53]] },
    { id: 'notion_room', floor: '2F', label: '2F · 업무혁신 (Notion)', x: 59, y: 41, members: ['notion'], seats: [[59, 53]] },
    { id: 'gemini_room', floor: '2F', label: '2F · 전략연구 (Gemini)', x: 82, y: 41, members: ['gemini'], seats: [[82, 53]] },

    { id: 'lounge', floor: '1F', label: '1F · 13석 대형 라운지', x: 35, y: 66, members: [], seats: LOUNGE_SPOTS },
    { id: 'server', floor: '1F', label: '1F · 시스템 운영실', x: 70, y: 66, members: [], seats: [[70, 78]] },
    { id: 'archive', floor: '1F', label: '1F · 공동 자료실', x: 87, y: 66, members: [], seats: [[87, 78]] }
  ];

  var selected = 'all';
  var roamOffset = {};

  function readActors() {
    return Array.from(document.querySelectorAll('#actors .ava')).map(function (el) {
      var tag = el.querySelector('.ava__tag b');
      var prop = el.querySelector('.ava__prop');
      var ch = el.querySelector('.ava__ch');
      return {
        id: el.dataset.id,
        status: el.dataset.status || 'online',
        name: tag ? tag.textContent : el.dataset.id,
        icon: prop ? prop.textContent : '',
        ch: ch,
        sourceEl: el
      };
    });
  }

  function zoneMembers(zone, actors) {
    return actors.filter(function (a) {
      if (a.status === 'meeting') return zone.id === 'meeting';
      if (a.status === 'idle') return zone.id === 'lounge';
      return zone.members.indexOf(a.id) !== -1;
    });
  }

  function render() {
    var actors = readActors();
    view.replaceChildren();

    var nav = document.createElement('div');
    nav.className = 'campus-tabs';
    [['all', '전체 층'], ['3F', '3F · 임원/회의/개발'], ['2F', '2F · 6계정 전문실'], ['1F', '1F · 라운지/서버/자료실']].forEach(function (pair) {
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'btn btn--sm';
      t.textContent = pair[1];
      t.setAttribute('aria-pressed', String(pair[0] === selected));
      t.onclick = function () { selected = pair[0]; render(); };
      nav.append(t);
    });
    view.append(nav);

    var stage = document.createElement('div');
    stage.className = 'campus-stage';
    stage.dataset.floor = selected;

    var canvas = document.createElement('div');
    canvas.className = 'campus-canvas';

    var img = document.createElement('img');
    img.className = 'campus-bg';
    img.src = 'assets/campus-hq.png?v=1';
    img.alt = '3층 본사 아이소메트릭 배경 — 3F 임원·회의·개발, 2F 6계정 전문실, 1F 대형 라운지·서버실·자료실';
    canvas.append(img);

    ZONES.forEach(function (zone) {
      var dim = selected !== 'all' && zone.floor !== selected;

      var badge = document.createElement('div');
      badge.className = 'campus-zone' + (dim ? ' is-dim' : '');
      badge.style.left = zone.x + '%';
      badge.style.top = zone.y + '%';
      badge.textContent = zone.label;
      canvas.append(badge);

      var list = zoneMembers(zone, actors);
      list.forEach(function (m, idx) {
        var spot = zone.seats[idx % zone.seats.length];
        var dx = idx >= zone.seats.length ? ((idx % 3) - 1) * 3 : 0;
        var dy = idx >= zone.seats.length ? 3 : 0;
        var off = roamOffset[m.id] || [0, 0];

        var actor = document.createElement('button');
        actor.type = 'button';
        actor.className = 'campus-actor' + (dim ? ' is-dim' : '');
        actor.dataset.id = m.id;
        actor.dataset.status = m.status;
        actor.style.left = (spot[0] + dx + off[0]) + '%';
        actor.style.top = (spot[1] + dy + off[1]) + '%';
        actor.title = m.name + ' · ' + zone.label + ' (클릭해 상태·업무 편집)';
        actor.onclick = function () { m.sourceEl.click(); };

        if (m.ch) {
          var chClone = m.ch.cloneNode(true);
          chClone.classList.add('campus-actor__ch');
          actor.append(chClone);
        }

        var tag = document.createElement('span');
        tag.className = 'campus-actor__tag';
        tag.textContent = (m.icon ? m.icon + ' ' : '') + m.name;
        actor.append(tag);

        canvas.append(actor);
      });
    });

    stage.append(canvas);
    view.append(stage);

    var note = document.createElement('p');
    note.className = 'campus-note';
    note.textContent = '실제 6계정 + 대표이사 7인 조직 · 층 탭 선택 시 해당 층 확대 · 캐릭터 클릭 시 상태/업무 편집';
    view.append(note);
  }

  btn.onclick = function () {
    var on = view.hidden;
    view.hidden = !on;
    old.hidden = on;
    btn.setAttribute('aria-expanded', String(on));
    btn.textContent = on ? '기존 1층 맵' : '3층 본사';
    if (on) render();
    else window.dispatchEvent(new Event('resize'));
  };

  /* 5초마다 활동 중인 비서 1명이 방 안에서 소폭 순찰 */
  setInterval(function () {
    if (view.hidden) return;
    var actors = readActors().filter(function (a) {
      return a.id !== 'jihun' && (a.status === 'busy' || a.status === 'online');
    });
    if (!actors.length) return;
    var pick = actors[Math.floor(Math.random() * actors.length)];
    var prev = roamOffset[pick.id];
    roamOffset[pick.id] = prev ? [0, 0] : [((Math.random() - 0.5) * 4.5), ((Math.random() - 0.5) * 2.4)];
    var el = view.querySelector('.campus-actor[data-id="' + pick.id + '"]');
    if (el) render();
  }, 5000);

  var timer;
  var actorsEl = document.getElementById('actors');
  if (actorsEl) {
    new MutationObserver(function () {
      if (view.hidden) return;
      clearTimeout(timer);
      timer = setTimeout(render, 180);
    }).observe(actorsEl, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-status', 'data-seat'] });
  }

  if (!view.hidden) render();
})();
