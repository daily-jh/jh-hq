'use strict';
/* RESPONDER_CORE v1 (V6.48): shared loop for the Claude / Gemini office auto-responders.
   Fixes from the 2026-12-10 audit:
   - daily cap survives restarts (count kept in state.json, not only in memory)
   - crash-safe dedupe: before posting, look for our own "(#id 답변)" reply and skip if found
   - transient provider errors retry with backoff; auth/quota errors do not
   - the owner is never left waiting silently: a short notice is posted when a reply
     finally fails or when the daily cap is reached (once per day)
   - per-minute limit waits for a free slot instead of dropping the message
   - health fields (hb, last_ok, last_err, fails) for the health-check cron
   - STOP file pauses replies (both responders) */
const fs = require('fs');

const DAY = (d) => d.toISOString().slice(0, 10);

function classify(err) {
  const s = String((err && err.message) || err || '').toLowerCase();
  if (/\b401\b|\b403\b|unauthori[sz]ed|invalid api key|api key not valid|oauth|authentication|not logged in|login|expired/.test(s)) return 'auth';
  // Claude Code wording: "You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)"
  if (/quota|resource_exhausted|usage limit|rate limit|\b429\b|limit reached|exceeded|hit your .*limit|(weekly|session|5-hour) limit/.test(s)) return 'quota';
  return 'transient';
}

function reasonText(kind) {
  if (kind === 'auth') return '인증(로그인/키) 문제';
  if (kind === 'quota') return '제공사 사용 한도 초과';
  return '일시적인 연결 오류';
}

// Reset time from the provider's message, as "12/15 오후 6시" ('' when absent or not in KST).
function resetText(err) {
  const s = String((err && err.message) || err || '');
  const x = /resets (?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm) \(Asia\/Seoul\)/i.exec(s);
  if (!x) return '';
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const day = x[1] ? `${months.indexOf(x[1].toLowerCase()) + 1}/${x[2]} ` : '';
  const min = x[4] && x[4] !== '00' ? ` ${Number(x[4])}분` : '';
  return `${day}${x[5].toLowerCase() === 'am' ? '오전' : '오후'} ${Number(x[3])}시${min}`;
}

function failText(kind, err, me) {
  if (kind !== 'quota') return `지금은 답을 만들지 못했어요 (${reasonText(kind)}). 관리자에게 알림이 갔어요. 잠시 뒤 다시 불러 주세요.`;
  const at = resetText(err);
  const other = me === 'claude' ? '제미' : '클로';
  return `지금은 답을 만들지 못했어요 (${reasonText(kind)}). ${at ? `${at}에 다시 열려요. ` : ''}그동안은 ${other}를 불러 주세요.`;
}

