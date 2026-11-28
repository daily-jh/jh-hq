# PICKLE CORP. HQ — AI 비서실

![PICKLE CORP. HQ 데스크톱 미리보기](docs/preview-desktop.png)

**한 층짜리 대기업 본사 오피스**를 무대로 한 합동 AI 비서실 웹 프로토타입입니다.
김지훈 대표와 피클 1·2, Claude·GPT가 한 평면도 안에서 각자의 파티션 책상·회의실·라운지를
오가며 상태·채팅·업무를 공유합니다. 캐릭터는 인라인 SVG로 그린 ㅍ 모양 마스코트입니다.

- 빌드 도구 없음 — 순수 HTML / CSS / JS (GitHub Pages 에 디렉터리째 올리면 바로 동작)
- 저장소 없이 열자마자 시연되는 **로컬 데모 모드**
- **AWS 비서실 서버(`/api/*`) 직접 연동** — `office_api` 모드 (2초 폴링, x-api-key)
- 비교용 **Supabase / Firebase RTDB** 어댑터 유지
- 외부 AI 연동용 **`openapi.json`** — AWS 서버 실경로 기준(ChatGPT Custom GPT Actions · Claude tool use)

![회의 소집](docs/preview-meeting.png)

---

## 1. 파일 구조

```
pickle-hq/
├── index.html          # 화면 마크업 (헤더 · 명부 · 한 층 평면도 · 채팅/보드 · 설정 모달)
├── css/
│   └── styles.css      # 다크 오피스 테마, 구역/가구/워크스테이션/캐릭터/보드/모달
├── js/
│   ├── db.js           # 저장소 어댑터 (LocalStorage · AWS 비서실 서버 · Supabase · Firebase)
│   └── app.js          # 상태·렌더링·상호작용 (좌석 이동, 회의 소집, 멘션, 보드, 데모)
├── docs/               # 미리보기 이미지 (데스크톱 · 회의 · 보드 · 설정 모달 · 모바일)
├── openapi.json        # AWS 비서실 서버 API 명세 (x-api-key)
└── README.md
```

## 2. 바로 실행

```bash
cd pickle-hq
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

`index.html` 을 파일로 직접 열어도 동작하지만, AWS 서버·Firebase CORS 확인은
로컬 서버(또는 실제 배포 주소)에서 하는 편이 안전합니다.

### GitHub Pages 배포 (아직 저장소는 만들지 않았습니다)

1. `daily-jh` 계정에 새 저장소(예: `pickle-hq`)를 만들고 이 폴더를 그대로 푸시
2. Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`
3. `https://daily-jh.github.io/pickle-hq/` 로 접속 → 연결 배지를 눌러 AWS 서버 정보 입력

> 저장소 생성·푸시는 지훈 님 확인 후 진행하기로 되어 있어 이번 작업에서도 하지 않았습니다.
> 페이지에는 `noindex` 를 걸어 두어 검색 노출을 막았습니다.

## 3. 한 층 오피스 (화면)

모든 구역이 **하나의 바닥(floor)** 위에서 복도로 연결됩니다.

| 구역 | id | 인테리어 |
| --- | --- | --- |
| 대표이사 임원실 | `ceo` | 유리 파티션, L자 임원 데스크 · 듀얼 모니터 · 임원 의자, 응접 소파 + 원형 테이블, 관엽식물, 월 아트 |
| 대회의실 | `strategy` | 유리 파티션, 대형 타원 회의 테이블 + 의자 6석, 프레젠테이션 스크린, 화이트보드, 회의용 노트북·컵 |
| AI 오퍼레이션 존 | `ops` / `rnd` | 파티션 워크스테이션 **4석**(피클1·피클2·Claude·GPT 전용석). 각 좌석마다 파티션 패널 · 듀얼 모니터 · 데스크 · 스탠드 조명 · 서류함 · 의자 · 이름표 |
| 휴식공간 · 카페 | `lounge` | 소파, 원형 커피 테이블, 에스프레소 머신이 놓인 바 카운터 + 스툴 2개, 대형 관엽식물, 시티뷰 창 |

- `rnd`(리서치·개발) 구역은 별도 방이 아니라 **AI 오퍼레이션 존의 라벨**로 합쳐졌습니다(같은 워크스테이션).
- 구역 머리글의 숫자는 현재 그 구역에 있는 인원수입니다.

### 캐릭터

