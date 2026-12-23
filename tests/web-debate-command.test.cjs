const test = require('node:test');
const assert = require('node:assert');
const ws = require('../js/hq-workspace-v32.js');
const cards = require('../js/hq-ask-cards-v61.js');
const P = require('../integrations/responders/peer-gate.js');

test('"토론 @A @B 주제" in the web panel opens a debate in the named order', () => {
  assert.deepStrictEqual(cards.debateCommand('토론 @클로 @제미 주간 리뷰는 언제가 좋을까', ws), { order: ['claude', 'gemini'], topic: '주간 리뷰는 언제가 좋을까' });
  assert.deepStrictEqual(cards.debateCommand('토론: @제미나이 @클로드 클로드 요금제 바꿀까', ws), { order: ['gemini', 'claude'], topic: '클로 요금제 바꿀까' });
  for (const s of ['@클로 @제미 점심 뭐 먹지', '토론 @클로 이거 어때', '토론회 @클로 @제미 준비', '토론 주제 추천해 줘']) assert.strictEqual(cards.debateCommand(s, ws), null, s);
  assert.throws(() => cards.debateCommand('토론 @클로 @제미', ws), /주제/);
  assert.throws(() => cards.debateCommand('토론 @클로 @이음 점심', ws), /클로와 제미/);
});

test('the start post is one the responders accept, and the topic post wakes nobody', () => {
  const d = cards.debateCommand('토론 @제미 @클로 클로드 요금제', ws);
  assert.doesNotMatch(d.topic, /claude|클로드|gemini|제미나이|제미니/i);
  const text = ws.personalMultiPayload(cards.debateDraft({ id: '10' }, d.order), d.order);
  const s = P.ownerStart({ id: 11, sender: 'jihun', room: 'lounge', text }, 'gemini');
  assert.deepStrictEqual(s, { root: 10, opener: 'gemini', partner: 'claude', mine: true });
});
