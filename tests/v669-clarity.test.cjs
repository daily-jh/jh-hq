'use strict';
// V6.69 계약 — 지도 위 상태 칩(.v6-chip) 24px(마지막 남은 WCAG 2.5.8 미달 조작 요소),
// 낮은 대비 글자(라이트 1종·다크 조직도·결재함·회의실 탁자)와 보조 글자 토큰 --muted 를 4.5:1 이상으로.
// Run: node --test tests/v669-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('css/v6-669-a11y.css');
const HTML = read('index.html');
const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

// WCAG 1.4.3 상대 휘도 대비
function lum(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const f = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test('V6.69 스타일은 v6-668-fit.css 뒤에 한 번만 싣는다', () => {
  assert.equal(HTML.split('css/v6-669-a11y.css?v=669').length - 1, 1, 'index.html 에 한 번');
  assert.ok(HTML.indexOf('css/v6-669-a11y.css?v=669') > HTML.indexOf('css/v6-668-fit.css?v=668'), 'V6.68 스타일 뒤');
  assert.ok(HTML.indexOf('css/v6-669-a11y.css?v=669') > HTML.indexOf('css/hq-design-v63.css?v=2'), '카드·버튼 규칙 뒤');
  assert.ok(HTML.indexOf('css/v6-669-a11y.css?v=669') < HTML.indexOf('</head>'), 'head 안');
  assert.equal(CSS.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.69 지도 위 상태 칩은 24px 이상이고 표시 방식·배치 규칙은 그대로다', () => {
  assert.match(rules, /\.v6-chip\{min-height:24px\}/, '지도 상태 칩 최소 높이 24px');
  // 원래 규칙(배치·글꼴)은 건드리지 않는다
  assert.match(read('css/hq-office-core-v6.css'), /\.v6-chip \{[^}]*position: absolute;[^}]*display: inline-flex; align-items: center/);
  assert.match(read('css/hq-office-core-v6.css'), /\.v6-chip \{[^}]*font: 700 clamp\(7px, 1\.3cqh, 12px\)\/1\.4/);
  // 크기는 offsetHeight 로 다시 재어 layoutChipLayer 가 겹침 없이 배치한다 (JS 변경 없음)
  assert.match(read('js/hq-office-core-v6.js'), /s\._w = s\.chip\.offsetWidth; s\._h = s\.chip\.offsetHeight/);
});

test('V6.69 라이트 역할 순위 출처 줄과 회의실 탁자 글자는 4.5:1 이상이다', () => {
  assert.match(rules, /html:not\(\[data-theme="dark"\]\) \.hq-ranks__src\[data-state="none"\]\{color:#7a5310\}/);
  assert.ok(contrast('#7a5310', '#f7faf8') >= 4.5, '라이트 출처 줄 대비 4.5 이상');
  assert.ok(contrast('#e7c67f', '#f7faf8') < 2, '고치기 전 색은 2 미만이었다');
  assert.match(rules, /\.meeting__table\{color:#2b2114\}/);
  assert.ok(contrast('#2b2114', '#a78b69') >= 4.5, '탁자 위 글자 대비 4.5 이상');
  assert.ok(contrast('#ffffff', '#a78b69') < 3.5, '고치기 전 흰 글자는 3.5 미만이었다');
  // 원래 규칙은 그대로 (index.html 안 탁자 색·크기)
  assert.match(HTML, /\.meeting__table\{[^}]*background:#a78b69;[^}]*color:#fff;font-size:10px\}/);
});

test('V6.69 다크 테마 조직도·결재함의 라이트용 짙은 글자를 밝은 색으로 덮는다', () => {
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.org-acct__st\[data-status="busy"\],\nhtml\.hq-shell56\[data-theme="dark"\] \.org-acct__st\[data-status="offline"\],\nhtml\.hq-shell56\[data-theme="dark"\] \.org-acct__st\[data-status="waiting"\],\nhtml\.hq-shell56\[data-theme="dark"\] \.org-role\.is-blocked \.org-role__s,\nhtml\.hq-shell56\[data-theme="dark"\] \.org-acct__meta em,\nhtml\.hq-shell56\[data-theme="dark"\] \.org-detail__rows em\{color:#e7c67f\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.org-acct__st\[data-status="meeting"\]\{color:#9ec5f0\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.appr__qa span\{color:#9ec5f0\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.appr__qa\[data-state="passed"\] span\{color:#7bd3a8\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.appr__qa\[data-state="failed"\] span,\nhtml\.hq-shell56\[data-theme="dark"\] \.appr__qa\[data-state="blocked"\] span\{color:#ffb3b3\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\] \.appr__src\[data-src="local"\]\{color:#e7c67f;border-color:rgba\(231,198,127,\.42\)\}/);
  for (const c of ['#e7c67f', '#9ec5f0', '#7bd3a8', '#ffb3b3']) assert.ok(contrast(c, '#242f3a') >= 4.5, c + ' 다크 배경 대비 4.5 이상');
  assert.ok(contrast('#8a5a06', '#242f3a') < 2.5, '고치기 전 조직도 상태 색은 2.5 미만이었다');
  assert.ok(contrast('#0f5f41', '#242f3a') < 2, '고치기 전 결재함 QA 색은 2 미만이었다');
  // 원래 색 규칙은 그대로 둔다
  assert.match(read('css/hq-workspace-core-v6.css'), /\.org-acct__st\[data-status="busy"\]\{color:#8a5a06\}/);
  assert.match(read('css/hq-workspace-core-v6.css'), /\.appr__qa\[data-state="passed"\] span\{color:#0f5f41\}/);
});

test('V6.69 보조 글자 토큰 --muted 와 --aip-mute 는 두 테마에서 4.5:1 이상 값이다', () => {
  assert.match(rules, /html\.hq-shell56\{--muted:#66666c\}/);
  assert.match(rules, /html\.hq-shell56\[data-theme="dark"\]\{--muted:#9d9da5\}/);
  assert.match(rules, /html:not\(\[data-theme="dark"\]\) #viewAireport,\nhtml:not\(\[data-theme="dark"\]\) #aipDrawer\{--aip-mute:#66666c\}/);
  assert.ok(contrast('#66666c', '#edf0f3') >= 4.5, '라이트 실크 칸 대비 4.5 이상');
  assert.ok(contrast('#66666c', '#e6ecf4') >= 4.5, '라이트 안내 칸 대비 4.5 이상');
  assert.ok(contrast('#66666c', '#efeff2') >= 4.5, '라이트 회색 칩 대비 4.5 이상');
  assert.ok(contrast('#9d9da5', '#293646') >= 4.5, '다크 패널 대비 4.5 이상');
  assert.ok(contrast('#6e6e73', '#edf0f3') < 4.5, '고치기 전 회색 글자는 4.5 미만이었다');
  assert.ok(contrast('#98989f', '#293646') < 4.5, '고치기 전 다크 회색 글자는 4.5 미만이었다');
});
