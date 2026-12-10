#!/bin/bash
# V6.52 Slack bridge install on toss-server (user ubuntu). ASCII only.
# Usage: bash setup.sh <commit-sha>   (paste line downloads this file pinned by sha256)
# Asks for: bot token (xoxb-), app token (xapp-), your Slack member id (U...). Tokens are read hidden.
# Any failure -> service stopped/removed, health-check restored. Nothing else on the server is touched.
set -u
SHA="${1:?commit sha}"
RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/integrations"
TEAM=T0CPBM1CQ3Y; CHANNEL=C0CNY8XLTC7
D="$HOME/slack-bridge"; H="$HOME/jhq-health"; E=/etc/slack-bridge.env; U=slack-bridge
T=/tmp/jhq-v652; rm -rf "$T"; mkdir -p "$T"; cd "$T" || exit 1
for f in slack/slack-bridge.js slack/slack-bridge.service responders/health-check.js; do
  curl -fsSL "$RAW/$f" -o "$(basename $f)" || { echo "DOWNLOAD_FAILED $f"; exit 1; }
done
node --check slack-bridge.js && node --check health-check.js || { echo SYNTAX_FAILED; exit 1; }
echo DOWNLOAD_OK

if [ ! -s "$E" ]; then
  read -r -s -p "Slack Bot token (xoxb-...): " BOT; echo
  read -r -s -p "Slack App token (xapp-...): " APP; echo
  read -r -p "Your Slack member ID (U...): " OWNER
  case "$BOT" in xoxb-*) ;; *) echo BAD_BOT_TOKEN; exit 1;; esac
  case "$APP" in xapp-*) ;; *) echo BAD_APP_TOKEN; exit 1;; esac
  case "$OWNER" in U[A-Z0-9]*) ;; *) echo BAD_MEMBER_ID; exit 1;; esac
  KEY=$(sudo sed -n 's/^JHQ_KEY_JIHUN=["]*\([^"]*\)["]*$/\1/p' /etc/jhq/upgrade.env | head -1)
  [ -n "$KEY" ] || { echo JIHUN_KEY_NOT_FOUND; exit 1; }
  C=$(curl -s -o /dev/null -w '%{http_code}' -H "x-api-key: $KEY" "http://127.0.0.1:8787/api/messages?limit=1")
  [ "$C" = 200 ] || { echo "JIHUN_KEY_REJECTED $C"; exit 1; }
  S=$(curl -s -X POST https://slack.com/api/auth.test -H "Authorization: Bearer $BOT" | grep -o '"team_id":"[A-Z0-9]*"')
  [ "$S" = "\"team_id\":\"$TEAM\"" ] || { echo "BOT_TOKEN_WRONG_WORKSPACE_OR_INVALID"; exit 1; }
  printf 'OFFICE_KEY_JIHUN=%s\nSLACK_BOT_TOKEN=%s\nSLACK_APP_TOKEN=%s\nSLACK_TEAM_ID=%s\nSLACK_CHANNEL_ID=%s\nSLACK_OWNER_ID=%s\n' \
    "$KEY" "$BOT" "$APP" "$TEAM" "$CHANNEL" "$OWNER" | sudo tee "$E" >/dev/null
  sudo chmod 600 "$E"; sudo chown root:root "$E"
  unset KEY BOT APP
fi
echo ENV_OK

mkdir -p "$D"; cp slack-bridge.js "$D/"
node -e "process.exit(typeof WebSocket==='function'?0:1)" || (cd "$D" && npm i --silent --no-audit --no-fund ws@8 >/dev/null) || { echo WS_INSTALL_FAILED; exit 1; }
mkdir -p "$H/bak-v652"; [ -f "$H/health-check.js" ] && cp -p "$H/health-check.js" "$H/bak-v652/"
T0=$(date +%s)
sudo cp slack-bridge.service /etc/systemd/system/$U.service
sudo systemctl daemon-reload; sudo systemctl enable --now $U >/dev/null 2>&1
sleep 12

rollback() {
  sudo journalctl -u $U -n 10 --no-pager -o cat | grep -v -i token | tail -10
  sudo systemctl disable --now $U >/dev/null 2>&1; sudo rm -f /etc/systemd/system/$U.service "$E"; sudo systemctl daemon-reload
  [ -f "$H/bak-v652/health-check.js" ] && cp -p "$H/bak-v652/health-check.js" "$H/"
  echo "V652_ROLLED_BACK ($1)"; exit 1
}
systemctl is-active --quiet $U || rollback not_active
HB=$(node -e "try{const s=require('$D/state.json');console.log(Math.floor(Date.parse(s.hb||0)/1000))}catch(e){console.log(0)}")
[ "${HB:-0}" -ge "$T0" ] || rollback no_heartbeat
sudo journalctl -u $U --since "-30s" --no-pager -o cat | grep -q "socket ready" || rollback socket_not_ready
echo BRIDGE_OK

# Health: watch the bridge too, and copy alerts to the Slack channel.
cp health-check.js "$H/"
touch "$H/alert.env"; chmod 600 "$H/alert.env"
grep -v '^SLACK_' "$H/alert.env" > "$H/alert.env.tmp"
sudo sed -n 's/^SLACK_BOT_TOKEN=/SLACK_BOT_TOKEN=/p' "$E" >> "$H/alert.env.tmp"
echo "SLACK_ALERT_CHANNEL=$CHANNEL" >> "$H/alert.env.tmp"
mv "$H/alert.env.tmp" "$H/alert.env"; chmod 600 "$H/alert.env"
node "$H/health-check.js" --print
node "$H/health-check.js" --test
echo "PAUSE: touch ~/slack-bridge/STOP   RESUME: rm ~/slack-bridge/STOP"
echo "REMOVE: sudo systemctl disable --now slack-bridge ; cp -p ~/jhq-health/bak-v652/health-check.js ~/jhq-health/"
echo V652_DONE
