#!/bin/bash
# Post one repo text file to the office lounge as Claude (toss-server, user ubuntu).
# Usage: bash post-notice.sh <commit-sha> <path in repo>
# Uses the Claude office key already on the server; the key is never printed. Posts at most once:
# if a recent lounge post starts with the same first line, it only reports that post's number.
set -u
SHA="${1:?commit sha}"; FILE="${2:?file}"
T=$(mktemp) || exit 1; trap 'rm -f "$T"' EXIT
curl -fsSL "https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/$FILE" -o "$T" || { echo NOTICE_DOWNLOAD_FAILED; exit 1; }
KEY=$(sudo grep -m1 '^API_KEY=' /etc/claude-responder.env | cut -d= -f2- | tr -d "\"'") 
[ -n "$KEY" ] || { echo NOTICE_NO_KEY; exit 1; }
OFFICE_KEY="$KEY" node - "$T" <<'JS'
const text = require('fs').readFileSync(process.argv[2], 'utf8').trim();
const base = process.env.OFFICE_BASE || 'http://127.0.0.1:8787';
const headers = { 'x-api-key': process.env.OFFICE_KEY, 'Content-Type': 'application/json' };
(async () => {
  const call = async (path, init) => {
    const r = await fetch(base + path, { ...init, headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json();
  };
  const first = text.split('\n')[0];
  const old = (await call('/api/messages?room=lounge&limit=100')).find((m) => m.sender === 'claude' && String(m.text).startsWith(first));
  if (old) return console.log(`NOTICE_ALREADY #${old.id}`);
  const m = await call('/api/messages', { method: 'POST', body: JSON.stringify({ sender: 'claude', room: 'lounge', mentions: [], text }) });
  console.log(`NOTICE_OK #${m.id}`);
})().catch((e) => { console.log('NOTICE_FAILED ' + e.message); process.exit(1); });
JS
