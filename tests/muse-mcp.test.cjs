'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const M = require('../server/office-api/muse-mcp.js');
const S = require('../integrations/slack/slack-bridge.js');

const TOKEN = 'a'.repeat(48);
const NOW = new Date('2026-12-23T04:00:00Z');
// In-memory stand-in for the three prepared statements the module uses.
function fakeDb(rows) {
  return { prepare: (sql) => ({
    all: (since) => rows.filter((m) => m.room === 'lounge' && m.created_at > since && ['jihun', 'muse'].includes(m.sender)),
    get: (day) => ({ n: rows.filter((m) => m.sender === 'muse' && m.created_at >= day).length }),
    run: (text, at) => { assert.match(sql, /^INSERT/); const id = rows.length + 100; rows.push({ id, sender: 'muse', text, room: 'lounge', mentions: '[]', created_at: at }); return { lastInsertRowid: id }; },
  }) };
}
const msg = (id, text, o = {}) => ({ id, sender: 'jihun', text, room: 'lounge', mentions: '["muse"]', created_at: '2026-12-23T03:00:00.000Z', ...o });

function client(rows) {
  let fn; const seen = [];
  M.mount({ all: (p, h) => { fn = h; } }, { db: fakeDb(rows), token: TOKEN, now: () => NOW, onSeen: () => seen.push(1) });
  const call = (body, { token, auth, method = 'POST' } = {}) => {
    const out = { code: 200 };
    const res = { status(c) { out.code = c; return this; }, set() { return this; }, json(o) { out.body = o; return this; }, end() { return this; } };
    fn({ method, params: { token }, body, get: () => auth || '' }, res);
    return out;
  };
  const tool = (name, args) => {
    const r = call({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: TOKEN });
    return JSON.parse(r.body.result.content[0].text);
  };
  return { call, tool, seen };
}

test('needs the token, in the path or as a bearer header', () => {
  const c = client([]), body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal(c.call(body).code, 404);
  assert.equal(c.call(body, { token: 'b'.repeat(48) }).code, 404);
  assert.equal(c.seen.length, 0);
  assert.equal(c.call(body, { token: TOKEN }).body.result.tools.length, 2);
  assert.equal(c.call(body, { auth: 'Bearer ' + TOKEN }).body.result.tools.length, 2);
  assert.equal(c.call(body, { token: TOKEN, method: 'GET' }).code, 405);
  assert.equal(c.call({ jsonrpc: '2.0', method: 'notifications/initialized' }, { token: TOKEN }).code, 202);
});

test('an unset token keeps the endpoint closed', () => {
  let fn; M.mount({ all: (p, h) => { fn = h; } }, { db: fakeDb([]), token: '' });
  let code; fn({ method: 'POST', params: { token: '' }, body: {}, get: () => 'Bearer ' }, { status(c) { code = c; return this; }, json() {} });
  assert.equal(code, 404);
});

test('shows only open owner requests that call 뮤즈', () => {
  const { tool } = client([
    msg(1, '[슬랙] @뮤즈 에어팟 가격 비교해줘'),
    msg(2, '@클로 비밀 얘기', { mentions: '["claude"]' }),
    msg(3, '@뮤즈 다른 AI 글', { sender: 'claude' }),
    msg(4, '@뮤즈 대표실', { room: 'ceo' }),
    msg(5, '@뮤즈 오래된 글', { created_at: '2026-12-20T03:00:00.000Z' }),
    msg(6, '[개인 업무] @뮤즈 취소할 글'),
    msg(7, '[개인 업무] @뮤즈 [질문 취소 #6] 필요 없어졌어요'),
    msg(8, '[개인 업무] @뮤즈 답한 글'),
    msg(9, '[#8 · 뮤즈] 답', { sender: 'muse', mentions: '[]' }),
  ]);
  const r = tool('list_requests', {});
  assert.deepEqual(r.requests.map((x) => x.id), [1]);
  assert.equal(r.requests[0].text, '@뮤즈 에어팟 가격 비교해줘');
});

test('answers once, only to an open request, and the answer returns to the asker', () => {
  const rows = [msg(1, '@뮤즈 비교'), msg(2, '@클로 글', { mentions: '["claude"]' })];
  const { tool } = client(rows);
  assert.ok(tool('answer_request', { id: 2, text: 'x' }).error);
  assert.ok(tool('answer_request', { id: 1, text: ' ' }).error);
  assert.ok(tool('answer_request', { id: 1, text: '11번가가 제일 싸요' }).ok);
  assert.ok(tool('answer_request', { id: 1, text: '또' }).error);
  const posted = rows.filter((m) => m.sender === 'muse');
  assert.equal(posted.length, 1);
  assert.deepEqual(S.refsOf(posted[0].text), [1]);                    // same Slack thread
  assert.match(S.slackText(posted[0]), /^\*뮤즈\*/);
});

test('@뮤즈 works in Slack and web, and @전체 leaves 뮤즈 out', () => {
  assert.deepEqual(S.mentionsOf('@뮤즈 숙소 찾아줘'), ['muse']);
  assert.deepEqual(S.mentionsOf('뮤즈 노래 좋다'), []);
  const db = fs.readFileSync(path.join(__dirname, '../js/db.js'), 'utf8');
  const ids = new Function('return ' + /OfficeApiAdapter\.prototype\._mentionIds = (function \(text\) \{[\s\S]*?\n  \});/.exec(db)[1])();
  const g = { console }; g.globalThis = g; g.window = g;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/hq-workspace-core-v6.js'), 'utf8'), g);
  const W = g.HQWorkspace;
  const sent = W.personalMultiPayload('@뮤즈 숙소 찾아줘', []);
  assert.deepEqual(ids(sent), ['muse']);
  assert.deepEqual(ids(W.personalMultiPayload('숙소', ['muse'])), ['muse']);
  assert.ok(!ids(W.personalMultiPayload('@전체 공지', [])).includes('muse'));
  assert.equal(W.mentionedAccounts('@전체').length, 6);
  assert.deepEqual(Array.from(g.HQAskCards.asked(sent)), ['muse']);
});
