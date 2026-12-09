const test = require('node:test');
const assert = require('node:assert');
const { parse, admit, MAX_PER_DAY } = require('../integrations/responders/delegation-gate.js');

const base = { id: 200, sender: 'pickle1', room: 'lounge', mentions: ['claude'], text: '[위임 #150] 요약해 줘' };
const owner = [{ id: 150, sender: 'jihun', text: '요약 부탁' }, { id: 160, sender: 'pickle2', text: 'x' }];
const get = rows => async () => rows;
const fixedNow = d => () => new Date(d + 'T03:00:00Z');

test('parse accepts only the exact delegation shape', () => {
  assert.deepStrictEqual(parse(base, 'claude'), { src: 150 });
  assert.strictEqual(parse(base, 'gemini'), null);                                  // wrong target
  assert.strictEqual(parse({ ...base, sender: 'jihun' }, 'claude'), null);          // owner uses the normal path
  assert.strictEqual(parse({ ...base, sender: 'gpt' }, 'claude'), null);
  assert.strictEqual(parse({ ...base, room: 'ops' }, 'claude'), null);
  for (const mentions of [[], ['claude', 'gemini'], ['all'], ['@claude'], ['Claude'], ['claude', 'claude'], undefined, 'claude'])
    assert.strictEqual(parse({ ...base, mentions }, 'claude'), null, JSON.stringify(mentions));
  for (const text of ['[위임 #0] x', '[위임 #01] x', '위임 #150', ' [위임 #150]', '[위임 #150', '[위임 #-1]', '[위임 #99999999999] x', '@claude hi', undefined])
    assert.strictEqual(parse({ ...base, text }, 'claude'), null, String(text));
  assert.strictEqual(parse({ ...base, text: '[위임 #200] x' }, 'claude'), null);    // not an earlier message
  assert.strictEqual(parse({ ...base, text: '[위임 #201] x' }, 'claude'), null);
  assert.strictEqual(parse(base, 'pickle2'), null);
});

test('admit requires a real earlier owner message and answers each source once', async () => {
  const st = {};
  assert.strictEqual(await admit(base, 'claude', st, get(owner), fixedNow('2026-12-09')), true);
  assert.deepStrictEqual(st.delegated, [150]);
  assert.strictEqual(await admit({ ...base, id: 201 }, 'claude', st, get(owner), fixedNow('2026-12-09')), false); // same source again
  const st2 = {};
  assert.strictEqual(await admit({ ...base, text: '[위임 #160] x' }, 'claude', st2, get(owner), fixedNow('2026-12-09')), false); // source not by jihun
  assert.strictEqual(await admit({ ...base, text: '[위임 #999] x', id: 1000 }, 'claude', st2, get(owner), fixedNow('2026-12-09')), false); // unknown source
  assert.deepStrictEqual(st2.delegated, []);
});

test('admit fails closed when the lookup fails and enforces the daily cap', async () => {
  assert.strictEqual(await admit(base, 'claude', {}, async () => { throw new Error('down'); }), false);
  assert.strictEqual(await admit(base, 'claude', {}, async () => ({ not: 'array' })), false);
  const rows = Array.from({ length: MAX_PER_DAY + 2 }, (_, i) => ({ id: 1000 + i, sender: 'jihun', text: 'q' }));
  const st = {}; let ok = 0;
  for (let i = 0; i < rows.length; i++)
    if (await admit({ ...base, id: 5000 + i, text: `[위임 #${1000 + i}] x` }, 'claude', st, get(rows), fixedNow('2026-12-09'))) ok++;
  assert.strictEqual(ok, MAX_PER_DAY);
  assert.strictEqual(await admit({ ...base, id: 6000, text: `[위임 #${1000 + MAX_PER_DAY}] x` }, 'claude', st, get(rows), fixedNow('2026-12-10')), true); // new day
});

test('responders do not chain: their own messages never match', () => {
  for (const s of ['claude', 'gemini']) assert.strictEqual(parse({ ...base, sender: s, mentions: ['claude'] }, 'claude'), null);
});
