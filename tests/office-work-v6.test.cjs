/* 실제 업무 → 캐릭터 행동·위치: 비서실 기록에 있는 것만 보여 주는지 확인한다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Work = require('../js/hq-office-work-v6.js');
const Ask = require('../js/hq-ask-cards-v61.js');
const WS = require('../js/hq-workspace-v32.js');
const V = require('../js/hq-office-v6.js');
const read = p => JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8'));
const SLOTS = read('assets/office/layout-slots.json'), LAYOUT = read('assets/office/backgrounds/single/layout.json');
const T0 = Date.parse('2026-12-23T03:00:00Z'), MIN = 60000;
const msg = (id, authorId, text, min = 0) => ({ id: String(id), authorId, text, at: new Date(T0 + min * MIN).toISOString(), room: 'lounge' });
function derive(messages, o = {}) {
  const cards = Ask.group(messages, 'jihun', WS);
  return Work.derive({ cards, tasks: [], members: [], now: T0, demo: false, waiting: c => c.waiting.filter(id => !Ask.CALL_ONLY.includes(id)), skip: (c, id) => Ask.CALL_ONLY.includes(id),
    active: c => c.status === 'active', asked: Ask.asked, isFail: Ask.isFailText, debateMax: Ask.DEBATE_MAX, debateNames: Ask.debateNames, ...o });
}
const now = (w, id, min) => { const r = Work.pick(w[id], T0 + min * MIN); return r && r.label; };

test('질문 받음 → 회신 대기 → 답변 완료 순서로, 실제 글이 있을 때만 바뀐다', () => {
  const ask = msg(10, 'jihun', '[개인 업무] @피클1 배포 확인해 줘');
  const before = derive([ask]);
  assert.equal(now(before, 'pickle1', 0.5), '질문 받음');
  assert.equal(now(before, 'pickle1', 5), '회신 대기', '아직 답이 없으면 일하는 중이라고 하지 않는다');
  assert.equal(now(before, 'gemini', 0.5), null);
  const after = derive([ask, msg(11, 'pickle1', '[#10 · 피클1] 확인했어요', 5)], { now: T0 + 5 * MIN });
  assert.equal(now(after, 'pickle1', 5.5), '답변 완료');
  assert.equal(now(after, 'pickle1', 20), null, '끝난 일은 남지 않는다');
});

test('답 쓰는 중은 자동응답기가 서버에 남긴 글이 있을 때만, 오래된 글은 믿지 않는다', () => {
  const ask = msg(10, 'jihun', '[개인 업무] @클로드 정리해 줘');
  const m = { id: 'claude', status: 'working', task: '#10 답변 작성 중', updatedAt: new Date(T0).toISOString() };
  assert.equal(now(derive([ask], { members: [m] }), 'claude', 0.1), '답 쓰는 중');
  assert.equal(now(derive([ask], { members: [m] }), 'claude', 11), '회신 대기');
  const at = T0 + 1000;
  assert.equal(Work.busyIsCurrent({ status: 'working', task: '', updatedAt: '2026-11-29T00:00:00Z' }, at), false, '몇 주 전 업무 중');
  assert.equal(Work.busyIsCurrent({ status: 'working', task: '비서실 정기 확인 중 · 배정된 미완료 작업 없음', updatedAt: new Date(T0).toISOString() }, at), false);
  assert.equal(Work.busyIsCurrent({ status: 'working', task: '배포 확인', updatedAt: new Date(T0).toISOString() }, at), true);
});

test('인계: 넘긴 AI 는 받는 AI 를 가리키고, 받은 AI 는 인계 받음이 된다', () => {
  const ask = msg(10, 'jihun', '[개인 업무] @제미나이 서버 확인해 줘'), a = msg(11, 'gemini', '[자동응답] (#10 답변) 아리가 맡는 일이에요. [인계→pickle1]', 0.1);
  const w = derive([ask, a]);
  const h = Work.pick(w.gemini, T0 + 0.2 * MIN);
  assert.equal(h.state, 'handoff'); assert.equal(h.peer, 'pickle1');
  const w2 = derive([ask, a, msg(12, 'jihun', '[회신 #10] [인계 · 제미→아리] @아리 서버 확인해 줘', 0.2)]);
  assert.equal(now(w2, 'pickle1', 0.3), '인계 받음');
});

test('토론은 두 AI 가 결론을 내거나 멈출 때까지만', () => {
  const q = [msg(10, 'jihun', '[개인 업무] @클로드 @제미나이 어느 쪽이 나아?'), msg(11, 'claude', '[자동응답] (#10 답변) A', 0.1), msg(12, 'gemini', '[자동응답] (#10 답변) B', 0.1),
    msg(13, 'jihun', '[토론 #10 · Claude→Gemini] 의견을 주고받아 주세요', 1), msg(14, 'claude', '[자동응답] [토론 #10] (#13 답변) A가 낫다 @제미나이', 1.2)];
  const w = derive(q, { now: T0 + 1.3 * MIN });
  assert.equal(now(w, 'claude', 1.5), '토론 중'); assert.equal(now(w, 'gemini', 1.5), '토론 중');
  assert.notEqual(now(w, 'claude', 40), '토론 중', '15분 넘게 조용하면 토론 중이 아니다');
  const end = derive(q.concat(msg(15, 'gemini', '[자동응답] [토론 #10] (#14 답변) 결론: A로 합의', 1.5)), { now: T0 + 1.6 * MIN });
  assert.equal(now(end, 'gemini', 1.6), '결론 냄'); assert.notEqual(now(end, 'claude', 1.6), '토론 중');
});

test('실패·멈춤·취소·진행 업무', () => {
  const ask = msg(10, 'jihun', '[개인 업무] @클로드 정리해 줘');
  assert.equal(now(derive([ask, msg(11, 'claude', '[자동응답] (#10 답변) 지금은 답을 만들지 못했어요 (한도)', 0.2)]), 'claude', 1), '답 실패');
  assert.equal(now(derive([ask], { members: [{ id: 'claude', status: 'idle', task: '멈춤 · 한도 소진', updatedAt: new Date(T0).toISOString() }] }), 'claude', 5), '멈춤');
  assert.equal(now(derive([ask, msg(12, 'jihun', '[질문 취소 #10] 취소', 0.2)]), 'claude', 0.5), null);
  assert.equal(now(derive([], { tasks: [{ id: 1, title: '점검', status: 'doing', assigneeId: 'notion' }] }), 'notion', 500), '업무 진행');
});

function scene(work) {
  const s = Object.create(V.Scene.prototype), actors = LAYOUT.actors;
  Object.assign(s, { slotDoc: SLOTS, slots: SLOTS.slots, config: LAYOUT, actors, liveState: {}, queue: new V.BubbleQueue(), ctx: V.buildContext(LAYOUT, SLOTS.slots, '2026-12-23'), state: {} });
  actors.forEach(a => { const slot = s.ctx.desk[a.id]; s.state[a.id] = { cfg: a, slot, slotId: slot && slot.id, intent: null, off: false, moving: false }; });
  s.plan = (id, rec, t) => s.workPlan(id, s.state[id], Object.assign({ key: 'k', at: T0 }, rec), undefined, t);
  return s;
}
test('위치: 새 질문은 대표실, 여럿이면 대회의실, 인계는 받는 사람 옆, 토론은 소회의실, 멈춤은 라운지', () => {
  const at = T0 + 1000;
  assert.equal(scene().plan('claude', { state: 'received' }, at).intent.slotId, 'ceo.visit');
  assert.equal(scene().plan('claude', { state: 'received', team: true }, at).intent.zone, 'main_conf');
  assert.equal(scene().plan('claude', { state: 'debate' }, at).intent.zone, 'small_b');
  assert.equal(scene().plan('claude', { state: 'stopped' }, at).intent.zone, 'lounge');
  const s = scene(), to = s.plan('gemini', { state: 'handoff', peer: 'notion' }, at).intent;
  const spot = SLOTS.slots.find(x => x.id === to.slotId), desk = LAYOUT.actors.find(a => a.id === 'notion');
  assert.equal(spot.kind, 'talk');
  assert.ok(Math.hypot((spot.x - desk.x) * 1448, (spot.y - desk.y) * 1086) < 200, '노션 책상 근처');
  assert.equal(scene().plan('claude', { state: 'writing' }, at).intent.zone, 'work');
});
test('다녀온 뒤에는 책상, 오래 기다리는 질문은 일과대로 움직인다', () => {
  const s = scene(), st = s.state.pickle1;
  st.intent = s.plan('pickle1', { state: 'received' }, T0 + 1000).intent; st.slot = SLOTS.slots.find(x => x.id === 'ceo.visit');
  s.plan('pickle1', { state: 'received' }, T0 + 9000);
  assert.equal(s.plan('pickle1', { state: 'received' }, T0 + 15000).intent.zone, 'work');
  assert.equal(scene().plan('pickle1', { state: 'waiting' }, T0 + 3 * MIN).intent.zone, 'work');
  assert.equal(scene().plan('pickle1', { state: 'waiting' }, T0 + 30 * MIN).soft, true);
  assert.equal(scene().plan('claude', { state: 'answered' }, T0 + 20 * MIN).intent.zone, 'work', '화면을 늦게 열면 지난 보고를 다시 하지 않는다');
});
test('자판 치는 모습은 실제로 쓰는 중일 때만, 토론방에 있던 연출 인원은 비켜 준다', () => {
  const slot = SLOTS.slots.find(x => x.id === 'work.pickle1'), pose = w => V.Scene.prototype.poseFor.call({}, { slot, intent: {}, workState: w });
  assert.equal(pose('writing'), 'work/type'); assert.equal(pose('doing'), 'work/type'); assert.equal(pose('waiting'), 'work/sit');
  const s = scene(), it = { claude: { zone: 'small_b', kind: 'meeting', work: 'debate', real: true }, notion: { zone: 'small_b', kind: 'meeting' } };
  s.yieldRooms(it);
  assert.equal(it.notion.zone, 'work'); assert.equal(it.claude.zone, 'small_b');
});
