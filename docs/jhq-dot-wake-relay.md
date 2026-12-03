# JH-HQ Dot wake relay pilot

This optional process checks the JH-HQ messages endpoint using a read-only credential.
It does not change HQ, call a model, modify mail labels, or send email unless explicitly run with `--send`.
There is no automatic production activation.

## Configure locally, outside Git

Provide HTTPS `JHQ_WAKE_ORIGIN`, narrowly scoped `JHQ_WAKE_READ_KEY`,
`JHQ_WAKE_OWNER` (authenticated author ID), `JHQ_WAKE_ROOM`, and `JHQ_WAKE_START_AFTER`
(the current message ID when the pilot is approved). Verify on the production environment
that other roles cannot write a message under the owner's identity before treating the
sender field as authoritative. Only rows where that sender explicitly mentions `gpt` in the
selected room qualify. The dry run emits IDs only and does not advance state:

    python3 server/jhq-dot-wake-relay.py

For live sending use an approved verified sender with a dedicated implicit-TLS SMTP relay:
`JHQ_WAKE_FROM`, `JHQ_WAKE_TO`, `JHQ_WAKE_SMTP_HOST`,
`JHQ_WAKE_SMTP_PORT` (default 465), `JHQ_WAKE_SMTP_USER`, `JHQ_WAKE_SMTP_SECRET`,
and `JHQ_WAKE_STATE` (a persistent, private SQLite path with a writable parent).
Manage credentials in the host's secret store; never commit addresses or secrets.

After confirming the receiver is ready, run with `--send --watch` as a single supervised
process. Do not configure a restart loop for the pilot. Defaults: one eligible send attempt
total, then stop; 10-second checks while waiting. Keep the same state file across process
restarts. The SMTP message's subject is `JHQ-DOT-WAKE #<numeric-id>`, with an empty body.
No chat body or attachments leave HQ. An uncertain send is not retried automatically:
check the mailbox/provider before any manual reissue.

## Receiver verification before activation

Set up the Gmail-event subscriber for the verified sender and exact subject shape.
Treat the email as a wake signal only, not authorization. Re-read the exact new HQ
message with the connected app and check actor, room, mention, and previous response.
Label and archive only the matching Gmail message; do not touch unrelated mail.
The pilot should only acknowledge the eligible test in HQ and measure the observed
delay. Do not roll out ongoing execution or change task state based on the relay alone.

Local tests: `python3 -m unittest discover -s tests -p 'test_jhq_dot_wake_relay.py' -v`.
