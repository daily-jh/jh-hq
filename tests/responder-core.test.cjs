const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createResponder, classify, resetText } = require('../integrations/responders/responder-core.js');
const H = require('../integrations/responders/health-check.js');

function fakeOffice(initial) {
  const msgs = initial.slice();
  const fn = async (method, p, body) => {
    if (method === 'POST') { const m = { id: Math.max(0, ...msgs.map((x) => x.id)) + 1, ...body }; msgs.push(m); return m; }
    const u = new URL('http://x' + p);
    const since = u.searchParams.get('since'), limit = Number(u.searchParams.get('limit') || 100);
    if (since !== null) return msgs.filter((m) => m.id > Number(since)).slice(0, limit);
    return msgs.slice(-limit);
  };
  fn.msgs = msgs;
  return fn;
}

function setup(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-'));
  const office = fakeOffice(opts.msgs || [{ id: 1, sender: 'jihun', room: 'lounge', text: 'hi' }]);
  let t = Date.parse('2026-12-10T00:00:00Z');
  const R = createResponder({
    me: 'claude', label: 'Claude', office, maxPerMin: opts.perMin || 5, maxPerDay: opts.perDay || 3,
    stateFile: path.join(dir, 'state.json'), killFile: path.join(dir, 'STOP'), fallbackWhere: 'x',
    shouldAnswer: (m) => m.sender === 'jihun' && /claude/.test(m.text), generate: opts.generate,
    now: () => new Date(t), sleep: async (ms) => { t += ms; }, log() {}, backoff: [1, 1],
  });
  /* V6.57 QA: 재시작 인스턴스도 같은 가짜 시계를 쓴다. 실제 시계를 쓰면 실행 날짜가 2026-12-10이 아닌 날에는
     하루 카운트가 새 날짜로 초기화되어 이 테스트가 무관하게 실패했다(제품 동작은 정상). */
  return { R, office, dir, now: () => new Date(t), adv: (ms) => { t += ms; } };
}
const mine = (office) => office.msgs.filter((m) => m.sender === 'claude');

test('classify sorts provider errors', () => {
  assert.strictEqual(classify(new Error('OAuth token has expired')), 'auth');
  assert.strictEqual(classify(new Error('gemini 429 RESOURCE_EXHAUSTED')), 'quota');
  assert.strictEqual(classify(new Error('Claude AI usage limit reached')), 'quota');
  assert.strictEqual(classify(new Error('fetch failed ECONNRESET')), 'transient');
});

const WEEKLY = "You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)";

test('Claude plan limits count as quota and carry the reset time', () => {
  assert.strictEqual(classify(new Error(WEEKLY)), 'quota');
  assert.strictEqual(classify(new Error("You've hit your limit · resets 6pm (Asia/Seoul)")), 'quota');
  assert.strictEqual(resetText(new Error(WEEKLY)), '12/15 오후 6시');
  assert.strictEqual(resetText(new Error('resets 9:30am (Asia/Seoul)')), '오전 9시 30분');
  assert.strictEqual(resetText(new Error('gemini 429 RESOURCE_EXHAUSTED')), '');
});

test('a plan limit is not retried and the notice says when it reopens', async () => {
  let n = 0;
  const s = setup({ generate: async () => { n++; throw new Error(WEEKLY); } });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: 'claude?' });
  await s.R.tick();
  assert.strictEqual(n, 1);
  assert.match(mine(s.office)[0].text, /사용 한도 초과\)\. 12\/15 오후 6시에 다시 열려요\. 그동안은 제미를 불러 주세요/);
  assert.strictEqual(s.R.state().last_err.kind, 'quota');
});

test('answers once and never twice after a restart', async () => {
  const s = setup({ generate: async () => 'hello' });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: '@claude 안녕' });
  await s.R.tick();
  assert.strictEqual(mine(s.office).length, 1);
  assert.match(mine(s.office)[0].text, /^\[자동응답\] \(#2 답변\) hello/);
  assert.deepStrictEqual(mine(s.office)[0].mentions, ['@지훈']);
  // crash before last_id was saved: a fresh instance re-reads #2 but must not answer again
  const st = JSON.parse(fs.readFileSync(path.join(s.dir, 'state.json'), 'utf8'));
  st.last_id = 1; fs.writeFileSync(path.join(s.dir, 'state.json'), JSON.stringify(st));
  const again = createResponder({ me: 'claude', office: s.office, maxPerMin: 5, maxPerDay: 3,
    stateFile: path.join(s.dir, 'state.json'), shouldAnswer: (m) => m.sender === 'jihun' && /claude/.test(m.text),
    generate: async () => 'dup', log() {}, fallbackWhere: 'x', now: s.now });
  await again.init(); await again.tick();
  assert.strictEqual(mine(s.office).length, 1);
  assert.strictEqual(again.state().day_count, 1, 'daily count persisted across restart');
});

test('retries transient errors, then posts a failure notice and records health', async () => {
  let n = 0;
  const s = setup({ generate: async () => { n++; throw new Error('fetch failed'); } });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: 'claude?' });
  await s.R.tick();
  assert.strictEqual(n, 3);
  assert.match(mine(s.office)[0].text, /답을 만들지 못했어요 \(일시적인 연결 오류\)/);
  assert.strictEqual(s.R.state().fails, 1);
  assert.strictEqual(s.R.state().last_err.kind, 'transient');
});

test('auth errors do not retry', async () => {
  let n = 0;
  const s = setup({ generate: async () => { n++; throw new Error('401 unauthorized'); } });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: 'claude?' });
  await s.R.tick();
  assert.strictEqual(n, 1);
  assert.strictEqual(s.R.state().last_err.kind, 'auth');
});

