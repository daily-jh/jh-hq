#!/bin/bash
# V6.50 wake relay setup (interactive, run on toss-server as ubuntu). Secrets are typed hidden and stored root-only.
# New service only: rollback = sudo systemctl disable --now wake-relay
set -u
SHA="${1:?commit sha}"
RAW="https://raw.githubusercontent.com/daily-jh/jh-hq/$SHA/integrations/responders"
APP="$HOME/wake-relay"; ENVF=/etc/wake-relay.env
mkdir -p "$APP" && curl -fsSL "$RAW/wake-relay.py" -o "$APP/wake-relay.py" && python3 -m py_compile "$APP/wake-relay.py" || { echo DOWNLOAD_FAILED; exit 1; }
KEYLINE=$(sudo grep -m1 '^API_KEY=' /etc/claude-responder.env) || { echo NO_OFFICE_KEY; exit 1; }
echo "=== Sender mailbox (the account that SENDS the wake mail, e.g. a Gmail address) ==="
read -r -p "Sender address: " FROM </dev/tty
echo "=== App password of that sender (hidden; Gmail needs 2-step + app password) ==="
read -r -s -p "App password: " PW </dev/tty; echo; PW=$(printf %s "$PW" | tr -d ' \r\n\t')
echo "=== Receiver mailbox (Ieum's mailbox that gets the wake mail) ==="
read -r -p "Receiver address: " TO </dev/tty
read -r -p "SMTP host [smtp.gmail.com]: " HOST </dev/tty; HOST=${HOST:-smtp.gmail.com}
FROM="$FROM" PW="$PW" HOST="$HOST" python3 - <<'PY' || { echo SMTP_LOGIN_FAILED; exit 1; }
import os, smtplib, ssl
with smtplib.SMTP_SSL(os.environ['HOST'], 465, timeout=15, context=ssl.create_default_context()) as s:
    s.login(os.environ['FROM'], os.environ['PW'])
print('SMTP_LOGIN_OK')
PY
read -r -p "Send one test mail now (subject JHQ-WAKE-TEST)? [y/N]: " Y </dev/tty
if [ "$Y" = y ]; then
FROM="$FROM" PW="$PW" HOST="$HOST" TO="$TO" python3 - <<'PY' && echo TEST_MAIL_SENT || echo TEST_MAIL_FAILED
import os, smtplib, ssl
from email.message import EmailMessage
m = EmailMessage(); m['From'] = os.environ['FROM']; m['To'] = os.environ['TO']; m['Subject'] = 'JHQ-WAKE-TEST'; m.set_content('')
with smtplib.SMTP_SSL(os.environ['HOST'], 465, timeout=15, context=ssl.create_default_context()) as s:
    s.login(os.environ['FROM'], os.environ['PW']); s.send_message(m)
PY
fi
sudo sh -c "umask 077; { echo '$KEYLINE'; echo WAKE_SEND=1; echo WAKE_FROM=$FROM; echo WAKE_TO=$TO; echo WAKE_SMTP_HOST=$HOST; echo WAKE_SMTP_PORT=465; echo WAKE_SMTP_USER=$FROM; echo WAKE_SMTP_SECRET=$PW; echo WAKE_MAX_PER_DAY=30; echo WAKE_STATE=$APP/state.json; } > $ENVF"
unset PW
sudo chown root:root $ENVF; sudo chmod 600 $ENVF
PY3=$(command -v python3)
sudo tee /etc/systemd/system/wake-relay.service >/dev/null <<UNIT
[Unit]
Description=JH-HQ GPT/Ieum wake mail relay
After=network-online.target office-api.service
[Service]
User=ubuntu
EnvironmentFile=$ENVF
ExecStart=$PY3 $APP/wake-relay.py
Restart=always
RestartSec=10
NoNewPrivileges=true
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload; sudo systemctl enable --now wake-relay; sleep 6
if systemctl is-active --quiet wake-relay; then echo WAKE_RELAY_OK; else sudo journalctl -u wake-relay -n 6 --no-pager -o cat | tail -6; sudo systemctl disable --now wake-relay; echo WAKE_RELAY_ROLLED_BACK; fi
echo "ROLLBACK: sudo systemctl disable --now wake-relay"
