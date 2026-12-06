# V6.34 쌀먹 일상업무 연동
2026-12-07 · source implementation, production activation separately verified.

## Contract and producer handoff
Use the existing authenticated daily API and the **existing** schedules, not a new
competing worker. The active role keys for pickle1/pickle2 already have
summary write permission. Never publish keys or real panel/account data in GitHub.
Check GET /api/rooms/daily/contract for ssalmuk before posting.
POST /api/daily/summary with x-api-key, mode=merge and only the fields observed in the current run.
All numeric values are absolute snapshots, not increments; missing observations must be omitted, not zeroed.
Use one authoritative reporter per shared metric per run, and serialize competing writes to that metric.
Do not replay previous-day observations as current-day reports. If a POST has an uncertain
outcome, read back first; never replay an old snapshot over newer values.
The 11:00 event, 18:30 survey, 19:00 shopping slots are Asia/Seoul.
Pickle1 coordinates; pickle2 supports/QA. Existing schedules and actual executor hooks must be checked separately.

Synthetic example:
```json
{"mode":"merge","categories":[{"key":"ssalmuk","headline":"설문 보고","status":"done","metrics":{"today_points":120,"month_points":2500,"joined_panels":2,"total_panels":3,"withdrawable_panels":["테스트패널"]},"details":{"panels":[{"name":"테스트패널","status":"완료","points":500,"threshold":500,"progress":100}]}}]}
```
Event slot example:
```json
{"mode":"merge","categories":[{"key":"ssalmuk","headline":"경품 보고","metrics":{"events_applied":3},"details":{"events":[{"title":"테스트 행사","prize":"상품권","announce":"2026-12-15"}]}}]}
```
11:00 submits events_applied and details.events; 18:30 submits survey metrics/details.panels;
19:00 submits verified today_points if a full aggregate is available. Do not add unrelated
coupon values or convert different panel points to won without a verified conversion.
Never fabricate surveys, personal opinions, purchases or reviews. Skip unsupported
automated actions and report manual_required; do not bypass provider rules or CAPTCHAs.
No withdrawal, purchase, or account changes are authorized by this feature.
Only submit numeric totals if their units are consistent.

Merge keeps omitted metric fields and omitted detail collections; an explicitly provided
array replaces the entire corresponding collection. [] clears that collection. Do not
submit a single panel as if it were the full panel list. Same-field conflict is last
accepted write; existing fingerprint dedup is not a durable producer run ledger.
Server calculates progress from points/threshold; limit 100 entries per collection.
GET returns details.panels and details.events separately from metrics.
metric_updated_at records receipt time for each supplied metric; UI uses Asia/Seoul
day/month to prevent previous-period points being presented as current. Receipt time
is not independent evidence of observation time. The producer must use fresh observations.
The implementation stores these two optional objects under reserved internal keys
inside the existing metrics_json column; no SQLite DDL migration. Old-code rollback
can expose reserved keys in an old API response: back up first and validate rollback.

The UI displays unreported rather than inferred values; owner-only action uses
existing HQDB.sendOfficeMessage with explicit lounge and exact requested text.
The server-issued message ID means request saved, not execution complete. The button
is locked for the mounted session after success or ambiguous result to avoid immediate
duplicates; reload only after checking lounge. This is not durable cross-device dedup.

## AWS gate
Current repository implementation is server/v3/daily_room.py. Actual main AWS
host routing/source version and active database must be confirmed by authorized
operator before applying. The recent lounge report states SSH access unavailable.
Do not blindly run an install script, replace the production DB or repoint Caddy.
Back up source and DB, inspect effective service/Caddy paths and existing ACLs,
stage this version on isolated DB, verify contract and both active role keys
with synthetic nonproduction values, then apply to actual daily endpoint under
the approved operator. Check GET after each real scheduled run and compare
other categories. No public fixtures on real user data. Rollback only by
operator with backups. GitHub Pages deployment alone does not activate AWS.

## Acceptance
- API validation and partial merges in tests/test_v3_daily_room.py.
- Isolated browser fixture tests/test_ssalmuk_browser.py: 390/1280, both themes,
  output escaping, date rollover, owner request and read-only/offline controls.
- Separate production check and independent QA by pickle2 required.
