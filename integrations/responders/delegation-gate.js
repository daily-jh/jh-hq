'use strict';
// V6.46 delegation gate for the Claude / Gemini responders (chat answers only, no execution).
// A message from the authenticated sender "pickle1" may wake a responder when ALL hold:
//   room is lounge; mentions is exactly [<this responder>]; text starts with "[위임 #<id>]";
//   <id> is an earlier message written by jihun (the owner's real request); that <id> was not answered before;
//   the daily delegation cap is not reached. Everything fails closed.
// Sender identity itself is enforced by the server's role keys (see docs/v6/sender-auth-probe-20261208.md).
const SENDER = 'pickle1';
const RESPONDERS = new Set(['claude', 'gemini']);
const HEAD = /^\[위임 #([1-9][0-9]{0,9})\]/;
const MAX_PER_DAY = 20;
const KEEP = 500;
const LOOKBACK = 500;

function parse(m, me) {
  if (!m || !RESPONDERS.has(me) || m.sender !== SENDER || m.room !== 'lounge') return null;
  if (!Array.isArray(m.mentions) || m.mentions.length !== 1 || m.mentions[0] !== me) return null;
  if (typeof m.text !== 'string') return null;
  const h = HEAD.exec(m.text);
  if (!h) return null;
  const src = Number(h[1]);
  if (!Number.isSafeInteger(src) || src >= m.id) return null;
  return { src };
}

// st is the responder's persisted state object; it is mutated (and must be saved by the caller).
async function admit(m, me, st, getMessages, now = () => new Date()) {
  const d = parse(m, me);
  if (!d) return false;
  const day = now().toISOString().slice(0, 10);
  if (st.deleg_day !== day) { st.deleg_day = day; st.deleg_n = 0; }
  if (!Array.isArray(st.delegated)) st.delegated = [];
  if (st.delegated.includes(d.src) || st.deleg_n >= MAX_PER_DAY) return false;
  let recent;
  try { recent = await getMessages(`/api/messages?limit=${LOOKBACK}`); } catch { return false; }
  const src = Array.isArray(recent) && recent.find(x => x && x.id === d.src);
  if (!src || src.sender !== 'jihun') return false;
  st.delegated.push(d.src);
  if (st.delegated.length > KEEP) st.delegated = st.delegated.slice(-KEEP);
  st.deleg_n += 1;
  return true;
}

module.exports = { parse, admit, SENDER, MAX_PER_DAY };
