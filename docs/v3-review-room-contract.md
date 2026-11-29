---
title: JH-HQ V3.0 보고·검수 전용방(review) 서버 계약 — [V3-13] #30 · #27
date: 2026-11-29
branch: v3/review-room-acl
base: 4ac9fe5 (v3/server-worker)
owner: 피클1 (기술혁신 과장 · 시스템운영)
scope: server/v3/review_room.py · server/v3/http_api.py(연결·backlog) · tests/test_v3_review_room.py
status: 구현·단위/실소켓 테스트 완료 (스테이징 코드만, AWS 실서버·main 미적용)
---

# JH-HQ V3.0 보고·검수 전용방(`review`) 서버 계약

## 0. 목적과 범위

`lounge` #226 대표 지시의 `#30`(**보고·검수 전용 채팅방 `review` 의 서버 ACL·정식 채널**)과
`#223`·`#226`·`#230` 의 `#27`(**직급 체계와 보고·검수 계약**)을 서버 코드로 옮긴 결과다.

이번 작업이 하는 것

- `review` 방의 **읽기/쓰기 권한**을 서버가 판정하고, 메시지를 SQLite 에 **전문 그대로 영속**한다.
- **legacy 공용키·신원 위조·비활성 계정**을 403 으로 막는다.
- **직급은 표시용**임을 코드로 못 박고, 어떤 판정도 직급을 읽지 않게 한다.
- **자체 검수 금지**와 **2/3/5단계 보고 트랙**을 서버가 강제한다.
- 피클2 독립 QA(#229)의 유일한 Minor 조건이던 `serve()` 리슨 backlog 를 128 로 넓힌다.

이번 작업이 하지 않는 것

- `main`·AWS 실서버(`15-165-23-228.sslip.io` `:8787`/`:8788`)·`v3/server-worker`·`v3/office-motion` 변경 없음.
- 화면(채팅 UI·직급 조직도)은 GPT 부장 담당(#226 `docs/v3-organization-chat.md`). 이 문서는 **서버 계약만** 정의한다.
- 유료 API 호출·비밀키 커밋 없음. 키는 요청 헤더로만 오고 어디에도 저장·기록하지 않는다.

---

## 1. 방 권한 (누가 읽고 쓸 수 있는가)

| 신원 | 읽기 | 쓰기 | 결과 |
|---|---|---|---|
| 대표 `jihun` (owner 역할 키) | ✅ | ✅ | 항상 허용(계정 상태와 무관) |
| 직원 개인 역할 키 + 계정 상태 `active` | ✅ | ✅ | 허용. `sender` 는 키의 사람으로 고정 |
| 직원 역할 키 + `candidate`/`offline`/`suspended`/`retired` | ❌ | ❌ | 403 `account_not_active` (+`state` 표시) |
| legacy 공용키 `JHQ_V3_LEGACY_API_KEY` | ❌ | ❌ | 403 `legacy_shared_key_forbidden` |
| 키 없음 / 모르는 키 | ❌ | ❌ | 401 `unauthorized` |
| 본문 `sender`·`actor`·`reviewer`·`from`·`user` 가 인증된 사람과 다름 | — | ❌ | 403 `identity_spoof_forbidden` |

- 신원은 **키에서만** 나온다. `X-JHQ-Actor` 같은 헤더는 인정하지 않는다(기존 `http_api` 규칙 그대로).
- 공용키를 막는 이유: 공용키 하나로 여러 사람 이름의 보고·검수를 남길 수 있으면 그 기록은
  "누가 썼는지"의 증거가 될 수 없다(수신·ACK 영수증과 같은 원칙).
- `active` 판정은 두 단계다.
  1. `account_access` 표에 명시 기록이 있으면 그 값
  2. 없으면 `accounts.online`(명부 연결 상태) → `1`이면 `active`, `0`이면 `offline`
  3. 명부에도 없는 계정은 `candidate`(닫힌 기본값)

  즉 **아무도 자동으로 `active` 가 되지 않는다**. 대표가 `POST /api/v3/agents/{id}/access` 로
  열어 주거나, 기존 `Registry.set_account_online()` 으로 연결을 확인해야 한다.
  (`/api/org/ranks` 응답에서 대표는 `state_source: "owner"` 로 항상 `active` 이다.)

---

## 2. 직급 ≠ 권한 (`#223`)

7단계 직급은 **화면·책임 표시용 메타데이터**다. `review_room.py` 의 권한 판정은
`(키 종류, 계정 활동 상태, 대표 여부)` 만 본다 — **직급을 읽는 코드 경로가 없다.**

| 직급 | level | `#223` 가안 배치 | API 권한 |
|---|---|---|---|
| 대표 | 1 | jihun | 대표만의 권한(최종 결재·계정 상태 변경) |
| 부장 | 2 | gpt (운영총괄) | 직급으로 생기는 권한 없음 |
| 과장 | 3 | pickle1(기술혁신), pickle2(품질검수·독립 QA) | 동일 |
| 팀장 | 4 | gemini(전략연구) | 동일 |
| 대리 / 사원 / 인턴 | 5·6·7 | (공석, 실제 상급자 대행) | 동일 |

- Claude 는 `#223` 지시대로 직급 계획에서 **제외**, Notion 은 직급이 아니라 **자료실**.
- `seed_rank_plan()` 은 위 배치를 **표시용으로만** 적고 `state` 는 건드리지 않는다(활동 상태는 그대로 닫힘).
- 테스트로 고정한 것:
  - `인턴` 직급의 `active` 계정은 `부장` 직급 계정과 **같은** 방 권한을 갖는다.
  - `부장` 직급이라도 `suspended` 면 403.
  - 직급을 `대표`로 바꿔도 계정 관리·최종 결재 권한은 생기지 않는다(403 `owner_only`).

응답 어디에나 `rank_grants_api_permission: false` 가 함께 나간다.

---

## 3. 보고·검수 계약 (2/3/5단계)

`#230` 의 단계 축소안을 그대로 옮겼다. 단계는 **건너뛸 수 없다**.

| 트랙 | 단계 | 쓰임 |
|---|---|---|
| `light` | `execution` → `done` | 일정·단순 조사 (2단계) |
| `standard` | `execution` → `independent_qa` → `dept_summary` | 일반 협업·개발 (3단계) |
| `high_risk` | `execution` → `supervisor_review` → `independent_qa` → `owner_approval` → `archive` | 고위험·보안·비용·규정 (5단계) |

서버가 강제하는 규칙

1. **자체 검수 금지** — `independent_qa` 단계로는 **작성자가 아닌 사람만** 진행할 수 있다.
   작성자가 시도하면 403 `self_review_forbidden`.
2. **검수 판정도 자체 검수 금지** — `qa_passed`/`qa_failed` 의 `reviewer` 는 인증된 사람이고,
   대상의 `author` 와 같으면 403 `self_review_forbidden`.
3. **미검수 통과 금지** — `dept_summary`·`owner_approval`·`archive` 로 가려면 작성자가 아닌
   검수자의 `qa_passed` 가 먼저 있어야 한다. 없으면 409 `qa_required`.
4. **대표 결재는 대표만** — `owner_approval` 은 owner 역할 키만 200, 직원은 403 `owner_only`.
5. **단계 건너뛰기 금지** — 현재 단계의 바로 다음 단계만 허용. 아니면 409 `invalid_stage_transition`
   (+`allowed` 목록).
6. `qa_failed` 판정이 오면 보고는 `rework` 로 돌아가고, 다시 `independent_qa` 부터 시작한다.
7. **통과는 마지막 판정으로 본다** — 앞서 `qa_passed` 가 있었더라도 다른 검수자가 나중에
   `qa_failed` 를 내면 그 통과는 취소되고, 다시 `qa_passed` 를 받아야 다음 단계로 갈 수 있다.

---

## 4. API

모든 경로는 `x-api-key` 헤더(또는 `Authorization: Bearer`) 하나로 인증한다.
`Idempotency-Key` 헤더도 본문 `idempotency_key` 와 같은 의미로 받는다.

| 메서드 | 경로 | 설명 |
|---|---|---|
| `GET` | `/api/rooms/review/messages?since=&limit=` | 방 메시지 조회(seq 오름차순, 최대 200) |
| `POST` | `/api/rooms/review/messages` | 방 메시지 작성 |
| `GET` | `/api/messages?room=review` | 위와 동일(통합 경로) |
| `POST` | `/api/messages` (본문 `room: "review"`) | 위와 동일(통합 경로) |
| `GET` | `/api/rooms/review/contract` | 단계·규칙·직급 메타(계약 전문) |
| `POST` | `/api/rooms/review/reviews` | 검수 판정(`qa_passed`/`qa_failed`) |
| `GET` | `/api/rooms/review/reviews?subject=&report_id=` | 판정 목록 |
| `POST` | `/api/rooms/review/reports` | 보고 등록(`track`·`subject`·`summary`) |
| `GET` | `/api/rooms/review/reports?limit=` | 보고 목록 |
| `POST` | `/api/rooms/review/reports/{report_id}/advance` | 다음 단계로 진행 |
| — | `/api/v3/review-contract` | `/api/rooms/review/contract` 별칭 |
| `GET` | `/api/org/ranks` | 직급 7단계 + 계정 상태·직급 배치 |
| `GET` | `/api/v3/agents` | 계정 활동 상태·직급 목록(대표·직원 조회 가능) |
| `POST` | `/api/v3/agents/{account_id}/access` | 계정 활동 상태·직급 변경(**대표 전용**) |

`room` 이 `review` 가 아니면(`lounge`·`ceo` 등) 이 V3 단계에서는 **404 `not_found`** 로 명확히
거절한다. 기존 방을 흉내 내지 않는다(화면이 "실제 방인 척" 하지 않게 하는 #226 규칙과 같은 취지).

### 4.1 메시지 작성

```http
POST /api/rooms/review/messages
x-api-key: <pickle1 역할 키>
Content-Type: application/json

{"text": "[보고] review 방 서버 계약 구현 완료. 테스트 34건 통과.",
 "kind": "report", "idempotency_key": "rep-msg-1"}
```

```json
201 Created
{"room": "review",
 "message": {"seq": 1, "message_id": "rm_4c287aa4aafb0411b883", "room": "review",
             "sender": "pickle1", "kind": "report",
             "text": "[보고] review 방 서버 계약 구현 완료. 테스트 34건 통과.",
             "client_ref": null, "created_at": "2026-11-29T11:26:55Z"},
 "idempotent": false}
```

- `sender` 는 **응답에서 키의 사람으로 확정**된다. 본문에 다른 이름을 넣으면 403.
- `kind` ∈ `report` · `review` · `qa` · `note` · `system` (기본 `report`).
- `text` 는 1~4,000자. `client_ref` 로 화면 메시지 id·보고 id 를 붙일 수 있다.
- 같은 `idempotency_key` 재전송 → **새 행 없이** 저장된 결과 `200` + `idempotent: true`.
  같은 키에 다른 내용/다른 사람 → `409 idempotency_key_conflict`.

### 4.2 메시지 조회

```json
200 OK
{"room": "review",
 "messages": [{"seq": 1, "message_id": "rm_...", "sender": "pickle1",
               "kind": "report", "text": "...", "created_at": "..."}],
 "count": 1, "since": 0, "next_since": 1,
 "reader": {"actor": "pickle2", "role": "agent", "credential": "role_key", "state": "active"}}
```

화면은 `next_since` 를 다음 `since` 로 넘겨 증분 폴링하면 된다(전체 재조회 불필요).

### 4.3 검수 판정

```http
POST /api/rooms/review/reviews
x-api-key: <pickle2 역할 키>

{"report_id": "rep_53fee3ee986815c5b75d", "verdict": "qa_passed", "note": "재현 33/33"}
```

```json
201 Created
{"verdict": {"verdict_id": "qa_53e81156f01cd37170ec", "report_id": "rep_53fee3...",
             "subject": "review 방 ACL", "author": "pickle1", "reviewer": "pickle2",
             "verdict": "qa_passed", "note": "재현 33/33", "created_at": "..."},
 "idempotent": false,
 "report": {"...": "판정 반영 후 보고 상태"}}
```

- `author` 는 **검수 대상 작성자**이고 `reviewer` 는 **인증된 나**다. 둘이 같으면 403.
- `report_id` 를 주면 대상 보고에서 `author`·`subject` 를 가져오고, 본문 `author` 가 다르면 403.
- 판정은 대상 보고가 `independent_qa`(또는 `rework`) 단계일 때만 기록한다(409 `invalid_stage_transition`).
- `subject`+`author` 만으로도 기록할 수 있다(보고서 없이 검수 결과만 남기는 경우).

### 4.4 보고 등록·단계 진행

```http
POST /api/rooms/review/reports
{"track": "standard", "subject": "review 방 ACL", "summary": "서버 계약"}
```

```json
201 Created
{"report": {"report_id": "rep_53fee3ee986815c5b75d", "subject": "review 방 ACL",
            "track": "standard", "author": "pickle1", "stage": "execution",
            "next_stages": ["independent_qa"], "latest_verdict": null,
            "independent_qa": null, "stages": ["execution","independent_qa","dept_summary"],
            "created_at": "...", "updated_at": "..."}}
```

```http
POST /api/rooms/review/reports/rep_53fee3ee986815c5b75d/advance
{"to_stage": "independent_qa", "note": "구현 완료, 독립 검수 요청"}
```

작성자(pickle1)가 직접 진행하면:

```json
403 Forbidden
{"error": "self_review_forbidden",
 "message": "자기 산출물은 자기가 검수할 수 없습니다. 독립 검수자에게 넘기세요.",
 "author": "pickle1", "reviewer": "pickle1"}
```

검수자(pickle2)가 진행하면 200, `report.stage` 가 `independent_qa` 로 바뀐다.
이후 `qa_passed` 없이 `dept_summary` 를 시도하면 409 `qa_required`.

### 4.5 계약 메타

`GET /api/rooms/review/contract` 는 화면이 규칙을 하드코딩하지 않도록 다음을 그대로 내려준다.

```json
{"room": "review", "room_label": "보고·검수 전용방",
 "ranks": [{"rank": "대표", "level": 1, "owner": true}, "… 인턴(7)"],
 "rank_notes": ["직급은 화면·책임 표시용이며 API 권한을 만들지 않는다…", "…"],
 "tracks": {"light": {"steps": ["execution","done"], "label": "일상·경량 (2단계)…"},
            "standard": {"steps": ["execution","independent_qa","dept_summary"]},
            "high_risk": {"steps": ["execution","supervisor_review","independent_qa",
                                    "owner_approval","archive"]}},
 "rules": {"readers": ["owner","active_agent"], "writers": ["owner","active_agent"],
           "rank_grants_api_permission": false, "self_review_forbidden": true,
           "legacy_shared_key_forbidden": true, "identity_from_key_only": true,
           "qa_verdicts": ["qa_passed","qa_failed"],
           "qa_gated_stages": ["dept_summary","owner_approval","archive"],
           "owner_only_stages": ["owner_approval"],
           "message_kinds": ["report","review","qa","note","system"],
           "max_text_chars": 4000}}
```

---

## 5. 상태 코드

| 상황 | 코드 |
|---|---|
| 키 없음·모르는 키 | 401 `unauthorized` |
| legacy 공용키로 review 접근 | 403 `legacy_shared_key_forbidden` |
| 계정이 `active` 아님 | 403 `account_not_active` (+`state`, `actor`) |
| 본문 신원 위조 | 403 `identity_spoof_forbidden` (+`field`, `authenticated`) |
| 자체 검수 | 403 `self_review_forbidden` (+`author`, `reviewer`) |
| 대표 전용(계정 관리·최종 결재) | 403 `owner_only` |
| 없는 보고·방 | 404 `not_found` |
| 단계 건너뛰기 | 409 `invalid_stage_transition` (+`stage`, `requested`, `allowed`) |
| 검수 없이 통과 | 409 `qa_required` (+`report_id`, `author`) |
| 멱등키 충돌 | 409 `idempotency_key_conflict` |
| 본문 오류(빈 text·긴 text·잘못된 kind/verdict·JSON 아님) | 422 `invalid_request` / `invalid_json` |
| 메서드 불일치 | 405 `method_not_allowed` (+`allow`) — `PUT`/`PATCH`/`DELETE` 도 501 HTML 이 아니라 이 JSON 으로 답한다 |
| 본문 64KB 초과 | 413 `body_too_large` (+`max_body_bytes`) — `Connection: close` 로 닫고 남은 본문은 한도까지 버린다(같은 연결 재사용 금지) |

---

## 6. 저장 구조 (SQLite, 스테이징 DB)

| 표 | 내용 |
|---|---|
| `room_messages` | `review` 방 메시지 전문 + `seq`(단조 증가) + `idempotency_key`(부분 유니크) |
| `account_access` | 계정 활동 상태(`state`) + 직급 메타(`rank`·`title`·`dept`) |
| `review_reports` | 보고(`track`·`author`·`stage`) |
| `review_report_events` | 단계 진행·판정 이벤트(감사 추적) |
| `review_verdicts` | 검수 판정(`author`·`reviewer`·`verdict`·`note`) |

- 기존 `messages`/`message_receipts`(수신·열람·ACK) 표는 **건드리지 않는다**.
  `lounge`·`ceo` 방의 기존 메시지와 영수증은 그대로 남고, review 메시지는 별도 표에만 쌓인다.
- 재기동(프로세스 재시작·연결 재개) 뒤에도 메시지·판정·단계가 그대로 남는다(테스트로 확인).
- 감사 이벤트(`v3_events`)에는 **메시지 본문 전문을 남기지 않는다**(seq·sender·kind·글자 수만).
- 키 값은 응답·감사로그·DB 어디에도 남지 않는다(테스트로 확인).

---

## 7. 운영에서 켜는 순서 (AWS 반영은 대표 승인 뒤)

이 브랜치는 **코드·테스트만**이다. 실제 서버 반영은 별도 승인·PR·QA 후에 한다.
반영할 때 순서는 다음과 같다.

1. 역할 키 주입(이름만, 값은 비밀관리에서): `JHQ_V3_ROLE_KEY_JIHUN`, `..._PICKLE1`,
   `..._PICKLE2`, `..._GPT`, `..._GEMINI`, `JHQ_V3_LEGACY_API_KEY`(읽기 전용용).
2. V3 API 기동(`:8789`, `JHQ_V3_API_PORT`) — `docs/v3-worker-routing-design.md §16.2` 그대로.

   ```python
   from v3 import config
   from v3.http_api import V3Api, Authenticator, serve

   settings = config.get_settings()          # production 이면 여기서 거부
   api = V3Api(db_path=settings.db_path,
               authenticator=Authenticator.from_settings(settings),
               settings=settings)
   serve(api).serve_forever()                # 127.0.0.1:8789, 리슨 backlog 128
   ```

3. 활동 중 직원 열기 — **대표 역할 키로만** 가능하다.

   ```bash
   curl -sS -X POST http://127.0.0.1:8789/api/v3/agents/pickle2/access \
     -H "x-api-key: $JHQ_KEY_JIHUN" -H 'Content-Type: application/json' \
     -d '{"state":"active","rank":"과장"}'      # rank 는 표시용, 권한과 무관
   ```

4. 확인:

   ```bash
   curl -sS http://127.0.0.1:8789/api/v3/agents -H "x-api-key: $JHQ_KEY_JIHUN"
   curl -sS http://127.0.0.1:8789/api/rooms/review/contract -H "x-api-key: $JHQ_KEY_PICKLE1"
   ```

- 기존 `:8787`(office state)·`:8788`(결재/보고)과 **다른 포트·다른 DB**다. 두 서비스는 건드리지 않는다.
- `lounge`/`ceo` 방의 실제 채팅은 여전히 `:8788` 이 맡는다. `review` 만 V3 가 맡는 구조이며,
  화면은 `/api/state` 를 기존 서버로, `/api/rooms/review/*` 를 V3 로 라우팅하면 된다.

---

## 8. 테스트 (`tests/test_v3_review_room.py`, 34건)

| 영역 | 확인 내용 |
|---|---|
| 권한 | 대표·활동 직원 쓰기/읽기, 익명 401, legacy 403(6개 경로), candidate/offline/suspended 403 |
| 위조 | `sender`·`actor`·`from`·`user`·`reviewer` 위조 403, 같은 이름 기재는 허용 |
| 직급 | 인턴=부장 동일 권한, 비활성 부장 403, 직급 `대표`로도 owner 권한 없음, `seed_rank_plan` 은 아무도 활성화하지 않음 |
| 검수 | 자체 검수 403(subject·report 양쪽), 독립 검수 201, 멱등 재생 200, `qa_failed`→`rework` |
| 단계 | 건너뛰기 409, 작성자→`independent_qa` 403, 미검수 `dept_summary` 409 `qa_required`, `owner_approval` 대표 전용, light 2단계, high_risk 5단계, 앞선 통과가 나중 실패로 취소됨 |
| 보존·영속 | `lounge`/`ceo` 메시지·영수증 불변, 재연결 후 메시지·판정·단계 유지, 감사로그에 키·본문 없음 |
| 멱등·동시성 | 같은 키 2회 → 1행, 다른 내용 409, 8스레드 같은 키 → 1행, 8스레드 다른 키 → 8행 |
| 실소켓 | `V3HTTPServer.request_queue_size == 128`, `serve()` 반환도 128, loopback 실 HTTP 로 작성·조회·403 |

전체: `python3 -m pytest tests/ -q` → **152 passed**(기존 `test_v3_*.py` 118건 + 신규 34건).

---

## 9. 피클2 #229 Minor 반영

| # | 지적 | 조치 |
|---|---|---|
| Minor 1 | `serve()` 리슨 backlog 기본 5 → 프록시 뒤 운영에서 순간 요청 거절 위험 | `V3HTTPServer(ThreadingHTTPServer)` 에 `request_queue_size = 128` 을 두고 `serve()` 가 이것을 쓰게 했다. 테스트로 값 고정 |
| (참고) Minor 2 | `serve(port=0)` 이 무시됨 | `port is None` 일 때만 설정값을 쓰도록 바꿔 `0`(임의 포트)도 실제로 전달된다. 실소켓 테스트가 `serve(port=0)` 으로 검증 |

---

## 10. 남은 일 (다른 담당·다음 단계)

- **화면 연결**(GPT 부장 #226): `review` 방 UI 는 이 API 의 `next_since` 증분 폴링·`idempotency_key`
  재전송·403 사유 표시를 그대로 쓰면 된다. API 미구현 상태를 "실제 방"처럼 보이게 하지 않는다.
- **독립 QA**(피클2): 권한 매트릭스·위조·단계 우회·동시성 재현 절차는 이 문서 §5·§8 이 입력이다.
- **운영 반영**: 대표 승인 뒤 별도 PR. `v3/server-worker` 로의 병합 순서는
  `v3/office-motion`(#24) 과 충돌 없는지 확인 후 진행한다.
