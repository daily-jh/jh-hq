'use strict';
// 오피스맵 v6 목업(js/hq-office-v6.js) 계약 검증.
// 슬롯 점유(1슬롯 1명·초과 대기), 서울 일과, 실제 상태 우선, 상태칩 1개 배치, 말풍선 1개 큐,
// Claude 좌/우 이동 반전, 상태 아이콘 9종 매핑.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const V = require(path.join(ROOT, 'js', 'hq-office-v6.js'));
const SLOT_DOC = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'office', 'layout-slots.json'), 'utf8'));
const LAYOUT = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'office', 'backgrounds', 'single', 'layout.json'), 'utf8'));
const SLOTS = SLOT_DOC.slots;
const ACTORS = LAYOUT.actors;
const ctx = V.buildContext(LAYOUT, SLOTS, '2026-12-02');
const at = (t) => V.parseMinute(t);

test('서울 일과 시간표 경계가 #666 스펙과 같다', () => {
  const cases = {
    '02:00': 'night', '08:10': 'prework', '08:45': 'arrive', '09:30': 'work',
    '10:05': 'lead_meeting', '11:00': 'work', '12:20': 'lunch', '12:57': 'work',
    '15:05': 'team_meeting', '16:00': 'work', '18:30': 'leave', '19:30': 'off', '23:00': 'night'
  };
  for (const [t, phase] of Object.entries(cases)) assert.equal(V.phaseAt(at(t)).phase, phase, t);
  assert.equal(V.phaseAt(600 - 0.01).phase, 'work');
  assert.equal(V.phaseAt(600).phase, 'lead_meeting');
  assert.equal(V.phaseAt(720).phase, 'lunch');
  assert.equal(V.phaseAt(900).phase, 'team_meeting');
  assert.equal(V.phaseAt(1080).phase, 'leave');
  assert.equal(V.phaseAt(1320).phase, 'night');
});

test('리드 7명만 아침 회의, 역할 캐릭터는 업무존 유지', () => {
  const lead = V.routineIntent('gpt', at('10:05'), ctx);
  assert.equal(lead.zone, 'main_conf');
  assert.equal(lead.slotId, 'conf.lead.2');
  const role = V.routineIntent('gpt.ux', at('10:05'), ctx);
  assert.equal(role.zone, 'work');
  assert.equal(role.slotId, 'work.gpt.ux');
  V.LEADERS.forEach((id) => assert.equal(V.routineIntent(id, at('10:05'), ctx).zone, 'main_conf', id));
});

test('점심은 카페/라운지로 갈라지고, 퇴근 창은 개인별로 흩어진다', () => {
  const zones = ACTORS.map((a) => V.routineIntent(a.id, at('12:20'), ctx).zone);
  assert.ok(zones.every((z) => ['cafe', 'lounge'].includes(z)));
  assert.ok(zones.includes('cafe') && zones.includes('lounge'));
  const arrivals = ACTORS.map((a) => ctx.arrival[a.id]);
  assert.ok(Math.min(...arrivals) >= 520 && Math.max(...arrivals) < 560, '출근 08:40~09:20');
  assert.ok(new Set(arrivals).size >= 8, '출근 시각이 흩어져야 함');
  const leaves = ACTORS.map((a) => ctx.leave[a.id]);
  assert.ok(Math.min(...leaves) >= 1080 && Math.max(...leaves) < 1150, '퇴근 18:00~19:10');
  /* 08:39 이전에는 상시 운영(피클1·피클2)만 있고, 09:20 이후에는 전원 출근 */
  ACTORS.forEach((a) => {
    if (!['pickle1', 'pickle2'].includes(a.id)) assert.equal(V.routineIntent(a.id, 519, ctx), null, a.id);
    assert.ok(V.routineIntent(a.id, 560, ctx), a.id + ' 09:20');
  });
});

test('야간 당직은 피클1·2 + 돌아가며 AI 2명', () => {
  const on = ACTORS.filter((a) => V.routineIntent(a.id, at('23:00'), ctx));
  const ids = on.map((a) => a.id);
  assert.ok(ids.includes('pickle1') && ids.includes('pickle2'));
  assert.equal(ids.length, 4);
  const night = ctx.nightAi;
  assert.equal(night.length, 2);
  night.forEach((id) => assert.ok(ids.includes(id)));
});

