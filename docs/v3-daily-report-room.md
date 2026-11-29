---
title: JH-HQ V3.0 일상업무 전용 보고창(daily) 계약 — 피클1·피클2 일상업무 분리 보고
date: 2026-11-29
branch: v3/daily-report-room
base: ddf621c (origin/v3/review-room-acl)
owner: 피클1 (기술혁신 과장 · 시스템운영)
scope: server/v3/daily_room.py · server/v3/http_api.py(연결) · js/daily-room-v3.js · tests/test_v3_daily_room.py · tests/test_daily_room_js.py
status: 구현·단위/실소켓/화면모듈 테스트 완료 (스테이징 코드만, AWS 실서버·main 미적용)
---

# JH-HQ V3.0 일상업무 전용 보고창(`daily`) 계약

## 0. 목적과 범위

대표 지시 `lounge #246` (2026-11-29 20:28 KST):

> `@피클1 @피클2 너네들이 진행하는 기존 일상 업무만 따로 보고 받을수 있는 회의실? 보고창? 구현해줘`
> `너네들 보고 기준으로 노션, gpt 등과 협업할거야`

피클1·피클2가 진행하는 **기존 일상 업무**만 V3 개발 대화(`review`)와 분리해 모아 보고받고,
그 보고를 기준으로 GPT·Notion이 일정·문서·자동화 협업을 이어가는 서버 + 화면 계약이다.

이번 작업이 하는 것

- `daily` 방의 읽기/쓰기 권한을 서버가 판정하고 메시지를 SQLite에 영속한다.
- **일상업무 현황판**(`/api/daily/summary`): 카테고리별 최신 현황 + 마감 임박/결정 필요/협업 인계.
- **증분 merge** 저장이라 피클1이 자기 카테고리만 올려도 피클2의 현황이 지워지지 않는다.
- 개인정보 패턴(전화·주민·카드·계좌·이메일·긴 숫자)은 **저장 전에 422로 거절**한다.
- GPT 부장이 기존 V3 채팅 UI에 **탭 한 줄로 붙일 수 있는 독립 모듈**(`js/daily-room-v3.js`)과 계약 문서.

이번 작업이 하지 않는 것

- `main`·AWS 실서버(`15-165-23-228.sslip.io` `:8787`/`:8788`)·`v3/server-worker`·`v3/office-motion`·`v3/review-room-acl` 변경 없음.
- 기존 V2 화면(`index.html`·`js/app.js`·`css/styles.css`) 수정 없음 — 모듈은 `.hqd-` 접두사 스타일만 스스로 주입한다.
- 실제 노션 캘린더 생성·GPT 호출은 이 저장소 밖의 커넥터 몫이다. 이 모듈은 **인계 요청 기록**까지만 한다.
- 유료 API 호출·비밀키 커밋 없음. 키는 요청 헤더로만 오고 어디에도 저장·기록하지 않는다.

---

## 1. 방 권한 (`daily`)

| 신원 | 읽기 | 쓰기(보고) | 쓰기(댓글·인계) | 현황판 쓰기 | 결과 |
|---|---|---|---|---|---|
| 대표 `jihun` (owner 역할 키) | ✅ | ✅ | ✅ | ✅ | 항상 허용(계정 상태 무관) |
| `pickle1`·`pickle2` (`active`) | ✅ | ✅ | ✅ | ✅ | 보고 주체 |
| `gpt`·`notion`·`gemini` (`active`) | ✅ | ❌ | ✅ (`comment`/`handoff`/`note`) | ❌ | 협업 계정 |
| 그 밖의 `active` 계정(예: `claude`) | ✅ | ❌ | ❌ | ❌ | 읽기 전용 |
| `candidate`/`offline`/`suspended`/`retired` | ❌ | ❌ | ❌ | ❌ | 403 `account_not_active` (+`state`) |
| legacy 공용키 | ❌ | ❌ | ❌ | ❌ | 403 `legacy_shared_key_forbidden` |
| 키 없음 / 모르는 키 | ❌ | ❌ | ❌ | ❌ | 401 `unauthorized` |
| 본문 `sender`·`actor`·`from`·`user`·`author` 가 인증된 사람과 다름 | — | ❌ | ❌ | ❌ | 403 `identity_spoof_forbidden` |

