#!/bin/bash
# V6.53 update: replace only slack-bridge.js (web question mirror). Env, tokens and state.json are untouched.
# Usage: bash update.sh <commit-sha>   Rollback is automatic if the service does not come back healthy.
set -u
SHA="${1:?commit sha}"; D="$HOME/slack-bridge"; U=slack-bridge
T=/tmp/v653; rm -rf "$T"; mkdir -p "$T"; cd "$T" || exit 1
curl -fsSL "https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/integrations/slack/slack-bridge.js" -o slack-bridge.js || { echo DOWNLOAD_FAILED; exit 1; }
node --check slack-bridge.js || { echo SYNTAX_FAILED; exit 1; }
grep -q mirrorable slack-bridge.js || { echo WRONG_VERSION; exit 1; }
mkdir -p "$D/bak-v653"; cp -p "$D/slack-bridge.js" "$D/bak-v653/slack-bridge.js" || { echo BACKUP_FAILED; exit 1; }
cp slack-bridge.js "$D/slack-bridge.js"
T0=$(date +%s); sudo systemctl restart $U; sleep 12
HB=$(node -e "try{const s=require('$D/state.json');console.log(Math.floor(Date.parse(s.hb||0)/1000))}catch(e){console.log(0)}")
if systemctl is-active --quiet $U && [ "${HB:-0}" -ge "$T0" ] && sudo journalctl -u $U --since "-30s" --no-pager -o cat | grep -q "socket ready"; then
  echo V653_OK
else
  sudo journalctl -u $U -n 8 --no-pager -o cat | grep -v -i token | tail -8
  cp -p "$D/bak-v653/slack-bridge.js" "$D/slack-bridge.js"; sudo systemctl restart $U; sleep 5
  echo "V653_ROLLED_BACK ($(systemctl is-active $U))"
fi
