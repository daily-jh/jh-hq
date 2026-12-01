'use strict';
// Run: node --test tests/v6-role-router.test.js
// V6 S1-2 (claude.be): 역할 프로필 로더와 전문 직무 분류기를 합성 요청으로 검사한다.
// 정책 JHQ-OPS-V6 v1.0 01-role-routing A2(배정 순서)·A4(실행 예시) 기준. 서버·화면·모델 호출 없음.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const R = require('../js/v6/role-router.js');
const profiles = json('docs/v6/role-profiles-v6.json');
const roster = json('assets/org/roster.json');
const contract = json('docs/v6/contract-v6.json');
const POLICY = { version: contract.policy.version, commit: contract.policy.commit };
const ALL_ONLINE = { gpt: 'online', pickle1: 'online', pickle2: 'online', claude: 'online', notion: 'online', gemini: 'online' };
const loaded = R.loadProfiles(profiles, roster, POLICY);
const route = (text, account, status = ALL_ONLINE) => R.route(loaded, { text, account }, { accountStatus: status });
const clone = (x) => JSON.parse(JSON.stringify(x));

// ── 로더: 정책·레지스트리 대조 ──────────────────────────────────────

test('프로필 18개가 roster.json 18개 역할과 상위 계정까지 일치하면 로드된다', () => {
  assert.equal(loaded.ok, true, loaded.errors.join(','));
  assert.equal(loaded.list.length, 18);
  for (const a of roster.accounts) for (const r of a.roles) assert.equal(loaded.byRole[r.id].parent_account, a.id);
});

test('프로필은 정책 A1 필드를 갖고, 도구·자료 허용목록은 기본 거부(빈 배열)다', () => {
  const FIELDS = ['role_id', 'parent_account', 'prompt_version', 'knowledge_refs', 'memory_scope', 'tool_allowlist',
    'data_scope', 'workflow', 'output_contract', 'quality_checks', 'escalation_rules'];
  for (const p of profiles.profiles) {
    for (const f of FIELDS) assert.ok(f in p, `${p.role_id}.${f}`);
    assert.deepEqual(p.tool_allowlist, [], p.role_id);
    assert.deepEqual(p.data_scope, [], p.role_id);
  }
  assert.equal(profiles.status, 'draft_not_active');
});

test('정책 버전·커밋이 다르면 로드 실패, 분류는 전부 WAITING(policy_mismatch)', () => {
  const bad = R.loadProfiles(profiles, roster, { version: '1.1', commit: POLICY.commit });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.includes('policy_version_mismatch'));
  const r = R.route(bad, { text: '홈페이지 구현' }, { accountStatus: ALL_ONLINE });
  assert.equal(r.status, 'WAITING');
  assert.equal(r.wait_reason, 'policy_mismatch');
  assert.equal(r.assigned_role, null);
  assert.equal(R.loadProfiles(profiles, roster, null).ok, false, '활성 정책을 모르면 실패');
});

test('레지스트리와 어긋난 프로필(누락·초과·상위 계정 불일치·중복)은 로드 실패', () => {
  const missing = clone(profiles); missing.profiles.pop();
  assert.ok(R.loadProfiles(missing, roster, POLICY).errors.some((e) => e.startsWith('profile_missing:')));
  const extra = clone(profiles); extra.profiles.push({ ...clone(profiles.profiles[0]), role_id: 'gpt.extra' });
  assert.ok(R.loadProfiles(extra, roster, POLICY).errors.includes('profile_not_in_registry:gpt.extra'));
  const moved = clone(profiles); moved.profiles[0].parent_account = 'claude';
  assert.ok(R.loadProfiles(moved, roster, POLICY).errors.includes('parent_mismatch:' + moved.profiles[0].role_id));
  const dup = clone(profiles); dup.profiles.push(clone(profiles.profiles[1]));
  assert.ok(R.loadProfiles(dup, roster, POLICY).errors.includes('duplicate_profile:' + profiles.profiles[1].role_id));
  assert.equal(R.loadProfiles(profiles, { accounts: [] }, POLICY).ok, false);
});