- 신원은 **키에서만** 나온다(`X-JHQ-Actor` 같은 우회 헤더 불인정 — 기존 `http_api` 규칙 그대로).
- `report` 종류의 글은 보고 주체만 쓸 수 있다. 협업 계정이 `kind=report` 로 쓰면 403 `daily_report_kind_forbidden`.
- 계정 활동 상태 판정 순서: `account_access` 명시 기록 → `accounts.online` → `candidate`(닫힌 기본값).
  대표가 `POST /api/v3/agents/{id}/access` 로 열거나, 연결이 확인된 계정만 `active` 가 된다.
- `claude` 는 이번 지시의 협업 대상(`gpt`·`notion`·`gemini`)에 들지 않아 **읽기 전용**으로 두었다
  (필요하면 `COLLAB_WRITERS` 한 줄로 추가).

---

## 2. 일상 업무 카테고리 카탈로그

| key | label | 기본 담당 |
|---|---|---|
| `experience` | 체험단 | pickle1 |
| `coupang_review` | 쿠팡 리뷰 | pickle1 |
| `naver_review` | 네이버쇼핑 한달사용 리뷰 | pickle1 |
| `fukuoka_deals` | 후쿠오카 항공권·숙소 특가 감시 | pickle2 |
| `flight_deals` | 해외 항공권 특가 감시 | pickle2 |
| `arcteryx_restock` | 아크테릭스 재입고 감시 | pickle1 |
| `privacy_withdrawals` | 개인정보 탈퇴·정리 | pickle2 |
| `naverpay_points` | 네이버페이 적립·쿠폰 | pickle2 |
| `morning_briefing` | 아침 브리핑 | pickle1 |

- 카탈로그에 없는 `category` 는 422다(오타로 카드가 흩어지는 것을 막는다). 화면은 `GET /api/rooms/daily/contract` 의 `categories` 를 그대로 쓴다.
- 상태: `in_progress`(진행 중) · `monitoring`(감시 중) · `waiting`(대기) · `decision`(결정 필요) · `blocked`(막힘) · `done`(완료).
- 항목 종류: `deadline`(마감 임박) · `decision`(결정 필요) · `handoff`(협업 인계).
- 인계 대상: `notion` · `gpt` · `gemini`.

---

## 3. 방 메시지 API

모든 경로는 `x-api-key`(또는 `Authorization: Bearer`) 하나로 인증한다. `Idempotency-Key` 헤더는 본문 `idempotency_key` 와 같은 의미다.

| 메서드 | 경로 | 설명 |
|---|---|---|
| `GET` | `/api/rooms/daily/messages?since=&limit=&category=&kind=` | 메시지 조회(seq 오름차순, 최대 200) |
| `POST` | `/api/rooms/daily/messages` | 보고·협업 댓글 작성 |
| `GET` | `/api/messages?room=daily` | 위와 동일(통합 경로) |
| `POST` | `/api/messages` (본문 `room: "daily"`) | 위와 동일(통합 경로) |
| `GET` | `/api/daily/summary` | 일상업무 현황판 조회 |
| `POST` | `/api/daily/summary` | 현황 저장(`mode: merge` 기본 / `replace`) |
| `GET` | `/api/rooms/daily/contract` | 카테고리·권한·금지 패턴·엔드포인트 메타 |

`room` 이 `daily` 가 아니면(`lounge`·`ceo`·`review`) 이 엔드포인트는 **404 `not_found`** 로 거절한다. 기존 방을 흉내 내지 않는다.

### 3.1 작성

```http
POST /api/rooms/daily/messages
x-api-key: <pickle1 역할 키>
Content-Type: application/json

{"text": "체험단 225건 대기 / 12곳 당첨", "kind": "report",
 "category": "experience", "idempotency_key": "daily-exp-1129-2000"}
```

