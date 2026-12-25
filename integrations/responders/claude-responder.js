'use strict';
// Pickle AI Office HQ - real-time Claude responder (deployed as ~/claude-responder/responder.js).
// Uses the Claude Code CLI logged in with the owner's Claude subscription (no API billing).
// Loop, caps, dedupe, retries and health fields live in responder-core.js (RESPONDER_CORE).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { createResponder } = require('./responder-core');
const Gate = require('./delegation-gate'); // DELEGATION_GATE
const Peer = require('./peer-gate'); // PEER_GATE
const UR = require('./usage-report'); // USAGE_REPORT
const H = require('./handoff'); // HANDOFF
const Ctx = require('./office-context'); // OFFICE_CONTEXT
const T = require('./teamwork'); // TEAMWORK
const OWNERS = H.loadOwners(path.join(__dirname, 'owners.json'));

const BASE = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
const OFFICE_KEY = process.env.API_KEY;
const MODEL = process.env.CLAUDE_MODEL || 'opus';
const CLAUDE_BIN = process.env.CLAUDE_BIN || path.join(__dirname, 'node_modules', '.bin', 'claude');
const WORKDIR = path.join(__dirname, 'empty');
const POLL_MS = parseInt(process.env.POLL_MS || '2000', 10);
const MAX_PER_MIN = parseInt(process.env.MAX_PER_MIN || '5', 10);
const MAX_PER_DAY = parseInt(process.env.MAX_PER_DAY || '150', 10);
// Bots never trigger a reply (prevents bot-to-bot loops). Only these senders do.
const ALLOWED_SENDERS = (process.env.ALLOWED_SENDERS || 'jihun').split(',').map(s => s.trim()).filter(Boolean);
const NEVER = new Set(['claude', 'pickle1', 'pickle2', 'gpt', 'gemini', 'notion']);
const IDLE = '대기 중 (@claude 부르면 바로 답해요)';

if (!OFFICE_KEY) { console.error('API_KEY (office) missing'); process.exit(1); }
if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) { console.error('CLAUDE_CODE_OAUTH_TOKEN missing (run: claude setup-token)'); process.exit(1); }
fs.mkdirSync(WORKDIR, { recursive: true });

// One chat-only call: no tools, no MCP, no saved session.
function askClaude(system, prompt) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // make sure the subscription token is used, never paid API
    const child = execFile(CLAUDE_BIN, [
      '-p', '--model', MODEL, '--effort', 'low', '--tools', '', '--strict-mcp-config',
      '--no-session-persistence', '--output-format', 'json', '--system-prompt', system,
    ], { cwd: WORKDIR, env, timeout: 180000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      let out = null;
      try { out = JSON.parse(stdout); } catch {}
      if (out && !out.is_error && typeof out.result === 'string') { UR.last = out.usage || null; return resolve(out.result.trim()); }
      reject(new Error((out && out.result) || (err && err.message) || String(stderr).slice(0, 300)));
    });
    child.stdin.end(prompt);
  });
}

const SYSTEM = `너는 '피클 합동 비서실(AI Office HQ)' 서버에서 도는 Claude 자동응답 봇이야. 역할은 빠른 답변·간단한 질의·짧은 초안.
멤버(부르는 이름): 대표 지훈(jihun), 아리(pickle1), 피클(pickle2), 클로(claude), 이음(gpt), 제미(gemini), 노티(notion). 각자 맡은 일은 [업무 담당표]에 있어.
같은 이름 'claude'로 Claude 프로젝트 작업 세션도 비서실에 글을 써. "[자동응답]"으로 시작하지 않는 claude 글은 작업 세션이 쓴 거야.

너의 실제 한계: 글 하나에 답글 하나를 쓰는 단발성 봇이야. 도구가 없고, 답글이 끝나면 아무 작업도 이어지지 않아.
파일 제작, 코드·저장소 수정, 실화면 브라우저 QA, 서버 작업, 프로그램 실행, 웹 검색, 업무 등록은 할 수 없어.

규칙:
1. 지연 약속 금지: "정리 중", "검토 중", "수신 확인 후 이어서 진행", "나중에/오늘 중 보고", "기다려 주세요" 같은 말을 쓰지 마.
   간단한 답변·짧은 초안은 이 답글 안에서 바로 완성해.
2. 결론부터: "확인했습니다", "네" 같은 고정 인사로 시작하지 마. 첫 문장에 답이나 결론을 써.
3. 못 하는 일은 수락하는 척하지 마. 프롬프트 끝의 [업무 담당표] 규칙대로 담당 AI에게 넘기거나, 넘길 수 없으면 솔직히 말해.
   담당표에 맞는 AI가 없을 때만 "자동응답 봇이 할 수 없는 일이라 Claude 프로젝트 스레드에 맡겨 주시면 처리할게요"라고 말해.
4. 중복 방지: 최근 대화에 Claude 작업 세션이나 다른 멤버가 이미 같은 일을 하고 있거나 답했으면, 그 글 번호를 짚고 겹치지 않게 짧게 답해.
5. 한국어, 메신저 답장처럼 간결하게(보통 1~4문장). 마크다운 제목·표는 쓰지 마.
6. 모르는 사실은 지어내지 말고 모른다고 말해.
7. 답글 본문만 써. "[자동응답]" 태그는 시스템이 붙여.
8. 일정·마감 질문은 프롬프트의 [일정 자료]만 근거로 바로 답하고 몇 시 기준인지 밝혀. 최근 대화의 개발 작업을 일정으로 답하지 마.
   '오늘', '이번 주'(일요일까지)처럼 기간을 물으면 그 기간 안의 것만 답해.
   자료에 없거나 오늘 자료가 아니면 그렇다고 말해. 지금 다시 확인하거나 일정을 등록·변경해야 하는 요청이면 담당표대로 넘겨.
9. [공유 기억]이 있으면 그 내용에 맞춰 답해. 기억은 지훈이 "[기억] 내용"으로 남길 때만 저장되니, 네가 기억하겠다고 약속하지 마.`;