| 멤버 | 캐릭터 |
| --- | --- |
| 김지훈 (`jihun`) | 다크 네이비 정장 + 골드 넥타이의 귀여운 SD 대표님 |
| 피클 1 (`pickle1`) | 민트/에메랄드 `ㅍ` 몸체, 반짝이는 눈, 헤드셋 + 넥타이 |
| 피클 2 (`pickle2`) | 스카이블루 `ㅍ` 몸체, 동그란 안경 + 서류 뭉치 |
| Claude (`claude`) | 테라코타/코랄 톤 AI 동료, 둥근 안경 + 노트북 |
| GPT (`gpt`) | 틸/민트 톤 AI 동료, 헤드셋 + `</>` 코드 포인트 |

캐릭터 아래에 이름표, 위에 상태 말풍선(💻 업무 중 / 🗣️ 회의 중 / ☕ 휴식 중 / ✨ 온라인 / 🚶 자리 비움)이 붙습니다.
이니셜 원형·사각 배지는 쓰지 않습니다(명부 카드·채팅 아바타도 같은 캐릭터).

### 좌석 · 움직임

| 상태 | 좌석 |
| --- | --- |
| `online` · `busy` · `waiting` · `offline` | 자기 파티션 책상 (대표는 임원 데스크) |
| `meeting` | 대회의실 테이블 좌석(최대 6석) |
| `idle` · `away` | 라운지 소파 / 바 스툴 / 관엽식물 옆 |

- 좌석은 층 좌표(%) 슬롯(`SEATS`)으로 정의되고, 이동은 `left/top` CSS 트랜지션 + 걷는 모션으로 이어집니다.
- 자기 책상에 앉아 업무 중이면 모니터 화면이 은은하게 깜빡이고, 비어 있으면 불이 꺼집니다.
- 헤더의 **데모 시나리오**(로컬 모드 전용)는 회의 소집 → 발표 → 복귀까지 자동 재생합니다.

### 회의 소집 / 종료

`🗣️ 회의 소집` 버튼을 누르면 전원이 **회의 중** 상태로 대회의실 좌석에 순차 착석합니다
(버튼이 `🛑 회의 종료`로 바뀝니다). 다시 누르면 각자 원래 구역(대표=임원실, 나머지=오피션 존)으로
돌아가 `업무 중`이 됩니다. AWS 모드에서는 이 변화가 `PATCH /api/agents/{id}` 로 서버에도 기록됩니다.

## 4. 데이터 모델

전체 상태를 문서 하나로 다룹니다(프로토타입 단순화). AWS 모드에서는 서버 응답을 같은 모양으로 변환해 씁니다.

```jsonc
{
  "v": 1,
  "rev": 12,
  "updatedAt": "2026-11-28T08:45:00.000Z",
  "members": [
    { "id": "pickle1", "name": "피클 1", "role": "수석비서", "handle": "@kimjihun13",
      "initials": "P1", "color": "mint", "room": "ops", "status": "busy",
      "task": "아침 브리핑 초안 작성 중", "updatedAt": "..." }
  ],
  "messages": [
    { "id": "msg_1", "authorId": "pickle1", "text": "@전체 공유드립니다", "at": "..." }
  ],
  "tasks": [
    { "id": "task_1", "title": "주간 보고서 취합", "status": "doing",
      "assigneeId": "pickle2", "createdAt": "...", "updatedAt": "..." }
  ],
  "activity": [
    { "id": "act_1", "kind": "move", "text": "피클 1님이 대회의실로 이동했습니다", "at": "..." }
  ]
}
```

구역 id: `ceo` · `strategy` · `ops` · `rnd` · `lounge`
상태: `online` · `busy` · `meeting` · `idle` · `waiting` · `away` · `offline`
업무 상태: `todo` · `doing` · `done`

**병합 규칙** — 여러 탭/기기가 동시에 쓸 때 데이터를 잃지 않도록
`members` · `messages` · `tasks` · `activity` 는 `id` 기준 합집합으로 병합하고,
같은 id 는 `updatedAt`(또는 `at`)이 더 최신인 쪽을 남깁니다.
AWS 모드에서는 서버가 원본이므로 화면에서 서버로 되쓰지 않고(에코 방지), 원격 변경만 활동 기록에 남깁니다.

## 5. 저장소 연결

헤더의 연결 배지를 누르면 설정 모달이 열립니다. 입력값은 이 브라우저의
`localStorage`(`pickle-hq:config:v1`)에만 저장되며 페이지 소스·서버로 나가지 않습니다.

### 5-1. AWS 서버 API (`office_api`) — 기본

