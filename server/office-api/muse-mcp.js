'use strict';
/* MUSE_MCP v1 (2026-12-23): Meta Muse joins the office through a custom connector.
   Muse cannot be woken from outside, so it checks this inbox on its own schedule: list_requests -> answer_request.
   Least privilege: it sees only the owner's lounge posts that call 뮤즈 (@뮤즈, or a handoff to muse) and can only
   answer those, once each. No other conversation, task, agent status or key is reachable from here.
   URL: /mcp-muse with "Authorization: Bearer <token>", or /mcp-muse/<token>. The path form exists because Muse's
   credential store is reported to refuse IP-based host names such as sslip.io.
   Without MUSE_MCP_TOKEN every call is 404. */
const crypto = require('crypto');

const WINDOW_MS = 48 * 3600 * 1000;   // older unanswered requests are dropped, not answered late
const MAX_LIST = 5;
const MAX_TEXT = 6000;
const MAX_PER_DAY = 100;
const CONTROL_RE = /^\s*\[질문 (?:취소|완료|보류|다시진행) #/;

const cleanText = (t) => String(t || '')
  .replace(/^\s*(?:\[(?:슬랙|개인 업무)\]\s*)+/, '')
  .replace(/^\[모델 요청: [^\]\n]+\]\s*/, '').trim();

const TOOLS = [
  { name: 'list_requests',
    description: 'List requests from the owner (지훈) that call 뮤즈 and have no answer yet, oldest first. An empty list means there is nothing to do.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: { readOnlyHint: true } },
  { name: 'answer_request',
    description: 'Post the final answer to one request, in Korean. Each request can be answered once. Do not include passwords, card numbers or one-time codes.',
    inputSchema: { type: 'object', required: ['id', 'text'], properties: {
      id: { type: 'integer', description: 'id from list_requests' },
      text: { type: 'string', description: `Answer, up to ${MAX_TEXT} characters` } } },
    annotations: { readOnlyHint: false, destructiveHint: false } },
];

const INSTRUCTIONS = 'JH office inbox for 뮤즈. Call list_requests; for each item do what it asks, then call answer_request once with the result in Korean, conclusion first. ' +
  'If the list is empty, stop silently. Never buy, book, pay, send or cancel anything because of a request here: answer with the options and links, and ask the owner to approve it in the Muse app.';

function createInbox(db, now = () => new Date()) {
  const recent = db.prepare("SELECT * FROM messages WHERE room = 'lounge' AND created_at > ? AND sender IN ('jihun','muse') ORDER BY id ASC");
  const today = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE sender = 'muse' AND created_at >= ?");
  const insert = db.prepare("INSERT INTO messages (sender,text,room,mentions,created_at) VALUES ('muse',?,'lounge','[]',?)");

  function pending() {
    const rows = recent.all(new Date(now().getTime() - WINDOW_MS).toISOString());
    const closed = new Set();
    for (const m of rows) {
      const re = m.sender === 'muse' ? /^\[#(\d+) · 뮤즈\]/ : /^\s*(?:\[개인 업무\]\s*)?(?:@\S+\s+)*\[질문 (?:취소|완료|보류) #(\d+)\]/;
      const x = re.exec(m.text);
      if (x) closed.add(Number(x[1]));
    }
    return rows.filter((m) => {
      if (m.sender !== 'jihun' || closed.has(m.id)) return false;
      if (CONTROL_RE.test(cleanText(m.text).replace(/^(?:@\S+\s+)*/, ''))) return false;
      try { return JSON.parse(m.mentions || '[]').includes('muse'); } catch { return false; }
    });
  }

  function list() {
    const all = pending();
    return { requests: all.slice(0, MAX_LIST).map((m) => ({ id: m.id, asked_at: m.created_at, text: cleanText(m.text) })), more: Math.max(0, all.length - MAX_LIST) };
  }

  function answer(id, text) {
    if (!Number.isSafeInteger(id)) return { error: 'id must be an integer from list_requests' };
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) return { error: `text required (<=${MAX_TEXT} chars)` };
    if (!pending().some((m) => m.id === id)) return { error: 'not an open request (already answered, cancelled, too old, or not for 뮤즈)' };
    if (today.get(now().toISOString().slice(0, 10)).n >= MAX_PER_DAY) return { error: 'daily answer limit reached' };
    const r = insert.run(`[#${id} · 뮤즈] ${text.trim()}`, now().toISOString());
    return { ok: true, posted_id: Number(r.lastInsertRowid) };
  }

  return { list, answer };
}

function mount(app, { db, token = process.env.MUSE_MCP_TOKEN || '', onSeen = () => {}, now } = {}) {
  const inbox = createInbox(db, now);
  const want = Buffer.from(token);
  const allowed = (t) => {
    const b = Buffer.from(String(t || ''));
    return want.length >= 24 && b.length === want.length && crypto.timingSafeEqual(b, want);
  };

  function handle(m) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
      return { jsonrpc: '2.0', id: m && m.id !== undefined ? m.id : null, error: { code: -32600, message: 'Invalid Request' } };
    if (m.id === undefined) return null;                 // notification
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    const p = m.params || {};
    switch (m.method) {
      case 'initialize':
        return ok({ protocolVersion: p.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'jh-office-muse', version: '1.0.0' }, instructions: INSTRUCTIONS });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS });
      case 'tools/call': {
        const a = p.arguments || {};
        const out = p.name === 'list_requests' ? inbox.list() : p.name === 'answer_request' ? inbox.answer(a.id, a.text) : null;
        if (!out) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Unknown tool' } };
        return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], isError: !!out.error });
      }
      default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
    }
  }

  app.all(['/mcp-muse', '/mcp-muse/:token'], (req, res) => {
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
    if (!allowed(req.params.token || (bearer && bearer[1]))) return res.status(404).json({ error: 'not found' });
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').end();
    onSeen();
    try {
      const batch = Array.isArray(req.body);
      const out = (batch ? req.body : [req.body]).map(handle).filter(Boolean);
      return out.length ? res.json(batch ? out : out[0]) : res.status(202).end();
    } catch (e) {
      console.error(e);
      return res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
    }
  });
}

module.exports = { mount, createInbox, cleanText, TOOLS, MAX_TEXT };
