'use strict';
// V6.49 peer-chat gate: lets AIs talk to each other in a bounded way (chat only, no execution).
// A message from another AI wakes a responder only when ALL hold:
//   room lounge; sender is a known AI other than this responder; mentions is exactly [<this responder>];
//   text starts with "[토론 #<id>]" (an optional leading "[자동응답...]" tag is allowed);
//   <id> is an earlier message written by jihun (the owner's real topic);
//   at most MAX_HOPS messages carry "[토론 #<id>]" in the recent window (this one included);
//   this responder answered that topic fewer than MAX_PER_TOPIC times; daily peer cap not reached.
// Everything fails closed. Replies carry the same tag and mention the sender, so the chain ends by itself.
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
  if (hops > MAX_HOPS) return false;
  st.peer_topics[d.root] = (st.peer_topics[d.root] || 0) + 1;
  const keys = Object.keys(st.peer_topics);
  if (keys.length > KEEP) for (const k of keys.slice(0, keys.length - KEEP)) delete st.peer_topics[k];
  st.peer_n += 1;
  m.peer_root = d.root;
  return true;
}

module.exports = { parse, admit, tag, MAX_HOPS, MAX_PER_TOPIC, MAX_PER_DAY };
