'use strict';
// Run: node --test tests/v6-work-lanes.test.js
// V6 S3-2 (claude.fe): 폰 내 업무 보드 단계 전환이 보드를 읽기만 하고, PC 세 칸 배치를 건드리지 않는지 검사한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const L = require('../js/v6/work-lanes.js');

test('처음 칸: 저장된 선택 → 진행 중 업무가 있으면 진행 중 → 할 일', () => {
  assert.equal(L.initialLane({ todo: 3, doing: 2, done: 1 }, 'done'), 'done');
  assert.equal(L.initialLane({ todo: 3, doing: 2, done: 1 }, null), 'doing');
  assert.equal(L.initialLane({ todo: 3, doing: 0, done: 1 }, null), 'todo');
  assert.equal(L.initialLane({ todo: 3, doing: 2, done: 1 }, '<x>'), 'doing', '모르는 값은 무시');
  assert.deepEqual(L.LANES.map((l) => l[0]), ['todo', 'doing', 'done']);
});

test('건수는 app.js 가 그린 .lane__n 에서 읽고, 보드가 없으면 null(전환 버튼 숨김)', () => {
  const fake = (counts) => ({ querySelector: (sel) => {
    const m = /data-lane="(\w+)"/.exec(sel);
    return m && m[1] in counts ? { textContent: String(counts[m[1]]) } : null;
  } });
  assert.deepEqual(L.readCounts(fake({ todo: 14, doing: 10, done: 10 })), { todo: 14, doing: 10, done: 10 });
  assert.equal(L.readCounts(fake({})), null);
  assert.equal(L.readCounts(null), null);
});

test('모듈은 업무 상태를 바꾸지 않는다(서버 호출·상태 변경 없음)', () => {
  const src = read('js/v6/work-lanes.js');
  assert.doesNotMatch(src, /fetch\(|HQDB|officeRequest|\.status\s*=|data-act/);
});

test('CSS 는 폰(600px 이하)에서만 한 칸을 보이고 PC 에서는 전환 버튼을 숨긴다', () => {
  const css = read('css/v6-work-lanes.css');
  assert.match(css, /^\.v6-lanes\{display:none\}/m);
  const phone = css.slice(css.indexOf('@media(max-width:600px)'));
  assert.ok(phone.length > 0);
  for (const l of ['todo', 'doing', 'done']) assert.match(phone, new RegExp(`data-v6-lane=${l}\\] \\.lane:not\\(\\.lane--${l}\\)`));
  assert.doesNotMatch(css.slice(0, css.indexOf('@media')), /\.lane/, 'PC 보드 규칙 없음');
});

test('index.html 은 app.js 뒤에 모듈을, 셸 CSS 뒤에 스타일을 불러온다', () => {
  const html = read('index.html');
  const app = html.indexOf('js/app.js?v='), mod = html.indexOf('js/v6/work-lanes.js');
  assert.ok(app > 0 && mod > app);
  assert.ok(html.indexOf('css/v6-work-lanes.css') > html.indexOf('css/hq-shell-v56.css'));
  assert.match(html, /id="boardWide"/);
});
