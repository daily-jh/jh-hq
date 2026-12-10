'use strict';
/* RESPONDER_HEALTH v1 (V6.48): run by cron every 5 minutes on the office server.
   Checks office-api and the Claude / Gemini responders, and sends a Telegram alert when
   something breaks, when a responder hits 90% of its daily cap, and when it recovers.
   Alerts only on change (repeats an open problem every 6 hours). Sends no message text.
   Usage: node health-check.js            check + alert
          node health-check.js --print    check + print summary, no alert
          node health-check.js --test     send one test alert
   Config (optional): ALERT_ENV file with TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = process.env.HOME || '/home/ubuntu';
const DIR = process.env.HEALTH_DIR || path.join(HOME, 'jhq-health');
const ALERT_ENV = process.env.ALERT_ENV || path.join(DIR, 'alert.env');
const OFFICE = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
const REPEAT_MS = 6 * 3600 * 1000;
const STALE_MS = 15 * 60 * 1000;
const RESPONDERS = [
  { name: 'claude', unit: 'claude-responder', dir: path.join(HOME, 'claude-responder'), cap: 150 },
  { name: 'gemini', unit: 'gemini-responder', dir: path.join(HOME, 'gemini-responder'), cap: 100 },
  { name: 'wake', unit: 'wake-relay', dir: path.join(HOME, 'wake-relay'), cap: 30, optional: true },
  { name: 'slack', unit: 'slack-bridge', dir: path.join(HOME, 'slack-bridge'), cap: 150, optional: true },
];

function readEnv(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
      if (m) out[m[1]] = m[2];
    }
  } catch {}
  return out;
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function unitActive(unit) {
  try { return execFileSync('systemctl', ['is-active', unit], { encoding: 'utf8' }).trim(); }
  catch (e) { return String((e.stdout || '')).trim() || 'unknown'; }
}

/* Pure evaluation: returns a list of {key, level, text}. */
function evaluate(r, now) {
  const issues = [];
  const add = (key, level, text) => issues.push({ key: r.name + ':' + key, level, text: r.name + ' ' + text });
  if (r.active !== 'active') { add('down', 'CRIT', '응답기 꺼짐 (' + r.active + ')'); return issues; }
  const st = r.state;
  if (!st) { add('nostate', 'WARN', 'state.json 없음'); return issues; }
  const hb = Date.parse(st.hb || '');
  if (st.hb && now - hb > STALE_MS) add('stale', 'CRIT', '응답기 멈춤 의심 (마지막 동작 ' + Math.round((now - hb) / 60000) + '분 전)');
  const lastOk = Date.parse(st.last_ok || '') || 0;
  const err = st.last_err;
  if (err && Date.parse(err.at) > lastOk) {
    if (err.kind === 'auth') add('auth', 'CRIT', '인증 오류: 토큰/키 재발급 필요 (#' + err.id + ')');
    else if (err.kind === 'quota') add('quota', 'WARN', '제공사 한도 초과 (#' + err.id + ')');
    else if ((st.fails || 0) >= 2) add('fail', 'WARN', '응답 연속 실패 ' + st.fails + '회 (#' + err.id + ')');
  }
  const cap = r.cap;
  const today = new Date(now).toISOString().slice(0, 10);
  const used = st.day === today ? (st.day_count || 0) : 0;
  if (used >= cap) add('cap100-' + today, 'WARN', '오늘 응답 한도 소진 (' + used + '/' + cap + ')');
  else if (used >= Math.ceil(cap * 0.9)) add('cap90-' + today, 'WARN', '오늘 응답 한도 90% 도달 (' + used + '/' + cap + ')');
  return issues;
}

/* Decide which alerts to send given the previous alert memory. */
function diff(issues, memory, now) {
  const send = [], next = {};
  for (const i of issues) {
    const prev = memory[i.key];
    if (!prev || now - prev.sent >= REPEAT_MS) { send.push(i); next[i.key] = { sent: now, text: i.text, level: i.level }; }
    else next[i.key] = prev;
  }
  for (const k of Object.keys(memory)) {
    if (!next[k] && !/:cap(90|100)-/.test(k) && memory[k].level !== 'INFO') {
      send.push({ key: k, level: 'OK', text: memory[k].text.split(' ')[0] + ' 복구됨' });
    }
  }
  return { send, next };
}

