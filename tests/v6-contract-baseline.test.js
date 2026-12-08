'use strict';
// Run: node --test tests/v6-contract-baseline.test.js
// V6 S1-1 (claude.api): 기존 API 계약을 고정하고, V6 업무 상태 계약 초안(docs/v6/contract-v6.json)이
// 정책 JHQ-OPS-V6 v1.0 · 실제 편제(assets/org/roster.json) · 레거시 todo/doing/done 과 맞는지 검사한다.
// 런타임 코드는 바꾸지 않는다. 이 테스트가 깨지면 기존 계약이 바뀌었거나 V6 초안이 정책과 어긋난 것이다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const contract = JSON.parse(read('docs/v6/contract-v6.json'));
const roster = JSON.parse(read('assets/org/roster.json'));
const openapi = JSON.parse(read('openapi.json'));

const POLICY_MAIN = ['QUEUED', 'ACKNOWLEDGED', 'RUNNING', 'REVIEW', 'COMPLETED'];
const POLICY_EXCEPTION = ['WAITING', 'WAITING_FOR_EXECUTION', 'APPROVAL', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'HANDOFF'];
// 01-role-routing.md A3 의 필수 필드 목록 (parent_task_id 는 선택, lease_until 은 워커 해당 시)
const POLICY_FIELDS = ['task_id', 'parent_task_id', 'requester', 'assigned_account', 'assigned_role', 'executing_account',
  'executing_role', 'policy_version', 'role_profile_version', 'status', 'priority', 'dependency_ids', 'waiting_for',
  'wait_reason', 'created_at', 'acknowledged_at', 'started_at', 'last_seen_at', 'completed_at', 'lease_until',
  'fencing_token', 'idempotency_key', 'data_scope', 'artifact_refs', 'review_status', 'reviewer', 'evidence_refs',
  'cost_status', 'error_code'];

const ALL_STATES = [...contract.states.main, ...contract.states.exception];

// ── 1. 기존 계약 고정 ───────────────────────────────────────────────

test('openapi.json 의 기존 경로·메서드는 그대로 유지된다', () => {
  const ops = [];
  for (const [p, item] of Object.entries(openapi.paths)) {
    for (const m of Object.keys(item)) if (m !== 'parameters') ops.push(`${m.toUpperCase()} ${p}`);
  }
  const baseline = [
    'GET /api/state', 'GET /api/messages', 'POST /api/messages', 'PATCH /api/agents/{id}', 'POST /api/tasks',
    'PATCH /api/tasks/{id}', 'GET /api/whoami', 'GET /api/reports', 'POST /api/reports', 'PATCH /api/reports/{id}/qa',
    'POST /api/reports/{id}/decision', 'GET /api/artifacts', 'POST /api/artifacts', 'GET /api/artifacts/{id}/download',
    'GET /api/agents', 'POST /api/agents', 'GET /api/events', 'GET /api/events/stream', 'GET /api/reports/{id}',
    'GET /api/sync-outbox', 'GET /api/rooms/meeting/sessions', 'POST /api/rooms/meeting/sessions',
    'POST /api/rooms/meeting/sessions/{id}', 'GET /api/rooms/meeting/sessions/{id}',
  ];
  for (const op of baseline) assert.ok(ops.includes(op), `기존 계약 누락: ${op}`);
});

test('openapi Task 스키마는 레거시 필드와 todo/doing/done 어휘를 유지한다', () => {
  const task = openapi.components.schemas.Task;
  assert.deepEqual(task.required, ['id', 'title']);
  for (const f of ['id', 'title', 'assignee', 'status', 'priority', 'updated_at']) assert.ok(task.properties[f], f);
  for (const s of contract.legacy.statuses) assert.match(task.properties.status.description, new RegExp('`' + s + '`'));
});