test('실제 상태가 일과 연출보다 우선한다', () => {
  const staged = V.routineIntent('gpt', at('12:20'), ctx);
  assert.equal(V.resolveIntent('gpt', 'auto', staged, ctx).zone, staged.zone);
  assert.equal(V.resolveIntent('gpt', 'unknown', staged, ctx).zone, staged.zone);
  assert.equal(V.resolveIntent('gpt', 'meeting', staged, ctx).zone, 'main_conf');
  assert.equal(V.resolveIntent('pickle1', 'approval', staged, ctx).zone, 'ceo');
  assert.equal(V.resolveIntent('claude', 'busy', staged, ctx).zone, 'work');
  assert.equal(V.resolveIntent('gemini', 'idle', staged, ctx).zone, 'lounge');
  assert.equal(V.resolveIntent('notion', 'offline', staged, ctx), null);
});

test('1슬롯 1명 · 정원 초과는 복도/출입구 대기 슬롯', () => {
  const intents = {};
  ACTORS.forEach((a) => { intents[a.id] = { zone: 'cafe', kind: 'cafe', label: '점심' }; });
  const got = V.assignSlots(ACTORS, intents, SLOTS, {});
  const ids = ACTORS.map((a) => got[a.id].slot.id);
  assert.equal(new Set(ids).size, 14, '같은 슬롯 중복 점유');
  assert.equal(ids.filter((id) => id.startsWith('cafe.')).length, 6, '카페 정원 6');
  assert.ok(ids.filter((id) => id.startsWith('corridor.')).length >= 1, '복도 대기');
  assert.ok(Object.values(got).some((g) => g.overflow), 'overflow 표시 없음');
});

test('같은 존의 가까운 빈 슬롯을 쓰고 이전 슬롯은 유지된다', () => {
  const intents = {
    jihun: { zone: 'work', kind: 'work' },
    'gpt.plan': { zone: 'work', kind: 'work' },
    'gpt.ux': { zone: 'work', kind: 'work' }
  };
  const three = ACTORS.filter((a) => intents[a.id]);
  const prev = { jihun: { x: 0.56, y: 0.33, slotId: 'work.pickle1' } };
  const got = V.assignSlots(three, intents, SLOTS, prev);
  assert.equal(got.jihun.slot.id, 'work.pickle1', '지난 슬롯 유지');
  const ids = Object.values(got).map((g) => g.slot.id);
  assert.equal(new Set(ids).size, 3);
  /* 같은 존 안에서 가장 가까운 빈 슬롯 */
  const j = got.jihun.slot;
  assert.equal(got.jihun.slot.zone, 'work');
  assert.ok(j.x > 0.2 && j.x < 0.95);
});

test('상태칩은 1440/390 무대에서 0겹침으로 배치된다', () => {
  for (const spec of [{ w: 1092, h: 818, cw: 132, ch: 21 }, { w: 378, h: 283, cw: 80, ch: 15 }]) {
    const boxes = ACTORS.map((a, i) => ({
      id: a.id,
      x: spec.w * (0.1 + 0.2 * (i % 5)),
      y: spec.h * (0.14 + 0.24 * Math.floor(i / 5)),
      w: spec.cw, h: spec.ch, priority: i % 2 ? 20 : 10
    }));
    const rects = V.layoutChips(boxes, { w: spec.w, h: spec.h }, { maxRadius: 48 });
    const list = Object.values(rects);
    assert.equal(list.length, 14);
    for (let i = 0; i < list.length; i++) {
      assert.ok(list[i].left >= 0 && list[i].top >= 0 && list[i].right <= spec.w && list[i].bottom <= spec.h, '무대 밖 칩');
      for (let k = i + 1; k < list.length; k++) assert.equal(V.overlaps(list[i], list[k]), false, '칩 겹침 ' + spec.w + 'px');
    }
  }
});

