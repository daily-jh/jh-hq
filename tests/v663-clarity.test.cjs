'use strict';
// V6.63 계약 — 일상 보고 '앞으로 7일 마감' 숫자(기한 지난 일 분리)와, PC 에서 키보드로 카드에 들어오면 단계 버튼이 보이는지.
// Run: node --test tests/v663-clarity.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SB = require('../js/v6/status-board.js');

const board = {
  today: '2026-12-17',
  areas: [{ name: '일상', total: 4, done: 1, doing: 1, waiting: 0, todo: 2, overdue: 2 }],
  tasks: [
    { id: 'late-1', title: '지난 일 1', area: '일상', status: '미진행', done: false, date: '2026-12-14' },
    { id: 'late-2', title: '지난 일 2', area: '일상', status: '진행중', done: false, date: '2026-12-16' },
    { id: 'today', title: '오늘 마감', area: '일상', status: '진행중', done: false, date: '2026-12-17' },
    { id: 'd7', title: '7일 뒤 마감', area: '일상', status: '미진행', done: false, date: '2026-12-24' },
    { id: 'd8', title: '8일 뒤 마감', area: '일상', status: '미진행', done: false, date: '2026-12-25' },
    { id: 'undated', title: '날짜 미정', area: '일상', status: '미진행', done: false, date: null },
    { id: 'done', title: '끝난 일', area: '일상', status: '완료', done: true, date: '2026-12-15', doneDate: '2026-12-16' },
  ],
};

test('V6.63 앞으로 7일 띠는 오늘~7일 뒤 마감만 센다(기한 지난 일·8일 뒤·완료·날짜 미정 제외)', () => {
  assert.deepEqual(SB.weekTasks(board).map((t) => t.id), ['today', 'd7']);
  assert.equal(SB.lateCount(board), 2, '기한 지난 일은 따로 센다');
  assert.equal(SB.weekTasks(board).some((t) => t.id.startsWith('late')), false);
  assert.equal(SB.weekHTML({ tasks: [] }), '', '오늘 날짜가 없으면 띠를 그리지 않는다');
});

test('V6.63 띠 머리 숫자와 「기한 지남 N건 먼저 보기」 버튼이 실제와 맞는다', () => {
  const h = SB.weekHTML(board);
  assert.match(h, /앞으로 7일 마감 <small>2건<\/small>/, '7일 안 마감은 2건');
  assert.match(h, /data-scope="late"/, '기한 지난 일로 가는 버튼');
  assert.match(h, /aria-label="기한 지남 2건 먼저 보기"/);
  assert.match(h, /기한 지남 2건 먼저 보기/);
  assert.doesNotMatch(h, /23건/, '지난 일을 7일 숫자에 더하지 않는다');
  // 목록 줄은 7일 안 마감만 — '지남 N일' 줄이 없다
  assert.doesNotMatch(h, /class="sb-week-d is-late"/);
  assert.match(h, /is-today">오늘</);
});

test('V6.63 기한 지난 일이 없으면 「먼저 보기」 버튼을 만들지 않는다', () => {
  const clean = { today: '2026-12-17', tasks: [board.tasks[2], board.tasks[3]] };
  const h = SB.weekHTML(clean);
  assert.match(h, /앞으로 7일 마감 <small>2건<\/small>/);
  assert.doesNotMatch(h, /data-scope="late"/);
  assert.doesNotMatch(h, /기한 지남/);
});

test('V6.63 7일 안 마감이 0건이어도 기한 지난 일이 있으면 띠는 그대로 안내한다', () => {
  const onlyLate = { today: '2026-12-17', tasks: [board.tasks[0], board.tasks[1]] };
  const h = SB.weekHTML(onlyLate);
  assert.match(h, /앞으로 7일 안에 마감인 일이 없어요/);
  assert.match(h, /data-scope="late"/);
  assert.match(h, /기한 지남 2건 먼저 보기/);
});

test('V6.63 버튼은 장식이 아니라 실제 목록(late)을 연다', () => {
  assert.deepEqual(SB.sheetList(board, SB.parseScope('late'), 'open').map((t) => t.id), ['late-1', 'late-2']);
  assert.equal(SB.sheetTitle(SB.parseScope('late'), 'open', 2), '기한 지남 2건 · 모든 폴더');
  assert.deepEqual(SB.sheetList(board, SB.parseScope('week'), 'open').map((t) => t.id), ['today', 'd7']);
  assert.equal(SB.sheetTitle(SB.parseScope('week'), 'open', 2), '앞으로 7일 마감 2건');
});

test('V6.63 띠의 「먼저 보기」 버튼은 34px 이상이고 붉은색으로 구분한다', () => {
  const css = read('css/v6-status-board.css');
  assert.match(css, /\.sb-week-late\{[^}]*color:var\(--sb-late\)/);
  assert.match(css, /\.sb-week-late\{[^}]*min-height:3[4-9]px/);
  assert.match(css, /\.sb-week-late:focus-visible\{/);
});

test('V6.63 카드 단계 버튼은 키보드 초점이 들어와도 보인다', () => {
  const css = read('css/v6-663-focus.css');
  assert.match(css, /\.tcard:focus-within \.tcard__actions\{opacity:1\}/);
  assert.match(css, /\.tcard__actions button:focus-visible\{outline:2px solid var\(--mint\)/);
  // styles.css 가 hover 에서만 보이게 하고 있는지(고치기 전 상태)도 함께 확인해 회귀를 막는다
  assert.match(read('css/styles.css'), /\.tcard:hover \.tcard__actions\{opacity:1\}/);
  const html = read('index.html');
  assert.match(html, /css\/v6-663-focus\.css\?v=663/);
  assert.ok(html.indexOf('css/v6-663-focus.css') > html.indexOf('css/v6-662-clarity.css'), 'V6.62 스타일 뒤에 온다');
});

test('V6.63 두 상황판 화면은 새 캐시버스트로 모듈을 부른다', () => {
  for (const f of ['index.html', 'board.html']) {
    const h = read(f);
    assert.equal(h.split('js/v6/status-board.js?v=663-week-late').length - 1, 1, f);
    assert.equal(h.split('css/v6-status-board.css?v=663-week-late').length - 1, 1, f);
  }
});