test('server/v3 HTTP 디스패처의 기존 경로는 그대로 남아 있다', () => {
  const src = read('server/v3/http_api.py');
  const literal = [...src.matchAll(/path == "([^"]+)"/g)].map((m) => m[1]);
  for (const p of ['/api/health', '/api/rooms/daily/messages', '/api/rooms/daily/contract', '/api/daily/summary',
    '/api/rooms/review/messages', '/api/messages', '/api/rooms/review/reviews', '/api/rooms/review/reports',
    '/api/org/ranks', '/api/v3/agents', '/api/whoami', '/api/v3/models']) {
    assert.ok(literal.includes(p), `server/v3 경로 누락: ${p}`);
  }
  assert.match(src, /receipts\|ack\|seen/);
  assert.match(src, /\/api\/v3\/agents\/\(\?P<account_id>/);
});

test('V6 신규 경로는 opt-in 픽스처(/api/v6/handoff-fixture)만 서버에 있고 openapi 에는 없다', () => {
  assert.equal(Object.keys(openapi.paths).filter((p) => p.startsWith('/api/v6')).length, 0);
  /* V6.46: 실제 계약은 그대로다. 유일한 예외는 테스트 전용 픽스처 경로뿐이다. */
  const src = read('server/v3/http_api.py');
  const v6 = [...src.matchAll(/["'](\/api\/v6[^"']*)["']/g)].map((m) => m[1]);
  assert.ok(v6.length > 0, '픽스처 경로가 사라졌다면 이 예외도 함께 정리해야 한다');
  for (const p of v6) assert.ok(p === '/api/v6/handoff-fixture' || p.startsWith('/api/v6/handoff-fixture/'), `픽스처 밖 V6 경로: ${p}`);
  assert.equal(contract.status, 'draft_not_active');
});

test('단일 수행권의 근거인 lease 유일 인덱스가 server/v3 에 있다', () => {
  assert.match(read('server/v3/db.py'), /CREATE UNIQUE INDEX IF NOT EXISTS ux_leases_active_job/);
});

// ── 2. 정책·레지스트리 일치 ─────────────────────────────────────────

test('계약은 정책 JHQ-OPS-V6 v1.0 고정 커밋을 가리킨다', () => {
  assert.equal(contract.policy.id, 'JHQ-OPS-V6');
  assert.equal(contract.policy.version, '1.0');
  assert.equal(contract.policy.commit, '580e237bf58ce217a22ce62cccddd6f8ec9f2471');
  assert.equal(Object.keys(contract.policy.documents).length, 3);
});

test('계약의 계정·역할은 roster.json 과 18/18 일치하고 대표 1 + 계정 6 + 역할 18 = 25 이다', () => {
  assert.equal(roster.owner.id, contract.registry.owner);
  const fromRoster = Object.fromEntries(roster.accounts.map((a) => [a.id, a.roles.map((r) => r.id)]));
  assert.deepEqual(fromRoster, contract.registry.accounts);
  const roles = Object.values(fromRoster).flat();
  assert.equal(Object.keys(fromRoster).length, 6);
  assert.equal(roles.length, 18);
  assert.equal(new Set(roles).size, 18);
  assert.equal(1 + 6 + roles.length, 25);
  for (const [acct, ids] of Object.entries(fromRoster)) for (const id of ids) assert.ok(id.startsWith(acct + '.'), id);
});

test('상태 목록은 정책의 주 상태 5개 + 예외 상태 7개와 정확히 같다', () => {
  assert.deepEqual(contract.states.main, POLICY_MAIN);
  assert.deepEqual([...contract.states.exception].sort(), [...POLICY_EXCEPTION].sort());
});

test('업무 필드는 정책 필수 필드를 모두 담는다', () => {
  const all = [...contract.task_fields.required, ...contract.task_fields.optional];
  for (const f of POLICY_FIELDS) assert.ok(all.includes(f), `정책 필드 누락: ${f}`);
  assert.equal(new Set(all).size, all.length, '필드 중복');
  assert.ok(contract.task_fields.cost_status.includes('unknown'));
});

// ── 3. 상태 전이: 증거 없는 자동 승격 금지 ──────────────────────────

test('모든 상태에 전이 규칙이 있고, 전이 대상은 알려진 상태다', () => {
  assert.deepEqual(Object.keys(contract.states.transitions).sort(), [...ALL_STATES].sort());
  for (const [from, tos] of Object.entries(contract.states.transitions)) {
    for (const to of tos) assert.ok(ALL_STATES.includes(to), `${from}→${to}`);
    assert.ok(!tos.includes(from), `${from} 자기 전이`);
  }
  for (const t of contract.states.terminal) assert.deepEqual(contract.states.transitions[t], [], t);
});

test('수신(ACK) 없이 RUNNING 으로, 검수 없이 COMPLETED 로 건너뛸 수 없다', () => {
  const T = contract.states.transitions;
  assert.ok(!T.QUEUED.includes('RUNNING'), 'QUEUED→RUNNING 금지');
  assert.ok(!T.QUEUED.includes('COMPLETED'));
  assert.ok(!T.ACKNOWLEDGED.includes('COMPLETED'));
  assert.ok(!T.RUNNING.includes('COMPLETED'), 'RUNNING→COMPLETED 는 REVIEW 를 거쳐야 함');
  assert.ok(!T.WAITING_FOR_EXECUTION.includes('RUNNING'), '수동 실행 대기는 실제 수신 후에만 진행');
  const into = (s) => Object.entries(T).filter(([, tos]) => tos.includes(s)).map(([f]) => f).sort();
  assert.deepEqual(into('COMPLETED'), ['APPROVAL', 'REVIEW']);
});

test('증거가 필요한 상태는 필드 이름이 계약 필드에 실재한다', () => {
  const all = new Set([...contract.task_fields.required, ...contract.task_fields.optional]);
  for (const [s, fields] of Object.entries(contract.states.evidence_required)) {
    assert.ok(ALL_STATES.includes(s), s);
    for (const f of fields) assert.ok(all.has(f), `${s}: ${f}`);
  }
  assert.ok(contract.states.evidence_required.RUNNING.includes('fencing_token'));
  assert.ok(contract.states.evidence_required.COMPLETED.includes('evidence_refs'));
});

// ── 4. 레거시 호환 ──────────────────────────────────────────────────

test('모든 V6 상태는 레거시 todo/doing/done 으로 투영되고, done 은 COMPLETED 뿐이다', () => {
  const proj = contract.legacy.projection;
  assert.deepEqual(Object.keys(proj).sort(), [...ALL_STATES].sort());
  for (const v of Object.values(proj)) assert.ok(contract.legacy.statuses.includes(v), v);
  assert.deepEqual(Object.entries(proj).filter(([, v]) => v === 'done').map(([k]) => k), ['COMPLETED']);
});

test('레거시 업무를 들여올 때 doing 을 RUNNING 으로 올리지 않고 미검증으로 표시한다', () => {
  const imp = contract.legacy.import;
  assert.deepEqual(Object.keys(imp).sort(), [...contract.legacy.statuses].sort());
  assert.notEqual(imp.doing.status, 'RUNNING');
  for (const v of Object.values(imp)) {
    assert.ok(ALL_STATES.includes(v.status));
    assert.equal(v.evidence_status, 'legacy_unverified');
  }
  // 왕복: 미검증 레거시 업무는 legacy_status 를 그대로 투영해 기존 화면 표시(doing 포함)가 바뀌지 않는다
  assert.match(contract.legacy.projection_rule, /legacy_status 를 그대로/);
  const project = (t) => (t.evidence_status === 'legacy_unverified' ? t.legacy_status : contract.legacy.projection[t.status]);
  for (const s of contract.legacy.statuses) assert.equal(project({ ...imp[s], legacy_status: s }), s);
});
