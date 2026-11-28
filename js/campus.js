(function () {
  var btn = document.getElementById('campusToggle');
  var view = document.getElementById('campusView');
  var old = document.querySelector('.floorwrap');
  if (!btn || !view || !old) return;

  var MEETING_SPOTS = [
    [17, 62], [21, 58], [25, 62], [19, 69], [24, 68], [28, 60]
  ];
  var LOUNGE_SPOTS = [
    [68, 68], [74, 72], [80, 75], [64, 78], [71, 82], [83, 60]
  ];

  var ZONES = [
    { id: 'ceo', label: '대표실', bx: 15, by: 14, members: ['jihun'], seats: [[24.5, 29]] },
    { id: 'meeting', label: '대회의실', bx: 14, by: 52, members: [], seats: MEETING_SPOTS },
    { id: 'desks', label: '6계정 데스크', bx: 48, by: 23, members: ['gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'], seats: [[42.5, 38], [49, 33.5], [55.5, 29], [49.5, 50], [56, 45.5], [62, 41]] },
    { id: 'lounge', label: '라운지·커피바', bx: 78, by: 54, members: [], seats: LOUNGE_SPOTS }
  ];

  var selected = 'all';
  var roamOffset = {};

  function timeMood() {
    var h = new Date().getHours();
    if (h >= 6 && h < 17) return 'day';
    if (h >= 17 && h < 20) return 'evening';
    return 'night';
  }

  function readActors() {
    return Array.from(document.querySelectorAll('#actors .ava')).map(function (el) {
      var tag = el.querySelector('.ava__tag b');
      var prop = el.querySelector('.ava__prop');
      var speech = el.querySelector('.ava__bubble b');
      var ch = el.querySelector('.ava__ch');
      return {
        id: el.dataset.id,
        status: el.dataset.status || 'online',
        name: tag ? tag.textContent : el.dataset.id,
        icon: prop ? prop.textContent : '',
        speech: speech ? speech.textContent.trim() : '',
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
    [['all', '전체 오피스'], ['ceo', '대표실'], ['meeting', '대회의실'], ['desks', '6계정 데스크'], ['lounge', '라운지']].forEach(function (pair) {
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
    stage.dataset.zone = selected;
    stage.dataset.mood = timeMood();

    var canvas = document.createElement('div');
    canvas.className = 'campus-canvas';

    var img = document.createElement('img');
    img.className = 'campus-bg';
    img.src = 'assets/office-panoramic.png?v=1';
    img.alt = '통유리 시티뷰 단층 오피스 — 대표실 · 대회의실 · 6계정 팀 데스크 · 소파 라운지';
    canvas.append(img);

    var sky = document.createElement('div');
    sky.className = 'campus-sky';
    sky.setAttribute('aria-hidden', 'true');
    canvas.append(sky);

    ZONES.forEach(function (zone) {
      var dim = selected !== 'all' && zone.id !== selected;

      var badge = document.createElement('div');
      badge.className = 'campus-zone campus-zone--corner' + (dim ? ' is-dim' : '');
      badge.style.left = zone.bx + '%';
      badge.style.top = zone.by + '%';
      badge.textContent = zone.label;
      canvas.append(badge);

      var list = zoneMembers(zone, actors);
      list.forEach(function (m, idx) {
        var spot = zone.seats[idx % zone.seats.length];
        var off = roamOffset[m.id] || [0, 0];

        var actor = document.createElement('button');
        actor.type = 'button';
        actor.className = 'campus-actor' + (dim ? ' is-dim' : '');
        actor.dataset.id = m.id;
        actor.dataset.status = m.status;
        actor.style.left = (spot[0] + off[0]) + '%';
        actor.style.top = (spot[1] + off[1]) + '%';
        actor.title = m.name + ' · ' + zone.label + (m.speech ? ' — ' + m.speech : '');
        actor.onclick = function () { m.sourceEl.click(); };

        if ((m.status === 'busy' || m.status === 'meeting' || m.status === 'approval') && m.speech) {
          var bubble = document.createElement('span');
          bubble.className = 'campus-actor__speech';
          bubble.textContent = m.speech;
          actor.append(bubble);
        }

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
    note.textContent = '대표 지시 → GPT 지휘 → 피클1·2 실행 → 교차 검수 · 시간대별 창밖 조명 반영 · 캐릭터 클릭 시 편집';
    view.append(note);
  }

  btn.onclick = function () {
    var on = view.hidden;
    view.hidden = !on;
    old.hidden = on;
    btn.setAttribute('aria-expanded', String(on));
    btn.textContent = on ? '기존 1층 맵' : '통유리 오피스';
    if (on) render();
    else window.dispatchEvent(new Event('resize'));
  };

  setInterval(function () {
    if (view.hidden) return;
    var actors = readActors().filter(function (a) {
      return a.id !== 'jihun' && (a.status === 'busy' || a.status === 'online');
    });
    if (!actors.length) return;
    var pick = actors[Math.floor(Math.random() * actors.length)];
    var prev = roamOffset[pick.id];
    roamOffset[pick.id] = prev ? [0, 0] : [((Math.random() - 0.5) * 3), ((Math.random() - 0.5) * 2)];
    if (view.querySelector('.campus-actor[data-id="' + pick.id + '"]')) render();
  }, 5500);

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