function createResponder(o) {
  const me = o.me;                       // 'claude' | 'gemini'
  const label = o.label || me;           // shown in notices
  const office = o.office;               // (method, path, body) => json
  const now = o.now || (() => new Date());
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = o.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const maxPerMin = o.maxPerMin, maxPerDay = o.maxPerDay;
  const backoff = o.backoff || [5000, 20000];
  const stateFile = o.stateFile, killFile = o.killFile;
  const prefix = () => (o.prefix ? o.prefix() : '[자동응답] ');
  const sender = () => (o.sender ? o.sender() : me);
  let st = null;
  let minuteHits = [];

  function load() {
    try { st = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { st = null; }
    return st;
  }
  function save() {
    st.hb = now().toISOString();
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify(st));
    fs.renameSync(stateFile + '.tmp', stateFile);
  }
  function rollDay() {
    const d = DAY(now());
    if (st.day !== d) { st.day = d; st.day_count = 0; st.cap_noticed = false; }
  }
  function capLeft() { rollDay(); return maxPerDay - (st.day_count || 0); }

  async function waitMinuteSlot() {
    for (let i = 0; i < 3; i++) {
      const t = now().getTime();
      minuteHits = minuteHits.filter((x) => t - x < 60000);
      if (minuteHits.length < maxPerMin) { minuteHits.push(t); return true; }
      await sleep(Math.max(1000, 60000 - (t - minuteHits[0]) + 500));
    }
    return false;
  }

  function mentionsFor(m) {
    if (m.peer_root) return [m.peer_to || m.sender]; // peer chat: answer the AI that asked (or the owner-picked partner)
    if (m.sender === 'jihun') return ['@지훈'];
    if (m.sender === 'pickle1') return ['pickle1'];
    return [];
  }

  async function post(m, body) {
    const topic = m.peer_root ? `[토론 #${m.peer_root}] ` : '';
    return office('POST', '/api/messages', {
      sender: sender(), room: m.room,
      text: (prefix() + topic + `(#${m.id} 답변) ` + body).slice(0, 9900),
      mentions: mentionsFor(m),
    });
  }

  async function alreadyAnswered(m) {
    const tag = `(#${m.id} 답변)`;
    const after = await office('GET', `/api/messages?since=${m.id}&limit=100&room=${encodeURIComponent(m.room)}`);
    return Array.isArray(after) && after.some((x) => x && x.sender === sender() && String(x.text || '').includes(tag));
  }

  async function status(s, summary) {
    if (!o.setStatus) return;
    try { await o.setStatus(s, summary); } catch (e) { log('status error', e.message); }
  }

  async function handle(m) {
    if (killFile && fs.existsSync(killFile)) { log(`#${m.id} skipped: STOP file`); return 'stopped'; }
    if (await alreadyAnswered(m)) { log(`#${m.id} skipped: already answered`); return 'dup'; }
    if (capLeft() <= 0) {
      log(`#${m.id} skipped: daily cap`);
      if (!st.cap_noticed) {
        st.cap_noticed = true; save();
        await post(m, `오늘 ${label} 자동응답 한도(${maxPerDay}회)를 다 써서 내일 오전 9시(KST)에 다시 열려요. 급하면 ${o.fallbackWhere}에서 불러 주세요.`).catch((e) => log('notice failed', e.message));
      }
      return 'cap';
    }
    if (!(await waitMinuteSlot())) { log(`#${m.id} skipped: minute limit`); return 'busy'; }
    if (o.precheck) {
      const block = o.precheck(m);
      if (block) { await post(m, block); log(`#${m.id} blocked: precheck`); return 'blocked'; }
    }
    st.day_count = (st.day_count || 0) + 1; save();
    await status('working', `#${m.id} 답변 작성 중`);
    try {
      let lastErr = null, kind = 'transient';
      for (let attempt = 0; attempt <= backoff.length; attempt++) {
        try {
          const text = await o.generate(m);
          if (!text) throw new Error('empty reply');
          if (await alreadyAnswered(m)) { log(`#${m.id} skipped: answered meanwhile`); return 'dup'; }
          await post(m, text);
          st.last_ok = now().toISOString(); st.fails = 0; save();
          log(`#${m.id} answered`);
          if (o.onAnswered) { try { o.onAnswered(m, st.day_count, maxPerDay); } catch (e) { log('onAnswered', e.message); } }
          return 'ok';
        } catch (e) {
          lastErr = e; kind = classify(e);
          log(`#${m.id} attempt ${attempt + 1} failed (${kind}):`, String(e.message).slice(0, 200));
          if (kind !== 'transient' || attempt === backoff.length) break;
          await sleep(backoff[attempt]);
        }
      }
      st.fails = (st.fails || 0) + 1;
      st.last_err = { at: now().toISOString(), id: m.id, kind, msg: String((lastErr && lastErr.message) || '').slice(0, 300) };
      save();
      await post(m, failText(kind, lastErr, me)).catch((e) => log('notice failed', e.message));
      return 'failed';
    } finally {
      await status('idle', o.idleText || '대기 중');
    }
  }

  async function init() {
    if (!load()) {
      const latest = await office('GET', '/api/messages?limit=1');
      st = { last_id: latest.length ? latest[latest.length - 1].id : 0 };
    }
    rollDay(); save();
    return st;
  }

  async function tick() {
    const msgs = await office('GET', `/api/messages?since=${st.last_id}&limit=50`);
    for (const m of msgs) {
      let take = false;
      try { take = o.shouldAnswer(m) || (o.admit ? await o.admit(m, st) : false); }
      catch (e) { log(`#${m.id} admit error`, e.message); }
      if (take) {
        try { await handle(m); } catch (e) { log(`#${m.id} handle error`, e.message); }
      }
      st.last_id = m.id; save();
    }
    if (!msgs.length) save(); // heartbeat
    return msgs.length;
  }

  async function run(pollMs) {
    await init();
    log(`${me} responder started (core v1) last_id=${st.last_id} cap=${maxPerDay} used=${st.day_count}`);
    await status('idle', o.idleText || '대기 중');
    for (;;) {
      try { await tick(); }
      catch (e) {
        log('poll error', e.message);
        st.poll_err = { at: now().toISOString(), msg: String(e.message).slice(0, 200) };
        try { save(); } catch {}
        await sleep(10000);
      }
      await sleep(pollMs);
    }
  }

  return { init, tick, handle, run, classify, state: () => st, _load: load };
}

module.exports = { createResponder, classify, resetText };
