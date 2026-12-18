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
const { createHash } = require('crypto');
// HANDOFF (V6.55): deployed next to this file; in the repo it lives in integrations/responders.
const H = (() => { try { return require('./handoff'); } catch { return require('../responders/handoff'); } })();
const OWNERS_FILE = [path.join(__dirname, 'owners.json'), path.join(__dirname, '..', '..', 'config', 'owners.json')].find((f) => fs.existsSync(f));

const AI_NAMES = { claude: '클로', gemini: '제미', gpt: '이음', pickle1: '아리', pickle2: '피클', notion: '노티' };
const WIRE_NAMES = { claude: 'Claude', gemini: 'Gemini', gpt: 'GPT' };
// Call names (2026-12-10): 아리=pickle1, 피클=pickle2, 클로=claude, 이음=gpt, 제미=gemini, 노티=notion.
// Old full names still work with or without @; the new short names need an @ so ordinary words don't trigger.
const MENTION_MAP = [[/@?(claude|클로드)|@\s*클로/i, 'claude'], [/@?(gemini|제미나이|제미니)|@\s*제미/i, 'gemini'], [/@?(gpt|지피티)|@\s*이음/i, 'gpt'],
  [/@?(pickle\s?1|피클\s?1)|@\s*아리/i, 'pickle1'], [/@?(pickle\s?2|피클\s?2)|@\s*피클(?!\s?[12])/i, 'pickle2'], [/@\s*(노티|노션|notion)/i, 'notion']];
const DEBATE_NAMES = [[/claude|클로드|@\s*클로/gi, 'claude'], [/gemini|제미나이|제미니|@\s*제미/gi, 'gemini'], [/gpt|지피티|@\s*이음/gi, 'gpt']];

/* ---------- pure helpers (tested) ---------- */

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
  if (/^\s*\[슬랙\]/.test(text) || /^\s*\[질문 취소/.test(text) || H.isHandoff(text)) return false;
  return Array.isArray(m.mentions) && m.mentions.length > 0;
}

function mirrorText(m) {
  return (`*웹에서 · #${m.id}*\n` + String(m.text || '').trim()).slice(0, 3900);
}