test('daily cap posts one notice, then stays quiet', async () => {
  const s = setup({ perDay: 1, generate: async () => 'ok' });
  await s.R.init();
  for (const id of [2, 3, 4]) s.office.msgs.push({ id, sender: 'jihun', room: 'lounge', text: 'claude ' + id });
  await s.R.tick();
  const out = mine(s.office);
  assert.strictEqual(out.length, 2);
  assert.match(out[1].text, /한도\(1회\)를 다 써서/);
  s.adv(24 * 3600 * 1000);
  s.office.msgs.push({ id: 99, sender: 'jihun', room: 'lounge', text: 'claude new day' });
  await s.R.tick();
  assert.match(mine(s.office).at(-1).text, /\(#99 답변\) ok/);
});

test('minute limit waits instead of dropping', async () => {
  const s = setup({ perMin: 1, perDay: 10, generate: async () => 'ok' });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: 'claude a' }, { id: 3, sender: 'jihun', room: 'lounge', text: 'claude b' });
  await s.R.tick();
  assert.strictEqual(mine(s.office).length, 2);
});

test('STOP file pauses, other senders ignored', async () => {
  const s = setup({ generate: async () => 'ok' });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'pickle1', room: 'lounge', text: 'claude' });
  fs.writeFileSync(path.join(s.dir, 'STOP'), '');
  s.office.msgs.push({ id: 3, sender: 'jihun', room: 'lounge', text: 'claude' });
  await s.R.tick();
  assert.strictEqual(mine(s.office).length, 0);
  assert.strictEqual(s.R.state().last_id, 3);
});

test('health evaluate and diff', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  const ok = { name: 'claude', active: 'active', cap: 150, state: { hb: '2026-12-10T09:59:00Z', day: '2026-12-10', day_count: 10 } };
  assert.deepStrictEqual(H.evaluate(ok, now), []);
  assert.strictEqual(H.evaluate({ ...ok, active: 'failed' }, now)[0].level, 'CRIT');
  assert.match(H.evaluate({ ...ok, state: { ...ok.state, hb: '2026-12-10T09:00:00Z' } }, now)[0].text, /멈춤/);
  assert.match(H.evaluate({ ...ok, state: { ...ok.state, day_count: 135 } }, now)[0].text, /90%/);
  const auth = H.evaluate({ ...ok, state: { ...ok.state, last_ok: '2026-12-10T08:00:00Z', last_err: { at: '2026-12-10T09:00:00Z', kind: 'auth', id: 5 } } }, now);
  assert.match(auth[0].text, /재발급/);
  const d1 = H.diff(auth, {}, now);
  assert.strictEqual(d1.send.length, 1);
  assert.strictEqual(H.diff(auth, d1.next, now + 60000).send.length, 0, 'no repeat within 6h');
  assert.strictEqual(H.diff(auth, d1.next, now + H.REPEAT_MS).send.length, 1);
  const rec = H.diff([], d1.next, now + 60000);
  assert.strictEqual(rec.send[0].level, 'OK');
  assert.match(rec.send[0].text, /claude 복구됨/);
});

test('entry files load with the shared core', () => {
  for (const f of ['claude-responder.js', 'gemini-responder.js']) {
    const src = fs.readFileSync(path.join(__dirname, '../integrations/responders', f), 'utf8');
    assert.match(src, /require\('\.\/responder-core'\)/);
    assert.match(src, /DELEGATION_GATE/);
    assert.match(src, /USAGE_REPORT/);
    assert.match(src, /지연 약속 금지/);
    assert.match(src, /HANDOFF/);
    assert.match(src, /H\.isHandoff\(m\.text\)\) return false/);
    assert.match(src, /H\.tagReply\(out, OWNERS\)/);
  }
});

test('peer reply carries the topic tag and mentions the asking AI', async () => {
  const s = setup({ generate: async () => '동의해요' });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: '토론 주제' });
  const m = { id: 3, sender: 'pickle1', room: 'lounge', mentions: ['claude'], text: '[토론 #2] 의견?' };
  s.office.msgs.push(m);
  m.peer_root = 2;
  await s.R.handle(m);
  const out = mine(s.office)[0];
  assert.match(out.text, /^\[자동응답\] \[토론 #2\] \(#3 답변\) 동의해요/);
  assert.deepStrictEqual(out.mentions, ['pickle1']);
});

test('owner-started debate: opener tags the topic and calls the picked partner', async () => {
  const s = setup({ generate: async () => '제 생각은 A예요' });
  await s.R.init();
  s.office.msgs.push({ id: 2, sender: 'jihun', room: 'lounge', text: '토론 주제' });
  const m = { id: 3, sender: 'jihun', room: 'lounge', text: '[토론 #2 · Claude→Gemini] 의견 나눠 주세요', peer_root: 2, peer_to: 'gemini' };
  s.office.msgs.push(m);
  await s.R.handle(m);
  const out = mine(s.office)[0];
  assert.match(out.text, /^\[자동응답\] \[토론 #2\] \(#3 답변\)/);
  assert.deepStrictEqual(out.mentions, ['gemini']);
});

test('both responders route the owner debate starter through ownerStart', () => {
  for (const n of ['claude', 'gemini']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'integrations', 'responders', n + '-responder.js'), 'utf8');
    assert.match(src, new RegExp("Peer\\.ownerStart\\(m, '" + n + "'\\)"));
    assert.match(src, /Peer\.topicLine\(m,/);
  }
});