async function telegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const r = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000),
  });
  return r.ok;
}

// V6.52: same alert also goes to the Slack channel when the bridge is installed (alert.env SLACK_*).
async function slackAlert(env, text) {
  if (!env.SLACK_BOT_TOKEN || !env.SLACK_ALERT_CHANNEL) return false;
  const r = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.SLACK_BOT_TOKEN, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ channel: env.SLACK_ALERT_CHANNEL, text, unfurl_links: false }),
    signal: AbortSignal.timeout(10000),
  });
  return r.ok && (await r.json()).ok === true;
}
async function notify(env, text) {
  const [t, s] = await Promise.all([telegram(env, text).catch(() => false), slackAlert(env, text).catch(() => false)]);
  return { any: t || s, t, s };
}

async function officeUp() {
  try { const r = await fetch(OFFICE + '/api/health', { signal: AbortSignal.timeout(5000) }); return r.ok; }
  catch { return false; }
}

async function collect(now) {
  const rows = [], issues = [];
  if (!(await officeUp())) issues.push({ key: 'office:down', level: 'CRIT', text: 'office-api 응답 없음 (비서실 서버)' });
  for (const r of RESPONDERS) {
    if (r.optional && unitActive(r.unit) === 'inactive' && !fs.existsSync(path.join(r.dir, 'state.json'))) continue; // not installed
    const env = readEnv('/etc/' + r.unit + '.env');
    const cap = parseInt(env.MAX_PER_DAY || '', 10) || r.cap;
    const row = { name: r.name, active: unitActive(r.unit), state: readJson(path.join(r.dir, 'state.json')), cap,
                  paused: fs.existsSync(path.join(r.dir, 'STOP')) };
    rows.push(row);
    issues.push(...evaluate(row, now));
  }
  return { rows, issues };
}

async function main() {
  const now = Date.now();
  const arg = process.argv[2] || '';
  fs.mkdirSync(DIR, { recursive: true });
  const env = readEnv(ALERT_ENV);
  if (arg === '--test') {
    const r = await notify(env, '[비서실 점검] 테스트 알림입니다. 자동응답 상태 알림이 이 채팅으로 옵니다.');
    console.log(r.t ? 'TELEGRAM_TEST_OK' : 'TELEGRAM_NOT_CONFIGURED_OR_FAILED');
    if (env.SLACK_BOT_TOKEN) console.log(r.s ? 'SLACK_TEST_OK' : 'SLACK_TEST_FAILED');
    return;
  }
  const { rows, issues } = await collect(now);
  const summary = rows.map((r) => {
    const st = r.state || {};
    return r.name + ': ' + r.active + (r.paused ? ' (STOP)' : '') + ', today ' + (st.day_count || 0) + '/' + r.cap +
      ', last_ok ' + (st.last_ok || '-') + ', hb ' + (st.hb || '-');
  });
  fs.writeFileSync(path.join(DIR, 'status.json'), JSON.stringify({ at: new Date(now).toISOString(), summary, issues }, null, 1));
  if (arg === '--print') {
    console.log(summary.join('\n'));
    console.log(issues.length ? issues.map((i) => i.level + ' ' + i.text).join('\n') : 'NO_ISSUES');
    return;
  }
  const memFile = path.join(DIR, 'alerts.json');
  const memory = readJson(memFile) || {};
  const { send, next } = diff(issues, memory, now);
  if (send.length) {
    const text = '[비서실 자동응답 점검]\n' + send.map((i) => (i.level === 'OK' ? '✅ ' : i.level === 'CRIT' ? '🚨 ' : '⚠️ ') + i.text).join('\n');
    let ok = false;
    try { ok = (await notify(env, text)).any; } catch {}
    console.log(new Date(now).toISOString(), ok ? 'alert sent' : 'alert NOT sent (telegram not configured or failed)', JSON.stringify(send.map((s) => s.key)));
    if (!ok) return; // keep old memory so it retries next run
  }
  fs.writeFileSync(memFile, JSON.stringify(next));
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { evaluate, diff, STALE_MS, REPEAT_MS };
