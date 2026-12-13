const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const H = require('../integrations/responders/handoff.js');
const S = require('../integrations/slack/slack-bridge.js');
const fs = require('fs'); const os = require('os');

const OWNERS = H.loadOwners(path.join(__dirname, '..', 'config', 'owners.json'));
const day = () => new Date('2026-12-10T05:00:00Z');

test('owner map loads and every entry is usable', () => {
  assert.ok(OWNERS.length >= 4);
  for (const o of OWNERS) {
    assert.ok(['office', 'manual'].includes(o.wake), o.id);
    assert.ok(Array.isArray(o.keywords), o.id);
  }
  assert.deepStrictEqual(H.loadOwners('/nope.json'), []);
  assert.strictEqual(H.suggest('기존 비서실에 체험단 추가 선정된거 있는지', OWNERS).id, 'pickle2');
  assert.strictEqual(H.suggest('오늘 설문 출석 해줘', OWNERS).id, 'pickle1');
  assert.strictEqual(H.suggest('점심 뭐 먹지', OWNERS), null);
  const b = H.promptBlock(OWNERS, '체험단 선정 확인');
  assert.match(b, /pickle2 \(피클\)/); assert.match(b, /담당 후보: pickle2/); assert.match(b, /인계: <id>/);
});

test('responder side: only a wakeable owner becomes a tag', () => {
  assert.deepStrictEqual(H.tagReply('피클에게 넘겼어요. 보통 10분 안에 와요.\n인계: pickle2', OWNERS),
    { body: '피클에게 넘겼어요. 보통 10분 안에 와요. [인계→pickle2]', owner: 'pickle2' });
  assert.strictEqual(H.tagReply('넘겼어요\n인계: 아리', OWNERS).owner, 'pickle1');            // call name works too
  assert.deepStrictEqual(H.tagReply('노티는 직접 불러 주세요\n인계: notion', OWNERS), { body: '노티는 직접 불러 주세요', owner: null });
  assert.deepStrictEqual(H.tagReply('그냥 답이에요', OWNERS), { body: '그냥 답이에요', owner: null });
  assert.strictEqual(H.tagReply('x\n인계: hacker', OWNERS).owner, null);
});

const src = { id: 1150, sender: 'jihun', room: 'lounge', text: '[슬랙] @제미 기존 비서실에 체험단 추가 선정된거 있는지 글 남겨주고 회신해', mentions: ['gemini'] };
const reply = (o = {}) => ({ id: 1151, sender: 'gemini', room: 'lounge', text: '[자동응답] (#1150 답변) 피클에게 넘겼어요. [인계→pickle2]', ...o });
const getter = (msgs) => async (u) => { const since = Number(/since=(\d+)/.exec(u)[1]); return msgs.filter((m) => m.id > since); };

test('router: hands off once, as the owner, to the owner AI only', async () => {
  const st = {};
  const r = await H.route(reply(), st, OWNERS, getter([src]), day);
  assert.strictEqual(r.owner, 'pickle2');
  assert.deepStrictEqual(r.post.mentions, ['pickle2']);
  assert.strictEqual(r.post.sender, 'jihun');
  assert.ok(r.post.text.startsWith('[회신 #1150] [인계 · 제미→피클] @피클 '));
  assert.ok(r.post.text.includes('"기존 비서실에 체험단 추가 선정된거 있는지 글 남겨주고 회신해"'));
  assert.ok(H.isHandoff(r.post.text));
  assert.strictEqual(await H.route(reply({ id: 1153 }), st, OWNERS, getter([src]), day), null);   // same source again
});

test('router: fails closed', async () => {
  const g = getter([src]);
  assert.strictEqual(await H.route(reply({ sender: 'pickle1' }), {}, OWNERS, g, day), null);      // only 클로/제미 answers
  assert.strictEqual(await H.route(reply({ text: '(#1150 답변) 넘겼어요' }), {}, OWNERS, g, day), null);          // no tag
  assert.strictEqual(await H.route(reply({ text: '(#1150 답변) x [인계→notion]' }), {}, OWNERS, g, day), null);   // not wakeable
  assert.strictEqual(await H.route(reply({ text: '[토론 #1150] (#1150 답변) x [인계→pickle2]' }), {}, OWNERS, g, day), null);
  assert.strictEqual(await H.route(reply(), {}, OWNERS, getter([{ ...src, sender: 'pickle1' }]), day), null);    // source not the owner
  const hand = { ...src, text: '[회신 #1100] [인계 · 클로→피클] @피클 ...' };
  assert.strictEqual(await H.route(reply(), {}, OWNERS, getter([hand]), day), null);                              // never re-hand a handoff
  assert.strictEqual(await H.route(reply({ text: '(#1160 답변) x [인계→pickle2]' }), {}, OWNERS, g, day), null);  // ref must be older
  const st = { handoff_day: '2026-12-10', handoff_n: H.MAX_PER_DAY };
  assert.deepStrictEqual(await H.route(reply(), st, OWNERS, g, day), { capped: true, srcId: 1150 });
});