function slackText(m) {
  const who = AI_NAMES[m.sender] || m.sender;
  const body = String(m.text || '').replace(/^\s*\[자동응답\]\s*/, '').replace(/\(#\d+ 답변\)\s*/, '').replace(/\s*\[인계→[a-z0-9-]+\]\s*$/, '').trim();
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
  let st = null, minuteHits = [], lastSave = 0, lastRecovery = null;
  const MAX_PENDING_HANDOFFS = 100;
  const MAX_LEDGER_HANDOFFS = 500;
  const REVIEW_AFTER_MS = 24 * 60 * 60 * 1000;
  const ALERT_INTERVAL_MS = 6 * 60 * 60 * 1000;
  const MAX_DEFERRED_REPLIES = 50;

  const paused = () => !!(killFile && fs.existsSync(killFile));
  function load() {
    if (!fs.existsSync(stateFile)) { st = null; return st; }
    st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (!st || typeof st !== 'object' || Array.isArray(st) || !Number.isSafeInteger(st.last_id) || st.last_id < 0) throw new Error('invalid bridge state; manual recovery required');
    return st;
  }
  function queueSummary() {
    const base = {schema:1, observed_at:now().toISOString(), active_limit:MAX_PENDING_HANDOFFS, ledger_limit:MAX_LEDGER_HANDOFFS, route_enabled:cfg.route!==false, paused:paused()};
    if (st.handoff_fault) return {...base,status:'degraded',reason:'invalid_ledger',active:null,total:null,items:[]};
    const rows = Object.entries(st.handoff_pending || {});
    const active = rows.filter(([,p])=>p.status==='unknown'||p.status==='confirmed').length;
    const counts = {unknown:0,confirmed:0,rejected:0,review:0};
    const items = rows.map(([key,p])=>{
      counts[p.status]++;
      const requested = Date.parse(p.requested_at);
      return {source_id:Number(key), owner:/^[a-z0-9-]{1,20}$/.test(p.owner||'')?p.owner:null,status:p.status,
        requested_at:Number.isFinite(requested)?new Date(requested).toISOString():null,
        age_minutes:Number.isFinite(requested)&&requested<=now().getTime()?Math.floor((now().getTime()-requested)/60000):null,
        reason:p.status==='review'?'manual_review_required':p.status==='rejected'?'server_rejected':p.overflow?'reply_overflow':p.status==='unknown'?'write_unconfirmed':'reply_recovery_pending',
        deferred_count:(p.deferred||[]).length};
    }).sort((a,b)=>(b.age_minutes??-1)-(a.age_minutes??-1)||a.source_id-b.source_id);
    return {...base,status:active>=MAX_PENDING_HANDOFFS||rows.length>=MAX_LEDGER_HANDOFFS?'blocked':rows.length?'attention':'clear',
      active,total:rows.length,counts,items:items.slice(0,20),truncated:items.length>20};
  }
  function save(force) {
    const t = now().getTime();
    if (!force && t - lastSave < 30000) return;
    lastSave = t; st.hb = now().toISOString();
    st.handoff_queue_summary = queueSummary();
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

  async function postOffice(text, ch, root) {
    const r = await office('POST', '/api/messages', { sender: 'jihun', room: 'lounge', text, mentions: mentionsOf(text) });
    if (!r || !r.id) throw new Error('office post: no id');
    remember(r.id, ch, root);
    return r.id;
  }

  // Slack -> office. Returns a short result code (for tests and logs).
  async function onEvent(payload) {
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
        await postOffice('[슬랙] ' + msg.text, msg.ch, msg.root);
      }
      st.last_ok = now().toISOString(); st.fails = 0; save(true);
      await react(msg.ch, msg.ts, 'eyes');
      return 'sent';
    } catch (e) {
      log('to office failed', e.message);
      fail(classify(e), e.message);
      await sayInThread(msg.ch, msg.root, '비서실 전달 결과 미확인 · 서버 기록을 확인하기 전 같은 요청을 다시 보내지 마세요.').catch(() => {});
      return 'failed';
    }
  }


  // Persist only a fingerprint and identifiers, never duplicate the request body.
  function fingerprint(m) {
    if (!m || typeof m.text !== 'string' || !Array.isArray(m.mentions)) return null;
    return createHash('sha256').update(JSON.stringify([m.sender, m.room, m.text, m.mentions])).digest('hex');
  }
  function validMessageId(x) {
    return (typeof x === 'number' || typeof x === 'string' && /^\d+$/.test(x)) &&
      Number.isSafeInteger(Number(x)) && Number(x) > 0;
  }
  function finishHandoff(key, p) {
    const pending = st.handoff_pending[key];
    if (!pending || !validMessageId(p && p.id) || Number(p.id) <= pending.after_id ||
        fingerprint(p) !== pending.fingerprint) return false;
    if (pending.where) remember(p.id, pending.where[0], pending.where[1]);
    if (!Array.isArray(st.handed)) st.handed = [];
    if (!st.handed.includes(Number(key))) st.handed.push(Number(key));
    st.handed = st.handed.slice(-300);
    // Keep deferred replies until they are relayed or explicitly reviewed.
    if ((pending.deferred || []).length || pending.overflow) {
      st.handoff_pending[key] = {...pending, status:'confirmed', confirmed_id:Number(p.id)};
    } else delete st.handoff_pending[key];
    st.last_ok = now().toISOString(); st.fails = 0;
    try { save(true); } catch (e) { st.handoff_pending[key] = pending; throw e; }
    return true;
  }
  // A failed search is not proof of no write. Never resend from this path.
  async function recoverHandoff(key) {
    const pending = st.handoff_pending[key];
    if (!pending || pending.status !== 'unknown') return false;
    let since = pending.after_id, matches = [];
    for (let page = 0; page < 2; page++) {
      const rows = await office('GET', '/api/messages?since=' + since + '&room=lounge&limit=500');
      if (!Array.isArray(rows)) return false;
      for (const row of rows) {
        if (!validMessageId(row && row.id) || Number(row.id) <= since) return false;
        since = Number(row.id);
        if (fingerprint(row) === pending.fingerprint) matches.push(row);
      }
      if (rows.length < 500) return matches.length === 1 && finishHandoff(key, matches[0]);
    }
    return false; // incomplete scan: do not infer uniqueness or absence
  }
  // During an unresolved write, remember exact server message IDs only.
  // Do not route a deferred reply as a new AI instruction.
  function observePendingMessage(m) {
    if (!m || m.sender !== 'jihun' || !H.isHandoff(m.text) || !validMessageId(m.id)) return false;
    const fp = fingerprint(m);
    let matched = false;
    for (const p of Object.values(st.handoff_pending)) {
      if (p.status !== 'unknown' || Number(m.id) <= p.after_id || fp !== p.fingerprint) continue;
      matched = true;
      p.observed_ids = p.observed_ids || [];
      if (!p.observed_ids.includes(Number(m.id))) {
        if (p.observed_ids.length < 2) p.observed_ids.push(Number(m.id));
        else p.overflow = true;
        save(true);
      }
    }
    return matched;
  }
  function deferPendingReply(m) {
    if (!m || m.sender === 'jihun' || m.room !== 'lounge' || !validMessageId(m.id)) return false;
    const refs = refsOf(m.text);
    const targets = Object.values(st.handoff_pending).filter(p =>
      p.where && p.status === 'unknown' && (p.observed_ids || []).some(id => refs.includes(id)));
    if (!targets.length) return false;
    for (const p of targets) {
      p.deferred = p.deferred || [];
      if (!p.deferred.some(r => r.id === Number(m.id))) {
        if (p.deferred.length < MAX_DEFERRED_REPLIES) {
          const matchingRefs = refs.filter(id => (p.observed_ids || []).includes(id));
          p.deferred.push({id:Number(m.id), ref:matchingRefs[0], sender:m.sender,
            status:targets.length === 1 && matchingRefs.length === 1 && refs.length === 1 ? 'queued':'review'});
        } else p.overflow = true;
        save(true);
      }
    }
    return true;
  }
  async function flushDeferredReplies(key, budget) {
    const p = st.handoff_pending[key];
    if (!p || p.status !== 'confirmed' || !p.where || p.overflow || (p.observed_ids || []).length > 1) return 0;
    let used = 0;
    for (const item of p.deferred || []) {
      if (used >= budget || paused()) break;
      if (item.status !== 'queued') continue;
      if (item.ref !== p.confirmed_id || st.map[item.id]) {
        item.status = 'review'; save(true); continue;
      }
      const rows = await office('GET','/api/messages?since='+(item.id-1)+'&room=lounge&limit=1');
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!row || Number(row.id) !== item.id || row.sender !== item.sender || row.room !== 'lounge' ||
          refsOf(row.text).length !== 1 || refsOf(row.text)[0] !== p.confirmed_id) {
        item.status = 'review'; save(true); continue;
      }
      rollDay();
      if ((st.out_count || 0) >= outPerDay || paused()) break;
      // An external Slack write has no proven idempotency here. Reserve the
      // attempt durably and never automatically replay an ambiguous result.
      item.status = 'unknown'; save(true);
      used++;
      try {
        if (await sayInThread(p.where[0],p.where[1],slackText(row))) {
          remember(item.id,p.where[0],p.where[1]);
          item.status = 'delivered'; save(true);
        }
      } catch (e) { fail(classify(e),'deferred Slack reply outcome unknown #' + item.id); }
    }
    if ((p.deferred || []).every(r => r.status === 'delivered')) {
      delete st.handoff_pending[key]; save(true);
    }
    return used;
  }
  function agePendingHandoffs() {
    let changed = false;
    for (const p of Object.values(st.handoff_pending)) {
      const at = Date.parse(p.requested_at);
      if (['unknown','confirmed'].includes(p.status) && Number.isFinite(at) && now().getTime()-at>=REVIEW_AFTER_MS) {
        // Review is not proof of absence. Preserve record and dedupe; no retry or deletion.
        p.previous_status=p.status; p.status='review'; changed=true;
      }
    }
    if(changed) save(true);
  }
  async function notifyQueueBlocked(reason) {
    if (paused()) return;
    const t=now().getTime(), previous=st.handoff_alert_at;
    if(Number.isFinite(previous)&&t-previous<ALERT_INTERVAL_MS)return;
    rollDay();
    if((st.out_count||0)>=outPerDay)return;
    st.handoff_alert_at=t; save(true);
    try {
      await sayInThread(cfg.channel,undefined,reason==='invalid_ledger'
        ? '자동 인계 중지 · 인계 기록 형식 오류. 기존 기록을 보존했습니다. 운영 담당 확인이 필요합니다.'
        : '자동 인계 확인 필요 · 미확인 업무 기록 한도에 도달했습니다. 자동 재전송 없이 운영 담당 확인이 필요합니다.');
    } catch(e) {log('handoff queue notice outcome unknown');}
  }
  async function recoverPendingHandoffs() {
    if (st.handoff_fault) {if(cfg.route!==false)await notifyQueueBlocked('invalid_ledger');return;}
    if (paused() || cfg.route === false || (lastRecovery !== null && now().getTime() - lastRecovery < 60000)) return;
    lastRecovery = now().getTime();
    agePendingHandoffs();
    if(queueSummary().status==='blocked')await notifyQueueBlocked('capacity');
    const keys = Object.keys(st.handoff_pending).filter(key => st.handoff_pending[key].status === 'unknown' || st.handoff_pending[key].status === 'confirmed' && (st.handoff_pending[key].deferred || []).some(r => r.status === 'queued'));
    const start = keys.length ? (st.handoff_recovery_cursor || 0) % keys.length : 0;
    let budget = 3;
    for (const key of keys.slice(start).concat(keys.slice(0, start)).slice(0, 3)) {
      try {
        await recoverHandoff(key);
        if (budget > 0) budget -= await flushDeferredReplies(key,budget);
      } catch (e) { log('handoff recovery read failed', key); }
    }
    st.handoff_recovery_cursor = start + 3;
  }

  // office -> Slack: relay AI replies to messages that came from Slack.
  async function tick() {
    await recoverPendingHandoffs();
    const msgs = await office('GET', `/api/messages?since=${st.last_id}&limit=50`);
    for (const m of msgs) {
      st.last_id = m.id;
      if (m && st.map[m.id]) continue;                       // already bridged (Slack-origin or mirrored once)
      if (!st.handoff_fault && (observePendingMessage(m) || deferPendingReply(m))) continue;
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
    save(msgs.length > 0);
    return msgs.length;
  }

  // Work routing: an answer tagged "[인계→id]" makes the owner AI pick up the original request.
  async function handoff(m) {
    if(st.handoff_fault)return;
    if (queueSummary().status==='blocked') {
      log('handoff recovery queue full; automatic routing paused');
      await notifyQueueBlocked('capacity'); return;
    }
    let r;
    try { r = await H.route(m, st, owners, (u) => office('GET', u), now); } catch (e) { log(`#${m.id} route error`, e.message); return; }
    if (!r) return;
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
    const key = String(r.srcId);
    const pending = { after_id: Number(m.id), owner: r.owner, fingerprint: fingerprint(r.post),
      where: where || null, status: 'unknown', requested_at: now().toISOString() };
    st.handoff_pending[key] = pending;
    // Persist before POST. If disk write fails, no POST is attempted.
    save(true);
    try {
      const p = await office('POST', '/api/messages', r.post);
      if (!finishHandoff(key, p) && !await recoverHandoff(key)) throw new Error('office handoff: unverified response');
      log('#' + r.srcId + ' handoff server record confirmed');
    } catch (e) {
      if (!st.handoff_pending[key]) return;
      // Only documented application-level pre-insert rejections are definitive.
      if ([400,401,403].includes(e.status) && e.office_rejected === true) pending.status = 'rejected';
      else {
        try { if (await recoverHandoff(key)) return; } catch (_) { /* remain unknown */ }
      }
      fail(classify(e), 'handoff ' + pending.status + ' #' + key);
      if (where) await sayInThread(where[0], where[1], pending.status === 'rejected'
        ? '인계 요청이 서버에서 거절되었습니다. 원글 #' + key + ' 확인이 필요합니다.'
        : '인계 결과 미확인 · 원글 #' + key + ' · 서버 기록 확인 전 자동 재전송하지 않습니다.').catch(() => {});
    }
  }

  async function init() {
    if (!load()) {
      const latest = await office('GET', '/api/messages?limit=1');
      st = { last_id: latest.length ? latest[latest.length - 1].id : 0 };
    }
    st.map = st.map || {}; st.seen = st.seen || [];
    if (st.handoff_pending === undefined) st.handoff_pending = {};
    // Preserve a malformed ledger in place. Do not reset claims or start new routing.
    // A corrupt top-level state still fails closed in load().
    try {
    if (!st.handoff_pending || typeof st.handoff_pending !== 'object' || Array.isArray(st.handoff_pending)) throw new Error('invalid pending handoff state');
    for (const [key,p] of Object.entries(st.handoff_pending)) {
      if (!validMessageId(key) || !p || !validMessageId(p.after_id) || p.after_id <= Number(key) || !/^[a-f0-9]{64}$/.test(p.fingerprint) || !['unknown','rejected','confirmed','review'].includes(p.status) || (p.where !== null && (!Array.isArray(p.where) || p.where.length !== 2 || !p.where.every(x => typeof x === 'string')))) throw new Error('invalid pending handoff entry');
      if (p.observed_ids !== undefined && (!Array.isArray(p.observed_ids) || p.observed_ids.length > 2 || !p.observed_ids.every(id => Number.isSafeInteger(id) && id > p.after_id))) throw new Error('invalid pending observed IDs');
      if (p.status === 'confirmed' && (!Number.isSafeInteger(p.confirmed_id) || p.confirmed_id <= p.after_id)) throw new Error('invalid confirmed handoff ID');
      if (p.deferred !== undefined && (!Array.isArray(p.deferred) || p.deferred.length > MAX_DEFERRED_REPLIES || !p.deferred.every(r => r && Number.isSafeInteger(r.id) && Number.isSafeInteger(r.ref) && r.id > r.ref && r.ref > p.after_id && typeof r.sender === 'string' && ['queued','review','unknown','delivered'].includes(r.status)))) throw new Error('invalid deferred reply state');
    }
    delete st.handoff_fault;
    } catch(e) {st.handoff_fault='invalid_ledger';log('handoff ledger degraded; automatic routing disabled');}
    rollDay(); save(true);
    return st;
  }

  return { init, tick, onEvent, state: () => st, queueSummary, fail, save };
}

function classify(err) {
  const s = String((err && err.message) || err || '').toLowerCase();
  if ((err && err.status===403)||/\b403\b|role scope denied|message_write_forbidden|sender_mismatch/.test(s)) return 'forbidden';
  if (/invalid_auth|not_authed|token_revoked|account_inactive|\b401\b|not_allowed_token_type/.test(s)) return 'auth';
  if (/ratelimited|\b429\b/.test(s)) return 'quota';
  return 'transient';
}

/* ---------- runtime (Socket Mode) ---------- */

function env(name) { const v = process.env[name]; if (!v) { console.error(name + ' missing'); process.exit(1); } return v; }

async function main() {
  const BASE = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
  const OFFICE_KEY = env('OFFICE_KEY_JIHUN');
  const BOT = env('SLACK_BOT_TOKEN'), APP = env('SLACK_APP_TOKEN');
  const cfg = { team: env('SLACK_TEAM_ID'), owner: env('SLACK_OWNER_ID'), channel: env('SLACK_CHANNEL_ID'), route: process.env.ROUTE !== '0' };
  const WS = globalThis.WebSocket || require('ws');

  async function office(method, p, body) {
    const r = await fetch(BASE + p, { method, headers: { 'x-api-key': OFFICE_KEY, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (!r.ok) {
      const raw = (await r.text()).slice(0, 200);
      const err = new Error(method + ' ' + p + ' -> ' + r.status);
      err.status = r.status;
      let body; try { body = JSON.parse(raw); } catch (_) {}
      err.office_rejected = method === 'POST' && p === '/api/messages' && !!body &&
        (r.status === 401 && body.error === 'unauthorized' ||
         r.status === 403 && ['role scope denied','message_write_forbidden','sender_mismatch'].includes(body.error) ||
         r.status === 400 && typeof body.error === 'string' && /^(text required|room must be one of|mentions must be an array)/.test(body.error));
      throw err;
    }
    return r.json();
  }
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
  const B = createBridge({ cfg, office, slack, owners, stateFile: path.join(__dirname, 'state.json'), killFile: path.join(__dirname, 'STOP'),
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
module.exports = { mirrorable, mirrorText, accept, slackToPlain, mentionsOf, debateCommand, refsOf, slackText, createBridge, classify };
