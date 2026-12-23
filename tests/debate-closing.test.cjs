const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createResponder, resetAt } = require('../integrations/responders/responder-core.js');
const P = require('../integrations/responders/peer-gate.js');
const C = require('../integrations/responders/office-context.js');

// Two real responder loops on one fake office. say(me, m) is the model.
async function debate(say) {
  const msgs = [{ id: 1, sender: 'jihun', room: 'lounge', text: '점심 뭐 먹지', mentions: [] }];
  const statuses = [];
  const office = async (method, p, body) => {
    if (method === 'POST') { const m = { id: msgs.length + 1, ...body }; msgs.push(m); return m; }
    const q = new URL('http://x' + p).searchParams, n = Number(q.get('limit') || 100);
    return q.get('since') !== null ? msgs.filter((m) => m.id > Number(q.get('since'))).slice(0, n) : msgs.slice(-n);
  };
  const seen = [];
  const mk = (me) => createResponder({
    me, label: me, office, maxPerMin: 99, maxPerDay: 99, stateFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-')), 's.json'),
    fallbackWhere: 'x', log() {}, sleep: async () => {}, backoff: [],
    shouldAnswer: (m) => { const d = P.ownerStart(m, me); if (!d || !d.mine) return false; m.peer_root = d.root; m.peer_to = d.partner; return true; },
    admit: (m, st) => P.admit(m, me, st, (u) => office('GET', u)),
    generate: async (m) => { seen.push({ me, line: await P.topicLine(m, (u) => office('GET', u)) }); return say(me, m); },
    setStatus: async (s, t) => { statuses.push([me, t]); },
  });
  const rs = [mk('claude'), mk('gemini')];
  for (const r of rs) await r.init();
  msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: '[토론 #1 · Claude→Gemini] 토론해 주세요', mentions: ['claude', 'gemini'] });
  for (let i = 0; i < 20; i++) for (const r of rs) await r.tick();
  return { posts: msgs.slice(2), seen, statuses };
}

test('a debate that never agrees ends on post 6 with one conclusion for the owner', async () => {
  const { posts, seen } = await debate(async () => '반박해요');
  assert.strictEqual(posts.length, P.MAX_HOPS);
  assert.match(posts[5].text, /^\[자동응답\] \[토론 #1\] \(#\d+ 답변\) 결론: 반박해요/);
  assert.deepStrictEqual(posts[5].mentions, ['@지훈']);
  assert.ok(posts.slice(0, 5).every((m) => m.mentions.length === 1 && /^(claude|gemini)$/.test(m.mentions[0])));
  assert.match(seen[5].line, /마지막 차례[\s\S]*결론:[\s\S]*갈린 점:[\s\S]*다음 할 일:/);
  assert.match(seen[0].line, /"결론:"으로 시작하지 마/);
});

test('early agreement ends the debate, but not before both sides spoke', async () => {
  const { posts } = await debate(async () => '결론: 국밥');
  assert.strictEqual(posts.length, 3);
  assert.deepStrictEqual(posts[2].mentions, ['@지훈']);
});

test('when one side fails the other wraps up alone; two failures still stop', async () => {
  const quota = () => { throw new Error("You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)"); };
  const one = await debate(async (me) => (me === 'gemini' ? quota() : '국밥'));
  assert.strictEqual(one.posts.length, 3);
  assert.match(one.seen[2].line, /혼자 마무리/);
  assert.match(one.posts[2].text, /결론: 국밥/);
  const both = await debate(async () => quota());
  assert.strictEqual(both.posts.length, 2);
  assert.deepStrictEqual(both.posts[1].mentions, ['@지훈']);
  assert.doesNotMatch(both.posts[1].text, /결론:/);
});

test('a failed sixth post still gets a conclusion from the other side', async () => {
  let n = 0;
  const { posts } = await debate(async () => { if (++n === 6) throw new Error('fetch failed'); return '의견'; });
  assert.strictEqual(posts.length, 7);
  assert.match(posts[6].text, /결론: 의견/);
});

test('reset time becomes a KST instant, across the year end too', () => {
  const at = (s, now) => resetAt(new Error(s), new Date(now)).toISOString();
  assert.strictEqual(at('resets Dec 15, 6pm (Asia/Seoul)', '2026-12-14T00:00:00Z'), '2026-12-15T09:00:00.000Z');
  assert.strictEqual(at('resets Jan 2, 9:30am (Asia/Seoul)', '2026-12-30T00:00:00Z'), '2027-01-02T00:30:00.000Z');
  assert.strictEqual(at('resets 3am (Asia/Seoul)', '2026-12-30T20:00:00Z'), '2026-12-31T18:00:00.000Z');
  assert.strictEqual(at('resets 12am (Asia/Seoul)', '2026-12-30T10:00:00Z'), '2026-12-30T15:00:00.000Z');
  assert.strictEqual(resetAt(new Error('429'), new Date()), null);
});

test('status shows the real stop reason and clears itself after the reset time', async () => {
  let t = Date.parse('2026-12-14T00:00:00Z'), fail = true;
  const msgs = [{ id: 1, sender: 'jihun', room: 'lounge', text: 'x' }], shown = [];
  const office = async (method, p, body) => {
    if (method === 'POST') { msgs.push({ id: msgs.length + 1, ...body }); return {}; }
    const q = new URL('http://x' + p).searchParams;
    return q.get('since') !== null ? msgs.filter((m) => m.id > Number(q.get('since'))) : msgs.slice(-1);
  };
  const R = createResponder({ me: 'claude', label: 'Claude', office, maxPerMin: 9, maxPerDay: 9, fallbackWhere: 'x', log() {}, backoff: [],
    stateFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-')), 's.json'), now: () => new Date(t), idleText: '대기 중',
    shouldAnswer: (m) => m.sender === 'jihun', setStatus: async (s, x) => { shown.push(x); },
    generate: async () => { if (fail) throw new Error("You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)"); return 'ok'; } });
  await R.init();
  msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: 'a' });
  await R.tick();
  assert.strictEqual(shown.at(-1), '멈춤 · 제공사 사용 한도 초과 · 12/15 오후 6시에 다시 열림 · 그동안은 제미를 불러 주세요');
  const n = shown.length; await R.tick(); assert.strictEqual(shown.length, n);
  t = Date.parse('2026-12-15T09:00:00Z'); await R.tick();
  assert.strictEqual(shown.at(-1), '대기 중');
  fail = false; msgs.push({ id: msgs.length + 1, sender: 'jihun', room: 'lounge', text: 'b' });
  await R.tick();
  assert.strictEqual(shown.at(-1), '대기 중 · 마지막 답 12/15 18:00');
});

test('schedule posts stay out of the Gemini prompt; job and contest deadlines reach Claude', () => {
  const h = (sender, text) => C.hasSchedule({ sender, text });
  assert.ok(h('pickle1', '[일일 보고 · x] 2027-01-06 아침 브리핑'));
  assert.ok(h('claude', '[자동응답] (#5 답변) 오늘 일정은 14시 면담이에요'));
  assert.ok(!h('jihun', '오늘 14시 일정 뭐야?'));
  assert.ok(!h('gpt', 'PR 검토 의견입니다'));
  const brief = '[일일 보고 · x] 아침 브리핑\n■ 오늘 일정\n- 14:00 면담\n■ 로또 · 이직 · 공모전\n- 예치금 1원\n- 이직: A기관 오늘 마감\n- 공모전: B 1/7 마감\n■ 메일\n- 광고 마감';
  const s = C.pickSections(brief);
  assert.match(s, /A기관[\s\S]*B 1\/7/); assert.doesNotMatch(s, /예치금|광고/);
});
