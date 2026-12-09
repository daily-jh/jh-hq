const test = require('node:test');
const assert = require('node:assert');
global.HQWorkspace = require('../js/hq-workspace-v32.js');
const Cards = require('../js/hq-ask-cards-v61.js');

test('server auto-replies "[자동응답] (#id 답변)" attach to the owner question', () => {
  const ws = global.HQWorkspace;
  assert.deepStrictEqual(ws.replyRefs('[자동응답] (#1099 답변) 확인'), ['1099']);
  assert.deepStrictEqual(ws.replyRefs('[자동응답·Gemini] (#7 답변) ok'), ['7']);
  const msgs = [
    { id: '1099', authorId: 'jihun', text: '[개인 업무] @GPT @제미나이 @클로드 테스트' },
    { id: '1100', authorId: 'claude', text: '[자동응답] (#1099 답변) Claude 정상 수신' },
    { id: '1101', authorId: 'gemini', text: '[자동응답] (#1099 답변) 확인했습니다' },
  ];
  const c = Cards.group(msgs, 'jihun', ws)[0];
  assert.deepStrictEqual(c.answers.map(a => a.message.authorId).sort(), ['claude', 'gemini']);
  assert.strictEqual(c.answers.find(a => a.message.authorId === 'claude').text, 'Claude 정상 수신');
});
