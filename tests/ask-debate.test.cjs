const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
global.HQWorkspace = require('../js/hq-workspace-v32.js');
const C = require('../js/hq-ask-cards-v61.js');
const P = require('../integrations/responders/peer-gate.js');

test('debate draft names both AIs in order and the server picks the same opener', () => {
  const d = C.debateDraft({ id: '10' }, ['gemini', 'claude']);
  assert.match(d, /^\[토론 #10 · Gemini→Claude\] /);
  const sent = { id: 12, sender: 'jihun', room: 'lounge', text: '[개인 업무] @클로드 @제미나이 ' + d };
  const s = P.ownerStart(sent, 'gemini');
  assert.deepStrictEqual([s.root, s.opener, s.partner, s.mine], [10, 'gemini', 'claude', true]);
  assert.strictEqual(P.ownerStart(sent, 'claude').mine, false);
});

test('debate starter and AI turns file under the original question card', () => {
  const msgs = [
    { id: '10', authorId: 'jihun', text: '[개인 업무] @클로드 @제미나이 점심 뭐 먹지' },
    { id: '11', authorId: 'claude', text: '[자동응답] (#10 답변) 김치찌개' },
    { id: '12', authorId: 'jihun', text: '[개인 업무] @클로드 @제미나이 ' + C.debateDraft({ id: '10' }, ['claude', 'gemini']) },
    { id: '13', authorId: 'claude', text: '[자동응답] [토론 #10] (#12 답변) 저는 국밥' },
    { id: '14', authorId: 'gemini', text: '[자동응답] [토론 #10] (#13 답변) 반대, 샐러드' },
  ];
  const cards = C.group(msgs, 'jihun', HQWorkspace);
  assert.strictEqual(cards.length, 1);
  const c = cards[0];
  assert.strictEqual(c.debate.turns, 2);
  assert.deepStrictEqual(c.entries.map((e) => e.kind + (e.debate ? '*' : '')), ['answer', 'debate', 'answer*', 'answer*']);
  assert.strictEqual(c.entries[2].text, '저는 국밥', 'both labels are stripped from a debate turn');
  assert.ok(!/토론 #/.test(c.entries[1].text), 'starter tag hidden in the card');
});

test('app wires the debate picker and the bulk tidy with a confirm step and undo', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(app, /data-ask-debate="/);
  assert.match(app, /HQAskCards\.debateDraft\(/);
  assert.match(app, /data-ask-bulk="ask"/);
  assert.match(app, /data-ask-bulk="go"/);
  assert.match(app, /data-ask-bulk="undo"/);
  assert.match(html, /id="homeAskBulk"/);
});
