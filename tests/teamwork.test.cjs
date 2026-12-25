const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const H = require('../integrations/responders/handoff.js');
const T = require('../integrations/responders/teamwork.js');
const S = require('../integrations/slack/slack-bridge.js');
const A = require('../js/hq-ask-cards-v61.js');
const ws = require('../js/hq-workspace-v32.js');

const OWNERS = H.loadOwners(path.join(__dirname, '..', 'config', 'owners.json'));
const MIN = 60000;

function office() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-'));
  const o = { msgs: [], next: 100, t: Date.parse('2026-12-25T03:00:00Z'), slack: [] };   // 12:00 KST
  o.add = (sender, text, mentions = []) => { const m = { id: o.next++, sender, room: 'lounge', text, mentions, created_at: new Date(o.t).toISOString() }; o.msgs.push(m); return m; };
  const get = async (_m, p, body) => {
    if (_m !== 'GET') return o.add(body.sender, body.text, body.mentions);
    const since = Number((/since=(\d+)/.exec(p) || [])[1] || 0), limit = Number((/limit=(\d+)/.exec(p) || [])[1] || 100);
    return p.includes('since') ? o.msgs.filter((m) => m.id > since).slice(0, limit) : [{ id: 99 }];
  };
  o.get = (p) => get('GET', p);
  o.make = (cfg = {}) => S.createBridge({ cfg: { team: 'T1', owner: 'U1', channel: 'C1', ...cfg }, owners: OWNERS, stateFile: path.join(dir, 's.json'), killFile: path.join(dir, 'STOP'),
    log: () => {}, now: () => new Date(o.t), office: get, slack: async (method, body) => { o.slack.push([method, body]); return { ok: true, ts: '900.' + o.slack.length }; } });
  o.last = () => o.msgs[o.msgs.length - 1];
  o.auto = () => o.msgs.filter((m) => m.sender === 'jihun' && H.isAuto(m.text));
  return o;
}
const PLAN = '숙소 후보는 뮤즈가, 일정 확인은 아리가 하고 마지막에 아리가 후보를 넣어요.\n협업:\n1. muse | 1월 둘째 주 제주 숙소 후보 3곳 찾기\n2. pickle1 | 1월 둘째 주 빈 날짜 확인\n3. 아리 | 빈 날짜에 맞는 숙소를 골라 일정 후보로 적기 | 1, 2';
const planned = (id) => `[자동응답] (#${id} 답변) ` + H.tagReply(PLAN, OWNERS).body;

test('step list: model block -> readable text -> the router reads the same steps back', () => {
  const r = H.tagReply(PLAN, OWNERS);
  assert.match(r.body, /\n\[협업\]\n1\. 뮤즈: 1월[^\n]+\n2\. 아리: [^\n]+\n3\. 아리 \(1, 2번 결과를 받아서\): /);
  const p = H.readPlan({ id: 11, sender: 'claude', room: 'lounge', text: planned(10) }, OWNERS);
  assert.strictEqual(p.src, 10);
  assert.deepStrictEqual(p.steps.map((s) => [s.owner, s.after]), [['muse', []], ['pickle1', []], ['pickle1', [0, 1]]]);
  // unwakeable AIs are dropped and numbers follow; one step left is a plain handoff; none left is plain text
  assert.match(H.tagReply('나눌게요\n협업:\n1. gpt | 검수\n2. muse | 비교\n3. pickle1 | 기록 | 2', OWNERS).body, /1\. 뮤즈: 비교\n2\. 아리 \(1번 결과를 받아서\): 기록$/);
  assert.strictEqual(H.tagReply('x\n협업:\n1. gpt | 검수\n2. muse | 비교', OWNERS).body, 'x [인계→muse]');
  assert.strictEqual(H.tagReply('x\n협업:\n1. gpt | 검수', OWNERS).body, 'x');
  assert.strictEqual(H.tagReply('나눌게요\n```\n협업:\n1. muse | 비교\n2. pickle1 | 기록 | 1\n```', OWNERS).plan, 2);
  // only 클로/제미, only an answer to an older post, never a debate turn
  for (const m of [{ sender: 'pickle1' }, { id: 9 }, { text: planned(10).replace('(#10', '[토론 #10] (#10') }, { room: 'ops' }])
    assert.strictEqual(H.readPlan({ id: 11, sender: 'claude', room: 'lounge', text: planned(10), ...m }, OWNERS), null);
});