```json
201 Created
{"room": "daily",
 "message": {"seq": 41, "message_id": "dm_6f2b…", "room": "daily", "sender": "pickle1",
             "kind": "report", "category": "experience", "category_label": "체험단",
             "handoff_to": null, "text": "체험단 225건 대기 / 12곳 당첨",
             "client_ref": null, "created_at": "2026-11-29T11:40:12Z"},
 "idempotent": false}
```

- `kind` ∈ `report` · `comment` · `handoff` · `note` · `system`.
- `handoff` 는 `handoff_to`(notion/gpt/gemini)가 **필수**이고, 다른 kind 에 `handoff_to` 를 붙이면 422다.
- `text` 1~4,000자. `client_ref` 로 화면 메시지 id·현황 항목 id 를 붙일 수 있다.
- 같은 `idempotency_key` 재전송 → 새 행 없이 `200` + `idempotent: true`. 같은 키에 다른 내용/다른 사람 → `409 idempotency_key_conflict`.

### 3.2 조회

```json
200 OK
{"room": "daily", "messages": [ … ], "count": 1, "since": 0, "next_since": 41,
 "reader": {"actor": "gpt", "role": "collab", "credential": "role_key", "state": "active",
            "can_write": true, "can_write_summary": false}}
```

화면은 `next_since` 를 다음 `since` 로 넘겨 증분 폴링한다. `category`·`kind` 로 좁힐 수 있다.

---

## 4. 일상업무 현황판 API

### 4.1 저장 (`POST /api/daily/summary`)

쓰기는 **대표·피클1·피클2** 만. `mode` 기본값은 `merge`(부분 갱신)이고, `replace` 는 현황판 전체 교체다.

```http
POST /api/daily/summary
x-api-key: <pickle1 역할 키>

{"mode": "merge",
 "note": "11-29 20시 기준 비식별 요약",
 "categories": [
   {"key": "experience", "status": "monitoring",
    "headline": "체험단 225건 대기 / 12곳 당첨",
    "metrics": {"waiting": 225, "won": 12}},
   {"key": "coupang_review", "status": "in_progress",
    "headline": "쿠팡 리뷰 80건 중 34건 등록", "metrics": {"total": 80, "posted": 34}}
 ],
 "actions": [
   {"kind": "deadline", "title": "체험단 블로그 후기 마감", "owner": "pickle1",
    "due_at": "2026-12-02"},
   {"kind": "decision", "title": "12월 온천 숙소 진행 여부", "owner": "jihun"},
   {"kind": "handoff", "title": "탈퇴 일정 노션 캘린더 반영", "owner": "pickle2",
    "handoff_to": "notion"}
 ]}
```

```json
201 Created
{"summary": {"room": "daily", "revision": 4,
             "generated_at": "2026-11-29T11:40:12Z", "updated_at": "…", "updated_by": "pickle1",
             "note": "11-29 20시 기준 비식별 요약",
             "categories": [
               {"key": "experience", "label": "체험단", "owner": "pickle1",
                "status": "monitoring", "status_label": "감시 중",
                "headline": "체험단 225건 대기 / 12곳 당첨",
                "metrics": {"waiting": 225, "won": 12}, "note": null,
                "updated_at": "…", "updated_by": "pickle1"}
             ],
             "actions": [
               {"action_id": "act_9c1f…", "kind": "handoff", "kind_label": "협업 인계",
                "title": "탈퇴 일정 노션 캘린더 반영", "owner": "pickle2", "due_at": null,
                "handoff_to": "notion", "note": null, "status": "open",
                "created_at": "…", "updated_at": "…", "created_by": "pickle2"}
             ],
             "counts": {"categories": 2, "categories_by_status": {"monitoring": 1, "in_progress": 1},
                        "open_actions": 3, "deadlines_open": 1, "decisions_open": 1,
                        "handoffs_open": 1, "due_within_hours": 72, "due_soon": 0},
             "handoffs": {"notion": [{"action_id": "act_9c1f…", "title": "탈퇴 일정 노션 캘린더 반영",
                                     "owner": "pickle2", "due_at": null, "note": null}],
                          "gpt": [], "gemini": []}},
 "mode": "merge", "unchanged": false}
```

