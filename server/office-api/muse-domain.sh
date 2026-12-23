#!/bin/bash
# Give Meta Muse a real host name (toss-server, user ubuntu). Usage: bash muse-domain.sh <commit-sha> <name>.duckdns.org
# Muse's secure input refuses IP-style names (sslip.io). First point the name at 15.165.23.228 on duckdns.org.
# Installs the Muse inbox first if it is missing, then adds one Caddy site that serves /mcp-muse only.
# The existing site is untouched. The Caddyfile is backed up and restored if validation or reload fails.
set -u
SHA="${1:?commit sha}"; HOST="${2:?host name}"
E="$HOME/office-api/.env"; C="${CADDYFILE:-/etc/caddy/Caddyfile}"; IP=15.165.23.228
[[ "$HOST" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.duckdns\.org$ ]] || { echo BAD_NAME; exit 1; }
if ! getent ahostsv4 "$HOST" | grep -q "^$IP "; then echo "DNS_NOT_READY $HOST must point to $IP (nothing changed)"; exit 1; fi
echo DNS_OK
if ! grep -q '^MUSE_MCP_TOKEN=' "$E"; then
  curl -fsSL "https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/server/office-api/muse-deploy.sh" -o /tmp/mu.sh || { echo DOWNLOAD_FAILED; exit 1; }
  bash /tmp/mu.sh "$SHA" | sed '/^MUSE_DONE/,$d'
  [ "${PIPESTATUS[0]}" = 0 ] || { echo INSTALL_FAILED; exit 1; }
fi
TOK=$(grep '^MUSE_MCP_TOKEN=' "$E" | cut -d= -f2)
if ! sudo grep -qF "$HOST {" "$C"; then
  BAK="$C.bak-muse-$(date +%s)"
  sudo cp -p "$C" "$BAK" || { echo BACKUP_FAILED; exit 1; }
  printf '\n%s {\n\t@muse path /mcp-muse /mcp-muse/*\n\thandle @muse {\n\t\treverse_proxy 127.0.0.1:8787\n\t}\n\thandle {\n\t\trespond 404\n\t}\n}\n' "$HOST" | sudo tee -a "$C" >/dev/null
  if ! sudo caddy validate --config "$C" >/tmp/caddy-check.log 2>&1 || ! sudo systemctl reload caddy; then
    tail -3 /tmp/caddy-check.log; sudo cp -p "$BAK" "$C"; sudo systemctl reload caddy; echo CADDY_RESTORED; exit 1
  fi
fi
echo CADDY_OK
# Ask Caddy on its own address, with normal certificate checks. The first certificate can take a minute.
PRIV=$(hostname -I | awk '{print $1}'); OK=0
for _ in $(seq 1 18); do
  if curl -s -m 8 --resolve "$HOST:443:$PRIV" -X POST "https://$HOST/mcp-muse/$TOK" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -q list_requests; then OK=1; break; fi
  sleep 5
done
[ "$OK" = 1 ] || { echo "HTTPS_NOT_READY (wait 5 minutes and run the same line again)"; exit 1; }
echo HTTPS_OK
echo; echo "DOMAIN_DONE. Type only the next line into Muse's secure input card. Do NOT send it in any chat:"; echo "$TOK"