test('말풍선은 우선순위대로 하나씩만 표시된다', () => {
  const q = new V.BubbleQueue({ max: 1, ttl: 1000 });
  q.push({ id: 'a', priority: 1, actor: 'gpt', at: 0 });
  q.push({ id: 'b', priority: 9, actor: 'jihun', at: 0 });
  q.push({ id: 'a', priority: 9, actor: 'gpt', at: 0 }); // 중복
  q.lastIdle = -99999;
  assert.equal(q.tick(1000).id, 'b');
  assert.equal(q.tick(1500).id, 'b', 'ttl 전에는 같은 말풍선');
  assert.equal(q.tick(2100), null, '사이 간격');
  assert.equal(q.tick(3400).id, 'a');
  assert.equal(q.tick(4500), null);
});

test('Claude 좌/우 이동 원화와 반전 규칙', () => {
  const claude = { id: 'claude', image: 'assets/characters/claude/idle/stand-front-01.webp' };
  assert.match(V.spriteFor(claude, 'walk/left', 0), /characters\/claude\/walk\/walk-side-01\.webp$/);
  assert.match(V.spriteFor(claude, 'walk/right', 0), /characters\/claude\/walk\/walk-side-01\.webp$/);
  assert.equal(V.flipFor('walk/left', 'left'), true, '왼쪽 이동은 반전');
  assert.equal(V.flipFor('walk/left', 'left', 'assets/plush-v3/characters/gpt/walk/left/01.webp'), false, '진짜 왼쪽 원화는 반전하지 않음(뒷걸음질 방지)');
  assert.equal(V.flipFor('walk/left', 'left', 'assets/plush-v3/characters/otter/walk/right/01.webp'), true, '오른쪽 원화를 빌리면 반전');
  assert.equal(V.flipFor('walk/left', 'left', 'assets/characters/claude/walk/walk-side-01.webp'), true);
  assert.equal(V.flipFor('walk/right', 'right'), false);
  assert.equal(V.flipFor('idle/left', 'left'), true);
  assert.equal(V.flipFor('work/type', 'back'), false);
});

test('상태 아이콘 9종이 실제 파일로 존재하고 칩 상태와 연결된다', () => {
  const files = Object.values(V.STATE_ICON);
  assert.equal(new Set(files).size, 9);
  files.forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), '아이콘 없음: ' + f));
  assert.equal(V.stateIconKey({ kind: 'meeting', label: '회의' }, 'auto', false), 'meeting');
  assert.equal(V.stateIconKey({ kind: 'work', label: '업무' }, 'auto', false), 'assigned');
  assert.equal(V.stateIconKey({ kind: 'cafe', label: '점심' }, 'auto', false), 'rest');
  assert.equal(V.stateIconKey(null, 'auto', true), 'offline');
  assert.equal(V.stateIconKey({ kind: 'work', label: '업무' }, 'approval', false), 'review');
});

test('모든 캐릭터가 배치될 수 있는 유효 슬롯을 갖는다', () => {
  ACTORS.forEach((a) => {
    assert.ok(ctx.desk[a.id] || a.parent, a.id + ' 책상 슬롯 없음');
  });
  const deskIds = Object.values(ctx.desk).map((s) => s.id);
  assert.equal(new Set(deskIds).size, deskIds.length, '책상 슬롯 중복 배정');
});

/* ── #693 수달·칩 정리 ─────────────────────────────────── */
test('피클2 일상지원은 수달(otter) 아트를 쓰고 카탈로그에 등재되어 있다', () => {
  const life = ACTORS.find((a) => a.id === 'pickle2.life');
  assert.ok(life, 'pickle2.life 없음');
  assert.match(life.image, /assets\/plush-v3\/characters\/otter\//);
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'plush-v3', 'catalogue.json'), 'utf8'));
  const otter = cat.characters.otter;
  assert.ok(otter, 'catalogue characters.otter 없음');
  assert.ok(otter.poses['idle/front'].length, 'idle/front 없음');
  for (const [key, seq] of Object.entries(otter.poses)) {
    for (const rel of seq) assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'plush-v3', rel)), `${key} ${rel}`);
  }
  for (const key of Object.keys(otter.poses)) assert.ok(key in otter.content_top, `content_top ${key}`);
});