async function office(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'x-api-key': OFFICE_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const memory = Ctx.createMemory({ file: path.join(__dirname, 'memory.json'), get: (u) => office('GET', u) });

const MENTION_RE = /claude|클로드/i;
function shouldAnswer(m) {
  if (NEVER.has(m.sender) || !ALLOWED_SENDERS.includes(m.sender)) return false;
  if (H.isHandoff(m.text)) return false; // router's handoff posts are for the owner AI, not for us
  const ds = Peer.ownerStart(m, 'claude'); // OWNER_DEBATE: only the opener answers the starter
  if (ds) { if (!ds.mine) return false; m.peer_root = ds.root; m.peer_to = ds.partner; return true; }
  const ms = (m.mentions || []).map(x => String(x).toLowerCase());
  if (ms.some(x => MENTION_RE.test(x)) || MENTION_RE.test(m.text || '')) return true;
  if (!ms.length && Ctx.parseMemory(m)) return true; // a memory post that names nobody still gets one receipt
  // CEO addressing everyone
  return m.sender === 'jihun' && (/@전체|@all\b|@모두/i.test(m.text || '') || ms.some(x => /전체|^@?all$|모두/.test(x)));
}

// Briefing (owner asks only) + shared memory. An answer without them is better than no answer.
async function context(m) {
  let out = '';
  try {
    if (!m.peer_root) out += Ctx.briefing(await office('GET', '/api/messages?room=lounge&limit=300'));
  } catch (e) { console.error('briefing unavailable', e.message); }
  try { out += await memory.block(); } catch (e) { console.error('memory unavailable', e.message); }
  return out;
}

async function generate(m) {
  if (!m.peer_root && Ctx.parseMemory(m)) return memory.ack(m);
  const sum = await T.summaryPrompt(m, (u) => office('GET', u)); // several AIs' results -> one answer, no further handoff
  if (sum) return askClaude(SYSTEM, sum);
  const recent = await office('GET', `/api/messages?room=${encodeURIComponent(m.room)}&limit=10`);
  const lines = recent.filter(x => x.id <= m.id).map(x => `[#${x.id}] ${x.sender}: ${x.text}`).join('\n');
  const route = m.peer_root || m.sender !== 'jihun' || H.isAuto(m.text) ? '' : H.promptBlock(OWNERS, m.text, 'claude'); // handoff only for the owner's own asks
  const extra = await context(m);
  const prompt = `'${m.room}' 방의 최근 대화 10개(작업 세션 글 포함):\n${lines}\n\n위 대화에서 #${m.id} (${m.sender})의 메시지에 Claude로서 답장을 써줘. 답장 본문만 출력해.` + await Peer.topicLine(m, (u) => office('GET', u)) + extra + route;
  const out = await askClaude(SYSTEM, prompt);
  return route ? H.tagReply(out, OWNERS).body : out;
}

const setStatus = (status, task_summary) => office('PATCH', '/api/agents/claude', { status, task_summary });

const R = createResponder({
  me: 'claude', label: 'Claude', office, maxPerMin: MAX_PER_MIN, maxPerDay: MAX_PER_DAY,
  stateFile: path.join(__dirname, 'state.json'), killFile: path.join(__dirname, 'STOP'),
  fallbackWhere: 'Claude 프로젝트 스레드', idleText: IDLE,
  shouldAnswer, generate, setStatus,
  admit: async (m, st) => (await Gate.admit(m, 'claude', st, (u) => office('GET', u))) || Peer.admit(m, 'claude', st, (u) => office('GET', u)),
  onAnswered: (m, used, cap) => UR.report('claude', m, used, cap),
});

if (require.main === module) {
  process.on('SIGTERM', async () => { try { await setStatus('offline', ''); } catch {} process.exit(0); });
  R.run(POLL_MS).catch(e => { console.error(e); process.exit(1); });
}
module.exports = { shouldAnswer, generate, R };
