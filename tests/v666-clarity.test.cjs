'use strict';
// V6.66 계약 — 공유 채팅(라운지) 검색 필터 칩 줄바꿈, 761~861px 공유 채팅 창 왼쪽 잘림,
// 좁은 폰 짧은 화면(≤600px×≤700px)에서 작성칸이 하단 탭바 위에 다 보이게.
// Run: node --test tests/v666-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-666-fit.css');
const HTML = read('index.html');

test('V6.66 스타일은 v6-chat-space.css 뒤에 한 번만 싣는다', () => {
  assert.equal(HTML.split('css/v6-666-fit.css?v=666').length - 1, 1, 'index.html 에 한 번');
  assert.ok(HTML.indexOf('css/v6-666-fit.css?v=666') > HTML.indexOf('css/v6-chat-space.css?v=1'), 'V6 채팅 공간 규칙 뒤');
  assert.ok(HTML.indexOf('css/v6-666-fit.css?v=666') > HTML.indexOf('css/v6-665-fit.css?v=665'), 'V6.65 스타일 뒤');
  assert.ok(HTML.indexOf('css/v6-666-fit.css?v=666') < HTML.indexOf('</head>'), 'head 안');
  assert.equal(CSS.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.66 검색 필터 칩 줄은 가로 스크롤 대신 줄바꿈해 칩이 잘리지 않는다', () => {
  assert.match(CSS, /html\.hq-shell56 \.lq-search__chips\{flex-wrap:wrap;overflow-x:visible;row-gap:4px\}/);
  // 원래 가로 스크롤 규칙(번들 소스)은 그대로 두고 덮는다
  assert.match(read('css/hq-v623-search.css'), /\.lq-search__chips\{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;padding-bottom:1px\}/);
  // 칩 높이·터치 크기(26px, WCAG 2.5.8 24px 이상)는 바꾸지 않는다
  assert.match(read('css/hq-v623-search.css'), /\.lq-chip\{[\s\S]*?height:26px/);
  assert.doesNotMatch(CSS, /\.lq-chip\{[^}]*height:/);
});

test('V6.66 761px 이상 공유 채팅 창은 남은 폭(100vw - 개인 채팅 칸 - 12px) 안에 들어간다', () => {
  const wide = CSS.match(/@media \(min-width:761px\)\{([\s\S]*?)\n\}/);
  assert.ok(wide, '761px 이상 블록');
  const body = wide[1];
  assert.match(body, /html\.hq-shell56\.hq-v5-active #hqWorkspaceDialog\[open\]:has\(#panel\),\n  html\.hq-shell56\.hq-v5-active #hqWorkspaceDialog\[open\]:has\(#homePersonalChat\)\{/);
  assert.match(body, /width:min\(510px,calc\(100vw - var\(--shell-chat-w\) - 12px\)\)/);
  assert.doesNotMatch(body, /height:|margin:|overflow:/, '창 높이·여백·스크롤은 건드리지 않는다');
  // V5 시절 고정 폭 규칙(번들)은 원문 그대로 둔다
  assert.match(read('css/hq-office-core-v6.css'), /html\.hq-v5-active #hqWorkspaceDialog:has\(#homePersonalChat\),html\.hq-v5-active #hqWorkspaceDialog:has\(#panel\)\{width:min\(510px,96vw\)/);
  // 600px 이하 폰 규칙(98vw)과 섞이지 않는다
  assert.doesNotMatch(CSS, /@media \(max-width:600px\)\{[\s\S]*?hqWorkspaceDialog/);
});

test('V6.66 좁은 폰의 짧은 화면(≤600px·높이 ≤700px)에서만 배너·검색·작성칸을 압축한다', () => {
  const narrow = CSS.match(/@media \(max-width:600px\) and \(max-height:700px\)\{([\s\S]*?)\n\}/);
  assert.ok(narrow, '좁은 폰·짧은 화면 블록');
  const body = narrow[1];
  assert.match(body, /#viewChat \.ro-banner\{flex-wrap:nowrap;align-items:center;margin:4px 8px 0;padding:6px 8px\}/);
  assert.match(body, /#viewChat \.ro-banner__tx\{flex:1 1 0;min-width:0\}/);
  assert.match(body, /#viewChat \.ro-banner \.btn\{flex:0 0 auto;margin-top:0;width:auto;padding:0 8px\}/);
  assert.match(body, /#viewChat \.lq-search\{padding:5px 7px;gap:4px\}/);
  assert.match(body, /#viewChat \.lq-search__field\{flex:1 1 120px\}/);
  assert.match(body, /#viewChat \.lq-chip\{padding:0 6px\}/);
  assert.match(body, /#panel #composer\{padding-block:4px\}/);
  assert.match(body, /#panel #chatScroll\{min-height:0\}/);
  // V6.65 멘션 칩(.quick)·카드 규칙은 건드리지 않는다
  assert.doesNotMatch(body, /\.quick|\.tcard|mentionBtns/);
  // 높이 700px 초과(360×780·390×844)나 넓은 화면에는 적용되지 않는다(max-height 가드)
  assert.doesNotMatch(CSS, /@media \(max-width:600px\)\{[^}]*min-height:0/);
});