test('뮤즈는 창가 자기 자리에 서고, 카탈로그의 그림 파일이 모두 있다', () => {
  const muse = ACTORS.find((a) => a.id === 'muse');
  assert.match(muse.image, /assets\/plush-v3\/characters\/muse\//);
  assert.equal(ctx.desk.muse.id, 'work.muse');
  assert.equal(ctx.desk.muse.pose, 'stand', '창가에는 의자가 없어 서 있어야 한다');
  assert.equal(V.routineIntent('muse', at('11:00'), ctx).slotId, 'work.muse');
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'plush-v3', 'catalogue.json'), 'utf8'));
  const art = cat.characters.muse;
  assert.equal(art.poses['walk/left'].length, 6);
  for (const [key, seq] of Object.entries(art.poses)) {
    for (const rel of seq) assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'plush-v3', rel)), `${key} ${rel}`);
  }
});

test('상태 칩 글자는 한 단어이고, 일상지원 칩은 숨긴다', () => {
  const cases = {
    '업무': '업무', '아침 회의': '회의', '팀 회의': '회의', '점심': '점심', '야간 당직': '당직',
    '커피·잡담': '커피', '보고': '보고', '결재': '결재', '자리 비움': '외출', '자료 확인': '자료', '휴식': '휴식'
  };
  for (const [label, word] of Object.entries(cases)) assert.equal(V.statusWord(label), word, label);
  for (const w of Object.values(cases)) assert.ok(!/\s/.test(w) && !w.includes('·'), '한 단어 아님: ' + w);
  assert.equal(V.CHIP_HIDDEN['pickle2.life'], true);
});

/* ── #694 사내카페 고정 NPC 바리스타 ─────────────────────── */
test('바리스타는 08:30~19:00에만 근무한다', () => {
  assert.equal(V.baristaOnDuty(at('08:29')), false);
  assert.equal(V.baristaOnDuty(at('08:30')), true);
  assert.equal(V.baristaOnDuty(at('12:20')), true);
  assert.equal(V.baristaOnDuty(at('18:59')), true);
  assert.equal(V.baristaOnDuty(at('19:00')), false);
  assert.equal(V.baristaOnDuty(at('23:00')), false);
  assert.equal(V.BARISTA.slotId, 'npc.barista');
  assert.deepEqual(V.BARISTA.orderSlots, ['cafe.order.2']);
  assert.ok(V.BARISTA.serveMs >= 2000 && V.BARISTA.serveMs <= 3000, '서빙 2~3초');
  assert.equal(V.BARISTA.serve.length, 3);
});

test('NPC 슬롯은 사람 배정에서 제외된다(카페 정원 6 유지)', () => {
  const intents = {};
  ACTORS.forEach((a) => { intents[a.id] = { zone: 'cafe', kind: 'cafe', label: '점심' }; });
  const got = V.assignSlots(ACTORS, intents, SLOTS, {});
  const ids = Object.values(got).map((g) => g.slot.id);
  assert.ok(!ids.includes('npc.barista'), 'NPC 자리에 사람이 들어갔다');
  assert.equal(ids.filter((id) => id.startsWith('cafe.') && id !== 'npc.barista').length <= 6, true);
});

// ── 미세 행동(연출) 자동화 ──────────────────────────────
function seeded(seed) { let x = seed; return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296; }
function microInput(phase, rng) {
  const byZone = {};
  SLOTS.forEach((s) => (byZone[s.zone] = byZone[s.zone] || []).push(s));
  const ids = Object.keys(ctx.desk);
  return { phase, rng, byZone, slots: SLOTS, taken: {}, desk: ctx.desk, movers: ids, partners: ids };
}
test('planMicro: 빈 슬롯만 고르고 본인 자리가 아닌 곳으로 보낸다', () => {
  const rng = seeded(3);
  for (let seed = 1; seed <= 200; seed++) {
    const o = microInput('work', rng);
    const taken = {}; SLOTS.slice(0, 20).forEach((s) => { taken[s.id] = 1; }); o.taken = taken;
    const p = V.planMicro(o);
    assert.ok(p, 'seed ' + seed);
    assert.ok(!taken[p.slot.id], '점유 슬롯 배정');
    assert.ok(!Object.values(ctx.desk).some((d) => d.id === p.slot.id), '남의 책상으로 이동하면 안 됨');
    if (p.reply) assert.notEqual(p.reply.actor, p.actor);
    if (p.kind === 'report') assert.equal(p.reply.actor, 'jihun');
  }
});
test('planMicro: 야간에는 보고·자료 같은 낮 행동이 나오지 않는다', () => {
  const kinds = new Set();
  const rng = seeded(11);
  for (let i = 0; i < 300; i++) kinds.add(V.planMicro(microInput('night', rng)).kind);
  assert.ok(!kinds.has('report') && !kinds.has('print'));
});
test('planMicro: 낮에는 모든 행동 종류가 골고루 나온다', () => {
  const kinds = new Set();
  const rng = seeded(7);
  for (let i = 0; i < 400; i++) kinds.add(V.planMicro(microInput('work', rng)).kind);
  ['coffee', 'chat', 'report', 'print', 'window', 'lounge'].forEach((k) => assert.ok(kinds.has(k), k));
});

