'use strict';
// 2026-12-10 call names: 아리=pickle1, 피클=pickle2, 클로=claude, 이음=gpt, 제미=gemini, 노티=notion.
// Old names must keep working.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const S = require('../integrations/slack/slack-bridge.js');

// db.js runs only in the browser; lift the one function that builds structured mentions (what responders read).
const src = fs.readFileSync(path.join(__dirname, '../js/db.js'), 'utf8');
const body = /OfficeApiAdapter\.prototype\._mentionIds = (function \(text\) \{[\s\S]*?\n  \});/.exec(src)[1];
const webIds = new Function('return ' + body)();

const cases = [
  ['@아리 일정 봐줘', ['pickle1']], ['@피클1 일정', ['pickle1']],
  ['@피클 검수해줘', ['pickle2']], ['@피클2 검수', ['pickle2']],
  ['@클로 고쳐줘', ['claude']], ['@클로드 고쳐줘', ['claude']],
  ['@이음 정리', ['gpt']], ['@GPT 정리', ['gpt']], ['@지피티 정리', ['gpt']],
  ['@제미 찾아줘', ['gemini']], ['@제미나이 찾아줘', ['gemini']],
];

test('web composer turns new and old call names into the same ids', () => {
  for (const [text, ids] of cases) assert.deepEqual(webIds(text), ids, text);
  assert.deepEqual(webIds('@노티 기록'), ['notion']);
  assert.deepEqual(webIds('@아리 @피클 같이'), ['pickle1', 'pickle2']);
});

test('slack bridge turns new and old call names into the same ids', () => {
  for (const [text, ids] of cases) assert.deepEqual(S.mentionsOf(text), ids, text);
  assert.deepEqual(S.mentionsOf('@노티 기록'), ['notion']);
});

test('new short names need an @ in Slack so ordinary words do not call anyone', () => {
  assert.deepEqual(S.mentionsOf('피클 먹고 싶다'), []);
  assert.deepEqual(S.mentionsOf('이음새 확인'), []);
  assert.deepEqual(S.mentionsOf('아리송하네'), []);
});

test('slack debate accepts new names but keeps English wire names for the responders', () => {
  const d = S.debateCommand('토론 @클로 @제미 점심 메뉴');
  assert.deepEqual([d.opener, d.partner, d.topic], ['claude', 'gemini', '점심 메뉴']);
});

// 2026-12-10: the web 질문창 sends with @mentions alone; no need to tick 담당 비서 first.
const vm = require('vm');
const g = { console }; g.globalThis = g; g.window = g;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/hq-workspace-core-v6.js'), 'utf8'), g);
const W = g.HQWorkspace;

test('web 질문창: @mention alone picks the AI', () => {
  assert.equal(W.personalMultiPayload('@클로 하이', []), '[개인 업무] @클로 하이');
  assert.equal(W.personalMultiPayload('@클로드 @제미 하이', ['claude']), '[개인 업무] @클로드 @제미 하이');
  // a pre-ticked AI that is not mentioned is dropped: the mention wins
  assert.equal(W.personalMultiPayload('@제미 하이', ['gpt']), '[개인 업무] @제미 하이');
  assert.deepEqual(Array.from(W.mentionedAccounts('@아리 @피클 @이음 @노티')), ['pickle1', 'pickle2', 'gpt', 'notion']);
  assert.throws(() => W.personalMultiPayload('하이', []), /멘션하거나 담당 비서를 선택/);
});
