'use strict';
/* SLACK_BRIDGE v1 (V6.52): Slack channel <-> office lounge, for the owner only.
   Flow: owner writes in one Slack channel -> this bridge posts it to the office lounge as jihun
   -> the existing Claude/Gemini responders answer -> answers that point at that message
   ("(#id 답변)", "[#id ...", "[토론 #id]") are posted back as replies in the same Slack thread.
   V6.53: web questions that mention an AI are mirrored into the channel as a root message (loop-guarded), and replies join that thread.
   V6.55: work routing. When 클로/제미 tag an answer "[인계→<id>]", this bridge (owner key) posts the
   owner's request to that AI as "[회신 #src] [인계 · ...]" and maps it to the same Slack thread (handoff.js).
   The office stays the source of truth. The bridge only copies text: no jobs, no approvals.
   Security: only events from OWNER (Slack user id) in CHANNEL of TEAM are accepted; bots, edits,
   deletes and every other user are ignored. Socket Mode (outbound websocket), so no public URL.
   Caps: inbound per minute/day, outbound per day; STOP file pauses both directions.
   Health fields in state.json (hb, last_ok, last_err, fails, day, day_count) for health-check.js. */
const fs = require('fs');
const path = require('path');
// HANDOFF (V6.55): deployed next to this file; in the repo it lives in integrations/responders.
const H = (() => { try { return require('./handoff'); } catch { return require('../responders/handoff'); } })();
// TEAMWORK (V6.86): several AIs on one request, one combined result. Optional: without the file only single handoffs work.
const T = (() => { try { return require('./teamwork'); } catch { try { return require('../responders/teamwork'); } catch { return null; } } })();
const OWNERS_FILE = [path.join(__dirname, 'owners.json'), path.join(__dirname, '..', '..', 'config', 'owners.json')].find((f) => fs.existsSync(f));

const AI_NAMES = { claude: '클로', gemini: '제미', gpt: '이음', pickle1: '아리', pickle2: '피클', notion: '노티', muse: '뮤즈' };
const WIRE_NAMES = { claude: 'Claude', gemini: 'Gemini', gpt: 'GPT' };
// Call names (2026-12-10): 아리=pickle1, 피클=pickle2, 클로=claude, 이음=gpt, 제미=gemini, 노티=notion.
// Old full names still work with or without @; the new short names need an @ so ordinary words don't trigger.
const MENTION_MAP = [[/@?(claude|클로드)|@\s*클로/i, 'claude'], [/@?(gemini|제미나이|제미니)|@\s*제미/i, 'gemini'], [/@?(gpt|지피티)|@\s*이음/i, 'gpt'],
  [/@?(pickle\s?1|피클\s?1)|@\s*아리/i, 'pickle1'], [/@?(pickle\s?2|피클\s?2)|@\s*피클(?!\s?[12])/i, 'pickle2'], [/@\s*(노티|노션|notion)/i, 'notion'], [/@\s*(뮤즈|muse)/i, 'muse']];
const DEBATE_NAMES = [[/claude|클로드|@\s*클로/gi, 'claude'], [/gemini|제미나이|제미니|@\s*제미/gi, 'gemini'], [/gpt|지피티|@\s*이음/gi, 'gpt']];

