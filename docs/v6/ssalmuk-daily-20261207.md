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

## V6.35 producer adapter and SSH handoff

Use `tools/ssalmuk-report.py` from the same reviewed repository checkout (Python
3.10+, standard library plus the repository's server/v3 validators).
This is a post-run adapter, not a scheduler and not a provider automation.
It has no side effects unless explicitly called with --send.
The actual existing Pickle schedule callback must invoke it only after provider
work and readback are complete, using an observation file from that very run.

| Existing KST slot | --slot | Allowed fields |
| --- | --- | --- |
| 11:00 | events | events_applied; details.events |
| 18:30 | surveys | today_points, month_points, joined_panels, total_panels, withdrawable_panels; details.panels |
| 19:00 | shopping | today_points (complete verified aggregate only) |

Private observation file format (values below describe format only; never POST these fixtures):
```json
{"observed_at":"2026-12-07T18:30:00+09:00","metrics":{"month_points":2500},"details":{"panels":[{"name":"테스트패널","status":"완료","points":500,"threshold":500}]}}
```
Generate observed_at with the actual aware time after verification; the adapter rejects
future timestamps, data older than 15 minutes or from another KST date. Use a
private temporary file, mode 0600, not a public repository or shared chat. Delete
or retain it according to the approved local data retention policy. Never put keys
on the command line. Inject JHQ_SSALMUK_API_BASE and JHQ_SSALMUK_ROLE_KEY via the
existing worker secret configuration; use each Pickle's own key.

```bash
# No HTTP requests and no data mutation:
python3 tools/ssalmuk-report.py --actor pickle1 --slot surveys --input /private/observation.json
# GET only: verify contract + role on the selected actual server
python3 tools/ssalmuk-report.py --actor pickle1 --check
# Explicit existing worker post-run callback (only genuine observation)
python3 tools/ssalmuk-report.py --actor pickle1 --slot surveys --input /private/observation.json --send
```
For pickle2 use --actor pickle2 and that worker's own key. The adapter does one POST
and GET readback; emits status and revision only. It refuses HTTP except loopback
and refuses redirects. A nonzero result is manual_required; do not retry uncertain
writes until readback and freshness have been verified. No durable cross-process
dedup is provided; do not run both workers for the same shared field simultaneously.
Use the existing authoritative reporter rather than adding another scheduled job.

### Remaining SSH / actual runtime activation checklist
1. Confirm the effective Caddy handler for /api/daily/summary and the systemd
   service working directory, active DB and current source version. Existing
   install-v3-daily.sh is a full installer and may reconfigure routing; do not
   invoke it without confirming the running topology and approved deployment scope.
2. Verify current main SHA and successful same-head CI. Back up effective source,
   SQLite via its online backup facility, and service configuration. Stage first
   on an isolated DB. Review changes from the actual deployed revision.
3. Deploy the reviewed source to the effective daily handler using the operator's
   existing procedure; preserve role keys, data and routing. Do not activate
   unrelated V6 execution features as part of this patch.
4. After restart run --check separately with both existing role keys. The contract
   now includes ssalmuk.version=1 and merge semantics. A check must return
   contract_and_role_ready for each; no test financial data in production.
5. Connect the three existing worker callbacks to --send with actual observations.
   Verify readback after each next real run. The first genuine report is the
   write-path acceptance evidence; confirm no other category was altered.
6. Pickle2 independently verifies Pages card, production GET, and one
   owner-authorized lounge request (not a duplicate scheduled execution).
   Only then mark end-to-end activation complete.

No AWS SSH, worker configuration changes, or live reporting are performed by the
repository CI or by this source patch.
