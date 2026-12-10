const test = require('node:test');
const assert = require('node:assert');
const P = require('../integrations/responders/peer-gate.js');

const base = [{ id: 10, sender: 'jihun', room: 'lounge', text: 'topic' }];
const get = (extra) => async () => base.concat(extra || []);
const msg = (o) => ({ id: 20, sender: 'pickle1', room: 'lounge', mentions: ['claude'], text: '[토론 #10] 의견 줘', ...o });

test('admits a tagged, single-mention message from another AI about a jihun topic', async () => {
  const st = {}; const m = msg();
  assert.strictEqual(await P.admit(m, 'claude', st, get()), true);
  assert.strictEqual(m.peer_root, 10);
  assert.strictEqual(st.peer_topics[10], 1);
});

test('accepts the [자동응답] tag before the topic tag', async () => {
  const m = msg({ sender: 'gemini', text: '[자동응답] [토론 #10] (#15 답변) 동의' });
  assert.strictEqual(await P.admit(m, 'claude', {}, get()), true);
});

test('fails closed on every wrong shape', async () => {
  const st = () => ({});
  assert.strictEqual(await P.admit(msg({ sender: 'claude' }), 'claude', st(), get()), false, 'self');
  assert.strictEqual(await P.admit(msg({ sender: 'jihun' }), 'claude', st(), get()), false, 'owner uses normal path');
  assert.strictEqual(await P.admit(msg({ sender: 'notion' }), 'claude', st(), get()), false, 'unknown sender');
  assert.strictEqual(await P.admit(msg({ mentions: ['claude', 'gemini'] }), 'claude', st(), get()), false, 'two targets');
  assert.strictEqual(await P.admit(msg({ mentions: ['all'] }), 'claude', st(), get()), false, 'all');
  assert.strictEqual(await P.admit(msg({ room: 'ops' }), 'claude', st(), get()), false, 'room');
  assert.strictEqual(await P.admit(msg({ text: '의견 줘' }), 'claude', st(), get()), false, 'no tag');
  assert.strictEqual(await P.admit(msg({ text: '[토론 #99] x' }), 'claude', st(), get()), false, 'topic not by jihun');
  assert.strictEqual(await P.admit(msg({ text: '[토론 #20] x' }), 'claude', st(), get()), false, 'topic not earlier');
  assert.strictEqual(await P.admit(msg(), 'pickle1', st(), get()), false, 'not a responder');
  assert.strictEqual(await P.admit(msg(), 'claude', st(), async () => { throw new Error('x'); }), false, 'lookup failure');
});

test('chain ends by hop budget and per-topic cap', async () => {
  const chain = [];
  for (let i = 11; i < 11 + P.MAX_HOPS + 1; i++) chain.push({ id: i, sender: 'gemini', room: 'lounge', text: '[토론 #10] x' });
  assert.strictEqual(await P.admit(msg({ id: 30 }), 'claude', {}, get(chain)), false);
  const st = {};
  for (let i = 0; i < P.MAX_PER_TOPIC; i++) assert.strictEqual(await P.admit(msg({ id: 20 + i }), 'claude', st, get()), true);
  assert.strictEqual(await P.admit(msg({ id: 40 }), 'claude', st, get()), false);
});

test('daily cap resets next day', async () => {
  const st = { peer_day: '2026-12-10', peer_n: P.MAX_PER_DAY };
  const day1 = () => new Date('2026-12-10T05:00:00Z'), day2 = () => new Date('2026-12-11T05:00:00Z');
  assert.strictEqual(await P.admit(msg(), 'claude', st, get(), day1), false);
  assert.strictEqual(await P.admit(msg(), 'claude', st, get(), day2), true);
});

test('owner-started debate: first named AI opens, second is the partner', () => {
  const s = { id: 30, sender: 'jihun', room: 'lounge', mentions: ['@클로드', '@제미나이'], text: '[개인 업무] @클로드 @제미나이 [토론 #10 · Claude→Gemini] 서로 의견 나눠 주세요' };
  assert.deepStrictEqual(P.ownerStart(s, 'claude'), { root: 10, opener: 'claude', partner: 'gemini', mine: true });
  assert.strictEqual(P.ownerStart(s, 'gemini').mine, false);
  const g = { ...s, text: '[토론 #10 · 제미나이→클로드] x' };
  assert.strictEqual(P.ownerStart(g, 'gemini').mine, true);
  assert.strictEqual(P.ownerStart(g, 'gemini').partner, 'claude');
});

test('owner start fails closed on wrong shapes', () => {
  const s = (o) => ({ id: 30, sender: 'jihun', room: 'lounge', text: '[토론 #10 · Claude→Gemini] x', ...o });
  assert.strictEqual(P.ownerStart(s({ sender: 'gpt' }), 'claude'), null, 'not the owner');
  assert.strictEqual(P.ownerStart(s({ room: 'ops' }), 'claude'), null, 'room');
  assert.strictEqual(P.ownerStart(s({ text: '[토론 #10] x' }), 'claude'), null, 'plain AI tag');
  assert.strictEqual(P.ownerStart(s({ text: '[토론 #10 · Claude] x' }), 'claude'), null, 'one AI only');
  assert.strictEqual(P.ownerStart(s({ text: '[토론 #30 · Claude→Gemini] x' }), 'claude'), null, 'topic not earlier');
  assert.strictEqual(P.parse({ ...s(), mentions: ['claude'] }, 'claude'), null, 'gate ignores the owner starter');
});

test('topic line quotes the topic post and names the partner', async () => {
  const line = await P.topicLine({ peer_root: 10, peer_to: 'gemini' }, async () => [{ id: 10, sender: 'jihun', text: '[개인 업무] 점심 메뉴' }]);
  assert.match(line, /토론 #10 \(주제: 점심 메뉴\)/);
  assert.match(line, /상대는 gemini/);
  assert.strictEqual(await P.topicLine({}, async () => []), '');
  assert.match(await P.topicLine({ peer_root: 10, sender: 'claude' }, async () => { throw new Error('x'); }), /상대는 claude/);
});
