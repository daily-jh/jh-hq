'use strict';
// V6.64 계약 — 카드 초점 테두리(셸 선택자에 밀리던 것), 320px 연결 정보 폼 가로 넘침, 카드 단계 버튼 24px.
// Run: node --test tests/v664-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-664-fit.css');

test('V6.64 카드 초점 테두리는 셸의 카드 테두리 규칙을 이기는 선택자로 적는다', () => {
  // 라이브 셸: html.hq-shell56 #hqWorkspaceBody :is(.tcard,.lane,.stat,…){border-color:var(--g-sep)} — (1,2,1)
  assert.match(read('css/hq-design-v63.css'), /html\.hq-shell56 #hqWorkspaceBody :is\(\.tcard,/);
  // V6.64: 같은 자리에서 이기는 (1,3,1)
  assert.match(CSS, /html\.hq-shell56 #hqWorkspaceBody \.tcard:focus-within/);
  assert.match(CSS, /html\.hq-shell56 #hqWorkspaceDialog \.tcard:focus-within/);
  const rule = CSS.match(/html\.hq-shell56 #hqWorkspaceBody \.tcard:focus-within[^{]*\{([^}]*)\}/);
  assert.ok(rule, '규칙 본문');
  assert.match(rule[1], /border-color:rgba\(141,171,209,\.34\)/);
  assert.doesNotMatch(CSS, /!important/, '선택자 상향으로 풀지 !important 로 덮지 않는다');
});

test('V6.64 V6.63 초점 표시(버튼 보이기)는 그대로 두고 새 스타일을 그 뒤에 부른다', () => {
  const html = read('index.html');
  assert.match(html, /css\/v6-663-focus\.css\?v=663/);
  assert.match(html, /css\/v6-664-fit\.css\?v=664/);
  assert.ok(html.indexOf('css/v6-664-fit.css?v=664') > html.indexOf('css/v6-663-focus.css?v=663'), 'V6.63 스타일 뒤');
  assert.match(read('css/v6-663-focus.css'), /\.tcard:focus-within \.tcard__actions\{opacity:1\}/);
});

test('V6.64 연결 정보 폼은 칸 폭 밑으로 줄어들 수 있다(320px 가로 넘침)', () => {
  assert.match(CSS, /#sbCfg\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(CSS, /#sbCfg>input,#sbCfg>\.sb-btn\{[^}]*min-width:0[;}]/);
  assert.match(CSS, /#sbCfg>input,#sbCfg>\.sb-btn\{[^}]*width:100%/);
  assert.match(CSS, /#sbCfg>input,#sbCfg>\.sb-btn\{[^}]*box-sizing:border-box/);
  // 폼은 상황판 두 화면이 같은 모듈로 그린다 — 두 화면 모두 새 스타일을 받아야 한다
  for (const f of ['index.html', 'board.html']) {
    assert.equal(read(f).split('css/v6-664-fit.css?v=664').length - 1, 1, f);
  }
});

test('V6.64 카드 단계 버튼은 넓은 화면에서 24px 이상이다', () => {
  const media = CSS.match(/@media \(min-width:761px\)\{([\s\S]*)\}\s*$/);
  assert.ok(media, '넓은 화면 규칙');
  const body = media[1];
  assert.match(body, /\.tcard__actions button\{[^}]*width:24px/);
  assert.match(body, /\.tcard__actions button\{[^}]*height:24px/);
  // 글자 버튼은 24px 칸에서 두 줄로 접히지 않게 한 줄로 세운다
  assert.match(body, /\.tcard__actions button\[data-act=next\]\{[^}]*white-space:nowrap/);
  assert.match(body, /\.tcard__actions button\[data-act=next\]\{[^}]*min-width:32px/);
  // 폰(≤760px)의 36px 배치는 그대로 둔다
  assert.match(read('index.html'), /\.tcard \.tcard__actions button\{width:auto;min-width:36px;min-height:36px/);
  assert.doesNotMatch(CSS, /max-width:760px/);
});

test('V6.64 다른 화면의 카드 규칙(19px 기본값)은 손대지 않는다', () => {
  // styles.css 의 기본값은 그대로 — 넓은 화면에서만 24px 로 올린다(최소 변경)
  assert.match(read('css/styles.css'), /\.tcard__actions button\{\n  width:19px;height:19px/);
});
