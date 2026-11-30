'use strict';
// Run: node --test tests/worklog-v417.test.js
// 역할별 작업시간 원장 — 측정값만 세고, 기록이 없으면 '미집계'로 남긴다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../js/hq-worklog-v417.js');
const H = require('../js/hq-team-roles.js');

const rows = [
  { actor: 'pickle1', role: 'pickle1.deploy', task_id: '41', started_at: '2026-11-30T10:02:11+09:00', ended_at: '2026-11-30T10:06:40+09:00', seconds: 269, outcome: 'done' },
  { actor: 'pickle1', role: 'pickle1.infra', task_id: '42', started_at: '2026-11-30T11:00:00+09:00', ended_at: '2026-11-30T11:02:00+09:00', seconds: 120, outcome: 'done' },
  { actor: 'gemini', role: 'gemini.research', task_id: '43', started_at: '2026-11-30T09:00:00+09:00', ended_at: '2026-11-30T09:05:00+09:00', seconds: 300, outcome: 'done' },
  // 한국 시간 자정 직전은 오늘, 직후는 내일로 센다.
  { actor: 'pickle2', role: 'pickle2.life', started_at: '2026-11-30T23:58:00+09:00', ended_at: '2026-12-01T00:03:00+09:00', seconds: 300 },
];

test('JSONL 파싱: 잘못된 줄은 버리고 유효한 줄만 남긴다', () => {
  const text = [
    JSON.stringify(rows[0]),
    '{ 깨진 줄',
    JSON.stringify({ role: 'pickle1.deploy', started_at: '2026-11-30T10:00:00+09:00' }),
    JSON.stringify({ role: 'pickle1.deploy', started_at: '2026-11-30T10:00:00+09:00', ended_at: '2026-11-30T09:00:00+09:00' }),
    '',
    JSON.stringify(rows[2]),
  ].join('\n');
  const parsed = W.parse(text);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].role, 'pickle1.deploy');
  assert.equal(parsed[1].seconds, 300);
});

test('한국 시간 기준 하루로 나누고, 역할별로 합계를 낸다', () => {
  assert.equal(W.dayKey('2026-11-30T23:58:00+09:00'), '2026-11-30');
  assert.equal(W.dayKey('2026-12-01T00:03:00+09:00'), '2026-12-01');
  const rank = W.ranks(rows, '2026-11-30', H.jobs);
  assert.deepEqual(rank.map((r) => r.role), ['gemini.research', 'pickle2.life', 'pickle1.deploy', 'pickle1.infra']);
  assert.equal(rank[0].seconds, 300);
  assert.equal(rank.find((r) => r.role === 'pickle1.deploy').seconds, 269);
  assert.equal(rank.find((r) => r.role === 'pickle1.deploy').title, '배포');
  assert.equal(rank.find((r) => r.role === 'pickle1.deploy').parent, 'pickle1');
});

test('기록 없는 역할은 0분이 아니라 미집계로 따로 센다', () => {
  const sum = W.summary(rows, '2026-11-30', H.jobs);
  assert.equal(sum.state, 'measured');
  assert.equal(sum.measuredRoles, 4);
  assert.ok(sum.unmeasuredRoles.includes('notion.docs'));
  assert.equal(sum.unmeasuredRoles.length, 18 - 4);
  assert.equal(sum.totalSeconds, 989);
  const empty = W.summary([], '2026-11-30', H.jobs);
  assert.equal(empty.state, 'none');
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.unmeasuredRoles.length, 18);
});

test('분·초 표기', () => {
  assert.equal(W.format(0), '0분');
  assert.equal(W.format(59), '59초');
  assert.equal(W.format(269), '4분 29초');
  assert.equal(W.format(3600), '60분');
});

test('서버가 없으면 게시된 집계로, 그것도 없으면 미집계 상태로 돌아간다', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let result = await W.load({ day: '2026-11-30', roles: H.jobs, officeRequest: () => Promise.reject(new Error('no_server')) });
    assert.equal(result.source, 'none');
    assert.equal(result.summary.state, 'none');

    globalThis.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ entries: rows }) });
    result = await W.load({ day: '2026-11-30', roles: H.jobs, officeRequest: () => Promise.reject(new Error('no_server')) });
    assert.equal(result.source, 'published');
    assert.equal(result.summary.measuredRoles, 4);

    globalThis.fetch = () => Promise.reject(new Error('offline'));
    result = await W.load({ day: '2026-11-30', roles: H.jobs, officeRequest: () => Promise.reject(new Error('no_server')) });
    assert.equal(result.source, 'none');
    assert.match(result.error, /no_server|offline/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('서버 worklog 가 있으면 서버 값을 먼저 쓴다', async () => {
  const calls = [];
  const result = await W.load({
    day: '2026-11-30',
    roles: H.jobs,
    officeRequest: (method, path) => { calls.push(method + ' ' + path); return Promise.resolve({ entries: [rows[0]] }); },
  });
  assert.deepEqual(calls, ['GET /api/v3/worklog?day=2026-11-30']);
  assert.equal(result.source, 'server');
  assert.equal(result.summary.measuredRoles, 1);
});

test('게시된 집계 파일은 비어 있고 스스로 수치를 만들지 않는다', () => {
  const doc = require('../assets/org/worklog.json');
  assert.equal(doc.kind, 'jhq-worklog-aggregate');
  assert.deepEqual(doc.entries, []);
  assert.equal(doc.generatedAt, null);
});
