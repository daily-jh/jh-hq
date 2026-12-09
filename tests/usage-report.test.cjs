const test = require('node:test');
const assert = require('node:assert');
const U = require('../integrations/responders/usage-report.js');

test('normalize maps provider usage and drops garbage', () => {
  assert.deepStrictEqual(U.normalize('claude', { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 }),
    { input_tokens: 15, output_tokens: 7, cost: null, currency: null, source: 'claude cli usage' });
  assert.strictEqual(U.normalize('gemini', { promptTokenCount: 4, candidatesTokenCount: 6, thoughtsTokenCount: 2 }).output_tokens, 8);
  assert.strictEqual(U.normalize('claude', { input_tokens: -1, output_tokens: 'x' }), null);
  assert.strictEqual(U.normalize('claude', null), null);
});

test('report starts then finishes a run, and never throws', async () => {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push([o.method, url, JSON.parse(o.body)]);
    return { ok: true, json: async () => ({ run: { id: 'run_9', status: 'running', version: 1 } }) }; };
  U.last = { input_tokens: 1, output_tokens: 2 };
  const ok = await U.report('claude', { id: 42, room: 'lounge' }, 3, 150, { key: 'k', fetch: fetchImpl, now: () => new Date('2026-12-09T00:00:00Z') });
  assert.strictEqual(ok, true);
  assert.strictEqual(calls[0][2].idem_key, 'claude-reply-42');
  assert.match(calls[0][2].checkpoint, /daily_cap=150 used_today=3 day=2026-12-09/);
  assert.strictEqual(calls[1][1].endsWith('/api/runs/run_9'), true);
  assert.strictEqual(calls[1][2].usage.output_tokens, 2);
  assert.strictEqual(calls[1][2].status, 'succeeded');
  const bad = async () => { throw new Error('down'); };
  assert.strictEqual(await U.report('claude', { id: 1 }, 1, 2, { key: 'k', fetch: bad, log() {} }), false);
});
