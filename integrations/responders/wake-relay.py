#!/usr/bin/env python3
"""V6.50 wake relay: when the owner (jihun) calls GPT / 이음 in the office, send ONE wake email
(subject only, empty body) so the mail-side assistant reads the office and answers via post_reply.
Chat text never leaves the server. Stdlib only. Dry run unless WAKE_SEND=1.
Env: API_KEY (read key), OFFICE_BASE, WAKE_FROM, WAKE_TO, WAKE_SMTP_HOST, WAKE_SMTP_PORT(465),
     WAKE_SMTP_USER, WAKE_SMTP_SECRET, WAKE_SEND, WAKE_MAX_PER_DAY(30), WAKE_STATE, WAKE_OWNER(jihun)."""
import json, os, re, smtplib, ssl, sys, time, urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage

PREFIX = 'JHQ-WAKE'
ALIAS = re.compile(r'(@|\b)(gpt|지피티|이음|ieum)', re.I)
ADDR = re.compile(r'^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+$')
POLL = 5


def wants_wake(m, owner):
    if not isinstance(m, dict) or m.get('sender') != owner or m.get('room') != 'lounge':
        return False
    ms = [str(x).lower().lstrip('@') for x in (m.get('mentions') or [])]
    if any(x in ('gpt', 'ieum', '이음', '지피티') for x in ms):
        return True
    return bool(ALIAS.search(m.get('text') or ''))


def make_mail(mid, sender, to):
    if not (ADDR.match(sender) and ADDR.match(to)) or not isinstance(mid, int) or mid < 1:
        raise ValueError('bad address or id')
    msg = EmailMessage()
    msg['From'], msg['To'], msg['Subject'] = sender, to, '%s #%d' % (PREFIX, mid)
    msg.set_content('')
    return msg


def load(path):
    try:
        return json.load(open(path))
    except Exception:
        return None


def save(path, st):
    st['hb'] = datetime.now(timezone.utc).isoformat()
    tmp = path + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(st, f)
    os.replace(tmp, path)


def smtp_send(mid, env):
    msg = make_mail(mid, env['WAKE_FROM'], env['WAKE_TO'])
    port = int(env.get('WAKE_SMTP_PORT') or 465)
    with smtplib.SMTP_SSL(env['WAKE_SMTP_HOST'], port, timeout=15, context=ssl.create_default_context()) as s:
        s.login(env['WAKE_SMTP_USER'], env['WAKE_SMTP_SECRET'])
        s.send_message(msg)


def fetch(base, key, since):
    r = urllib.request.Request('%s/api/messages?since=%d&limit=50' % (base, since), headers={'x-api-key': key})
    return json.load(urllib.request.urlopen(r, timeout=10))


def tick(env, st, fetch_fn=fetch, send_fn=smtp_send, today=None):
    """One poll. Returns list of (id, state). Cursor moves before sending: a wake is never sent twice."""
    owner = env.get('WAKE_OWNER', 'jihun')
    cap = int(env.get('WAKE_MAX_PER_DAY') or 30)
    live = env.get('WAKE_SEND') == '1'
    today = today or datetime.now(timezone.utc).strftime('%Y-%m-%d')
    if st.get('day') != today:
        st['day'], st['day_count'] = today, 0
    out = []
    for m in fetch_fn(env.get('OFFICE_BASE', 'http://127.0.0.1:8787'), env['API_KEY'], st['last_id']):
        st['last_id'] = m['id']
        if not wants_wake(m, owner):
            continue
        if st['day_count'] >= cap:
            out.append((m['id'], 'cap')); continue
        st['day_count'] += 1
        if not live:
            out.append((m['id'], 'dry')); continue
        try:
            send_fn(m['id'], env)
            st['last_ok'] = datetime.now(timezone.utc).isoformat(); st['fails'] = 0
            out.append((m['id'], 'sent'))
        except Exception as e:  # never retry automatically: could double-wake
            st['fails'] = st.get('fails', 0) + 1
            st['last_err'] = {'at': datetime.now(timezone.utc).isoformat(), 'id': m['id'], 'kind': 'transient', 'msg': type(e).__name__}
            out.append((m['id'], 'failed'))
    return out


def main():
    env = dict(os.environ)
    for k in ('API_KEY',):
        if not env.get(k):
            print('missing ' + k); return 1
    if env.get('WAKE_SEND') == '1':
        for k in ('WAKE_FROM', 'WAKE_TO', 'WAKE_SMTP_HOST', 'WAKE_SMTP_USER', 'WAKE_SMTP_SECRET'):
            if not env.get(k):
                print('missing ' + k); return 1
    path = env.get('WAKE_STATE') or os.path.expanduser('~/wake-relay/state.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    st = load(path)
    if not st:
        st = {'last_id': 0}
        try:
            r = urllib.request.Request(env.get('OFFICE_BASE', 'http://127.0.0.1:8787') + '/api/messages?limit=1', headers={'x-api-key': env['API_KEY']})
            rows = json.load(urllib.request.urlopen(r, timeout=10))
            st['last_id'] = rows[-1]['id'] if rows else 0
        except Exception:
            pass
        save(path, st)
    print(datetime.now(timezone.utc).isoformat(), 'wake relay started live=%s last_id=%d' % (env.get('WAKE_SEND') == '1', st['last_id']), flush=True)
    while True:
        try:
            for mid, state in tick(env, st):
                print(datetime.now(timezone.utc).isoformat(), 'wake #%d %s' % (mid, state), flush=True)
            save(path, st)
        except Exception as e:
            print(datetime.now(timezone.utc).isoformat(), 'poll error', type(e).__name__, flush=True)
            time.sleep(10)
        time.sleep(POLL)


if __name__ == '__main__':
    os.umask(0o077)
    sys.exit(main())
