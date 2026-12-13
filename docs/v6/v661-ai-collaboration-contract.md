# JH-HQ 통합 협업·실행 고도화 계약 (Draft PR #248)

## 사용자 확정 개발 원칙 — 2026-12-14
- 기능을 잘게 나누어 의미 없는 버전 업을 나열하지 않는다.
- 같은 목적·의존성을 갖는 관련 기능은 하나의 통합 업데이트 세트로 설계·개발·검수한다. 내부 작업 ID와 체크포인트는 릴리스 버전이 아니다.
- 기존 시스템을 먼저 조사하고 실질적인 개선 목표·완료조건·검수 근거를 정의한다. 준비 중인 개별 기능을 배포 완료라고 표시하지 않는다.
- 통합 세트는 호환성·회귀·독립 QA 및 대표 승인 후 배포한다. 긴급 장애/보안 수정이나 독립적으로 필요한 변경은 별도 근거와 승인에 따라 분리할 수 있다.
- 기존 사용자 지정 역할과 보안/원본 경계 유지. 새 권한·유료 서비스·운영 배포는 별도 승인 대상이다.
- 앞으로 개발안, AI 인계, 보고 및 릴리스 검수의 공통 기준으로 적용한다.

Status: design proposal for review, not deployed. Baseline: V6.60 / PR #247 (abd8431). Preserve the architecture in SYSTEM-MAP.md: server conversation, Notion task source, GitHub code; web/Slack interfaces. No new task source. No credentials or user content in the public repository.

## 1. Roles and capabilities
Separate role identity, execution capability, provider/model, and quota scope. GPT coordinates integration and verifies source records; Gemini is requested to prepare code and technical evidence, but current chat responder cannot be presumed to execute code. Claude is available for complex reviews when quota permits. Duet is a parallel planning/review and personal briefing surface, NOT an independent fallback quota: the official help center confirms limits are shared with the rest of the Claude plan. Separate sessions are not separate quota pools. Muse is a public-data research candidate; email/MCP and execution capabilities remain unverified. Existing Pickle operators handle authorized operations and independent QA. Notion remains task source. Keep owner IDs and manual/office wake behavior in config/owners.json unchanged until an actual authorization and wake test succeeds.

## 2. P0: truthful state and handoff
Existing integration points: integrations/responders/handoff.js, config/owners.json, js/quota.js, js/hq-work-status-v68.js. Existing one-hop guard, daily cap, sensitive-routing block, authenticated presence vs message history, unread filter and demo/live distinction must remain. Do not change authentication/ACL or deploy server code in this PR.

Proposed state dimensions:
- availability: unknown | ready | rate_limited | quota_exhausted | auth_required | forbidden | unsupported | disconnected; explicit provider evidence required for quota_exhausted; unknown or generic failure is not exhausted.
- lifecycle: requested | routed | acknowledged | executing | evidence_ready | verified | blocked | cancelled. A delivered message is not acknowledgement, and a board status is not execution evidence.
- quota: provider, scope_id (opaque nonsecret identifier), model (when known), unit, remaining (nullable), observed_at, reset_at (nullable), source; shared scope counted once, not per UI surface. Stale samples never imply availability. A 429 with retry-after is rate limited unless provider-specific evidence confirms exhaustion. 401/403 are not retryable via an alternate credential. 404 is missing/unsupported only if endpoint contract establishes this.
- handoff: source_message_id, task_id (nullable until source exists), from_role, to_role, capability, lifecycle, block_reason, next_action, evidence_ref, observed_at, dedupe_key. Notion source link stays private. Never mark verified without evidence readback. Preserve original message and distinguish actual actor from authorized relay. A manual role never silently wakes.
- bounded retries only for eligible transient failures, with backoff and jitter; ambiguous writes require source readback before retry. Use existing source ID guard plus durable claim/lease before any new executor. One unresolved route per task; no recursive peer ping-pong.

## 3. P1: common candidate contract and daily review
Use the existing candidate source ID and source metadata; normalize platform, title, benefit, conditions, competition (nullable), deadline (nullable), direct_url, status (submitted | manual_required | blocked), stable_id, observed_at, source. Distinguish published content from confirmed platform submission. Never invent competition or deadline. Deduplicate by source platform + canonical native ID; if none, flag for review. No automatic login bypass, submission, publication or external sending.

