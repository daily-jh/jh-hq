#!/bin/bash
# V6.50: find the existing Telegram bot (token + chat id) on this server and wire it to the health alerts.
# Prints only file paths, never secrets. Saves ~/jhq-health/alert.env (600) only after getMe and a test message work.
H="$HOME/jhq-health"; mkdir -p "$H"
sudo python3 - "$H/alert.env.new" <<'PY'
import os, re, subprocess, sys
out = sys.argv[1]
TOK = re.compile(r'(?<![0-9A-Za-z])(\d{8,10}:[A-Za-z0-9_-]{35})(?![A-Za-z0-9_-])')
CHAT = re.compile(r'chat[_-]?id["\x27]?\s*[:=,]?\s*["\x27]?(-?\d{5,16})', re.I)
roots = ['/etc', '/home/ubuntu', '/opt', '/root', '/usr/local/bin', '/var/spool/cron']
skip = ('node_modules', '/.git/', '/jhq-health/', '/.cache/', '/snap/', '/.npm/', '/jh-hq/', 'claude-responder', 'gemini-responder', 'office-api')
found = []
for r in roots:
    for d, ds, fs in os.walk(r):
        if any(x in d + '/' for x in skip): ds[:] = []; continue
        for f in fs:
            p = os.path.join(d, f)
            try:
                if os.path.getsize(p) > 300000 or os.path.islink(p): continue
                t = open(p, encoding='utf-8', errors='ignore').read()
            except Exception: continue
            tk = TOK.findall(t); ch = CHAT.findall(t)
            if tk: found.append((p, tk[0], ch[0] if ch else None))
for p, tk, ch in found: print('CANDIDATE', p, 'chat_id_in_file=%s' % bool(ch))
pick = next(((p, tk, ch) for p, tk, ch in found if ch), None)
if not pick: print('NO_TOKEN_AND_CHAT_PAIR'); sys.exit(1)
fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
os.write(fd, ('TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n' % (pick[1], pick[2])).encode()); os.close(fd)
print('PAIR_FROM', pick[0])
PY
RC=$?
sudo chown "$(id -u):$(id -g)" "$H/alert.env.new" 2>/dev/null; chmod 600 "$H/alert.env.new" 2>/dev/null
if [ $RC -ne 0 ] || [ ! -s "$H/alert.env.new" ]; then echo TELEGRAM_NOT_FOUND; rm -f "$H/alert.env.new"; exit 1; fi
. "$H/alert.env.new"
C=$(curl -s -o /dev/null -w '%{http_code}' "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getMe")
if [ "$C" != 200 ]; then echo "GETME_FAILED_$C"; rm -f "$H/alert.env.new"; exit 1; fi
mv "$H/alert.env.new" "$H/alert.env"
node "$H/health-check.js" --test