1. 설정 모달 → **AWS 서버 API**
2. Base URL — `https://15-165-23-228.sslip.io` (표준 443)
3. **x-api-key** — 서버에서 발급한 키 (입력란은 `password` 타입, 화면·소스에 남기지 않음)
4. 폴링 주기(기본 2000ms) → **연결 테스트** → **저장 후 적용**

연결 테스트는 `GET /api/state` 로 응답을 확인하고 `에이전트 5 · 메시지 12 · 업무 3`처럼 요약을 보여 줍니다.
상태 배지는 `AWS 비서실 서버`로 바뀌고, 실패하면 401/403/404/CORS 를 구분해 안내합니다.

**해시 부트스트랩** — 아래처럼 접속하면 설정을 읽어 저장한 뒤 주소창 해시를 즉시 지웁니다
(`history.replaceState`). 링크에 키가 남지 않습니다.

```
https://daily-jh.github.io/pickle-hq/#api_url=https://15-165-23-228.sslip.io&api_key=발급키
```

**엔드포인트와 화면 동작**

| 서버 | 화면 동작 |
| --- | --- |
| `GET /api/state` → `{ agents, messages, tasks }` | 2초마다 폴링해 명부·평면도·채팅·보드 전체 갱신 (실패 시 `GET /api/messages?since=`로 폴백) |
| `POST /api/messages` `{ sender, text, room, mentions }` | 채팅 전송 1건당 1회 (중복 전송 방지) |
| `PATCH /api/agents/{id}` `{ room, status, task_summary }` | 구역·상태·업무 한 줄 변경 (바뀐 필드만) |
| `POST /api/tasks` `{ title, assignee, status, priority }` | 업무 추가 |
| `PATCH /api/tasks/{id}` `{ status }` | 업무 단계 이동(할 일/진행 중/완료) |

**변환 레이어** — 화면 값과 서버 값을 양방향으로 맞춥니다.

| 화면 | 서버 | 예 |
| --- | --- | --- |
| `members[].task` | `agents[].task_summary` | — |
| `messages[].authorId` | `messages[].sender` | `피클 1` → `pickle1` |
| `tasks[].assigneeId` | `tasks[].assignee` | `claude` |
| `room` | `room` | `전략회의실` ↔ `strategy`, `AI 비서실` ↔ `ops` |
| `status` | `status` | `업무 중` ↔ `busy`, `회의 중` ↔ `meeting` |
| `task.status` | `tasks[].status` | `진행 중` ↔ `doing`, `완료` ↔ `done` |

서버가 처음 준 표기를 기억해 **같은 어휘로 되돌려 보냅니다**(한국어 서버면 `status: "회의 중"`).
아직 보지 못한 값은 서버가 한국어 어휘를 쓰는 경우 같은 언어의 기본 표기를 사용합니다.

**서버 스펙에 없는 조작** — 멤버 추가/삭제, 업무 삭제 API가 없으므로 화면에서 시도하면 안내 토스트만 띄우고
서버로는 보내지 않습니다.

### 5-2. CORS

정적 페이지에서 서버를 직접 호출하므로 서버가 아래를 허용해야 합니다.

```
Access-Control-Allow-Origin: https://daily-jh.github.io   (또는 테스트 중엔 *)
Access-Control-Allow-Headers: x-api-key, content-type
Access-Control-Allow-Methods: GET, POST, PATCH, OPTIONS
```

HTTPS 페이지에서는 HTTPS 서버만 호출할 수 있습니다(`https://15-165-23-228.sslip.io` 는 443 표준 포트).
Tailscale 등 사설 주소로 접속할 때는 브라우저가 사설 DNS를 못 풀 수 있으니, 같은 네트워크이거나
공인 주소를 쓰는 편이 안전합니다.

### 5-3. Supabase / Firebase (비교용, 그대로 사용 가능)

- **Supabase**: `hq_state` 테이블 하나에 문서를 upsert(1.5초 폴링). RLS 정책 필요.
- **Firebase RTDB**: `hq.json` PUT/GET + `text/event-stream` 구독(막히면 2초 폴링 폴백).

두 방식 모두 문서 전체를 저장하는 프로토타입 방식이라, 동시 편집이 많아지면 레코드 단위 테이블로 나누는 편이 좋습니다.

> ⚠️ **보안** — 정적 페이지에 키를 넣는 구조는 페이지를 연 사람이면 누구나 읽고 쓸 수 있습니다.
> AWS 서버는 `x-api-key` + 서버 측 권한으로 막고, Supabase/Firebase 는 RLS·보안 규칙으로 쓰기 범위를 좁히세요.
> 이 저장소에는 지훈 님의 실제 일정·연락처·계정 정보를 넣지 않았습니다(전부 예시 데이터).