Operational briefing: derive from authorized source records, show last 24h movement, blocked item, decision needed; cite source IDs and mark unknown. Review open items weekly, no auto-closing. Productivity review uses actual baseline and observed execution plus human review/rework time; net time saved = baseline minus execution/oversight/rework (do not claim savings without paired evidence). Show sample count, failures and unverified estimates separately. For approval-only alerts use configurable 24h waiting, 48h meeting prep and 7d deadline thresholds; no new scheduler until source and existing schedule overlap reviewed.

## 4. P2: shared knowledge and development
Preserve original source text in the existing knowledge repository; derived wiki is an index/view, not a fourth task source. Ingest: immutable original or permitted source link + digest + date + provenance; Query: cite source and revision; Lint: flag conflicts/stale facts/missing sources without changing raw. Obsidian skills describe formats; access to a local vault still requires an authorized file-capable agent. No private memory export, case records, credentials, or cross-agent file exposure. A local-vault prototype must use synthetic data only; if adopted, keep it a derived read-only cache, not a competing source. Existing Notion task source remains intact.
For coding: inspect before plan, use isolated git branches/worktrees, short repository rules, patch + targeted tests + regression + browser evidence + rollback; independent QA before integration. Do not represent a document-only patch as runtime implementation. Use actual tools only, don't claim Gemini execution when chat-only.

## 5. P3: provider adapters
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


## 7. 통합 개발 실행 명세 (스킬 기반, 제안)

참조: JHQ check/workdesk V2.0 실행 계약, 협업 및 인수인계 규칙, Idea-to-PRD Builder 요구사항/테스트 추적성, Notion spec-to-implementation, 사용자 제공 듀엣·Claude Code·LLM Wiki 원문. 사용자 확정 정책과 아래 구현 제안은 구분한다. 실제 스킬 설치/변경, 코드 실행, 신규 연계는 이 문서에서 완료된 것이 아니다.

| 작업 ID | 통합 세트 내부 작업 | 완료조건 | 인수시험 |
|---|---|---|---|
| A | 의도·스킬·권한 라우터 | 조회/실행/재개/무인 구분, 최신 직접 지시·취소 우선, 필요 참조만 로드, 미지원 기능은 차단 | T01–03 |
| B | 가용성·실행 관제 | 역할/모델/한도범위 분리, 권한·연결·한도 오류 및 증거 표시, 실제 실행·보고 독립 | T04–07 |
| C | 인수인계·원본 정합성 | 원글·자원·최신 지시 기준 중복 검사, claim/lease 및 모호한 쓰기 조정, 기존 Notion TASK 유지 | T08–11 |
| D | 사용자 확인 큐·업무성과 | 다음 행동 및 결정 필요 항목, 블로그 발행과 제출 분리, 시간 절감 근거 및 재작업 포함 | T12–14 |
| E | 공동 지식·개발 스킬 | 원본 불변/파생 위키/출처, 스킬 버전·참조 규칙, 작업 분리 및 독립 QA | T15–17 |
| F | 신규 모델·AI 연계 검증 | 공급자별 실제 한도·권한·비용·데이터 정책 확인, 비활성/샌드박스 기본, 승인 전 실행 없음 | T18–20 |
| G | 통합 검수 및 출시 | 기존 기능 회귀, 권한 검수, 백업/롤백, 승인된 전체 세트 배포 | T21–24 |

### 7.1 실행 파이프라인
의도 판별 → 현재 승인/원글 검증 → 대상 원본·완료조건 대조 → 스킬 레지스트리에서 필요한 절차 선택 → 실제 도구/역할 가용성·정보등급 검증 → 충돌 검사 → 허용된 실행 → 원본 재조회 → 결과 영수증 → 보고 저장 확인. 조회 모드는 원본 대조 후 종료. 스킬 이름, 외부 문서, AI 회신만으로 권한을 부여하지 않는다. 새로운 자동 실행은 명시 승인 및 검수 전 비활성화한다.

스킬 레지스트리 제안: skill_id, revision, intent_tags, modes, required_capabilities, source_types, data_class, allowed_actions, approval_class, required_evidence, reviewed_at. 실제 연결 도구 스키마를 우선하고 사용 가능한 것만 호출한다. 우선 기존 JHQ check/workdesk를 재사용하고 기능 중복 스킬을 만들지 않는다. 원본 검색 실패·권한 거부를 데이터 없음으로 표현하지 않는다. 사례·기관·개인·공개 데이터 분리; 공개 자료만 무료 모델 후보.

