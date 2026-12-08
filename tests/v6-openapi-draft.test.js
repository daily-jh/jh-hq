'use strict';
// Run: node --test tests/v6-openapi-draft.test.js
// V6 S1-4 (claude.api): /api/v6/tasks OpenAPI 초안이 계약(contract-v6.json)·저장소(server/v3/v6_tasks.py)와
// 같은 상태·필드·오류 코드를 말하는지, 그리고 아직 기존 openapi.json·서버에 노출되지 않았는지 검사한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const spec = JSON.parse(read('docs/v6/openapi-v6-tasks.draft.json'));
const contract = JSON.parse(read('docs/v6/contract-v6.json'));
const storeSrc = read('server/v3/v6_tasks.py');
const STATES = [...contract.states.main, ...contract.states.exception];

function pyTuple(name) {
  const m = new RegExp(name + ' = \\(([^)]*)\\)', 's').exec(storeSrc);
  assert.ok(m, name);
  return [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
}

test('생성물은 생성 스크립트 결과와 같다(직접 수정 금지)', () => {
  const r = spawnSync('python3', [path.join(ROOT, 'tools/build-v6-openapi-draft.py'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('초안 표시·정책 고정 커밋', () => {
  assert.equal(spec.info['x-status'], 'draft');
  assert.deepEqual(spec['x-policy'], contract.policy);
  assert.equal(spec.info.version, contract.contract_version);
});

test('기존 openapi.json 과 서버 디스패처에는 /api/v6 가 없다(픽스처 경로만 예외)', () => {
  const legacy = JSON.parse(read('openapi.json'));
  assert.equal(Object.keys(legacy.paths).some((p) => p.startsWith('/api/v6')), false);
  /* V6.46: 테스트 전용 픽스처(/api/v6/handoff-fixture)만 허용하고 나머지 V6 경로는 아직 금지한다. */
  const src = read('server/v3/http_api.py');
  for (const m of src.matchAll(/["'](\/api\/v6[^"']*)["']/g)) assert.ok(m[1] === '/api/v6/handoff-fixture' || m[1].startsWith('/api/v6/handoff-fixture/'), `픽스처 밖 V6 경로: ${m[1]}`);
  assert.doesNotMatch(src.replace(/\/api\/v6\/handoff-fixture/g, ''), /\/api\/v6/);
  assert.ok(Object.keys(spec.paths).every((p) => p.startsWith('/api/v6/')));
});

test('모든 $ref 는 components 안에서 해석된다', () => {
  const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"#\/components\/schemas\/([A-Za-z0-9]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 5);
  for (const r of refs) assert.ok(spec.components.schemas[r], r);
});

test('상태 enum 은 계약의 12개 상태와 같다', () => {
  const s = spec.components.schemas;
  assert.deepEqual(s.V6Task.properties.status.enum, STATES);
  assert.deepEqual(s.V6Transition.properties.to_status.enum, STATES);
  assert.deepEqual(s.V6TaskCreate.properties.status.enum, ['QUEUED', 'WAITING', 'WAITING_FOR_EXECUTION']);
});

test('V6Task 는 계약 필드를 모두 담고, 생성 요청은 실행·증거 필드를 받지 않는다', () => {
  const s = spec.components.schemas;
  for (const f of [...contract.task_fields.required, ...contract.task_fields.optional]) assert.ok(s.V6Task.properties[f], f);
  assert.equal(s.V6TaskCreate.additionalProperties, false);
  for (const f of ['executing_account', 'executing_role', 'fencing_token', 'acknowledged_at', 'started_at',
    'completed_at', 'evidence_refs', 'review_status', 'evidence_status']) {
    assert.ok(!(f in s.V6TaskCreate.properties), `생성 시 위조 불가: ${f}`);
  }
});

test('전이 요청 필드는 저장소가 실제로 받는 필드의 부분집합이다', () => {
  const accepted = new Set([...pyTuple('SCALAR_UPDATABLE'), ...pyTuple('LIST_FIELDS'), 'assigned_account', 'assigned_role']);
  const fields = spec.components.schemas.V6Transition.properties.fields;
  assert.equal(fields.additionalProperties, false);
  for (const f of Object.keys(fields.properties)) assert.ok(accepted.has(f), f);
  assert.ok(!('fencing_token' in fields.properties), 'fencing_token 은 서버가 발급');
});

test('오류 코드는 저장소 예외 code 와 1:1 이고 HTTP 상태가 정해져 있다', () => {
  const codes = [...storeSrc.matchAll(/^    code = "([a-z_]+)"/gm)].map((m) => m[1]).filter((c) => c !== 'v6_task_error');
  assert.deepEqual(Object.keys(spec['x-error-status']).sort(), [...codes].sort());
  assert.deepEqual(spec.components.schemas.V6Error.properties.error.enum.sort(), [...codes].sort());
  const st = spec['x-error-status'];
  assert.equal(st.forbidden, 403);
  assert.equal(st.task_not_found, 404);
  for (const c of ['stale_fencing_token', 'version_conflict', 'idempotency_conflict', 'policy_mismatch']) assert.equal(st[c], 409, c);
  const tr = spec.paths['/api/v6/tasks/{task_id}/transitions'].post.responses;
  for (const s of ['200', '401', '403', '404', '409', '422']) assert.ok(tr[s], s);
});

test('행위자는 인증 키로 정해지고 본문으로 넘길 수 없다', () => {
  assert.deepEqual(spec.security, [{ ApiKeyAuth: [] }]);
  assert.equal(spec.components.securitySchemes.ApiKeyAuth.name, 'x-api-key');
  assert.ok(!('actor' in spec.components.schemas.V6Transition.properties));
});
