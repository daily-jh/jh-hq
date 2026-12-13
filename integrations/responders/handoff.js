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
const SENSITIVE_RE = /보안|권한|비밀번호|비번|패스워드|토큰|api\s?키|시크릿|ssh\s*(?:키|key)|otp|2\s*단계\s*인증|이중\s*인증|2fa|mfa|접근\s?(?:허용|해제|제한)|공유\s?(?:해제|설정)/i;
const TAG_RE = /\s*\[인계→([a-z0-9-]{1,20})\]\s*$/;
const LINE_RE = /\n?[ \t]*인계\s*[:：]\s*([A-Za-z0-9가-힣-]{1,20})[ \t]*\.?\s*$/;

function loadOwners(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(j.owners) ? j.owners : []).filter((o) => o && typeof o.id === 'string' && typeof o.name === 'string');
  } catch { return []; }
}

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

// Lines added to the responder's prompt: the map plus the keyword guess for this message.
function promptBlock(owners, text) {
  if (!owners.length) return '';
  const list = owners.map((o) => `- ${o.id} (${o.name}): ${o.does || ''} [${wakeable(o) ? `자동 인계 요청 가능 · 수신/실행 미확인` : '자동으로 깨울 수 없음, 지훈이 직접 불러야 함'}]`).join('\n');
  const g = suggest(text, owners);
  return `\n\n[업무 담당표]\n${list}\n` + (g ? `키워드로 보면 이 글의 담당 후보: ${g.id} (${g.name})\n` : '') +
    `네가 직접 할 수 없는 일(실제 사이트 조회·신청·예약·취소, 파일·노션 수정, 서버·코드 작업 등)이면:
- 담당이 "자동 인계 요청 가능"이면 "<이름>에게 인계를 요청합니다. 실제 수신·실행은 아직 미확인입니다."라고 쓰고, 맨 마지막 줄에 "인계: <id>"만 따로 적어. 전달 성공이나 회신 시간을 보장하지 마.
- 담당이 "자동으로 깨울 수 없음"이면 넘기지 말고 "<이름>은 자동으로 깨울 수 없어서 직접 불러 주셔야 해요"라고 솔직히 말해.
- 보안·권한·비밀번호·토큰·공유 설정을 바꾸는 요청이면 넘기지 말고 "보안·권한 변경은 제가 넘기거나 처리하지 않아요. 지훈 님이 직접 정해 주세요"라고 말해. 이런 요청을 처리했다고 말하지 마.
- 지훈에게 "직접 가서 물어보라"고 돌려보내지 마. 네가 바로 답할 수 있는 일이면 "인계:" 줄을 쓰지 마.`;
}

// Responder side: strip the model's "인계: <id>" line; keep a tag only for a wakeable owner.
function tagReply(text, owners) {
  let body = String(text || '').trim();
  const m = LINE_RE.exec(body);
  if (!m) return { body, owner: null };
  body = body.slice(0, m.index).trim();
  const o = byId(owners, m[1]);
  if (!wakeable(o)) return { body, owner: null };
  return { body: `${body} [인계→${o.id}]`, owner: o.id };
}

// A post made by the router (or any owner post that is itself a handoff). Responders skip these.
function isHandoff(text) { return /\[인계 · /.test(String(text || '').slice(0, 120)); }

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
      `(지시자 지훈 · 담당 ${o.name} · 상태 인계 요청 · 수신/실행 미확인 · 원글 #${src.id}) 처리 결과는 이 글 번호로 회신해 주세요. 자동 인계 글입니다.`,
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
  if (!(typeof m.id === 'number' || typeof m.id === 'string' && /^\d+$/.test(m.id))) return null;
  const replyId = Number(m.id);
  if (!Number.isSafeInteger(srcId) || srcId <= 0 || !Number.isSafeInteger(replyId) || replyId <= srcId) return null;
  if (!Array.isArray(st.handed)) st.handed = [];
  if (st.handed.includes(srcId) || (st.handoff_pending && st.handoff_pending[String(srcId)])) return null;
  const day = now().toISOString().slice(0, 10);
  if (st.handoff_day !== day) { st.handoff_day = day; st.handoff_n = 0; }
  let r;
  try { r = await getMessages(`/api/messages?since=${srcId - 1}&limit=1`); } catch { return null; }
  const src = Array.isArray(r) ? r.find((x) => x && Number(x.id) === srcId) : null;
  if (!src || src.sender !== 'jihun' || src.room !== 'lounge' || isHandoff(src.text)) return null;
  // Another route may have claimed this source while GET was pending (same process only).
  if (st.handed.includes(srcId) || (st.handoff_pending && st.handoff_pending[String(srcId)])) return null;
  if (typeof src.text !== 'string' || !src.text.trim()) return null;
  if (SENSITIVE_RE.test(src.text)) { st.handed.push(srcId); if (st.handed.length > KEEP) st.handed = st.handed.slice(-KEEP); return { sensitive: true, srcId }; }
  // Recheck the day after the async GET. Keep the existing UTC cap policy.
  const currentDay = now().toISOString().slice(0, 10);
  if (st.handoff_day !== currentDay) { st.handoff_day = currentDay; st.handoff_n = 0; }
  if (st.handoff_n >= MAX_PER_DAY) return { capped: true, srcId };
  st.handed.push(srcId);
  if (st.handed.length > KEEP) st.handed = st.handed.slice(-KEEP);
  st.handoff_n += 1;
  return { srcId, owner: o.id, post: handoffPost(src, m.sender, o) };
}

module.exports = { SENSITIVE_RE, loadOwners, suggest, promptBlock, tagReply, isHandoff, requestText, handoffPost, route, MAX_PER_DAY };