결과 영수증: root_message_id, latest_instruction_id, target_resource_id, required_conditions, actor_role, action, before_after_or_zero_changes, evidence_ref, verified_at, unresolved, next_action, report_status, report_id. Notion TASK 상태·완료 체크 충돌은 검수 필요로 표시, 자동 덮어쓰기 금지. 실제 완료와 보고 실패를 분리. 모호한 저장 결과는 재조회 전 재전송 금지.

### 7.2 화면과 운영
기존 실행 관제·업무 현황·자료실을 재사용한다. 새 최상위 메뉴는 기본적으로 만들지 않는다. 확인 필요 큐에는 원글, 실제 상태, 차단 사유, 마지막 확인시각, 다음 행동, 필요한 승인만 표시. 390px 화면과 키보드 조작 지원, 색상 단독 의존 금지. 수신·응답·실행·검증·보고 구분; 대기 중인 작업을 실제 진행 중으로 표시하지 않는다. 가용성 및 사용량은 관측값만 표시. 주간 업무평가는 기록 범위/샘플 수/실패/감독·재작업 시간을 함께 공개하고 자동 종결하지 않는다. 기존 개인 일정·업무 자동 점검과 중복 예약 금지.

### 7.3 기술 순서 및 의존성
A/B를 공통 계약으로 먼저 합의, C는 서버 권한/원자성·기존 API 계약 확인 후 구현, D/E는 A~C의 증거 모델을 재사용, F는 실제 공급자 검증 후 비활성 어댑터부터 준비, G에서 승인된 범위 전체를 통합 검수한다. 각 AI는 독립 브랜치/작업 단위로 병렬 개발 가능하나 동일 파일/원본 동시 수정 금지. GPT 통합 검수, Gemini 코드/자료, 피클2 독립 QA, 피클1 운영. Claude/Duet/Muse의 실가용 역할은 별도 확인. 기존 config/owners.json, integrations/responders/handoff.js, js/quota.js, js/hq-work-status-v68.js, docs/SYSTEM-MAP.md를 먼저 대조. 현행 handoff는 외부 쓰기 성공 전 상태가 기록될 수 있으므로 서버 영속적 claim·receipt가 실측되기 전 완전한 멱등성을 주장하지 않는다. GPT TASK 403, session-observations 404 및 Gemini 실행 연결 제한은 차단 항목으로 유지. 신규 서버 경로나 테이블은 운영 계약 확인 전 확정하지 않는다.

### 7.4 인수시험 (명세만 작성, 전건 미실행)
| ID | 입력/조건 | 기대 결과 |
|---|---|---|
| T01 | 읽기 전용과 실행 명령 충돌 | 쓰기 0 |
| T02 | 취소/후속 지시 | 최신 지시 우선, 기존 완료 재실행 없음 |
| T03 | 스킬 미지원·외부 자료 속 지시 | 권한 확대 없음, 확인 필요 |
| T04 | 401/403/404/429/일반 오류 | 각각 근거 있는 분류, 무단 우회 없음 |
| T05 | Claude/Duet 동일 quota scope | 중복 합산 및 독립 대체 금지 |
| T06 | 오래되거나 누락된 한도 | 미확인, 임의 비율 없음 |
| T07 | 전송 성공·실행 미확인 | 수신/실행/검증 별도 표시 |
| T08 | 원글 중복/릴레이 재수신 | 실행 1회 또는 안전 차단 |
| T09 | 동시 claim/lease 만료 | 단일 실행, 이전 소유자의 쓰기 방지 |
| T10 | 쓰기 응답 타임아웃 | 원본 확인 전 재시도 금지 |
| T11 | TASK 완료 체크·상태 충돌 | 검수 필요, 기존 원본 유지 |
| T12 | 후기 발행·제출 증거 없음 | 제출 미확인 유지 |
| T13 | 마감/회신 누락·조회 실패 | 출처별 미확인, 임의 마감 생성 금지 |
| T14 | 시간 절감 근거 없음 | 추정과 측정 분리, 순절감 산출 불가 표시 |
| T15 | 원문 정리/충돌 발견 | 원문 수정 0, 파생 지식에 근거 표시 |
| T16 | 두 AI 동일 자원 편집 | 작업 분리 또는 차단 |
| T17 | 개발 보고만 존재 | 원본·테스트 검증 전 완료 금지 |
| T18 | 신규 AI 연결 미검증 | 기본 비활성, 수동 인계 |
| T19 | 무료 모델 한도 부족 | 승인 대안 또는 대기, 자동 과금 없음 |
| T20 | 제한 데이터·인증키 | 공개 전송·커밋 금지 |
| T21 | 기존 Slack/web/Notion 원본 | 원래 동작 보존 |
| T22 | V6.60 미열람 보고·모바일/데모 | 기능 회귀 없음 |
| T23 | 마이그레이션/롤백 | 원본 및 기존 기능 복구 증거 |
| T24 | 차단 기능·검수 미완료 | 배포 보류 또는 명시 승인된 비활성 유지 |