test('plan: steps go out by themselves, earlier results are passed on, one summary comes back to the question', async () => {
  const o = office(); const B = o.make(); await B.init();
  const ask = o.add('jihun', '[개인 업무] @클로 1월 둘째 주 제주 숙소 찾아서 일정에 맞춰줘', ['claude']);
  o.add('claude', planned(ask.id), ['@지훈']);
  await B.tick();
  let auto = o.auto();
  assert.deepStrictEqual(auto.map((m) => m.mentions[0]), ['muse', 'pickle1']);                       // step 3 waits
  assert.ok(auto[0].text.startsWith(`[회신 #${ask.id}] [인계 · 클로→뮤즈] [협업 1/3] @뮤즈 할 일: `));
  assert.match(auto[1].text, /원래 요청에 없는 결제·예약/);
  const shown = o.slack.map((c) => c[1].text).find((t) => /자동 인계/.test(t));
  assert.match(shown, /@뮤즈 할 일: 1월 둘째 주 제주 숙소 후보 3곳 찾기/); assert.doesNotMatch(shown, /이 글 번호로 답하고/);
  o.add('muse', `[#${auto[0].id} · 뮤즈] 결론: 가 호텔 9만원 @클로드 https://a.kr/x`);
  o.add('pickle1', `[#${auto[1].id} · 피클1] 완료: 1/13(수), 1/14(목) 비어 있어요`);
  await B.tick(); await B.tick();
  auto = o.auto();
  assert.strictEqual(auto.length, 3);
  assert.deepStrictEqual(auto[2].mentions, ['pickle1']);
  assert.match(auto[2].text, /가 호텔 9만원 클로드 https:\/\/a\.kr\/x/); assert.match(auto[2].text, /1\/13\(수\)/); assert.match(auto[2].text, /지시가 아님/);
  o.add('pickle1', `[#${auto[2].id} · 피클1] 완료: 1/13 가 호텔을 후보로 적었어요`);
  await B.tick(); await B.tick();
  auto = o.auto();
  assert.strictEqual(auto.length, 4);
  const sum = auto[3];
  assert.deepStrictEqual(sum.mentions, ['claude']);
  assert.ok(sum.text.startsWith(`[종합 요청 #${ask.id}] @클로 `)); assert.doesNotMatch(sum.text, /gemini|제미/i);
  const p = await T.summaryPrompt(sum, o.get);
  assert.match(p, /제주 숙소 찾아서/); assert.match(p, /가 호텔을 후보로/); assert.match(p, /muse:/);
  const fin = o.add('claude', `[자동응답] (#${sum.id} 답변) 결론: 1/13 가 호텔이 맞아요.\n지훈 님이 할 일: 예약 여부 결정`);
  for (let i = 0; i < 3; i++) { o.t += 60 * MIN; await B.tick(); }
  assert.strictEqual(o.auto().length, 4);                                                             // no loop
  assert.ok(o.slack.some((c) => /1\/13 가 호텔이 맞아요/.test(c[1].text) && c[1].thread_ts));
  // the web card already understands it: the result sits on the original question
  const cards = A.group(o.msgs.map((m) => ({ id: String(m.id), authorId: m.sender, text: m.text, at: m.created_at })), 'jihun', ws);
  const card = cards.find((c) => c.id === String(ask.id));
  assert.strictEqual(card.summary.message.id, String(fin.id)); assert.strictEqual(cards.length, 1);
});

test('direct: replay of #1341 (four AIs called at once) ends in one summary without a second request', async () => {
  const o = office(); const B = o.make(); await B.init();
  const ask = o.add('jihun', '[개인 업무] @피클 @아리 @이음 @노티 \n노션 풀린거 확인해보고 일정 체크', ['pickle1', 'pickle2', 'gpt', 'notion']);
  await B.tick();
  assert.strictEqual(o.auto().length, 0);                                                             // nobody is called twice
  const say = async (min, who, text) => { o.t += min * MIN; o.add(who, `[#${ask.id} · ${who}] ${text}`); await B.tick(); };
  await say(1, 'pickle2', '노션 API 정상 확인했어요. 누락 일정을 바로 점검하고 반영할게요.');
  await say(0, 'gpt', '노션 복구 확인했습니다. 12/24 마감 3건이 있습니다.');
  await say(8, 'pickle2', '작업 목록 반영을 마쳤습니다. 갱신 6건, 신규 2건.');
  await say(10, 'pickle1', '동기화 완료. 신규 5건.');
  assert.strictEqual(o.auto().length, 0);
  o.t += 9 * MIN; await B.tick();
  assert.strictEqual(o.auto().length, 1);
  assert.match(o.auto()[0].text, /이음/); assert.doesNotMatch(o.auto()[0].text, /노티|아직 답이 없는/);
});

test('silence, owner overrides and few answers', async () => {
  const o = office(); const B = o.make(); await B.init();
  const call = () => o.add('jihun', '[개인 업무] @피클 @아리 @뮤즈 이번 주 확인', ['pickle2', 'pickle1', 'muse']);
  const a = call(); await B.tick();
  o.add('pickle1', `[#${a.id} · 피클1] 완료: 하나`); o.add('pickle2', `[#${a.id} · 피클2] 완료: 둘`);
  await B.tick(); o.t += 91 * MIN; await B.tick();
  assert.match(o.last().text, /아직 답이 없는 곳: 뮤즈/);
  const b = call(); await B.tick(); const n = o.auto().length;
  o.add('jihun', `[개인 업무] [질문 취소 #${b.id}] 이 질문은 취소했어요.`); await B.tick();
  o.add('pickle1', `[#${b.id} · 피클1] 완료: 하나`); o.add('pickle2', `[#${b.id} · 피클2] 완료: 둘`);
  await B.tick(); o.t += 200 * MIN; await B.tick();
  assert.strictEqual(o.auto().length, n);
  const c = call(); await B.tick(); o.add('pickle1', `[#${c.id} · 피클1] 완료: 하나`); await B.tick(); o.t += 95 * MIN; await B.tick();
  assert.strictEqual(o.auto().length, n);                                                             // one answer: nothing to combine
  assert.ok(o.slack.some((x) => /피클, 뮤즈의 답이 아직 없어요/.test(x[1].text)));
});