// Label Muse puts on its Slack answers ("[뮤즈] ...").
// Footer Slack adds to connector posts ("*다음을 사용하여 보냄* Muse").
const MUSE_FOOT_RE = /\s*[*_]*(?:다음을 사용하여 보냄|sent using)[*_]*\s*@?(?:muse)?[*_]*\s*$/i;
const MUSE_RE = /^[\s*_>`]*\[\s*뮤즈[^\]\n]{0,20}\][\s*_:]*/;

/* ---------- pure helpers (tested) ---------- */

// A labelled Muse answer inside a thread of the bridged channel. Muse's connector posts under the owner's Slack id,
// with or without an app id, so this is checked apart from accept(), which never lets such a post through as the owner.
function museAnswer(payload, cfg) {
  if (!payload || payload.team_id !== cfg.team) return null;
  const e = payload.event;
  if (!e || e.type !== 'message' || (e.subtype && e.subtype !== 'thread_broadcast')) return null;
  if (e.user !== cfg.owner || e.channel !== cfg.channel || !e.thread_ts || e.thread_ts === e.ts) return null;
  const text = slackToPlain(e.text);
  if (!MUSE_RE.test(text)) return null;
  const body = text.replace(MUSE_RE, '').replace(MUSE_FOOT_RE, '').trim().slice(0, 5900);
  return body ? { ch: e.channel, ts: e.ts, root: e.thread_ts, text: body } : null;
}

// Accept only a plain new message from the owner in the bridged channel.
function accept(payload, cfg) {
  if (!payload || payload.team_id !== cfg.team) return null;
  const e = payload.event;
  if (!e || e.type !== 'message') return null;
  if (e.subtype && e.subtype !== 'thread_broadcast') return null;   // edits, deletes, joins, bot_message ...
  if (e.bot_id || e.app_id) return null;
  if (e.user !== cfg.owner || e.channel !== cfg.channel) return null;
  const text = slackToPlain(e.text);
  if (!text) return null;
  // Muse's Slack connector posts under the owner's name. Its answers are never the owner's words, so never
  // forward them (they may quote web pages). Normally the bot_id/app_id check above already drops them.
  if (MUSE_RE.test(text)) return null;
  return { ch: e.channel, ts: e.ts, root: e.thread_ts || e.ts, text: text.slice(0, 4000) };
}

function slackToPlain(t) {
  if (typeof t !== 'string') return '';
  return t
    .replace(/<@[UW][A-Z0-9]+(\|[^>]*)?>/g, '')
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<!(here|channel|everyone)>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();
}

function mentionsOf(text) {
  const out = [];
  for (const [re, id] of MENTION_MAP) if (re.test(text) && !out.includes(id)) out.push(id);
  return out;
}

// A new Slack message that names nobody goes to 제미, who answers or passes it on. Memory posts have their own reader.
function frontDoor(text, first) {
  const ids = mentionsOf(text);
  const plain = String(text || '').replace(/^\s*\[슬랙\]\s*/, '');
  return first && !ids.length && !/@\s*(?:전체|모두|all\b)|^\[|^기억\s*[:：]/i.test(plain) ? ['gemini'] : ids;
}

// "토론 @클로드 @제미나이 <주제>" -> {opener, partner, topic}. Order = order of the names.
function debateCommand(text) {
  const m = /^\s*토론[:\s]\s*([\s\S]+)$/.exec(text || '');
  if (!m) return null;
  const hits = [];
  for (const [re, id] of DEBATE_NAMES) { re.lastIndex = 0; const x = re.exec(m[1]); if (x && !hits.some((h) => h[1] === id)) hits.push([x.index, id]); }
  hits.sort((a, b) => a[0] - b[0]);
  if (hits.length < 2) return null;
  const topic = m[1].replace(/@?(claude|클로드|gemini|제미나이|제미니|gpt|지피티)|@\s*(클로|제미|이음)/gi, '').trim();
  if (!topic) return null;
  return { opener: hits[0][1], partner: hits[1][1], topic };
}

// Office ids this message answers or continues.
function refsOf(text) {
  const t = String(text || '');
  const ids = [];
  const push = (n) => { const v = Number(n); if (Number.isSafeInteger(v) && v > 0 && !ids.includes(v)) ids.push(v); };
  let x;
  const r1 = /\(#(\d{1,10}) 답변\)/g; while ((x = r1.exec(t))) push(x[1]);
  const r2 = /\[토론 #(\d{1,10})/g; while ((x = r2.exec(t))) push(x[1]);
  const r3 = /^\s*(?:\[자동응답\]\s*)?\[#(\d{1,10})\b/; if ((x = r3.exec(t))) push(x[1]);
  return ids;
}

// Web -> Slack mirror (V6.53): a question the owner wrote in the web 질문창 that calls an AI.
// Never mirrors: Slack-origin posts ("[슬랙]" prefix, already in the map), cancels, anything without a mention.
// Loop guard: the mirror only writes to Slack; it never posts to the office, so no responder is woken by it.
function mirrorable(m) {
  if (!m || m.sender !== 'jihun') return false;
  const text = String(m.text || '');
  if (/^\s*\[슬랙\]/.test(text) || /^\s*\[질문 취소/.test(text) || H.isAuto(text)) return false;
  return Array.isArray(m.mentions) && m.mentions.length > 0;
}

function mirrorText(m) {
  return (`*웹에서 · #${m.id}*\n` + String(m.text || '').trim()).slice(0, 3900);
}