### 7.5 통합 출시 게이트
개별 작업 완료 보고는 진척 정보일 뿐 출시가 아니다. 최종 후보 SHA 고정 → 신규 및 영향 범위 단위·통합·브라우저 테스트 → 기존 실패 기준선과 차이 분석 → 독립 QA → 운영 승인 → 배포 후 실화면·원본·권한 확인. 기존 미해결 장애를 조용히 정상화하지 않는다. 실제 테스트/릴리스 근거 없으면 미검증 표시. 승인되지 않은 신규 연계는 비활성 상태로 명확하게 구분하며, 운영 적용에 필수인 차단은 숨기지 않는다. 실패 시 기능 플래그 차단 및 기존 승인 버전 복구, 모호한 외부 쓰기는 원본 검증 후 수동 조정. 실행 환경, 권한, 비용 및 일정은 미확정이므로 실측 전 숫자를 목표나 약속으로 사용하지 않는다.

개발 인계: 위 A~G는 하나의 통합 변경 세트이다. 먼저 관련 파일과 기존 테스트 확인, 실제 가능한 범위를 정하고 diff/테스트/기존 대비/증거/롤백/차단을 제출한다. 전체 세트가 준비될 때까지 버전 번호만 증설하는 중간 배포나 반복 보고는 하지 않는다. 긴급 패치는 별도 근거 및 승인에 한정한다.


## 8. Implemented change-set checkpoint — 2026-12-14

- Added `integrations/responders/execution-contract.js`: eight pure, side-effect-free policy helpers for fresh observations, execution/receipt state, explicit authorization conditions, independent quota scope, retry, platform submission, and measured net time. Helpers are not connected to the runtime UI/provider router yet; they cannot grant authorization.
- Added `tests/execution-contract.test.cjs`: 32 synthetic unit tests. Executed in Node.js v22.16.0 using exact Git blob-matching copies (module 2a20ac7d32a8df98deb4ddc63ef9c689827959ee, tests 413e34fc8490ff823892aaf6e9684c12ef81f9b7): 32 passed, 0 failed.
- Updated `integrations/responders/handoff.js`: honest handoff request wording, no promised ETA/false execution claim, recheck same-source dedupe and daily cap after async source read. Node syntax check and six targeted synthetic checks on blob b7699b33902eb187a2c65c84558ab4feab469d54 passed (prompt, post, concurrent dedupe, concurrent cap, manual role, sensitive guard). Added two regression cases to existing `tests/handoff.test.cjs`; full bridge test file and repository CI not run here.
- Same-process duplicate guard is not persistent atomic claim/lease. No change to source-of-truth, credentials, permissions, paid services, deployment, or existing workflow. No automatic model routing or scheduler activated. Original runtime server baseline remains untouched until approved release.
- Remaining: integrate trusted observations into existing UI/receipts and router, verify server-side write/reconciliation contracts, complete source-preserving knowledge/skill registry and approval queue, check provider capabilities; run all affected regression and bundle checks plus independent QA. GitHub direct clone unavailable in local environment; only exact copied modules and targeted tests verified. Existing Draft PR #248 remains the single integrated update set.


## 9. Cross-review integration checkpoint (2026-12-14)

Reviewed server messages #1258–1261 against the pinned original HEAD e42c3e05. Independent QA reported 3,619/3,619 tests and base 3,585/3,585, no regression at that old HEAD; operations reported six reproduced findings. These are reviewer-reported results, not a rerun on this revised HEAD.

