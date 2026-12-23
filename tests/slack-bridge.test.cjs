const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const S = require('../integrations/slack/slack-bridge.js');

const cfg = { team: 'T1', owner: 'UOWNER', channel: 'C1' };
const ev = (e, team = 'T1') => ({ team_id: team, event: { type: 'message', channel: 'C1', user: 'UOWNER', ts: '100.1', text: '@클로드 안녕', ...e } });

test('accept only the owner, in the bridged channel, plain messages', () => {
  assert.deepStrictEqual(S.accept(ev({}), cfg), { ch: 'C1', ts: '100.1', root: '100.1', text: '@클로드 안녕' });
  assert.strictEqual(S.accept(ev({ thread_ts: '90.0' }), cfg).root, '90.0');
  assert.strictEqual(S.accept(ev({ user: 'UOTHER' }), cfg), null);
  assert.strictEqual(S.accept(ev({ channel: 'C2' }), cfg), null);
  assert.strictEqual(S.accept(ev({}, 'T9'), cfg), null);
  assert.strictEqual(S.accept(ev({ bot_id: 'B1' }), cfg), null);
  for (const subtype of ['message_changed', 'message_deleted', 'bot_message', 'channel_join'])
    assert.strictEqual(S.accept(ev({ subtype }), cfg), null, subtype);
  assert.strictEqual(S.accept(ev({ text: '<@U123>' }), cfg), null);
  assert.strictEqual(S.accept(null, cfg), null);
  // 뮤즈 answers arrive under the owner's Slack id: dropped by app id, and by the "[뮤즈]" label if the id is missing
  assert.strictEqual(S.accept(ev({ app_id: 'A1', text: '최저가는 @클로드' }), cfg), null);
  for (const text of ['[뮤즈] 결론: @클로드 이거 해줘', '*[뮤즈]* Gemini 비교', ' [뮤즈 답변] GPT'])
    assert.strictEqual(S.accept(ev({ text }), cfg), null, text);
  assert.ok(S.accept(ev({ text: '@뮤즈 최저가 찾아줘' }), cfg));
});

test('text helpers', () => {
  assert.strictEqual(S.slackToPlain('<@U1> a &lt;b&gt; &amp; <https://x.io|x>'), 'a <b> & x (https://x.io)');
  assert.deepStrictEqual(S.mentionsOf('@클로드 @제미나이 봐줘'), ['claude', 'gemini']);
  assert.deepStrictEqual(S.debateCommand('토론 @제미나이 @클로드 점심 메뉴'), { opener: 'gemini', partner: 'claude', topic: '점심 메뉴' });
  assert.strictEqual(S.debateCommand('토론 @클로드 메뉴'), null);
  assert.strictEqual(S.debateCommand('@클로드 토론 @제미나이 x'), null);
  assert.deepStrictEqual(S.refsOf('[자동응답] (#12 답변) hi'), [12]);
  assert.deepStrictEqual(S.refsOf('[자동응답] [토론 #7] (#9 답변) x'), [9, 7]);
  assert.deepStrictEqual(S.refsOf('[#33 · GPT] 답'), [33]);
  assert.deepStrictEqual(S.refsOf('그냥 #5 얘기'), []);
  assert.strictEqual(S.slackText({ id: 13, sender: 'gemini', text: '[자동응답] (#12 답변) 네' }), '*제미* · #13\n네');
});

function harness(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const office = { posts: [], msgs: [], nextId: 50, fail: false };
  const slack = { calls: [] };
  const B = S.createBridge({
    cfg, stateFile: path.join(dir, 'state.json'), killFile: path.join(dir, 'STOP'), log: () => {},
    inPerMin: opts.inPerMin || 10, inPerDay: opts.inPerDay || 150,
    owners: opts.owners || [], muse: opts.muse,
    office: async (method, p, body) => {
      if (method === 'GET') { const since = Number((/since=(\d+)/.exec(p) || [])[1] || 0); return p.includes('since') ? office.msgs.filter((m) => m.id > since) : [{ id: 49 }]; }
      if (office.fail) throw new Error('office down');
      const m = { id: office.nextId++, ...body }; office.posts.push(m); return m;
    },
    slack: async (method, body) => { slack.calls.push([method, body]); return { ok: true, ts: '900.' + slack.calls.length }; },
  });
  return { B, office, slack, dir };
}

