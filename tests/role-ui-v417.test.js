'use strict';
// Run: node --test tests/role-ui-v417.test.js
// 화면 배선이 실제로 걸려 있는지 소스로 확인한다(브라우저 없이도 깨진 배선을 잡는다).
// 실제 렌더링·클릭 동작은 PR 본문의 브라우저 스모크 결과를 함께 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('index.html');
const app = read('js/app.js');
const engine = read('js/hq-engine.js');
const org = read('js/org.js');
const css = read('css/hq-role-v417.css');

test('편제 모듈이 team-roles 보다 먼저 로드된다', () => {
  const roster = html.indexOf('js/hq-roster-data-v417.js');
  const team = html.indexOf('js/hq-team-roles.js');
  assert.ok(html.indexOf('js/hq-roster-data-v417.js') > 0 && team > html.indexOf('js/hq-roster-data-v417.js'), 'roster embed → team roles 순서');
  /* V6: worklog 는 워크스페이스 코어 번들로 배포된다. 원본이 번들에 들어 있어야 실제로 걸린다. */
  const wsBundle = read('js/hq-workspace-core-v6.js');
  assert.ok(html.indexOf('js/hq-workspace-core-v6.js') > 0, '워크스페이스 번들 로드');
  assert.ok(wsBundle.includes('/* Source: js/hq-worklog-v417.js */'), 'worklog 모듈 로드');
  assert.match(read('css/hq-workspace-core-v6.css'), /\/\* Source: css\/hq-role-v417\.css \*\//);
  assert.ok(html.indexOf('css/hq-workspace-core-v6.css') > 0, '역할 CSS 는 워크스페이스 코어 번들로 배포된다');
});

test('업무 폼과 보드에 역할 선택·필터가 있다', () => {
  assert.match(html, /id="taskRole"/);
  assert.match(html, /id="taskRole2"/);
  assert.match(html, /id="hqQuestRole"/);
  assert.match(app, /renderRoleOptions\(\);/);
  assert.match(app, /questRole/);
  assert.match(app, /HQWorkflow44\.taskFilter\(pool,questQuery,questAssignee\)/);
});

test('addTask 가 역할을 제목 접두로 보존한다', () => {
  assert.match(app, /HQTeamRoles\.tagTitle\(title,roleId,120\)/);
  assert.match(app, /HQTeamRoles\.stripRoleTag\(title\)/);
  assert.match(app, /HQTeamRoles\.roleOfTitle\(t\.title\)/);
});

test('13인 명부·역할 상세에 "이 역할로 지시" 가 연결돼 있다', () => {
  assert.match(org, /data-org-order="' \+ esc\(r\.id\)/);
  assert.match(org, /D\.opts\.onOrder\(order\.dataset\.orgOrder/);
  assert.match(engine, /data-model-order="' \+ esc\(r\.id\)/);
  assert.match(engine, /opts\.onOrder\(r\.id\)/);
  assert.match(app, /onOrder: orderRole/);
  assert.match(app, /HQTeamRoles\.orderDraft\(roleId\)/);
});

test('역할 표기 응답 머리말을 화면이 읽는다', () => {
  assert.match(app, /HQTeamRoles\.parseReplyHeader\(msg\.text\)/);
  assert.match(engine, /state === 'reply'/);
  assert.match(css, /data-state="reply"/);
});

test('작업시간 순위 위젯이 비서현황에 있고, 미집계를 구분해 표시한다', () => {
  assert.match(html, /id="hqWorkRanks"/);
  assert.match(html, /id="hqWorkRanksSrc"/);
  assert.match(html, /id="hqWorkRanksList"/);
  assert.match(html, /id="hqWorkRanksReload"/);
  assert.match(app, /if\(name==='crew'\)renderWorkRanks\(\)/);
  assert.match(app, /HQWorklog\.load\(/);
  assert.match(app, /미집계/);
  assert.match(app, /hqWorkRanksReload'\);if\(workRanksReload\)workRanksReload\.addEventListener/);
});

test('역할 배지·필터 스타일이 있고 빈 상태가 한 줄로 읽힌다', () => {
  assert.match(css, /\.hq-role-badge\{/);
  assert.match(css, /li\.hq-ranks__empty\{[^}]*grid-column:1\/-1/);
});
