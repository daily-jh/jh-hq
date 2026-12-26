'use strict';
// Pickle AI Office HQ - real-time Gemini responder (deployed as ~/gemini-responder/responder.js).
// Free tier Gemini API key, no billing. No npm dependencies (Node 18+ fetch).
// Loop, caps, dedupe, retries and health fields live in responder-core.js (RESPONDER_CORE).
const fs = require('fs');
const path = require('path');
const { createResponder } = require('./responder-core');
const Gate = require('./delegation-gate'); // DELEGATION_GATE
const Peer = require('./peer-gate'); // PEER_GATE
const UR = require('./usage-report'); // USAGE_REPORT
const H = require('./handoff'); // HANDOFF
const Ctx = require('./office-context'); // OFFICE_CONTEXT
const OWNERS = H.loadOwners(path.join(__dirname, 'owners.json'));

const BASE = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
const OFFICE_KEY = process.env.API_KEY;
const GKEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
const POLL_MS = parseInt(process.env.POLL_MS || '2000', 10);
const MAX_PER_MIN = parseInt(process.env.MAX_PER_MIN || '4', 10);
const MAX_PER_DAY = parseInt(process.env.MAX_PER_DAY || '100', 10);
const ALLOWED_SENDERS = (process.env.ALLOWED_SENDERS || 'jihun').split(',').map(s => s.trim()).filter(Boolean);
const NEVER = new Set(['claude', 'pickle1', 'pickle2', 'gpt', 'gemini', 'notion']);

if (!OFFICE_KEY) { console.error('API_KEY (office) missing'); process.exit(1); }
if (!GKEY) { console.error('GEMINI_API_KEY missing'); process.exit(1); }

// ---- personal-data filter: these never leave the server ----
const PII = [
  /\d{6}\s*-\s*[1-8]\d{6}/,                       // resident registration no.
  /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/,           // mobile
  /0\d{1,2}-\d{3,4}-\d{4}/,                        // landline
  /[\w.+-]+@[\w-]+\.[\w.]+/,                       // email
  /\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}/,           // card
  /\d{2,6}-\d{2,6}-\d{2,7}/,                       // bank account-like
  /\b(sk-|AIza|ghp_|xox[bp]-)\S{8,}/,              // secrets
  /주민(등록)?번호|계좌|비밀번호|카드번호|여권|사례관리|내담자|대상자|환자|진단명|병명|상담\s*기록|주소지|생년월일|신용정보/,
];
// A full date such as 2026-12-25 looks like an account number to the pattern above; it is not personal data.
const DATE = /(?<![\d-])20\d{2}-(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01])(?![\d-])/g;
const hasPII = t => { const s = String(t || '').replace(DATE, ' '); return PII.some(re => re.test(s)); };

const SYSTEM = `너는 '피클 합동 비서실(AI Office HQ)' 서버에서 도는 Gemini 자동응답 봇이야. 역할은 빠른 답변·간단한 질의·짧은 초안.
멤버(부르는 이름): 대표 지훈(jihun), 아리(pickle1), 피클(pickle2), 클로(claude), 이음(gpt), 제미(gemini), 노티(notion). 각자 맡은 일은 [업무 담당표]에 있어.
같은 이름 'gemini'로 Gemini 앱(작업 세션)도 비서실에 글을 써. "[자동응답]"으로 시작하지 않는 gemini 글은 앱 Gemini가 쓴 거야.

너의 실제 한계: 글 하나에 답글 하나를 쓰는 단발성 봇이야. 답글이 끝나면 아무 작업도 이어지지 않아.
파일 제작, 실화면 브라우저 QA, 설계 통합, 서버 작업, 프로그램 실행(hydrogend 등), 웹 검색, 업무 등록은 할 수 없어.

규칙:
1. 지연 약속 금지: "정리 중", "검토 중", "수신 확인 후 이어서 진행", "나중에/오늘 중 보고", "기다려 주세요" 같은 말을 쓰지 마.
   간단한 답변·짧은 초안은 이 답글 안에서 바로 완성해.
2. 결론부터: "확인했습니다", "네" 같은 고정 인사로 시작하지 마. 첫 문장에 답이나 결론을 써.
3. 못 하는 일은 수락하는 척하지 마. 프롬프트 끝의 [업무 담당표] 규칙대로 담당 AI에게 넘기거나, 넘길 수 없으면 솔직히 말해.
   담당표에 맞는 AI가 없을 때만 "자동응답 봇이 할 수 없는 일이라 Gemini 앱 작업 세션에서 이어서 해야 해요"라고 말해.
   필요하면 그 작업에 필요한 정보(코드, 경로, 오류 메시지 등)만 짧게 적어.
4. 중복 방지: 최근 대화에 앱 Gemini나 다른 멤버가 이미 같은 일을 하고 있거나 답했으면, 그 글 번호를 짚고 겹치지 않게 짧게 답해. 새 초안을 임의로 만들지 마.
5. 한국어, 메신저 답장처럼 간결하게(보통 1~4문장, 짧은 초안은 필요한 만큼). 마크다운 제목·표는 쓰지 마.
6. 모르는 사실은 지어내지 말고 모른다고 말해. 개인정보는 묻거나 다루지 마.
7. 답글 본문만 써. "[자동응답]" 태그는 시스템이 붙여.
8. 너에게는 지훈의 일정·마감 자료가 없어. 최근 대화의 개발 작업이나 짐작을 일정으로 답하지 말고, 담당표대로 넘겨.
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

async function askGemini(prompt) {
  const r = await fetch(`${process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': GKEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 2000, temperature: 0.6 },
    }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  UR.last = j.usageMetadata || null;
  if (!r.ok) throw new Error(`gemini ${r.status} ${(j.error && (j.error.status || '') + ' ' + (j.error.message || '') || '').slice(0, 200)}`);
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  return parts.map(p => p.text || '').join('').trim();
}

