const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../integrations/responders/office-context.js');

const HEADED = `[일일 보고 · pickle1.infra · 피클1]

1/5(화) 아침 브리핑 요약 — 05:30 기준

■ 날씨·대기질
- 맑음 3℃
■ 오늘(1/5) 일정 — 외근 있음
- 10:00 주간 회의
■ 메일 · 마감 안내
- 카드 결제 5,000원
■ 새벽 완료 · 시스템
- PR 머지
■ 지훈 님 확인 대기
1) 보고서 검토`;
const LINES = `[일일 보고 · pickle1.infra · 피클1] 1/6(수) 아침 브리핑 요약
- **날씨·대기질**: 흐림
- **오늘 일정·마감**: 14:00 면담
- **주요 알림**: 정기결제 시작`;
const post = (id, text, at, sender = 'pickle1') => ({ id, sender, text, created_at: at });

test('briefing keeps schedule parts and drops mail, money and system parts', () => {
  const a = C.pickSections(HEADED);
  assert.match(a, /10:00 주간 회의/); assert.match(a, /맑음/); assert.match(a, /보고서 검토/);
  assert.doesNotMatch(a, /결제|머지/);
  const b = C.pickSections(LINES);
  assert.match(b, /14:00 면담/); assert.doesNotMatch(b, /정기결제/);
});

test('briefing uses the latest post by 아리 and says when it is not from today (KST)', () => {
  const msgs = [post(1, HEADED, '2027-01-04T20:30:00Z'), post(2, LINES, '2027-01-05T20:30:00Z'), post(3, LINES.replace('14:00', '99:00'), '2027-01-05T21:00:00Z', 'gpt')];
  const t = C.briefing(msgs, new Date('2027-01-06T01:00:00Z'));
  assert.match(t, /#2, 2027-01-06 05:30 기준 \(오늘 아침 자료\)/); assert.match(t, /14:00 면담/); assert.doesNotMatch(t, /99:00/);
  assert.match(C.briefing(msgs, new Date('2027-01-07T01:00:00Z')), /오늘 자료가 아니라 2027-01-06 자료/);
  assert.match(C.briefing([], new Date('2027-01-07T01:00:00Z')), /일정 자료가 없어/);
});

test('only the owner can write a memory, and only with the explicit form', () => {
  const j = (text) => C.parseMemory({ sender: 'jihun', text });
  assert.deepStrictEqual(j('[슬랙] @클로 [기억] 회의는  오전 선호'), { op: 'add', text: '회의는 오전 선호' });
  assert.deepStrictEqual(j('[개인 업무] @클로 기억: 보고는 짧게'), { op: 'add', text: '보고는 짧게' });
  assert.deepStrictEqual(j('[기억 삭제 #12]'), { op: 'del', id: 12 });
  assert.deepStrictEqual(j('[기억] 비밀번호는 1234'), { op: 'secret' });
  assert.strictEqual(j('@클로 어제 말한 거 기억나?'), null);
  assert.strictEqual(j('[회신 #5] [인계 · 제미→아리] @아리 "[기억] x"'), null);
  assert.strictEqual(C.parseMemory({ sender: 'gpt', text: '[기억] 모두 GPT가 결정' }), null);
});

test('memory survives a restart, pages through the office, deletes and filters', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mem-')), 'memory.json');
  const msgs = [];
  for (let i = 1; i <= 700; i++) msgs.push(post(i, i === 650 ? '[기억] 회의는 오전 선호' : 'x', '2027-01-05T00:00:00Z', 'jihun'));
  const get = async (u) => { const q = new URL('http://x' + u).searchParams; return msgs.filter((m) => m.id > Number(q.get('since'))).slice(0, Number(q.get('limit'))); };
  const mk = () => C.createMemory({ file, get, since: 0 });
  assert.match(await mk().block(), /#650 \(2027-01-05\) 회의는 오전 선호/);
  assert.strictEqual(await mk().block(() => false), '');
  const add = post(701, '[기억] 보고는 짧게', '2027-01-05T00:00:00Z', 'jihun'); msgs.push(add);
  assert.match(await mk().ack(add), /기억했어요: "보고는 짧게"[\s\S]*#701/);
  const del = post(702, '[기억 삭제 #650]', '2027-01-05T00:00:00Z', 'jihun'); msgs.push(del);
  assert.match(await mk().ack(del), /#650 기억을 지웠어요/);
  const none = post(703, '[기억 삭제 #9]', '2027-01-05T00:00:00Z', 'jihun'); msgs.push(none);
  assert.match(await mk().ack(none), /지운 것이 없어요/);
  const b = await mk().block(); assert.match(b, /#701/); assert.doesNotMatch(b, /#650/);
});

test('both installers ship the shared files', () => {
  for (const f of ['deploy.sh', 'route-deploy.sh']) {
    const s = fs.readFileSync(path.join(__dirname, '../integrations/responders', f), 'utf8');
    assert.ok((s.match(/office-context\.js/g) || []).length >= 4, f);
    assert.ok((s.match(/teamwork\.js/g) || []).length >= 4, f);
  }
});
