'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const Database = require('better-sqlite3');

// ---- config ----
const PORT = parseInt(process.env.PORT || '8787', 10);
const HOST = process.env.HOST || '127.0.0.1';
const API_KEY = process.env.API_KEY;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'office.db');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://daily-jh.github.io')
  .split(',').map(s => s.trim()).filter(Boolean);

if (!API_KEY || API_KEY.length < 16) {
  console.error('API_KEY env var is missing or too short (>=16 chars).');
  process.exit(1);
}

// ---- enums ----
const AGENTS = ['jihun', 'pickle1', 'pickle2', 'claude', 'gpt', 'notion', 'gemini'];
const ROOMS = ['ceo', 'strategy', 'ops', 'rnd', 'lounge'];
const AGENT_STATUS = ['working', 'meeting', 'idle', 'offline'];
const ASSIGNEES = ['pickle1', 'pickle2', 'claude', 'gpt', 'all', 'jihun', 'notion', 'gemini'];
const TASK_STATUS = ['todo', 'doing', 'done'];
const PRIORITY = ['high', 'normal'];

// ---- db ----
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.exec(`
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  room TEXT NOT NULL,
  status TEXT NOT NULL,
  task_summary TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL,
  text TEXT NOT NULL,
  room TEXT NOT NULL,
  mentions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, id);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  assignee TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);

const now = () => new Date().toISOString();
const seed = db.prepare(`INSERT OR IGNORE INTO agents (id,name,role,room,status,task_summary,updated_at)
  VALUES (@id,@name,@role,@room,@status,'',@updated_at)`);
db.transaction(() => {
  const t = now();
  [
    { id: 'jihun',   name: '\uc9c0\ud6c8',  role: '\ub300\ud45c\uc774\uc0ac',     room: 'ceo', status: 'idle' },
    { id: 'pickle1', name: '\ud53c\ud0741', role: '\uc218\uc11d\ube44\uc11c',     room: 'ops', status: 'idle' },
    { id: 'pickle2', name: '\ud53c\ud0742', role: '\uc804\ub7b5\ube44\uc11c',     room: 'ops', status: 'idle' },
    { id: 'claude',  name: 'Claude', role: '\ub9ac\uc11c\uce58\u00b7\uae30\ud68d', room: 'rnd', status: 'offline' },
    { id: 'gpt',     name: 'GPT',   role: '\ubd84\uc11d\u00b7\uac1c\ubc1c',    room: 'rnd', status: 'offline' },
    { id: 'notion', name: 'Notion AI', role: '문서·지식관리', room: 'ops', status: 'offline' },
    { id: 'gemini', name: 'Gemini', role: 'Google·정보분석', room: 'rnd', status: 'offline' },
  ].forEach(a => seed.run({ ...a, updated_at: t }));
})();

const q = {
  agents: db.prepare('SELECT * FROM agents ORDER BY rowid'),
  agent: db.prepare('SELECT * FROM agents WHERE id = ?'),
  msgsSince: db.prepare('SELECT * FROM messages WHERE id > ? ORDER BY id ASC LIMIT ?'),
  msgsSinceRoom: db.prepare('SELECT * FROM messages WHERE id > ? AND room = ? ORDER BY id ASC LIMIT ?'),
  msgsLatest: db.prepare('SELECT * FROM (SELECT * FROM messages ORDER BY id DESC LIMIT ?) ORDER BY id ASC'),
  msgsLatestRoom: db.prepare('SELECT * FROM (SELECT * FROM messages WHERE room = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC'),
  msg: db.prepare('SELECT * FROM messages WHERE id = ?'),
  insMsg: db.prepare('INSERT INTO messages (sender,text,room,mentions,created_at) VALUES (?,?,?,?,?)'),
  tasks: db.prepare('SELECT * FROM tasks ORDER BY id ASC'),
  task: db.prepare('SELECT * FROM tasks WHERE id = ?'),
  insTask: db.prepare('INSERT INTO tasks (title,assignee,status,priority,created_at,updated_at) VALUES (?,?,?,?,?,?)'),
};
const rowMsg = m => m && ({ ...m, mentions: JSON.parse(m.mentions || '[]') });

// ---- app ----
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '100kb' }));
// GPT_MENTION_DERIVE: for sender "gpt" with no explicit mentions, turn exact @pickle1 / @pickle2 in the text into
// structured mentions. Never overrides explicit mentions; role-key sender checks later in the chain are unchanged.
app.use('/api/messages', (req, res, next) => {
  try {
    const b = req.body;
    if (req.method === 'POST' && b && typeof b === 'object' && b.sender === 'gpt' && typeof b.text === 'string'
        && (b.mentions === undefined || (Array.isArray(b.mentions) && b.mentions.length === 0))) {
      const re = /(^|[^A-Za-z0-9_@])@(pickle1|pickle2)(?![A-Za-z0-9_])/g, found = []; let m;
      while ((m = re.exec(b.text))) if (!found.includes(m[2])) found.push(m[2]);
      if (found.length) b.mentions = found;
    }
  } catch (e) { /* leave the request untouched */ }
  next();
});

// CORS
const isAllowedOrigin = o =>
  ALLOWED_ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// REST routes are also kept in a map so the MCP endpoint can reuse them in-process.
const routes = {};
const capture = (method, path, fn) => { routes[method + ' ' + path] = fn; app[method.toLowerCase()](path, fn); };

app.get('/api/health', (req, res) => res.json({ ok: true, time: now() }));

// auth (constant-time compare)
const crypto = require('crypto');
// JHQ_ROLE_AUTH_V1: individual roles; legacy compatibility is unchanged.
const keyBuf = Buffer.from(API_KEY);
const jhqRoles = ['jihun','gpt','claude','pickle1','pickle2','notion','gemini'].map(actor => {
  const key = process.env['JHQ_KEY_' + actor.toUpperCase()] || '';
  if (!key || key === API_KEY) throw new Error('Invalid JHQ role configuration: ' + actor);
  return {actor, key: Buffer.from(key)};
});
if (new Set(jhqRoles.map(r => r.key.toString())).size !== jhqRoles.length)
  throw new Error('JHQ role keys must be distinct');
const jhqEqual = (a,b) => a.length === b.length && crypto.timingSafeEqual(a,b);
// JHQ_PRESENCE_V1: recent authenticated API activity, not a persistent model session.
const jhqPresence = new Map();
const jhqPresenceSnapshot = () => {
  const ts = Date.now();
  return Object.fromEntries(Array.from(jhqPresence.entries()).map(([actor, at]) => [
    actor, {last_seen: new Date(at).toISOString(), age_seconds: Math.max(0, Math.floor((ts-at)/1000)), source:'role_key'}
  ]));
};
// BOARD_READ_PATCH: public key and AI/owner role keys may READ the Notion board (GET only)

{

  

const boardKeys=new Set([API_KEY].concat(String(process.env.BOARD_READ_KEYS||'').split(',')).concat(Object.keys(process.env).filter(k=>/^JHQ_KEY_/.test(k)).map(k=>process.env[k])).map(v=>String(v||'').trim()).filter(v=>v.length>=16));

  

app.use('/api/notion/board',(req,res,next)=>{const k=req.get('x-api-key')||'';if(req.method==='GET'&&boardKeys.has(k))req.headers['x-api-key']=API_KEY;next();});

}

app.use('/api', (req, res, next) => {
  const header = req.get('x-api-key') || '';
  const k = header || (typeof req.query.key === 'string' ? req.query.key : '');
  const b = Buffer.from(k);
  if (jhqEqual(b,keyBuf)) return next(); // keep existing clients intact
  const match = header && jhqRoles.find(r => jhqEqual(Buffer.from(header),r.key));
  if (!match) return res.status(401).json({error:'unauthorized'});
  req.jhqActor = match.actor;
  res.once('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) jhqPresence.set(match.actor, Date.now());
  });
  req.jhqRole = match.actor === 'jihun' ? 'owner' : 'agent';
  const deny = () => res.status(403).json({error:'role scope denied'});
  const path = req.path, method = req.method;
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const read = method === 'GET' && ['/state','/messages','/tasks','/agents'].includes(path);
  const msg = method === 'POST' && path === '/messages';
  const create = method === 'POST' && path === '/tasks';
  const agent = method === 'PATCH' && /^\/agents\/[a-z0-9]+$/.test(path);
  const task = method === 'PATCH' && /^\/tasks\/[1-9][0-9]*$/.test(path);
  if (!(read || msg || create || agent || task)) return deny();
  if (req.jhqRole === 'owner') return next();
  if (read) {
    if (path === '/messages' && req.query.room !== undefined && req.query.room !== 'lounge') return deny();
    return next();
  }
  if (msg) {
    if (body.sender !== match.actor || (body.room !== undefined && body.room !== 'lounge')) return deny();
    return next();
  }
  if (agent) return path === '/agents/' + match.actor ? next() : deny();
  if (create) {
    if (body.assignee !== match.actor || (body.status !== undefined && body.status !== 'todo')) return deny();
    return next();
  }
  if (task) {
    const id = Number(path.split('/').pop());
    if (!Number.isSafeInteger(id)) return deny();
    const row = q.task.get(id);
    if (!row) return res.status(404).json({error:'task not found'});
    if (row.assignee !== match.actor || Object.keys(body).some(k => k !== 'status')) return deny();
    return next();
  }
  return deny();
});

const bad = (res, msg) => res.status(400).json({ error: msg });
const oneOf = (v, list) => typeof v === 'string' && list.includes(v);
const clampInt = (v, def, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};

capture('GET', '/api/state', (req, res) => {
  res.json({
    presence: jhqPresenceSnapshot(),
    agents: q.agents.all(),
    messages: (req.jhqRole === 'agent' ? q.msgsLatestRoom.all('lounge',100) : q.msgsLatest.all(100)).map(rowMsg),
    tasks: req.jhqRole === 'agent' ? q.tasks.all().filter(t => t.assignee === req.jhqActor || t.assignee === 'all') : q.tasks.all(),
    time: now(),
  });
});

capture('GET', '/api/messages', (req, res) => {
  const limit = clampInt(req.query.limit, 100, 1, 500);
  const room = req.jhqRole === 'agent' ? 'lounge' : req.query.room;
  if (room !== undefined && !oneOf(room, ROOMS)) return bad(res, 'invalid room');
  let rows;
  if (req.query.since !== undefined) {
    const since = clampInt(req.query.since, 0, 0, Number.MAX_SAFE_INTEGER);
    rows = room ? q.msgsSinceRoom.all(since, room, limit) : q.msgsSince.all(since, limit);
  } else {
    rows = room ? q.msgsLatestRoom.all(room, limit) : q.msgsLatest.all(limit);
  }
  res.json(rows.map(rowMsg));
});

capture('POST', '/api/messages', (req, res) => {
  const { sender: claimedSender, text, room = 'lounge', mentions = [] } = req.body || {};
  const sender = req.jhqActor;
  if (!oneOf(req.jhqRole, ['owner', 'agent']) || !oneOf(sender, AGENTS)) {
    return res.status(403).json({ error: 'message_write_forbidden' });
  }
  if (claimedSender !== undefined && claimedSender !== sender) {
    return res.status(403).json({ error: 'sender_mismatch' });
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 10000) return bad(res, 'text required (<=10000 chars)');
  if (!oneOf(room, ROOMS)) return bad(res, `room must be one of ${ROOMS.join('|')}`);
  if (!Array.isArray(mentions) || mentions.length > 20 || !mentions.every(m => typeof m === 'string' && m.length <= 50))
    return bad(res, 'mentions must be an array of strings');
  const info = q.insMsg.run(sender, text, room, JSON.stringify(mentions), now());
  res.status(201).json(rowMsg(q.msg.get(info.lastInsertRowid)));
});

capture('GET', '/api/agents', (req, res) => res.json(q.agents.all()));

capture('PATCH', '/api/agents/:id', (req, res) => {
  const id = req.params.id;
  if (!q.agent.get(id)) return res.status(404).json({ error: 'agent not found' });
  const { room, status, task_summary } = req.body || {};
  const sets = [], vals = [];
  if (room !== undefined) { if (!oneOf(room, ROOMS)) return bad(res, 'invalid room'); sets.push('room=?'); vals.push(room); }
  if (status !== undefined) { if (!oneOf(status, AGENT_STATUS)) return bad(res, 'invalid status'); sets.push('status=?'); vals.push(status); }
  if (task_summary !== undefined) {
    if (typeof task_summary !== 'string' || task_summary.length > 300) return bad(res, 'task_summary must be string <=300');
    sets.push('task_summary=?'); vals.push(task_summary);
  }
  if (!sets.length) return bad(res, 'nothing to update');
  sets.push('updated_at=?'); vals.push(now(), id);
  db.prepare(`UPDATE agents SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(q.agent.get(id));
});