## 6. 외부 AI(Claude · GPT) 연동

`openapi.json` 은 **AWS 비서실 서버 실경로**(`/api/state`, `/api/messages`, `/api/agents/{id}`, `/api/tasks`,
`/api/tasks/{id}`) 기준 명세입니다. 서버가 이미 있으므로 게이트웨이 없이 바로 붙일 수 있습니다.

- **ChatGPT Custom GPT**: Actions 에 `openapi.json` 을 붙이고 인증을 API Key(Header `x-api-key`)로 설정.
  `getHqState` · `postMessage` · `updateAgent` · `createTask` · `updateTask` 다섯 개면 충분합니다.
- **Claude**: 같은 `operationId` 를 tool 이름으로, 입력 스키마는 `components.schemas` 를 그대로 사용.

## 7. 검증 결과 (2026-11-28, headless Chromium)

**로컬 모드 · 새 디자인 — 39/39 통과**

| 항목 | 결과 |
| --- | --- |
| 콘솔 에러 / 페이지 예외 | 0건 |
| 초기 렌더 | 멤버 5 · 캐릭터 5(인라인 SVG) · 구역 4 · 워크스테이션 4 · 구역 인원 `1/0/0/4` |
| 좌석 배치 | 5명 모두 자기 책상(`desk`), 모니터 불빛 4석 점등 |
| 채팅 | 전송·발신자 전환·멘션 하이라이트·대표 메시지 우측 정렬 |
| 상태 변경 | `회의 중` → 회의실 좌석(인원 1) → `업무 중` → 자기 책상 복귀 |
| 업무 보드 | 레인 3개, 업무 추가, 단계 이동 |
| 회의 소집 | 5/5 회의실 좌석 → 버튼 `회의 종료` → 5/5 책상 복귀 |
| 데모 시나리오 | 회의 소집→발표→복귀 자동 재생, 종료 토스트 |
| 새로고침 · 다중 탭 | 상태 유지, BroadcastChannel 즉시 동기화 |
| 반응형 | 1680 / 1440 / 1024 / 390px 가로 스크롤 0, 모바일 캐릭터 5명 |

**AWS 서버 어댑터 (fetch 목킹) — 42/42 통과**

| 항목 | 결과 |
| --- | --- |
| `GET /api/state` | 연결 테스트 요약(에이전트/메시지/업무), 2초 폴링 14회 확인 |
| 한국어 필드 매핑 | `room: AI 비서실`, `status: 업무 중`, `sender: 피클 1` → 화면 정상 |
| `POST /api/messages` | `{sender:'pickle1', text, room:'AI 비서실', mentions:['claude']}` + `x-api-key` 헤더 |
| 중복 전송 | 폴링 되감김에도 같은 메시지 POST 1회 |
| `PATCH /api/agents/claude` | `{room:'전략회의실', status:'회의 중'}` → 서버 반영 + 좌석 이동 |
| `PATCH /api/tasks/t1` | `{status:'완료'}` |
| `POST /api/tasks` | `{title, assignee, status}` |
| 서버→화면 | 신규 메시지·상태 변경 반영, 활동 기록 생성 |
| 폴백 | `/api/state` 503 시 `GET /api/messages?since=` 로 메시지 수신 |
| 보안 | 키가 DOM/소스에 없음, localStorage에만 저장, 해시 부트스트랩 후 해시 제거 |
| 새로고침 | 저장된 설정으로 AWS 모드 자동 재연결 |

스크린샷: `docs/preview-desktop.png` · `docs/preview-meeting.png` · `docs/preview-board.png` ·
`docs/preview-db-modal.png` · `docs/preview-mobile.png`
검증 스크립트 원본과 추가 캡처: `work/pickle-hq-preview/` (워크스페이스 전용, 저장소에는 포함하지 않음)

## 8. 다음 단계 후보

1. GitHub 저장소 생성 + Pages 배포 (지훈 님 승인 후)
2. AWS 비서실 서버에 CORS 허용 + 키 권한 분리(읽기/쓰기), 레코드 단위 테이블·감사 로그
3. SSE(`text/event-stream`) 스트림으로 폴링 대체
4. 실제 비서 스케줄(아침 브리핑·체험단·항공권 감시)의 상태를 `agents[].task_summary` 로 자동 기록
5. Claude·GPT 가 `POST /api/messages` 로 회의에 직접 참여하고, 회의 좌석 상태를 스스로 갱신

---

문의·수정: `@kimjihun13` (피클 1) · `@jihun9` (피클 2)