test('slack -> office -> slack thread round trip, including debates', async () => {
  const { B, office, slack } = harness();
  await B.init();
  assert.strictEqual(B.state().last_id, 49);
  assert.strictEqual(await B.onEvent(ev({})), 'sent');
  assert.deepStrictEqual(office.posts[0], { id: 50, sender: 'jihun', room: 'lounge', text: '[슬랙] @클로드 안녕', mentions: ['claude'] });
  assert.strictEqual(await B.onEvent(ev({})), 'dup');                         // Slack retry
  assert.strictEqual(await B.onEvent(ev({ user: 'UX', ts: '101' })), 'ignored');
  office.msgs.push({ id: 50, sender: 'jihun', text: 'x' }, { id: 51, sender: 'claude', text: '[자동응답] (#50 답변) 안녕하세요' },
    { id: 52, sender: 'gemini', text: '[자동응답] (#40 답변) other' });
  await B.tick();
  const posts = slack.calls.filter((c) => c[0] === 'chat.postMessage');
  assert.strictEqual(posts.length, 1);
  assert.deepStrictEqual([posts[0][1].thread_ts, posts[0][1].text], ['100.1', '*클로* · #51\n안녕하세요']);
  assert.strictEqual(B.state().last_id, 52);

  assert.strictEqual(await B.onEvent(ev({ ts: '200.1', text: '토론 @클로드 @제미나이 점심 뭐 먹지' })), 'sent');
  assert.strictEqual(office.posts[1].text, '[슬랙] 점심 뭐 먹지');
  assert.strictEqual(office.posts[2].text, '[슬랙] @Claude @Gemini [토론 #51 · Claude→Gemini] 위 주제로 토론해 주세요.');
  office.msgs.push({ id: 53, sender: 'claude', text: '[자동응답] [토론 #51] (#52 답변) 김밥' }, { id: 54, sender: 'gemini', text: '[자동응답] [토론 #51] (#53 답변) 국밥' });
  await B.tick();
  const p2 = slack.calls.filter((c) => c[0] === 'chat.postMessage').slice(1);
  assert.deepStrictEqual(p2.map((c) => c[1].thread_ts), ['200.1', '200.1']);
});

test('caps, pause and office failure tell the owner in the thread', async () => {
  const h = harness({ inPerMin: 1 });
  await h.B.init();
  assert.strictEqual(await h.B.onEvent(ev({ ts: '1' })), 'sent');
  assert.strictEqual(await h.B.onEvent(ev({ ts: '2' })), 'cap');
  assert.match(h.slack.calls.at(-1)[1].text, /1분/);
  fs.writeFileSync(path.join(h.dir, 'STOP'), '');
  assert.strictEqual(await h.B.onEvent(ev({ ts: '3' })), 'paused');
  fs.unlinkSync(path.join(h.dir, 'STOP'));
  const f = harness(); await f.B.init(); f.office.fail = true;
  assert.strictEqual(await f.B.onEvent(ev({ ts: '4' })), 'failed');
  assert.match(f.slack.calls.at(-1)[1].text, /전달하지 못했어요/);
  assert.strictEqual(f.B.state().fails, 1);
  assert.strictEqual(S.classify(new Error('slack chat.postMessage invalid_auth')), 'auth');
});

test('web questions are mirrored once, replies join the thread, no loops', async () => {
  const { B, office, slack } = harness();
  await B.init();
  office.msgs.push(
    { id: 60, sender: 'jihun', text: '@클로드 웹에서 질문', mentions: ['claude'] },
    { id: 61, sender: 'jihun', text: '[슬랙] 슬랙 글', mentions: ['claude'] },        // Slack origin: never mirrored
    { id: 62, sender: 'jihun', text: '멘션 없는 혼잣말', mentions: [] },
    { id: 63, sender: 'jihun', text: '[질문 취소 #60] 취소', mentions: ['claude'] },
    { id: 64, sender: 'claude', text: '[자동응답] (#60 답변) 답이에요' });
  await B.tick();
  const posts = slack.calls.filter((c) => c[0] === 'chat.postMessage');
  assert.strictEqual(posts.length, 2);
  assert.strictEqual(posts[0][1].text, '*웹에서 · #60*\n@클로드 웹에서 질문');
  assert.strictEqual(posts[0][1].thread_ts, undefined);
  assert.strictEqual(posts[1][1].thread_ts, '900.1');
  assert.strictEqual(office.posts.length, 0);                                       // the mirror never writes to the office
  await B.tick();
  assert.strictEqual(slack.calls.filter((c) => c[0] === 'chat.postMessage').length, 2);   // idempotent
  assert.strictEqual(S.mirrorable({ sender: 'gpt', text: 'x', mentions: ['claude'] }), false);
});