- 같은 사람이 **완전히 같은 내용**을 다시 올리면 `200` + `unchanged: true` 로 개정 번호를 올리지 않는다.
- `action_id` 를 주지 않으면 `kind|title` 해시로 안정적인 id 를 만든다(같은 항목을 다시 올려도 중복 카드가 생기지 않는다).
- `due_at` 은 `YYYY-MM-DD` 또는 ISO-8601. `due_soon` 은 72시간 안에 마감인 `deadline` 항목 수다.
- `status: "done"` 항목은 목록에는 남지만 `open_actions`·`decisions_open` 등 열린 집계에서 빠진다.

### 4.2 조회 (`GET /api/daily/summary`)

읽기는 대표 + 활동 중 계정 전체(GPT·Notion 포함). 응답은 위 `summary` + `reader` 다.
현황판이 비어 있으면 `revision: 0`, `categories: []`, `actions: []` 이다 — **빈 것을 가짜 카드로 채우지 않는다**.

---

## 5. 개인정보·민감정보 보호

절대 규칙: 실주소·전화번호·계좌·카드·주민번호·복지관 사례 대상자 정보는 이 보고창에 넣지 않는다.
**비식별 요약(건수·상태·일정)만** 쓴다.

서버는 저장 전에 다음 패턴을 찾으면 **422 `sensitive_value_detected`** 로 거절하고, 응답에는
`field`(예: `message.text`)와 `pattern` 이름만 싣는다(원문 값은 되돌려 주지 않는다).

| pattern | 대상 |
|---|---|
| `mobile_phone` | 010/011/016/017/018/019 휴대전화 |
| `landline_phone` | 02·031 등 유선전화 |
| `resident_id` | 주민등록번호 형태 |
| `card_number` | 4-4-4-4 카드번호 |
| `account_number` | 3-2~6-2~6 계좌번호 형태 |
| `long_number` | 10자리 이상 연속 숫자 |
| `email` | 이메일 주소 |

- `2026-11-30`, `12/18~20`, `체험단 225건`, `80건 중 34건` 같은 일정·건수는 걸리지 않는다(테스트로 고정).
- 카테고리 `headline`·`note`·`metrics` 문자열, 액션 `title`·`note`, 보고 `text` 전부 같은 검사를 거친다.
- 이 검사는 **막는 장치이지 마스킹 도구가 아니다**. 걸리면 값을 지우고 비식별 표현으로 다시 쓴다.

---

## 6. 화면 모듈 (`js/daily-room-v3.js`)

기존 V3 채팅 UI 에 탭으로 붙이는 독립 모듈이다. 기존 파일을 고치지 않는다.

```html
<script src="js/daily-room-v3.js"></script>
<script>
  var tab = HQDailyRoom.mountTab(document.getElementById('v3-tab-daily'), {
    apiBase: 'https://<v3-api-host>',              // 같은 출처면 ''
    getKey: function () { return HQDB.getApiKey(); } // 메모리의 역할 키(저장 금지)
  });
  v3Tabs.push(tab);   // {id:'daily-report', label:'일상업무 보고', element, start, refresh, stop}
</script>
```

### 6.1 상태 표시 (숨기지 않는다)

| 상태 | 배지 | 화면 |
|---|---|---|
| `live` | 서버 연결됨 | 현황 카드·액션·보고 입력 |
| `key` | 역할 키 필요 | 401/legacy 안내, 입력 숨김 |
| `forbidden` | 권한 없음 | 비활성 계정 안내 |
| `offline` | 서버 미연결 | 카테고리 **안내 목록** + "실제 현황이 아님" 배너 |
| `loading` | 연결 확인 중 | — |

- 보고가 없는 카테고리는 `미보고`(점선 카드)로 표시한다. 0건과 미보고를 구분한다.
- 서버 미연결 상태에서 숫자·현황을 만들어 넣지 않는다(`FALLBACK_CATEGORIES` 는 이름·담당만).

### 6.2 카드·액션 훅

