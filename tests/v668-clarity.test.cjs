'use strict';
// V6.68 계약 — 남은 24px 미만 조작 요소(개인 비서 칸 3종·접이식 요약 5종), 768 대화창 일상 보고 카테고리 선택칸.
// Run: node --test tests/v668-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-668-fit.css');
const HTML = read('index.html');
const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

test('V6.68 스타일은 v6-667-fit.css 뒤에 한 번만 싣는다', () => {
  assert.equal(HTML.split('css/v6-668-fit.css?v=668').length - 1, 1, 'index.html 에 한 번');
  assert.ok(HTML.indexOf('css/v6-668-fit.css?v=668') > HTML.indexOf('css/v6-667-fit.css?v=667'), 'V6.67 스타일 뒤');
  assert.ok(HTML.indexOf('css/v6-668-fit.css?v=668') > HTML.indexOf('css/hq-design-v63.css?v=2'), '카드·버튼 규칙 뒤');
  assert.ok(HTML.indexOf('css/v6-668-fit.css?v=668') < HTML.indexOf('</head>'), 'head 안');
  assert.equal(CSS.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.68 개인 비서 칸의 3종(작업실 대화 보기·대화 옵션·전송 전 확인)은 24px 이상이다', () => {
  assert.match(rules, /html\.hq-shell56 #hqShellChat #homeChatRoom:not\(\[hidden\]\)\{display:inline-flex;align-items:center;min-height:24px\}/,
    'AI 작업실 대화 보기 — hidden 일 때는 숨김을 유지하고 보일 때만 24px');
  assert.match(rules, /html\.hq-shell56 #hqShellChat \.hq-chat-options>summary\{min-height:24px;align-content:center\}/, '대화 옵션');
  assert.match(rules, /html\.hq-shell56 #hqShellChat #hqCommandPreview>summary\{min-height:24px;align-content:center\}/, '전송 전 확인');
  // 원래 규칙(글자 크기·여백)은 그대로 두고 높이 최소값만 더한다
  assert.match(read('css/hq-workspace-core-v6.css'), /\.hq-room-link\{[^}]*padding:2px 0;cursor:pointer/);
  assert.match(read('css/v6-chat-space.css'), /html\.hq-shell56 #hqShellChat \.hq-chat-options>summary\{font-size:12px;line-height:1\.5;cursor:pointer\}/);
  assert.match(read('css/hq-command-v67.css'), /\.hq-command-tools summary\{cursor:pointer;font-size:12px;font-weight:600\}/);
});

test('V6.68 접이식 요약 5종은 24px 이상이고 네이티브 표시(삼각형)를 바꾸지 않는다', () => {
  assert.match(rules, /html\.hq-shell56 #hqWorkspaceBody \.hq-quest-options>summary,\nhtml\.hq-shell56 #hqWorkspaceDialog \.hq-quest-options>summary\{min-height:24px;align-content:center\}/, '업무 카드 관련 자료·협업');
  assert.match(rules, /html\.hq-shell56 #hqWorkspaceBody #artifactList details>summary,\nhtml\.hq-shell56 #hqWorkspaceDialog #artifactList details>summary\{min-height:24px;align-content:center\}/, '결재함 기존 공개 검수 문서 목록');
  assert.match(rules, /html\.hq-shell56 #homeArtifactsDialog \.hq-results-upload>summary\{min-height:24px;align-content:center\}/, '자료실 대화상자 파일 등록');
  assert.match(rules, /html\.hq-shell56 #viewDaily \.hqd-inline-more>summary,\nhtml\.hq-shell56 #viewDaily \.hqd-done>summary\{min-height:24px;align-content:center\}/, '일상 보고 연결·인계·완료 내역');
  // summary 의 표시 방식(display)을 flex 등으로 바꾸지 않는다 — 삼각형·줄 구조 유지
  const summaryRules = rules.split('}').filter((r) => /summary/.test(r));
  assert.ok(summaryRules.length >= 5);
  for (const r of summaryRules) assert.doesNotMatch(r, /display\s*:/, 'summary 표시 방식 변경 없음: ' + r);
  // 원래 마크업(클래스·문구)은 그대로다
  assert.match(read('js/app.js'), /<details class="hq-quest-options"><summary>관련 자료·협업<\/summary>/);
  assert.match(read('js/ledger.js'), /<details><summary>기존 공개 검수 문서 목록<\/summary>/);
  assert.match(HTML, /<details class="hq-results-upload"><summary>파일 등록<\/summary>/);
  assert.match(read('js/daily-room-v3.js'), /<details class="hqd-inline-more"[^>]*><summary>연결·인계<\/summary>/);
  assert.match(read('js/daily-room-v3.js'), /<details class="hqd-done"[^>]*><summary>완료 내역 /);
});

test('V6.68 일상 보고 작성줄 카테고리 선택칸은 24px 이상이고 두 줄 배치(V6.67)는 그대로다', () => {
  assert.match(rules, /html\.hq-shell56 #viewDaily \.hqd-compose select\{min-height:24px\}/);
  // V6.67 두 줄 배치·한 줄 배치 규칙은 건드리지 않는다
  const v667 = read('css/v6-667-fit.css');
  assert.match(v667, /@container \(max-width:520px\)\{[\s\S]*\.hqd-compose select\{flex:1 1 100%;min-width:0;max-width:100%\}/);
  assert.doesNotMatch(rules, /\.hqd-compose\{/, '작성줄 배치 자체는 바꾸지 않는다');
});