const memory = Ctx.createMemory({ file: path.join(__dirname, 'memory.json'), get: (u) => office('GET', u) });

const MENTION_RE = /gemini|제미나이|제미니/i;
function shouldAnswer(m) {
  if (NEVER.has(m.sender) || !ALLOWED_SENDERS.includes(m.sender)) return false;
  if (H.isHandoff(m.text)) return false; // router's handoff posts are for the owner AI, not for us
  const ds = Peer.ownerStart(m, 'gemini'); // OWNER_DEBATE: only the opener answers the starter
  if (ds) { if (!ds.mine) return false; m.peer_root = ds.root; m.peer_to = ds.partner; return true; }
  const ms = (m.mentions || []).map(x => String(x).toLowerCase());
  if (ms.some(x => MENTION_RE.test(x)) || MENTION_RE.test(m.text || '')) return true;
  return /@전체|@all\b|@모두/i.test(m.text || '');
}

async function generate(m) {
  if (!m.peer_root && Ctx.parseMemory(m)) return memory.ack(m);
  const recent = await office('GET', `/api/messages?room=${encodeURIComponent(m.room)}&limit=10`);
  const lines = recent.filter(x => x.id <= m.id && !hasPII(x.text) && !Ctx.hasSchedule(x))
    .map(x => `[#${x.id}] ${x.sender}: ${String(x.text).slice(0, 600)}`).join('\n');
  const prompt = `'${m.room}' 방의 최근 대화 10개(개인정보·일정 글 제외, 앱 Gemini 글 포함):\n${lines}\n\n#${m.id} (${m.sender})의 메시지에 Gemini로서 답장을 써줘. 답장 본문만.`;
  const tl = await Peer.topicLine(m, (u) => office('GET', u));
  const route = m.peer_root || m.sender !== 'jihun' || H.isAuto(m.text) ? '' : H.promptBlock(OWNERS, m.text, 'gemini'); // handoff only for the owner's own asks
  let mem = '';
  try { mem = await memory.block((t) => !hasPII(t)); } catch (e) { console.error('memory unavailable', e.message); }
  const out = await askGemini(prompt + (hasPII(tl) ? '' : tl) + mem + route);
  return route ? H.tagReply(out, OWNERS).body : out;
}

// Post as "gemini" if the office knows that agent; otherwise as claude with a [Gemini] tag.
let SENDER = 'gemini', PREFIX = '[자동응답] ';

const R = createResponder({
  me: 'gemini', label: 'Gemini', office, maxPerMin: MAX_PER_MIN, maxPerDay: MAX_PER_DAY,
  stateFile: path.join(__dirname, 'state.json'), killFile: path.join(__dirname, 'STOP'),
  fallbackWhere: 'Gemini 앱', sender: () => SENDER, prefix: () => PREFIX,
  shouldAnswer, generate,
  setStatus: (status, task_summary) => office('PATCH', '/api/agents/' + SENDER, { status, task_summary }),
  idleText: '대기 중',
  precheck: (m) => (hasPII(m.text) ? '개인정보로 보이는 내용이 있어 Gemini로 보내지 않았어요. 빼고 다시 불러 주세요.' : null),
  admit: async (m, st) => (await Gate.admit(m, 'gemini', st, (u) => office('GET', u))) || Peer.admit(m, 'gemini', st, (u) => office('GET', u)),
  onAnswered: (m, used, cap) => UR.report('gemini', m, used, cap),
});

async function main() {
  try {
    const st = await office('GET', '/api/state');
    const ids = (st.agents || []).map(a => a.id || a.name);
    if (!ids.includes('gemini')) { SENDER = 'claude'; PREFIX = '[자동응답·Gemini] '; }
  } catch (e) { console.log(new Date().toISOString(), 'state check failed', e.message); }
  await R.run(POLL_MS);
}

if (require.main === module) {
  process.on('SIGTERM', () => process.exit(0));
  main().catch(e => { console.error(e); process.exit(1); });
}
module.exports = { shouldAnswer, hasPII, generate, R };
