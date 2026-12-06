'use strict';
// Run: node --test tests/v6-task-evidence.test.js
// V6 S3-1 (claude.fe): 업무 카드의 실행 근거 칩이 상태 칸 값만으로 '실행됨'을 말하지 않는지 검사한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const E = require('../js/v6/task-evidence.js');
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v6/contract-v6.json'), 'utf8'));
const STATES = [...contract.states.main, ...contract.states.exception];
const T = (status, extra = {}) => ({ id: '12', title: '[claude.fe] 화면', assigneeId: 'claude', status, ...extra });
const M = (id, authorId, text) => ({ id: String(id), authorId, text, at: '2026-12-01T09:00:00Z' });

test('상태 칸 값만 있고 기록이 없으면 미확인(none)이며 RUNNING 으로 올리지 않는다', () => {
  assert.deepEqual([E.evidence(T('todo'), []).status, E.evidence(T('todo'), []).level], ['QUEUED', 'none']);
  const doing = E.evidence(T('doing'), []);
  assert.equal(doing.status, 'QUEUED');
  assert.equal(doing.level, 'none');
  assert.match(doing.label, /실행 기록 없음/);
  const done = E.evidence(T('done'), []);
  assert.equal(done.level, 'none');
  assert.equal(done.status, 'QUEUED');
  assert.match(done.label, /근거 기록 없음/);
});

test('담당 계정의 [업무 #id] 기록은 자기 보고(reported)일 뿐 검수가 아니다', () => {
  assert.equal(E.evidence(T('todo'), [M(700, 'claude', '[업무 #12] 확인했습니다')]).status, 'ACKNOWLEDGED');
  const run = E.evidence(T('doing'), [M(700, 'claude', '[업무 #12] 착수')]);
  assert.deepEqual([run.status, run.level], ['ACKNOWLEDGED', 'reported']);
  const rep = E.evidence(T('done'), [M(700, 'claude', '[업무 #12] 완료, PR #95')]);
  assert.deepEqual([rep.status, rep.level], ['REVIEW', 'reported']);
  assert.match(rep.label, /독립 검수 없음/);
});

test('다른 계정의 검수 기록 또는 대표 승인만 reviewed 로 본다', () => {
  const qa = E.evidence(T('done'), [M(700, 'claude', '[업무 #12] 완료'), M(701, 'pickle2', '[업무 #12] 검수 통과')]);
  assert.deepEqual([qa.status, qa.level], ['REVIEW', 'reviewed']);
  const owner = E.evidence(T('done'), [M(702, 'jihun', '[업무 #12] 승인')]);
  assert.equal(owner.level, 'reviewed');
  const self = E.evidence(T('done'), [M(703, 'claude', '[업무 #12] 검수 통과')]);
  assert.notEqual(self.level, 'reviewed', '자기검수는 검수 기록이 아님');
});

test('다른 업무 번호·데모 메시지·system 메시지는 근거로 세지 않는다', () => {
  for (const m of [M(700, 'claude', '[업무 #120] 착수'), M('msg_1', 'claude', '[업무 #12] 착수'),
    M('m3', 'claude', '[업무 #12] 착수'), M(704, 'system', '[업무 #12] 착수')]) {
    assert.equal(E.evidence(T('doing'), [m]).level, 'none', m.id);
  }
  assert.equal(E.evidence(T('todo', { assigneeId: 'all' }), []).label, '담당 미정');
});

test('보여 주는 V6 상태 이름은 모두 계약에 있는 상태다', () => {
  const cases = [];
  for (const s of ['todo', 'doing', 'done']) for (const ms of [[], [M(1, 'claude', '[업무 #12] 완료')], [M(2, 'pickle2', '[업무 #12] 검수')]]) cases.push(E.evidence(T(s), ms).status);
  for (const s of cases) assert.ok(STATES.includes(s), s);
});

test('칩 HTML 은 제목·번호를 이스케이프하고 화면 낭독용 근거 단계를 담는다', () => {
  const html = E.chipHTML({ id: '<x>', assigneeId: 'claude', status: 'todo' }, []);
  assert.doesNotMatch(html, /<x>/);
  assert.match(html, /class="v6-ev v6-ev--none"/);
  assert.match(html, /v6-sr">\s?\(미확인\)/);
  assert.match(E.detailHTML(T('doing'), []), /자기 보고는 독립 검수가 아닙니다/);
});

test('index.html 은 app.js 보다 먼저 모듈을 불러오고, app.js 는 모듈이 없어도 동작한다', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const a = html.indexOf('js/v6/task-evidence.js'), b = html.indexOf('js/app.js?v=');
  assert.ok(a > 0 && b > a);
  assert.match(html, /css\/v6-evidence\.css/);
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const uses = app.match(/HQV6TaskEvidence\.\w+\(/g) || [];
  assert.equal(uses.length, 2);
  assert.equal((app.match(/window\.HQV6TaskEvidence\?/g) || []).length, 2, '모듈이 없으면 건너뛴다');
});

 test('검수 요청·실패·미승인·URL은 승인 또는 완료를 승격시키지 않는다',()=>{
 for(const text of ['검수 요청','검수 실패','검수 미통과','승인 대기','승인 불가','검수 통과 아님','QA failed','https://example.test/review']){
  assert.notEqual(E.evidence(T('done'),[M(701,'pickle2','[업무 #12] '+text)]).level,'reviewed');
 }
 const result=E.evidence(T('done'),[M(703,'claude','[업무 #12] 완료하지 못함 https://example.test')]);
 assert.equal(result.level,'none');
 assert.doesNotMatch(E.chipHTML(T('done'),[M(701,'pickle2','[업무 #12] 검수 통과')]),/data-v6-status=|COMPLETED/);
 assert.match(E.chipHTML(T('done'),[M(701,'pickle2','[업무 #12] 검수 통과')]),/승인 미확인/);
 });
