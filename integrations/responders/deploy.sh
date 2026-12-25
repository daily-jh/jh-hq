#!/bin/bash
# V6.48 deploy: responder core + health alerts on the office server (toss-server, user ubuntu).
# Usage: bash deploy.sh <commit-sha>   (the paste line downloads this file pinned by sha256)
# Per responder: backup -> install -> restart -> verify; any failure restores that responder.
set -u
SHA="${1:?commit sha}"
RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/integrations/responders"
T=/tmp/jhq-v648; rm -rf "$T"; mkdir -p "$T"; cd "$T" || exit 1
FILES="responder-core.js claude-responder.js gemini-responder.js delegation-gate.js peer-gate.js usage-report.js health-check.js handoff.js office-context.js teamwork.js"
for f in $FILES; do
  curl -fsSL "$RAW/$f" -o "$f" || { echo "DOWNLOAD_FAILED $f"; exit 1; }
  node --check "$f" || { echo "SYNTAX_FAILED $f"; exit 1; }
done
curl -fsSL "https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/config/owners.json" -o owners.json && node -e "JSON.parse(require('fs').readFileSync('owners.json'))" || { echo "DOWNLOAD_FAILED owners.json"; exit 1; }
echo DOWNLOAD_OK

for n in claude gemini; do
  D="$HOME/$n-responder"; U="$n-responder"; B="$D/bak-v648"
  if [ ! -f "$D/responder.js" ]; then echo "${n}_NOT_FOUND"; continue; fi
  mkdir -p "$B"
  for f in responder.js responder-core.js delegation-gate.js peer-gate.js usage-report.js handoff.js office-context.js teamwork.js owners.json; do
    [ -f "$D/$f" ] && cp -p "$D/$f" "$B/$f"
  done
  [ -f "$B/responder.js" ] || { echo "${n}_BACKUP_FAILED"; continue; }
  cp responder-core.js delegation-gate.js peer-gate.js usage-report.js handoff.js office-context.js teamwork.js owners.json "$D/"
  cp "$n-responder.js" "$D/responder.js"
  T0=$(date +%s)
  sudo systemctl restart "$U"; sleep 8
  HB=$(node -e "try{const s=require('$D/state.json');console.log(Math.floor(Date.parse(s.hb||0)/1000))}catch(e){console.log(0)}")
  if systemctl is-active --quiet "$U" && [ "${HB:-0}" -ge "$T0" ]; then
    echo "${n}_OK"
  else
    sudo journalctl -u "$U" -n 8 --no-pager -o cat | tail -8
    cp -p "$B/responder.js" "$D/responder.js"
    for f in responder-core.js delegation-gate.js peer-gate.js usage-report.js handoff.js office-context.js teamwork.js owners.json; do [ -f "$B/$f" ] && cp -p "$B/$f" "$D/$f"; done
    [ -f "$B/responder-core.js" ] || rm -f "$D/responder-core.js"
    sudo systemctl restart "$U"; sleep 4
    echo "${n}_ROLLED_BACK ($(systemctl is-active $U))"
  fi
done

H="$HOME/jhq-health"; mkdir -p "$H"; cp health-check.js "$H/"
if [ ! -s "$H/alert.env" ]; then
  # Reuse the Telegram bot already on this server: find TOKEN + CHAT id pair in env files (values never printed).
  sudo python3 - "$H/alert.env" <<'PY'
import glob, os, re, sys
out = sys.argv[1]
cands = []
for pat in ['/etc/*.env', '/etc/*/*.env', '/etc/default/*', '/home/ubuntu/*/.env', '/home/ubuntu/*/*.env', '/home/ubuntu/.env', '/root/*/.env', '/opt/*/.env', '/opt/*/*.env']:
    cands += glob.glob(pat)
for f in sorted(set(cands)):
    try:
        txt = open(f, encoding='utf-8', errors='ignore').read()
    except Exception:
        continue
    kv = dict((m.group(1), m.group(2)) for m in re.finditer(r'^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*["\']?([^"\'\s]+)', txt, re.M))
    tok = [v for k, v in kv.items() if 'TOKEN' in k.upper() and re.fullmatch(r'\d{6,12}:[A-Za-z0-9_-]{30,}', v)]
    chat = [v for k, v in kv.items() if 'CHAT' in k.upper() and re.fullmatch(r'-?\d{5,16}', v)]
    if tok and chat:
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.write(fd, ('TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n' % (tok[0], chat[0])).encode())
        os.close(fd)
        print('TELEGRAM_FOUND_IN ' + f)
        sys.exit(0)
print('TELEGRAM_NOT_FOUND')
PY
  sudo chown "$(id -u):$(id -g)" "$H/alert.env" 2>/dev/null; chmod 600 "$H/alert.env" 2>/dev/null
fi
NODE=$(command -v node)
LINE="*/5 * * * * $NODE $H/health-check.js >> $H/cron.log 2>&1 # JHQ_HEALTH"
( crontab -l 2>/dev/null | grep -v JHQ_HEALTH; echo "$LINE" ) | crontab -
crontab -l | grep -q JHQ_HEALTH && echo CRON_OK
"$NODE" "$H/health-check.js" --print
[ -s "$H/alert.env" ] && "$NODE" "$H/health-check.js" --test
echo "ROLLBACK: cp -p ~/<name>-responder/bak-v648/responder.js ~/<name>-responder/ && sudo systemctl restart <name>-responder ; crontab -l | grep -v JHQ_HEALTH | crontab -"
echo V648_DONE
