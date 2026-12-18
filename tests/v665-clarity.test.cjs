'use strict';
// V6.65 계약 — 카드 hover 테두리, 호버/초점 때 상태 칩·단계 버튼 줄 겹침 해소, 좁은 화면 공유 채팅 멘션 칩.
// Run: node --test tests/v665-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-665-fit.css');

test('V6.65 스타일은 V6.64 뒤에 한 번만 싣는다', () => {
  const html = read('index.html');
  assert.equal(html.split('css/v6-665-fit.css?v=665').length - 1, 1, 'index.html 에 한 번');
  assert.ok(html.indexOf('css/v6-665-fit.css?v=665') > html.indexOf('css/v6-664-fit.css?v=664'), 'V6.64 스타일 뒤');
  assert.ok(html.indexOf('css/v6-665-fit.css?v=665') < html.indexOf('css/hq-common-v618.css'), '공통 규칙 앞');
  assert.ok(html.indexOf('css/v6-665-fit.css?v=665') < html.indexOf('css/v6-chat-space.css'), '채팅 공간 규칙 앞');
  assert.equal(CSS.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.65 카드 hover 테두리도 셸의 카드 테두리 규칙을 이기는 선택자다', () => {
  // 라이브 셸: html.hq-shell56 #hqWorkspaceBody :is(.tcard,…){border-color:var(--g-sep)} — (1,2,1)
  assert.match(read('css/hq-design-v63.css'), /html\.hq-shell56 #hqWorkspaceBody :is\(\.tcard,/);
  const rule = CSS.match(/html\.hq-shell56 #hqWorkspaceBody \.tcard:hover,[\s\S]{0,80}html\.hq-shell56 #hqWorkspaceDialog \.tcard:hover\{([^}]*)\}/);
  assert.ok(rule, 'hover 테두리 규칙');
  assert.match(rule[1], /border-color:rgba\(141,171,209,\.[34]4?\)/);
  // 기존 styles.css 의 hover 규칙(0,2,0)은 그대로 둔다
  assert.match(read('css/styles.css'), /\.tcard:hover\{border-color:rgba\(141,171,209,\.34\);transform:translateY\(-1px\)\}/);
  // V6.64 초점 테두리 규칙도 그대로
  assert.match(read('css/v6-664-fit.css'), /html\.hq-shell56 #hqWorkspaceBody \.tcard:focus-within,/);
});

test('V6.65 넓은 화면에서만 호버/초점 때 상태 칩이 단계 버튼 줄 폭만큼 자리를 비운다', () => {
  const wide = CSS.match(/@media \(min-width:761px\)\{([\s\S]*?)\n\}/);
  assert.ok(wide, '넓은 화면 미디어 블록');
  const body = wide[1];
  assert.match(body, /\.lane--todo\{--v665-act:109px\}/);
  assert.match(body, /\.lane--doing\{--v665-act:136px\}/);
  assert.match(body, /\.lane--done\{--v665-act:83px\}/);
  const rule = body.match(/\.tcard:is\(:hover,:focus-within\) \.tcard__v6 \.v6-ev\{([^}]*)\}/);
  assert.ok(rule, '칩 자리 비우기 규칙');
  assert.match(rule[1], /display:inline-block/);
  assert.match(rule[1], /text-overflow:ellipsis/);
  assert.match(rule[1], /max-width:calc\(100% - var\(--v665-act,136px\)\)/);
  assert.match(body, /\.tcard:is\(:hover,:focus-within\) \.tcard__v6 \.v6-ev i\{[^}]*display:inline-block[^}]*margin-right:5px/);
  // 로컬(데모) 모드의 삭제 ✕ 버튼(24px+3px) 자리까지 비운다
  assert.match(body, /:has\(\.tcard__actions \[data-act=del\]\)[^{]*\{[^}]*max-width:calc\(100% - var\(--v665-act,136px\) - 27px\)/);
  // 폰 배치(≤760px)는 건드리지 않는다 — 넓은 화면 블록 안에 폰 규칙이 없다
  assert.doesNotMatch(body, /max-width:760px/);
  assert.doesNotMatch(CSS, /\.tcard\{[^}]*\}/, '카드 기본 배치·높이 규칙은 바꾸지 않는다');
});

test('V6.65 좁은 화면 공유 채팅 멘션 칩은 자기 줄을 쓰고 높이 24px 이상이다', () => {
  const narrow = CSS.match(/@media \(max-width:760px\)\{([\s\S]*?)\n\}/);
  assert.ok(narrow, '좁은 화면 미디어 블록');
  const body = narrow[1];
  assert.match(body, /#composer \.composer__top \.quick\{flex:1 1 100%;order:2;flex-wrap:wrap;overflow-x:visible\}/);
  assert.match(body, /#composer \.composer__top \.quick button\{height:24px;min-height:24px\}/);
  assert.match(body, /#composer \.composer__top \.sender\{flex:1 1 0;min-width:0;max-width:100%\}/);
  assert.match(body, /#composer \.composer__top \.sender select\{min-width:0;max-width:100%\}/);
  assert.match(body, /#composer \.composer__top #notionWorkspaceSet\{order:1;flex:none\}/);
  // 360px 이하에서는 칩 7개가 한 줄에 들어가게 간격·좌우 여백만 줄인다
  const tiny = CSS.match(/@media \(max-width:360px\)\{([\s\S]*?)\n\}/);
  assert.ok(tiny, '360px 이하 블록');
  assert.match(tiny[1], /\.quick\{gap:2px\}/);
  assert.match(tiny[1], /\.quick button\{padding:0 3px\}/);
  // 넓은 화면용 칩 자리 비우기 규칙이 좁은 화면 블록에 섞이지 않는다
  assert.doesNotMatch(body, /v6-ev/);
});
