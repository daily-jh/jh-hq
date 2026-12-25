#!/bin/bash
# V6.55 work routing + V6.86 teamwork deploy (toss-server, user ubuntu). Usage: bash route-deploy.sh <commit-sha>
# Installs handoff.js + teamwork.js + owners.json + new responder/bridge code into claude-responder, gemini-responder
# and slack-bridge. Per service: backup -> install -> restart -> verify; any failure restores that service.
# Env files, tokens and state.json are never touched. Turn routing off later: add ROUTE=0 (TEAM=0 for teamwork only) to /etc/slack-bridge.env.
set -u
SHA="${1:?commit sha}"; RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA"
T=/tmp/jhq-v655; rm -rf "$T"; mkdir -p "$T"; cd "$T" || exit 1
for f in integrations/responders/handoff.js integrations/responders/office-context.js integrations/responders/teamwork.js integrations/responders/claude-responder.js integrations/responders/gemini-responder.js integrations/slack/slack-bridge.js config/owners.json; do
  curl -fsSL "$RAW/$f" -o "$(basename $f)" || { echo "DOWNLOAD_FAILED $f"; exit 1; }
done
for f in handoff.js office-context.js teamwork.js claude-responder.js gemini-responder.js slack-bridge.js; do node --check "$f" || { echo "SYNTAX_FAILED $f"; exit 1; }; done
node -e "JSON.parse(require('fs').readFileSync('owners.json'))" || { echo "JSON_FAILED owners.json"; exit 1; }
grep -q HANDOFF slack-bridge.js && grep -q HANDOFF claude-responder.js || { echo WRONG_VERSION; exit 1; }
echo DOWNLOAD_OK
ALL_OK=1
BK="bak-$(date +%Y%m%d-%H%M%S)"   # one folder per run, so running twice keeps the first backup

install_one() { # name dir unit mainfile-in-T target-mainfile readycheck
  local n="$1" D="$2" U="$3" SRC="$4" DST="$5" B="$2/$BK"
  if [ ! -f "$D/$DST" ]; then echo "${n}_NOT_FOUND"; ALL_OK=0; return; fi
  mkdir -p "$B"; cp -p "$D/$DST" "$B/$DST" || { echo "${n}_BACKUP_FAILED"; ALL_OK=0; return; }
  for f in handoff.js office-context.js teamwork.js owners.json; do [ -f "$D/$f" ] && cp -p "$D/$f" "$B/$f"; done
  cp handoff.js office-context.js teamwork.js owners.json "$D/"; cp "$SRC" "$D/$DST"
  local T0; T0=$(date +%s); sudo systemctl restart "$U"; sleep 12
  local HB; HB=$(node -e "try{const s=require('$D/state.json');console.log(Math.floor(Date.parse(s.hb||0)/1000))}catch(e){console.log(0)}")
  if systemctl is-active --quiet "$U" && [ "${HB:-0}" -ge "$T0" ]; then
    echo "${n}_OK"
  else
    sudo journalctl -u "$U" -n 8 --no-pager -o cat | grep -v -i token | tail -8
    cp -p "$B/$DST" "$D/$DST"
    for f in handoff.js office-context.js teamwork.js owners.json; do if [ -f "$B/$f" ]; then cp -p "$B/$f" "$D/$f"; else rm -f "$D/$f"; fi; done
    sudo systemctl restart "$U"; sleep 5
    echo "${n}_ROLLED_BACK ($(systemctl is-active $U))"; ALL_OK=0
  fi
}
install_one claude "$HOME/claude-responder" claude-responder claude-responder.js responder.js
install_one gemini "$HOME/gemini-responder" gemini-responder gemini-responder.js responder.js
install_one bridge "$HOME/slack-bridge" slack-bridge slack-bridge.js slack-bridge.js
sudo journalctl -u slack-bridge --since "-40s" --no-pager -o cat | grep -E "^routing" | tail -1
[ "$ALL_OK" = 1 ] && echo V655_DONE || echo V655_PARTIAL
echo "ROLLBACK (backup $BK): for d in claude-responder gemini-responder slack-bridge; do cp -p ~/\$d/$BK/*.js ~/\$d/$BK/owners.json ~/\$d/ && sudo systemctl restart \$d; done"
echo "TEAMWORK OFF: add TEAM=0 to /etc/slack-bridge.env, then sudo systemctl restart slack-bridge"
