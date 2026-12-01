/*!
 * HQ Scene Engine — JH-HQ v2 (P3 레이아웃·카메라·좌석·가림 / P4 상태 머신·이동·업무 이벤트)
 *
 *  · assets/layouts/{building,3f,2f,1f}.json 의 좌석·웨이포인트·가림 사각형을 실제 배경 위에 매핑한다.
 *  · 좌표계는 배경 이미지에 대한 정규화 값(0~1) 하나뿐이다. 프레임은 배경 비율을 유지한 채
 *    스테이지 안에 맞추고(fit), 캐릭터·가림 레이어는 모두 %로 배치하므로
 *    PC(1536×794)와 모바일(390×844)에서 앵커 상대 위치가 어긋나지 않는다.
 *  · 상태 머신: offline → idle → walk_to_seat → sit_down → working → stand_up →
 *    walk_to_meeting → meeting → rest (그리고 walk_to_rest).
 *  · DOM은 stableId 기반 diff 로만 갱신한다(목록 replaceChildren 금지) → 폴링 때 순간이동 없음.
 *  · 애니메이션 위치는 requestAnimationFrame 이 소유한다. 폴링은 목표 상태만 바꾼다.
 */
(function () {
  'use strict';

  var FLOORS = ['building', '3f', '2f', '1f'];
  var AGENTS = { jihun: 1, gpt: 1, pickle1: 1, pickle2: 1, claude: 1, notion: 1, gemini: 1 };
  /* 역할 분신 캐릭터 — 1캐릭터 = 화면 최대 1마리(새끼치기 금지).
     ZIP 03 에 함께 제작된 OpenAI·Gemini 계열 후보 6종을 역할마다 1:1 로 배정한다.
     배정이 없는 역할은 화면에 그리지 않는다(명부·조직도에는 그대로 남는다).
     여기에 계정 캐릭터(jihun·gpt·pickle1·pickle2·claude·notion·gemini)를 넣으면 안 된다. */
  var TEAM_ROLES=HQTeamRoles.roles, Game=HQOfficeGame;
  var ROLE_CHARACTER=Object.fromEntries(TEAM_ROLES.map(function(r){return [r.id,r.art];}));
  var MODEL_CHARACTERS={};
  TEAM_ROLES.forEach(function(r){MODEL_CHARACTERS[r.art]={name:r.name,role:r.team,family:'독립 역할',account:r.parent,desc:r.name+' · 상위 계정 소속의 시각적 업무 역할. 별도 AI 실행 계정이 아닙니다.',standby:'업무 지시 대기'};});
  /* 모델 캐릭터의 자율 산책 — 같은 층에서 자기 자리와 쉼터를 오간다(모션 자동에서만). */
  var ROAM = {
    next: 0,
    reserved: {},        // 'floor:seat' → agentId (산책 예약)
    model: { next: 0, busy: {}, at: {} }   // 모델 캐릭터 산책 스케줄
  };
  var WALK_SPEED = 0.185;      // 화면 높이 / 초 (방 하나를 6~8초에 횡단)
  var STAND_MS = 380;
  var SIT_MS = 420;
  var TRANSITION_MS = 570;     // transition/sit-down·stand-up 4프레임 @7fps
  var EVIDENCE_MAX_AGE = 300000;
  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  var MOBILE_MQ = '(max-width: 760px)';

  var S = {
    ready: false,
    floor: 'building',
    mood: 'auto',            // auto | day | night
    effectiveMood: 'day',
    selected: null,
    layouts: {},
    members: [],
    tasks: [],
    roster: null,            // assets/org/roster.json — 역할 분신의 단일 출처
    events: [],              // verified 업무 이벤트(HQEvidence.classify 입력) — 서버·화면이 넣는다
    modelRuns: [], modelCatalog: {}, modelEvidenceTick: 0,
    pinCounts: {},           // 퀵 핀 카운트(화면이 실제 데이터로 채운다)
    debug: false,
    lastMoodHour: -1,
    placeDirect: false,
    meetFocusUser: null,     // null = 자동(회의 인원 3명 이상), true/false = 사용자가 고정
    meetFocus: false,
    selectedModel: null,     // 하위 직원 상세(역할 id) — 선택 시 상세 패널에 소개를 띄운다
    stripSig: '',
    memberSig: {},           // memberId → 'status|task' (변화 감지)
    roleSig: {},             // roleId  → 'state|text'
    chipTick:0,overviewNext:0,overviewTrip:null,showModels:true,roleMessages:[],roleLive:false,gameIntents:{},gameRest:null,gameAuto:true,gameLastVisitor:'',gameRosterFilter:null,gameRosterSig:'',gameSpacingTick:0,workflowEvent:null,workflowSeen:new Set(),workflowTick:0,followId:null,followTick:0,artView:'plan',planLarge:false
  };
  var liftQueue = HQOfficeRuntime.lift();
  var D = {};
  var A = new Map();          // memberId → actor runtime
  var R = new Map();          // roleId → 역할 분신 runtime
  var P = new Map();          // pinId → 퀵 핀 runtime
  var seatBy = {};            // floorId → {seatId: seat}
  var homeOf = {};            // memberId → {floor, seatId}
  var opts = {};
  var raf = 0;
  var lastTs = 0;
  var fgEntries = [];
  var labelNodes = [];
  var chipRaf = 0;
  /* V3.0 플뤄시 레이어 — 카탈로그가 로드되면 켜진다(`?office=legacy` 로 끌 수 있다) */
  var PLUSH = { on: false, base: 'assets/plush-v3/', layouts: 'assets/plush-v3/layouts/', objects: 0 };

  /* 역할 분신 — 상위 계정에 종속된 전문 역할(독립 토큰·병렬 실행 아님).
     대기 문구(standby)는 V4.17부터 편제 단일 출처(assets/org/roster.json)의 role.standby 를 쓴다.
     여기에 역할 이름·문구를 다시 적지 않는다(이중 출처 금지). */
  /* ─────────────────────────── 유틸 ─────────────────────────── */
  function el(tag, cls, parent) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (parent) parent.appendChild(n);
    return n;
  }
  function pct(v) { return (v * 100).toFixed(3) + '%'; }
  /** 좌석이 촘촘한 곳(대회의실)에서는 이름을 줄여 이름표 폭을 줄인다 */
  var SHORT_NAME = { jihun: '지훈', gpt: 'GPT', pickle1: '피클1', pickle2: '피클2', claude: '클로드', notion: '노션', gemini: '제미니' };
  function shortName(m) {
    var id = m && m.id ? String(m.id) : '';
    if (SHORT_NAME[id]) return SHORT_NAME[id];
    return String(m && m.name || id || '').replace(/\s+/g, '').slice(0, 3);
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function kstHour() {
    try {
      return Number(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false
      }).format(new Date())) % 24;
    } catch (e) { return new Date().getHours(); }
  }
  function isMobile() {
    try { return window.matchMedia(MOBILE_MQ).matches; } catch (e) { return false; }
  }
  // Canonical full-body idle fallback. Claude retains its original distinct legacy art.
  function bodyIdle(agent){return agent==='claude'?'assets/characters/claude/idle/stand-front-01.webp':'assets/plush-v3/characters/'+agent+'/idle/front/01.webp';}
  function overviewBodyHeight(view){return HQOfficeArt.floors.includes(view)?'.24':view==='section'?'.12':'.108';}
  function legacyClaudePose(pose){
    if(/^(walk\/walk-(?:left|right|front)-01|walk\/walk-side-01)$/.test(pose))return 'walk/walk-side-01';
    if(pose==='walk/walk-back-01')return pose;
    if(/review|handoff/.test(pose))return 'idle/stand-tablet-01';
    if(/sofa-mug/.test(pose))return 'rest/sofa-mug-01';
    if(/^rest\//.test(pose))return 'rest/sofa-01';
    if(pose==='working/present-01'||pose==='working/desk-01'||pose==='idle/stand-tablet-01')return pose;
    return 'idle/stand-front-01';
  }
  /* V5.4 legacy(`?office=legacy`) 걷기 404 — 계정별 기존 원화는 13컷뿐이라 걷기 4방향 중
     walk-side·walk-back 만 실물이고 walk-front/left/right 는 파일이 없다. 엔진은 4방향 포즈 키를
     그대로 요청하므로, 실물 프레임으로 매핑해 legacy 화면에서 자산 404가 나지 않게 한다.
     (파일이 있는 포즈는 그대로 쓰고, 없는 포즈만 아래 표로 옮긴다 — 테스트 무력화 아님) */
  var LEGACY_FRAME = {
    'idle/stand-front-01': 1, 'idle/stand-front-02': 1, 'idle/stand-tablet-01': 1,
    'working/desk-01': 1, 'working/present-01': 1,
    'rest/sofa-01': 1, 'rest/sofa-mug-01': 1, 'rest/sofa-stretch-01': 1,
    'rest/stretch-01': 1, 'rest/cheer-01': 1, 'rest/clap-01': 1,
    'walk/walk-side-01': 1, 'walk/walk-back-01': 1
  };
  var LEGACY_ALIAS = {
    'walk/walk-front-01': 'walk/walk-side-01', 'walk/walk-left-01': 'walk/walk-side-01', 'walk/walk-right-01': 'walk/walk-side-01',
    'walk/front': 'walk/walk-side-01', 'walk/left': 'walk/walk-side-01', 'walk/right': 'walk/walk-side-01', 'walk/back': 'walk/walk-back-01',
    'idle/stand-back-01': 'idle/stand-front-02', 'idle/back': 'idle/stand-front-02', 'idle/blink': 'idle/stand-front-01',
    'idle/front': 'idle/stand-front-01', 'idle/three-quarter': 'idle/stand-front-02',
    'work/read': 'idle/stand-tablet-01', 'work/review': 'idle/stand-tablet-01', 'work/handoff': 'working/present-01',
    'work/type': 'working/desk-01', 'work/sit': 'working/desk-01', 'work/present': 'working/present-01',
    'working/review-01': 'idle/stand-tablet-01', 'working/handoff-01': 'idle/stand-tablet-01',
    'rest/chair': 'rest/sofa-01', 'rest/chair-01': 'rest/sofa-01', 'rest/sofa': 'rest/sofa-01',
    'rest/drink': 'rest/sofa-mug-01', 'rest/talk': 'rest/sofa-stretch-01',
    'transition/sit-down': 'working/desk-01', 'transition/sit-down-01': 'working/desk-01',
    'transition/stand-up': 'idle/stand-front-01', 'transition/stand-up-01': 'idle/stand-front-01'
  };
  function legacyPose(pose){
    if (LEGACY_FRAME[pose]) return pose;
    return LEGACY_ALIAS[pose] || 'idle/stand-front-01';
  }
  function spriteUrl(agent, pose) {
    if(agent==='claude')return 'assets/characters/claude/'+legacyClaudePose(pose)+'.webp';
    /* V3.0 플뤄시 아트: 카탈로그에 있으면 새 프레임, 없으면(Claude) 기존 원화 */
    if (PLUSH.on && window.HQPlushOffice) {
      var sp = window.HQPlushOffice.sprite(agent, pose, 0);
      if (sp) return sp.url;
      return 'assets/characters/' + agent + '/' + window.HQPlushOffice.legacyPose(pose) + '.webp';
    }
    return 'assets/characters/' + agent + '/' + legacyPose(pose) + '.webp';
  }
  function poseFor(agent, seat, kind) {
    var map = seat && seat.poses ? seat.poses : null;
    var p = map && (map[kind] || map.idle);
    if (!p) p = kind === 'working' ? 'working/desk-01' : 'idle/stand-front-01';
    return p;
  }
  /* 서 있는 자세로만 그려진 시퀀스 — 좌석에 배치하면 앉은 척하는 입석이 된다(인계 보고서 §4.2-4).
     좌석에 내려와도 되는 같은 인물의 앉은 자세(work/read = 태블릿 읽기)로 바꿔 쓴다. */
  var STANDING_ONLY = {
    'working/present-01': 'idle/stand-tablet-01',
    'working/handoff-01': 'idle/stand-tablet-01'
  };
  /** 업무 이벤트 상태(승인 대기·검수·보고)의 좌석 자세 — 책상은 앉아서, 그 밖의 좌석도 앉은 자세 */
  function statePoseKey(seat, state) {
    var desk = !!(seat && seat.kind === 'desk');
    if (state === 'approval' || state === 'review') return desk ? 'working/review-01' : 'idle/stand-tablet-01';
    if (state === 'reporting' || state === 'report') return 'idle/stand-tablet-01';
    if (state === 'running') return 'working/desk-01';
    return null;
  }
  function seatPose(agent, seat, state) {
    var explicit = statePoseKey(seat, state);
    var p;
    if (explicit) p = explicit;
    else if (state === 'rest') p = poseFor(agent, seat, 'rest');
    else if (state === 'meeting') p = poseFor(agent, seat, 'meeting');
    /* 오프라인은 자리에 앉은 채 흐리게 — 책상 좌석이면 착석 자세를 유지한다 */
    else if (state === 'offline' && seat && seat.kind === 'desk') p = poseFor(agent, seat, 'idle');
    else if (state === 'working') p = poseFor(agent, seat, 'working');
    else p = poseFor(agent, seat, 'idle');
    if (STANDING_ONLY[p]) p = STANDING_ONLY[p];
    return p;
  }
  /** 검증된 업무 이벤트 상태를 좌석 자세에 반영 — 없으면 화면 상태(장식)를 그대로 쓴다 */
  function poseState(a, state) {
    if (a && a.evidence === 'verified' && a.evidenceState) {
      if (a.evidenceState === 'review' || a.evidenceState === 'reporting' || a.evidenceState === 'running') {
        return a.evidenceState;
      }
    }
    return state;
  }
  function relTime(iso) {
    if (!iso) return '—';
    var t = Date.parse(iso);
    if (isNaN(t)) return '—';
    var diff = Math.max(0, Date.now() - t);
    var min = Math.floor(diff / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return min + '분 전';
    var h = Math.floor(min / 60);
    if (h < 24) return h + '시간 전';
    return Math.floor(h / 24) + '일 전';
  }

  /* ─────────────────────── 무대 뼈대 ─────────────────────── */
  function buildStage() {
    D.bar = el('div', 'hq-bar', D.root);
    D.tabs = el('div', 'hq-tabs', D.bar);
    D.tabs.setAttribute('role', 'tablist');
    D.tabs.setAttribute('aria-label', '층 선택');
    [['section','🏢 전체 사옥'],['plan','▤ 전체 평면도'],['3f','3F 경영전략'],['2f','2F 기술혁신'],['1f','1F 업무지원']].forEach(function(pair){var b=el('button','hq-tab',D.tabs);b.type='button';b.dataset.artView=pair[0];b.dataset.floor=pair[0]==='section'||pair[0]==='plan'?'building':pair[0];b.setAttribute('role','tab');b.textContent=pair[1];b.addEventListener('click',function(){stopFollow();if(HQOfficeArt.floors.includes(pair[0]))setFloor(pair[0]);else setArtView(pair[0]);});});
    D.tools = el('div', 'hq-tools', D.bar);
    D.legacyBtn=el('button','hq-motion hq-art-legacy',D.tools);D.legacyBtn.type='button';D.legacyBtn.textContent='기존 3D 보기';D.legacyBtn.addEventListener('click',function(){if(S.floor!=='building'){setArtView(S.floor);return;}if(HQOfficeArt.floors.includes(S.artView))setFloor(S.artView);});
    D.planSize=el('button','hq-motion hq-plan-size',D.tools);D.planSize.type='button';D.planSize.hidden=true;D.planSize.addEventListener('click',function(){S.planLarge=!S.planLarge;applyPlanSize();fit();});
    D.moodWrap = el('div', 'hq-mood', D.tools);
    D.moodWrap.setAttribute('role', 'group');
    D.moodWrap.setAttribute('aria-label', '낮 / 야경');
    [['auto', '자동'], ['day', '☀️ 낮'], ['night', '🌙 야경']].forEach(function (p) {
      var b = el('button', 'hq-mood__btn', D.moodWrap);
      b.type = 'button';
      b.dataset.mood = p[0];
      b.textContent = p[1];
      b.addEventListener('click', function () { setMood(p[0]); });
    });
    D.meetBtn = el('button', 'hq-meetfocus', D.tools);
    D.meetBtn.type = 'button';
    D.meetBtn.setAttribute('aria-pressed', 'false');
    D.meetBtn.title = '대회의실 확대 — 7명 태그가 겹치지 않게 방을 확대합니다';
    D.meetBtn.textContent = '🔍 대회의실';
    D.meetBtn.hidden = true;
    D.meetBtn.addEventListener('click', function () {
      S.meetFocusUser = !S.meetFocus;
      updateMeetingFocus();
    });
    /* 모션 토글 — 자동 → 저모션 → 모션 끔 (V3.0 프레임 시퀀스와 CSS 미세 동작에 함께 적용) */
    D.motionBtn = el('button', 'hq-motion', D.tools);
    D.motionBtn.type = 'button';
    D.motionBtn.setAttribute('aria-label', '모션 설정 — 자동, 저모션, 모션 끔 순서로 바뀝니다');
    D.motionBtn.addEventListener('click', function () {
      var next = HQPlushOffice.mode() === 'auto' ? 'low' : (HQPlushOffice.mode() === 'low' ? 'off' : 'auto');
      applyMotionMode(next);
      announce(next === 'off' ? '모션 끔' : next === 'low' ? '저모션' : '모션 자동');
    });
    D.modelToggle=el('button','hq-motion hq-model-toggle',D.tools);D.modelToggle.type='button';D.modelToggle.textContent='하위 직원 숨기기';D.modelToggle.setAttribute('aria-pressed','true');D.modelToggle.addEventListener('click',function(){S.showModels=!S.showModels;D.modelToggle.textContent=S.showModels?'하위 직원 숨기기':'하위 직원 보기';D.modelToggle.setAttribute('aria-pressed',String(S.showModels));if(!S.showModels&&S.selectedModel){S.selectedModel=null;renderDetail();}placeRoles(S.floor);scheduleChips();});
    D.tourBtn=el('button','hq-motion hq-tour-btn',D.tools);D.tourBtn.type='button';D.tourBtn.textContent='층간 이동 시연';D.tourBtn.title='화면 연출만 재생합니다. 실제 AI 호출이나 업무 상태 변경 없음';D.tourBtn.addEventListener('click',function(){if(!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full'){tourNotice('모션 자동을 선택해 주세요.');return;}if(S.overviewTrip){tourNotice('이미 층간 이동 시연 중입니다.');return;}if(S.selectedModel&&R.has(S.selectedModel)){if(!beginRoleVisit(R.get(S.selectedModel),nowMs(),true))tourNotice('해당 직원의 업무·방문 상태 또는 빈 라운지를 확인하세요.');return;}if(!beginOverviewTrip(nowMs(),true))tourNotice('대기·휴식 중인 비서 또는 빈 방문 좌석이 없습니다. 업무 중인 비서는 이동하지 않습니다.');});
    D.tourStatus=el('span','hq-tour-status',D.tools);D.tourStatus.setAttribute('role','status');D.tourStatus.hidden=true;
    D.gameBtn=el('button','hq-motion hq-game-auto',D.tools);D.gameBtn.type='button';D.gameBtn.textContent='자율 행동 켜짐';D.gameBtn.setAttribute('aria-pressed','true');D.gameBtn.title='휴식·방문 연출만 제어합니다. AI 호출 및 실제 업무와 무관합니다.';D.gameBtn.addEventListener('click',function(){S.gameAuto=!S.gameAuto;D.gameBtn.setAttribute('aria-pressed',String(S.gameAuto));D.gameBtn.textContent=S.gameAuto?'자율 행동 켜짐':'자율 행동 꺼짐';if(!S.gameAuto){S.gameRest=null;if(S.overviewTrip&&!S.overviewTrip.manual)S.overviewTrip=null;if(S.ready)syncActors();}S.overviewNext=nowMs()+8000;});
    D.clock = el('span', 'hq-tools__clock', D.tools);
    D.advancedToggle=el('button','hq-motion hq-advanced-toggle',D.tools);D.advancedToggle.type='button';D.advancedToggle.textContent='보기 설정';D.advancedToggle.setAttribute('aria-expanded','false');
    D.advanced=el('div','hq-advanced',D.tools);D.advanced.hidden=true;
    [D.moodWrap,D.motionBtn,D.modelToggle,D.tourBtn,D.tourStatus,D.gameBtn,D.clock].forEach(function(n){if(n)D.advanced.appendChild(n);});
    D.advancedToggle.addEventListener('click',function(){D.advanced.hidden=!D.advanced.hidden;D.advancedToggle.setAttribute('aria-expanded',String(!D.advanced.hidden));fit();});

    D.gameHud=el('div','hq-game-hud',D.root);
    D.gameSummary=el('span','hq-game-summary',D.gameHud);D.gameSummary.textContent='사옥 시뮬레이션 · 업무 상태는 서버 기준';
    D.gameRosterBtn=el('button','hq-game-roster-btn',D.gameHud);D.gameRosterBtn.type='button';D.gameRosterBtn.textContent='직원 찾기';D.gameRosterBtn.setAttribute('aria-expanded','false');D.gameRosterBtn.addEventListener('click',function(){if(D.gameRoster.hidden)openGameRoster(null);else closeGameRoster();});
    D.followBtn=el('button','hq-game-roster-btn',D.gameHud);D.followBtn.type='button';D.followBtn.textContent='직원 추적';D.followBtn.setAttribute('aria-pressed','false');D.followBtn.addEventListener('click',function(){if(S.followId){stopFollow();return;}var id=S.selectedModel||S.selected;if(!id){openGameRoster(null);return;}startFollow(id);});
    D.workflowLine=el('div','hq-workflow-line',D.root);D.workflowLine.hidden=true;
    D.workflowText=el('span','',D.workflowLine);D.workflowText.setAttribute('aria-live','polite');D.workflowOpen=el('button','hq-game-roster-btn',D.workflowLine);D.workflowOpen.type='button';D.workflowOpen.textContent='직원 보기';D.workflowOpen.addEventListener('click',function(){if(S.workflowEvent)focusGameStaff(S.workflowEvent.from);});
    D.gameRoster=el('div','hq-game-roster',D.root);D.gameRoster.hidden=true;
    D.gameRosterHead=el('div','hq-game-roster-head',D.gameRoster);D.gameRosterTitle=el('b','',D.gameRosterHead);
    var all=el('button','btn btn--sm',D.gameRosterHead);all.type='button';all.textContent='전체';all.addEventListener('click',function(){openGameRoster(null);});
    var close=el('button','btn btn--sm',D.gameRosterHead);close.type='button';close.textContent='닫기';close.addEventListener('click',closeGameRoster);
    D.gameRosterList=el('div','hq-game-roster-list',D.gameRoster);D.gameRosterList.addEventListener('click',function(ev){var b=ev.target.closest('[data-game-staff]');if(!b)return;focusGameStaff(b.dataset.gameStaff);});
    D.stage = el('div', 'hq-stage', D.root);
    D.stage.dataset.mood = 'day';
    D.frame = el('div', 'hq-frame', D.stage);
    D.frame.style.setProperty('--sh', '600px');
    if (window.HQViewport) D.viewport=window.HQViewport.mount(D.stage,D.frame,D.tools,stopFollow);

    D.bgDay = el('img', 'hq-bg hq-bg--day', D.frame);
    D.bgDay.alt = ''; D.bgDay.draggable = false;
    D.bgNight = el('img', 'hq-bg hq-bg--night', D.frame);
    D.bgNight.alt = ''; D.bgNight.draggable = false;
    D.overview=el('div','hq-three-floor-plan',D.frame);D.overview.hidden=true;

    D.overlay = el('div', 'hq-overlay', D.frame);
    D.roles = el('div', 'hq-roles', D.frame);
    D.actors = el('div', 'hq-actors', D.frame);
    D.actors.id = 'hqActors';
    /* L2 가구 레이어 — 캐릭터와 같은 깊이 스트림에서 groundY 로 정렬한다(별도 레이어 아님) */
    D.objects = el('div', 'hq-objects', D.actors);
    D.fg = el('div', 'hq-fg-layer', D.frame);
    /* 퀵 핀 — 사옥/층 위 주요 구역 바로가기(알약형 + 실제 카운트 빨간 점) */
    D.pins = el('div', 'hq-pins', D.frame);
    D.pins.setAttribute('role', 'group');
    D.pins.setAttribute('aria-label', '주요 구역 바로가기');
    /* 테이블 앞쪽(근경) 좌석은 가림 레이어 위에 그린다 — 회의실 앞자리 인물이 테이블에 가려지지 않게 */
    D.actorsFront = el('div', 'hq-actors hq-actors--front', D.frame);

    D.strip = el('div', 'hq-strip', D.root);
    D.strip.setAttribute('role', 'list');
    D.strip.setAttribute('aria-label', '직원 바로가기 — 누르면 상세가 열립니다');

    D.detail = el('section', 'hq-detail', D.root);
    D.detail.hidden = true;

    D.debug = el('div', 'hq-debug', D.frame);
    D.debug.hidden = true;

    D.live = el('p', 'hq-live', D.root);
    D.live.setAttribute('aria-live', 'polite');
    D.live.setAttribute('aria-atomic', 'true');

    /* 모바일 실시간 활동 스트립 — 마지막 활동 1~2건을 무대 아래에 계속 흘린다 */
    D.livefeed = el('div', 'hq-livefeed', D.root);
    D.livefeed.setAttribute('role', 'status');
    D.livefeed.setAttribute('aria-live', 'polite');
  }

  /** 화면 낭독기용 상태 한 줄 (색상만으로 상태를 구분하지 않게 한다) */
  function announce(text) {
    if (D.live) D.live.textContent = text;
  }

  /* ── 모션 설정 (자동 · 저모션 · 끔) ── */
  function applyMotionMode(mode) {
    if (!window.HQPlushOffice) return;
    window.HQPlushOffice.setMode(mode);
    if(mode!=='auto'){resetRoam();S.gameRest=null;if(S.ready)refreshRoles();if(S.overviewTrip){S.overviewTrip=null;if(S.ready)syncActors();tourNotice('이동 시연 중지');}}
    if (D.root) D.root.dataset.motion = mode;
    if (D.motionBtn) {
      D.motionBtn.textContent = mode === 'off' ? '⏸ 모션 끔' : mode === 'low' ? '🐢 저모션' : '🎞 모션 자동';
      D.motionBtn.classList.toggle('is-on', mode !== 'auto');
      D.motionBtn.setAttribute('aria-pressed', String(mode !== 'auto'));
      D.motionBtn.title = mode === 'off' ? '모든 움직임을 멈췄습니다 — 눌러서 자동으로'
        : mode === 'low' ? '이동만 유지하고 프레임 반복을 멈춥니다 — 눌러서 끔'
          : '걷기·타이핑 프레임을 재생합니다 — 눌러서 저모션';
    }
    try { localStorage.setItem('hq-motion', mode); } catch (e) {}
    A.forEach(function (a) { if (a.curPose) refreshPoseFrame(a, true); });
  }

  /* ── L2 가구 레이어: layout.objects → 가구 인스턴스(whole 또는 back/front) ── */
  function renderObjects(L) {
    if (!D.objects) return;
    D.objects.textContent = '';
    PLUSH.objects = 0;
    if (!PLUSH.on || !window.HQPlushOffice || !L || !L.objects) return;
    var stream = window.HQPlushOffice.buildStream(L);
    stream.forEach(function (it) {
      if (it.kind !== 'furniture') return;
      var d = el('div', 'hq-obj', D.objects);
      d.dataset.object = it.id;
      d.dataset.part = it.part || '';
      d.style.left = pct(it.x);
      d.style.top = pct(it.y);
      d.style.setProperty('--h', String(it.h));
      d.style.zIndex = String(it.z);
      var img = el('img', 'hq-obj__img', d);
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      img.src = it.src;
      PLUSH.objects++;
    });
  }

  function applyLayout(floorId) {
    var L = S.layouts[floorId];
    if (!L) return;
    var art=S.floor==='building'&&window.HQOfficeArt&&HQOfficeArt.views[S.artView];D.frame.style.setProperty('--ar',((art?art.w/art.h:L.imageSize.w/L.imageSize.h)).toFixed(5));D.stage.dataset.artView=art?S.artView:'legacy';applyPlanSize();D.legacyBtn.hidden=S.floor==='building'&&!HQOfficeArt.floors.includes(S.artView);D.legacyBtn.textContent=S.floor==='building'?'기존 3D 보기':'층별 평면도';
    if(floorId!=='building'){D.bgDay.src=L.backgrounds.day;D.bgNight.src=L.backgrounds.night;}
    if(art){D.objects.textContent='';}else renderObjects(L);
    D.stage.dataset.floor = floorId;var titlePill=document.getElementById('hqOfficeViewPill');if(titlePill)titlePill.textContent=floorId!=='building'?floorId.toUpperCase()+' · 3D':S.artView==='plan'?'전체 평면도':S.artView==='section'?'전체 사옥':S.artView.toUpperCase()+' · 평면도';
    D.overview.hidden=floorId!=='building';if(floorId==='building')renderThreeFloorPlan();D.modelToggle.hidden=false;D.tourBtn.hidden=false;D.tourStatus.hidden=false;if(!S.overviewTrip&&!S.gameRest)D.tourStatus.hidden=true;
    D.tabs.querySelectorAll('.hq-tab').forEach(function (b) {
      var on=floorId==='building'?b.dataset.artView===S.artView:b.dataset.artView===floorId;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', String(on));
    });

    D.fg.textContent = '';
    fgEntries = [];
    (L.seats || []).forEach(function (seat) {
      if (!seat.occluder) return;
      var o = seat.occluder;
      var box = el('div', 'hq-fg', D.fg);
      box.style.left = pct(o.x); box.style.top = pct(o.y);
      box.style.width = pct(o.w); box.style.height = pct(o.h);
      var d1 = el('div', 'hq-fg__img', box); d1.dataset.mood = 'day';
      var d2 = el('div', 'hq-fg__img', box); d2.dataset.mood = 'night';
      fgEntries.push({ day: d1, night: d2, x: o.x, y: o.y });
    });

    D.overlay.textContent = '';
    labelNodes = [];
    if(floorId==='building')buildOverviewButtons();buildTeamSigns();
    D.meetBtn.hidden = floorId !== '3f';
    buildPins(art&&HQOfficeArt.floors.includes(S.artView)?S.artView:floorId);
    placeRoles(floorId);
    fit();
    updateMeetingFocus();
    scheduleChips();
  }

  function buildBuildingCards(L) {
    (L.bands || []).forEach(function (band) {
      var card = el('button', 'hq-bandcard', D.overlay);
      card.type = 'button';
      card.dataset.floor = band.floor;
      card.style.left = pct(band.cardX);
      card.style.top = pct(band.cardY);
      card.style.width = pct(band.cardW);
      card.addEventListener('click', function () { setFloor(band.floor); });
      el('b', 'hq-bandcard__t', card).textContent = band.label;
      var meta = el('span', 'hq-bandcard__meta', card);
      var line = el('span', 'hq-bandcard__line', card);
      labelNodes.push({ node: card, meta: meta, line: line, floor: band.floor });
    });
  }

  /* ─────────────────── 퀵 핀 (구역 바로가기) ─────────────────── */
  function buildPins(floorId) {
    if (!D.pins) return;
    D.pins.textContent = '';
    P.clear();
    var L = S.layouts[floorId];
    ((L && L.pins) || []).forEach(function (p) {
      var b = el('button', 'hq-pin', D.pins);
      b.type = 'button';
      b.dataset.pin = p.id;
      b.dataset.metric = p.metric || '';
      b.style.left = pct(p.x);
      b.style.top = pct(p.y);
      var ico = el('i', 'hq-pin__ico', b);
      ico.textContent = p.icon || '•';
      ico.setAttribute('aria-hidden', 'true');
      var tx = el('b', 'hq-pin__tx', b);
      tx.textContent = p.label || p.id;
      var n = el('span', 'hq-pin__n', b);
      n.hidden = true;
      var dot = el('i', 'hq-pin__dot', b);
      dot.hidden = true;
      dot.setAttribute('aria-hidden', 'true');
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        goPin(p);
      });
      P.set(p.id, { def: p, node: b, n: n, dot: dot });
    });
    updatePins();
  }

  function goPin(p) {
    var t = p.target || {};
    if(t.floor&&S.floor==='building'&&window.HQOfficeArt){if(t.floor==='building')setArtView('plan');else setFloor(t.floor);}else if(t.floor&&t.floor!==S.floor)setFloor(t.floor);
    if (t.focus) {
      select(t.focus);
      return;
    }
    if (t.view && opts.onTab) {
      try { opts.onTab(t.view); } catch (e) {}
    }
  }

  function updatePins() {
    P.forEach(function (pin) {
      var metric = pin.def.metric || '';
      var raw = S.pinCounts[metric];
      var n = typeof raw === 'number' ? raw : 0;
      pin.n.hidden = n <= 0;
      pin.n.textContent = n > 99 ? '99+' : String(n);
      pin.dot.hidden = n <= 0;
      pin.node.classList.toggle('is-alert', n > 0);
      pin.node.setAttribute('aria-label', (pin.def.label || pin.def.id) +
        (n > 0 ? ' · 대기 ' + n + '건' : ' · 대기 없음') + ' — 눌러서 이동');
      pin.node.title = (pin.def.label || pin.def.id) + (n > 0 ? ' · ' + n + '건' : ' · 대기 없음');
    });
  }

  /* ─────────────────── 역할 분신 (roster.json 18역할) ─────────────────── */
  /** 화면에 등장하는 캐릭터 주인 목록 — 계정 7 + 역할 캐릭터. 같은 그림이 두 번 나오면 안 된다. */
  function characterOwners() {
    var list = [];
    Object.keys(AGENTS).forEach(function (id) { list.push({ id: id, character: id }); });
    Object.keys(ROLE_CHARACTER).forEach(function (rid) { list.push({ id: rid, character: ROLE_CHARACTER[rid] }); });
    return list;
  }
  function duplicateCharacters() {
    var seen = {};
    var dup = [];
    characterOwners().forEach(function (o) {
      if (seen[o.character]) dup.push(o.character);
      else seen[o.character] = 1;
    });
    return dup;
  }
  function rosterRole(roleId) {
    var roster = S.roster;
    if (!roster || !Array.isArray(roster.accounts)) return null;
    for (var i = 0; i < roster.accounts.length; i++) {
      var rs = roster.accounts[i].roles || [];
      for (var j = 0; j < rs.length; j++) {
        if (rs[j] && rs[j].id === roleId) {
          return { role: rs[j], account: roster.accounts[i] };
        }
      }
    }
    return null;
  }

  function buildRoles() {
    if (!D.roles) return;
    D.roles.textContent = '';
    R.clear();
    ['3f', '2f', '1f'].forEach(function (f) {
      var L = S.layouts[f];
      if (!L) return;
      TEAM_ROLES.filter(function(t){return t.floor===f;}).map(function(t){return {role:t.id,parent:t.parent,x:t.home.x,y:t.home.y,height:.145,team:t};}).forEach(function (rs) {
        var character = ROLE_CHARACTER[rs.role];
        /* 캐릭터가 배정되지 않은 역할은 그리지 않는다 — 상위 계정 캐릭터를 복제해
           같은 그림을 여러 마리 띄우던 동작(새끼치기)은 여기서 끝난다. */
        if(!character||R.has(rs.role)||Array.from(R.values()).some(x=>x.character===character))return;
        var meta = rosterRole(rs.role);
        var parentId = rs.parent || (meta && meta.account && meta.account.id) || '';
        var model = MODEL_CHARACTERS[character] || { name: character, role: '', account: parentId, desc: '', standby: '' };
        var node = document.createElement('button');
        node.type = 'button';
        node.className = 'hq-role is-model';
        node.dataset.role = rs.role;
        node.dataset.floor = f;
        node.dataset.parent = parentId;
        node.dataset.model = character;
        node.style.left = pct(rs.x);
        node.style.top = pct(rs.y);
        node.style.setProperty('--h', String(rs.height || 0.11));
        D.roles.appendChild(node);
        var chip = el('span', 'hq-role__chip', node);
        var dot = el('i', 'hq-role__dot', chip);
        var chipText = el('b', '', chip);
        var tag = el('span', 'hq-role__tag', node);
        var tb = el('b', '', tag);
        var ti = el('i', '', tag);
        var img = el('img', 'hq-role__img', node);
        img.alt = ''; img.draggable = false; img.decoding = 'async';
        var fallback=el('span','hq-role__fallback',node);fallback.textContent=rs.team.name.slice(0,2);fallback.hidden=true;
        bindBodySprite(img,node,fallback,character);
        (function (parent, roleId) {
          node.addEventListener('click', function (ev) {
            ev.stopPropagation();
            showModel(roleId);
          });
          function on(on) {
            var rr = R.get(roleId);
            if (!rr) return;
            rr.hover = on;
            scheduleChips();
          }
          node.addEventListener('mouseenter', function () { on(true); });
          node.addEventListener('mouseleave', function () { on(false); });
          node.addEventListener('focus', function () { on(true); });
          node.addEventListener('blur', function () { on(false); });
        })(parentId, rs.role);
        R.set(rs.role, {
          id: rs.role, seat: rs, floor: f, parent: parentId, character: character, model: model,
          node: node, chip: chip, dot: dot, chipText: chipText,
          tag: tb, tagBox: tag, sub: ti, img: img, pose: '', text: '', state: '', hover: false,
          home: { x: rs.x, y: rs.y }, pos: null, path: null, walkUntil: 0, roam: null, team:rs.team, npc:Game.createNpc({plan:rs.team.planHome,legacy:rs.team.home}),assignment:null, fallback:fallback
        });
      });
    });
    R.forEach(function(r){r.journey=Game.journey(r.npc,r.floor);});
    refreshRoles();
  }

  /**
   * 상위 계정의 "지금 하는 일"을 역할 단위로 나눈다.
   *  1) 업무보드의 진행 중 업무 + 서버 task_summary 를 후보 문장으로 쓴다(둘 다 실제 데이터).
   *  2) 그 문장에서 역할 낱말이 가장 앞에 나오는 역할 2개까지만 "「업무」" 로 집어 준다.
   *     (한 사람의 문장 하나가 3개 역할에 동시에 붙어 사무실이 글자로 덮이는 것을 막는다)
   *  3) 걸리는 업무가 없으면 역할별 대기·모니터링 문구를 쓴다.
   */
  function roleActivity(r,parent) {
    var hit=S.teamAssignments&&S.teamAssignments[r.id];
    if(hit)return {text:hit.source+' · '+shortTask(hit.text,18),state:hit.state,verified:false};
    return {text:parent&&!parent.scenePlaceholder?'업무 지시 대기':'서버 상태 미확인',state:'waiting',verified:false};
  }

  function rolePose(agent, state) {
    /* 모델 캐릭터는 바닥에 서 있는 캐릭터다 — 앉은 자세(소파·의자)를 쓰지 않는다. */
    if (state === 'working' || state === 'assigned' || state === 'reply' || state === 'meeting') return 'idle/stand-tablet-01';
    return 'idle/stand-front-01';
  }

  function refreshRoles() {
    S.teamAssignments=HQTeamRoles.assignments(S.roleLive?S.tasks:[],S.roleLive?S.roleMessages:[],Date.now());
    var byId = {};
    (S.members || []).forEach(function (m) { byId[m.id] = m; });
    R.forEach(function (r) {
      var meta = rosterRole(r.id);
      var m = r.model || {};
      var parent = byId[r.parent] || null;
      var act = roleActivity(r, parent);r.assignment=S.teamAssignments[r.id]||null;if(S.gameRest&&S.gameRest.id===r.id&&(r.assignment||!visitEligible(parent)||!S.gameAuto))S.gameRest=null;setRoleGoal(r,r.assignment?'work':S.gameRest&&S.gameRest.id===r.id&&!S.gameRest.returning?(S.gameRest.kind==='handoff'?'handoff':'rest'):'home');r.node.dataset.assigned=r.assignment?'1':'0';
      var title = m.name || (meta && meta.role && meta.role.title) || r.id;
      r.node.dataset.state = act.state;
      r.node.dataset.evidence=act.verified?'verified':'unconfirmed';
      r.state = act.state;
      paintTeamRole(r,nowMs());
      r.node.dataset.parentStatus = parent ? parent.status : 'offline';
      /* 대기 상태라도 캐릭터는 선명한 실체로 보여 준다(반투명 분신 금지). */
      r.node.classList.remove('is-waiting');
      if (r.text !== act.text) {
        r.text = act.text;
        r.chipText.textContent = act.text;
        // update text without flashing
      }
      /* 이름표 — 자기 이름과 자기 직무. 상위 계정은 마우스를 올렸을 때만 보여 준다. */
      r.tag.textContent = title;
      r.sub.textContent = m.role||'';
      r.chip.dataset.state = act.state;
      r.chip.dataset.evidence=act.verified?'verified':'unconfirmed';
      var modelDesc = m.desc || '';
      r.node.setAttribute('aria-label', title + ' · ' + (m.role || '') +
        (modelDesc ? ' — ' + modelDesc : '') + ' · ' + act.text);
      r.node.title = title + ' · ' + (m.role || '') + '\n' + modelDesc +
        (modelDesc ? '\n' : '') + '지금: ' + act.text +
        '\n배정 계정: ' + ((meta && meta.account && meta.account.name) || r.parent) + ' (' + (m.family || '') + ')';
      S.roleSig[r.id] = act.state + '|' + act.text;
    });
    if (S.selectedModel) renderModelDetail();
  }

  /** 현재 층의 역할 분신만 보인다. 사옥(전체 보기)에서는 각 층 밴드 안에 작게 배치한다. */
  function projectTeamRole(r){
    var building=S.floor==='building',t=r.team;
    var pos=r.npc.positions[building?'plan':'legacy'],j=r.journey,lift=j&&!r.liftWaiting&&j.lift;
    r.node.dataset.floor=r.floor;r.node.dataset.travel=r.liftWaiting?'lift-wait':lift?'lift':j&&j.stage!=='arrived'?'walk':'';
    if(building){var wp=HQOfficeArt.world(r.floor,pos);if(lift){var portals=rolePortals(),from=portals[lift.from],to=portals[lift.to];if(from&&to&&lift.duration>0){var a=HQOfficeArt.world(lift.from,from.plan),b=HQOfficeArt.world(lift.to,to.plan),k=Math.max(0,Math.min(1,lift.elapsed/lift.duration));wp={x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k};}}pos=HQOfficeArt.screen(S.artView,wp);}
    r.node.hidden=!S.showModels||(!building&&r.floor!==S.floor)||(building&&pos.visible===false);
    r.node.classList.toggle('is-building',building);
    r.node.style.left=pct(pos.x);r.node.style.top=pct(pos.y);r.screenPos=pos;
    r.node.style.setProperty('--h',building?overviewBodyHeight(S.artView):'.16');
    r.node.classList.remove('is-overlap');
  }
  function placeRoles(floorId){R.forEach(projectTeamRole);scheduleChips();}
  function paintTeamRole(r,now){
    if(!r||!r.img)return;
    var moving=!!r.npc.tracks&&!(r.journey&&r.journey.lift)&&!r.trafficWaiting;
    var H=window.HQPlushOffice,full=!!(H&&H.motionLevel()==='full');
    var phase=Game.journeyPhase(r.journey),event=S.workflowEvent,side=HQOfficeEvents.participant(event,r.parent),chosen=side&&HQTeamRoles.choose(r.parent,event.text),pose=moving&&full?(r.walkDirection||'walk/front'):r.trafficWaiting||r.liftWaiting||phase==='lift'?'idle/front':HQOfficeRuntime.rolePose(r.id,r.assignment,chosen&&chosen.id===r.id?event:null,side,phase,now-(r.restStart||now));
    if(phase==='rest'&&!r.restStart)r.restStart=now;else if(phase!=='rest')r.restStart=0;
    if(r.pose!==pose){r.pose=pose;r.poseStart=now;r.resolved=PLUSH.on&&H?H.resolve(r.character,pose):null;}
    var resolved=r.resolved,seq=resolved&&resolved.seq;
    var url=seq&&seq.length?seq[H.frameIndex(resolved,now-(r.poseStart||now))||0]:
      'assets/plush-v3/characters/'+r.character+'/idle/front/01.webp';
    if(r.img._wanted!==url)stableSprite(r.img,url);
    var hasImage=!!r.img.getAttribute('src')&&!r.node.classList.contains('sprite-error');
    r.img.hidden=!hasImage;r.fallback.hidden=hasImage||!r.node.classList.contains('sprite-error');
    if(resolved&&H&&r.lastPadPose!==resolved.key){r.lastPadPose=resolved.key;r.node.style.setProperty('--tpad',String(H.contentTop(r.character,resolved.key)||0));}
  }
  function rolePath(floor,view,from,to){
    if(!Game.valid(from)||!Game.valid(to))return null;
    if(Math.hypot(from.x-to.x,from.y-to.y)<.00001)return [to];
    if(view==='plan'){var path=HQOfficeGeometry.route({floor:floor,local:from},{floor:floor,local:to});return path&&path.map(function(p){return p.local;});}
    var L=S.layouts[floor],n=L&&nearestNode(L,to),pts=n&&shortestPath(L,from,n.id);return pts?HQOfficeNav.repair(from,pts.concat([to]),L.obstacles,L.imageSize.w/L.imageSize.h):null;
  }
  function rolePortals(){
    var out={};HQOfficeArt.floors.forEach(function(f){var L=S.layouts[f];if(!L)return;var nodes=(L.waypoints&&L.waypoints.nodes)||[],entry=Game.valid(L.entry)?L.entry:nodes.find(function(n){return n.id==='door';});if(Game.valid(entry))out[f]={plan:{x:HQOfficeArt.shaft,y:.77},legacy:{x:entry.x,y:entry.y}};});return out;
  }
  function setRoleGoal(r,goal){
    if(!r.journey)return;var t=r.team,rest=S.gameRest&&S.gameRest.id===r.id?S.gameRest:null;
    var targets=goal==='work'?{floor:t.floor,plan:t.planWork,legacy:t.work}:(goal==='rest'||goal==='handoff')&&rest?rest.targets:{floor:t.floor,plan:t.planHome,legacy:t.home};
    if(Game.routeJourney(r.journey,goal,targets,rolePortals(),rolePath)){r.trafficRecovery=null;r.trafficDetourUntil=0;}
  }
  function otherPositions(id,floor,view){
    var others=[];
    R.forEach(function(r){if(r.id!==id&&r.floor===floor&&!r.journey.lift)others.push(r.npc.positions[view]);});
    A.forEach(function(a){
      if(a.id===id||!a.cur||!a.pos||['lift','lift-wait'].includes(a.node.dataset.travel))return;
      var f=S.floor==='building'&&a.ov?a.ov.floor:a.cur.floor;if(f!==floor)return;
      if(view==='plan'&&S.floor==='building'&&a.ov){var p=HQOfficeArt.local(floor,a.pos);if(Game.valid(p))others.push(p);return;}
      if(view==='legacy'&&S.floor===floor&&Game.valid(a.pos)){others.push(a.pos);return;}
      var st=a.cur.seatId&&seatOf(floor,a.cur.seatId);
      if(st){var q=view==='plan'?HQOfficeArt.seatPoint(floor,a.cur.seatId):{x:st.anchorX,y:st.anchorY};if(Game.valid(q))others.push(q);}
    });
    return others;
  }
  function roleOthers(r,view){return otherPositions(r.id,r.floor,view);}
  function upperTraffic(a,from,to,floor,view,remaining,now){
    var ar=view==='plan'?2.5:aspectOf(floor),others=otherPositions(a.id,floor,view),blocked=!HQOfficeNav.mayStep(from,to,others,ar,.026);
    a.trafficRecovery=HQOfficeNav.recoveryClock(a.trafficRecovery,blocked,now);
    if(!blocked){delete a.node.dataset.traffic;return null;}
    a.node.dataset.traffic='yield';
    if(a.trafficRecovery.attempt&&remaining.length){
      var route=HQOfficeNav.trafficPath(from,remaining,others,view==='plan'?HQOfficeGeometry.obstacles(floor):S.layouts[floor].obstacles,ar,.026,view==='plan'?{min:HQOfficeArt.corridor-.056,max:Math.min(.99,HQOfficeArt.corridor+.054)}:null);
      if(route&&route.changed)return route.points;
    }
    return false;
  }
  function roleTraffic(r,dt,motion){
    if(motion==='off'||!r.npc.tracks||r.journey.lift)return false;
    var fraction=Math.min(1,(r.npc.elapsed+Math.max(0,Math.min(.1,dt)))/Math.max(.001,r.npc.duration));
    return ['plan','legacy'].some(function(view){
      var track=r.npc.tracks[view],p=r.npc.positions[view],next=Game.sample(track,fraction),others=roleOthers(r,view);
      var fromDistance=track.length*r.npc.elapsed/Math.max(.001,r.npc.duration),toDistance=track.length*fraction;
      var sweep=track.points.filter(function(_,i){return track.ends[i]>fromDistance+1e-8&&track.ends[i]<toDistance-1e-8;}).concat([next]);
      return sweep.some(function(q){var blocked=!HQOfficeNav.mayStep(p,q,others,view==='plan'?2.5:1.8,.026);p=q;return blocked;});
    });
  }
  function recoverRoleTraffic(r,now){
    var npc=r.npc,L=S.layouts[r.floor],tracks={},changed=false;
    if(!npc.tracks||!L||r.journey.lift)return false;
    for(var view of ['plan','legacy']){
      var ar=view==='plan'?2.5:1.8,from=npc.positions[view];
      var path=HQOfficeNav.remaining(npc.tracks[view],npc.elapsed,npc.duration);
      if(!path.length)path=[from];
      var route=HQOfficeNav.trafficPath(from,path,roleOthers(r,view),view==='legacy'?L.obstacles:HQOfficeGeometry.obstacles(r.floor),ar,.026,view==='plan'?{min:HQOfficeArt.corridor-.056,max:Math.min(.99,HQOfficeArt.corridor+.054)}:null);
      if(!route)return false;
      tracks[view]=Game.pathTrack(from,route.points,ar);
      if(!tracks[view])return false;
      changed=changed||route.changed;
    }
    if(!changed)return false;
    // Both tracks are committed atomically; the original itinerary, floor and destination stay intact.
    npc.tracks=tracks;npc.elapsed=0;npc.duration=Math.max(tracks.plan.length,tracks.legacy.length)/.32;
    r.trafficDetourUntil=now+3000;return true;
  }
  function reconcileLift(now){
    var requests=[];
    if(window.HQPlushOffice&&HQPlushOffice.motionLevel()==='off'){HQOfficeRuntime.reconcile(liftQueue,[],now);return;}
    R.forEach(function(r){if(r.journey&&r.journey.lift)requests.push({id:r.id,priority:r.assignment?3:0});});
    if(S.floor==='building')A.forEach(function(a){if(a.ov&&a.ov.route.length&&a.ov.route[0].kind==='lift')requests.push({id:a.id,priority:a.ov.dest&&a.ov.dest.state==='meeting'?5:S.gameIntents[a.id]?3:0});});
    HQOfficeRuntime.reconcile(liftQueue,requests,now);
  }
  function stepTeamRoles(dt){
    var now=nowMs(),H=window.HQPlushOffice,motion=H?H.motionLevel():'off',portals=rolePortals(),view=S.floor==='building'?'plan':'legacy';
    // Assigned work has first opportunity to move; each following actor sees updated positions.
    Array.from(R.values()).sort(function(a,b){return Number(!!b.assignment)-Number(!!a.assignment)||a.id.localeCompare(b.id);}).forEach(function(r){
      var prev=r.npc.positions[view],before=r.floor,wasLift=!!r.journey.lift;
      r.liftWaiting=wasLift&&HQOfficeRuntime.status(liftQueue,r.id)!=='ride'&&motion!=='off';
      r.trafficWaiting=roleTraffic(r,dt,motion);
      r.trafficRecovery=HQOfficeNav.recoveryClock(r.trafficRecovery,r.trafficWaiting,now);
      if(r.trafficRecovery.attempt&&recoverRoleTraffic(r,now))r.trafficWaiting=roleTraffic(r,dt,motion);
      if(!r.trafficWaiting&&!r.liftWaiting&&Game.stepJourney(r.journey,dt,motion,portals,rolePath)){r.floor=r.journey.floor;if(wasLift&&!r.journey.lift)HQOfficeRuntime.release(liftQueue,r.id);if(!wasLift&&r.journey.lift&&motion!=='off')r.liftWaiting=true;projectTeamRole(r);if(before!==r.floor&&S.selectedModel===r.id)renderModelDetail();}else if(r.liftWaiting)projectTeamRole(r);
      if(!r.trafficWaiting&&before===r.floor){var d=HQOfficeNav.direction(prev,r.npc.positions[view],view==='plan'?2.5:1.8);if(d)r.walkDirection=d;}
      r.node.classList.toggle('is-walking',!!r.npc.tracks&&!r.journey.lift&&!r.trafficWaiting);
      r.node.dataset.traffic=r.trafficWaiting?'yield':r.trafficDetourUntil>now&&r.npc.tracks?'detour':'';
      r.node.dataset.gamePhase=Game.journeyPhase(r.journey);
      if(!r.node.hidden&&HQOfficeRuntime.frameDue(r.lastPaint,now,motion==='full'?80:200)){r.lastPaint=now;paintTeamRole(r,now);}
    });
  }
  function gameRoleRestTarget(r){
    // The 1F shared lounge is the cross-floor leisure destination; no invented workstation use.
    var floor='1f',L=S.layouts[floor],spots=(L&&L.modelSpots)||[],plan={x:.70,y:.86};
    var other=Array.from(R.values()).filter(function(x){return x.id!==r.id&&x.floor===floor;});
    function free(p,view){return other.every(function(x){var q=x.npc.positions[view];return Math.hypot(p.x-q.x,p.y-q.y)>.085;})&&Array.from(A.values()).every(function(a){if(!a.cur||a.cur.floor!==floor)return true;var q=view==='plan'?HQOfficeArt.seatPoint(floor,a.cur.seatId):(seatOf(floor,a.cur.seatId)||{});var x=view==='plan'?q.x:q.anchorX,y=view==='plan'?q.y:q.anchorY;return !Number.isFinite(x)||Math.hypot(p.x-x,p.y-y)>.085;});}
    var legacy=spots.find(function(p){return /라운지|카페/.test(p.label||'')&&free(p,'legacy');});if(!legacy&&L){var nodes=(L.waypoints&&L.waypoints.nodes)||[];legacy=nodes.find(function(p){return /^(lounge|cafe)$/.test(p.id)&&free(p,'legacy');});}
    return legacy&&free(plan,'plan')?{floor:floor,plan:plan,legacy:{x:legacy.x,y:legacy.y}}:null;
  }
  function tickGameRest(now){
    var t=S.gameRest;if(!t)return;
    var r=R.get(t.id),parent=r&&S.members.find(function(m){return m.id===r.parent;});
    if(!r||r.assignment||(t.kind==='handoff'&&(!R.has(t.receiver)||R.get(t.receiver).assignment||!visitEligible(S.members.find(function(m){return m.id===R.get(t.receiver).parent;}))))||!visitEligible(parent)||!S.gameAuto||!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full'||r.npc.failed||now>t.deadline){S.gameRest=null;if(r)setRoleGoal(r,Game.intent(r.assignment,false));S.overviewNext=now+8000;return;}
    if(r.journey.stage!=='arrived')return;
    if(t.returning){S.gameRest=null;S.overviewNext=now+10000;return;}
    if(!t.until)t.until=now+(t.kind==='handoff'?3500:7000);
    if(now>=t.until){t.returning=true;t.deadline=now+45000;setRoleGoal(r,'home');}
  }
  function beginRoleVisit(r,now,manual){
    if(!r||S.overviewTrip||S.gameRest||r.assignment||Game.journeyPhase(r.journey)!=='home'||!visitEligible(S.members.find(function(m){return m.id===r.parent;})))return false;
    var targets=gameRoleRestTarget(r);if(!targets)return false;
    S.gameLastVisitor=r.id;S.gameRest={id:r.id,targets:targets,until:0,returning:false,deadline:now+60000,manual:!!manual};setRoleGoal(r,'rest');
    tourNotice(r.team.name+' · '+r.floor.toUpperCase()+' → 1F 라운지 방문 연출');return true;
  }
  function workflowName(id){var m=S.members.find(function(m){return m.id===id;});return m&&m.name||id;}
  function workflowVisit(event,now){
    // Only one idle subordinate travels to a known free waypoint near the recipient's team.
    if(event.kind!=='handoff'||event.to.length!==1||!S.gameAuto||S.overviewTrip||S.gameRest||!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full')return false;
    if(Array.from(R.values()).some(function(r){return r.floor!==r.team.floor||r.journey.lift;}))return false;
    var from=HQTeamRoles.choose(event.from,event.text),to=HQTeamRoles.choose(event.to[0],event.text),r=from&&R.get(from.id),receiver=to&&R.get(to.id);
    if(!r||!receiver||r===receiver||r.assignment||receiver.assignment||Game.journeyPhase(r.journey)!=='home'||Game.journeyPhase(receiver.journey)!=='home')return false;
    if(!visitEligible(S.members.find(function(m){return m.id===r.parent;}))||!visitEligible(S.members.find(function(m){return m.id===receiver.parent;})))return false;
    var f=receiver.floor,L=S.layouts[f],home=receiver.npc.positions,rooms=HQOfficeArt.rooms[f]||[],room=rooms.find(function(p){return home.plan.x>=p.range[0]&&home.plan.x<p.range[1];});
    if(!L||!room)return false;
    var plan={x:room.door,y:HQOfficeArt.corridor};
    var nodes=(L.waypoints&&L.waypoints.nodes)||[];
    function free(p,view){return Array.from(R.values()).every(function(x){return x.id===r.id||x.floor!==f||Math.hypot(x.npc.positions[view].x-p.x,x.npc.positions[view].y-p.y)>.075;})&&Array.from(A.values()).every(function(a){if(!a.cur||a.cur.floor!==f||!a.cur.seatId)return true;var st=seatOf(f,a.cur.seatId),q=view==='plan'?HQOfficeArt.seatPoint(f,a.cur.seatId):st&&{x:st.anchorX,y:st.anchorY};return !q||Math.hypot(q.x-p.x,q.y-p.y)>.075;});}
    var legacy=nodes.filter(function(p){return /hall|door|front|entry|corridor/i.test(p.id)&&Game.valid(p)&&free(p,'legacy');}).sort(function(a,b){return Math.hypot(a.x-home.legacy.x,a.y-home.legacy.y)-Math.hypot(b.x-home.legacy.x,b.y-home.legacy.y);})[0];
    if(!legacy||!free(plan,'plan'))return false;
    S.gameRest={id:r.id,kind:'handoff',receiver:receiver.id,eventId:event.id,targets:{floor:f,plan:plan,legacy:{x:legacy.x,y:legacy.y}},until:0,returning:false,deadline:now+45000,manual:false};setRoleGoal(r,'handoff');
    return true;
  }
  function tickWorkflow(now,force){
    if(!force&&now-S.workflowTick<500)return;S.workflowTick=now;
    var events=HQOfficeEvents.records(S.roleMessages,Date.now(),S.roleLive,HQTeamRoles.instructions),event=events[0]||null;
    S.workflowEvent=event;
    if(event&&!S.workflowSeen.has(event.id)){S.workflowSeen.add(event.id);if(S.workflowSeen.size>300)S.workflowSeen.delete(S.workflowSeen.values().next().value);workflowVisit(event,now);}
    if(D.workflowLine){D.workflowLine.hidden=!event;if(event){var line=event.label+' · '+workflowName(event.from)+(event.to.length?' → '+event.to.map(workflowName).join(', '):'')+' · 서버 메시지 #'+event.id;if(D.workflowText.textContent!==line)D.workflowText.textContent=line;}}
    A.forEach(function(a){var side=HQOfficeEvents.participant(event,a.id);if(side)a.node.dataset.workflow=side;else delete a.node.dataset.workflow;});
    R.forEach(function(r){var side=HQOfficeEvents.participant(event,r.parent),chosen=side&&HQTeamRoles.choose(r.parent,event.text);if(chosen&&chosen.id===r.id)r.node.dataset.workflow=side;else delete r.node.dataset.workflow;});
  }
  function gameLeisure(now){
    if(!S.gameAuto||!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full'||S.overviewTrip||S.gameRest||Array.from(R.values()).some(function(r){return r.floor!==r.team.floor||r.journey&&r.journey.lift;}))return;
    if(!S.overviewNext){S.overviewNext=now+8000;return;}if(now<S.overviewNext)return;
    var candidates=[];
    A.forEach(function(a){if(overviewIdle(a)&&a.cur&&a.cur.seatId&&!a.queue.length&&!a.trans&&(!a.ov||!a.ov.route.length))candidates.push(a.id);});
    R.forEach(function(r){if(!r.assignment&&Game.journeyPhase(r.journey)==='home'&&visitEligible(S.members.find(function(m){return m.id===r.parent;}))&&gameRoleRestTarget(r))candidates.push(r.id);});
    var id=Game.nextVisitor(candidates,S.gameLastVisitor);S.overviewNext=now+8000;if(!id)return;
    var r=R.get(id);if(r)beginRoleVisit(r,now,false);else beginOverviewTrip(now,false,id);
  }
  function updateGameHud(){
    if(!D.gameHud)return;var accounts=Object.keys(S.gameIntents||{}),working=accounts.filter(function(id){return S.gameIntents[id]==='working';}).length,assigned=accounts.length-working;
    var idle=S.gameRest?' · 하위 직원 '+(S.gameRest.kind==='handoff'?'인계 방문':R.get(S.gameRest.id)&&R.get(S.gameRest.id).journey.lift?'층간 이동':'방문·휴식')+' 연출':S.overviewTrip?' · 층간 방문 연출':'';
    var text='캐릭터 '+(A.size+R.size)+'명 · '+(S.roleLive&&S.members.some(function(m){return !m.scenePlaceholder;})?'진행 '+working+' · 지시 '+assigned:'서버 업무 미확인')+idle;
    if(liftQueue.queue.size)text+=' · LIFT '+(liftQueue.holder?'탑승 1':'대기')+' / 대기 '+Math.max(0,liftQueue.queue.size-(liftQueue.holder?1:0));
    if(D.gameSummary&&D.gameSummary.textContent!==text)D.gameSummary.textContent=text;updateGameRoster();
  }
  function gameSpacing(now){
    if(!D.frame||now-S.gameSpacingTick<120)return;S.gameSpacingTick=now;
    var w=D.frame.clientWidth,h=D.frame.clientHeight;if(!w||!h)return;
    var items=[];A.forEach(function(a){if(!a.screenPos||a.node.classList.contains('is-away'))return;items.push({id:a.id,x:a.screenPos.x,y:a.screenPos.y,fixed:true,radius:Math.max(13,Math.min(23,h*.027))});});
    R.forEach(function(r){if(r.node.hidden||!r.screenPos){r.node.style.removeProperty('--game-dx');r.node.style.removeProperty('--game-dy');return;}items.push({id:r.id,x:r.screenPos.x,y:r.screenPos.y,priority:S.selectedModel===r.id?100:r.assignment?20:0,radius:Math.max(12,Math.min(21,h*.025))});});
    var offsets=Game.spread(items,w,h);
    R.forEach(function(r){var p=offsets[r.id];if(!p)return;r.node.style.setProperty('--game-dx',p.dx.toFixed(1)+'px');r.node.style.setProperty('--game-dy',p.dy.toFixed(1)+'px');r.node.dataset.crowded=p.crowded?'1':'0';});
  }
  var gameTeams={jihun:'대표실',gpt:'복지기획팀',pickle1:'시스템구축팀',pickle2:'일상지원팀',claude:'개발·검수팀',notion:'문서·자료관리팀',gemini:'전략·조사팀'};
  function openGameRoster(filter){S.gameRosterFilter=filter;S.gameRosterSig='';D.gameRoster.hidden=false;D.gameRosterBtn.setAttribute('aria-expanded','true');updateGameRoster();fit();}
  function closeGameRoster(){D.gameRoster.hidden=true;D.gameRosterBtn.setAttribute('aria-expanded','false');fit();}
  function gameStaffRows(){
    var rows=[];A.forEach(function(a){var m=a.member;if(!m)return;rows.push({id:a.id,name:m.name||a.id,team:gameTeams[a.id]||'기타',floor:a.cur&&a.cur.floor||homeOf[a.id]&&homeOf[a.id].floor||'',status:m.scenePlaceholder||!S.roleLive?'상태 미확인':S.gameIntents[a.id]==='assigned'?'지시 접수 · 실행 미확인':STATUS_LABEL[m.status]||'상태 미확인'});});
    R.forEach(function(r){rows.push({id:r.id,name:r.team.name,team:r.team.team,floor:r.floor,status:(r.assignment?r.assignment.source:'시각적 역할')+' · '+(r.liftWaiting?'LIFT 탑승 대기':r.trafficWaiting?'통로 양보 중':r.trafficDetourUntil>nowMs()&&r.npc.tracks?'우회 이동 중':Game.phaseLabel(Game.journeyPhase(r.journey)))});});
    return rows;
  }
  function updateGameRoster(){
    if(!D.gameRoster||D.gameRoster.hidden)return;
    var filter=S.gameRosterFilter,rows=gameStaffRows().filter(function(r){return !filter||(filter.team==='휴식 라운지'?r.floor===filter.floor:r.team===filter.team);});
    var sig=JSON.stringify([filter,rows]);if(sig===S.gameRosterSig)return;S.gameRosterSig=sig;
    D.gameRosterTitle.textContent=(filter?filter.team:'전체 직원')+' · '+rows.length+'명';
    D.gameRosterList.textContent='';
    if(!rows.length){var empty=el('span','hq-game-roster-empty',D.gameRosterList);empty.textContent='이 팀에 배정된 직원 없음';return;}
    rows.forEach(function(r){var b=el('button','hq-game-staff',D.gameRosterList);b.type='button';b.dataset.gameStaff=r.id;var name=el('b','',b);name.textContent=r.name;var info=el('small','',b);info.textContent=r.floor.toUpperCase()+' · '+r.team+' · '+r.status;});
  }
  function focusGameStaff(id){
    var r=R.get(id),a=A.get(id),floor=r?r.floor:a&&a.cur&&a.cur.floor;if(!r&&!a)return;
    if(r&&!S.showModels){S.showModels=true;D.modelToggle.textContent='하위 직원 숨기기';D.modelToggle.setAttribute('aria-pressed','true');placeRoles(S.floor);}
    closeGameRoster();
    if(floor&&S.floor!=='building'&&floor!==S.floor)setFloor(floor);
    if(floor&&S.floor==='building'&&HQOfficeArt.floors.includes(S.artView)&&S.artView!==floor)setArtView(floor);
    if(r)showModel(id);else select(id);scheduleChips();
  }
  function stopFollow(){
    S.followId=null;if(D.followBtn){D.followBtn.textContent='직원 추적';D.followBtn.setAttribute('aria-pressed','false');}
  }
  function startFollow(id){
    if(!A.has(id)&&!R.has(id))return;S.followId=id;S.followTick=0;D.followBtn.textContent='추적 중지';D.followBtn.setAttribute('aria-pressed','true');followStaff(nowMs(),true);
  }
  function followStaff(now,force){
    if(!S.followId||(!force&&now-S.followTick<180))return;S.followTick=now;
    var id=S.followId,r=R.get(id),a=A.get(id);if(!r&&!a){stopFollow();return;}
    var floor=r?r.floor:a.ov&&S.floor==='building'?a.ov.floor:a.cur&&a.cur.floor;
    if(r&&!S.showModels){S.showModels=true;D.modelToggle.textContent='하위 직원 숨기기';D.modelToggle.setAttribute('aria-pressed','true');placeRoles(S.floor);}
    if(floor&&S.floor!=='building'&&floor!==S.floor){setFloor(floor);if(r){S.selectedModel=id;r.node.classList.add('is-selected');renderModelDetail();}else S.selected=id;}
    else if(floor&&S.floor==='building'&&HQOfficeArt.floors.includes(S.artView)&&S.artView!==floor){setArtView(floor);if(r){S.selectedModel=id;r.node.classList.add('is-selected');renderModelDetail();}}
    r=R.get(id);a=A.get(id);var target=r||a;
    if(!target||!target.screenPos||target.node.hidden||target.node.classList.contains('is-away'))return;
    if(D.viewport&&D.viewport.focus)D.viewport.focus(target.screenPos,1.65);
  }
  function buildTeamSigns(){
    var building=S.floor==='building';
    Object.keys(HQTeamRoles.signs).forEach(function(f){
      if(!building&&f!==S.floor)return;
      HQTeamRoles.signs[f].forEach(function(t){
        var p=building?HQOfficeArt.screen(S.artView,HQOfficeArt.world(f,{x:t.x,y:t.y})):t;
        if(p.visible===false)return;
        var node=el('button','hq-team-sign',D.overlay);node.type='button';node.textContent=t.text;node.style.left=pct(p.x);node.style.top=pct(p.y);node.setAttribute('aria-label',t.text+' 직원 보기');node.addEventListener('click',function(ev){ev.stopPropagation();openGameRoster({team:t.text,floor:f});});
      });
    });
  }

  /* ─────────────────── 모델 캐릭터 소개 카드 ─────────────────── */
  function showModel(roleId) {
    if(S.followId&&S.followId!==roleId)stopFollow();
    var r = R.get(roleId);
    if (!r) return;
    S.selectedModel = roleId;
    S.selected = null;
    A.forEach(function (a) { a.node.classList.remove('is-selected'); });
    R.forEach(function (x) { x.node.classList.toggle('is-selected', x.id === roleId); });
    renderModelDetail();
    announce((r.model && r.model.name ? r.model.name : roleId) + ' · ' +
      (r.model ? r.model.role : '') + ' 하위 직원 상세');
    if (opts.onSelect) opts.onSelect(null);
  }

  function renderModelDetail() {
    var r = S.selectedModel ? R.get(S.selectedModel) : null;
    if (!r || !D.detail) return;
    var m = r.model || {};
    var meta = rosterRole(r.id);
    var parentName = (meta && meta.account && meta.account.name) || r.parent;
    var portrait = (PLUSH.on && window.HQPlushOffice) ? window.HQPlushOffice.sprite(r.character, 'portrait', 0) : null;
    var where = (S.layouts[r.floor] || {}).title || (r.floor === '1f' ? '1F 업무지원본부' : r.floor);
    var spot = ' · '+(r.trafficWaiting?'통로 양보 중':r.trafficDetourUntil>nowMs()&&r.npc.tracks?'우회 이동 중':Game.phaseLabel(Game.journeyPhase(r.journey)));
    D.detail.hidden = false;document.documentElement.classList.add('hq-sheet-open');
    D.detail.innerHTML =
      '<div class="hq-detail__who">' +
        (portrait ? '<span class="hq-detail__portrait"><img src="' + esc(portrait.url) + '" alt="" aria-hidden="true"></span>' : '') +
        '<b>' + esc(m.name || r.id) + '</b><i>' + esc(m.role || '') + ' · 하위 역할</i>' +
        '<em>독립 업무 역할 · '+esc(r.assignment?r.assignment.source:'실행 미확인')+'</em></div>' +
      '<p class="hq-detail__task">' + esc(m.desc || '') + '</p>' +
      '<div class="hq-detail__meta"><span>🗣 ' + esc(m.mood || '') + '</span>' +
        '<span>🏢 ' + esc(where) + esc(spot) + '</span>' +
        '<span>🔑 ' + esc(parentName) + ' 계정 소속 · 실제 호출 별도 확인</span></div>' +
      '<p class="hq-detail__task hq-detail__task--now">지금 · ' + esc(r.text || '') + '</p>' +
      '<div class="hq-detail__acts">' +
        '<button type="button" class="btn btn--sm btn--primary" data-model-order="' + esc(r.id) + '">이 역할로 지시</button>' +
        '<button type="button" class="btn btn--sm" data-model-account="' + esc(r.parent) + '">' + esc(parentName) + ' 계정 보기</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-model-close>닫기</button>' +
      '</div>';
    D.detail.querySelector('[data-model-order]').addEventListener('click', function () {
      if (opts.onOrder) opts.onOrder(r.id);
      D.detail.hidden = true;
      document.documentElement.classList.remove('hq-sheet-open');
    });
    D.detail.querySelector('[data-model-account]').addEventListener('click', function () {
      S.selectedModel = null;
      R.forEach(function (x) { x.node.classList.remove('is-selected'); });
      select(r.parent);
    });
    D.detail.querySelector('[data-model-close]').addEventListener('click', function () {
      S.selectedModel = null;
      R.forEach(function (x) { x.node.classList.remove('is-selected'); });
      renderDetail();
    });
    document.documentElement.classList.toggle('hq-sheet-open', !D.detail.hidden);
  }

  function shortTask(text, max) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }
  function chipStateOf(m) {
    if (!m) return 'offline';
    if (m.status === 'offline' || m.status === 'waiting') return 'offline';
    if (m.status === 'approval') return 'approval';
    if (m.status === 'reporting' || m.status === 'review') return m.status;
    if (m.status === 'meeting') return 'meeting';
    if (m.status === 'idle' || m.status === 'away') return 'rest';
    return m.status === 'busy' ? 'working' : 'idle';
  }
  /** ui/state 9종을 상태 칩 오른쪽 아이콘으로 실제 배선한다(자산이 없으면 아무것도 하지 않는다) */
  function paintChipStateIcon(a, chipState) {
    if (!a || !a.chip) return;
    var H = window.HQPlushOffice;
    var ui = (H && H.uiStateFor) ? H.uiStateFor(chipState) : null;
    if (!ui) {
      delete a.chip.dataset.uiState;
      a.chip.style.removeProperty('--ui-state');
      return;
    }
    a.chip.dataset.uiState = ui.name;
    /* CSS 변수 안의 상대 URL 은 스타일시트(css/) 기준으로 풀린다 — 문서 기준 절대 URL 로 바꿔 넣는다 */
    var abs = ui.url;
    try { abs = new URL(ui.url, document.baseURI).href; } catch (e) {}
    a.chip.style.setProperty('--ui-state', 'url("' + abs + '")');
  }
  function chipTextOf(m) {
    if (!m) return '—';
    if(m.scenePlaceholder)return '서버 상태 미확인';
    if (m.status === 'offline' || m.status === 'waiting') return '업무 대기';
    var t = shortTask(m.task, 18);
    return t || (m.status === 'online' ? '접속중 · 업무 대기' : (STATUS_LABEL[m.status] || '대기'));
  }
  /** 모바일에서 칩을 먼저 보여 줄 '지금 바쁜 사람' — 지금 보고 있는 층에 있는 사람 우선. */
  function topWorkers() {
    var rank = { approval: 5, meeting: 4, busy: 3, online: 2, idle: 1, away: 1, waiting: 0, offline: 0 };
    var all = (S.members || []).slice();
    var here = all.filter(function (m) {
      if (S.floor === 'building') return true;
      var actor=A.get(m.id),h=actor&&actor.cur||homeOf[m.id];
      return !h || h.floor === S.floor;
    });
    var pool = here.length ? here : all;
    return pool.sort(function (a, b) {
      return (rank[b.status] || 0) - (rank[a.status] || 0);
    }).slice(0, 1).map(function (m) { return m.id; });
  }

  /** 칩끼리·이름표와 겹치지 않게 정리 — 선택 · 진행 중 우선, 겹치는 낮은 우선순위는 술긴다. */
  function layoutChips() {
    if (!D.actors) return;
    var mobile = isMobile();
    var building = S.floor === 'building';
    var top = mobile ? topWorkers() : [];

    /* 이름표가 서로 겹치면 좌석 오프셋만으로는 부족하다(작은 화면에서 특히).
       낮은 쪽 이름표를 한 계단씩 위로 올려 계단식으로 정리한다(전환 없이 즉시 측정). */
    var pairs = [];
    A.forEach(function (a) {
      if (a.node.classList.contains('is-away')) return;
      var t = a.node.querySelector('.hq-actor__tag');
      if (t && t.offsetParent !== null && getComputedStyle(t).display !== 'none') pairs.push({ a: a, t: t });
    });
    function hitRect(a, b) {
      if (!a || !b) return false;
      var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return w > 1 && h > 1;
    }
    var hits = hitRect;
    function overlapPair() {
      var rs = pairs.map(function (pp) { return pp.t.getBoundingClientRect(); });
      for (var i = 0; i < pairs.length; i++) {
        for (var j = i + 1; j < pairs.length; j++) {
          var ra = rs[i], rb = rs[j];
          var ow = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          var oh = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ow > 1 && oh > 1) return { lower: ra.top >= rb.top ? pairs[i].a : pairs[j].a, oh: oh };
        }
      }
      return null;
    }
    var moved = false;
    for (var pass = 0; pass < 8; pass++) {
      var hitPair = overlapPair();
      if (!hitPair) break;
      var lower = hitPair.lower;
      var next = Math.min(0.24, (lower.extraLdy || 0) + 0.06);
      if (next === (lower.extraLdy || 0)) break;
      lower.extraLdy = next;
      lower.node.classList.add('no-tag-anim');
      var st0 = lower.cur.seatId ? seatOf(lower.cur.floor, lower.cur.seatId) : null;
      lower.node.style.setProperty('--ldy', String(next + ((st0 && st0.tagDy) || 0)));
      moved = true;
    }
    if (moved) {
      setTimeout(function () {
        A.forEach(function (a) { a.node.classList.remove('no-tag-anim'); });
      }, 40);
    }

    /* 1) 고정 라벨(이름표)을 먼저 확정한다 — 칩은 라벨을 피해 숨어야 한다. */
    var actorTagRects = [];
    var actorTagRect = {};
    pairs.forEach(function (pp) {
      var rc = pp.t.getBoundingClientRect();
      if (rc.width) { actorTagRects.push(rc); actorTagRect[pp.a.id] = rc; }
    });

    R.forEach(function(r){r.node.classList.remove('is-overlap');});
    var roleTagRects = [];
    var roleTagRect = {};
    if (!mobile && !building) {
      var rtags = [];
      R.forEach(function (r) {
        if(r.floor!==S.floor||r.node.hidden||r.node.classList.contains('is-overlap')||!r.tagBox)return;
        r.tagBox.hidden = false;
        rtags.push(r);
      });
      var measured = [];
      rtags.forEach(function (r) {
        measured.push({
          r: r, rect: r.tagBox.getBoundingClientRect(),
          pri: (S.selected === r.parent ? 30 : 0) + (r.state === 'waiting' ? 4 : 10)
        });
      });
      var blocked = actorTagRects.slice();
      measured.sort(function (a, b) { return b.pri - a.pri; });
      measured.forEach(function (it) {
        if (!it.rect || !it.rect.width) { it.r.tagBox.hidden = true; return; }
        var bad = false;
        for (var i = 0; i < blocked.length && !bad; i++) bad = hits(it.rect, blocked[i]);
        if (bad) it.r.tagBox.hidden = true;
        else { roleTagRects.push(it.rect); roleTagRect[it.r.id] = it.rect; blocked.push(it.rect); }
      });
    }

    /* 2) 상태 칩 — 라벨(이름표)과 다른 칩을 모두 피한다. */
    var list = [];
    A.forEach(function (a) {
      var m = a.member;
      if (!m) return;
      var seat = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
      var meetingSeat = seat && seat.kind === 'meeting';
      var away = a.node.classList.contains('is-away');
      var show = !building && !away;
      if (mobile) show = show && (S.selected === a.id || top.indexOf(a.id) >= 0);
      if (meetingSeat) show = show && S.selected === a.id;
      a.chip.hidden = !show;
      if (show) {
        var pri = (S.selected === a.id ? 100 : 0) + (m.status === 'approval' ? 40 : m.status === 'busy' ? 30 :
          m.status === 'meeting' ? 20 : m.status === 'online' ? 10 : 0);
        list.push({ node: a.chip, pri: pri, own: actorTagRect[a.id] });
      }
    });
    R.forEach(function (r) {
      var matched = r.state === 'working'||r.state==='assigned';
      var show = !r.node.hidden && (building||r.floor === S.floor) &&
        (r.hover || (S.selected && S.selected === r.parent) || matched);
      r.chip.hidden = !show;
      if (show) {
        list.push({
          node: r.chip, own: roleTagRect[r.id], hover: !!r.hover,
          pri: (S.selected && S.selected === r.parent ? 70 : 0) + (r.hover ? 30 : 0) + (matched ? 12 : 0)
        });
      }
    });
    if (!list.length) return;
    list.forEach(function (it) { it.rect = it.node.getBoundingClientRect(); });
    list.sort(function (x, y) { return y.pri - x.pri; });
    var obstacles = actorTagRects.concat(roleTagRects);
    var keep = [];
    list.forEach(function (it) {
      var r = it.rect;
      if (!r || !r.width) { it.node.hidden = true; return; }
      /* 마우스를 올린 역할의 1줄 칩은 다른 이름표와 겹치더라도 반드시 보여 준다(호버 피드백) */
      if (it.hover) { keep.unshift(r); return; }
      var bad = false;
      for (var i = 0; i < obstacles.length && !bad; i++) {
        if (it.own && obstacles[i] === it.own) continue;
        bad = hits(r, obstacles[i]);
      }
      for (var j = 0; j < keep.length && !bad; j++) bad = hits(r, keep[j]);
      if (bad) it.node.hidden = true;
      else keep.push(r);
    });
    /* 무대 밖으로 나간 칩은 앵커 쪽으로 붙여 잘리지 않게 한다(모바일 가장자리) */
    if (D.frame) {
      var fr = D.frame.getBoundingClientRect();
      list.forEach(function (it) {
        if (it.node.hidden || !it.rect || !it.rect.width) return;
        it.node.classList.toggle('is-edge-l', it.rect.left < fr.left + 2);
        it.node.classList.toggle('is-edge-r', it.rect.right > fr.right - 2);
      });
    }
  }

  function scheduleChips() {
    if (chipRaf) return;
    chipRaf = requestAnimationFrame(function () {
      chipRaf = 0;
      try { layoutChips(); } catch (e) {}
    });
  }


  function applyPlanSize(){var plan=S.floor==='building'&&S.artView==='plan',large=plan&&S.planLarge;D.stage.dataset.planLarge=large?'1':'0';D.root.dataset.planLarge=large?'1':'0';D.planSize.hidden=!plan;D.planSize.textContent=large?'전체 맞춤':'평면도 확대';D.planSize.setAttribute('aria-pressed',String(large));D.planSize.setAttribute('aria-label','평면도 확대 모드');D.planSize.title=large?'확대 중 · 화면을 상하좌우로 스크롤 · 누르면 전체 맞춤':'전체 맞춤 중 · 누르면 확대';D.stage.setAttribute('aria-label',large?'확대된 전체 평면도 · 상하좌우 스크롤로 이동':'사무실 지도 · 카메라 확대 후 드래그하거나 방향키로 이동');D.stage.scrollTop=0;D.stage.scrollLeft=0;}
  function fit() {
    if (!D.stage || !D.frame) return;
    var L = S.layouts[S.floor];
    if (!L) return;
    var art=S.floor==='building'&&window.HQOfficeArt&&HQOfficeArt.views[S.artView],ar=art?art.w/art.h:L.imageSize.w/L.imageSize.h;
    var W = D.stage.clientWidth, H = D.stage.clientHeight;
    if (!W || !H) return;
    var large=S.floor==='building'&&S.artView==='plan'&&S.planLarge,mobile=typeof window.matchMedia==='function'&&window.matchMedia('(max-width:1050px)').matches;var w=large&&mobile?Math.max(560,Math.round(W*1.65)):W,h=w/ar;if(!large&&h>H){h=H;w=H*ar;}var fitKey=S.floor+'|'+S.artView+'|'+large+'|'+mobile;
    var fw = Math.round(w), fh = Math.round(h);
    if(D.frame.style.width===fw+'px'&&D.frame.style.height===fh+'px'&&D.frame.dataset.fitFloor===fitKey)return;
    D.frame.dataset.fitFloor=fitKey;D.frame.style.width=fw+'px';
    D.frame.style.height=fh+'px';
    D.frame.style.setProperty('--sh', fh + 'px');
    fgEntries.forEach(function (e) {
      var s = 'width:' + fw + 'px;height:' + fh + 'px;margin-left:' + (-e.x * fw).toFixed(1) +
        'px;margin-top:' + (-e.y * fh).toFixed(1) + 'px;background-size:' + fw + 'px ' + fh + 'px;';
      e.day.style.cssText = s + 'background-image:url("' + L.backgrounds.day + '")';
      e.night.style.cssText = s + 'background-image:url("' + L.backgrounds.night + '")';
    });
    if (S.debug) drawDebug();
    updateMeetingFocus();
  }

  function drawDebug() {
    D.debug.textContent = '';
    var L = S.layouts[S.floor];
    if (!L) return;
    (L.seats || []).forEach(function (s) {
      var dot = el('div', 'hq-debug__dot', D.debug);
      dot.style.left = pct(s.groundX); dot.style.top = pct(s.groundY);
      var t = el('span', 'hq-debug__t', D.debug);
      t.style.left = pct(s.groundX); t.style.top = pct(s.groundY);
      t.textContent = s.id;
    });
    ((L.waypoints && L.waypoints.nodes) || []).forEach(function (n) {
      var dot = el('div', 'hq-debug__wp', D.debug);
      dot.style.left = pct(n.x); dot.style.top = pct(n.y);
    });
  }

  /* ─────────────────── 대회의실 확대 · 모바일 스트립 ─────────────────── */
  function meetingCount() {
    return (S.members || []).filter(function (m) { return m.status === 'meeting'; }).length;
  }

  /**
   * 3F 대회의실은 방이 화면에서 작아 7명 이름표가 겹친다.
   * 회의 인원이 3명 이상이면 자동으로, 또는 사용자가 버튼으로 방을 확대한다.
   * 확대는 프레임 자체를 transform 으로 키우고(좌표계는 % 그대로), 방 중심을 화면 중앙에 둔다.
   */
  function updateMeetingFocus() {
    if (!D.frame || !D.stage) return;
    var on = false;
    var L3 = S.layouts['3f'];
    /* 플뤄시 3F는 대회의실이 화면 안에 충분히 크게 그려져 확대가 필요 없다(layout.meetFocus=false) */
    var allowFocus = !window.HQViewport && !(L3 && L3.meetFocus === false);
    if (S.floor === '3f' && allowFocus) {
      on = S.meetFocusUser === null ? meetingCount() >= 3 : !!S.meetFocusUser;
    }
    var was = S.meetFocus;
    S.meetFocus = on;
    if (D.root) D.root.classList.toggle('is-meetfocus', on);
    if (D.meetBtn) {
      D.meetBtn.hidden = S.floor !== '3f' || !allowFocus;
      D.meetBtn.setAttribute('aria-pressed', String(on));
      D.meetBtn.classList.toggle('is-on', on);
      D.meetBtn.textContent = on ? '🔍 원래 보기' : '🔍 대회의실';
    }
    if (was !== on && S.floor === '3f') {
      announce('대회의실 확대 ' + (on ? '켜짐 · ' + meetingCount() + '명' : '꺼짐'));
    }
    if (!on) {
      D.frame.style.transform = '';
      D.frame.style.transformOrigin = '';
      return;
    }
    var L = S.layouts['3f'];
    if (!L) return;
    var seats = (L.seats || []).filter(function (s) { return s.kind === 'meeting'; });
    if (!seats.length) return;
    var cx = 0, cy = 0;
    seats.forEach(function (s) { cx += s.anchorX; cy += s.anchorY; });
    cx /= seats.length; cy /= seats.length;
    var fw = parseFloat(D.frame.style.width) || D.frame.clientWidth || 0;
    var fh = parseFloat(D.frame.style.height) || D.frame.clientHeight || 0;
    var sw = D.stage.clientWidth, sh = D.stage.clientHeight;
    if (!fw || !fh || !sw || !sh) return;
    var scale = isMobile() ? 2.35 : 1.95;
    var left = (sw - fw) / 2, top = (sh - fh) / 2;
    var px = left + cx * fw, py = top + cy * fh;
    var tx = sw / 2 - px, ty = sh / 2 - py;
    D.frame.style.transformOrigin = (cx * 100).toFixed(2) + '% ' + (cy * 100).toFixed(2) + '%';
    D.frame.style.transform = 'translate(' + tx.toFixed(1) + 'px,' + ty.toFixed(1) + 'px) scale(' + scale + ')';
  }

  var STRIP_ICON = {
    online: '🟢', busy: '💻', approval: '⁉️', meeting: '🗣️',
    idle: '☕', waiting: '🌙', away: '🚶', offline: '⏸️'
  };
  /** 모바일: 16px 캐릭터 위에 이름표를 겹치지 않고, 무대 아래 44px 버튼 목록으로 보여 준다. */
  function updateStrip() {
    if (!D.strip) return;
    var sig = (S.members || []).map(function (m) { return m.id + ':' + m.name + ':' + m.status; }).join('|');
    if (sig !== S.stripSig) {
      S.stripSig = sig;
      D.strip.innerHTML = (S.members || []).map(function (m) {
        var img = AGENTS[m.id]
          ? '<img class="hq-strip__img" src="assets/avatars/' + m.id + '.png?v=2" alt="" aria-hidden="true" decoding="async">'
          : '<span class="hq-strip__ini" aria-hidden="true">' + esc(String(m.name || m.id).slice(0, 1)) + '</span>';
        return '<button type="button" class="hq-strip__item" data-actor="' + esc(m.id) + '" aria-label="' + esc((m.name || m.id) + ' · ' + (STATUS_LABEL[m.status] || '') + ' · 상세 열기') + '">' +
          img + '<b>' + esc(m.name || m.id) + '</b><i aria-hidden="true">' + (STRIP_ICON[m.status] || '') + '</i></button>';
      }).join('');
      Array.prototype.forEach.call(D.strip.querySelectorAll('[data-actor]'), function (b) {
        b.addEventListener('click', function () { select(b.dataset.actor); });
      });
    }
    Array.prototype.forEach.call(D.strip.querySelectorAll('[data-actor]'), function (b) {
      b.classList.toggle('is-selected', b.dataset.actor === S.selected);
    });
  }

  /* ─────────────────────── 좌석 인덱스 ─────────────────────── */
  function indexLayouts() {
    seatBy = {}; homeOf = {};
    FLOORS.forEach(function (f) {
      var L = S.layouts[f];
      if (!L) return;
      seatBy[f] = {};
      (L.seats || []).forEach(function (s) { seatBy[f][s.id] = s; });
    });
    FLOORS.forEach(function (f) {
      if (f === 'building') return;
      (S.layouts[f].seats || []).forEach(function (s) {
        if (s.owner && !homeOf[s.owner]) homeOf[s.owner] = { floor: f, seatId: s.id };
      });
    });
  }
  function seatOf(floorId, seatId) {
    return (seatBy[floorId] && seatBy[floorId][seatId]) || null;
  }

  /**
   * 실제 데이터(멤버 상태) → 목표 상태·층·좌석.
   * meeting 은 3F 대회의실, rest 는 각 층 라운지, working 은 자기 층 전용석.
   */
  function allocate(members) {
    var out = Object.create(null);
    var taken = Object.create(null);
    var homeClaims = Object.create(null);
    var order = ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'];
    function rank(m) { var i = order.indexOf(m.id); return i < 0 ? 99 : i; }
    function take(floorId, seat) {
      (taken[floorId] = taken[floorId] || Object.create(null))[seat.id] = true;
      return seat;
    }
    function freeSeats(floorId, kind) {
      var L = S.layouts[floorId];
      if (!L) return [];
      var used = taken[floorId] || {};
      return (L.seats || []).filter(function (s) {
        /* 산책 예약석은 비워 둔다 — 배치(allocate)와 산책이 같은 좌석을 동시에 노리지 않게. */
        return s.kind === kind && !used[s.id] && !s.owner && !ROAM.reserved[s.id] && !(S.overviewTrip&&!S.overviewTrip.returning&&S.overviewTrip.target.floor===floorId&&S.overviewTrip.target.seatId===s.id);
      });
    }
    var list = (members || []).slice().sort(function (a, b) {
      var d = rank(a) - rank(b);
      return d !== 0 ? d : String(a.id).localeCompare(String(b.id));
    });

    // 1) 전용석 확보
    list.forEach(function (m) {
      var home = homeOf[m.id];
      var seat = home && seatOf(home.floor, home.seatId);
      if (seat && (!seat.owner || seat.owner === m.id) && !(taken[home.floor] && taken[home.floor][seat.id])) {
        take(home.floor, seat);
        homeClaims[m.id] = home;
      }
    });
    // 2) 회의 참석자 → 3F 대회의실
    list.filter(function (m) { var ev=evidenceOf(m);return m.status === 'meeting'||!!(ev&&ev.verified&&ev.state==='meeting'); }).forEach(function (m) {
      var seat = freeSeats('3f', 'meeting')[0];
      if (!seat) { out[m.id] = { floor: '3f', seatId: null, state: 'meeting' }; return; }
      take('3f', seat);
      out[m.id] = { floor: '3f', seatId: seat.id, state: 'meeting' };
    });
    // 3) 휴식 → 자기 층 라운지
    list.filter(function (m) { return !out[m.id]&&!S.gameIntents[m.id]&&(m.status === 'idle' || m.status === 'away'); }).forEach(function (m) {
      var home = homeOf[m.id];
      var ev=evidenceOf(m);if(ev&&ev.verified&&ev.state!=='meeting')return;
      var tries = home ? [home.floor] : [];
      ['3f', '2f', '1f'].forEach(function (f) { if (tries.indexOf(f) < 0) tries.push(f); });
      for (var i = 0; i < tries.length; i++) {
        var seat = freeSeats(tries[i], 'rest')[0];
        if (seat) { take(tries[i], seat); out[m.id] = { floor: tries[i], seatId: seat.id, state: 'rest' }; return; }
      }
      if (homeClaims[m.id]) out[m.id] = { floor: home.floor, seatId: home.seatId, state: 'idle' };
    });
    // 3-b) 1F 온라인 대기 인원 → 리셉션 대기
    list.filter(function (m) { return !out[m.id]&&!S.gameIntents[m.id]&&m.status === 'online'; }).forEach(function (m) {
      var home = homeOf[m.id];
      if (!home || home.floor !== '1f') return;var ev=evidenceOf(m);if(ev&&ev.verified)return;
      var seat = freeSeats('1f', 'reception')[0];
      if (!seat) return;
      take('1f', seat);
      out[m.id] = { floor: '1f', seatId: seat.id, state: 'idle' };
    });
    // 4) 나머지 → 전용석에서 업무 / 오프라인
    list.forEach(function (m) {
      if (out[m.id]) return;
      var home = homeOf[m.id];
      var ev=evidenceOf(m),activity=Game.activity(m,S.gameIntents[m.id],!!(ev&&ev.verified)),state=activity==='work'?'working':activity==='assigned'?'idle':chipStateOf(m);
      out[m.id] = homeClaims[m.id]
        ? { floor: home.floor, seatId: home.seatId, state: state }
        : { floor: '2f', seatId: null, state: state };
    });
    return out;
  }

  /* ─────────────────────── 경로 탐색 ─────────────────────── */
  function aspectOf(floorId) {
    var L = S.layouts[floorId];
    return L ? L.imageSize.w / L.imageSize.h : 1.8;
  }
  function nodeMap(L) {
    var map = {};
    ((L.waypoints && L.waypoints.nodes) || []).forEach(function (n) { map[n.id] = n; });
    return map;
  }
  function dist(a, b, ar) {
    var dx = (a.x - b.x) * ar, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function nearestNode(L, pos) {
    var nodes = (L.waypoints && L.waypoints.nodes) || [];
    var best = null, bd = Infinity, ar = L.imageSize.w / L.imageSize.h;
    nodes.forEach(function (n) {
      var d = dist(n, pos, ar);
      if (d < bd) { bd = d; best = n; }
    });
    return best;
  }
  function shortestPath(L, fromPos, toNodeId) {
    var nodes = nodeMap(L);
    var ar = L.imageSize.w / L.imageSize.h;
    var start = nearestNode(L, fromPos);
    if (!start) return null;
    var adj = {};
    ((L.waypoints && L.waypoints.edges) || []).forEach(function (e) {
      if (!nodes[e[0]] || !nodes[e[1]]) return;
      (adj[e[0]] = adj[e[0]] || []).push(e[1]);
      (adj[e[1]] = adj[e[1]] || []).push(e[0]);
    });
    if (!nodes[toNodeId]) return null;
    var target = toNodeId;
    var best = {}, prev = {}, done = {};
    Object.keys(nodes).forEach(function (id) { best[id] = Infinity; });
    best[start.id] = 0;
    for (;;) {
      var cur = null, cd = Infinity;
      Object.keys(best).forEach(function (id) {
        if (!done[id] && best[id] < cd) { cd = best[id]; cur = id; }
      });
      if (cur === null || cur === target) break;
      done[cur] = true;
      (adj[cur] || []).forEach(function (nb) {
        var nd = cd + dist(nodes[cur], nodes[nb], ar);
        if (nd < best[nb]) { best[nb] = nd; prev[nb] = cur; }
      });
    }
    if (best[target] === Infinity) return null;
    var ids = [], c = target;
    while (c && c !== start.id) { ids.unshift(c); c = prev[c]; }
    ids.unshift(start.id);
    return ids.map(function (id) { return { x: nodes[id].x, y: nodes[id].y, id: id }; });
  }

  /* ─────────────────────── 액터 ─────────────────────── */
  function actorNode(id) {
    var a = A.get(id);
    if (a) return a;
    var node = document.createElement('button');
    node.type = 'button';
    node.className = 'hq-actor';
    node.dataset.id = id;
    var bubble = el('span', 'hq-actor__bubble', node);
    bubble.hidden = true;
    var icon = el('i', '', bubble);
    var btext = el('b', '', bubble);
    var shadow = el('span', 'hq-actor__shadow', node);
    var flip = el('span', 'hq-actor__flip', node);
    var bob = el('span', 'hq-actor__bob', flip);
    var img = el('img', 'hq-actor__img', bob);
    img.alt = ''; img.draggable = false; img.decoding = 'async';
    var fallback=el('span','hq-actor__fallback',node);fallback.textContent=String(id).slice(0,2).toUpperCase();fallback.hidden=!!AGENTS[id];
    if(AGENTS[id])bindBodySprite(img,node,fallback,id);
    var tag = el('span', 'hq-actor__tag', node);
    var tb = el('b', '', tag);
    var ti = el('i', '', tag);
    var chip = el('span', 'hq-actor__chip', node);
    var cdot = el('i', 'hq-actor__chipdot', chip);
    var ctext = el('b', '', chip);
    var pulse = el('span', 'hq-actor__pulse', node);
    pulse.hidden = true;

    a = {
      id: id, node: node, img: img, bubble: bubble, bIcon: icon, bText: btext,
      tag: tb, role: ti, shadow: shadow, pulse: pulse,
      chip: chip, chipDot: cdot, chipText: ctext,
      pos: null,
      cur: { floor: null, seatId: null, state: 'idle' },
      desired: null, target: null,
      queue: [], path: null, curPose: '', seated: false,
      walkFlip: false, pulseTimer: 0,
      trans: null, blinkNext: 0, blinkBack: 0,
      evidence: 'decoration', evidenceState: ''
    };
    node.addEventListener('click', function (ev) {
      ev.stopPropagation();
      select(id);
    });
    D.actors.appendChild(node);
    A.set(id, a);
    return a;
  }

  /** 가림 레이어 앞/뒤로 액터를 옮긴다(DOM 노드는 그대로라 애니메이션이 끊기지 않는다). */
  function slideLayer(a, front) {
    if (!a || !D.actorsFront) return;
    var want = front ? D.actorsFront : D.actors;
    if (a.node.parentNode !== want) want.appendChild(a.node);
  }

  function nowMs() {
    try { return window.performance && performance.now ? performance.now() : Date.now(); } catch (e) { return Date.now(); }
  }
  var spriteCache=new Map();
  var spriteFailures=new Set();
  function bindBodySprite(img,node,fallback,id){
    img._bodyIdle=bodyIdle(id);
    img.addEventListener('error',function(){var idle=img._bodyIdle;if(idle&&img._wanted!==idle&&!spriteFailures.has(idle)){stableSprite(img,idle);return;}node.classList.add('sprite-error');img.hidden=true;fallback.hidden=false;});
    img.addEventListener('load',function(){node.classList.remove('sprite-error');img.hidden=false;fallback.hidden=true;});
  }
  function stableSprite(img,url){if(!img||!url)return;if(spriteFailures.has(url)){if(img._bodyIdle&&url!==img._bodyIdle&&!spriteFailures.has(img._bodyIdle))url=img._bodyIdle;else return;}var current=img.getAttribute('src');if(current===url){img._wanted=url;return;}img._wanted=url;var entry=spriteCache.get(url);if(entry&&entry.ready){img.src=url;return;}if(!entry){var preload=new Image();entry={ready:false,image:preload,waiting:new Set()};spriteCache.set(url,entry);preload.onload=function(){var done=function(){entry.ready=true;entry.waiting.forEach(function(node){if(node._wanted===url&&node.getAttribute('src')!==url)node.src=url;});entry.waiting.clear();};if(preload.decode)preload.decode().then(done,done);else done();};preload.onerror=function(){spriteFailures.add(url);entry.waiting.forEach(function(node){if(node._wanted===url&&!node.getAttribute('src'))node.dispatchEvent(new Event('error'));});entry.waiting.clear();spriteCache.delete(url);};preload.src=url;}entry.waiting.add(img);}
  function setPose(a, pose) {
    if (a.curPose === pose) return;
    a.curPose = pose;
    a.poseStart = nowMs();
    a.frame = 0;
    a.blinkBack = 0;
    a.plush = (PLUSH.on && window.HQPlushOffice) ? window.HQPlushOffice.resolve(a.id, pose) : null;
    /* 카탈로그의 포즈별 상단 여백 — 이름표가 아트 여백만큼 떠 보이지 않게 머리 높이로 내린다 */
    if (a.node) {
      var tp = (a.plush && window.HQPlushOffice && window.HQPlushOffice.contentTop)
        ? window.HQPlushOffice.contentTop(a.id, a.plush.key) : 0;
      a.node.style.setProperty('--tpad', String(tp || 0));
    }
    if (AGENTS[a.id]) {
      stableSprite(a.img,spriteUrl(a.id,pose));
      a.img.hidden = false;
      a.node.classList.remove('is-fallback');
    } else {
      a.img.hidden = true;
      a.node.classList.add('is-fallback');
    }
  }
  /** 프레임 시퀀스가 있는 포즈만 시간에 따라 그림을 바꿉니다(저모션·끔에서는 1프레임 고정) */
  function refreshPoseFrame(a, force) {
    if (!a.plush || !a.plush.seq || a.plush.seq.length < 2 || !window.HQPlushOffice) return;
    var idx = window.HQPlushOffice.frameIndex(a.plush, nowMs() - (a.poseStart || 0));
    if (idx === a.frame && !force) return;
    a.frame = idx;
    if (a.img && !a.img.hidden) stableSprite(a.img,a.plush.seq[idx]);
  }
  /** 착석·기상 전환 재생 — transition/sit-down → 착석 자세, transition/stand-up → idle/front.
   *  저모션/모션 끔에서는 전환 프레임을 건너뛰고 다음 자세로 곧장 넘긴다. */
  function playTransition(a, key, nextPose, ms) {
    var full = !window.HQPlushOffice || window.HQPlushOffice.motionLevel() === 'full';
    var r = (PLUSH.on && window.HQPlushOffice) ? window.HQPlushOffice.resolve(a.id, key) : null;
    if (!full || !r) { if (nextPose) setPose(a, nextPose); return; }
    a.trans = { next: nextPose, left: ms || window.HQPlushOffice.transitionMs(r, TRANSITION_MS) };
    setPose(a, key);
  }
  /** idle 깜빡임 — 8~12초 간격으로 idle/blink 1프레임을 120ms 보여 준다(서 있는 idle 에서만) */
  function maybeBlink(a) {
    if (!PLUSH.on || !window.HQPlushOffice) return;
    var now = nowMs();
    if (a.blinkBack) {
      if (now < a.blinkBack) return;
      a.blinkBack = 0;
      if (a.img && !a.img.hidden) stableSprite(a.img,(a.plush&&a.plush.seq)?a.plush.seq[a.frame||0]:a.img.getAttribute('src'));
      return;
    }
    if (window.HQPlushOffice.motionLevel() !== 'full') { a.blinkNext = 0; return; }
    if ((a.curPose !== 'idle/stand-front-01' && a.curPose !== 'idle/front') || (a.queue && a.queue.length) || a.trans) { a.blinkNext = 0; return; }
    if (!a.blinkNext) { a.blinkNext = now + 8000 + Math.random() * 4000; return; }
    if (now < a.blinkNext) return;
    a.blinkNext = now + 8000 + Math.random() * 4000;
    var sp = window.HQPlushOffice.sprite(a.id, 'idle/blink', 0);
    if (sp && sp.url && a.img && !a.img.hidden) {
      stableSprite(a.img,sp.url);
      a.blinkBack = now + 120;
    }
  }
  /** 실제 업무 이벤트(verified) 판정 — js/hq-evidence-v31.js 가 단일 출처. */
  function evidenceOf(m) {
    if(!m||m.scenePlaceholder)return null;
    var H = window.HQEvidence;
    if (!H || typeof H.classify !== 'function') return null;
    try { return H.classify(m, S.events || [], Date.now(), EVIDENCE_MAX_AGE); } catch (e) { return null; }
  }
  /** 좌석별 착석 접점 — 그림 크기(레이아웃 height)와 좌판 높이(seatedDy)를 함께 적용한다.
   *  레이아웃의 seatedDy 는 "위로 올리는 양"을 음수로 적는다(스툴처럼 좌판이 바닥에서 떨어진 가구). */
  function applySeatContact(node, seat) {
    if (!node) return;
    var dy = (seat && seat.seatedDy) ? -seat.seatedDy : 0;
    node.style.setProperty('--sdy', String(dy || 0));
  }
  /** L2 깊이 — 앉아 있으면 소속 가구의 back/front 사이, 이동 중이면 지금 groundY */
  function actorZ(a, y) {
    if (!PLUSH.on || !window.HQPlushOffice) return '';
    if (a.seated && a.cur && a.cur.seatId && S.layouts[a.cur.floor]) {
      var z = window.HQPlushOffice.seatZ(S.layouts[a.cur.floor], a.cur.seatId);
      if (z != null) return z;
    }
    return window.HQPlushOffice.zFor(y, 5);
  }
  function setPos(a,x,y){
    a.pos={x:x,y:y};var art=S.floor==='building'&&window.HQOfficeArt&&HQOfficeArt.views[S.artView],p=art?HQOfficeArt.screen(S.artView,a.pos):{x:x,y:y,visible:true};
    a.node.style.left=pct(p.x);a.node.style.top=pct(p.y);a.screenPos=p;if(art)a.node.classList.toggle('is-away',!p.visible);
    if(art)a.node.style.zIndex='12';else if (PLUSH.on) a.node.style.zIndex = String(actorZ(a, y));
  }
  function setFlip(a, flip) {
    if (a.walkFlip === flip) return;
    a.walkFlip = flip;
    a.node.classList.toggle('is-flip', flip);
  }
  function stateName(d) {
    return d.state === 'meeting' ? 'walk_to_meeting' : d.state === 'rest' ? 'walk_to_rest' : 'walk_to_seat';
  }

  /** 목표 상태 계획: (서기) → 걷기 → 앉기 */
  function plan(a, d) {
    var seat = d.seatId ? seatOf(d.floor, d.seatId) : null;
    a.target = d;
    delete a.node.dataset.seatWaiting;
    a.queue = [];
    a.path = null;
    a.trafficRecovery=null;delete a.node.dataset.traffic;
    a.node.classList.remove('is-walking');
    if (a.seated && a.cur.floor === d.floor && a.cur.seatId === d.seatId && seat) {
      a.cur.state = d.state;
      a.node.dataset.state = d.state;
      a.node.dataset.seatState = d.state;
      setPose(a, seatPose(a.id, seat, poseState(a, d.state)));
      return;
    }
    if (a.cur.floor !== d.floor) {
      var L0 = S.layouts[d.floor];
      /* 포털 진입점: 레이아웃이 정한 엘리베이터/현관(entry)을 우선한다 */
      var entry = (L0 && L0.entry) ? L0.entry : (nearestNode(L0, { x: 0.12, y: 0.62 }) || { x: 0.12, y: 0.62 });
      setPos(a, entry.x, entry.y);
      a.cur = { floor: d.floor, seatId: null, state: 'idle' };
      a.seated = false;
      a.path = null;
      a.node.classList.add('is-enter');
      setTimeout(function () { a.node.classList.remove('is-enter'); }, 600);
    }
    a.node.classList.toggle('is-away', d.floor !== S.floor && S.floor !== 'building');
    if (!seat) {
      if (a.seated) {
        a.queue.push({ type: 'transition', key: 'transition/stand-up-01', next: 'idle/stand-front-01', ms: TRANSITION_MS });
      }
      a.queue.push({ type: 'settle', state: d.state });
      return;
    }
    if (a.seated) {
      /* 일어나기: stand-up 4프레임 → 서서 잠시 → 걷기 (앉은 채 이동하는 순간이동 제거) */
      a.queue.push({ type: 'transition', key: 'transition/stand-up-01', next: 'idle/stand-front-01', ms: TRANSITION_MS });
      a.queue.push({ type: 'pause', ms: STAND_MS, pose: 'idle/stand-front-01' });
      a.cur.state = 'stand_up';
    } else {
      a.cur.state = stateName(d);
    }
    a.queue.push({ type: 'walk', seat: seat });
    a.queue.push({ type: 'sit', seat: seat, state: d.state === 'offline' ? 'offline' : d.state });
  }

  function reconcile(a) {
    var d = a.desired;
    if (!d) return;
    if (a.node.dataset.routeBlocked === 'true' && a.target && a.target.floor === d.floor && a.target.seatId === d.seatId && a.target.state === d.state) return;
    delete a.node.dataset.routeBlocked;
    var busy = a.queue.length > 0;
    if (busy && a.target &&
        a.target.floor === d.floor && a.target.seatId === d.seatId && a.target.state === d.state) return;
    if (!busy && a.cur.floor === d.floor && a.cur.seatId === d.seatId && a.cur.state === d.state) return;
    plan(a, d);
  }

  function stepActor(a, dt) {
    var q = a.queue;
    if (!q.length) return;
    var job = q[0];

    if (job.type === 'settle') {
      a.cur = { floor: a.target.floor, seatId: null, state: a.target.state };
      a.seated = false;
      delete a.node.dataset.seatState;
      /* 서서 하는 발표(보고)만 work/present — 그 밖에는 서 있는 idle */
      setPose(a, a.target.state === 'reporting' || a.target.state === 'present'
        ? 'working/present-01' : 'idle/stand-front-01');
      q.shift();
      return;
    }

    if (job.type === 'transition') {
      if (!job.started) {
        job.started = true;
        playTransition(a, job.key, job.next, job.ms);
      }
      if (!a.trans) { q.shift(); a.path = null; }
      return;
    }

    if (job.type === 'pause') {
      job.left = (job.left == null ? job.ms : job.left) - dt * 1000;
      if (job.pose) setPose(a, job.pose);
      if (job.left <= 0) { q.shift(); a.path = null; a.seated = false; a.cur.seatId = null; delete a.node.dataset.seatState; }
      return;
    }

    if (job.type === 'walk') {
      var seat = job.seat;
      var L = S.layouts[a.cur.floor];
      if (!a.path) {
        var pts = seat.walkNode && nodeMap(L)[seat.walkNode]
          ? shortestPath(L, a.pos, seat.walkNode) : null;
        if (!pts) {
          a.queue = [];
          a.path = null;
          a.seated = false;
          a.cur = { floor: a.cur.floor, seatId: null, state: 'idle' };
          a.node.classList.remove('is-walking');
          a.node.dataset.routeBlocked = 'true';
          setPose(a, 'idle/stand-front-01');
          return;
        }
        delete a.node.dataset.routeBlocked;
        a.walkGuard = null;
        var arr=HQOfficeNav.repair(a.pos,pts.concat([{x:seat.groundX,y:seat.groundY}]),L.obstacles,L.imageSize.w/L.imageSize.h);
        if(!arr){a.queue=[];a.path=null;a.seated=false;a.cur={floor:a.cur.floor,seatId:null,state:'idle'};a.node.classList.remove('is-walking');a.node.dataset.routeBlocked='true';setPose(a,'idle/stand-front-01');return;}
        a.path=arr;
        a.cur.state = stateName(a.target || { state: 'working' });
      }
      var ar = aspectOf(a.cur.floor);
      var step = WALK_SPEED * dt;
      while (step > 0 && a.path.length) {
        var nxt = a.path[0];
        var dx = (nxt.x - a.pos.x) * ar, dy = nxt.y - a.pos.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1e-6) { a.path.shift(); continue; }
        var k=Math.min(1,step/d),candidate={x:a.pos.x+dx/ar*k,y:a.pos.y+dy*k};
        var traffic=upperTraffic(a,a.pos,candidate,a.cur.floor,'legacy',a.path,nowMs());
        if(traffic!==null){if(traffic)a.path=traffic;a.node.classList.remove('is-walking');setPose(a,'idle/stand-front-01');return;}
        if (d <= step) { setPos(a, nxt.x, nxt.y); a.path.shift(); step -= d; }
        else {
          var k = step / d;
          setPos(a, a.pos.x + (dx / ar) * k, a.pos.y + dy * k);
          step = 0;
        }
      }
      var look = a.path.length ? a.path[0] : null;
      if (look) {
        /* 4방향 걷기 — 실제로 걷는 방향 벡터로 프레임을 고른다.
           가까운 웨이포인트 하나 때문에 방향이 튀지 않게, 남은 점이 매우 가까우면 다음 점을 본다. */
        var mx = look.x - a.pos.x, my = look.y - a.pos.y;
        if (a.path.length > 1 && (Math.abs(mx) * ar + Math.abs(my)) < 0.012) {
          mx = a.path[1].x - a.pos.x; my = a.path[1].y - a.pos.y;
        }
        setFlip(a, false);
        setPose(a, window.HQAutoRoam
          ? window.HQAutoRoam.walkPose(mx, my, ar)
          : (Math.abs(my) > Math.abs(mx) * 0.85 ? (my > 0 ? 'walk/walk-front-01' : 'walk/walk-back-01') : (mx < 0 ? 'walk/walk-left-01' : 'walk/walk-right-01')));
        a.node.classList.add('is-walking');
      }
      /* 진행이 막혔는지 감시 — 제자리 걷기(헛걸음)를 2.5초 안에 잡아 경로를 다시 잡거나 멈춘다. */
      var guard = a.walkGuard || (a.walkGuard = { x: a.pos.x, y: a.pos.y, t: nowMs(), retried: false, tries: 0 });
      if (Math.abs(a.pos.x - guard.x) > 1e-4 || Math.abs(a.pos.y - guard.y) > 1e-4) {
        guard.x = a.pos.x; guard.y = a.pos.y; guard.t = nowMs(); guard.retried = false;
      } else if (nowMs() - guard.t > 2500) {
        guard.t = nowMs();
        guard.tries = (guard.tries || 0) + 1;
        if (!guard.retried) {
          guard.retried = true;
          a.path = null;                       // 경로를 다시 계산해 본다
          return;
        } else {
          a.queue = [];
          a.path = null;
          a.walkGuard = null;
          a.seated = false;
          a.cur = { floor: a.cur.floor, seatId: null, state: 'idle' };
          a.node.classList.remove('is-walking');
          setPose(a, 'idle/stand-front-01');
          if (guard.tries >= 3) a.node.dataset.routeBlocked = 'true';
          return;
        }
      }
      if (!a.path.length) {
        a.node.classList.remove('is-walking');
        q.shift();
        if (q.length && q[0].type === 'sit') {
          q[0].from = { x: a.pos.x, y: a.pos.y };
          q[0].left = SIT_MS;
        }
      }
      return;
    }

    if (job.type === 'sit') {
      var st = job.seat;
      var occupied = false;
      A.forEach(function (other) {
        if (other !== a && other.seated && other.cur.floor === a.target.floor && other.cur.seatId === st.id) occupied = true;
      });
      if (occupied) {
        a.node.dataset.seatWaiting = 'true';
        setPose(a, 'idle/stand-front-01');
        /* 다른 사람이 비우지 않으면 영원히 서 있을 수 없다 — 3초 뒤 포기하고 다음 계획을 기다린다. */
        job.wait = (job.wait || 0) + dt * 1000;
        if (job.wait > 3000) {
          a.queue.shift();
          a.node.classList.remove('is-walking');
          a.seated = false;
          a.cur = { floor: a.target.floor, seatId: null, state: 'idle' };
          delete a.node.dataset.seatWaiting;
        }
        return;
      }
      delete a.node.dataset.seatWaiting;
      if (!job.started) {
        job.started = true;
        /* 착석: sit-down 4프레임(@7fps) 재생 뒤 앉은 자세로 — 위치 트윈과 같은 시간에 돈다 */
        playTransition(a, 'transition/sit-down-01', seatPose(a.id, st, poseState(a, job.state)),
          Math.max(TRANSITION_MS, SIT_MS));
      }
      job.left = (job.left == null ? SIT_MS : job.left) - dt * 1000;
      var t = clamp(1 - job.left / SIT_MS, 0, 1);
      var e = easeInOut(t);
      var f = job.from || a.pos;
      setPos(a, f.x + (st.anchorX - f.x) * e, f.y + (st.anchorY - f.y) * e);
      if (!a.trans) setPose(a, seatPose(a.id, st, poseState(a, job.state)));
      a.node.dataset.seatState = job.state;
      if (job.left <= 0) {
        setPos(a, st.anchorX, st.anchorY);
        a.cur = { floor: a.target.floor, seatId: st.id, state: job.state };
        a.seated = true;
        if (PLUSH.on) a.node.style.zIndex = String(actorZ(a, st.anchorY));
        a.node.dataset.state = job.state;
        /* 착석 즉시 좌석별 이름표 위치를 적용한다(폴링을 기다리지 않는다) */
        if (st.height) a.node.style.setProperty('--h', st.height);
        applySeatContact(a.node, st);
        a.node.style.setProperty('--ldx', (st.tagDx || 0) + '%');
        a.node.style.setProperty('--ldy', String((st.tagDy || 0) + (a.extraLdy || 0)));
        a.node.dataset.seatKind = st.kind || '';
        a.node.dataset.seat = a.cur.floor + ':' + st.id;
        slideLayer(a, st.front);
        a.tag.textContent = st.kind === 'meeting' ? shortName(a.member) : ((a.member && a.member.name) || a.id);
        a.node.classList.toggle('is-away', a.cur.floor !== S.floor && S.floor !== 'building');
        q.shift();
        if (!q.length) renderDetail();
      }
      return;
    }
  }

  /* ──────────────── 계정 캐릭터 자율 산책 ──────────────── */
  function roamCandidates() {
    var occ = {};
    A.forEach(function (a) {
      if (a.cur && a.cur.seatId && a.cur.floor === S.floor) occ[a.cur.seatId] = a.id;
      if (a.target && a.target.seatId && a.target.floor === S.floor) occ[a.target.seatId] = a.id;
    });
    var agents = [];
    A.forEach(function (a) {
      if (!a.member || a.cur.floor !== S.floor) return;
      agents.push({
        id: a.id, status: a.member.status, seated: a.seated,
        queue: a.queue ? a.queue.length : 0, trans: !!a.trans, roam: !!a.roam,
        seatKind: a.node.dataset.seatKind || '', evidence: a.evidence,
        seatId: a.cur.seatId
      });
    });
    return { agents: agents, occupied: occ };
  }

  function roamCount() {
    var n = 0;
    A.forEach(function (a) { if (a.roam) n++; });
    return n;
  }

  function maybeAutoRoam(now) {
    if (!PLUSH.on || !window.HQAutoRoam) return;
    if (S.floor === 'building' || S.placeDirect) return;
    if (!window.HQPlushOffice || window.HQPlushOffice.motionLevel() !== 'full') return;
    /* 첫 화면은 각자 제자리에 앉은 모습으로 시작한다 — 5초 뒤부터 산책이 시작된다. */
    if (!ROAM.next) { ROAM.next = now + 5000; return; }
    if (now < ROAM.next) return;
    var snap = roamCandidates();
    var L = S.layouts[S.floor];
    var pick = window.HQAutoRoam.pick({
      agents: snap.agents, seats: (L && L.seats) || [],
      occupied: snap.occupied, reserved: ROAM.reserved,
      roaming: roamCount(), rand: Math.random
    });
    var delay = window.HQAutoRoam.nextDelay(Math.random());
    if (!pick) { ROAM.next = now + Math.min(delay, 6000); return; }
    var a = A.get(pick.agentId);
    var seat = a ? seatOf(S.floor, pick.seatId) : null;
    if (!a || !seat) { ROAM.next = now + 5000; return; }
    ROAM.reserved[pick.seatId] = a.id;
    a.roam = { floor: S.floor, seatId: pick.seatId, phase: 'to', label: pick.label, until: now + 22000 };
    a.node.dataset.roam = 'walk';
    a.node.classList.add('is-roaming');
    plan(a, { floor: S.floor, seatId: pick.seatId, state: 'rest' });
    ROAM.next = now + delay;
  }

  function endRoam(a, cancel) {
    if (!a || !a.roam) return;
    delete ROAM.reserved[a.roam.seatId];
    a.roam = null;
    delete a.node.dataset.roam;
    a.node.classList.remove('is-roaming');
    if (cancel) return;
    if (a.homeDesired) plan(a, a.homeDesired);
  }

  function tickRoam(now) {
    A.forEach(function (a) {
      var r = a.roam;
      if (!r) return;
      var settled = a.seated && a.cur.seatId === r.seatId && (!a.queue || !a.queue.length) && !a.trans;
      if (r.phase === 'to') {
        if (settled) {
          r.phase = 'there';
          r.until = now + window.HQAutoRoam.dwell(Math.random());
          a.node.dataset.roam = 'here';
        } else if (now > r.until) {
          endRoam(a, true);          // 길을 찾지 못했다 — 산책 취소, 다음 동기화에서 데스크로
        }
        return;
      }
      if (settled && now >= r.until) endRoam(a, false);
    });
  }

  function resetRoam() {
    ROAM.reserved = {};
    ROAM.next = 0;
    A.forEach(function (a) {
      a.roam = null;
      delete a.node.dataset.roam;
      a.node.classList.remove('is-roaming');
    });
  }

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) { lastTs = ts; return; }
    var dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (!dt) return;
    A.forEach(function (a) {
      if (a.queue.length) stepActor(a, dt);
      if (a.trans) {
        a.trans.left -= dt * 1000;
        if (a.trans.left <= 0) {
          var nx = a.trans.next;
          a.trans = null;
          if (nx) setPose(a, nx);
        }
      }
      if (!a.node.classList.contains('is-away')&&a.plush&&a.plush.seq&&a.plush.seq.length>1&&HQOfficeRuntime.frameDue(a.lastPaint,ts,80)){a.lastPaint=ts;refreshPoseFrame(a);}
      /* Avoid whole-sprite blinking. Natural walking/pose animation remains. */
      if (a.pulseTimer > 0) {
        a.pulseTimer -= dt * 1000;
        if (a.pulseTimer <= 0) a.pulse.hidden = true;
      }
    });
    var now=nowMs();reconcileLift(now);stepTeamRoles(dt);
    if(S.floor==='building')stepOverview(dt,now);
    if(HQOfficeRuntime.frameDue(S.liftHudTick,now,500)){S.liftHudTick=now;var liftSig=liftQueue.holder+'|'+liftQueue.queue.size;if(S.liftHudSig!==liftSig){S.liftHudSig=liftSig;updateGameHud();}}
    tickSharedVisit(now);tickGameRest(now);tickWorkflow(now,false);gameLeisure(now);gameSpacing(now);followStaff(now,false);
    // One shared visit scheduler instead of independent same-floor roaming.
    tickRoam(now);
    // Independent assistants respond to accepted instructions and assigned work only.
    if(S.floor==='building'&&now-S.chipTick>=1000){S.chipTick=now;scheduleChips();}
    if(now-S.modelEvidenceTick>=5000){S.modelEvidenceTick=now;var next=Game.workIndex(S.tasks,S.roleMessages,Date.now(),HQTeamRoles.instructions,S.roleLive);if(JSON.stringify(next)!==JSON.stringify(S.gameIntents))syncActors();else refreshRoles();updateGameHud();S.gameSpacingTick=0;}
  }

  /* ─────────────────────── 상태 → DOM (diff) ─────────────────────── */
  var STATUS_LABEL = {
    online: '온라인', busy: '업무 중', approval: '승인 대기', meeting: '회의 중',
    idle: '휴식 중', waiting: '합류 대기', away: '자리 비움', offline: '업무 대기'
  };
  var STATUS_ICON = {
    online: '🟢', busy: '💻', approval: '⁉️', meeting: '🗣️',
    idle: '☕', waiting: '🌙', away: '🚶', offline: '⏸️'
  };

  function syncActors() {
    S.gameIntents=Game.workIndex(S.tasks,S.roleMessages,Date.now(),HQTeamRoles.instructions,S.roleLive);
    var trip=S.overviewTrip;
    if(trip){var member=S.members.find(function(m){return m.id===trip.id;});if(!visitEligible(member)){S.overviewTrip=null;S.overviewNext=nowMs()+8000;trip=null;tourNotice('방문 종료 · 업무 자리 복귀');}}
    var alloc=allocate(S.members);
    var building = S.floor === 'building';
    var present = {};
    var poolUsed = { meeting: 0, rest: 0 };

    S.members.forEach(function (m) {
      var a = actorNode(m.id);
      a.member = m;
      var d = alloc[m.id] || { floor: '2f', seatId: null, state: 'idle' };
      present[m.id] = true;
      /* 검증된 업무 이벤트(HQEvidence.classify) — 있으면 자세·칩에 반영하고, 없으면 장식(화면 상태)으로 남긴다 */
      var ev = evidenceOf(m);
      a.evidence = ev && ev.verified ? 'verified' : 'decoration';
      a.evidenceState = (ev && ev.verified) ? ev.state : '';
      a.node.dataset.evidence = a.evidence;
      a.node.dataset.evidenceState = a.evidenceState;
      /* ── 자율 산책 상태 유지/해제 ──
         실제 업무·회의·승인, 모션 끔/저모션, 오프라인이 되면 산책을 즉시 끝내고 제자리로 돌린다. */
      a.homeDesired = d;
      var activeVisit=trip&&trip.id===m.id;
      if(activeVisit){a.node.dataset.tour='preview';d=trip.returning?a.homeDesired:trip.target;}else delete a.node.dataset.tour;
      var roamOff = !PLUSH.on || !window.HQPlushOffice || window.HQPlushOffice.motionLevel() !== 'full' ||
        m.status === 'busy' || m.status === 'meeting' || m.status === 'approval' || m.status === 'reporting' || m.status === 'review' ||
        m.status === 'offline' || m.status === 'waiting' || a.evidence === 'verified';
      if(S.gameIntents[m.id])roamOff=true;
      if (a.roam && roamOff) endRoam(a, true);
      if (a.roam) {
        var rs = seatOf(a.roam.floor, a.roam.seatId);
        if (rs) d = { floor: a.roam.floor, seatId: rs.id, state: 'rest' };
        else endRoam(a, true);
      }

      if(building){
        a.node.style.setProperty('--ldx','0%');a.node.style.setProperty('--ldy','0');a.node.dataset.seatKind='';slideLayer(a,false);a.node.classList.remove('is-glide');a.node.dataset.building='1';a.node.style.setProperty('--h',overviewBodyHeight(S.artView));applySeatContact(a.node,null);syncOverviewActor(a,d);if(a.pos)setPos(a,a.pos.x,a.pos.y);
      } else {
        a.node.classList.remove('is-glide');
        a.node.dataset.building = '';
        var seat0 = d.seatId ? seatOf(d.floor, d.seatId) : null;
        if (!a.pos || S.placeDirect) {
          a.queue = []; a.path = null;
          if(activeVisit&&!trip.until&&seat0&&d.floor===S.floor){
            var entry0=S.layouts[d.floor].entry||{x:.12,y:.62};
            setPos(a,entry0.x,entry0.y);a.cur={floor:d.floor,seatId:null,state:'idle'};a.seated=false;setPose(a,'idle/stand-front-01');
          } else if (seat0) {
            setPos(a, seat0.anchorX, seat0.anchorY);
            a.cur = { floor: d.floor, seatId: seat0.id, state: d.state };
            a.seated = true;
            /* 층을 바꿔 바로 배치할 때도 좌석 z(가구 back 과 front 사이)를 다시 잡는다 —
               안 하면 이동 중 z(좌석 앞)가 남아 의자·소파를 덮거나 뒤로 숨는다. */
            if (PLUSH.on) a.node.style.zIndex = String(actorZ(a, seat0.anchorY));
            setPose(a, seatPose(m.id, seat0, poseState(a,d.state)));
          } else {
            var L0 = S.layouts[d.floor];
            var entry = nearestNode(L0, { x: 0.12, y: 0.62 });
            setPos(a, entry ? entry.x : 0.2, entry ? entry.y : 0.6);
            a.cur = { floor: d.floor, seatId: null, state: d.state };
            a.seated = false;
          }
        }
        a.desired = d;
        if (a.pos && (a.cur.floor !== d.floor || a.cur.seatId !== d.seatId || a.cur.state !== d.state)) {
          reconcile(a);
        } else if (a.pos) {
          reconcile(a);
        }
        a.node.classList.toggle('is-away', a.cur.floor !== S.floor);
        var seatNow = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
        var hh = seatNow ? seatNow.height
          : (a.target && a.target.seatId ? (seatOf(a.target.floor, a.target.seatId) || {}).height : 0.14);
        if (hh) a.node.style.setProperty('--h', hh);
        applySeatContact(a.node, seatNow);
        /* 좌석별 이름표 오프셋 — 대회의실처럼 좌석이 촘촘한 곳에서 겹침을 줄인다 */
        a.node.style.setProperty('--ldx', ((seatNow && seatNow.tagDx) || 0) + '%');
        a.node.style.setProperty('--ldy', String(((seatNow && seatNow.tagDy) || 0) + (a.extraLdy || 0)));
        a.node.dataset.seatKind = seatNow ? (seatNow.kind || '') : '';
        a.node.dataset.seat = (a.cur.floor || '') + ':' + (a.cur.seatId || '');
        slideLayer(a, !!(seatNow && seatNow.front));
        a.node.dataset.state = a.cur.state;
        /* 업무/비업무 구분을 DOM 에 남긴다 — 휴식·이동은 업무 통계에 넣지 않는다 */
        if (PLUSH.on && window.HQPlushOffice) {
          var moving = !!(a.queue && a.queue.length);
          var sceneState = window.HQPlushOffice.stateFromSeat(a.cur.state, moving);
          a.node.dataset.scene = sceneState;
          a.node.dataset.work = window.HQPlushOffice.isWork(sceneState) ? '1' : '0';
        }
      }

      var label = m.scenePlaceholder?'상태 미확인':STATUS_LABEL[m.status] || '—';
      var icon = STATUS_ICON[m.status] || '';
      a.node.dataset.status = m.status || 'offline';a.node.dataset.placeholder=m.scenePlaceholder?'1':'0';
      var seatKindNow = a.cur.seatId ? (seatOf(a.cur.floor, a.cur.seatId) || {}).kind : '';
      a.tag.textContent = seatKindNow === 'meeting' ? shortName(m) : (m.name || m.id);
      a.role.textContent = String(m.role || '').split('·')[0].trim();
      a.node.setAttribute('aria-label', (m.name || m.id) + ' · ' + label +
        (m.task ? ' · ' + m.task : '') + ' — 선택');
      a.node.title = (m.name || m.id) + ' · ' + label + '\n' + (m.task || '진행 중인 업무 없음');
      var showBubble = S.selected === m.id && !isMobile() && m.status !== 'offline' && !building;
      a.bubble.hidden = !showBubble;
      if (showBubble) {
        a.bIcon.textContent = icon;
        var txt = String(m.task || label);
        a.bText.textContent = txt.length > 36 ? txt.slice(0, 35) + '…' : txt;
      }
      a.node.classList.toggle('is-selected', S.selected === m.id);

      /* ── 상태 칩: 지금 하는 일 한 줄 + 상태 색 점 ── */
      var cs = chipStateOf(m);
      var ct = chipTextOf(m);
      if(S.gameIntents[m.id]==='assigned'&&a.evidence!=='verified'){cs='idle';ct='지시 접수 · 실행 미확인';}
      if (activeVisit) {cs='rest';ct=(trip.returning?'복귀 중':trip.until?'☕ 방문 휴식':'🚶 방문 이동')+' · 화면 연출';}
      else if (a.roam) {
        cs = 'rest';
        ct = (a.roam.phase === 'there' ? '☕ ' : '🚶 ') + (a.roam.label || '산책');
      }
      /* 검증된 업무 이벤트가 있으면 칩 상태도 그 이벤트를 따른다(✔ = verified, 없으면 장식 동작) */
      if (a.evidence === 'verified') {
        if (a.evidenceState === 'review') cs = 'review';
        else if (a.evidenceState === 'reporting') cs = 'reporting';
        else if (a.evidenceState === 'running') cs = 'working';
        else if (a.evidenceState === 'meeting') cs = 'meeting';
        ct = '✔ ' + ct;
      }
      a.chip.dataset.state = cs;
      a.chip.dataset.evidence = a.evidence;
      a.chip.title = a.evidence === 'verified'
        ? '검증된 업무 이벤트 기준 표시(' + a.evidenceState + ')'
        : '화면 상태 표시 — 확인된 업무 이벤트 없음(장식 동작)';
      paintChipStateIcon(a, cs);
      if (a.chipText.textContent !== ct) a.chipText.textContent = ct;
      // layoutChips owns visibility; do not hide and re-show each polling cycle.

      /* 이벤트로 자세가 바뀌었을 때 — 같은 좌석에 앉아 있으면 다시 내려앉히지 않고 자세만 바꾸다 */
      if (!building && a.seated && a.cur.seatId && (!a.queue || !a.queue.length) && !a.trans) {
        var stEv = seatOf(a.cur.floor, a.cur.seatId);
        if (stEv) setPose(a, seatPose(m.id, stEv, poseState(a, a.cur.state)));
      }

      /* ── 폴링 변화 감지 → 포즈·칩·말풍선을 그 자리에서 바꿉니다(새로고침 없음) ── */
      var sig = String(m.status || '') + '|' + String(m.task || '');
      var prevSig = S.memberSig[m.id];
      if (prevSig && prevSig !== sig) {
        var parts = prevSig.split('|');
        var changed = parts[0] !== String(m.status || '') ? '상태' : '업무';
        // preserve visible chip during status changes
        event(m.id, 'task');
        if (!isMobile() && !building && m.status !== 'offline') {
          a.bubble.hidden = false;
          a.bIcon.textContent = '↻';
          a.bText.textContent = changed === '업무' ? shortTask(m.task || '업무 변경', 30) : (STATUS_LABEL[m.status] || '상태 변경');
          clearTimeout(a.liveTimer);
          a.liveTimer = setTimeout(function () {
            if (S.selected !== m.id) a.bubble.hidden = true;
            renderDetail();
          }, 4500);
        }
      }
      S.memberSig[m.id] = sig;
    });

    Array.from(A.keys()).forEach(function (id) {
      if (present[id]) return;
      A.get(id).node.remove();
      A.delete(id);
    });

    if (building) updateBuildingCards(alloc);
    updateStrip();
    updateMeetingFocus();
    refreshRoles();updateGameHud();
    scheduleChips();
    S.placeDirect = false;
    renderDetail();
    if (opts.onSynced) { try { opts.onSynced(); } catch (e) {} }
  }

  function renderThreeFloorPlan(){
    var art=window.HQOfficeArt&&HQOfficeArt.views[S.artView];D.overview.textContent='';
    if(!art)return;
    D.overview.classList.remove('is-art-error');
    var H=HQOfficeArt,whole=H.sourcePlan;
    function artImage(parent,source,f){
      var img=el('img','hq-art-bg',parent);img.alt='';img.draggable=false;img.decoding='async';
      if(f){img.style.width=(whole.w/856*100)+'%';img.style.height=(whole.h/330*100)+'%';img.style.left=(-20/856*100)+'%';img.style.top=(-H.offsets[f]/330*100)+'%';img.style.right='auto';img.style.bottom='auto';img.style.objectFit='fill';}
      img.addEventListener('error',function(){img.hidden=true;if(D.overview.classList.contains('is-art-error'))return;D.overview.classList.add('is-art-error');var msg=el('p','hq-art-error',D.overview);msg.textContent='사옥 배경을 불러오지 못했습니다. 새로고침 또는 기존 3D 보기를 이용해 주세요.';},{once:true});
      stableSprite(img,source);if(!img.getAttribute('src'))img.src=source;
    }
    if(S.artView==='plan'){H.floors.forEach(function(f,i){var band=el('div','hq-compact-floor',D.overview);band.dataset.floor=f;band.style.top=(i*(H.compact.band+H.compact.gap)/H.compact.h*100)+'%';band.style.height=(H.compact.band/H.compact.h*100)+'%';artImage(band,whole.url,f);});}
    else if(H.floors.includes(S.artView))artImage(D.overview,whole.url,S.artView);
    else artImage(D.overview,art.url,null);
    var svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('class','hq-art-routes');svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
    function line(a,b,kind){var x=document.createElementNS('http://www.w3.org/2000/svg','line');x.setAttribute('x1',a.x*1000);x.setAttribute('y1',a.y*1000);x.setAttribute('x2',b.x*1000);x.setAttribute('y2',b.y*1000);x.setAttribute('class',kind);svg.appendChild(x);}
    HQOfficeArt.floors.forEach(function(f){if(HQOfficeArt.floors.includes(S.artView)&&S.artView!==f)return;var a=HQOfficeArt.screen(S.artView,HQOfficeArt.world(f,{x:.11,y:HQOfficeArt.corridor})),b=HQOfficeArt.screen(S.artView,HQOfficeArt.world(f,{x:HQOfficeArt.shaft,y:HQOfficeArt.corridor}));line(a,b,'walk');});
    if(!HQOfficeArt.floors.includes(S.artView)){var p=HQOfficeArt.screen(S.artView,HQOfficeArt.world('3f',{x:HQOfficeArt.shaft,y:.77})),q=HQOfficeArt.screen(S.artView,HQOfficeArt.world('1f',{x:HQOfficeArt.shaft,y:.77}));line(p,q,'lift');}
    if(S.debug&&S.artView!=='section')HQOfficeArt.floors.forEach(function(f){
      if(HQOfficeArt.floors.includes(S.artView)&&S.artView!==f)return;
      HQOfficeGeometry.obstacles(f).forEach(function(r){
        var a=HQOfficeArt.screen(S.artView,HQOfficeArt.world(f,{x:r.x,y:r.y})),b=HQOfficeArt.screen(S.artView,HQOfficeArt.world(f,{x:r.x+r.w,y:r.y+r.h}));
        var x=document.createElementNS('http://www.w3.org/2000/svg','rect');x.setAttribute('x',a.x*1000);x.setAttribute('y',a.y*1000);x.setAttribute('width',Math.max(0,(b.x-a.x)*1000));x.setAttribute('height',Math.max(0,(b.y-a.y)*1000));x.setAttribute('fill',r.kind==='wall'?'#cb5745':'#d7a344');x.setAttribute('fill-opacity','.30');x.setAttribute('stroke',r.kind==='wall'?'#9d3426':'#876021');x.setAttribute('stroke-width','1');x.setAttribute('vector-effect','non-scaling-stroke');x.setAttribute('data-geometry',r.id);svg.appendChild(x);
      });
    });
    D.overview.appendChild(svg);
  }
  function buildOverviewButtons(){var H=HQOfficeArt,names={'3f':'경영전략','2f':'기술혁신','1f':'업무지원'};H.labelPoints(S.artView).filter(function(p){return /LIFT|계단/.test(p.label);}).forEach(function(p){var x=el('span','hq-art-room-label',D.overlay);x.textContent=p.label;x.style.left=pct(p.x);x.style.top=pct(p.y);});H.floors.forEach(function(f){if(H.floors.includes(S.artView)&&S.artView!==f)return;var p=H.floorLabel(S.artView,f),b=el('button','hq-art-floor-label',D.overlay);b.type='button';b.dataset.floor=f;b.style.left=pct(p.left);b.style.top=pct(p.top);b.setAttribute('aria-label',f.toUpperCase()+' '+names[f]+' 기존 3D 보기');el('strong','',b).textContent=f.toUpperCase();var meta=el('small','',b),line=el('small','',b);line.hidden=true;b.addEventListener('click',function(ev){ev.stopPropagation();setFloor(f);});labelNodes.push({node:b,meta:meta,line:line,floor:f});});el('div','hq-art-note',D.overlay).textContent='점선: 전면 통로·LIFT 이동 연출';}
  function overviewSnap(a,d){HQOfficeRuntime.release(liftQueue,a.id);a.trafficRecovery=null;delete a.node.dataset.traffic;var H=HQBuildingMotion,l=S.layouts[d.floor];if(!l)return;var seat=seatOf(d.floor,d.seatId),art=window.HQOfficeArt&&S.artView,local=art?HQOfficeArt.seatPoint(d.floor,d.seatId):H.targetPoint(l,seat),p=art?HQOfficeArt.world(d.floor,local):H.project(d.floor,local);a.queue=[];a.path=null;a.ov={floor:d.floor,local:local,route:[],dest:d,signature:d.floor+'|'+d.seatId+'|'+d.state};a.cur={floor:d.floor,seatId:d.seatId,state:d.state};a.node.dataset.floor=d.floor;a.node.dataset.travel='';a.node.dataset.state=d.state;a.node.dataset.scene=d.state;a.node.dataset.work='0';a.node.classList.remove('is-walking');setPos(a,p.x,p.y);a.node.style.zIndex='10';setPose(a,seatPose(a.id,seat,poseState(a,d.state)));}
  function overviewRoute(a,d){var ov=a.ov;if(!ov){overviewSnap(a,d);return;}var sig=d.floor+'|'+d.seatId+'|'+d.state;if(ov.signature===sig){ov.pending=null;return;}if(window.HQPlushOffice&&HQPlushOffice.motionLevel()==='off'){overviewSnap(a,d);return;}if(ov.route.length){var urgent=S.gameIntents[a.id]||!visitEligible(a.member);var local=window.HQOfficeArt&&a.pos?HQOfficeArt.local(ov.floor,a.pos):null;if(urgent&&a.node.dataset.travel!=='lift'&&Game.valid(local)){HQOfficeRuntime.release(liftQueue,a.id);a.trafficRecovery=null;delete a.node.dataset.traffic;ov.route=[];ov.local=local;ov.pending=null;}else{ov.pending=d;return;}}var path=window.HQOfficeArt&&S.artView?HQOfficeGeometry.route({floor:ov.floor,local:ov.local},d):HQBuildingMotion.plan(S.layouts,{floor:ov.floor,local:ov.local},d,shortestPath);if(!path){a.node.dataset.travel='route-unavailable';delete a.node.dataset.tour;if(S.overviewTrip&&S.overviewTrip.id===a.id){S.overviewTrip.deadline=nowMs();}return;}ov.route=path;ov.dest=d;ov.signature=sig;a.cur.seatId=null;a.node.classList.add('is-walking');a.node.dataset.travel='walk';setPose(a,'walk/walk-front-01');}
  function visitEligible(m){if(!S.roleLive)return false;var e=m&&evidenceOf(m);return Game.mayVisit(m,m&&S.gameIntents[m.id],!!(e&&e.verified));}
  function overviewIdle(a){return !!(a&&visitEligible(a.member));}
  function tourNotice(text){if(D.tourStatus){D.tourStatus.textContent=text;D.tourStatus.hidden=false;}announce(text);}
  function syncOverviewActor(a,d){a.desired=d;if(!a.ov){overviewSnap(a,d);return;}overviewRoute(a,d);if(!a.ov.route.length&&a.ov.signature===d.floor+'|'+d.seatId+'|'+d.state)setPose(a,seatPose(a.id,seatOf(d.floor,d.seatId),poseState(a,d.state)));}
  function stepOverview(dt,now){var off=window.HQPlushOffice&&HQPlushOffice.motionLevel()==='off';A.forEach(function(a){var ov=a.ov;if(!ov||!ov.route.length)return;if(off){HQOfficeRuntime.release(liftQueue,a.id);overviewSnap(a,ov.pending||ov.dest);return;}var step=.20*dt;while(step>0&&ov.route.length){var n=ov.route[0],dx=n.x-a.pos.x,dy=n.y-a.pos.y,dist=Math.hypot(dx,dy),lift=n.kind==='lift';if(lift&&HQOfficeRuntime.status(liftQueue,a.id)!=='ride'){a.node.dataset.travel='lift-wait';a.node.classList.remove('is-walking');delete a.node.dataset.traffic;setPose(a,'idle/stand-front-01');break;}a.node.dataset.travel=lift?'lift':'walk';a.node.dataset.floor=ov.floor;if(!lift&&dist>.0001){var k=Math.min(1,step/dist),from=HQOfficeArt.local(ov.floor,a.pos),next=HQOfficeArt.local(ov.floor,{x:a.pos.x+dx*k,y:a.pos.y+dy*k});var count=0;while(count<ov.route.length&&ov.route[count].kind!=='lift'&&ov.route[count].floor===ov.floor)count++;var traffic=upperTraffic(a,from,next,ov.floor,'plan',ov.route.slice(0,count).map(function(p){return p.local;}),now);if(traffic!==null){if(traffic){var last=ov.route[count-1];ov.route=traffic.map(function(p,i){var w=HQOfficeArt.world(ov.floor,p);w.local=p;w.kind=i===traffic.length-1?last.kind:'walk';return w;}).concat(ov.route.slice(count));}a.node.classList.remove('is-walking');setPose(a,'idle/stand-front-01');break;}a.node.classList.add('is-walking');}if(dist<=step||dist<.0001){setPos(a,n.x,n.y);ov.floor=n.floor;ov.local=n.local;ov.route.shift();if(lift)HQOfficeRuntime.release(liftQueue,a.id);step-=dist;}else{var k=step/dist;setPos(a,a.pos.x+dx*k,a.pos.y+dy*k);step=0;}a.node.style.zIndex='12';if(lift)setPose(a,'idle/stand-front-01');else setPose(a,window.HQAutoRoam?HQAutoRoam.walkPose(dx,dy,1.6):'walk/walk-front-01');}if(!ov.route.length){var pending=ov.pending;overviewSnap(a,ov.dest);scheduleChips();if(pending)overviewRoute(a,pending);updateBuildingCards(allocate(S.members));if(S.selected===a.id)renderDetail();}}); }
  // Shared trip state belongs to the office, not to the selected view.
  function tickSharedVisit(now){
    var t=S.overviewTrip;if(!t)return;
    var a=A.get(t.id);if(!a||!visitEligible(a.member)||!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full'){S.overviewTrip=null;S.overviewNext=now+8000;syncActors();tourNotice('방문 종료 · 업무 자리 복귀');return;}
    var d=t.returning?a.homeDesired:t.target;
    var settled=d&&(S.floor==='building'?a.ov&&!a.ov.route.length&&a.cur.floor===d.floor&&a.cur.seatId===d.seatId:a.cur&&a.cur.floor===d.floor&&a.cur.seatId===d.seatId&&!a.queue.length&&!a.trans);
    if(!settled){if(now>t.deadline){S.overviewTrip=null;S.overviewNext=now+8000;syncActors();tourNotice('방문 종료 · 경로 미확인');}return;}
    if(t.returning){S.overviewTrip=null;S.overviewNext=now+12000;syncActors();tourNotice('방문 완료 · 기존 자리 복귀');return;}
    if(!t.until){t.until=now+12000;tourNotice((a.member.name||a.id)+' · '+t.target.floor.toUpperCase()+' 방문 휴식 중 (연출)');return;}
    if(now>=t.until){t.returning=true;t.until=0;t.deadline=now+45000;syncActors();tourNotice((a.member.name||a.id)+' · 기존 자리 복귀 중 (연출)');}
  }
  function beginOverviewTrip(now,manual,preferred){
    if(S.overviewTrip||S.gameRest||Array.from(R.values()).some(function(r){return r.floor!==r.team.floor||r.journey&&r.journey.lift;})||!window.HQPlushOffice||HQPlushOffice.motionLevel()!=='full')return false;
    var pool=Array.from(A.values()).filter(function(a){return overviewIdle(a)&&a.cur&&a.cur.floor&&a.cur.seatId&&!a.queue.length&&!a.trans&&(!a.ov||!a.ov.route.length);});
    if(!pool.length)return false;
    var id=Game.nextVisitor(pool.map(function(x){return x.id;}),S.gameLastVisitor,preferred||(manual?S.selected:null));var a=pool.find(function(x){return x.id===id;});if(!a)return false;S.gameLastVisitor=id;
    var used=new Set();A.forEach(function(x){if(x.cur&&x.cur.seatId)used.add(x.cur.floor+':'+x.cur.seatId);if(x.desired&&x.desired.seatId)used.add(x.desired.floor+':'+x.desired.seatId);});
    var targets=[];['3f','2f','1f'].forEach(function(f){if(f===a.cur.floor)return;(S.layouts[f].seats||[]).forEach(function(seat){if(seat.kind==='rest'&&!seat.owner&&!used.has(f+':'+seat.id))targets.push({floor:f,seatId:seat.id,state:'rest'});});});
    if(!targets.length)return false;
    var target=targets[Math.floor(Math.random()*targets.length)];
    S.overviewTrip={id:a.id,target:target,returning:false,until:0,deadline:now+45000,manual:!!manual};
    syncActors();tourNotice((a.member.name||a.id)+' · '+a.homeDesired.floor.toUpperCase()+' → '+target.floor.toUpperCase()+' 방문 이동 중 (연출)');return true;
  }
  function buildingSpot(m, d, poolUsed) {
    var L = S.layouts.building;
    if (d.state === 'meeting' && (L.meetingSpots || []).length) {
      var mp = L.meetingSpots[poolUsed.meeting++ % Math.max(1, L.meetingSpots.length)];
      return { x: mp.x, y: mp.y, height: mp.height, idx: 'meet' + poolUsed.meeting };
    }
    if (d.state === 'rest' && (L.restSpots || []).length) {
      var rp = L.restSpots[poolUsed.rest++ % Math.max(1, L.restSpots.length)];
      return { x: rp.x, y: rp.y, height: rp.height, idx: 'rest' + poolUsed.rest };
    }
    var own = (L.memberSpots || []).filter(function (s) { return s.member === m.id; })[0];
    if (own) return { x: own.x, y: own.y, height: own.height, idx: m.id };
    var pool = L.meetingSpots || [];
    var i = Math.abs(hash(m.id)) % Math.max(1, pool.length);
    var sp = pool[i] || { x: 0.5, y: 0.5, height: 0.05 };
    return { x: sp.x, y: sp.y, height: sp.height, idx: 'any' + i };
  }
  function hash(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h;
  }

  function updateBuildingCards(alloc) {
    labelNodes.forEach(function (l) {
      var members = S.members.filter(function (m) {
        var actor=A.get(m.id),d=actor&&actor.ov?{floor:actor.ov.floor}:alloc[m.id];
        return d && (d.floor === l.floor);
      });
      var active = members.filter(function (m) {
        return m.status === 'busy' || m.status === 'meeting';
      });
      var appr = members.filter(function (m) { return m.status === 'approval'; });
      var unknown=members.filter(function(m){return m.scenePlaceholder;}).length;
      l.meta.textContent = members.length + '석 배치 · 업무 ' + active.length +(unknown?' · 미확인 '+unknown:'') +
        (appr.length ? ' · 결재 대기 ' + appr.length : '');
      var top = members.filter(function (m) { return m.task; }).slice(0, 2).map(function (m) {
        var t = String(m.task);
        return (m.name || m.id) + ' · ' + (t.length > 16 ? t.slice(0, 15) + '…' : t);
      });
      l.line.textContent = top.length ? top.join(' / ') : '배치된 인원 없음';
    });
  }

  /* ─────────────────────── 상세 패널 ─────────────────────── */
  function renderDetail() {
    if (S.selectedModel) { renderModelDetail(); return; }
    var m = S.members.filter(function (x) { return x.id === S.selected; })[0];
    if (!m) { D.detail.hidden = true; document.documentElement.classList.remove('hq-sheet-open'); return; }
    document.documentElement.classList.add('hq-sheet-open');
    var a = A.get(m.id);
    var seat=a&&a.cur.seatId?seatOf(a.cur.floor,a.cur.seatId):null;
    var where = seat ? seat.label
      : (a && a.target && a.target.seatId ? '이동 중 · ' + (S.layouts[a.target.floor] || {}).title
        : (homeOf[m.id] ? (S.layouts[homeOf[m.id].floor] || {}).title : '사옥'));
    if(S.floor==='building'&&a&&a.ov&&a.ov.route.length)where='층간·층내 이동 · 화면 연출';else if(S.floor==='building'&&a&&a.node.dataset.tour)where+=' · 휴식 시연';
    var label = m.scenePlaceholder?'상태 미확인':STATUS_LABEL[m.status] || '—';
    D.detail.hidden = false;
    D.detail.innerHTML =
      '<div class="hq-detail__who"><span class="hq-detail__dot" data-status="' + esc(m.status) + '"></span>' +
        '<b>' + esc(m.name || m.id) + '</b><i>' + esc(m.role || '') + '</i>' +
        '<em>' + (STATUS_ICON[m.status] || '') + ' ' + esc(label) + '</em></div>' +
      '<p class="hq-detail__task">' + esc(m.task || '진행 중인 업무 없음') + '</p>' +
      '<div class="hq-detail__meta"><span>📍 ' + esc(where) + '</span>' +
        '<span>🕒 ' + esc(relTime(m.updatedAt)) + '</span></div>' +
      '<div class="hq-detail__acts">' +
        '<button type="button" class="btn btn--sm" data-act="edit"'+(m.scenePlaceholder?' disabled title="서버 상태 미확인"':'')+'>상태·업무 편집</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-act="mention"'+(m.scenePlaceholder?' disabled title="서버 상태 미확인"':'')+'>채팅에서 부르기</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-act="close">닫기</button>' +
      '</div>';
    D.detail.querySelector('[data-act="edit"]').addEventListener('click', function () {
      if (!m.scenePlaceholder&&opts.onEdit) opts.onEdit(m.id);
    });
    D.detail.querySelector('[data-act="mention"]').addEventListener('click', function () {
      if (!m.scenePlaceholder&&opts.onMention) opts.onMention(m.id);
    });
    D.detail.querySelector('[data-act="close"]').addEventListener('click', function () { select(null); });
    document.documentElement.classList.toggle('hq-sheet-open', !D.detail.hidden);
  }

  /* ─────────────────────── 공개 API ─────────────────────── */
  function setArtView(view){if(!window.HQOfficeArt||!HQOfficeArt.views[view])return;if(S.ready&&S.floor==='building'&&S.artView===view)return;var was=S.floor;S.artView=view;try{localStorage.setItem('hq-art-view-v35',view);}catch(e){}if(!S.ready)return;if(was!=='building'){setFloor('building');return;}applyLayout('building');A.forEach(function(a){if(a.pos)setPos(a,a.pos.x,a.pos.y);});if(S.members.length)syncActors();scheduleChips();if(opts.onFloor)opts.onFloor(view==='section'||view==='plan'?'building':view);announce(view==='section'?'전체 사옥':view==='plan'?'전체 평면도':view.toUpperCase()+' 평면도');}
  function setFloor(id) {
    if (FLOORS.indexOf(id) < 0) id = '3f';
    if (S.floor === id) return;
    S.floor=id; // shared visit survives switching between overview and original 3D floors
    S.placeDirect = true;
    S.selectedModel = null;
    resetRoam();
    applyLayout(id);
    A.forEach(function (a) { a.node.remove(); });
    A.clear();
    reconcileLift(nowMs());
    if (S.members.length) syncActors();
    try{localStorage.setItem('hq-floor',id);localStorage.setItem('hq-art-view-v35',id==='building'?S.artView:'legacy-'+id);}catch(e){}
    if (S.debug) drawDebug();
    var L = S.layouts[id];
    announce((L ? L.title : id) + ' 보기');
    if (opts.onFloor) opts.onFloor(id);
  }

  function effectiveMood() {
    if (S.mood === 'day' || S.mood === 'night') return S.mood;
    var h = kstHour();
    return (h >= 18 || h < 6) ? 'night' : 'day';
  }
  function applyMood() {
    var m = effectiveMood();
    S.effectiveMood = m;
    S.lastMoodHour = kstHour();
    D.stage.dataset.mood = m;
    D.moodWrap.querySelectorAll('.hq-mood__btn').forEach(function (b) {
      var on = b.dataset.mood === S.mood;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    D.clock.textContent = (m === 'night' ? '🌙 ' : '☀️ ') + String(kstHour()).padStart(2, '0') + '시 KST' +
      (S.mood === 'auto' ? ' · 자동' : '');
  }
  function setMood(mode) {
    S.mood = (mode === 'day' || mode === 'night') ? mode : 'auto';
    try { localStorage.setItem('hq-mood', S.mood); } catch (e) {}
    applyMood();
  }

  function select(id) {
    if(S.followId&&S.followId!==id)stopFollow();
    S.selectedModel = null;
    R.forEach(function (x) { x.node.classList.remove('is-selected'); });
    S.selected = id || null;
    A.forEach(function (a) { a.node.classList.toggle('is-selected', a.id === S.selected); });
    syncActors();
    var m = (S.members || []).filter(function (x) { return x.id === S.selected; })[0];
    if (m) {
      var seat = A.get(m.id) && A.get(m.id).cur.seatId ? seatOf(A.get(m.id).cur.floor, A.get(m.id).cur.seatId) : null;
      announce((m.name || m.id) + ' 선택 · ' + (STATUS_LABEL[m.status] || '') + (seat ? ' · ' + seat.label : '') + (m.task ? ' · ' + m.task : ''));
    } else {
      announce('선택 해제');
    }
    if (opts.onSelect) opts.onSelect(m&&m.scenePlaceholder?null:S.selected);
    if (m && isMobile() && D.detail) {
      setTimeout(function () {
        try { D.detail.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
      }, 40);
    }
  }

  // Visual roster is independent of connectivity. Placeholders never enter app state or imply live work.
  function sceneMembers(members){
    var known={jihun:'대표',gpt:'GPT',pickle1:'피클1',pickle2:'피클2',claude:'Claude',notion:'Notion AI',gemini:'Gemini'};
    var list=HQBuildingMotion.uniqueMembers(Array.isArray(members)?members:[]),ids=new Set(list.map(function(m){return m.id;}));
    Object.keys(known).forEach(function(id){if(!ids.has(id))list.push({id:id,name:known[id],status:'offline',task:'서버 상태 미확인',scenePlaceholder:true});});
    return list;
  }
  function sync(members, tasks, messages, live) {
    S.members=sceneMembers(members);
    if (tasks) S.tasks = tasks;
    S.roleLive=live===true;S.roleMessages=Array.isArray(messages)?messages:[];if(!S.roleLive){S.workflowEvent=null;if(D.workflowLine)D.workflowLine.hidden=true;}
    if (!S.ready) return;
    syncActors();tickWorkflow(nowMs(),true);
  }

  /** 검증된 업무 이벤트를 화면에 공급합니다(서버 /api/events → HQEvidence.classify 입력). */
  function setModelEvidence(runs,catalog){
    S.modelRuns=Array.isArray(runs)?runs.slice():[];
    S.modelCatalog=catalog||{};
    if(S.ready)refreshRoles();
  }
  function setEvents(events) {
    S.events = Array.isArray(events) ? events.slice() : [];
    if (S.ready) syncActors();
  }
  /** 화면이 실제 데이터로 퀵 핀 카운트를 갱신한다(결재 대기·진행 업무·회의 인원·안 읽은 보고). */
  function setPinCounts(counts) {
    S.pinCounts = counts || {};
    if (S.ready) updatePins();
  }

  /** 모바일 하단 실시간 활동 스트립 — 최신 활동 몇 건을 그대로 보여 준다. */
  function feed(items) {
    if (!D.livefeed) return;
    var list = (items || []).slice(0, 3);
    D.livefeed.innerHTML = list.length ? list.map(function (a) {
      return '<span class="hq-livefeed__i"><i data-kind="' + esc(a.kind || 'system') + '"></i>' +
        '<b>' + esc(a.text || '') + '</b><time>' + esc(relTime(a.at)) + '</time></span>';
    }).join('') : '<span class="hq-livefeed__i"><i data-kind="system"></i><b>활동 기록을 기다리는 중입니다</b></span>';
  }

  function event(memberId, kind) {
    var a = A.get(memberId);
    if (a) {
      a.pulse.hidden = false;
      a.pulseTimer = 2400;
      a.pulse.dataset.kind = kind || 'task';
      a.pulse.textContent = kind === 'message' ? '💬' : kind === 'meeting' ? '🗣️' : '🔧';
    }
    if (S.selected === memberId) renderDetail();
  }

  function init(options) {
    opts = options || {};
    D.root = typeof opts.container === 'string' ? document.querySelector(opts.container) : opts.container;
    if (!D.root) return Promise.reject(new Error('scene container not found'));
    D.root.classList.add('hq-scene');
    D.root.textContent = '';
    buildStage();
    var savedMode = 'auto';
    try { savedMode = localStorage.getItem('hq-motion') || 'auto'; } catch (e) {}
    applyMotionMode(savedMode);
    try {
      var f=localStorage.getItem('hq-art-view-v35');if(f&&HQOfficeArt.floors.includes(f)){S.artView=f;S.floor=f;}else if(f&&HQOfficeArt.views[f]){S.artView=f;S.floor='building';}else if(f&&/^legacy-(1f|2f|3f)$/.test(f)){S.floor=f.slice(7);S.artView=S.floor;}else{S.floor='building';S.artView='plan';}
      var mm = localStorage.getItem('hq-mood');
      if (mm === 'day' || mm === 'night' || mm === 'auto') S.mood = mm;
    } catch (e) {}
    S.debug = /[?&]debug=1/.test(location.search);
    S.placeDirect = true;
    /* 검증 이벤트 공급 — opts.events 배열·함수 또는 window.HQ_LIVE_EVENTS 를 쓴다(없으면 장식 상태만) */
    if (Array.isArray(opts.events)) S.events = opts.events.slice();
    // No arbitrary browser global may supply verified production events.
    if (prefersReduced()) {
      /* 이동 전환을 짧게 — 위치 변경 자체는 유지하고 시간만 줄인다 */
      WALK_SPEED *= 3.4;
      SIT_MS = 90;
      STAND_MS = 60;
    }

    var jobs = [];
    var base = opts.plushBase || PLUSH.base;
    var usePlush = opts.plush !== false && !/[?&]office=legacy/.test(location.search) && !!(window.HQPlushOffice);
    /* 카탈로그를 먼저 읽고 성공해야 플뤄시 레이아웃을 쓴다(순서 보장). 실패하면 기존 main 그대로. */
    var pre = usePlush
      ? window.HQPlushOffice.load(base).then(function () { PLUSH.on = true; })
        .catch(function (e) { PLUSH.on = false; console.warn('[HQ] plush catalogue unavailable', e); })
      : Promise.resolve();
    var loads = FLOORS.map(function (f) {
      return pre.then(function () {
        var url = (PLUSH.on && f !== 'building')
          ? PLUSH.layouts + f + '.json'
          : 'assets/layouts/' + f + '.json';
        function readLayout(path){return fetch(path,{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout '+f+' '+r.status);return r.json();});}
        return readLayout(url).catch(function(err){if(!PLUSH.on||f==='building')throw err;return readLayout('assets/layouts/'+f+'.json');}).then(function(doc){S.layouts[f]=doc;});
      });
    });
    /* 편제(역할 분신)는 레이아웃과 별도로 읽는다 — 실패해도 장면은 그대로 뜨게 한다 */
    var rosterLoad = fetch('assets/org/roster.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('roster ' + r.status); return r.json(); })
      .then(function (doc) { S.roster = doc; })
      .catch(function () { S.roster = null; });
    return Promise.all(loads.concat([rosterLoad])).then(function () {
      indexLayouts();
      buildRoles();
      applyLayout(S.floor);
      applyMood();
      S.ready=true;
      S.members=sceneMembers(S.members);syncActors();
      D.stage.addEventListener('click', function (ev) {
        if (ev.target.closest('.hq-actor') || ev.target.closest('.hq-floor-label') || ev.target.closest('.hq-art-floor-label') || ev.target.closest('.hq-bandcard') || ev.target.closest('.hq-pin') || ev.target.closest('.hq-role')) return;
        select(null);
      });
      window.addEventListener('resize', function () { fit(); scheduleChips(); });
      if (window.ResizeObserver) {
        try { new ResizeObserver(function () { fit(); scheduleChips(); }).observe(D.stage); } catch (e) {}
      }
      setInterval(function () {
        if (S.mood !== 'auto') return;
        if (kstHour() !== S.lastMoodHour) applyMood();
      }, 30000);
      if (!raf) raf = requestAnimationFrame(frame);
      D.debug.hidden = !S.debug;
      if (S.debug) drawDebug();
      return S;
    }).catch(function (err) {
      if (D.stage) {
        D.stage.innerHTML = '<div class="hq-scene__error"><b>사옥 장면을 불러오지 못했습니다</b>' +
          '<span>assets/layouts/*.json 을 읽을 수 없습니다. 파일을 직접 열었다면 <code>python3 -m http.server</code> ' +
          '같은 로컬 서버로 열어 주세요.</span></div>';
      }
      throw err;
    });
  }

  /** 명부·비서현황이 쓰는 "지금 어디" 문자열 — 좌석 이름이 단일 출처 */
  function where(id) {
    var a = A.get(id);
    if (!a) return null;
    if(S.floor==='building'){
      if(a.ov&&a.ov.route.length)return a.node.dataset.travel==='lift'?'층간 이동 · 화면 연출':'이동 중 · 화면 연출';if(a.node.dataset.tour&&a.ov)return (S.layouts[a.ov.floor]||{}).title+' · 방문 연출';
      var d=a.ov?{floor:a.ov.floor}:a.desired||{};
      var L = S.layouts[d.floor];
      return L ? L.title : '사옥';
    }
    var seat = a.cur.seatId ? seatOf(a.cur.floor, a.cur.seatId) : null;
    if (seat) return seat.label+(a.node.dataset.tour?' · 방문 연출':'');
    if (a.target && a.target.seatId) {
      var t = seatOf(a.target.floor, a.target.seatId);
      if (t) return '이동 중 · ' + t.label;
    }
    return a.cur.floor ? (S.layouts[a.cur.floor] || {}).title : null;
  }

  window.HQEngine = {
    init: init,
    sync: sync,
    where: where,
    setFloor: setFloor,
    setMood: setMood,
    select: select,
    event: event,
    setEvents: setEvents,
    setModelEvidence: setModelEvidence,
    setPinCounts: setPinCounts,
    feed: feed,
    pins: function () {
      var out = [];
      P.forEach(function (p) { out.push({ id: p.def.id, metric: p.def.metric, count: S.pinCounts[p.def.metric] || 0 }); });
      return out;
    },
    roles: function () {
      var out = [];
      R.forEach(function (r) {
        out.push({ id: r.id, floor: r.floor, parent: r.parent, state: r.state, text: r.text, visible: !r.node.hidden });
      });
      return out;
    },
    getFloor: function () { return S.floor; },
    getMood: function () { return S.effectiveMood; },
    plush: function () {
      return {
        on: PLUSH.on,
        mode: window.HQPlushOffice ? window.HQPlushOffice.mode() : 'auto',
        motion: window.HQPlushOffice ? window.HQPlushOffice.motionLevel() : 'off',
        objects: PLUSH.objects,
        base: PLUSH.base
      };
    },
    setMeetFocus: function (v) { S.meetFocusUser = v; updateMeetingFocus(); },
    getMeetFocus: function () { return S.meetFocus; },
    seatsOf: function (floorId) { return (S.layouts[floorId] || {}).seats || []; },
    /** QA용 — 상태·좌석 종류별로 실제 쓰는 포즈 키(착석 자세 검증). seat 는 종류 문자열 또는 좌석 객체 */
    _seatPose: function (agent, seat, state) {
      if (typeof seat === 'string') seat = { kind: seat, poses: null };
      return seatPose(agent, seat || null, state);
    },
    /** QA용 — 역할 캐릭터 배정표와 중복 검사(1캐릭터 = 화면 1마리) */
    _roleCharacters: function () { return ROLE_CHARACTER; },
    /** 모델 캐릭터 정체성 표(이름·직무·소개·성격·배정 계정) */
    models: function () { return MODEL_CHARACTERS; },
    /** 선택된 하위 직원 상세 열기 */
    showModel: showModel,
    /** QA용 — 지금 화면의 모델 캐릭터 위치·상태(산책 포함) */
    _modelRuntime: function () {
      var out = [];
      R.forEach(function (r) {
        out.push({
          role: r.id, model: r.character, name: (r.model && r.model.name) || '',
          floor: r.floor, hidden: !!r.node.hidden, state: r.state, text: r.text,
          x: r.pos ? r.pos.x : r.seat.x, y: r.pos ? r.pos.y : r.seat.y,
          roaming: !!r.path, opacity: r.img ? getComputedStyle(r.img).opacity : null
        });
      });
      return out;
    },
    /** QA용 — 자율 산책 상태(계정 캐릭터) */
    _roam: function () {
      var out = [];
      A.forEach(function (a) {
        out.push({
          id: a.id, floor: a.cur.floor, seat: a.cur.seatId, state: a.cur.state,
          roam: a.roam ? { seatId: a.roam.seatId, phase: a.roam.phase, label: a.roam.label } : null,
          x: a.pos ? a.pos.x : null, y: a.pos ? a.pos.y : null,
          queue: a.queue.map(function (q) { return q.type; })
        });
      });
      return out;
    },
    _agents: function () { return AGENTS; },
    _duplicateCharacters: duplicateCharacters,
    _debug: function () {
      var out = { floor: S.floor, alloc: allocate(S.members), actors: [] };
      A.forEach(function (a) { out.actors.push({ id: a.id, cur: a.cur, target: a.target, queue: a.queue.map(function (q) { return q.type; }) }); });
      return out;
    },
    ready: function () { return S.ready; }
  };
})();