test('출근 전·퇴근 후에도 상시 운영(피클1·피클2)이 남아 사무실이 비지 않는다', () => {
  ['08:10', '08:41', '19:30', '21:50'].forEach((t) => {
    const on = ACTORS.filter((a) => V.routineIntent(a.id, at(t), ctx));
    assert.ok(on.some((a) => a.id === 'pickle1') && on.some((a) => a.id === 'pickle2'), t);
  });
  assert.equal(V.routineIntent('gpt', at('08:10'), ctx), null, '다른 인원은 출근 전 비어 있음');
});

test('출근/퇴근 버튼: 출근은 전원 자리로, 퇴근은 상시 운영만 남고, 일정(점심)은 유지', () => {
  const early = at('08:10');
  ACTORS.forEach((a) => assert.ok(V.shiftIntent(a.id, V.routineIntent(a.id, early, ctx), 'in', ctx), a.id + ' 출근'));
  const lunch = V.routineIntent('gpt', at('12:20'), ctx);
  assert.deepEqual(V.shiftIntent('gpt', lunch, 'in', ctx), lunch);
  ACTORS.forEach((a) => {
    const out = V.shiftIntent(a.id, V.routineIntent(a.id, at('10:30'), ctx), 'out', ctx);
    assert.equal(!!out, ['pickle1', 'pickle2'].includes(a.id), a.id + ' 퇴근');
  });
  assert.equal(V.shiftIntent('gpt', null, null, ctx), null, '자동 일과');
});

test('실제 상태가 있어도 맞는 연출만 움직인다: 업무=잡담·보고·자료·조사·메모, 대기=휴식, 회의/오프라인=정지', () => {
  const WORK_MICRO = ['chat', 'report', 'print', 'research', 'note'];
  assert.equal(V.microKinds(undefined), null);
  assert.deepEqual(V.microKinds('working'), WORK_MICRO);
  assert.deepEqual(V.microKinds('idle'), ['coffee', 'lounge', 'window', 'stretch', 'snack', 'tea']);
  assert.deepEqual(V.microKinds('meeting'), []);
  assert.deepEqual(V.microKinds('offline'), []);
  const rng = seeded(21);
  for (let i = 0; i < 200; i++) {
    const o = microInput('work', rng);
    o.allow = Object.fromEntries(o.movers.map((id) => [id, WORK_MICRO]));
    const p = V.planMicro(o);
    assert.ok(p && WORK_MICRO.includes(p.kind), p && p.kind);
  }
});

test('액터 상태 칩은 화면에 읽히는 말을 쓴다(연출·등록 같은 작업명이 아니라)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'hq-office-v6.js'), 'utf8');
  assert.match(src, /state\.jobLabel = work\.label;/);
  for (const old of ['인수인계 연출', '진행 등록', '응답 상태']) assert.ok(!src.includes("'" + old + "'"), old + ' 가 남아 있다');
});