function slackText(m) {
  const who = AI_NAMES[m.sender] || m.sender;
  const body = String(m.text || '').replace(/^\s*\[자동응답\]\s*/, '').replace(/\(#\d+ 답변\)\s*/, '').replace(/\s*\[인계→[a-z0-9-]+\]\s*$/, '').replace(/\n\[협업\]\n(?=\d\. )/, '\n이렇게 나눴어요\n').trim();
  return (`*${who}* · #${m.id}\n` + body).slice(0, 3900);
}

/* ---------- bridge ---------- */

function createBridge(o) {
  const cfg = o.cfg;                      // {team, owner, channel}
  const office = o.office;                // (method, path, body) => json   (jihun key)
  const slack = o.slack;                  // (method, body) => json         (bot token)
  const now = o.now || (() => new Date());
  const log = o.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const stateFile = o.stateFile, killFile = o.killFile;
  const owners = o.owners || [];
  const inPerMin = o.inPerMin || 10, inPerDay = o.inPerDay || 150, outPerDay = o.outPerDay || 400;
  let st = null, minuteHits = [], lastSave = 0;

  const paused = () => !!(killFile && fs.existsSync(killFile));
  function load() { try { st = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { st = null; } return st; }
  function save(force) {
    const t = now().getTime();
    if (!force && t - lastSave < 30000) return;
    lastSave = t; st.hb = now().toISOString();
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify(st));
    fs.renameSync(stateFile + '.tmp', stateFile);
  }
  function rollDay() {
    const d = now().toISOString().slice(0, 10);
    if (st.day !== d) { st.day = d; st.day_count = 0; st.out_count = 0; st.cap_noticed = false; }
  }
  function remember(officeId, ch, root) {
    st.map[officeId] = [ch, root];
    const keys = Object.keys(st.map);
    if (keys.length > 800) for (const k of keys.slice(0, keys.length - 800)) delete st.map[k];
  }
  function seen(key) {
    if (st.seen.includes(key)) return true;
    st.seen.push(key); if (st.seen.length > 500) st.seen.splice(0, st.seen.length - 500);
    return false;
  }
  function fail(kind, msg) {
    st.fails = (st.fails || 0) + 1;
    st.last_err = { at: now().toISOString(), id: 0, kind, msg: String(msg).slice(0, 300) };
    save(true);
  }

  async function sayInThread(ch, root, text) {
    rollDay();
    if ((st.out_count || 0) >= outPerDay) { log('out cap reached'); return false; }
    st.out_count = (st.out_count || 0) + 1;
    const r = await slack('chat.postMessage', { channel: ch, thread_ts: root, text, unfurl_links: false, unfurl_media: false });
    if (!r || !r.ok) throw new Error('slack chat.postMessage ' + (r && r.error));
    return true;
  }
  async function react(ch, ts, name) {
    try { await slack('reactions.add', { channel: ch, timestamp: ts, name }); } catch (e) { log('react', e.message); }
  }

  async function postOffice(text, ch, root, first) {
    const r = await office('POST', '/api/messages', { sender: 'jihun', room: 'lounge', text, mentions: frontDoor(text, first) });
    if (!r || !r.id) throw new Error('office post: no id');
    remember(r.id, ch, root);
    return r.id;
  }

  // Muse's Slack answer -> office, as sender "muse" and under the question it answers. The office endpoint
  // (server/office-api/muse-mcp.js) takes only open @뮤즈 requests, once each, with no mentions, so this can
  // neither speak as the owner nor wake another AI.
  async function onMuse(a) {
    if (seen(a.ch + ':' + a.ts)) return 'dup';
    if (!o.muse) { save(true); return 'muse-off'; }
    if (paused()) { save(true); return 'paused'; }
    if (!Array.isArray(st.muse_src)) st.muse_src = [];
    const ids = Object.keys(st.map).filter((k) => st.map[k][0] === a.ch && st.map[k][1] === a.root).map(Number).sort((x, y) => y - x).slice(0, 10);
    for (const id of ids) {
      st.muse_src.push(id);                                // before posting: tick() must not echo it back to Slack
      let r;
      try { r = await o.muse(id, a.text); } catch (e) { log('muse to office failed', e.message); fail(classify(e), e.message); return 'failed'; }
      if (r && r.ok) {
        remember(r.posted_id, a.ch, a.root);
        if (st.muse_src.length > 200) st.muse_src = st.muse_src.slice(-200);
        save(true); return 'muse';
      }
      st.muse_src.pop();
    }
    save(true); return 'muse-no-request';
  }

  // Slack -> office. Returns a short result code (for tests and logs).
  async function onEvent(payload) {
    const ans = museAnswer(payload, cfg);
    if (ans) return onMuse(ans);
    const msg = accept(payload, cfg);
    if (!msg) return 'ignored';
    if (seen(msg.ch + ':' + msg.ts)) return 'dup';
    if (paused()) { await react(msg.ch, msg.ts, 'double_vertical_bar'); save(true); return 'paused'; }
    rollDay();
    const t = now().getTime();
    minuteHits = minuteHits.filter((x) => t - x < 60000);
    if ((st.day_count || 0) >= inPerDay || minuteHits.length >= inPerMin) {
      const day = (st.day_count || 0) >= inPerDay;
      if (!day || !st.cap_noticed) {
        if (day) st.cap_noticed = true;
        await sayInThread(msg.ch, msg.root, day ? `오늘 슬랙 전달 한도(${inPerDay}건)를 다 썼어요. 비서실 화면에서 이어서 써 주세요.`
          : '1분에 너무 많이 보냈어요. 잠시 뒤 다시 보내 주세요.').catch((e) => log('notice', e.message));
      }
      save(true); return 'cap';
    }
    minuteHits.push(t); st.day_count = (st.day_count || 0) + 1;
    try {
      const d = debateCommand(msg.text);
      if (d) {
        const topicId = await postOffice('[슬랙] ' + d.topic, msg.ch, msg.root);
        // Wire names stay English: the responders' peer-gate parses this bracket.
        const A = WIRE_NAMES[d.opener], B = WIRE_NAMES[d.partner];
        await postOffice(`[슬랙] @${A} @${B} [토론 #${topicId} · ${A}→${B}] 위 주제로 토론해 주세요.`, msg.ch, msg.root);
      } else {
        await postOffice('[슬랙] ' + msg.text, msg.ch, msg.root, msg.root === msg.ts);
      }
      st.last_ok = now().toISOString(); st.fails = 0; save(true);
      await react(msg.ch, msg.ts, 'eyes');
      return 'sent';
    } catch (e) {
      log('to office failed', e.message);
      fail(classify(e), e.message);
      await sayInThread(msg.ch, msg.root, '비서실로 전달하지 못했어요 (서버 오류). 잠시 뒤 다시 보내 주세요.').catch(() => {});
      return 'failed';
    }
  }

  // office -> Slack: relay AI replies to messages that came from Slack.
  async function tick() {
    const msgs = await office('GET', `/api/messages?since=${st.last_id}&limit=50`);
    for (const m of msgs) {
      st.last_id = m.id;
      if (team) { try { await team.see(m); } catch (e) { log(`#${m.id} team error`, e.message); } }
      if (m && st.map[m.id]) continue;                       // already bridged (Slack-origin or mirrored once)
      if (mirrorable(m)) {
        if (paused() || cfg.mirror === false) continue;
        try {
          rollDay();
          if ((st.out_count || 0) >= outPerDay) continue;
          st.out_count = (st.out_count || 0) + 1;
          const r = await slack('chat.postMessage', { channel: cfg.channel, text: mirrorText(m), unfurl_links: false, unfurl_media: false });
          if (!r || !r.ok || !r.ts) throw new Error('slack chat.postMessage ' + (r && r.error));
          remember(m.id, cfg.channel, r.ts);                 // AI replies to #id now land in this Slack thread
          st.last_ok = now().toISOString(); st.fails = 0;
        } catch (e) { log(`#${m.id} mirror failed`, e.message); fail(classify(e), e.message); }
        continue;
      }
      if (!m || m.sender === 'jihun') continue;
      const ref = refsOf(m.text).find((id) => st.map[id]);
      if (m.sender === 'muse' && (st.muse_src || []).includes(ref)) { remember(m.id, ...st.map[ref]); continue; }  // came from Slack
      if (ref) {
        const [ch, root] = st.map[ref];
        remember(m.id, ch, root);            // debate replies to this one land in the same thread
        if (!paused()) {
          try { await sayInThread(ch, root, slackText(m)); st.last_ok = now().toISOString(); st.fails = 0; }
          catch (e) { log(`#${m.id} to slack failed`, e.message); fail(classify(e), e.message); }
        }
      }
      if (cfg.route !== false && !paused()) await handoff(m);
    }
    if (team && !paused()) await team.advance();
    save(msgs.length > 0);
    return msgs.length;
  }

  // Work routing: an answer tagged "[인계→id]" makes the owner AI pick up the original request.
  async function handoff(m) {
    let r;
    try { r = await H.route(m, st, owners, (u) => office('GET', u), now); } catch (e) { log(`#${m.id} route error`, e.message); return; }
    if (!r || (r.owner && team && team.covers(r.srcId, r.owner))) return;
    const where = st.map[r.srcId];
    if (r.sensitive) {
      log(`#${r.srcId} handoff blocked: sensitive`);
      if (where) await sayInThread(where[0], where[1], '보안·권한 변경 요청은 AI끼리 자동으로 넘기지 않아요. 앞선 "넘겼어요" 안내는 무시해 주세요. 지훈 님이 직접 정해 주세요.').catch(() => {});
      return;
    }
    if (r.capped) {
      log(`#${r.srcId} handoff capped`);
      if (where) await sayInThread(where[0], where[1], `오늘 자동 인계 한도(${H.MAX_PER_DAY}건)를 다 써서 넘기지 못했어요. 담당 AI를 직접 불러 주세요.`).catch(() => {});
      return;
    }
    try {
      const p = await office('POST', '/api/messages', r.post);
      if (!p || !p.id) throw new Error('office post: no id');
      if (r.owner === 'muse') await showMuse(r, p.id, where);
      else if (where) remember(p.id, where[0], where[1]);     // the owner AI's "[#p.id ..." answer joins the same Slack thread
      log(`#${r.srcId} handed to ${r.owner} as #${p.id}`);
      save(true);
    } catch (e) {
      log(`#${r.srcId} handoff failed`, e.message);
      fail(classify(e), e.message);
      if (where) await sayInThread(where[0], where[1], '담당 AI에게 넘기지 못했어요 (서버 오류). 담당 AI를 직접 불러 주세요.').catch(() => {});
    }
  }

  // Muse reads the Slack channel, not the office, so a handoff to it must be a visible "@뮤즈" channel post.
  // Its thread answer is then filed under #officeId (onMuse), which the web card already groups with the question.
  async function showMuse(r, officeId, where) {
    rollDay();
    if ((st.out_count || 0) >= outPerDay) throw new Error('slack out cap');
    st.out_count = (st.out_count || 0) + 1;
    const s = await slack('chat.postMessage', { channel: cfg.channel, text: `*자동 인계 · #${officeId}*\n@뮤즈 ${r.request}`.slice(0, 3900), unfurl_links: false, unfurl_media: false });
    if (!s || !s.ok || !s.ts) throw new Error('slack chat.postMessage ' + (s && s.error));
    remember(officeId, cfg.channel, s.ts);
    if (where) await sayInThread(where[0], where[1], '뮤즈가 볼 수 있게 채널에 새 글로 올렸어요. 답은 그 글의 스레드와 웹 질문 카드로 와요.').catch((e) => log('notice', e.message));
  }

  // Teamwork posts go out with the owner's key, like a single handoff, and join the request's Slack thread.
  const team = !T || cfg.route === false || cfg.team_work === false ? null : T.createTeam({
    owners, now, log, state: () => st,
    io: {
      get: (u) => office('GET', u),
      save: () => save(true),
      tell: async (src, text) => { const w = st.map[src]; if (w) await sayInThread(w[0], w[1], text).catch((e) => log('notice', e.message)); },
      dispatch: async (job, s, text) => {
        const p = await office('POST', '/api/messages', { sender: 'jihun', room: 'lounge', text, mentions: [s.owner] });
        if (!p || !p.id) throw new Error('office post: no id');
        const where = st.map[job.src];
        if (s.owner === 'muse') {
          const request = text.slice(text.indexOf('할 일: ')).replace(/이 글 번호로 답하고, 끝난 답은 첫 줄을 "완료:"로 시작해 주세요\. /, '');
          try { await showMuse({ request }, p.id, where); } catch (e) { log(`#${p.id} muse not shown`, e.message); fail(classify(e), e.message); }
        } else if (where) remember(p.id, where[0], where[1]);
        log(`#${job.src} team step to ${s.owner} as #${p.id}`);
        return p.id;
      },
      summon: async (job, text) => {
        const p = await office('POST', '/api/messages', { sender: 'jihun', room: 'lounge', text, mentions: ['claude'] });
        if (!p || !p.id) throw new Error('office post: no id');
        const where = st.map[job.src];
        if (where) remember(p.id, where[0], where[1]);
        log(`#${job.src} team summary asked as #${p.id}`);
        return p.id;
      },
    },
  });

  async function init() {
    if (!load()) {
      const latest = await office('GET', '/api/messages?limit=1');
      st = { last_id: latest.length ? latest[latest.length - 1].id : 0 };
    }
    st.map = st.map || {}; st.seen = st.seen || [];
    rollDay(); save(true);
    return st;
  }

  return { init, tick, onEvent, state: () => st, fail, save };
}

function classify(err) {
  const s = String((err && err.message) || err || '').toLowerCase();
  if (/invalid_auth|not_authed|token_revoked|account_inactive|\b401\b|\b403\b|not_allowed_token_type/.test(s)) return 'auth';
  if (/ratelimited|\b429\b/.test(s)) return 'quota';
  return 'transient';
}

/* ---------- runtime (Socket Mode) ---------- */

function env(name) { const v = process.env[name]; if (!v) { console.error(name + ' missing'); process.exit(1); } return v; }

async function main() {
  const BASE = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
  const OFFICE_KEY = env('OFFICE_KEY_JIHUN');
  const BOT = env('SLACK_BOT_TOKEN'), APP = env('SLACK_APP_TOKEN');
  const cfg = { team: env('SLACK_TEAM_ID'), owner: env('SLACK_OWNER_ID'), channel: env('SLACK_CHANNEL_ID'), route: process.env.ROUTE !== '0', team_work: process.env.TEAM !== '0' };
  const WS = globalThis.WebSocket || require('ws');

  async function office(method, p, body) {
    const r = await fetch(BASE + p, { method, headers: { 'x-api-key': OFFICE_KEY, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }
  // Set by muse-deploy.sh. Without it Muse's answers simply stay in Slack.
  const MUSE_TOKEN = process.env.MUSE_MCP_TOKEN || '';
  const muse = !MUSE_TOKEN ? null : async (id, text) => {
    const r = await fetch(BASE + '/mcp-muse', { method: 'POST', headers: { Authorization: 'Bearer ' + MUSE_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'answer_request', arguments: { id, text } } }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('muse inbox ' + r.status);
    const j = await r.json();
    if (!j.result) throw new Error('muse inbox ' + JSON.stringify(j.error || {}).slice(0, 200));
    return JSON.parse(j.result.content[0].text);
  };
  let lastSlack = 0;
  async function slack(method, body, token = BOT) {
    const wait = 1100 - (Date.now() - lastSlack); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSlack = Date.now();
    const r = await fetch('https://slack.com/api/' + method, { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15000) });
    if (r.status === 429) throw new Error('slack 429 ratelimited');
    return r.json();
  }

  const owners = OWNERS_FILE ? H.loadOwners(OWNERS_FILE) : [];
  console.log(`routing ${cfg.route ? 'on' : 'off'}: ${owners.filter((x) => x.wake === 'office').map((x) => x.id).join(',') || 'no wakeable owners'}`);
  const B = createBridge({ cfg, office, slack, owners, muse, stateFile: path.join(__dirname, 'state.json'), killFile: path.join(__dirname, 'STOP'),
    inPerMin: +process.env.IN_PER_MIN || 10, inPerDay: +process.env.IN_PER_DAY || 150, outPerDay: +process.env.OUT_PER_DAY || 400 });
  await B.init();
  const auth = await slack('auth.test', {});
  if (!auth.ok) { B.fail('auth', 'bot ' + auth.error); console.error('bot token rejected:', auth.error); process.exit(1); }
  console.log(`slack bridge started last_id=${B.state().last_id} channel=${cfg.channel}`);

  let delay = 2000;
  async function connect() {
    try {
      const r = await slack('apps.connections.open', {}, APP);
      if (!r.ok) throw new Error('apps.connections.open ' + r.error);
      const ws = new WS(r.url);
      ws.onopen = () => { delay = 2000; };
      ws.onmessage = async (ev) => {
        let env; try { env = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
        if (env.envelope_id) ws.send(JSON.stringify({ envelope_id: env.envelope_id })); // ack first, always
        if (env.type === 'hello') { console.log('socket ready'); return; }
        if (env.type === 'disconnect') { try { ws.close(); } catch {} return; }
        if (env.type === 'events_api') {
          try { const res = await B.onEvent(env.payload); if (res !== 'ignored') console.log('event', res); }
          catch (e) { console.log('event error', e.message); }
        }
      };
      ws.onclose = () => { setTimeout(connect, delay); delay = Math.min(delay * 2, 60000); };
      ws.onerror = (e) => { console.log('socket error', (e && e.message) || ''); };
    } catch (e) {
      console.log('connect failed', e.message);
      B.fail(classify(e), e.message);
      setTimeout(connect, delay); delay = Math.min(delay * 2, 120000);
    }
  }
  connect();

  const POLL = +process.env.POLL_MS || 2000;
  for (;;) {
    try { await B.tick(); } catch (e) { console.log('poll error', e.message); await new Promise((r) => setTimeout(r, 10000)); }
    await new Promise((r) => setTimeout(r, POLL));
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { mirrorable, mirrorText, museAnswer, accept, slackToPlain, mentionsOf, debateCommand, frontDoor, refsOf, slackText, createBridge, classify };
