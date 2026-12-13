# V6.61+ collaboration and execution contract (draft, 2026-12-14)

Status: design proposal for review, not deployed. Baseline: V6.60 / PR #247 (abd8431). Preserve the architecture in SYSTEM-MAP.md: server conversation, Notion task source, GitHub code; web/Slack interfaces. No new task source. No credentials or user content in the public repository.

## 1. Roles and capabilities
Separate role identity, execution capability, provider/model, and quota scope. GPT coordinates integration and verifies source records; Gemini is requested to prepare code and technical evidence, but current chat responder cannot be presumed to execute code. Claude is available for complex reviews when quota permits. Duet is a parallel planning/review and personal briefing surface, NOT an independent fallback quota: the official help center confirms limits are shared with the rest of the Claude plan. Separate sessions are not separate quota pools. Muse is a public-data research candidate; email/MCP and execution capabilities remain unverified. Existing Pickle operators handle authorized operations and independent QA. Notion remains task source. Keep owner IDs and manual/office wake behavior in config/owners.json unchanged until an actual authorization and wake test succeeds.

## 2. P0: truthful state and handoff (V6.61)
Existing integration points: integrations/responders/handoff.js, config/owners.json, js/quota.js, js/hq-work-status-v68.js. Existing one-hop guard, daily cap, sensitive-routing block, authenticated presence vs message history, unread filter and demo/live distinction must remain. Do not change authentication/ACL or deploy server code in this PR.

Proposed state dimensions:
- availability: unknown | ready | rate_limited | quota_exhausted | auth_required | forbidden | unsupported | disconnected; explicit provider evidence required for quota_exhausted; unknown or generic failure is not exhausted.
- lifecycle: requested | routed | acknowledged | executing | evidence_ready | verified | blocked | cancelled. A delivered message is not acknowledgement, and a board status is not execution evidence.
- quota: provider, scope_id (opaque nonsecret identifier), model (when known), unit, remaining (nullable), observed_at, reset_at (nullable), source; shared scope counted once, not per UI surface. Stale samples never imply availability. A 429 with retry-after is rate limited unless provider-specific evidence confirms exhaustion. 401/403 are not retryable via an alternate credential. 404 is missing/unsupported only if endpoint contract establishes this.
- handoff: source_message_id, task_id (nullable until source exists), from_role, to_role, capability, lifecycle, block_reason, next_action, evidence_ref, observed_at, dedupe_key. Notion source link stays private. Never mark verified without evidence readback. Preserve original message and distinguish actual actor from authorized relay. A manual role never silently wakes.
- bounded retries only for eligible transient failures, with backoff and jitter; ambiguous writes require source readback before retry. Use existing source ID guard plus durable claim/lease before any new executor. One unresolved route per task; no recursive peer ping-pong.

## 3. P1: common candidate contract and daily review (V6.62–63)
Use the existing candidate source ID and source metadata; normalize platform, title, benefit, conditions, competition (nullable), deadline (nullable), direct_url, status (submitted | manual_required | blocked), stable_id, observed_at, source. Distinguish published content from confirmed platform submission. Never invent competition or deadline. Deduplicate by source platform + canonical native ID; if none, flag for review. No automatic login bypass, submission, publication or external sending.

Operational briefing: derive from authorized source records, show last 24h movement, blocked item, decision needed; cite source IDs and mark unknown. Review open items weekly, no auto-closing. Productivity review uses actual baseline and observed execution plus human review/rework time; net time saved = baseline minus execution/oversight/rework (do not claim savings without paired evidence). Show sample count, failures and unverified estimates separately. For approval-only alerts use configurable 24h waiting, 48h meeting prep and 7d deadline thresholds; no new scheduler until source and existing schedule overlap reviewed.

## 4. P2: shared knowledge and development (V6.64–65)
Preserve original source text in the existing knowledge repository; derived wiki is an index/view, not a fourth task source. Ingest: immutable original or permitted source link + digest + date + provenance; Query: cite source and revision; Lint: flag conflicts/stale facts/missing sources without changing raw. Obsidian skills describe formats; access to a local vault still requires an authorized file-capable agent. No private memory export, case records, credentials, or cross-agent file exposure. A local-vault prototype must use synthetic data only; if adopted, keep it a derived read-only cache, not a competing source. Existing Notion task source remains intact.
For coding: inspect before plan, use isolated git branches/worktrees, short repository rules, patch + targeted tests + regression + browser evidence + rollback; independent QA before integration. Do not represent a document-only patch as runtime implementation. Use actual tools only, don't claim Gemini execution when chat-only.

## 5. P3: provider adapters (V6.66+)
Candidate low-cost models for nonsensitive synthetic/public workloads only. No default activation, no auto-paid fallback, no quota evasion. disabled -> read_only -> sandbox -> approved. Verify official model identifier, real quota window/scope, geographic/plan access, tool capability and data policy. Model adapters cannot inherit role permissions. Route only allowed task class with explicit approval; budget defaults to zero, unknown quota is not zero. Test separate provider rate limiting and shared Claude quota scope. Do not send user memory or organizational case data. Separate API account/plan must be verified before any independent fallback claim.

## 6. Acceptance matrix
| Case | Expected |
|---|---|
| Duet/Claude same scope | one quota bucket; no fallback on exhaustion |
| stale/missing quota | unknown, no synthetic percentage |
| generic responder error | disconnected/unknown only; no fabricated exhaustion |
| 401/403 | blocked; no credential rotation |
| 429 with retry-after | bounded retry; no duplicate side effect |
| repeated source / mirrored reply | one handoff, existing guards intact |
| manual-only or unverified new actor | visible waiting; no wake |
| message posted, no reply | routed/unacknowledged; not executing |
| evidence absent | no completion/verified flag |
| published blog, no platform receipt | not submitted |
| private context or secret | excluded from public model and repo |
| raw-source ingest | immutable source; separate derived review |
| demo, 390px, unread report jump | prior V6.60 behavior unchanged |
| ambiguous write timeout | read original; no blind resend |

Deliverable for implementation: changed paths, diff, targeted test names/results, regression baseline vs after, evidence, rollback. Existing CI and server authorization are not changed by this draft.

## Official references (checked 2026-12-14)
- https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work
- https://obsidian.md/help/connectors
- https://code.claude.com/docs/en/settings
- https://code.claude.com/docs/en/how-claude-code-works