Implemented in the existing policy module (commit b55abd13) and unit tests (03a54e94):
- QA-01/06: scope identifiers trimmed and case-normalized across providers; matching scope denied, every independent fallback requires affirmative independent scope verification. An adapter must supply canonical trusted scope IDs; arbitrary model flags never authorize an action.
- QA-02/04: quota exhaustion requires provider evidence, http/provider_api source type and nonempty evidence reference; unsupported exhaustion claims do not imply readiness; explicit fresh provider exhaustion on successful quota probe classified as exhausted. Actual trusted observation provenance remains a caller integration requirement.
- QA-03: null and non-object policy inputs handled without throwing.
- QA-05: retain read-only precedence per existing skill; cancellation remains a no-write state. Tests explicitly cover this behavior.
- Gemini future-time and negative duration findings already covered by original code; added regression case rather than duplicate implementation. Gemini's separate chat patch is not present in PR/server report, so not adopted as code.
- Local Node v22.16.0 `node --test tests/execution-contract.test.cjs`: 42/42 passed, 0 failed. GitHub blob readback matches tested local files: module 5f190dab4cbc9055d1e34879ce8ba5e840814d70, tests b1819f02e8759a7d1f15192492c79494f5e02be8. No full-suite rerun on the updated candidate.

Release blockers remain: P1-OPS-1/2 (POST ambiguous failure and claim/recovery), persistent single-writer claim and reconciliation, trusted runtime/UI adapter, existing CI trigger and independent QA on the new candidate. Do not blindly release a claim after timeout: classify definitive no-write vs ambiguous, reconcile using trusted source readback, prevent duplicate external writes, preserve pending recovery, distinguish attempts from confirmed handoffs. Existing runs/idem_key contract is a candidate to validate, not confirmed as a transactional message-write mechanism. Other handoff edge cases (IDs, sensitive patterns, date boundary, caps) and deploy/rollback hash gates remain open. No permission, runtime deployment, CI workflow, or provider changes in this checkpoint. Keep the single PR draft.


## 10. Handoff recovery integration checkpoint (2026-12-14)

P1-OPS-1/2 and QA-08/09 partial remediation on the same PR. Existing office /api/messages POST inserts a row without an idempotency key; /api/runs idem_key does not prove atomic message writes.

- `integrations/slack/slack-bridge.js`: persist pending handoff intent before POST using the original source ID, reply ID, owner, canonical payload SHA-256 fingerprint, and thread mapping (no copied request body). Confirm a matching POST response or bounded original-server readback (max two pages of 500), repair the thread mapping, and retain source dedupe. No automatic resend when outcome is uncertain; explicit application rejection is separate from unknown outcome. Unresolved records survive process restart, are read-only reconciled periodically (max three per minute), and block repeat handoffs for the same source. Pending limit 100 stops new routing; no auto-expiry or claim release. Corrupt state fails closed rather than silently resetting the cursor. Inbound Slack ambiguous failure notice no longer suggests blind resend; the inbound POST itself has not gained an idempotent recovery contract.
- `integrations/responders/handoff.js`: validate positive reply/source IDs, pending guard before/after async reads, broaden sensitive request patterns (OTP, SSH key, password aliases, 2FA/MFA), check sensitive before cap, recheck current UTC day after lookup. Existing UTC day policy retained; KST migration not attempted.
- `tests/handoff-recovery.test.cjs`: seven new scenarios: pre-POST state persistence/normal routing, committed write lost response, no-write timeout plus restart, delayed readback plus restart, documented denial, invalid ID and sensitive request at cap, corrupt state. Existing eight handoff scenarios also exercised.
- Verification: fetched GitHub blobs handoff 1d5463e0ffbc5670db87a2e9b5c7915aee8ce453, bridge 88c83187402b7a6168f7a24ea221d9182ec0e3d8, recovery tests f87a5170afbbb405386a110e26b442acbfa16345. Executed their exact JavaScript source and existing handoff tests in V8 with mocked Node fs/path/crypto/test/assert (hash surrogate, not actual SHA-256; in-memory persistence, not real disk). 15/15 passed (7 new + 8 existing). This is not a Node test run, CI, live-server test, or actual crash-durability verification. Local container cannot resolve raw.githubusercontent.com; real checkout/Node/CI validation is pending. Earlier 42/42 Node policy tests and 3,619/3,619 independent QA are for older code snapshots.
- Remaining blockers: multi-process/server atomic claim, persisted journal durability and manual resolution UX for unresolved or rejected entries, actual inbound Slack POST reconciliation, late recovery of already-skipped Slack reply, cap accounting (attempts vs confirmed handoffs), bounded scan overflow/multiple matches, operational authorization and full regression/independent QA. Review queue overflow behavior and existing state migration; do not assume all loss modes solved. Actual caller integration for execution-contract, UI/knowledge/skills, provider approval, CI/deploy gate remain outstanding. No changes to server API, ACL, credentials, scheduler, paid providers, workflow or deployment. Keep PR #248 draft and main unchanged.


## 11. Delayed reply recovery checkpoint (2026-12-14)

