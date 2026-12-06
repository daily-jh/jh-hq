# V6.30 release readiness and SSH handoff
## Offline preflight (no credentials)
From repository root run:
```sh
python3 server/v3/release_preflight.py
python3 tests/test_release_preflight.py
```
Read-only checks over fixed public source files; report SHA-256 and byte counts, no installation. Inventory OK is not runtime readiness, security certification, or authorization. Run from the exact reviewed commit. Full CI is required separately. Check actual deployment artifact revision, not just GitHub main.
## Ordered release gates
1. Authorized host operator identifies the real service /api/tasks handler, actual DB and Caddy routes. Back up and verify restoration on isolated staging. See docs/v6/delegation-ssh-handoff.md. Do not replace live service with fixture or expose mock routes.
2. Integrate role-key and owner-approved project grants plus source/work-item binding, actual task DB and delivery receipts in same transaction; test denied writes, replay, rollback, legacy compatibility.
3. Connect authorized per-account client poller and scheduler, persist owner-approved schedule revisions; validate actual quota and execution provider. Default off. Do not assume consumer app access from a role name.
4. Use existing approved context bundles/checkpoints; Notion only approved data and canonical source identity. Separate public or deidentified material from private cases. Verify Notion destination and ACL before writing.
5. Verify exact upstream tool release/dependencies and isolation before any install; runtime watchtower and alert channel require explicit authorization.
6. Connect authenticated session collectors on approved hosts; only aggregate observations, no raw prompts/commands or terminal proxy. Verify stale/connection generation handling.
7. Recover without replay from unknown outcome; preserve reservation and actual evidence. Safe alternate assignment only before dispatch after authoritative approval and atomic claim. See recovery-safety-20261207.md.
8. Independent QA on exact candidate + real AWS/mobile clients and provider test with explicit budget; approve activation scope and rollback before enabling one capability at a time. Record result, evidence and next step. Revert to disabled on unknown.
## UI
Execution console and quota page link to integrated readiness center. Lists eight source areas with unverified runtime status; opens existing schedule draft editor. No credential access, approval, server mutation, automation or provider calls. JSON manifest is informational, not authority. No claim of installation or live production readiness.
## Remaining
Actual legacy adapter, connector schema, persistent reservations, timer, provider adapters, Notion consumer and host collector, real backup/restore and independent live validation are not implemented by this release. SSH is necessary for host integration but not the only remaining work. No install command is provided for unknown legacy source.