test('separate: no two stationary actors closer than body width (all seats + crowd)', () => {
  const W = 1448, H = 1086;
  const pts = ACTORS.map(a => ({ id: a.id, x: a.x, y: a.y, seated: true }));
  pts.push({ id: 'v1', x: pts[0].x + 0.005, y: pts[0].y, seated: false }, { id: 'v2', x: 0.5, y: 0.5 }, { id: 'v3', x: 0.5, y: 0.5 }, { id: 'mv', x: 0.5, y: 0.5, skip: true });
  const off = V.separate(pts);
  assert.equal(off.mv, undefined);
  const live = pts.filter(p => !p.skip).map(p => ({ id: p.id, x: (p.x + off[p.id]) * W, y: p.y * H, seated: p.seated }));
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    assert.ok(Math.abs(a.y - b.y) >= 46 || Math.abs(a.x - b.x) >= 61.5, `${a.id}~${b.id} overlap`);
  }
  for (const p of pts.filter(p => p.seated)) assert.ok(Math.abs(off[p.id] * W) <= 30, `${p.id} pushed off chair`);
});

test('team sessions: teams rotate into meeting rooms during work hours; real working keeps the session room', () => {
  const ses = V.teamSessions('2026-12-02');
  assert.equal(ses.length, 7);
  assert.ok(ses.some(s => s.room === 'main_conf'));
  assert.ok(new Set(ses.map(s => s.team.id)).size === 4);
  for (const s of ses) {
    assert.ok(s.from >= 615 && s.to <= 1080, 'inside work hours');
    assert.ok(!(s.from < 720 && s.to > 720) && !(s.from < 920 && s.to > 900), 'not over lunch or team meeting');
  }
});

/* ── 2026-12-23 전반 점검: 길·출퇴근·자리·날짜 ───────────────── */

test('nav: 모든 자리 사이의 길이 유리벽·책상을 지나지 않는다', () => {
  const nav = SLOT_DOC.nav;
  const pts = SLOT_DOC.slots.filter(s => s.kind !== 'npc' && !(s.kind === 'work' && s.member)).concat(LAYOUT.actors.map(a => ({ id: a.id, ...V.seatPoint(a, SLOT_DOC.slots.find(s => s.member === a.id && s.kind === 'work')) })));
  const inside = (p, b) => p.x > b[0] - .004 && p.x < b[2] + .004 && p.y > b[1] - .004 && p.y < b[3] + .004;
  const bad = [];
  for (const a of pts) for (const b of pts) {
    if (a === b) continue;
    const obs = nav.walls.concat(nav.boxes.filter(o => !inside(a, o.bbox) && !inside(b, o.bbox)));
    const p = V.navRoute(a, b, nav);
    for (let i = 1; i < p.length; i++) if (!V.clearLine(p[i - 1], p[i], obs)) { bad.push(a.id + '→' + b.id); break; }
  }
  assert.deepEqual(bad, []);
});

test('대표는 책상 위가 아니라 책상 뒤 의자에 앉고, 앞 가구가 다리를 가린다', () => {
  const jihun = LAYOUT.actors.find(a => a.id === 'jihun');
  const p = V.seatPoint(jihun, SLOT_DOC.slots.find(s => s.id === 'ceo.jihun'));
  const desk = SLOT_DOC.fronts.find(f => f.id === 'ceo_desk');
  assert.ok(p.x < 0.225, '의자는 책상 왼쪽 뒤');
  assert.ok(p.y < desk.y, '책상이 앞에 그려진다');
  const visit = SLOT_DOC.slots.find(s => s.id === 'ceo.visit');
  assert.ok(visit.y > desk.y, '보고하러 온 사람은 책상 앞');
  const y = id => SLOT_DOC.slots.find(s => s.id === id).y;
  for (const [front, behind, before] of [['meetA_table', ['meetA.1', 'meetA.4'], ['meetA.2', 'meetA.3']], ['meetB_table', ['meetB.1'], ['meetB.2', 'meetB.3', 'meetB.4']],
    ['conf_table', ['conf.lead.1', 'conf.lead.2', 'conf.lead.6'], ['conf.lead.3', 'conf.lead.4', 'conf.lead.5']], ['cafe_counter', ['npc.barista'], ['cafe.order.1', 'cafe.order.2']]]) {
    const f = SLOT_DOC.fronts.find(o => o.id === front);
    behind.forEach(id => assert.ok(y(id) < f.y, id + ' 는 가구 뒤'));
    before.forEach(id => assert.ok(y(id) > f.y, id + ' 는 가구 앞'));
  }
});

