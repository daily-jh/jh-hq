'use strict';
// V6.49 peer-chat gate: lets AIs talk to each other in a bounded way (chat only, no execution).
// A message from another AI wakes a responder only when ALL hold:
//   room lounge; sender is a known AI other than this responder; mentions is exactly [<this responder>];
//   text starts with "[토론 #<id>]" (an optional leading "[자동응답...]" tag is allowed);
//   <id> is an earlier message written by jihun (the owner's real topic);
//   a debate has at most MAX_HOPS posts carrying "[토론 #<id>]"; the last one is the conclusion;
//   this responder answered that topic fewer than MAX_PER_TOPIC times; daily peer cap not reached.
// Everything fails closed. Replies carry the same tag and mention the sender; the concluding reply mentions
// only the owner, so it wakes no AI and the chain ends there.
const AIS = new Set(['pickle1', 'pickle2', 'gpt', 'claude', 'gemini']);
const RESPONDERS = new Set(['claude', 'gemini']);
const HEAD = /^(?:\[자동응답[^\]]*\]\s*)?\[토론 #([1-9][0-9]{0,9})\]/;
const MAX_HOPS = 6;
const MAX_PER_TOPIC = 3;
const MAX_PER_DAY = 30;
const LOOKBACK = 500;
const KEEP = 200;

function parse(m, me) {
  if (!m || !RESPONDERS.has(me) || m.room !== 'lounge' || !AIS.has(m.sender) || m.sender === me) return null;
  if (!Array.isArray(m.mentions) || m.mentions.length !== 1 || m.mentions[0] !== me) return null;
  if (typeof m.text !== 'string') return null;
  const h = HEAD.exec(m.text);
  if (!h) return null;
  const root = Number(h[1]);
  if (!Number.isSafeInteger(root) || root >= m.id) return null;
  return { root };
}

function tag(root) { return '[토론 #' + root + ']'; }

// V6.51 owner-started debate (office "AI 토론" button). jihun posts
//   "[개인 업무] @클로드 @제미나이 [토론 #<topic id> · Claude→Gemini] ..."
// The first AI named inside the bracket opens; it replies with the normal "[토론 #id]" tag and mentions
// the second AI, so the existing admit() path carries the rest with the same caps. Other responders skip
// the starter (they are called by the opener), so the topic never forks into two chains.
const OWNER_START = /\[토론 #([1-9][0-9]{0,9})([^\]\n]{1,80})\]/;
const NAMES = [[/claude|클로드/gi, 'claude'], [/gemini|제미나이|제미니/gi, 'gemini'], [/gpt|지피티/gi, 'gpt'],
  [/pickle\s?1|피클\s?1/gi, 'pickle1'], [/pickle\s?2|피클\s?2/gi, 'pickle2']];
function ownerStart(m, me) {
  if (!m || m.sender !== 'jihun' || m.room !== 'lounge' || typeof m.text !== 'string') return null;
  const h = OWNER_START.exec(m.text.slice(0, 600));
  if (!h) return null;
  const root = Number(h[1]);
  if (!Number.isSafeInteger(root) || !(root < Number(m.id))) return null;
  const hits = [];
  for (const [re, id] of NAMES) { re.lastIndex = 0; const x = re.exec(h[2]); if (x) hits.push([x.index, id]); }
  hits.sort((a, b) => a[0] - b[0]);
  if (hits.length < 2) return null;
  return { root, opener: hits[0][1], partner: hits[1][1], mine: hits[0][1] === me };
}

// The other AI could not answer (quota, login, daily cap, personal-data block): wrap up instead of arguing on.
const FAIL_RE = /지금은 답을 만들지 못했어요|자동응답 한도\(\d+회\)를 다 써서|Gemini로 보내지 않았어요/;
// An early conclusion ends the debate only after both sides have spoken.
function canConclude(m) { return !!(m && m.peer_root && (m.peer_hops || 0) >= 2); }
function isFailure(body) { return FAIL_RE.test(String(body || '')); }
function isClosing(m, body) {
  if (!m || !m.peer_root) return false;
  if (isFailure(body)) return !!m.peer_failed; // first failure hands the conclusion to the other AI; a second one stops
  return !!(m.peer_close || (canConclude(m) && /^[\s*]*결론/.test(String(body || ''))));
}

// One-line topic reminder for the model: the topic post may be older than the recent window.
async function topicLine(m, getMessages) {
  if (!m || !m.peer_root) return '';
  let text = '';
  try {
    const r = await getMessages('/api/messages?since=' + (m.peer_root - 1) + '&limit=1');
    const t = Array.isArray(r) ? r.find((x) => x && x.id === m.peer_root) : null;
    if (t) text = String(t.text || '').replace(/^\s*\[개인 업무\]\s*/, '').slice(0, 500);
  } catch { text = ''; }
  const other = m.peer_to || m.sender;
  const head = '\n\n[토론 안내] 지훈이 연 토론 #' + m.peer_root + (text ? ' (주제: ' + text + ')' : '') + '. 상대는 ' + other + '. ';
  if (m.peer_close) {
    return head + (m.peer_failed ? '상대가 답을 만들지 못해서 네가 혼자 마무리해. ' : '이번이 마지막 차례야. ') +
      '새 주장을 더하지 말고 지금까지 나온 의견을 지훈이 바로 쓸 수 있게 정리해. 세 줄로 써:\n결론: (하나로 고른 답)\n갈린 점: (없으면 "없음")\n다음 할 일: (지훈이 할 일 하나, 없으면 "없음")';
  }
  return head + '상대 의견에 동의/반박을 분명히 하고 새 근거나 대안을 하나 보태. 2~4문장.' +
    (canConclude(m) ? ' 더 다툴 것이 없으면 첫 줄을 "결론:"으로 시작해 "갈린 점:", "다음 할 일:"까지 세 줄로 정리해. 그러면 토론이 끝나.' : ' "결론:"으로 시작하지 마.');
}

// st is the responder's persisted state; mutated, caller saves. On success sets m.peer_root.
async function admit(m, me, st, getMessages, now = () => new Date()) {
  const d = parse(m, me);
  if (!d) return false;
  const day = now().toISOString().slice(0, 10);
  if (st.peer_day !== day) { st.peer_day = day; st.peer_n = 0; }
  if (!st.peer_topics || typeof st.peer_topics !== 'object') st.peer_topics = {};
  if ((st.peer_topics[d.root] || 0) >= MAX_PER_TOPIC || st.peer_n >= MAX_PER_DAY) return false;
  let recent;
  try { recent = await getMessages('/api/messages?limit=' + LOOKBACK); } catch { return false; }
  if (!Array.isArray(recent)) return false;
  const src = recent.find((x) => x && x.id === d.root);
  if (!src || src.sender !== 'jihun') return false;
  const hops = recent.filter((x) => x && typeof x.text === 'string' && x.id >= d.root && x.text.includes(tag(d.root))).length;
  const failed = isFailure(m.text);
  if (hops >= MAX_HOPS + (failed ? 1 : 0)) return false; // one extra turn so a failed last turn still gets a conclusion
  st.peer_topics[d.root] = (st.peer_topics[d.root] || 0) + 1;
  const keys = Object.keys(st.peer_topics);
  if (keys.length > KEEP) for (const k of keys.slice(0, keys.length - KEEP)) delete st.peer_topics[k];
  st.peer_n += 1;
  m.peer_root = d.root;
  m.peer_hops = hops;
  m.peer_failed = failed;
  m.peer_close = failed || hops + 1 >= MAX_HOPS; // this reply is the last one: it must be the conclusion
  return true;
}

module.exports = { isClosing, isFailure, parse, admit, tag, ownerStart, topicLine, MAX_HOPS, MAX_PER_TOPIC, MAX_PER_DAY };