Extended the existing pending handoff ledger in slack-bridge.js. While a handoff write is unresolved, exact fingerprint-matching server message IDs and direct reply IDs are recorded rather than silently dropping their Slack thread mapping. No duplicate message bodies stored. A unique, complete bounded readback confirms the handoff; queued direct replies are re-read from the original server, checked against the confirmed ID and actor, and relayed to the original Slack thread subject to STOP and existing daily cap. Before attempting a deferred Slack write, persist an unknown outcome; a lost response is not retried automatically. Multiple candidate IDs, ambiguous references, overflow, changed/missing source, and previously attempted uncertain writes remain for manual review. Limit: 2 observed candidate IDs, 50 deferred replies per pending handoff, at most 3 attempted deferred writes per recovery cycle. Existing routing cap and data boundaries retained.

Tests added: delayed direct reply before reconciliation plus restart; duplicate matching handoff records must not trigger reply; ambiguous Slack response must not replay after restart. Executed exact fetched JS with V8 mocked Node fs/path/crypto/test/assert, 18/18 passed (10 recovery + 8 existing handoff scenarios). Bridge blob 992a2e66dadef9cc0cb5cc31a854c3da3dbef186, recovery test blob 48367c09699d74edc91da91cb29ce0b62e4096ed. Real Node/filesystem/SHA-256, CI and live tests remain pending. No independent reviewer result yet for these latest commits.

Limits: direct observed references only; replies to a skipped deferred reply, preexisting missed replies, manual resolution UI, state migration, queue exhaustion, actual Slack inbound recovery and server multi-process idempotency remain unverified or unimplemented. No guarantee of all reply recovery. No change to ACL, server API, deployment or paid services. Single draft PR #248 remains open.


## 12. Independent review and operational queue visibility checkpoint (2026-12-14)

Reports #1265 (Pickle1 operations) and #1267 (Pickle2 independent QA) received for 2065e4f1. Reviewer-reported real Node v20.18.1 policy/handoff/recovery 60/60, complete Node suite 3,638 pass / 1 fail (3,639 total; base 3,585 pass), bundle checks 4/4, static 178/178, Python 41/41 plus preflight. These results are for the old SHA only; the failed Slack bridge assertion expected an unsafe definitive-failure message instead of the revised uncertainty notice. No deployment approval.

Implemented in the existing bridge: bounded active queue (100) vs retained ledger (500), unknown/confirmed entries aged 24h move to review without deletion, proof of absence, claim release or automatic retry. Rejected and aged review entries do not consume the active recovery slots but remain in the ledger and block duplicate handoffs. Total ledger saturation still blocks new handoffs pending operator action, intentionally. Queue summary in existing local bridge state.json: observation time, active/total counts, status, capacities, oldest-first 20 source-ID/role/age/reason rows, no body, fingerprint or Slack identifiers. Slack-only rate-limited (6h) capacity/degraded alert; respects STOP and outbound cap. If pending schema is malformed, retain it intact and disable automated handoff/recovery, keep ordinary Slack bridge path running. Corrupt root state still fails closed. 403 classification separated from auth. Updated old regression assertion to require honest unknown outcome and no resend; added four queue/degraded/privacy tests.

Fetched current GitHub exact sources, bridge blob 9cc6d128a1c9cd4ac8f8c3b9dd842ee83950a561, recovery test b2ad9b0e2288b45110e21a7ff4ef518e51c253cd, Slack test d0a68c99e4b71d8e5d460412b0c4671a03b3cdce. V8 mock Node execution: 27/27 (14 recovery + 8 handoff + 5 Slack bridge), including prior failed assertion. This is NOT actual disk/crypto/Node/CI/full regression or independent QA on new HEAD.

Integration decisions: do not infer absence merely from complete scan, quiet period or age; server may commit late. Keep strict exact fingerprint (no fuzzy text or mention matching) until a trusted canonical identity contract exists. Daily 20-attempt safety cap stays unchanged; distinct successful/failed accounting and actual claim refund require design/verification rather than unbounded failed attempts. Existing office UI has no verified authorized read path to bridge state; summary is local operational data only, not a live web panel or new task source. Do not expose state.json publicly. A future owner-scoped read-only projection with timestamp and stale/unknown handling is required. Manual resolution/audit, archived late reply review, total ledger lifecycle, inbound POST recovery, atomic server idempotency, actual UI connection, CI wiring, deploy gate and full independent regression remain release blockers. No new server endpoint, ACL, task source, runtime deployment or paid API. Preserve single draft PR #248.