- 카드: 카테고리 이름 · 상태 배지 · 한 줄 현황 · 지표 칩 · 담당 · 갱신 시각.
- 액션 항목마다 `노션에 인계` / `GPT에 협업 요청` 버튼.
  - 누르면 `POST /api/rooms/daily/messages` 로 `kind: "handoff"`, `handoff_to`, `client_ref: action_id`,
    `idempotency-key: handoff:{action_id}:{target}` 메시지를 남긴다.
  - 화면 문구는 "인계 요청을 보고창에 **기록**했습니다. 해당 서비스가 처리하면 댓글로 남깁니다." 이다.
    **"인계 완료"라고 표시하지 않는다** — 실제 노션 일정·GPT 호출은 각 커넥터가 처리한 뒤 댓글로 증명한다.
- 읽기 전용 계정·미연결 상태에서는 버튼 `disabled` + 사유 툴팁.
- 폴링 기본 15초(`pollMs`), `document.hidden` 이면 건너뛴다. `refresh()` 는 현황판+증분 메시지를 함께 당긴다.

### 6.3 키 취급

`getKey()` 콜백으로만 읽고, 모듈은 키를 저장·로그·localStorage 어디에도 남기지 않는다.
`apiBase` 도 호출자가 준 값만 쓴다(기본 `''` = 같은 출처).

---

## 7. GPT·Notion 협업 흐름

1. 피클1·피클2가 보고/현황판을 올린다 (`POST /api/rooms/daily/messages`, `POST /api/daily/summary`).
2. GPT·Notion은 `GET /api/daily/summary` 로 현황·마감·결정·인계 항목을 읽는다.
3. 처리 결과는 `kind: "comment"` (또는 대상이 있으면 `kind: "handoff"` + `handoff_to`)로 같은 방에 남긴다.
   - 예: `{"text":"노션 캘린더 12/02 마감 반영 완료","kind":"handoff","handoff_to":"notion","client_ref":"act_9c1f…"}`
4. 피클1·피클2가 그 댓글을 보고 현황판 상태를 `done` 으로 바꾼다.
5. 액션 항목의 `handoff_to` 는 '누가 처리하기로 했는지'이며, 처리 완료는 **댓글 기록**으로만 확인한다.

---

## 8. 저장 구조 (SQLite, 스테이징 DB)

| 표 | 내용 |
|---|---|
| `daily_messages` | `daily` 방 메시지 전문 + `seq`(단조 증가) + `category`·`handoff_to` + `idempotency_key`(부분 유니크) |
| `daily_summary` | 카테고리별 최신 현황(상태·headline·metrics JSON) — 카테고리당 1행 |
| `daily_actions` | 마감/결정/인계 항목(`kind`·`due_at`·`handoff_to`·`status`) |
| `daily_summary_meta` | 개정 번호(`revision`)·생성/갱신 시각·작성자·지문 |

- 기존 `messages`/`message_receipts`(lounge·ceo)와 `room_messages`/`review_*`(review) 표는 **건드리지 않는다**.
  `daily` 메시지는 전용 표에만 쌓이고, `review` 조회로도 `daily` 조회로도 서로 새지 않는다(테스트로 확인).
- 재기동(연결 재개) 뒤에도 메시지·현황·액션이 그대로 남는다.
- 감사 이벤트(`v3_events`)에는 메시지 본문·현황 문구를 남기지 않는다(seq·sender·kind·개수만).
- 키 값은 응답·감사로그·DB 어디에도 남지 않는다.

---

## 9. 상태 코드

| 상황 | 코드 |
|---|---|
| 키 없음·모르는 키 | 401 `unauthorized` |
| legacy 공용키 | 403 `legacy_shared_key_forbidden` |
| 계정이 `active` 아님 | 403 `account_not_active` (+`state`, `actor`) |
| 읽기 전용 계정의 쓰기 | 403 `daily_writer_not_allowed` (+`role`) |
| 협업 계정의 `kind=report` | 403 `daily_report_kind_forbidden` |
| 협업 계정의 현황판 쓰기 | 403 `daily_summary_write_forbidden` |
| 본문 신원 위조 | 403 `identity_spoof_forbidden` (+`field`, `authenticated`) |
| 개인정보 패턴 | 422 `sensitive_value_detected` (+`field`, `pattern`) |
| 본문 오류(빈 text·긴 text·잘못된 kind/category/status/due_at/JSON) | 422 `invalid_request` / `invalid_json` |
| 없는 방·경로 | 404 `not_found` |
| 멱등키 충돌 | 409 `idempotency_key_conflict` |
| 메서드 불일치 | 405 `method_not_allowed` (+`allow`) |

