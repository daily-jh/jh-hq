#!/usr/bin/env python3
"""Optional, read-only JH-HQ -> email wake relay. Dry run unless --send is explicit."""
import argparse
import json
import os
import re
import smtplib
import sqlite3
import ssl
import sys
import time
from email.message import EmailMessage
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PREFIX = "JHQ-DOT-WAKE"
LIMIT = 100
MAX_BYTES = 2_000_000


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("HQ API redirect refused")


def config(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError("Missing configuration: " + name)
    return value


def valid_id(value):
    v = str(value)
    if not re.fullmatch(r"[1-9][0-9]{0,17}", v):
        raise ValueError("Unexpected HQ message ID format")
    return int(v)


def address(value):
    if not re.fullmatch(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+", value):
        raise ValueError("Expected a single mailbox address")
    return value


def fetch_messages(base, key, cursor):
    p = urlsplit(base)
    if (p.scheme != "https" or not p.hostname or p.username or p.password
            or p.query or p.fragment or p.path not in ("", "/")):
        raise ValueError("HQ origin must be HTTPS with no path or credentials")
    url = base.rstrip("/") + "/api/messages?" + urlencode({"since": cursor, "limit": LIMIT})
    req = Request(url, headers={"x-api-key": key, "Accept": "application/json"})
    with build_opener(NoRedirect()).open(req, timeout=10) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("HQ message page exceeds size limit")
    doc = json.loads(data)
    rows = doc.get("messages") if isinstance(doc, dict) else doc
    if not isinstance(rows, list) or len(rows) > LIMIT:
        raise ValueError("Unexpected HQ message page")
    last = cursor
    result = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Unexpected HQ message record")
        mid = valid_id(row.get("id"))
        if mid <= last:
            raise ValueError("HQ message page is not strictly increasing")
        last = mid
        result.append((mid, row))
    return result


def eligible(row, actor, room):
    mentions = row.get("mentions")
    return (row.get("sender") == actor and row.get("room") == room
            and isinstance(mentions, list) and "gpt" in mentions)


def wake_message(mid, sender, recipient):
    mid = valid_id(mid)
    msg = EmailMessage()
    msg["From"] = address(sender)
    msg["To"] = address(recipient)
    msg["Subject"] = f"{PREFIX} #{mid}"
    msg.set_content("")
    return msg


def smtp_send(mid):
    msg = wake_message(mid, config("JHQ_WAKE_FROM"), config("JHQ_WAKE_TO"))
    host = config("JHQ_WAKE_SMTP_HOST")
    port = int(os.environ.get("JHQ_WAKE_SMTP_PORT", "465"))
    username = config("JHQ_WAKE_SMTP_USER")
    password = config("JHQ_WAKE_SMTP_SECRET")
    # Require a TLS connection before SMTP authentication or mail transfer.
    with smtplib.SMTP_SSL(host, port, timeout=12, context=ssl.create_default_context()) as smtp:
        smtp.login(username, password)
        smtp.send_message(msg)


def setup(db, start):
    db.execute("CREATE TABLE IF NOT EXISTS cursor_state (singleton INTEGER PRIMARY KEY, cursor INTEGER NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS attempts (message_id INTEGER PRIMARY KEY, state TEXT NOT NULL)")
    db.execute("INSERT OR IGNORE INTO cursor_state VALUES (1, ?)", (start,))
    db.commit()


def current(db):
    return db.execute("SELECT cursor FROM cursor_state WHERE singleton=1").fetchone()[0]


def step(db, rows, actor, room, send, max_attempts):
    """Persist the attempt before SMTP. Never retry an ambiguous delivery automatically."""
    for mid, row in rows:
        matched = eligible(row, actor, room)
        with db:
            db.execute("BEGIN IMMEDIATE")
            if mid <= current(db):
                continue
            if matched:
                count = db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]
                if count >= max_attempts:
                    return True
                db.execute("INSERT INTO attempts VALUES (?, 'claimed')", (mid,))
            db.execute("UPDATE cursor_state SET cursor=? WHERE singleton=1", (mid,))
        if not matched:
            continue
        state = "accepted"
        try:
            send(mid)
        except (OSError, ValueError, smtplib.SMTPException):
            state = "unconfirmed"
        with db:
            db.execute("UPDATE attempts SET state=? WHERE message_id=?", (state, mid))
        print(f"wake #{mid}: {state}", flush=True)
        if state != "accepted":
            return True
        if db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0] >= max_attempts:
            return True
    return False


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--send", action="store_true", help="Enable actual TLS SMTP delivery")
    ap.add_argument("--watch", action="store_true", help="Poll until the attempt limit or a send error")
    args = ap.parse_args()
    if args.watch and not args.send:
        ap.error("--watch requires --send; dry runs always check once")
    start = valid_id(config("JHQ_WAKE_START_AFTER"))
    origin, key = config("JHQ_WAKE_ORIGIN"), config("JHQ_WAKE_READ_KEY")
    actor, room = config("JHQ_WAKE_OWNER"), config("JHQ_WAKE_ROOM")
    if not args.send:
        rows = fetch_messages(origin, key, start)
        print(json.dumps({"dry_run": True, "candidate_ids": [i for i, r in rows if eligible(r, actor, room)]}))
        return 0
    for name in ("JHQ_WAKE_FROM", "JHQ_WAKE_TO", "JHQ_WAKE_SMTP_HOST",
                 "JHQ_WAKE_SMTP_USER", "JHQ_WAKE_SMTP_SECRET"):
        config(name)
    address(config("JHQ_WAKE_FROM"))
    address(config("JHQ_WAKE_TO"))
    maximum = int(os.environ.get("JHQ_WAKE_MAX_ATTEMPTS", "1"))
    interval = int(os.environ.get("JHQ_WAKE_POLL_SECONDS", "10"))
    if not (1 <= maximum <= 100 and 5 <= interval <= 300):
        raise ValueError("Attempt cap or poll interval out of range")
    with sqlite3.connect(config("JHQ_WAKE_STATE")) as db:
        setup(db, start)
        while not db.execute("SELECT 1 FROM attempts WHERE state != 'accepted'").fetchone():
            if db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0] >= maximum:
                break
            rows = fetch_messages(origin, key, current(db))
            if step(db, rows, actor, room, smtp_send, maximum) or not args.watch:
                break
            if len(rows) < LIMIT:
                time.sleep(interval)
        # Non-success, including a prior interrupted send, is visible to the operator.
        uncertain = db.execute("SELECT 1 FROM attempts WHERE state != 'accepted'").fetchone()
    return 1 if uncertain else 0


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except HTTPError as exc:
        print(f"HQ API unavailable: HTTP {exc.code}", file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, sqlite3.Error) as exc:
        # Never log paths, response bodies, credentials or configuration values.
        print(f"Relay stopped ({type(exc).__name__}); check local configuration.", file=sys.stderr)
        sys.exit(1)