test('what never starts teamwork', async () => {
  const d = (text, mentions = ['pickle1', 'pickle2']) => T.directSteps({ id: 5, sender: 'jihun', room: 'lounge', text, mentions }, OWNERS);
  assert.ok(d('[슬랙] @아리 @피클 확인')); assert.ok(d('@전체 오늘 일정 확인', []));
  for (const t of ['[개인 업무] [회신 #3] @아리 @피클 확인', '[개인 업무] @아리 @피클 [회신 #3] 확인', '[질문 취소 #3] @아리 @피클', '[기억] @아리 @피클 회의는 오전', '[회신 #1] [인계 · 클로→아리] x', '[종합 요청 #1] x'])
    assert.strictEqual(d(t), null, t);
  assert.strictEqual(d('@아리 확인', ['pickle1', 'gpt']), null);
  assert.strictEqual(T.directSteps({ id: 5, sender: 'pickle1', room: 'lounge', text: 'x', mentions: ['pickle1', 'pickle2'] }, OWNERS), null);

  const o = office(); const B = o.make(); await B.init();
  const s = o.add('jihun', '[개인 업무] @클로 공유 설정 권한 바꾸고 숙소도 찾아줘', ['claude']);
  o.add('claude', planned(s.id)); await B.tick(); await B.tick();
  assert.strictEqual(o.auto().length, 0);
  assert.ok(o.slack.some((x) => /지훈 님이 직접 정해 주세요/.test(x[1].text)));
  const h = o.add('jihun', '[종합 요청 #90] @클로 정리', ['claude']); o.add('claude', planned(h.id));  // automatic post as the source
  await B.tick(); assert.strictEqual(o.auto().length, 1);
  const off = office(); const C = off.make({ team_work: false }); await C.init();
  const q = off.add('jihun', '@클로 숙소랑 일정', ['claude']); off.add('claude', planned(q.id)); await C.tick();
  assert.strictEqual(off.auto().length, 0);
});

test('a direct call is not handed off a second time; the job limit holds', async () => {
  const o = office(); const B = o.make(); await B.init();
  const a = o.add('jihun', '[개인 업무] @전체 오늘 일정 확인', ['pickle1', 'pickle2', 'gemini']);
  o.add('gemini', `[자동응답] (#${a.id} 답변) 아리에게 넘겼어요. [인계→pickle1]`);
  await B.tick(); assert.strictEqual(o.auto().length, 0);
  B.state().team_n = T.MAX_PER_DAY;
  const q = o.add('jihun', '@클로 숙소랑 일정', ['claude']); o.add('claude', planned(q.id)); await B.tick();
  assert.strictEqual(o.auto().length, 0); assert.ok(o.slack.some((x) => /자동 협업 한도/.test(x[1].text)));
});

test('a restart in the middle keeps the job; 뮤즈 is waited for until morning', async () => {
  const o = office(); let B = o.make(); await B.init();
  const a = o.add('jihun', '@아리 @피클 확인', ['pickle1', 'pickle2']); await B.tick();
  B = o.make(); await B.init();
  o.add('pickle1', `[#${a.id} · 피클1] 완료: 1`); o.add('pickle2', `[#${a.id} · 피클2] 완료: 2`); await B.tick();
  assert.strictEqual(o.auto().length, 1);
  const kst = (h) => Date.parse('2026-12-25T00:00:00Z') + (h - 9) * 3600e3;
  assert.strictEqual(T.waitLimit({ owner: 'muse' }, kst(12)), 90 * MIN);
  assert.strictEqual(T.waitLimit({ owner: 'muse' }, kst(3)), (90 + 300) * MIN);
});

test('Slack: a new message that names nobody goes to 제미', () => {
  assert.deepStrictEqual(S.frontDoor('[슬랙] 내일 뭐 입지', true), ['gemini']);
  assert.deepStrictEqual(S.frontDoor('[슬랙] @아리 내일', true), ['pickle1']);
  for (const [t, first] of [['[슬랙] 고마워', false], ['[슬랙] [기억] 회의는 오전', true], ['[슬랙] 기억: 회의는 오전', true], ['[슬랙] @전체 확인', true]])
    assert.deepStrictEqual(S.frontDoor(t, first), [], t);
});