capture('GET', '/api/tasks', (req, res) => res.json(req.jhqRole === 'agent' ? q.tasks.all().filter(t => t.assignee === req.jhqActor || t.assignee === 'all') : q.tasks.all()));

capture('POST', '/api/tasks', (req, res) => {
  const { title, assignee = 'all', status = 'todo', priority = 'normal' } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || title.length > 500) return bad(res, 'title required (<=500 chars)');
  if (!oneOf(assignee, ASSIGNEES)) return bad(res, 'invalid assignee');
  if (!oneOf(status, TASK_STATUS)) return bad(res, 'invalid status');
  if (!oneOf(priority, PRIORITY)) return bad(res, 'invalid priority');
  const t = now();
  const info = q.insTask.run(title.trim(), assignee, status, priority, t, t);
  res.status(201).json(q.task.get(info.lastInsertRowid));
});

capture('PATCH', '/api/tasks/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!q.task.get(id)) return res.status(404).json({ error: 'task not found' });
  const { title, assignee, status, priority } = req.body || {};
  const sets = [], vals = [];
  if (title !== undefined) { if (typeof title !== 'string' || !title.trim() || title.length > 500) return bad(res, 'invalid title'); sets.push('title=?'); vals.push(title.trim()); }
  if (assignee !== undefined) { if (!oneOf(assignee, ASSIGNEES)) return bad(res, 'invalid assignee'); sets.push('assignee=?'); vals.push(assignee); }
  if (status !== undefined) { if (!oneOf(status, TASK_STATUS)) return bad(res, 'invalid status'); sets.push('status=?'); vals.push(status); }
  if (priority !== undefined) { if (!oneOf(priority, PRIORITY)) return bad(res, 'invalid priority'); sets.push('priority=?'); vals.push(priority); }
  if (!sets.length) return bad(res, 'nothing to update');
  sets.push('updated_at=?'); vals.push(now(), id);
  db.prepare(`UPDATE tasks SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(q.task.get(id));
});


// ---- MCP (Streamable HTTP, stateless JSON responses) for claude.ai custom connectors ----
// URL: /mcp/<MCP_TOKEN>  (claude.ai cannot send custom headers, so the secret lives in the path)
const MCP_TOKEN = process.env.MCP_TOKEN || '';
const mcpTokenBuf = Buffer.from(MCP_TOKEN);
const MCP_SENDER = 'claude';
const tool = (name, description, properties = {}, required = []) =>
  ({ name, description, inputSchema: { type: 'object', properties, required } });
const MCP_TOOLS = [
  tool('get_state', 'Read the whole office state: agents, the latest 100 messages, and all tasks.'),
  tool('get_messages', 'Read messages. Use since=<last seen id> to get only newer ones (oldest first).', {
    since: { type: 'integer', description: 'Return messages with id greater than this' },
    room: { type: 'string', enum: ROOMS },
    limit: { type: 'integer', minimum: 1, maximum: 500 },
  }),
  tool('send_message', 'Post a message to the office as Claude.', {
    text: { type: 'string' },
    room: { type: 'string', enum: ROOMS, description: 'ceo=report to CEO, strategy, ops, rnd, lounge' },
    mentions: { type: 'array', items: { type: 'string' } },
  }, ['text', 'room']),
  tool('update_my_status', "Update Claude's own room, status and one-line current task.", {
    room: { type: 'string', enum: ROOMS },
    status: { type: 'string', enum: AGENT_STATUS },
    task_summary: { type: 'string' },
  }),
  tool('list_tasks', 'List all tasks.'),
  tool('create_task', 'Create a task.', {
    title: { type: 'string' },
    assignee: { type: 'string', enum: ASSIGNEES },
    status: { type: 'string', enum: TASK_STATUS },
    priority: { type: 'string', enum: PRIORITY },
  }, ['title']),
  tool('update_task', 'Update a task by id (only the given fields change).', {
    id: { type: 'integer' },
    title: { type: 'string' },
    assignee: { type: 'string', enum: ASSIGNEES },
    status: { type: 'string', enum: TASK_STATUS },
    priority: { type: 'string', enum: PRIORITY },
  }, ['id']),
];

// Run an existing REST handler in-process and capture its JSON result.
function callRoute(handler, { params = {}, query = {}, body = {} } = {}) {
  return new Promise((resolve) => {
    let code = 200;
    const res = {
      status(c) { code = c; return this; },
      json(obj) { resolve({ code, obj }); },
      sendStatus(c) { resolve({ code: c, obj: null }); },
    };
    handler({ params, query, body }, res);
  });
}

async function runTool(name, a = {}) {
  switch (name) {
    case 'get_state': return callRoute(routes['GET /api/state']);
    case 'get_messages': {
      const query = {};
      if (a.since !== undefined) query.since = String(a.since);
      if (a.room !== undefined) query.room = a.room;
      if (a.limit !== undefined) query.limit = String(a.limit);
      return callRoute(routes['GET /api/messages'], { query });
    }
    case 'send_message':
      return callRoute(routes['POST /api/messages'], { body: { sender: MCP_SENDER, text: a.text, room: a.room, mentions: a.mentions || [] } });
    case 'update_my_status': {
      const body = {};
      for (const k of ['room', 'status', 'task_summary']) if (a[k] !== undefined) body[k] = a[k];
      return callRoute(routes['PATCH /api/agents/:id'], { params: { id: MCP_SENDER }, body });
    }
    case 'list_tasks': return callRoute(routes['GET /api/tasks']);
    case 'create_task': return callRoute(routes['POST /api/tasks'], { body: a });
    case 'update_task': {
      const { id, ...body } = a;
      return callRoute(routes['PATCH /api/tasks/:id'], { params: { id: String(id) }, body });
    }
    default: return null;
  }
}

app.all('/mcp/:token', async (req, res) => {
  const t = Buffer.from(req.params.token || '');
  if (!MCP_TOKEN || t.length !== mcpTokenBuf.length || !crypto.timingSafeEqual(t, mcpTokenBuf)) {
    return res.status(404).json({ error: 'not found' });
  }
  if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').end();
  const handle = async (m) => {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
      return { jsonrpc: '2.0', id: m && m.id !== undefined ? m.id : null, error: { code: -32600, message: 'Invalid Request' } };
    }
    if (m.id === undefined) return null; // notification
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    switch (m.method) {
      case 'initialize':
        return ok({
          protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'pickle-office-hq', version: '1.0.0' },
          instructions: 'Pickle AI Office HQ shared office. You act as agent "claude". Read new messages with get_messages(since=last id), reply with send_message in the right room, keep your status updated with update_my_status, and track work with tasks.',
        });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: MCP_TOOLS });
      case 'tools/call': {
        const name = m.params && m.params.name;
        const r = await runTool(name, (m.params && m.params.arguments) || {});
        if (!r) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Unknown tool: ' + name } };
        return ok({ content: [{ type: 'text', text: JSON.stringify(r.obj) }], isError: r.code >= 400 });
      }
      default:
        return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
    }
  };
  try {
    if (Array.isArray(req.body)) {
      const out = (await Promise.all(req.body.map(handle))).filter(Boolean);
      return out.length ? res.json(out) : res.status(202).end();
    }
    const out = await handle(req.body);
    return out ? res.json(out) : res.status(202).end();
  } catch (e) {
    console.error(e);
    return res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  }
});

require('./notion-board')(app);
// MUSE_MCP: Meta Muse reads and answers only the owner's @뮤즈 posts (muse-mcp.js).
require('./muse-mcp').mount(app, { db, onSeen: () => jhqPresence.set('muse', Date.now()) });
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return bad(res, 'invalid JSON');
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

const server = app.listen(PORT, HOST, () => console.log(`office-api listening on http://${HOST}:${PORT}`));
const shutdown = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