test('책상 의자는 한 사람에 하나씩이고, 앉는 그림이 없는 수달은 의자 위에 올라서지 않는다', () => {
  const seats = LAYOUT.actors.map(a => ({ id: a.id, ...V.seatPoint(a, SLOT_DOC.slots.find(s => s.member === a.id && s.kind === 'work')) }));
  for (const a of seats) for (const b of seats) if (a.id < b.id) assert.ok(Math.hypot((a.x - b.x) * 1448, (a.y - b.y) * 1086) >= 38, a.id + '~' + b.id);
  const sofa = SLOT_DOC.slots.find(s => s.id === 'lounge.sofa.4');
  const otter = LAYOUT.actors.find(a => a.id === 'pickle2.life'), bear = LAYOUT.actors.find(a => a.id === 'pickle2');
  assert.ok(V.seatPoint(otter, sofa).y > sofa.y, '의자 앞 바닥');
  assert.equal(V.seatPoint(bear, sofa), sofa);
});

test('남의 책상에는 앉지 않는다: 결재 대기인 사람이 대표실에 가도 지훈 자리는 비워 둔다', () => {
  const actors = LAYOUT.actors.filter(a => ['jihun', 'claude'].includes(a.id));
  const out = V.assignSlots(actors, { claude: { zone: 'ceo', kind: 'work', label: '결재' } }, SLOT_DOC.slots, {});
  assert.equal(out.claude.slot.id, 'ceo.visit');
});

function bareScene(over) {
  const s = Object.create(V.Scene.prototype);
  return Object.assign(s, { slotDoc: SLOT_DOC, slots: SLOT_DOC.slots, config: LAYOUT, liveState: {}, settled: true, shift: null,
    queue: new V.BubbleQueue(), ctx: V.buildContext(LAYOUT, SLOT_DOC.slots, '2026-12-23'), dayKey: '2026-12-23' }, over);
}
test('퇴근은 출입구까지 걸어 나간 뒤 사라지고, 처음 연 화면에서는 바로 숨긴다', () => {
  const scene = bareScene(), cfg = LAYOUT.actors.find(a => a.id === 'claude');
  const st = { cfg, x: cfg.x, y: cfg.y, off: false, moving: false, slotId: 'work.claude' };
  scene.leave(st);
  assert.equal(st.off, false); assert.equal(st.leaving, true); assert.equal(st.moving, true); assert.equal(st.slotId, null);
  assert.equal(st.path[st.path.length - 1].id, 'entry.out');
  assert.equal(scene.chipText(st).text, '퇴근');
  const first = { cfg, x: cfg.x, y: cfg.y, off: false, moving: false };
  bareScene({ settled: false }).leave(first);
  assert.equal(first.off, true);
});

test('자정을 넘기면 새 날짜의 일과로 바뀌고 오늘만 버튼이 풀린다', () => {
  let told = 'none';
  const scene = bareScene({ shift: 'out', onShift: m => { told = m; } });
  scene.rollDay(Date.parse('2026-12-23T14:59:00Z'));
  assert.equal(scene.shift, 'out');
  scene.rollDay(Date.parse('2026-12-23T15:01:00Z'));
  assert.equal(scene.dayKey, '2026-12-24'); assert.equal(scene.ctx.dayKey, '2026-12-24');
  assert.equal(scene.shift, null); assert.equal(told, null);
});

test('상태가 바뀔 때마다 시간대 안내 말풍선을 다시 띄우지 않는다', () => {
  const scene = bareScene({ lastPhase: 'lunch' });
  scene.setLive('claude', 'working');
  assert.equal(scene.lastPhase, 'lunch');
});

test('Claude 의 모든 자세 그림이 실제 파일이다', () => {
  const claude = LAYOUT.actors.find(a => a.id === 'claude');
  for (const pose of ['idle/front', 'idle/back', 'idle/right', 'work/type', 'work/sit', 'work/read', 'work/present', 'rest/sofa', 'rest/drink', 'rest/talk', 'walk/right', 'walk/left', 'walk/front', 'walk/back']) {
    const f = V.spriteFor(claude, pose, 0);
    assert.ok(fs.existsSync(path.join(__dirname, '..', f)), pose + ' → ' + f);
  }
});