// ── A2 배정 순서 ────────────────────────────────────────────────────

test('A2-2 예시: 기획→gpt.ux, 구현→claude.fe, 구현 검수→pickle2.qa, 운영 배포→pickle1.deploy', () => {
  assert.equal(route('홈페이지 기획 정리해줘').assigned_role, 'gpt.ux');
  assert.equal(route('홈페이지 구현해줘').assigned_role, 'claude.fe');
  assert.equal(route('구현 검수 부탁').assigned_role, 'pickle2.qa');
  assert.equal(route('운영 배포 진행').assigned_role, 'pickle1.deploy');
});

test('배정 결과는 QUEUED 이고 실행 계정은 비어 있다(수신 증거 전 승격 금지)', () => {
  const r = route('홈페이지 구현해줘');
  assert.equal(r.decision, 'assigned');
  assert.equal(r.status, 'QUEUED');
  assert.equal(r.assigned_account, 'claude');
  assert.equal(r.executing_account, null);
  assert.equal(r.executing_role, null);
  assert.equal(r.policy_version, '1.0');
  assert.equal(r.role_profile_version, profiles.profiles_version);
});

test('키워드 하나만으로는 배정하지 않는다(행위+대상 신호 필요), 모호하면 pickle1 조정 대기', () => {
  for (const text of ['구현', '홈페이지', '안녕 오늘 어때']) {
    const r = route(text);
    assert.equal(r.decision, 'waiting', text);
    assert.equal(r.wait_reason, 'ambiguous_role', text);
    assert.equal(r.waiting_for, 'pickle1', text);
  }
});

test('같은 행위·같은 대상을 다투는 직무가 동점이면 추측하지 않고 대기한다', () => {
  const r = route('문서 작성'); // gpt.ux 와 notion.docs
  assert.equal(r.decision, 'waiting');
  assert.equal(r.wait_reason, 'ambiguous_role');
  const ids = r.candidates.map((c) => c.role_id);
  assert.ok(ids.includes('gpt.ux') && ids.includes('notion.docs'));
});

test('V5 분류기와 달리 일치가 없을 때 gpt.coord 로 기본 배정하지 않는다', () => {
  const r = route('그냥 알아서 해줘');
  assert.notEqual(r.assigned_role, 'gpt.coord');
  assert.equal(r.decision, 'waiting');
});

test('A2-1 명시 역할 우선: 접두 [role_id] 또는 explicitRole, 없는 역할은 배정 금지', () => {
  const tagged = route('[claude.fe] 버튼 고쳐');
  assert.equal(tagged.assigned_role, 'claude.fe');
  assert.equal(tagged.reason, 'explicit_role');
  const explicit = R.route(loaded, { text: '서버 점검', explicitRole: 'pickle1.security' }, { accountStatus: ALL_ONLINE });
  assert.equal(explicit.assigned_role, 'pickle1.security', '명시 지정이 키워드 추측보다 우선');
  const unknown = route('[gpt.zzz] 아무거나');
  assert.equal(unknown.decision, 'rejected');
  assert.equal(unknown.reason, 'unknown_role');
});

test('명시 역할과 지정 본캐가 충돌하면 자동 변경하지 않고 운영총괄 대기(A05)', () => {
  const r = R.route(loaded, { text: '버튼 수정', explicitRole: 'claude.fe', account: 'gpt' }, { accountStatus: ALL_ONLINE });
  assert.equal(r.status, 'WAITING');
  assert.equal(r.wait_reason, 'account_role_conflict');
  assert.equal(r.waiting_for, 'pickle1');
});

test('A2-3 본캐 지정 일반 질의는 본캐 직접, 전문 업무면 소속 직무로 보낸다', () => {
  const general = route('안녕 오늘 어때', 'gpt');
  assert.equal(general.decision, 'account_direct');
  assert.equal(general.assigned_account, 'gpt');
  assert.equal(general.assigned_role, null);
  const special = route('홈페이지 UI 수정', 'claude');
  assert.equal(special.assigned_role, 'claude.fe');
});

