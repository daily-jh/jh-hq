'use strict';
/* HANDOFF v1 (V6.55): one front door, AIs route the work among themselves.
   1. The owner map (config/owners.json, deployed next to this file as owners.json) says who does what
      and whether that AI can be woken automatically (wake "office": 아리·피클 answer the owner's lounge posts).
   2. A chat-only responder (클로·제미) that cannot do the job ends its answer with "인계: <id>".
      tagReply() turns that into a visible "[인계→<id>]" tag, only for owners that can really be woken.
   3. The router (runs in the Slack bridge, which holds the owner's key) sees the tag on an answer to an
      owner message and posts "[회신 #src] [인계 · 제미→피클] @피클 ..." as the owner, so the owner AI
      works on it like any request, and its "[#id · 피클2]" answer returns to the same Slack/web thread.
   Guards: one handoff per source message, daily cap, a handoff is never handed off again, only
   claude/gemini answers to a real owner message count, responders ignore handoff posts. Fail closed. */
const fs = require('fs');

const ROUTERS = new Set(['claude', 'gemini']);          // AIs whose answers may request a handoff
const FROM_NAMES = { claude: '클로', gemini: '제미' };
const MAX_PER_DAY = 20;
const KEEP = 300;
// Security / permission changes are never handed off automatically: only the owner decides those.
const SENSITIVE_RE = /보안|권한|비밀번호|패스워드|토큰|api\s?키|시크릿|접근\s?(?:허용|해제|제한)|공유\s?(?:해제|설정)/i;
const TAG_RE = /\s*\[인계→([a-z0-9-]{1,20})\]\s*$/;
const LINE_RE = /\n?[ \t]*인계\s*[:：]\s*([A-Za-z0-9가-힣-]{1,20})[ \t]*\.?\s*$/;

function loadOwners(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(j.owners) ? j.owners : []).filter((o) => o && typeof o.id === 'string' && typeof o.name === 'string');
  } catch { return []; }
}

// Plan (V6.86, teamwork.js): the model writes "협업:" and lines "1. <id> | 할 일 | 1,2"; planReply() shows them as
// "[협업]" and "1. 피클: 할 일" / "3. 아리 (1, 2번 결과를 받아서): 할 일", and readPlan() reads that back in the router.
const MAX_STEPS = 4;
const PLAN_RE = /\n?[ \t*]*협업\s*[:：][ \t*]*\n((?:\s*\d{1,2}[.)]\s*[^\n|]+\|[^\n]+(?:\n|$))+)\s*$/;
const SHOWN_RE = /\n\[협업\]\n((?:\d\. [^\n]+(?:\n|$))+)\s*$/;

const byId = (owners, id) => owners.find((o) => o.id === id || o.name === id) || null;
const wakeable = (o) => !!(o && o.wake === 'office');

// Owner whose keywords appear most in the text (ties: first in the file). null if none.
function suggest(text, owners) {
  const t = String(text || '');
  let best = null, hits = 0;
  for (const o of owners) {
    const n = (o.keywords || []).filter((k) => k && t.includes(k)).length;
    if (n > hits) { best = o; hits = n; }
  }
  return best;
}

const wakeNote = (o) => wakeable(o) ? `자동으로 넘길 수 있음, 보통 ${o.eta_min || 10}분`
  : o.wake === 'chat' ? '비서실에서 부르면 바로 대화로 답함, 실행은 못 함' : '자동으로 깨울 수 없음, 지훈이 직접 불러야 함';

