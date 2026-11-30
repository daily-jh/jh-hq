'use strict';
// Run: node --test tests/role-routing-v417.test.js
// 업무 제목의 역할 접두 · 역할 표기 응답 머리말 · '이 역할로 지시' 초안 · 자동 분류 18직무.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../js/hq-team-roles.js');
const Route = require('../js/hq-auto-route-v32.js');

const now = Date.parse('2026-11-30T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const accounts = ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'];
const online = accounts.map((id) => ({ id, status: 'online' }));

test('제목 접두: 업무 구분 태그 뒤에 역할이 붙고, 다시 붙이지 않는다', () => {
  assert.equal(H.tagTitle('배포 확인', 'pickle1.deploy'), '[pickle1.deploy] 배포 확인');
  assert.equal(H.tagTitle('[시스템 개편] 배포 확인', 'pickle1.deploy'), '[시스템 개편] [pickle1.deploy] 배포 확인');
  assert.equal(H.tagTitle('[시스템 개편] [pickle1.deploy] 배포 확인', 'pickle1.deploy'), '[시스템 개편] [pickle1.deploy] 배포 확인');
  assert.equal(H.tagTitle('배포 확인', 'unknown.role'), '배포 확인');
  assert.equal(H.tagTitle('배포 확인', ''), '배포 확인');
});

test('제목 접두는 120자 제한을 넘기지 않는다', () => {
  const long = '가'.repeat(120);
  const out = H.tagTitle(long, 'pickle1.deploy', 120);
  assert.ok(out.length <= 120, String(out.length));
  assert.ok(out.startsWith('[pickle1.deploy] '));
});

test('제목에서 역할을 읽고, 표시용 제목에서는 역할 접두만 지운다', () => {
  assert.equal(H.roleOfTitle('[pickle1.deploy] 배포'), 'pickle1.deploy');
  assert.equal(H.roleOfTitle('[시스템 개편] [claude.api] 계약 점검'), 'claude.api');
  assert.equal(H.roleOfTitle('[시스템 개편] 배포'), null);
  assert.equal(H.roleOfTitle('배포'), null);
  assert.equal(H.stripRoleTag('[시스템 개편] [claude.api] 계약 점검'), '[시스템 개편] 계약 점검');
  assert.equal(H.stripRoleTag('[개인 업무] 사례 정리'), '[개인 업무] 사례 정리');
});

test('이 역할로 지시 초안은 [역할id] @상위계정 이다', () => {
  assert.equal(H.orderDraft('pickle1.deploy'), '[pickle1.deploy] @피클1 ');
  assert.equal(H.orderDraft('claude.fe'), '[claude.fe] @클로드 ');
  assert.equal(H.orderDraft('gpt.plan'), '[gpt.plan] @GPT ');
  assert.throws(() => H.orderDraft('없는.역할'), /알 수 없는 역할/);
});

test('응답 머리말 두 형식을 읽고, 모르는 역할은 무시한다', () => {
  assert.deepEqual(H.parseReplyHeader('[#478 · pickle1.deploy · 피클1] 배포 완료'), { messageId: '478', roleId: 'pickle1.deploy', account: '피클1', parent: 'pickle1' });
  assert.deepEqual(H.parseReplyHeader('[claude.api] 계약 점검 초안'), { messageId: '', roleId: 'claude.api', account: '', parent: 'claude' });
  assert.equal(H.parseReplyHeader('[업무 인계] 다음 사람'), null);
  assert.equal(H.parseReplyHeader('평범한 메시지'), null);
  assert.equal(H.parseReplyHeader('[없는.역할] x'), null);
});

test('진행 업무가 역할 접두를 그대로 반영한다(캐릭터 있는 역할이면 그 캐릭터)', () => {
  const tasks = [
    { id: '41', status: 'doing', assigneeId: 'claude', title: '[claude.fe] 화면 구현', updatedAt: iso(now - 1000) },
    { id: '42', status: 'doing', assigneeId: 'pickle1', title: '[pickle1.deploy] 배포', updatedAt: iso(now - 2000) },
  ];
  const a = H.assignments(tasks, [], now);
  assert.equal(a['claude.fe'].id, 'task:41');
  assert.equal(a['claude.fe'].state, 'working');
  assert.equal(a['claude.fe'].text, '화면 구현');
  // 캐릭터가 없는 pickle1.deploy 는 같은 계정의 캐릭터 역할로 내려와 표시된다.
  assert.ok(a['pickle1.infra'], 'pickle1.deploy → pickle1.infra');
});

test('역할 표기 응답은 해당 역할을 응답 상태로 만든다(최근 15분)', () => {
  const msgs = [{ id: '478', authorId: 'pickle1', at: iso(now - 60000), text: '[#477 · pickle1.deploy · 피클1] 배포 완료 · 테스트 통과' }];
  const a = H.assignments([], msgs, now);
  assert.equal(a['pickle1.deploy'].state, 'reply');
  assert.equal(a['pickle1.deploy'].id, 'reply:478');
  const old = [{ id: '479', authorId: 'pickle1', at: iso(now - 3600000), text: '[#477 · pickle1.deploy · 피클1] 오래된 응답' }];
  assert.equal(H.assignments([], old, now)['pickle1.deploy'], undefined);
  // 대표가 쓴 글은 응답이 아니다.
  const owner = [{ id: '480', authorId: 'jihun', at: iso(now - 1000), text: '[pickle1.deploy] 지시' }];
  assert.equal(H.assignments([], owner, now)['pickle1.deploy'], undefined);
});

test('자동 분류: claude 3역할이 규칙에 있고, 연결 상태에 따라 배정/차단이 갈린다', () => {
  assert.equal(Route.classify('프론트엔드 화면 구현', online, accounts).role, 'claude.fe');
  assert.equal(Route.classify('백엔드 스키마 정리', online, accounts).role, 'claude.be');
  assert.equal(Route.classify('openapi 계약 점검', online, accounts).role, 'claude.api');
  const offline = online.map((m) => (m.id === 'claude' ? { ...m, status: 'offline' } : m));
  assert.equal(Route.classify('프론트엔드 화면 구현', offline, accounts).state, 'unavailable');
  // 기존 규칙은 그대로 (회귀 방지)
  assert.equal(Route.classify('AWS 서버 복구', online, accounts).role, 'pickle1.infra');
  assert.equal(Route.classify('배포', online, accounts).role, 'pickle1.deploy');
  assert.equal(Route.classify('모바일 UI 개선', online, accounts).role, 'gpt.ux');
});

test('제목에 붙은 역할 접두가 문장 추측보다 먼저다', () => {
  assert.equal(Route.classify('[gemini.analysis] 화면 정리', online, accounts).role, 'gemini.analysis');
  assert.equal(Route.classify('[pickle2.qa] 배포 확인', online, accounts).role, 'pickle2.qa');
});
