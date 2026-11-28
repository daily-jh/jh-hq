(function () {
  var btn = document.getElementById('campusToggle');
  var view = document.getElementById('campusView');
  var old = document.querySelector('.floorwrap');
  if (!btn || !view || !old) return;

  var MEETING_SPOTS = [
    [16, 61], [21, 57], [26, 61], [18, 69], [23, 68], [28, 63]
  ];
  var LOUNGE_SPOTS = [
    [71, 69], [77, 73], [65, 78], [72, 82], [83, 61], [85, 68]
  ];

  var ZONES = [
    { id: 'ceo', label: '대표실', members: ['jihun'], seats: [[22.5, 25]] },
    { id: 'meeting', label: '대회의실', members: [], seats: MEETING_SPOTS },
    { id: 'desks', label: '6계정 데스크', members: ['gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'], seats: [[39, 36], [48, 30], [57, 25], [47, 51], [56, 45], [65, 39]] },
    { id: 'lounge', label: '라운지', members: [], seats: LOUNGE_SPOTS }
  ];

  var selected = 'all';
  var activeActorId = null;
  var lastKey = '';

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
      var img = el.querySelector('.ava__ch img');
      return {
        id: el.dataset.id,
        status: ['claude','notion','gemini'].indexOf(el.dataset.id)>=0 ? 'offline' : (el.dataset.status || 'offline'),
        name: tag ? tag.textContent : el.dataset.id,
        icon: prop ? prop.textContent : '',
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
      if (a.status === 'idle') return zone.id === 'lounge';
      return zone.members.indexOf(a.id) !== -1;
    });
  }

  function render(force) {
    var actors = readActors();
    var mood = timeMood();
    var key = selected + '|' + mood + '|' + (activeActorId || '') + '|' + actors.map(function (a) {
      return a.id + ':' + a.status + ':' + a.speech;
    }).join(',');
    if (!force && key === lastKey) return;
    lastKey = key;
    view.replaceChildren();

    var nav = document.createElement('div');
    nav.className = 'campus-tabs';
    [['all', '전체 오피스'], ['ceo', '대표실'], ['meeting', '대회의실'], ['desks', '6계정 데스크'], ['lounge', '라운지']].forEach(function (pair) {
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'btn btn--sm';
      t.textContent = pair[1];
      t.setAttribute('aria-pressed', String(pair[0] === selected));
      t.onclick = function () { selected = pair[0]; render(true); };
      nav.append(t);
    });
    view.append(nav);

    var stage = document.createElement('div');
    stage.className = 'campus-stage';
    stage.dataset.zone = selected;
    stage.dataset.mood = timeMood();

    var canvas = document.createElement('div');
    canvas.className = 'campus-canvas';

    var bg = document.createElement('img');
    bg.className = 'campus-bg';
    bg.src = 'assets/office-panoramic.png?v=1';
    bg.alt = '통유리 시티뷰 단층 오피스 — 대표실 · 대회의실 · 6계정 팀 데스크 · 소파 라운지';
    canvas.append(bg);

    var sky = document.createElement('div');
    sky.className = 'campus-sky';
    sky.setAttribute('aria-hidden', 'true');
    canvas.append(sky);

    ZONES.forEach(function (zone) {
      var dim = selected !== 'all' && zone.id !== selected;
      var list = zoneMembers(zone, actors);

      list.forEach(function (m, idx) {
        var spot = zone.seats[idx % zone.seats.length];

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
          m.sourceEl.click();
        };

        if (m.speech && (activeActorId === m.id || m.id === 'jihun')) {
          var bubble = document.createElement('span');
          bubble.className = 'campus-actor__speech';
          bubble.textContent = m.speech;
          actor.append(bubble);
        }

        if (m.imgSrc) {
          var art = document.createElement('img');
          art.className = 'campus-actor__img';
          art.src = m.imgSrc;
          art.alt = '';
          art.draggable = false;
          actor.append(art);
        } else if (m.ch) {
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
    note.textContent = '대표 지시 → GPT 지휘 → 피클1·2 실행 → 교차 검수 · 구역 탭으로 확대 · 캐릭터 클릭 시 편집';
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
    }).observe(actorsEl, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-status', 'data-seat'] });
  }

  if (!view.hidden) render(true);
})();