// Lines added to the responder's prompt: its own role, the map, and the keyword guess for this message.
function promptBlock(owners, text, me) {
  if (!owners.length) return '';
  const self = me ? owners.find((o) => o.id === me) : null;
  const list = owners.map((o) => `- ${o.id} (${o.name}${o === self ? ', 너' : ''}): ${o.does || ''} [${wakeNote(o)}]`).join('\n');
  const g = suggest(text, owners);
  return (self && self.rule ? `\n\n[너의 역할] 너는 ${self.name}. ${self.rule}` : '') + `\n\n[업무 담당표]\n${list}\n` + (g ? `키워드로 보면 이 글의 담당 후보: ${g.id} (${g.name})\n` : '') +
    `네가 직접 할 수 없는 일(실제 사이트 조회·신청·예약·취소, 파일·노션 수정, 서버·코드 작업 등)이면:
- 담당이 "자동으로 넘길 수 있음"이면 "<이름>에게 넘겼어요. 보통 <N>분 안에 이 스레드로 답이 와요."라고 쓰고, 맨 마지막 줄에 "인계: <id>"만 따로 적어.
- 요청 하나를 "자동으로 넘길 수 있음"인 AI 둘 이상이 나눠 해야 하거나, 한 AI의 결과를 다른 AI가 이어받아야 하면 "인계:" 대신 어떻게 나눴는지 한 문장으로 쓰고, 맨 끝에 아래 형식만 적어(최대 ${MAX_STEPS}단계, 같은 일을 겹치게 주지 말 것):
협업:
1. <id> | 그 AI가 할 일을 이것만 읽어도 알게 구체적으로
2. <id> | 할 일 | 1
  세 번째 칸은 먼저 끝나야 하는 번호(없으면 비움). 그 결과는 자동으로 전달되고, 다 모이면 클로가 하나로 종합해. 한 AI로 되는 일이면 "인계:"를 써. 지훈이 말하지 않은 결제·예약·신청·취소·발송은 할 일에 넣지 마.
- 담당이 "자동으로 깨울 수 없음"이면 넘기지 말고 "<이름>은 자동으로 깨울 수 없어서 직접 불러 주셔야 해요"라고 솔직히 말해.
- 보안·권한·비밀번호·토큰·공유 설정을 바꾸는 요청이면 넘기지 말고 "보안·권한 변경은 제가 넘기거나 처리하지 않아요. 지훈 님이 직접 정해 주세요"라고 말해. 이런 요청을 처리했다고 말하지 마.
- 지훈에게 "직접 가서 물어보라"고 돌려보내지 마. 네가 바로 답할 수 있는 일이면 "인계:" 줄을 쓰지 마.`;
}

// Responder side: strip the model's "인계: <id>" line; keep a tag only for a wakeable owner.
function tagReply(text, owners) {
  let body = String(text || '').trim();
  const p = planReply(body, owners);
  if (p) return p;
  const m = LINE_RE.exec(body);
  if (!m) return { body, owner: null };
  body = body.slice(0, m.index).trim();
  const o = byId(owners, m[1]);
  if (!wakeable(o)) return { body, owner: null };
  return { body: `${body} [인계→${o.id}]`, owner: o.id };
}

// Model's "협업:" block -> visible step list. Unknown or unwakeable AIs are dropped; one step left = plain handoff.
function planReply(body, owners) {
  body = body.replace(/^[ \t]*```\w*[ \t]*$/gm, '').trim();      // the model sometimes fences the block
  const m = PLAN_RE.exec(body);
  if (!m) return null;
  const head = body.slice(0, m.index).trim(), kept = [], renum = {};
  for (const l of m[1].split('\n')) {
    const x = /^\s*(\d{1,2})[.)]\s*([^|]+)\|([^|]+)(?:\|(.*))?$/.exec(l);
    if (!x || kept.length >= MAX_STEPS) continue;
    const o = byId(owners, x[2].replace(/[*`@<>]/g, '').trim()), todo = x[3].replace(/@(?=\S)/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!wakeable(o) || !todo) continue;
    renum[x[1]] = kept.length + 1;
    const after = [...new Set((String(x[4] || '').match(/\d{1,2}/g) || []).map((n) => renum[n]).filter((n) => n && n <= kept.length))];
    kept.push({ o, todo, after });
  }
  if (!kept.length) return { body: head, owner: null };
  if (kept.length === 1) return { body: `${head} [인계→${kept[0].o.id}]`, owner: kept[0].o.id };
  return { owner: null, plan: kept.length, body: `${head}\n[협업]\n` + kept.map((k, i) =>
    `${i + 1}. ${k.o.name}${k.after.length ? ` (${k.after.join(', ')}번 결과를 받아서)` : ''}: ${k.todo}`).join('\n') };
}

