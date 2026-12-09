'use strict';
/* USAGE_REPORT: after each auto-reply, a responder records one run in the run API
   (:8788 /api/runs) with the token usage the provider returned and its own daily cap.
   Best effort: never throws, never delays or blocks a reply. No message text is sent. */

const BASE = process.env.RUNS_BASE || 'http://127.0.0.1:8788';
const TIMEOUT = 5000;

function int(v) { return Number.isSafeInteger(v) && v >= 0 ? v : null; }

/* Claude CLI json: usage {input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens}
   Gemini: usageMetadata {promptTokenCount, candidatesTokenCount, thoughtsTokenCount} */
function normalize(agent, raw) {
  if (!raw || typeof raw !== 'object') return null;
  let input = null, output = null;
  if (agent === 'gemini') {
    input = int(raw.promptTokenCount);
    const c = int(raw.candidatesTokenCount), th = int(raw.thoughtsTokenCount);
    output = c === null ? null : c + (th || 0);
  } else {
    const base = int(raw.input_tokens);
    input = base === null ? null : base + (int(raw.cache_read_input_tokens) || 0) + (int(raw.cache_creation_input_tokens) || 0);
    output = int(raw.output_tokens);
  }
  if (input === null && output === null) return null;
  return { input_tokens: input, output_tokens: output, cost: null, currency: null,
           source: agent === 'gemini' ? 'gemini usageMetadata' : 'claude cli usage' };
}

function checkpoint(used, cap, now) {
  return 'daily_cap=' + cap + ' used_today=' + used + ' day=' + now.toISOString().slice(0, 10);
}

async function call(key, method, path, body, fetchImpl) {
  const r = await (fetchImpl || fetch)(BASE + path, {
    method, headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(method + ' ' + path + ' -> ' + r.status + ' ' + String(j.error || '').slice(0, 120));
  return j;
}

/* m: the office message answered. used/cap: the responder's own daily counter and cap. */
async function report(agent, m, used, cap, opts) {
  opts = opts || {};
  const raw = module.exports.last; module.exports.last = null;
  const key = opts.key || process.env.API_KEY;
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), ...a));
  if (!key || !m || !Number.isSafeInteger(m.id)) return false;
  try {
    const now = opts.now ? opts.now() : new Date();
    const c = await call(key, 'POST', '/api/runs', {
      task_id: 'reply#' + m.id, idem_key: agent + '-reply-' + m.id,
      title: '#' + m.id + ' auto-reply', checkpoint: checkpoint(used, cap, now),
    }, opts.fetch);
    const run = c.run || {};
    if (run.status === 'running') {
      await call(key, 'PATCH', '/api/runs/' + run.id, {
        version: run.version, status: 'succeeded', usage: normalize(agent, raw),
        evidence: [{ kind: 'message', ref: 'office:' + (m.room || 'lounge') + '#' + m.id, label: 'answered message' }],
      }, opts.fetch);
    }
    return true;
  } catch (e) { log('usage report failed', e.message); return false; }
}

module.exports = { last: null, report, normalize, checkpoint };