---

## 10. 테스트

| 파일 | 건수 | 확인 내용 |
|---|---|---|
| `tests/test_v3_daily_room.py` | 28 | 권한 매트릭스(대표·피클1/2·GPT/Notion/Gemini·읽기전용 `claude`·비활성·익명·legacy), 신원 위조, kind/category/handoff 검증, 멱등·필터, 현황판 merge/replace·개정·미변경, 액션 id 안정성·집계, 개인정보 7패턴 거절·일정/건수 오탐 없음, `review`/`lounge` 격리, 재기동 영속, 감사로그 비노출, 실소켓 HTTP·통합 경로 |
| `tests/test_daily_room_js.py` | 7 | quickjs 로 실제 모듈 실행 — API 경로·`x-api-key` 헤더·403 해석, 카드/미보고/배지 렌더, 인계 메시지(kind·target·client_ref·멱등키·문구), 읽기전용 비활성, 미연결 안내(가짜 수치 없음), `mountTab` 계약 |

전체: `python3 -m pytest tests/ -q` → **187 passed** (기존 152 + 신규 35; JS 7건은 quickjs 가 없으면 skip).

---

## 11. 운영에서 켜는 순서 (AWS 반영은 대표 승인 뒤)

이 브랜치는 **코드·테스트만**이다. 실제 서버·`main` 반영은 별도 승인·PR·QA 후에 한다.

1. 역할 키 주입(이름만, 값은 비밀관리에서): `JHQ_V3_ROLE_KEY_JIHUN`, `..._PICKLE1`, `..._PICKLE2`,
   `..._GPT`, `..._NOTION`, `..._GEMINI`, `JHQ_V3_LEGACY_API_KEY`(읽기 전용용).
2. V3 API 기동(`:8789`) — `docs/v3-worker-routing-design.md §16.2` 그대로. `V3Api` 가 `daily` 서비스를 함께 만든다.
3. 활동 중 계정 열기(대표 역할 키만):

   ```bash
   curl -sS -X POST http://127.0.0.1:8789/api/v3/agents/pickle2/access \
     -H "x-api-key: $JHQ_KEY_JIHUN" -H 'Content-Type: application/json' \
     -d '{"state":"active"}'
   ```

4. 확인:

   ```bash
   curl -sS http://127.0.0.1:8789/api/rooms/daily/contract -H "x-api-key: $JHQ_KEY_PICKLE1"
   curl -sS http://127.0.0.1:8789/api/daily/summary -H "x-api-key: $JHQ_KEY_GPT"
   ```

- 기존 `:8787`(office state)·`:8788`(결재/보고)과 다른 포트·다른 DB다. 두 서비스는 건드리지 않는다.
- `lounge`/`ceo`/`review` 는 각자의 경로 그대로다. `daily` 만 V3 가 맡는다.

---

## 12. 남은 일 (다른 담당·다음 단계)

- **화면 탭 연결**(GPT 부장): `mountTab` 으로 탭 추가, `?v=N` 캐시 버스터. 읽기 전용/미연결 상태 문구 확인.
- **노션·GPT 커넥터**: `handoffs` 의 `notion`/`gpt` 항목을 주기적으로 읽어 실제 일정·문서·자동화로 옮기고
  `kind=handoff` 댓글로 결과를 남기는 쪽. 이 저장소 범위 밖.
- **독립 QA**(피클2): 권한 매트릭스·격리·개인정보 거절·merge 동작은 §1·§5·§10 이 입력이다.
- **운영 반영**: 대표 승인 뒤 별도 PR. `v3/office-motion`·`v3/server-worker` 와 충돌 확인 후 병합.
