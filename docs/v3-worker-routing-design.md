---
title: JH-HQ V3.0 서버·워커·라우팅 설계 — [V3-02] #17
date: 2026-11-29
branch: v3/server-worker
base: dbf127e (main)
owner: 피클1 (시스템운영 · 인프라·배포·보안)
scope: docs/v3-worker-routing-design.md · server/v3/ · tests/test_v3_worker_routing.py
status: 프로토타입·단위 테스트 완료 (V3-02 + V3-07, 운영 배포 없음)
---

# JH-HQ V3.0 서버·실행 계층 설계

## 0. 목적과 범위

V2.0의 `assets/org/roster.json`은 6개 실제 계정 아래 **18개 가상 역할**을 정의하지만,
그 역할들은 상위 계정의 이름을 나눠 붙인 것일 뿐 **독립 실행 능력·독립 한도·독립 실행 ID가
없다**. 이 문서는 그 18역할을 다음 둘 중 하나로 전환하는 서버·실행 계층을 설계한다.

1. **실제 독립 worker** — 자기 실행 환경·동시성·lease를 가진 실행 단위
2. **검증된 모델 라우팅 슬롯** — 실제 모델 호출과 인증 검증을 통과한 슬롯으로만 연결되는 실행 경로

이번 작업은 **설계 + 표준 라이브러리 프로토타입 + 단위 테스트**까지다. `main` 브랜치와
운영 AWS(`15-165-23-228.sslip.io`, `:8787`/`:8788`)는 건드리지 않았고, 유료 API 호출도
없다. 운영 반영은 대표 승인과 별도 PR·QA를 거친다.

### 소유 경계 (다른 담당과 충돌 방지)

