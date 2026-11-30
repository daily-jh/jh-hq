'use strict';
// Run: node --test tests/roster-ssot-v417.test.js
// 편제 단일 출처(assets/org/roster.json)와 화면 모듈·생성물·라우팅 규칙이 같은 사람·역할을 말하는지 검사한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const roster = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/org/roster.json'), 'utf8'));
const embedded = require('../js/hq-roster-data-v417.js');
const H = require('../js/hq-team-roles.js');
const Route = require('../js/hq-auto-route-v32.js');

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.keys(value).sort().reduce((o, k) => { o[k] = sorted(value[k]); return o; }, {});
  return value;
}

test('생성물 js/hq-roster-data-v417.js 는 roster.json 과 같다', () => {
  assert.deepEqual(sorted(embedded), sorted(roster));
});

test('생성 스크립트로 다시 만들면 바뀌는 것이 없다', () => {
  const py = spawnSync('python3', ['tools/build-roster-embed.py', '--check'], { cwd: ROOT, encoding: 'utf8' });
  if (py.error && py.error.code === 'ENOENT') return; // python3 없는 환경에서는 건너뛴다
  assert.equal(py.status, 0, py.stdout + py.stderr);
});

test('편제는 대표 1 + 계정 6 = 7명, 직무 18개', () => {
  assert.equal(roster.version, 2);
  assert.equal(roster.owner.id, 'jihun');
  assert.equal(roster.accounts.length, 6);
  assert.deepEqual(roster.accounts.map((a) => a.id), ['gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini']);
  const roles = roster.accounts.flatMap((a) => a.roles);
  assert.equal(roles.length, 18);
  roles.forEach((r) => {
    assert.match(r.id, /^[a-z0-9.]{3,40}$/);
    assert.ok(['3f', '2f', '1f'].includes(r.floor), r.id + ' floor');
    assert.ok(Array.isArray(r.keywords) && r.keywords.length >= 2, r.id + ' keywords');
    assert.ok(r.title && r.scope && r.standby, r.id + ' title/scope/standby');
    assert.ok(r.team, r.id + ' team');
  });
});

test('캐릭터는 6개 역할에만 붙고 그림은 1:1 로 겹치지 않는다', () => {
  const roles = roster.accounts.flatMap((a) => a.roles);
  const withCharacter = roles.filter((r) => r.character);
  assert.equal(withCharacter.length, 6);
  assert.equal(new Set(withCharacter.map((r) => r.character)).size, 6);
  withCharacter.forEach((r) => {
    assert.ok(r.displayName, r.id + ' displayName');
    assert.ok(r.seat && r.seat.home && r.seat.work && r.seat.planHome && r.seat.planWork, r.id + ' seat');
    for (const k of ['home', 'work', 'planHome', 'planWork']) {
      for (const axis of ['x', 'y']) {
        const v = r.seat[k][axis];
        assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, r.id + ' ' + k + '.' + axis);
      }
    }
  });
  // 화면에 서는 13명 = 계정 7 + 캐릭터 역할 6
  assert.equal(1 + roster.accounts.length + withCharacter.length, 13);
});

test('hq-team-roles 는 roster 를 그대로 읽는다(이름·팀·좌표·키워드)', () => {
  assert.equal(H.roles.length, 6);
  assert.equal(H.jobs.length, 18);
  const rosterRoles = {};
  roster.accounts.forEach((a) => a.roles.forEach((r) => { rosterRoles[r.id] = r; }));
  H.jobs.forEach((job) => {
    const r = rosterRoles[job.id];
    assert.ok(r, job.id + ' in roster');
    assert.equal(job.title, r.title);
    assert.equal(job.team, r.team);
    assert.equal(job.character, r.character);
    assert.deepEqual(job.keys, r.keywords);
  });
  H.roles.forEach((role) => {
    const r = rosterRoles[role.id];
    assert.equal(role.art, r.character);
    assert.equal(role.name, r.displayName);
    assert.deepEqual(role.home, r.seat.home);
    assert.deepEqual(role.work, r.seat.work);
    assert.equal(H.accountOfRole(role.id), r.id.split('.')[0]);
  });
});

test('자동 분류 규칙이 18직무를 모두 덮고, 없는 직무를 만들지 않는다', () => {
  const ids = roster.accounts.flatMap((a) => a.roles.map((r) => r.id)).sort();
  assert.deepEqual(Route.roleIds.slice().sort(), ids);
});

test('감시 패치(check.sh)의 역할 표도 편제와 같다', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'docs/role-routing-v417/watch-patch/check.sh'), 'utf8');
  const block = sh.slice(sh.indexOf('ROLE_PARENT = {'), sh.indexOf('}', sh.indexOf('ROLE_PARENT = {')) + 1);
  const pairs = {};
  for (const m of block.matchAll(/"([a-z0-9.]+)":\s*"([a-z0-9]+)"/g)) pairs[m[1]] = m[2];
  const rosterPairs = {};
  roster.accounts.forEach((a) => a.roles.forEach((r) => { rosterPairs[r.id] = a.id; }));
  assert.deepEqual(pairs, rosterPairs);
});

test('옛 가짜 직원 8명은 db.js·app.js 에 남아 있지 않다', () => {
  const fake = ['claude_fe', 'claude_be', 'claude_welfare', 'gpt_data', 'gpt_research', 'pickle_infra', 'pickle_review', 'pickle_exp'];
  const db = fs.readFileSync(path.join(ROOT, 'js/db.js'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.ok(!/SQUAD_ROSTER/.test(db), 'db.js SQUAD_ROSTER 제거');
  fake.forEach((id) => {
    assert.ok(!db.includes("id: '" + id + "'"), 'db.js ' + id);
    assert.ok(!new RegExp("name: '[^']*'[^\\n]*" + id).test(db), 'db.js placeholder ' + id);
  });
  // app.js 의 LEGACY_FAKE_IDS 는 옛 로컬 저장소를 걸러 내는 용도로만 남는다(명부에 넣지 않는다).
  assert.ok(/LEGACY_FAKE_IDS/.test(app));
  const line = app.split('\n').find((l) => l.includes('LEGACY_FAKE_IDS[m.id]'));
  assert.ok(line && line.includes('return false'), '옛 id 는 명부에서 걸러진다');
});
