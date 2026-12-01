# V6 S1-1 · API 계약 차이표 (claude.api)

- 작성: Claude (claude.api) · 2026-12-01 KST · 기준 main `8c347be` (V5.5.11)
- 정책: JHQ-OPS-V6 v1.0 `580e237` (README / 01-role-routing / 02-release-gate)
- 상태: **설계 초안**. 런타임·서버·openapi.json·화면 변경 없음. 운영 배포·AWS 변경·유료 호출 없음.
- 기계 판독 계약: [`contract-v6.json`](contract-v6.json) · 검사: `node --test tests/v6-contract-baseline.test.js`

## 1. 현재 계약 지도 (실제 코드 기준)

| 계층 | 위치 | 업무(task) 모델 | 비고 |
|---|---|---|---|
| 비서실 기본 API (:8787) | openapi.json 0.4.3 `/api/state·messages·tasks·agents` | `id, title, assignee, status(todo/doing/done), priority, updated_at` | 화면 2초 폴링, 비서실 MCP 커넥터도 이 계층 사용 |
| 결재·자료실 upgrade (:8788) | `server/jhq-upgrade-service.py` | 보고·결재·자료·이벤트, 멱등 키 `(actor, kind, task_id, version, payload)` | 역할키 인증, owner-only 결재, sync_outbox |
| V3 실행 계층 | `server/v3/*` (SQLite) | 업무 테이블 없음. `leases(job_key)`, `idempotency_keys`, `model_slots`, `budget_*`, `messages/receipts` | HTTP 노출은 daily/review/receipts/agents/models 뿐. `/api/v3/jobs`·`budget` 미노출(피클1 #600 404와 일치) |
| 화면 라우팅 | `js/hq-auto-route-v32.js`, `js/hq-team-roles.js` | 제목 접두 `[role_id]` 우선, 없으면 키워드 정규식, 실패 시 `gpt.coord` 기본값 | V6 A2 규칙과 차이 있음(아래 3) |
| 편제 SSOT | `assets/org/roster.json` (blob `ee63912`) | 대표 1 + 계정 6 + 역할 18 | gpt 직함이 아직 "부장 · 운영총괄"(V6 목표는 pickle1 운영총괄). V6 마이그레이션 대상 |

## 2. V6 업무 필드 차이 (정책 01-role-routing A3)

| V6 필드 | 현재 존재 위치 | 차이 / 처리안 |
|---|---|---|
| task_id | :8787 `tasks.id`(정수) | 그대로 사용. upgrade 서비스의 `task_id` 와 같은 값으로 연결 |
| parent_task_id, dependency_ids | 없음 | 신규. 레거시 업무는 null/[] |
| requester | 없음 (메시지 sender 로만 추정 가능) | 신규. 레거시는 unknown, 추정 기록 금지 |
| assigned_account / assigned_role | `assignee`(계정 또는 이름), 역할은 제목 접두 `[role_id]` | 신규 컬럼으로 분리. 제목 접두는 화면 호환용으로 유지 |
| executing_account / executing_role | 없음 | 신규. 수신(ACK) 시점에 기록 |
| status (12 상태) | `todo/doing/done` | V6 상태 + `legacy_status` 병행. 레거시 투영표는 contract-v6.json `legacy.projection` |
| policy_version / role_profile_version | 없음 | 신규. 정책 불일치 시 전이 거부 → WAITING(policy_mismatch) |
| acknowledged_at, started_at, last_seen_at, completed_at | `updated_at` 하나 | 신규. receipts(`message_receipts.acked_at`)와 연결 가능 |
| lease_until, fencing_token | V3 `leases.expires_at`, fencing 없음 | fencing_token = lease 발급 순번(단조 증가) 신규. 서버 워커 업무만 해당 |
| idempotency_key | V3 `idempotency_keys`, upgrade `Idempotency-Key` | 재사용. actor 범위 키로 확장(정책 결함 목록 "actor scope 미완") |
| waiting_for / wait_reason | 없음 | 신규. WAITING 계열 상태의 필수 증거 |
| artifact_refs, evidence_refs | upgrade `artifacts`, V3 receipts | 신규 참조 배열. 링크만으로 존재 가정 금지(A13) |
| review_status / reviewer | upgrade 보고 QA (작성자 자체 QA 금지) | 재사용. reviewer ≠ executing_account 불변식 |
| cost_status | V3 budget(예약/정산) | measured/estimated/unknown/not_applicable. 모르면 unknown |
| data_scope, error_code | 없음 | 신규. data_scope 기본 거부 |

## 3. 라우팅 규칙 차이 (A2)

| 정책 | 현재 (`hq-auto-route-v32.classify`) | V6 처리안 (S1-2) |
|---|---|---|
| 대표 명시 역할 우선, 레지스트리에 없으면 배정 금지 | 제목 접두 `[role_id]` 우선 — 일치 | 유지. 없는 role_id 는 거부 + 보고 |
| 키워드 단독 분류 금지 | 키워드 정규식 일치 시 바로 배정 | 키워드는 후보 점수로만 사용. 단독 근거면 확정하지 않음 |
| 모호하면 대기·조정 | 일치 없으면 `gpt.coord` 기본 배정 | `WAITING`(wait_reason=ambiguous_role), waiting_for=pickle1(운영총괄) |
| 상위 계정 offline 이면 자동 배정 금지 | 가용 상태 집합으로 걸러냄 — 일치 | 유지 |
| candidate/suspended 슬롯 모델 호출 금지 | `server/v3/router.py` active+검증 신선도만 통과 — 일치 | 그대로 재사용 |

기존 화면 분류기는 V5 동작이므로 **수정하지 않는다**. V6 분류기는 별도 모듈로 추가하고 기존 테스트(role-routing-v417 등)를 그대로 통과시킨다.

## 4. 상태 전이 원칙 (contract-v6.json `states`)

- 주 흐름 `QUEUED → ACKNOWLEDGED → RUNNING → REVIEW → COMPLETED`. `QUEUED→RUNNING`, `RUNNING→COMPLETED` 직행 금지.
- 각 상태는 `evidence_required` 필드가 채워져야 들어갈 수 있다(fail closed). 예: RUNNING 은 started_at·executing_role·fencing_token.
- 레거시 `done` 으로 보이는 V6 상태는 COMPLETED 하나. CANCELLED·FAILED 를 완료로 보이게 하지 않는다.
- 레거시 업무를 들여올 때 `doing` 을 RUNNING 으로 올리지 않는다. QUEUED + `evidence_status=legacy_unverified` + `legacy_status` 보존, 화면 투영은 legacy_status 그대로(기존 표시 보존).

## 5. 다음 단계 제안 (각각 별도 draft PR)

1. **S1-2 claude.be** 정책 버전·역할 프로필 로더와 V6 분류기(순수 JS/Python 모듈 + 합성 테스트). 런타임 미연결.
2. **S1-3 claude.be** V3 SQLite에 V6 업무 테이블 마이그레이션 초안(추가 전용, 기존 테이블 무변경) + 상태 전이 검증기 + fencing. 오프라인 pytest 만.
3. **S1-4 claude.api** openapi 에 `/api/v6/tasks` 계약 초안을 `x-status: draft` 로 분리 문서화. 서버 노출은 G5 이후 피클1 배포 승인 시.

## 6. 미확인 · 승인 필요

- :8787 운영 서버(`server.js`)의 실제 버전·스키마는 피클1 확인 필요. 이 문서는 저장소 코드와 프로젝트 자료 기준.
- 운영 프록시 경로(8787/8788/8789) 실제 매핑은 피클1 소유. 추정 배포 금지.
- roster 직함 이관(gpt → pickle1 운영총괄)은 대표 승인과 V5 G0 이후 별도 PR.
