'use strict';
// V6.67 계약 — 일상 보고 작성줄(폰·태블릿 대화창) 두 줄 배치, 넓은 화면 공유 채팅 멘션 칩 24px,
// 남은 24px 미만 버튼(업무 카드 제목 버튼·자료실 첨부 「열기」).
// Run: node --test tests/v667-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-667-fit.css');
const HTML = read('index.html');

test('V6.67 스타일은 v6-666-fit.css 뒤에 한 번만 싣는다', () => {
  assert.equal(HTML.split('css/v6-667-fit.css?v=667').length - 1, 1, 'index.html 에 한 번');
  assert.ok(HTML.indexOf('css/v6-667-fit.css?v=667') > HTML.indexOf('css/v6-666-fit.css?v=666'), 'V6.66 스타일 뒤');
  assert.ok(HTML.indexOf('css/v6-667-fit.css?v=667') > HTML.indexOf('css/hq-design-v63.css?v=2'), '카드·버튼 규칙 뒤');
  assert.ok(HTML.indexOf('css/v6-667-fit.css?v=667') < HTML.indexOf('</head>'), 'head 안');
  assert.equal(CSS.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.67 일상 보고 작성줄은 작성 영역 520px 이하에서만 두 줄로 나눈다', () => {
  // 일상 보고가 들어 있는 섹션(#viewDaily .hqd-section)을 컨테이너로 둔다
  assert.match(CSS, /html #viewDaily \.hqd-section\{container-type:inline-size\}/);
  const cq = CSS.match(/@container \(max-width:520px\)\{([\s\S]*?)\n\}/);
  assert.ok(cq, '520px 이하 컨테이너 질의 블록');
  const body = cq[1];
  assert.match(body, /html #viewDaily \.hqd-compose\{flex-wrap:wrap\}/, '줄바꿈 허용');
  assert.match(body, /html #viewDaily \.hqd-compose select\{flex:1 1 100%;min-width:0;max-width:100%\}/, '카테고리 선택칸이 윗줄 전체');
  assert.match(body, /html #viewDaily \.hqd-compose textarea\{flex:1 1 0;min-width:0\}/, '입력칸은 남는 폭을 쓰고 줄어든다');
  assert.match(body, /html #viewDaily \.hqd-compose \.hqd-btn\{flex:0 0 auto\}/, '보고 버튼은 제 폭을 지킨다');
  // 원래 한 줄 배치(모듈이 주입하는 스타일)는 그대로 둔다
  assert.match(read('js/daily-room-v3.js'), /'\.hqd-compose\{display:flex;gap:6px;padding:8px;border-top:1px solid var\(--hqd-line\);background:var\(--hqd-bg\)\}'/);
  // 전역 규칙으로 작성줄·선택칸을 바꾸지 않는다(컨테이너 질의 밖에는 .hqd-compose 규칙 없음)
  const outside = CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@container \(max-width:520px\)\{[\s\S]*?\n\}/, '');
  assert.doesNotMatch(outside, /\.hqd-compose/);
});

test('V6.67 공유 채팅 멘션 칩은 넓은 화면에서도 24px 이다', () => {
  // V6.65 는 ≤760px 블록 안에서만 24px 로 올렸다 → 그 블록 밖(전 폭)에서 같은 선택자로 24px
  const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(rules, /html\.hq-shell56 #hqWorkspaceBody #panel #composer \.composer__top \.quick button\{height:24px;min-height:24px\}/);
  assert.doesNotMatch(rules, /@media[^{]*\{[^]*?\.quick button/, '미디어 질의 안에만 두지 않는다');
  // V6.65 규칙(≤760px 배치·24px)은 그대로 남는다
  assert.match(read('css/v6-665-fit.css'), /@media \(max-width:760px\)\{[\s\S]*#composer \.composer__top \.quick button\{height:24px;min-height:24px\}/);
  // 기본 22px 규칙(styles.css)은 원문 그대로 두고 덮는다
  assert.match(read('css/styles.css'), /\.quick button\{\n  height:22px;padding:0 7px/);
});

test('V6.67 업무 카드 제목 버튼과 자료실 첨부 「열기」는 24px 이상이다', () => {
  assert.match(CSS, /html\.hq-shell56 #hqWorkspaceBody \.tcard__title,\nhtml\.hq-shell56 #hqWorkspaceDialog \.tcard__title\{min-height:24px\}/);
  assert.match(CSS, /html\.hq-shell56 #hqWorkspaceBody \.linkbtn,\nhtml\.hq-shell56 #hqWorkspaceDialog \.linkbtn\{min-width:24px\}/);
  // 카드 배치·높이 규칙(.tcard{…})은 건드리지 않는다
  assert.doesNotMatch(CSS, /\.tcard\{/);
  // 원래 스타일은 그대로 (제목 줄높이·링크 버튼 최소 높이)
  assert.match(read('css/hq-design-v63.css'), /#hqWorkspaceBody :is\(\.tcard__title,/);
  assert.match(read('css/hq-workspace-core-v6.css'), /\.linkbtn\{[^}]*min-height:24px\}/);
});
