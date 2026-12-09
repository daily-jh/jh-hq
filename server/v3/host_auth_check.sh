#!/usr/bin/env bash
# V6.45 AWS host check: read-only inventory + isolated sender-auth probe.
#
# What it does
#   1. Read-only: service states, env KEY NAMES (never values), source hashes,
#      sender-binding code excerpt of the live :8787 server.js, CPU/mem/disk,
#      and the merged V6.40/V6.42 audits (responder_audit, host_observation_audit).
#   2. Isolated: copies ~/office-api/server.js into a temp dir and runs it on
#      127.0.0.1:18787 with a temp DB and random TEST keys (env -i, no real
#      secrets), runs sender_auth_probe.py against that copy, then deletes it.
# What it never does
#   No writes to the production DB or port 8787, no service restart, no config
#   change, no model/provider call, no key value printed.
#
# Usage: bash host_auth_check.sh <commit-sha>
set -u
SHA="${1:-}"
case "$SHA" in ([0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;; (*) echo "usage: bash host_auth_check.sh <commit-sha>"; exit 2;; esac
RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/server/v3"
APP="$HOME/office-api"
PORT=18787
T=$(mktemp -d /tmp/jhq-authcheck.XXXXXX)
NODEPID=""
cleanup() { [ -n "$NODEPID" ] && kill "$NODEPID" 2>/dev/null; rm -rf "$T"; }
trap cleanup EXIT

say() { printf '%s\n' "$*"; }
names() { sudo sed -n 's/^[[:space:]]*\(export[[:space:]]\+\)\?\([A-Za-z_][A-Za-z0-9_]*\)=.*/\2/p' "$1" 2>/dev/null | sort | tr '\n' ' '; }
mask() { sed -E 's/(sk-[A-Za-z0-9_-]{8,}|pk_[A-Za-z0-9_-]{8,}|jhq_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{16,}|gh[pous]_[A-Za-z0-9]{16,}|[A-Za-z0-9+\/_=-]{32,})/<redacted>/g'; }

say "=== JHQ-AUTH-CHECK v6.45 commit=$SHA host=$(hostname) at=$(date -u +%FT%TZ)"

say "--- [1] services"
for u in office-api jhq-upgrade claude-responder gemini-responder caddy jhq-main-observer.timer jhq-run-observer.timer jhq-gemini-pilot.timer; do
  printf '%-26s %s\n' "$u" "$(systemctl is-active "$u" 2>/dev/null)"
done

say "--- [2] office-api unit (paths only)"
systemctl show office-api -p MainPID -p WorkingDirectory -p ExecStart -p EnvironmentFiles --no-pager 2>/dev/null | sed -E 's/argv\[\]=//; s/ ; ignore_errors=.*//' | mask
PID=$(systemctl show office-api -p MainPID --value 2>/dev/null)
for f in $(systemctl show office-api -p EnvironmentFiles --value 2>/dev/null | awk '{print $1}') "$APP/.env" /etc/claude-responder.env /etc/gemini-responder.env; do
  [ -f "$f" ] && say "env-names $f: $(names "$f")"
done

say "--- [3] live server.js"
if [ -f "$APP/server.js" ]; then
  say "sha256 $(sha256sum "$APP/server.js" | cut -c1-16) lines $(wc -l < "$APP/server.js") mtime $(date -u -d @"$(stat -c %Y "$APP/server.js")" +%FT%TZ)"
  if [ -n "$PID" ] && [ "$PID" != "0" ]; then
    say "process start $(ps -o lstart= -p "$PID" 2>/dev/null) cwd $(sudo readlink /proc/"$PID"/cwd 2>/dev/null)"
  fi
  say "absolute paths referenced: $(grep -oE "['\"]/(etc|home|var|opt)/[A-Za-z0-9_./-]+" "$APP/server.js" | tr -d "'\"" | sort -u | tr '\n' ' ')"
  say "sender/role binding excerpt:"
  grep -nE "role scope|message_write_forbidden|JHQ_KEY|ROLE_KEYS|actor|req\.body\.sender|sender *[!=]==|const AGENTS|owner" "$APP/server.js" | cut -c1-160 | head -45 | mask
fi
for f in "$HOME/claude-responder/responder.js" "$HOME/gemini-responder/responder.js"; do
  [ -f "$f" ] && say "sha256 $(sha256sum "$f" | cut -c1-16) $f"
done

say "--- [4] resources"
say "nproc $(nproc) | $(uptime | sed 's/.*load/load/')"
free -m | awk 'NR<=2'
df -h / | awk 'NR==2{print "disk / used "$3" of "$2" ("$5")"}'
sudo ss -ltnp 2>/dev/null | awk 'NR>1{print $4, $6}' | grep -E ':(443|8765|8787|8788|18787) ' | sed -E 's/,fd=[0-9]+//g; s/pid=[0-9]+,?//g'

say "--- [5] merged audits (pinned to $SHA)"
fetch() { if [ -n "${JHQ_LOCAL_SRC:-}" ]; then cp "$JHQ_LOCAL_SRC/$1" "$T/$1"; else curl -fsSL "$RAW/$1" -o "$T/$1"; fi && say "fetched $1 sha256 $(sha256sum "$T/$1" | cut -c1-16)"; }
fetch responder_audit.py && sudo python3 -I "$T/responder_audit.py"
fetch host_observation_audit.py && python3 -I "$T/host_observation_audit.py"

say "--- [5b] responder credentials and cursor (values never printed)"
kv() { sudo sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -1 | tr -d ' "'"'"'\r'; }
for r in claude:CLAUDE gemini:GEMINI; do
  n=${r%%:*}; U=${r##*:}; EF="/etc/$n-responder.env"
  a=$(kv "$EF" API_KEY); b=$(kv /etc/jhq/upgrade.env "JHQ_KEY_$U"); c=$(kv "$HOME/office-api/.env" API_KEY)
  if [ -z "$a" ]; then m="missing"; elif [ "$a" = "$b" ]; then m="role_key_ok"; elif [ "$a" = "$c" ]; then m="SHARED_KEY_would_be_403"; else m="other"; fi
  allowed=$(kv "$EF" ALLOWED_SENDERS); [ -n "$allowed" ] && allowed="set(${#allowed} chars)" || allowed="not_set(source_default)"
  st="$HOME/$n-responder/state.json"; last=$(sed -n 's/.*"last_id"[^0-9]*\([0-9]*\).*/\1/p' "$st" 2>/dev/null | head -1)
  say "$n: api_key=$m allowed_senders=$allowed cursor_last_id=${last:-?} state_mtime=$( [ -f "$st" ] && date -u -d @"$(stat -c %Y "$st")" +%FT%TZ || echo none)"
done

say "--- [6] isolated sender-auth probe (copy of live server.js on 127.0.0.1:$PORT)"
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then say "SKIP port $PORT busy"; exit 0; fi
[ -d "$APP/node_modules" ] || { say "SKIP no $APP/node_modules"; exit 0; }
fetch sender_auth_probe.py || { say "SKIP probe download failed"; exit 0; }
mkdir -p "$T/app/data"
# Copy the app's own code (local requires such as notion-board.js), never data, secrets, backups or node_modules.
( cd "$APP" && find . -maxdepth 3 -type f \( -name '*.js' -o -name '*.json' -o -name '*.cjs' -o -name '*.mjs' \) \
    -not -path './node_modules/*' -not -path './data/*' -not -name '*.bak*' -print0 | while IFS= read -r -d '' f; do
      mkdir -p "$T/app/$(dirname "$f")"; cp "$f" "$T/app/$f"; done )
ln -s "$APP/node_modules" "$T/app/node_modules"
say "copied files: $(cd "$T/app" && find . -maxdepth 3 -type f -not -path './node_modules/*' | sort | tr '\n' ' ')"
# Point every absolute config path at the temp dir so the copy never reads real secrets or data.
sed -i -e "s#/etc/jhq/upgrade.env#$T/upgrade.env#g" -e "s#$APP#$T/app#g" -e "s#/home/ubuntu/office-api#$T/app#g" "$T/app/server.js"
python3 -I - "$T" <<'PY'
import json, secrets, sys
t = sys.argv[1]
roles = ["jihun", "pickle1", "pickle2", "gpt", "claude", "gemini", "notion"]
keys = {"public": "pk_" + secrets.token_hex(20)}
keys.update({r: "jhq_" + r + "_" + secrets.token_hex(20) for r in roles})
env = ["API_KEY=" + keys["public"], "LEGACY_API_KEY=" + keys["public"],
       "BOARD_READ_KEYS=" + ",".join(keys[r] for r in roles)]
env += ["JHQ_KEY_%s=%s" % (r.upper(), keys[r]) for r in roles]
for p in (t + "/upgrade.env", t + "/app/.env"):
    open(p, "w").write("\n".join(env) + "\n")
json.dump(keys, open(t + "/keys.json", "w"))
PY
( cd "$T/app" && set -a && . "$T/upgrade.env" && set +a && exec env -i PATH="$PATH" HOME="$T" NODE_ENV=production \
    PORT=$PORT HOST=127.0.0.1 DB_PATH="$T/app/data/office.db" \
    API_KEY="$API_KEY" LEGACY_API_KEY="$LEGACY_API_KEY" BOARD_READ_KEYS="$BOARD_READ_KEYS" \
    JHQ_KEY_JIHUN="$JHQ_KEY_JIHUN" JHQ_KEY_PICKLE1="$JHQ_KEY_PICKLE1" JHQ_KEY_PICKLE2="$JHQ_KEY_PICKLE2" \
    JHQ_KEY_GPT="$JHQ_KEY_GPT" JHQ_KEY_CLAUDE="$JHQ_KEY_CLAUDE" JHQ_KEY_GEMINI="$JHQ_KEY_GEMINI" JHQ_KEY_NOTION="$JHQ_KEY_NOTION" \
    timeout 120 node server.js ) > "$T/node.log" 2>&1 &
NODEPID=$!
for i in $(seq 1 30); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break; sleep 0.5; done
if ! curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  say "SKIP isolated copy did not start; log tail:"; tail -8 "$T/node.log" | cut -c1-200 | mask; exit 0
fi
python3 -I "$T/sender_auth_probe.py" --base "http://127.0.0.1:$PORT" --keys "$T/keys.json" > "$T/probe.json"
python3 -I - "$T/probe.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print("GATE %s counts %s" % (d.get("gate"), json.dumps(d.get("counts"), sort_keys=True)))
for r in d.get("results", []):
    extra = " ".join("%s=%s" % (k, r[k]) for k in ("stored_senders", "mentions_roundtrip", "stored", "non_lounge", "reason") if k in r)
    print("%-26s %-10s %s %s" % (r["case"], r["verdict"], r.get("status", "-"), extra))
PY
say "=== END (temp copy removed; production untouched)"