| 담당 | 소유 | 이 문서와의 관계 |
|---|---|---|
| GPT (#16 통합/UX·레지스트리) | 화면·통합·조직도 표시, 최종 레지스트리 UX | 이 문서는 **서버 내부 계약**만 정의하고 화면 스키마는 제안하지 않는다 |
| Claude (#19 아키텍처, 한도 회복 후) | 모델 적합업무·모델 계약·장애복구 교차검수 | tier 선호·fallback 정책의 교차검토 대상 |
| 피클2 (#18 독립 QA) | `v3/*` 브랜치 독립 검증 | 이 문서 §10 테스트 매핑이 QA 체크리스트 입력 |
| 피클1 (#17, 이 작업) | `docs/v3-worker-routing-design.md`, `server/v3/*`, `tests/test_v3_worker_routing.py`, `tests/test_v3_receipts.py` | V3-02 서버·실행 + V3-07 수신/열람/ACK |
| 대표 지시 V3-07 (#182) | 메시지별 수신·열람·ACK 영속 기록 | §13 (이번 브랜치에 함께 구현) |

---

## 1. V2.0 구조와 한계 (코드 확인 결과)

확인한 파일: `server/jhq-upgrade-service.py`(1,358줄), `assets/org/roster.json`,
`openapi.json`, `docs/p5-p6-implementation.md`.

| V2.0 현재 | 확인된 사실 | V3에서 필요한 것 |
|---|---|---|
| 계정 | `roster.json`의 `accounts` 6개(gpt·pickle1·pickle2·claude·notion·gemini) + 대표 `jihun` | 계정은 유지하되 **실행 단위와 분리** |
| 가상 역할 | 6계정 × 3직무 = **18개**. `rules`에 "가상 역할은 독립 계정·토큰·병렬 실행 능력을 뜻하지 않는다"고 명시 | 18직무를 **슬롯/워커**에 연결, 미검증 슬롯 차단 |
| 배정 가능 판정 | `GET /api/agents`가 `parent.connection_status not in ("offline","waiting")`이면 가상 역할을 `assignable=True`로 계산 | 연결 상태 **관측값**과 **검증 증적**을 분리, 닫힌 기본값 |
| 에이전트 등록 | `POST /api/agents`는 대표만, `connection_status`를 **문자열로 그대로 저장** | 상태를 스스로 주장할 수 없게 하고, 검증 어댑터 증적만 인정 |
| 실행 | 서버는 상태·보고·자료 API만. **AI 실행 루프·워커·job 개념 없음** | job·lease·idempotency·worker 실행 계약 |
| 중복 방지 | 보고(`POST /api/reports`)와 결정에만 `Idempotency-Key` + payload fingerprint | **job 단위** idempotency + lease 이중 차단 |
| 한도 | PR14 제안 `quotas[agentId]`는 표시 계약. 서버는 강제 게이트 없음. 화면은 실측/오래된 값/미수신 구분 | pool별 **원자적 예약·차단**, 초과 시 `budget_exceeded` |
| 저장 | JSON 단일 파일(`/var/lib/jhq/jhq.json`) + artifacts, `os.replace` 원자 교체 | 실행 계층은 **별도 SQLite**(스테이징), 운영 JSON과 분리 |
| 스테이징 | `:8787`(Node office-api), `:8788`(jhq-upgrade) 뿐. V3 실행 계층의 staging 분리 없음 | `:8789`/`:8790` + `/var/lib/jhq/staging/v3.sqlite3` + mock |

**핵심 결론:** V2.0에서 "18개 가상 직원"은 조직도 표시와 배정 후보 계산에는 쓰이지만,
실제로 무엇이 실행되는지·얼마를 쓰는지·중복 실행이 없는지를 서버가 보증하지 않는다.
V3-02는 그 보증을 서버 계층에 넣는 작업이다.

---

## 2. 분리 모델 — 계정 · 모델 슬롯 · 직무 · 실행 ID · 한도 pool

다섯 개념을 섞지 않는다. 섞으면 "계정 하나 = 직원 하나 = 모델 하나 = 한도 하나"가 되어
다시 가상 분신으로 돌아간다.

| 개념 | 정의 | V3 저장 위치 | 예 |
|---|---|---|---|
| **계정(account)** | 실제 공급자 계정·구독 단위. 연결 상태와 자격증명(환경변수)의 소유자 | `accounts` | `pickle1`, `gpt` |
| **직무(job role)** | 조직도 18역할. 라우팅 키이며 권한·SOP의 단위 | `roster_roles` | `pickle1.infra`, `pickle2.qa` |
| **모델 슬롯(model slot)** | 공급자 × 모델 × tier × 한도 pool. **검증 대상** | `model_slots` + `slot_roles` | `slot-openai-balanced-1` |
| **워커(worker)** | 슬롯을 실행하는 프로세스/환경. 동시성·heartbeat 보유 | `workers` | `worker-staging-1` |
| **실행 ID(execution id)** | 한 번의 job 실행을 식별. 재시도와 중복을 구분 | `leases.lease_id`, `idempotency_keys.idem_key` | `ls_ab12…`, `task-17:v3:pickle1.infra` |
| **한도 pool(limit pool)** | 토큰·비용 상한의 회계 단위(공급자/구독/창) | `budget_pools` + `budget_usage` | `pool-openai-day` |

관계:

```
account 1 ──< roster_role (18직무)
                  │ slot_roles
                  ▼
             model_slot ──< worker
                  │
                  └── pool_id ──> budget_pool (day/hour cap)

job(role_id) ──> router ──> slot(target) ──> lease(job_key) ──> adapter
                    │                                            │
                    └──────────── budget.reserve/settle ─────────┘
```

### 실행 ID 규칙

- `job_key` = `job.job_id`. 한 업무의 재시도는 **같은 job_key**를 쓰고 `lease_id`만 달라진다.
- `idem_key`는 업무·버전·직무를 묶는다. 예: `task-17:v3:pickle1.infra`.
  같은 업무의 새 버전은 새 키를 쓴다(보고 idempotency의 `task_id:version` 관례와 동일).
- `fingerprint` = sha256(job_id + role_id + payload 정규화 JSON). 요청 내용이 바뀌면 같은 키라도 충돌이다.

---

## 3. 등록 후보(candidate) → 검증 → 활성(active)

### 3.1 상태기계

```
                 verify_slot() 성공 (실제 호출 + 인증 + probe echo + provider 일치)
candidate ─────────────────────────────────────────────────────────▶ active
    ▲                                                                  │
    │                                                재검증 실패 / 운영자 정지
    │                                                                  ▼
    └──────────── (은퇴는 어느 상태에서나) ─────────────────────▶ suspended
                                                                       │
                                                                       ▼
                                                                    retired
```

- `candidate`: 등록 직후. **어떤 경로로도 배정·실행되지 않는다.**
- `active`: 검증 통과 + `verified_at`이 TTL(기본 30일) 이내.
- `suspended`: 재검증 실패 또는 운영자 정지. 배정 제외.
- `retired`: 영구 제외. 재검증 불가.

### 3.2 "검증"의 정의 — 자기 신고 금지

`verify_slot()`은 어댑터에 **nonce**를 보내고, 아래 네 가지가 모두 맞을 때만 `active`로 바꾼다.

| 조건 | 뜻 |
|---|---|
| `result.ok` | 어댑터가 호출 자체를 성공으로 반환 |
| `result.auth_ok` | 공급자 인증이 확인됨(401·키 없음이 아님) |
| `result.probe_echo == nonce` | **이번 호출**이 실제로 모델까지 갔다가 nonce를 되돌려줌 (사전 녹화·자기 신고 차단) |
| `result.provider_identity == slot.provider` | 검증한 공급자와 슬롯 공급자가 일치 (mock으로 openai 슬롯을 활성화하는 우회 차단) |

추가 규칙:

- 상태를 `active`로 직접 쓰는 API는 없다. `registry.verify_slot()` 한 곳만 바꾼다.
- 실패 시: 후보는 후보로 남고, **이미 활성이던 슬롯은 `suspended`로 내려** 사용을 멈춘다.
- 모든 시도는 `verification_attempts`에 남고, 증적은 `db.redact()`를 거쳐 비밀키 값을 지운다.
- 슬롯 등록 메타데이터에 `api_key`·`token`·`secret` 등 키 이름이 있으면 **등록 자체를 거부**한다.

### 3.3 배정 차단 3중 방어

| 계층 | 차단 내용 |
|---|---|
| 레지스트리 | `state != 'active'`이거나 `verified_at`이 없으면 `verification_is_fresh()`가 False |
| 라우터 | `candidate/suspended/retired/verification_stale` 슬롯을 후보에서 제외하고 **제외 이유를 결과에 기록** |
| 러너 | 라우터가 준 target만 실행하며, 라우팅 없이 어댑터를 직접 호출하는 경로가 없다 |

계정 연결도 같은 원칙이다. `seed_roster()`의 기본값은 **`online=0`(미연결)** 이며,
`set_account_online()`으로 관측된 상태만 라우팅을 연다. V2.0처럼 "일단 연결됐다고 가정"하지 않는다.

---

## 4. 직무별 라우팅 — 18직무 슬롯 매핑과 fallback

### 4.1 tier 선호표 (가안 — 대표 승인 전 변경 가능)

`server/v3/router.py`의 `DEFAULT_ROLE_POLICIES`와 같은 값이다. 모델 이름을 코드에 박지 않고
**tier**(`frontier`·`balanced`·`fast`)로만 선호를 표현해, 공급자 모델 교체 시 코드 수정 없이
슬롯 등록만 바꾸면 되게 했다.

| 직무 | 선호 tier 순서 | 근거(가안) |
|---|---|---|
| `gpt.plan` 기획 | frontier → balanced | 업무 분해·우선순위의 추론 깊이 |
| `gpt.ux` UX | balanced → frontier | 화면 흐름·검수 기준의 균형 |
| `gpt.coord` 업무조정 | fast → balanced | 분류·배분은 빠른 판단 |
| `pickle1.infra` 인프라 | balanced → frontier | 운영 작업, 실패 시 frontier |
| `pickle1.security` 보안 | frontier → balanced | 위협·권한 검토는 깊은 추론 |
| `pickle1.deploy` 배포 | balanced → fast | 절차 실행·검증 |
| `pickle2.qa` 독립 QA | frontier → balanced | 반증·경계 조건 탐색 |
| `pickle2.schedule` 일정 | fast → balanced | 짧은 판단·요약 |
| `pickle2.life` 생활지원 | fast → balanced | 짧은 판단·요약 |
| `claude.fe` 프론트 | balanced → frontier | 구현, 복잡 UI는 frontier |
| `claude.be` 백엔드 | frontier → balanced | 동시성·데이터 계약 |
| `claude.api` API | frontier → balanced | 계약·호환성 |
| `notion.docs` 문서 | fast → balanced | 정리·요약 |
| `notion.db` DB | balanced → fast | 구조·필드 설계 |
| `notion.knowledge` 지식관리 | balanced → frontier | SOP·결정 기록 |
| `gemini.research` 조사 | balanced → frontier | 넓은 수집 |
| `gemini.analysis` 분석 | frontier → balanced | 수치·원인 분석 |
| `gemini.strategy` 전략 | frontier → balanced | 시나리오·판단 |

### 4.2 라우팅 순서

1. 직무 존재 확인 → 없으면 `role_unavailable`.
2. 상위 계정 연결 확인 → 미연결이면 `role_unavailable`(가상 역할 자동 배정 금지).
3. 슬롯 후보에서 아래를 제외: `slot_state_*`, `verification_stale`, `slot_token_limit`,
   `budget_exceeded`, `excluded_by_caller`.
4. 남은 후보를 (tier 순위, weight 내림차순, slot_id)로 정렬.
5. 상위 3개까지 target으로 반환. 각 target에 `worker_id`(활성 워커가 있으면), 예상 비용,
   선택 이유(`primary`/`same_tier_alternate`/`availability_fallback`)를 붙인다.

### 4.3 fallback 정책

| 상황 | 허용 | 이유 |
|---|---|---|
| 상위 tier 슬롯이 정지·검증 만료 | 다음 tier의 **검증된** 슬롯으로 fallback | 가용성 확보. 미검증 슬롯은 절대 불가 |
| 상위 tier 공급자 장애(`ProviderUnavailable`) | 같은 결정의 다음 target 시도 | 이미 검증된 대체 경로 |
| 상위 tier가 **한도 초과** | **fallback 금지 → `budget_exceeded`** | 더 싼 모델로 자동 강등하면 비용·품질 변경이 숨은 채 일어남 |
| 같은 tier의 다른 pool | 허용 | 품질 동급, 한도만 다름 |
| 계정 미연결 | 전부 차단 | V2.0 규칙 계승 |

"자동 강등 금지"는 취향이 아니라 회계 원칙이다. 상한을 넘겼다는 사실은 대표가 알아야 할
결정 사항이며, 시스템이 조용히 더 싼 모델로 바꿔 작업을 "성공"으로 보고하면 비용 초과가
사라진 것처럼 보인다.

---

## 5. Job lease + idempotency

### 5.1 Lease

| 항목 | 값(가안) | 설명 |
|---|---|---|
| TTL | 120초 | 작업 1회 기본 점유 시간 |
| heartbeat | 30초 | TTL의 1/4. 연장 실패 시 만료 |
| 최대 시도 | 5회 | 무한 재시도 폭주 방지 |
| 활성 lease | `job_key`당 1개 | `UNIQUE INDEX ... WHERE status='active'` |
| 회수 | 획득 시 + 주기 sweeper | `expires_at <= now`인 active를 `expired`로 |

흐름:

```
acquire(job_key, worker)
  ├─ 완료된 lease 있음 → JobAlreadyCompleted (재실행 금지)
  ├─ 만료된 active 정리 → expired 이벤트
  ├─ 시도 횟수 초과 → AttemptsExhausted
  └─ INSERT (부분 유니크 위반) → LeaseHeld(holder 반환)

heartbeat(lease)  → expires_at = now + TTL, 만료됐으면 LeaseExpired
complete(lease)   → status=completed (두 번 호출해도 동일)
fail(lease)       → status=failed + last_error
reclaim_stale()   → 만료 active 회수, 회수 목록 반환
```

### 5.2 Idempotency

| 저장 상태 | 같은 `idem_key` 재요청 | 결과 |
|---|---|---|
| (없음) | 새 요청 | `new` — 실행 진행 |
| `in_progress` | 같은 지문 | `in_flight` — 중복 실행 거부 |
| `in_progress` | 다른 지문 | `IdempotencyConflict` |
| `done` | 같은 지문 | `duplicate` — **저장된 결과 그대로 반환**, 어댑터 재호출 없음 |
| `done` | 다른 지문 | `IdempotencyConflict` |
| `failed` | 같은 지문 | `new` — 재시도 허용 |

- 결과는 16KB까지 저장하고, 넘으면 sha256·바이트 수만 남긴다(대용량 산출물은 자료실 URI로).
- lease와 idempotency는 **서로 다른 실패를 막는다**: lease는 동시 실행, idempotency는 순차 재전송.
  둘 다 있어야 "동일 이벤트 10회 재전송 → 결과 1건"이 성립한다.

### 5.3 실행 순서 (worker_runner)

```
1 reclaim_stale
2 begin_idempotent ── duplicate/in_flight 이면 즉시 종료
3 acquire lease ───── held/attempts/completed 이면 종료
4 route(role, est_tokens) ── role_unavailable / budget_exceeded / no_eligible_slot 이면 종료
5 budget.reserve(target) ── budget_exceeded 이면 종료
6 adapter.dispatch ─── ProviderUnavailable 이면 다음 target, 그 외 예외면 failed
7 budget.settle(actual)
8 lease.complete
9 idempotency.finish(result)
```

어느 단계에서 멈춰도 lease와 예약을 되돌리고, 종료 코드(`RunOutcome.status`)를 남긴다.

---

## 6. 비용·한도 차단

### 6.1 pool 모델

- pool은 `day` 또는 `hour` 창을 가진다. `utc_offset_hours=9`면 KST 자정/정시 기준.
- `token_cap`, `cost_cap_micros`는 **설정값**이며 코드에 숫자를 박지 않는다. 비어 있으면
  "미계량"(차단 없음)으로 명시한다. 실제 상한은 대표 승인 후 넣는다.
- 사용량은 `(pool_id, window_key)` 행에 누적되고, 창이 바뀌면 새 행이 생긴다(자동 리셋).

### 6.2 예약·정산

| 단계 | 동작 | 실패 시 |
|---|---|---|
| `check()` | 쓰기 없이 잔여 확인(라우팅 후보 필터) | — |
| `reserve()` | `BEGIN IMMEDIATE` 안에서 재확인 후 예약 | `BudgetExceeded` 즉시 차단 |
| `settle()` | 실제 사용량과 예약의 차이를 반영. 초과하면 `over_cap=True`로 **사실 기록** | — |
| `release()` | 실행 전 중단 시 예약 반환 | — |

동시에 여러 워커가 같은 pool을 써도 상한을 넘겨 예약되지 않는다(테스트 §10-13).
실제 사용량이 상한을 넘으면 그 사실을 지우지 않고 기록한 뒤, 이후 예약을 전부 막는다.

### 6.3 `budget_exceeded` 계약

- 라우팅·예약 어느 쪽에서 막혀도 결과 코드는 **`budget_exceeded`** 하나로 통일한다.
- 응답에는 `pool_id`, `window_key`, 상한, 사용량, 요청량, 남은 양이 들어가고 비밀값은 없다.
- **자동 강등·자동 재시도·다른 pool 자동 전환은 하지 않는다.** 대표가 상한을 올리거나
  작업을 보류/취소할 때까지 멈춘다.
- 화면은 이 코드를 "한도 초과로 멈춤"으로 표시하고, 추정치와 실측치를 섞지 않는다.

---

## 7. Staging 분리 전략

### 7.1 환경 분리표

| 항목 | 운영(현행 유지) | V3 스테이징 |
|---|---|---|
| office-api | `:8787` (Node) | 건드리지 않음 |
| 결재/보고 API | `:8788` (`jhq-upgrade-service.py`) | 건드리지 않음 |
| V3 API(제안) | — | `127.0.0.1:8789` (loopback) |
| worker health | — | `127.0.0.1:8790` (loopback) |
| 저장 | `/var/lib/jhq/jhq.json` + `artifacts/` | `/var/lib/jhq/staging/v3.sqlite3` |
| 공급자 | 실제 역할 키(환경변수) | **mock 어댑터만** |
| 프론트 | `https://daily-jh.github.io/jh-hq/` | 로컬/프리뷰, 운영 DB 쓰기 없음 |
| 배포 | 대표 승인 후 | 브랜치 푸시 + 독립 QA |

`db.guard_db_path()`가 `/var/lib/jhq/` 아래에서도 `staging/` 하위가 아니면 **즉시 거부**하고,
확장자가 `.sqlite3`가 아니면 거부한다. 운영 JSON과 같은 자리에 실수로 만드는 경로를 코드로 막는다.

### 7.2 기동·점검

```bash
# 저장소 루트에서
cd work/pickle-hq/server
python3 -m v3.worker_runner --self-check
# → 18직무 적재, mock 슬롯 검증, 1회 실행 completed, 2회차 duplicate 확인

# 스테이징 DB 경로를 지정할 때 (staging/ 하위만 허용)
python3 -m v3.worker_runner --self-check --db /var/lib/jhq/staging/v3.sqlite3

# 단위 테스트
cd .. && python3 -m unittest discover -s tests -p 'test_v3_worker_routing.py' -v
```

### 7.3 승격 절차 (운영 반영은 아직 하지 않음)

1. `v3/server-worker` PR → 피클2 독립 QA(§10 시나리오 + `v3/*` 기준 재현).
2. 대표 승인: 실제 공급자 슬롯 등록, 키 주입 방식, pool 상한 숫자.
3. 스테이징에서 실제 공급자 1개 슬롯만 `verify_slot()`으로 검증(비용 발생 승인 필요).
4. `jhq-upgrade-service.py`에는 **손대지 않고** V3 API를 별도 프로세스로 띄운 뒤 프론트가
   feature flag로 호출.
5. 문제 시 V3 프로세스만 내리면 기존 운영은 그대로다(롤백 = 배포하지 않은 상태).

---

## 8. 보안·개인정보

- 비밀키는 환경변수/비밀관리만 사용한다. 저장소·SQLite·로그·이벤트에 남기지 않는다.
  `registry.register_slot(metadata=...)`는 키 이름만으로도 거부하고, 이벤트는 `db.redact()`를 거친다.
- 검증 증적은 `nonce_len`, 공급자 식별자 등 최소 정보만 남긴다.
- 테스트 픽스처는 전부 합성 데이터다. 사례관리·금융·건강·가족 정보, 기관 계정 자료를 넣지 않는다.
- V2.0의 금지 파일명 규칙(`FORBIDDEN_ARTIFACT_TERMS`)은 그대로 유효하며 이 계층은 파일을 다루지 않는다.
- V3 API를 열 때도 역할별 인증·ACL은 기존 `jhq-upgrade-service.py` 규칙을 재사용한다(신규 인증 발명 금지).

---

## 9. 다른 담당과의 인터페이스

- **GPT(#16)**: 조직도/레지스트리 화면은 `model_slots.state`, `verified_at`, `account_online`,
  `budget_exceeded`를 표시한다. 화면이 상태를 스스로 만들지 않고 서버 값을 그대로 쓴다.
  이번 작업은 HTTP 응답 스키마를 확정하지 않았다(충돌 방지).
- **Claude(#19)**: tier 선호표·fallback 정책·모델 계약의 교차검토. Claude 한도 회복 후.
- **피클2(#18)**: `v3/*` 브랜치에서 아래 §10 시나리오를 독립 재현. 특히 "미검증 슬롯 배정 0",
  "동시 10회 중복 실행 1건", "한도 초과 시 어댑터 호출 0"을 확인.
- **레지스트리 API(제안, 미구현)**: `GET /api/v3/slots`, `POST /api/v3/slots`(대표만),
  `POST /api/v3/slots/{id}/verify`(검증 어댑터 실행), `GET /api/v3/budget` 정도가 필요하지만
  이번 PR에는 넣지 않았다. `openapi.json`도 수정하지 않았다.
- **메시지 영수증 API(초안, §13)**: `GET /api/messages/{id}/receipts`,
  `POST /api/messages/{id}/ack` 는 `server/v3/receipts.py` 의 `handle_*` 로 계약만
  구현했다. 실제 라우팅·인증 연결은 후속 PR에서 기존 역할 키 인증에 붙인다.

---

## 10. 테스트 시나리오 매핑

파일: `tests/test_v3_worker_routing.py` (표준 `unittest`, 외부 의존성 없음)

| 요구 | 테스트 |
|---|---|
| 18직무 적재 | `test_roster_seed_covers_all_18_roles` |
| 후보 등록만으로 배정 불가 | `test_candidate_slot_is_never_routed` |
| 실제 호출·인증 검증 후 활성화 | `test_verification_activates_slot_with_real_call_evidence` |
| 자기 신고·다른 공급자 검증 거부 | `test_verification_rejects_self_declared_or_wrong_provider` |
| 검증 실패 시 후보 유지 / 활성 슬롯 정지 | `test_failed_reverification_suspends_active_slot` |
| 검증 TTL 만료 제외 | `test_stale_verification_is_excluded` |
| 비밀키 메타데이터 거부 | `test_registration_rejects_secret_fields` |
| 직무 tier 선호 라우팅 | `test_router_prefers_configured_tier_order` |
| 가용성 fallback은 검증 슬롯만 | `test_router_availability_fallback_uses_verified_slot_only` |
| 계정 미연결 차단 | `test_router_blocks_when_account_offline` |
| 미지원 직무 거부 | `test_router_rejects_unknown_role` |
| 일/시간 한도 | `test_budget_daily_cap_and_hour_window` |
| 한도 초과 시 라우팅 차단(자동 강등 금지) | `test_budget_stop_blocks_route_without_downgrade` |
| 같은 tier 다른 pool 허용 | `test_same_tier_alternate_pool_is_allowed` |
| lease 단독 획득 | `test_lease_is_exclusive` |
| 동시 획득 1명만 성공 | `test_lease_concurrent_acquire_single_winner` |
| heartbeat 연장·만료 회수 | `test_lease_heartbeat_extends_and_stale_lease_is_reclaimed` |
| 시도 횟수 제한 | `test_lease_attempts_exhausted` |
| idempotency 중복/충돌/진행 중/재시도 | `test_idempotency_states` |
| 러너 완료→중복 재전송 | `test_runner_completes_then_suppresses_duplicate` |
| 러너 한도 차단 시 어댑터 호출 0 | `test_runner_budget_stop_calls_no_adapter` |
| 러너 lease 충돌 | `test_runner_lease_conflict` |
| 만료 lease 회수 후 완료 | `test_runner_reclaims_stale_lease_and_completes` |
| 운영 DB 경로 거부 | `test_db_path_guard_refuses_production_path` |
| 이벤트 비밀값 마스킹 | `test_events_redact_secret_values` |
| 동시 예약 상한 준수 | `test_reserve_is_atomic_under_concurrency` |
| 공급자 장애 시 다음 검증 슬롯 | `test_runner_provider_unavailable_falls_back_to_second_verified_slot` |

파일: `tests/test_v3_receipts.py` (V3-07)

| 요구 | 테스트 |
|---|---|
| 폴링은 전달만, 열람 오탐 금지 | `test_poll_records_delivery_but_not_seen` |
| 열람은 실제 표시/모델 입력 증적 필수 | `test_seen_requires_render_or_model_input_evidence`, `test_model_input_is_valid_seen_evidence` |
| 명시 ACK·수락·거절·완료 | `test_ack_records_delivery_but_not_seen`, `test_work_accept_reject_complete_transitions`, `test_accept_then_reject_before_complete_is_allowed` |
| 수신자만 ACK / 발신자·대표 대리 금지 | `test_only_recipient_can_ack` |
| 본문 신원 위조 차단 | `test_identity_spoof_in_body_is_rejected` |
| 방 ACL | `test_room_acl_blocks_non_members` |
| 영수증 조회 권한 | `test_receipts_view_restricted_to_sender_recipient_or_owner` |
| 수신자별 상태·미응답 목록 | `test_receipts_list_states_and_non_respondents` |
| ACK idempotency·행위자 범위 | `test_ack_idempotency_replays_same_result`, `test_idempotency_key_is_scoped_to_actor` |
| HTTP 초안 상태 코드 | `test_http_ack_status_codes` |
| 재시작 후 영속 | `test_receipts_survive_restart` |
| 원문 미저장(digest만) | `test_message_text_is_not_stored` |

**실행 결과:** 2026-11-29 KST,
`python3 -m unittest discover -s tests -p 'test_v3_worker_routing.py' -v` → **33개 통과**,
`python3 -m unittest discover -s tests -p 'test_v3_receipts.py' -v` → **17개 통과** (총 50개, 아래 §12).

---

## 11. 남은 일 / 인계

| 항목 | 상태 | 다음 |
|---|---|---|
| 설계 문서·프로토타입·테스트 | 완료 | PR/브랜치 `v3/server-worker` |
| 실제 공급자 어댑터 | 없음(의도) | 대표 승인 + 키 주입 후 1개 슬롯부터 |
| V3 HTTP API | 없음(의도) | GPT #16 통합 스키마와 조정 후 |
| worker 상시 프로세스(systemd/tmux) | 없음 | staging에서 먼저, 운영은 승인 후 |
| pool 상한 숫자 | 비움 | 대표 승인(비용 결정) |
| 실제 모델 검증 | mock만 | 승인 후 `verify_slot()` 실제 호출 |
| V3-07 HTTP 라우팅 연결 | 초안(`handle_*`)만 | `:8788` 인증에 묶어 후속 PR |
| 메시지 원문 브리지 | 없음 | 메시지 생성 시 `sync_message()` 호출 |
| 화면 열람·ACK 버튼 | 없음 | GPT #16: 실제 표시 시 `mark_seen`, ACK는 `POST .../ack` |
| 열람 증적 서명 | `client_event_id`만 | 운영 전 세션·서명 토큰 검토 |
| Claude 교차검토 | 대기 | #19 한도 회복 후 |
| 독립 QA | 대기 | 피클2 #18 |

**대표 승인이 필요한 것:** 실제 공급자 슬롯 등록과 키 주입, pool별 상한 숫자, staging 포트 개방,
그리고 운영 반영 여부. 그 전까지 V3 실행 계층은 스테이징·mock에서만 돈다.

---

## 12. 검증 기록

```
$ cd server && python3 -m v3.worker_runner --self-check
{
  "roster_roles": 18,
  "verified": true,
  "first": "completed",
  "second": "duplicate",
  "adapter_dispatch_calls": 1
}
```

- mock 슬롯 1회 실행 시 어댑터 호출 1회, 같은 job 재전송 시 0회(중복 차단).
- 테스트 50/50 통과(라우팅·워커 33 + 영수증 17). 테스트는 임시 디렉터리의 SQLite만 쓰고
  운영·네트워크에 접근하지 않는다.

```
$ python3 -m unittest discover -s tests -p 'test_v3_worker_routing.py'
Ran 33 tests ... OK
$ python3 -m unittest discover -s tests -p 'test_v3_receipts.py'
Ran 17 tests ... OK
```

---

## 13. V3-07 — 메시지 수신·열람·ACK 영속 기록

### 13.1 왜 필요한가

V2.0에서 메시지 "읽음"은 화면 로컬 상태였고, 폴링이 메시지를 가져오는 것과 사람이 실제로
읽는 것을 구분하지 않았다. 그래서 재시작·기기 변경 후 "누가 언제 확인했는지"가 사라지고,
자동 폴링만으로 읽음이 찍히는 오탐이 생긴다. V3-07은 메시지 ID별로 수신자 각각의 상태를
SQLite에 남긴다.

### 13.2 상태 모델

| 상태 | 기록 경로 | 의미 |
|---|---|---|
| `delivered` | `mark_delivered()` / `poll_messages()` | 서버가 수신자에게 메시지를 실제로 내려줌 |
| `seen` | `mark_seen()` — `screen_render`/`model_input` + `client_event_id` 필수 | 화면에 표시되었거나 모델 입력으로 들어감 |
| `acked` | `acknowledge(action="ack")` | 사람/에이전트의 명시 확인 |
| `accepted` | `acknowledge(action="accept")` | 업무 수락 |
| `rejected` | `acknowledge(action="reject", note=...)` | 업무 거절(사유 선택) |
| `completed` | `acknowledge(action="complete")` | 업무 완료. **결재가 아니다** |

표시 상태는 `completed/rejected/accepted > acked > seen > delivered > pending` 순으로 하나만 보인다.

### 13.3 폴링 오탐 금지 규칙

- `poll_messages()`는 `delivered_at`만 쓴다. `seen_at`은 절대 건드리지 않는다.
- `mark_seen()`은 `source`가 `screen_render`·`model_input`일 때만 인정하고,
  `poll`·`heartbeat`·`fetch`·`list`·`sync`·`background`가 들어간 source는 **422로 거부**한다.
- `client_event_id`가 없으면 거부한다. 실제 운영에서는 화면이 표시 직후 발급하는
  세션 스코프 토큰으로 강화한다(후속 과제).
- `seen`은 `delivered`를 함의하지만, `ack`·`accept`는 `seen`을 함의하지 않는다
  (읽지 않고 자동 수락하는 경로를 만들지 않기 위해).

### 13.4 API 초안

`GET /api/messages/{id}/receipts` → `ReceiptsService.handle_get_receipts(actor, message_id)`

```json
{
  "message_id": "msg-1", "room": "lounge", "sender": "pickle1",
  "recipients": ["pickle2", "claude"],
  "receipts": [
    {"recipient": "pickle2", "state": "accepted", "delivered_at": "…",
     "seen_at": "…", "acked_at": "…", "work_status": "accepted"},
    {"recipient": "claude", "state": "delivered", "delivered_at": "…"}
  ],
  "non_respondents": ["claude"],
  "unseen": ["claude"]
}
```

`POST /api/messages/{id}/ack` → `ReceiptsService.handle_post_ack(actor, message_id, body)`

```json
{"action": "accept", "idempotency_key": "msg-1:pickle2:accept", "note": null}
```

| 상황 | 상태 코드 |
|---|---|
| 정상 기록(멱등 재전송 포함) | 200 (`idempotent: true`) |
| 인증 actor와 본문 `actor`/`sender`/`recipient` 불일치 | 403 |
| 수신자 아님·방 접근 불가 | 403 |
| 메시지 없음 | 404 |
| 같은 idempotency_key를 다른 행위자/메시지/동작에 사용 | 409 |
| 완료된 영수증 변경, 수락 전 완료 | 409 (`invalid_transition`) |
| 잘못된 action·증적 없는 열람 | 422 |

### 13.5 권한 매트릭스

| 행위자 | 영수증 조회 | ACK/수락/거절/완료 |
|---|---|---|
| 발신자 | 가능 | 불가(수신자 아님) |
| 수신자 | 가능 | 가능(본인 것만) |
| 대표(jihun) | 가능 | 불가(대신 ACK 금지) |
| 같은 방의 제3자 | 불가(403) | 불가 |
| 방 밖의 사람 | 불가(403) | 불가 |

방 ACL 기본값: `lounge`=전체 계정+대표, `ceo`=대표만, `dm:<a>:<b>`=두 사람만, 그 외=거부.
`ReceiptsService(room_acl=...)`로 기존 서버 ACL에 맞게 교체할 수 있다.

### 13.6 영속·감사

- 테이블: `messages`(원문 없이 `text_digest`만), `message_receipts`(수신자별 시각·상태),
  `receipt_idempotency`(키→결과).
- 모든 변화는 `v3_events`에 `message.registered`, `receipt.delivered`, `receipt.seen`,
  `receipt.ack/accept/reject/complete`로 남는다.
- 재시작 후에도 그대로 복구되며, 같은 idempotency_key 재전송은 저장된 결과를 돌려준다.
- 결재 승인/반려는 기존 `reports` decision(대표 전용)을 그대로 쓰고, `completed`는
  업무 완료 표시일 뿐 결재를 대체하지 않는다.

### 13.7 운영 연결 순서(아직 하지 않음)

1. `:8787` 메시지 생성 시 `sync_message(message_id, room, sender, recipients, text_digest)` 호출.
2. 화면이 메시지를 실제 그린 직후 `mark_seen(..., source="screen_render", client_event_id=...)`.
   모델이 프롬프트로 입력한 경우 `model_input`.
3. 수신자 화면의 ACK/수락/거절/완료 버튼 → `POST /api/messages/{id}/ack`.
4. 발신자·대표 화면의 "미응답" 배지는 `receipts_for()["non_respondents"]`만 사용.
5. 폴링 응답에는 `receipt_state`를 실어 보내되, 폴링이 `seen`을 올리지 않는다.

---

## 14. 독립 QA(V3-02·V3-07) Major 수정 — F-01~F-04 (+ Minor)

피클2(`@jihun9`) 독립 QA가 `f0deb8d`에서 보고한 Major 4건과 고칠 수 있는 Minor를
`v3/server-worker`에 반영하고 `origin/main`(`98ae44d`) 위로 리베이스했다.

| ID | 증상 | 수정 |
|---|---|---|
| F-01 | 상한이 꽉 찬 pool(100/100)에 `est_tokens=0`(또는 음수) 작업을 넣으면 예약 0으로 통과해 `dispatch`가 실행됨 | `BudgetManager.requested_tokens()`가 **계량 pool**에서는 `MIN_EST_TOKENS=1` 을 하한으로 예약. 러너도 라우팅·예약에 최소 1을 쓴다(비용 추정 0원 우회도 함께 막힘) |
| F-02 | 미지/오타 `role_id` 로 `router.route()` 가 `RoleNotFound` 를 던지면 lease 가 `active`, idempotency 가 `in_progress` 로 남아 그 job 이 영구 `in_flight` | lease 획득 뒤 본체를 `_execute()` 로 분리하고 `run_once` 가 `RoleNotFound`(→`role_not_found`), `LeaseError`/`BudgetError`, 그 밖의 예외(→`failed`/`internal_error`)를 모두 `lease.fail` + `idempotency failed`로 정리. 재시도 가능 |
| F-03 | 같은 `idem_key`·다른 요청(`job_id`/payload)이 `IdempotencyConflict` 예외로 밖으로 샘 | 예외를 잡아 `status="conflict"`, `code="idempotency_conflict"` 결과로 반환(409 성격). lease 는 잡지 않고 `idempotency.conflict` 감사 이벤트만 남긴다 |
| F-04 | 같은 `idempotency_key` 로 12스레드가 동시 ACK 하면 `receipt_idempotency` PK 충돌(`IntegrityError`)이 500 으로 샘 | 키 확인을 `BEGIN IMMEDIATE` 트랜잭션 안에서 다시 하고, 그래도 `IntegrityError` 가 나면 기존 레코드를 읽어 **200 idempotent replay**. 이미 커밋된 결과를 그대로 돌려준다 |

Minor

- **F-07**: 감사로그 `_is_secret_key()` 가 `"token"` 부분문자열로 `tokens`·`max_tokens`·`token_cap` 까지 `***` 로 지우던 문제. 정확한 이름(`token`, `access_token`, …)과 `*_token` 접미사만 비밀로 보고 토큰 수는 남긴다.
- **F-08**: `client_event_id` 원장(`receipt_client_events`)을 두어 같은 열람 증적의 재전송은 한 번만 기록(감사로그 중복 없음), 다른 메시지·수신자에 재사용되면 `409`(위조 증적).
- **F-10**: `dm:` 방 주소를 엄격히 해석(`default_room_address`). 사람이 정확히 둘, 비어 있지 않고 서로 달라야 하며, `dm:a`, `dm:a:b:c`, `dm::b`, `dm:a:a` 같은 문자열은 닫힌 기본값(거부)으로 떨어진다.

검증

```
$ python3 -m unittest discover -s tests -p 'test_v3_*.py'
Ran 67 tests ... OK        # 라우팅·워커 41 + 영수증 26
$ cd server && python3 -m v3.worker_runner --self-check   # exit 0
```

회귀 테스트는 수정 전 코드(`f0deb8d`)에서 14건이 실패하고 수정 후 67건 전부 통과하는 것을 확인했다.
F-04 는 12스레드 배리어 동시 ACK(`ReceiptConcurrencyTests`)로, F-02 는 lease 이력·idempotency 상태로 검증한다.

---

## 부록 A. 테이블 요약

| 테이블 | 역할 |
|---|---|
| `accounts` | 계정 연결 상태(닫힌 기본값) |
| `roster_roles` | 18직무 → 계정 매핑 |
| `model_slots` / `slot_roles` | 슬롯 상태·검증 시각·단가·한도 pool, 직무 연결 |
| `workers` | 실행 환경·동시성·활성 상태 |
| `verification_attempts` | 검증 시도 증적(마스킹) |
| `budget_pools` / `budget_usage` / `budget_reservations` | 창별 한도와 예약·정산 |
| `leases` | job 점유, TTL, heartbeat, 만료 회수 |
| `idempotency_keys` | 중복 실행 차단과 결과 재생 |
| `messages` / `message_receipts` | 메시지 메타(원문 없음)와 수신자별 전달·열람·ACK·업무 상태 |
| `receipt_idempotency` | ACK 재전송 시 결과 재생, 행위자/메시지/동작 범위 |
| `receipt_client_events` | 열람 증적 `client_event_id` 원장(중복·재사용 차단) |
| `v3_events` | 상태 전이·차단·회수 감사(비밀값 마스킹) |

## 부록 B. 파일 목록

| 파일 | 내용 |
|---|---|
| `server/v3/__init__.py` | 패키지 개요·버전 |
| `server/v3/db.py` | SQLite 연결·스키마·경로 가드·redact·이벤트 |
| `server/v3/registry.py` | 슬롯/워커/18직무, candidate→active 검증 |
| `server/v3/router.py` | 직무 라우팅·fallback·한도 강등 금지 |
| `server/v3/lease.py` | lease·idempotency |
| `server/v3/budget.py` | pool 한도 예약·정산·차단 |
| `server/v3/worker_runner.py` | 실행 루프·mock 어댑터·self-check CLI |
| `server/v3/receipts.py` | V3-07 메시지 수신·열람·ACK 영속 기록·HTTP 초안 |
| `server/v3/staging.env.example` | 스테이징 환경 변수 이름(비밀값 없음) |
| `tests/test_v3_worker_routing.py` | 라우팅·워커·한도·lease 테스트 41개 |
| `tests/test_v3_receipts.py` | 수신·열람·ACK·권한·영속·동시성 테스트 26개 |