test('대표·없는 계정은 배정 대상이 아니다', () => {
  assert.equal(route('홈페이지 구현', 'jihun').reason, 'owner_not_assignable');
  assert.equal(route('홈페이지 구현', 'chatgpt5').reason, 'unknown_account');
  assert.equal(route('').reason, 'empty_request');
});

test('A2-5 상위 계정 offline·연결대기·상태 미확인이면 자동 배정하지 않는다', () => {
  const off = route('홈페이지 구현해줘', null, { ...ALL_ONLINE, claude: 'offline' });
  assert.equal(off.status, 'WAITING');
  assert.equal(off.wait_reason, 'account_unavailable');
  assert.equal(off.waiting_for, 'claude');
  assert.equal(off.candidate_role, 'claude.fe');
  assert.equal(route('홈페이지 구현해줘', null, { ...ALL_ONLINE, claude: 'waiting' }).wait_reason, 'account_unavailable');
  const unknown = route('홈페이지 구현해줘', null, {});
  assert.equal(unknown.wait_reason, 'account_status_unknown');
  assert.equal(unknown.account_status, 'unknown');
});

// ── A4 실행 예시 ────────────────────────────────────────────────────

test('A4: GPT 사업계획서→gpt.plan, Claude UI 수정→claude.fe, Gemini 복지 연구→gemini.research', () => {
  assert.equal(route('사업계획서 작성', 'gpt').assigned_role, 'gpt.plan');
  assert.equal(route('홈페이지 UI 수정', 'claude').assigned_role, 'claude.fe');
  assert.equal(route('복지 연구 자료 조사', 'gemini').assigned_role, 'gemini.research');
  assert.equal(route('업무 DB 정리', 'notion').assigned_role, 'notion.db');
});

test('A4 복합: 피클1 서버 인증 오류→infra+security, 피클2 체험단 일정→life+schedule 하위 업무 분리', () => {
  const srv = route('서버 인증 오류 점검', 'pickle1');
  assert.equal(srv.decision, 'split');
  assert.equal(srv.synthesizer, 'pickle1');
  assert.deepEqual(srv.subtasks.map((s) => s.assigned_role).sort(), ['pickle1.infra', 'pickle1.security']);
  const life = route('체험단 일정 정리', 'pickle2');
  assert.equal(life.decision, 'split');
  assert.deepEqual(life.subtasks.map((s) => s.assigned_role).sort(), ['pickle2.life', 'pickle2.schedule']);
  for (const s of [...srv.subtasks, ...life.subtasks]) {
    assert.equal(s.status, 'QUEUED');
    assert.equal(s.executing_account, null);
  }
});

test('계정을 넘는 복합 업무는 각 하위 업무를 자기 계정 상태로 따로 판정한다', () => {
  const r = route('정책 자료 조사하고 데이터 분석, 홈페이지 구현', null, { ...ALL_ONLINE, claude: 'offline' });
  assert.equal(r.decision, 'split');
  const by = Object.fromEntries(r.subtasks.map((s) => [s.assigned_role || s.candidate_role, s]));
  assert.equal(by['gemini.research'].status, 'QUEUED');
  assert.equal(by['gemini.analysis'].status, 'QUEUED');
  assert.equal(by['claude.fe'].status, 'WAITING');
  assert.equal(by['claude.fe'].wait_reason, 'account_unavailable');
});

test('같은 입력은 항상 같은 결과(결정적)이고 입력 객체를 바꾸지 않는다', () => {
  const req = { text: '서버 인증 오류 점검', account: 'pickle1' };
  const snap = clone(req);
  const a = R.route(loaded, req, { accountStatus: ALL_ONLINE });
  const b = R.route(loaded, req, { accountStatus: ALL_ONLINE });
  assert.deepEqual(a, b);
  assert.deepEqual(req, snap);
});

test('분류기는 화면·서버에 아직 연결되지 않았다(draft)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /js\/v6\/role-router\.js/);
});