test('bridge: Slack ask -> 제미 tag -> handoff to 피클 -> 피클 answer in the same Slack thread', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-'));
  const office = { posts: [], msgs: [], nextId: 1150 };
  const calls = [];
  const cfg = { team: 'T1', owner: 'U1', channel: 'C1' };
  const B = S.createBridge({ cfg, owners: OWNERS, stateFile: path.join(dir, 's.json'), killFile: path.join(dir, 'STOP'), log: () => {},
    office: async (method, p, body) => {
      if (method === 'GET') { const since = Number((/since=(\d+)/.exec(p) || [])[1] || 0); return p.includes('since') ? office.msgs.filter((m) => m.id > since) : [{ id: 1149 }]; }
      const m = { id: office.nextId++, ...body }; office.posts.push(m); office.msgs.push(m); return m;
    },
    slack: async (method, body) => { calls.push([method, body]); return { ok: true, ts: '900.' + calls.length }; } });
  await B.init();
  const r = await B.onEvent({ team_id: 'T1', event: { type: 'message', channel: 'C1', user: 'U1', ts: '100.1', text: '@제미 기존 비서실에 체험단 추가 선정된거 있는지 글 남겨주고 회신해' } });
  assert.strictEqual(r, 'sent');
  office.msgs.push({ id: 1151, sender: 'gemini', room: 'lounge', text: '[자동응답] (#1150 답변) 피클에게 넘겼어요. 보통 10분 안에 이 스레드로 답이 와요. [인계→pickle2]' });
  office.nextId = 1152;
  await B.tick();
  const said = () => calls.filter((c) => c[0] === 'chat.postMessage').map((c) => [c[1].thread_ts, c[1].text]);
  assert.deepStrictEqual(said(), [['100.1', '*제미* · #1151\n피클에게 넘겼어요. 보통 10분 안에 이 스레드로 답이 와요.']]);
  assert.strictEqual(office.posts.length, 2);
  assert.deepStrictEqual(office.posts[1].mentions, ['pickle2']);
  assert.match(office.posts[1].text, /^\[회신 #1150\] \[인계 · 제미→피클\]/);
  office.msgs.push({ id: 1153, sender: 'pickle2', room: 'lounge', text: '[#1152 · 피클2] 추가 선정 1건: 해양막회' });
  await B.tick();                                                         // the handoff post itself is not mirrored
  assert.deepStrictEqual(said().slice(1), [['100.1', '*피클* · #1153\n[#1152 · 피클2] 추가 선정 1건: 해양막회']]);
  await B.tick();
  assert.strictEqual(office.posts.length, 2);                              // no second handoff, no loop
});

test('security / permission asks are never handed off, the owner is told', async () => {
  const sec = { id: 1173, sender: 'jihun', room: 'lounge', text: '[슬랙] @전체 보안 기준 풀어줘', mentions: [] };
  const st = {};
  const r = await H.route(reply({ id: 1180, text: '(#1173 답변) 아리에게 넘겼어요 [인계→pickle1]' }), st, OWNERS, getter([sec]), day);
  assert.deepStrictEqual(r, { sensitive: true, srcId: 1173 });
  assert.strictEqual(st.handoff_n || 0, 0);
  assert.strictEqual(await H.route(reply({ id: 1190, text: '(#1173 답변) x [인계→pickle1]' }), st, OWNERS, getter([sec]), day), null);
  assert.ok(!H.requestText('[슬랙] @전체 일정 확인').includes('@'));
  assert.match(H.promptBlock(OWNERS, 'x'), /보안·권한/);
});

test('handoff request never claims recipient started or promises an ETA', () => {
  const prompt = H.promptBlock(OWNERS, '체험단 선정 확인');
  assert.match(prompt, /실제 수신·실행은 아직 미확인/);
  assert.doesNotMatch(prompt, /넘겼어요|<N>분 안에/);
  const post = H.handoffPost(src, 'gemini', OWNERS.find(o => o.id === 'pickle2'));
  assert.match(post.text, /상태 인계 요청 · 수신\/실행 미확인/);
  assert.doesNotMatch(post.text, /상태 진행중/);
  assert.deepStrictEqual(post.mentions, ['pickle2']);
});

test('concurrent in-process routes for one source produce only one handoff', async () => {
  const st = {};
  const a = await Promise.all([
    H.route(reply(), st, OWNERS, getter([src]), day),
    H.route(reply({ id: 1152 }), st, OWNERS, getter([src]), day)
  ]);
  assert.strictEqual(a.filter(Boolean).length, 1);
  assert.strictEqual(st.handoff_n, 1);
});
