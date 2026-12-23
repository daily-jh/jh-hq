#!/bin/bash
# Connect Meta Muse (toss-server, user ubuntu). Usage: bash muse-deploy.sh <commit-sha>
# 1) office-api: server.js + muse-mcp.js, new MUSE_MCP_TOKEN in .env. 2) slack-bridge: files "[뮤즈]" Slack answers under the question.
# Backs up first; restores by itself if office-api is not healthy. Existing keys, DB and Caddy are untouched.
set -u
SHA="${1:?commit sha}"; RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA"
D="$HOME/office-api"; B="$D/bak-muse"; T=/tmp/jhq-muse; U=office-api
LIVE=37cc14752a9598c241478918299ae9fd9f3eb671c6eb34b40cbf0582c20680a4
rm -rf "$T"; mkdir -p "$T"; cd "$T" || exit 1
for f in server/office-api/server.js server/office-api/muse-mcp.js integrations/slack/update.sh; do
  curl -fsSL "$RAW/$f" -o "$(basename "$f")" || { echo "DOWNLOAD_FAILED $f"; exit 1; }
done
node --check server.js && node --check muse-mcp.js && grep -q MUSE_MCP server.js || { echo WRONG_VERSION; exit 1; }
CUR=$(sha256sum "$D/server.js" | cut -d' ' -f1); NEW=$(sha256sum server.js | cut -d' ' -f1)
if [ "$CUR" != "$LIVE" ] && [ "$CUR" != "$NEW" ]; then echo "LIVE_SERVER_DIFFERS $CUR (nothing changed)"; exit 1; fi
mkdir -p "$B"
if [ "$CUR" = "$LIVE" ]; then cp -p "$D/server.js" "$B/server.js" || { echo BACKUP_FAILED; exit 1; }; fi
if ! grep -q '^MUSE_MCP_TOKEN=' "$D/.env"; then
  [ -n "$(tail -c1 "$D/.env")" ] && echo >> "$D/.env"
  echo "MUSE_MCP_TOKEN=$(openssl rand -hex 24)" >> "$D/.env"
fi
cp muse-mcp.js "$D/muse-mcp.js"; cp server.js "$D/server.js"
sudo systemctl restart "$U"; sleep 4
TOK=$(grep '^MUSE_MCP_TOKEN=' "$D/.env" | cut -d= -f2)
probe() { curl -s -m 8 -X POST "$1" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'; }
if curl -fsS -m 8 http://127.0.0.1:8787/api/health >/dev/null && probe "http://127.0.0.1:8787/mcp-muse/$TOK" | grep -q list_requests; then
  echo OFFICE_OK
else
  sudo journalctl -u "$U" -n 8 --no-pager -o cat | grep -v -i -E 'token|key' | tail -8
  [ -f "$B/server.js" ] && cp -p "$B/server.js" "$D/server.js"; sudo systemctl restart "$U"; sleep 4
  echo "OFFICE_ROLLED_BACK ($(systemctl is-active "$U"))"; exit 1
fi
URL="https://15-165-23-228.sslip.io/mcp-muse/$TOK"
if probe "$URL" | grep -q list_requests; then echo PUBLIC_OK; else echo PUBLIC_FAILED; fi
# The bridge files Muse's Slack answers under the web question, so it needs the same token.
BE="${BRIDGE_ENV:-/etc/slack-bridge.env}"
if sudo grep -q '^MUSE_MCP_TOKEN=' "$BE"; then sudo sed -i "s/^MUSE_MCP_TOKEN=.*/MUSE_MCP_TOKEN=$TOK/" "$BE"
else printf '\nMUSE_MCP_TOKEN=%s\n' "$TOK" | sudo tee -a "$BE" >/dev/null; fi
bash update.sh "$SHA" | tee bridge.log
grep -q V653_OK bridge.log && echo "MUSE_DONE (no secrets above, safe to share)" || echo MUSE_PARTIAL