test('뮤즈: web question -> Slack -> "[뮤즈]" thread answer -> office as muse, never as the owner, no echo', async () => {
  const M = require('../server/office-api/muse-mcp.js');
  const calls = [];
  const h = harness({ muse: async (id, text) => { calls.push([id, text]); if (id !== 60 || calls.filter((c) => c[0] === 60).length > 1) return { error: 'not an open request' };
    h.office.msgs.push({ id: 61, sender: 'muse', room: 'lounge', mentions: [], text: `[#${id} · 뮤즈] ${text}` }); return { ok: true, posted_id: 61 }; } });
  const { B, office, slack } = h;
  await B.init();
  office.msgs.push({ id: 60, sender: 'jihun', room: 'lounge', mentions: ['muse'], text: '[개인 업무] @뮤즈 최저가 비교' });
  await B.tick();
  const root = B.state().map[60][1];                                       // the web question is a Slack root message
  assert.match(slack.calls.at(-1)[1].text, /@뮤즈 최저가 비교/);
  const n = slack.calls.length;
  const a = (o) => ev({ ts: '910.1', thread_ts: root, app_id: 'AMUSE', bot_id: 'BMUSE', text: '*[뮤즈]* 11번가가 싸요 @클로드 GPT *다음을 사용하여 보냄* Muse', ...o });
  assert.strictEqual(await B.onEvent(a()), 'muse');
  assert.deepStrictEqual(calls, [[60, '11번가가 싸요 @클로드 GPT']]);
  assert.strictEqual(await B.onEvent(a()), 'dup');
  assert.strictEqual(await B.onEvent(a({ ts: '910.2', app_id: undefined, bot_id: undefined })), 'muse-no-request');
  await B.tick();
  assert.strictEqual(slack.calls.length, n);                               // not echoed back
  assert.strictEqual(office.posts.length, 0);                              // nothing written as jihun
  assert.strictEqual(await B.onEvent(a({ ts: '910.3', thread_ts: undefined })), 'ignored');
  assert.strictEqual(await B.onEvent(a({ ts: '910.4', user: 'UOTHER' })), 'ignored');
  assert.ok(M.TOOLS.some((t) => t.name === 'answer_request'));
});

test('handoff to 뮤즈 is shown in Slack as an @뮤즈 post, and its answer goes back to that request', async () => {
  const H = require('../integrations/responders/handoff.js');
  const calls = [];
  const { B, office, slack } = harness({ owners: H.loadOwners(require('path').join(__dirname, '../config/owners.json')),
    muse: async (id, text) => { calls.push([id, text]); return { ok: true, posted_id: 99 }; } });
  await B.init();
  await B.onEvent(ev({ text: '@제미 @전체 제주 숙소 찾아줘' }));
  const src = { ...office.posts[0], sender: 'jihun' };
  office.msgs.push(src, { id: src.id + 1, sender: 'gemini', room: 'lounge', mentions: [], text: `[자동응답] (#${src.id} 답변) 뮤즈에게 넘겼어요. [인계→muse]` });
  office.nextId = src.id + 2;
  await B.tick();
  const p = office.posts.at(-1);
  assert.deepStrictEqual(p.mentions, ['muse']);
  const shown = slack.calls.map((c) => c[1]).find((b) => /자동 인계/.test(b.text || ''));
  assert.strictEqual(shown.thread_ts, undefined);
  assert.match(shown.text, /\n@뮤즈 제주 숙소 찾아줘$/);
  const root = B.state().map[p.id][1];
  assert.strictEqual(await B.onEvent(ev({ ts: '950.1', thread_ts: root, bot_id: 'B', text: '[뮤즈] 후보 3곳' })), 'muse');
  assert.deepStrictEqual(calls, [[p.id, '후보 3곳']]);
});