// Router side: 클로/제미's answer with a step list -> {src, steps:[{owner, name, text, after}]} (after is 0-based), or null.
function readPlan(m, owners) {
  if (!m || !ROUTERS.has(m.sender) || m.room !== 'lounge') return null;
  const t = String(m.text || ''), x = SHOWN_RE.exec(t), ref = /\(#(\d{1,10}) 답변\)/.exec(t.slice(0, 80));
  if (!x || !ref || /\[토론 #/.test(t) || !(Number(ref[1]) < Number(m.id))) return null;
  const steps = [];
  for (const l of x[1].trim().split('\n')) {
    const y = /^(\d)\. (\S+?)(?: \(([\d, ]+)번 결과를 받아서\))?: (.+)$/.exec(l), o = y && byId(owners, y[2]);
    if (!y || !wakeable(o) || Number(y[1]) !== steps.length + 1) return null;
    const after = (y[3] || '').split(',').map((n) => Number(n) - 1).filter((n) => n >= 0);
    if (after.some((n) => n >= steps.length)) return null;
    steps.push({ owner: o.id, name: o.name, text: y[4], after });
  }
  return steps.length >= 2 && steps.length <= MAX_STEPS ? { src: Number(ref[1]), steps } : null;
}

// A post made by the router (or any owner post that is itself a handoff). Responders skip these.
function isHandoff(text) { return /\[인계 · /.test(String(text || '').slice(0, 120)); }

// Any automatic post under the owner's key: it must never start new work by itself.
function isAuto(text) { return isHandoff(text) || /\[종합 요청 #/.test(String(text || '').slice(0, 120)); }

// Clean copy of the owner's request for the handoff post: no channel prefixes, no @mentions of chat bots.
function requestText(text) {
  return String(text || '')
    .replace(/^\s*(?:\[(?:슬랙|개인 업무)\]\s*)+/, '')
    .replace(/@\s*(?:claude|클로드|클로|gemini|제미나이|제미니|제미|전체|all|모두)/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 1500);
}

function handoffPost(src, from, o) {
  const f = FROM_NAMES[from] || from;
  return {
    sender: 'jihun', room: 'lounge', mentions: [o.id],
    text: `[회신 #${src.id}] [인계 · ${f}→${o.name}] @${o.name} 지훈 님 요청을 ${f}가 넘겨요: "${requestText(src.text)}"\n` +
      `(지시자 지훈 · 담당 ${o.name} · 상태 진행중 · 원글 #${src.id}) 처리 결과는 이 글 번호로 회신해 주세요. 자동 인계 글입니다.`,
  };
}

// Router side. m = an office message. Returns {src, owner, post} to send, or null. Mutates st (caller saves).
async function route(m, st, owners, getMessages, now = () => new Date()) {
  if (!m || !ROUTERS.has(m.sender) || m.room !== 'lounge') return null;
  const t = String(m.text || '');
  const tag = TAG_RE.exec(t);
  const ref = /\(#(\d{1,10}) 답변\)/.exec(t);
  if (!tag || !ref) return null;
  if (/\[토론 #/.test(t)) return null;                 // debates stay debates
  const o = byId(owners, tag[1]);
  if (!wakeable(o)) return null;
  const srcId = Number(ref[1]);
  if (!Number.isSafeInteger(srcId) || srcId >= Number(m.id)) return null;
  if (!Array.isArray(st.handed)) st.handed = [];
  if (st.handed.includes(srcId)) return null;
  const day = now().toISOString().slice(0, 10);
  if (st.handoff_day !== day) { st.handoff_day = day; st.handoff_n = 0; }
  if (st.handoff_n >= MAX_PER_DAY) return { capped: true, srcId };
  let r;
  try { r = await getMessages(`/api/messages?since=${srcId - 1}&limit=1`); } catch { return null; }
  const src = Array.isArray(r) ? r.find((x) => x && Number(x.id) === srcId) : null;
  if (!src || src.sender !== 'jihun' || src.room !== 'lounge' || isAuto(src.text)) return null;
  if (SENSITIVE_RE.test(src.text)) { st.handed.push(srcId); return { sensitive: true, srcId }; }
  st.handed.push(srcId);
  if (st.handed.length > KEEP) st.handed = st.handed.slice(-KEEP);
  st.handoff_n += 1;
  return { srcId, owner: o.id, request: requestText(src.text), post: handoffPost(src, m.sender, o) };
}

module.exports = { SENSITIVE_RE, ROUTERS, FROM_NAMES, MAX_STEPS, planReply, readPlan, isAuto, loadOwners, suggest, promptBlock, tagReply, isHandoff, requestText, handoffPost, route, MAX_PER_DAY };
