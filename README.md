# PICKLE CORP. HQ — AI 비서실

> 현재 구조와 운영 기준은 [`docs/SYSTEM-MAP.md`](docs/SYSTEM-MAP.md) 참고. V3~V5 문서는 `docs/archive/`.

![PICKLE CORP. HQ 데스크톱 미리보기](docs/preview-desktop.png)

**3층 사옥(JH-HQ)**을 무대로 한 합동 AI 비서실 웹 프로토타입입니다.
김지훈 대표와 피클 1·2, Claude·GPT·Notion·Gemini가 **층별 배경 위 자기 책상·회의실·라운지**에 앉아
걸어 다니며 상태·채팅·업무를 공유합니다. 캐릭터는 실바니안 패밀리 스타일의 폭신한 플로킹 미니어처 동물 인형(투명 PNG)이고,
사용자가 추가한 멤버는 인라인 SVG ㅍ 마스코트로 폴백합니다.

- 빌드 도구 없음 — 순수 HTML / CSS / JS (GitHub Pages 에 디렉터리째 올리면 바로 동작)
- 저장소 없이 열자마자 시연되는 **로컬 데모 모드**
- **층별 장면 엔진** — `🏢 전체 사옥 · 3F 경영전략 · 2F 기술혁신 · 1F 업무지원` 4개 뷰, 각 층 독립 배경·좌석 좌표,
  KST 18~06시 자동 야경 + ☀️낮/🌙야경 토글, 웨이포인트를 따라 걷고 책상·테이블에 가려 앉습니다
- **9개 탭** — 오피스 맵 · 조직도 · 결재함 · 보고함 · 회의실 · 작업실 · 비서현황 · AI 한도 · 메모 (오른쪽 합동 비서실 채팅은 항상 유지)
- **P7 화면층** — 아침 브리핑 스냅샷 카드(`assets/briefing.json`) · 사옥/층 퀵 핀 + 실제 카운트 빨간 점 ·
  18개 역할 분신 배치와 실시간 상태 칩 · 모바일 홈 화면 추가(PWA) · 발화자별 채팅 색상 (→ `docs/p7-implementation.md`)
- **V4.17 역할 라우팅** — 편제 단일 출처(`assets/org/roster.json`)를 화면·업무 분류·감시가 함께 읽는다. 업무 제목 `[역할id]` 접두 보존 · 보드 역할 배지·역할 필터 · 역할 상세의 **이 역할로 지시** · 응답 머리말 `[#id · 역할id · 계정]` · **오늘 역할별 작업시간 순위**(실측, 기록 없으면 '미집계') (→ `docs/role-routing-v417/` · `docs/v417-b-step-server-setup.md`)
- **AWS 비서실 서버(`/api/*`) 직접 연동** — `office_api` 모드 (5초 폴링 · 탭 숨김 시 일시정지, x-api-key)
- 비교용 **Supabase / Firebase RTDB** 어댑터 유지
- 외부 AI 연동용 **`openapi.json`** — AWS 서버 실경로 기준(ChatGPT Custom GPT Actions · Claude tool use)
- **V3.0 플뤄시 장면(스테이징 `v3/plush-integration`)** — 노션 ZIP 03 후보 중 534개를 WebP로 반영한 빈 층 배경 + 독립 가구 + 캐릭터 프레임 합성.
  `docs/v3-layered-office.md`의 L0~L4 규칙(가구 뒤→착석 캐릭터→가구 앞)으로 그리며, `?office=legacy`로 기존 화면과 비교할 수 있습니다 (→ `docs/v3-plush-integration.md`)

![회의 소집](docs/preview-meeting.png)

---

## 1. 파일 구조

```
jh-hq/
├── index.html          # 화면 마크업 (헤더 · 9개 탭 · 브리핑 배너 · 사옥 장면 · 뷰 9종 · 채팅/보드 · 설정 모달)
├── manifest.webmanifest # PWA(홈 화면에 추가) — standalone · 아이콘 3종
├── css/
│   ├── styles.css      # 다크/라이트 테마, 공통 뷰, 모달, 채팅/보드
│   ├── hq-scene.css    # 사옥 장면(탭·무대·배우·말풍선·가림·층 요약 카드·상세 패널)
│   └── hq-p5p6.css     # P5~P6 조직도·결재함·보고함·자료실·모바일 패널·한도 상태
├── js/
│   ├── hq-team-roles.js # 편제(roster.json) → 18직무·6캐릭터 라우팅·제목 역할 접두·응답 머리말 파싱
│   ├── hq-roster-data-v417.js # roster.json 생성물(tools/build-roster-embed.py) — 손으로 고치지 않는다
│   ├── hq-worklog-v417.js # 역할별 작업시간 원장(JSONL) 파싱·집계 — 측정값만, 미기록은 '미집계'
│   ├── db.js           # 저장소 어댑터 (LocalStorage · AWS 비서실 서버 · Supabase · Firebase)
│   ├── hq-engine.js    # 장면 엔진 (레이아웃·카메라 fit·좌석·가림·상태머신·rAF 이동·diff·낮/야경·대회의실 확대)
│   ├── plush-office-v3.js # V3.0 플뤄시 자산 어댑터 (포즈 매핑·프레임 시퀀스·L2 가구 스트림·모션 모드)
│   ├── org.js          # 조직도 (실제 계정 6 + 대표 / 가상 역할 18 / 연결대기 배지·자동 배정 차단)
│   ├── ledger.js       # 결재함·보고함·자료실 (서버 /api/reports ↔ office/workspace 카탈로그 ↔ 로컬 기록)
│   ├── quota.js        # /api/state.quotas 실측 표시 (실측·오래된 값·미수신·미지원 구분)
│   ├── brief.js        # 브리핑 배너 렌더 + 퀵 핀 실데이터 카운트
│   └── app.js          # 상태·렌더링·상호작용 (회의실, 작업실, 비서현황, AI 한도, 메모)
├── assets/
│   ├── briefing.json   # 아침 브리핑 스냅샷(배지 5 + 실시간 결재 배지)
│   ├── icons/          # PWA 아이콘 192·512·maskable (tools/make-icons.py 로 생성)
│   ├── layouts/        # building·3f·2f·1f.json — 좌석·역할 분신 좌석·퀵 핀·웨이포인트·가림 사각형
│   ├── office/backgrounds/  # 층별 day/night WebP 8장
│   ├── characters/     # 에이전트별 idle·walk·working·rest 스프라이트
│   └── avatars/        # 192×192 원형 아바타 7종
├── docs/               # 문서·미리보기 이미지 (통합 체크리스트 · 연결 진단 · 서버 가이드 · 화면 캡처)
├── server/             # jhq-upgrade-service.py · install-or-update.sh · caddy-jhq.snippet
├── openapi.json        # AWS 비서실 서버 API 명세 (x-api-key)
└── README.md
```

## 2. 바로 실행

```bash
cd pickle-hq
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

사옥 장면은 `assets/layouts/*.json` 을 `fetch` 로 읽으므로 **로컬 서버(또는 배포 주소)에서 열어야 합니다.**
파일로 직접 열면 채팅·보드는 동작하지만 사옥 장면 자리에 안내 문구가 뜹니다.
AWS 서버·Firebase CORS 확인도 로컬 서버에서 하는 편이 안전합니다.

### GitHub Pages

- 저장소 `daily-jh/jh-hq` (public) · 운영 `https://daily-jh.github.io/jh-hq/`
- 배포 소스는 현재 `main` 이며, v2 재구축은 `feat/jh-hq-v2-rebuild` 에서 검증 중입니다.
- 운영 배포(브랜치 병합·Pages 소스 전환)는 대표 승인 대상입니다.
- 페이지에는 `noindex` 를 걸어 두어 검색 노출을 막았습니다.

## 3. 화면 구조

### 3-0. 9개 탭

상단 탭 바(`modebar`)에서 화면을 바꿉니다. 오른쪽 **합동 비서실 채팅**은 어느 탭에서나 그대로 남아
`@피클1` `@피클2` `@클로드` `@GPT` `@전체` 로 바로 지시할 수 있습니다(모바일에서는 화면 하단 + 떠 있는 채팅 버튼).

| 탭 | 내용 |
| --- | --- |
| 🏙️ **오피스 맵** | 사옥·3F·2F·1F 층별 뷰 + 낮/야경, 캐릭터 착석·이동, 층 요약 카드, 활동 기록, 대회의실 확대 |
| 🌳 **조직도** | 실제 계정 6 + 대표, 계정별 가상 역할 18, `실제 계정`·`가상 역할`·`연결대기` 배지, 자동 배정 차단 표시 |
| 🗳️ **결재함** | 결재 대기·검수 대기·처리 이력, 상신 → 독립 QA → 대표 승인/반려/보완, 권한 안내, 자료실 |
| 📮 **보고함** | 일일·주간·진행·완료·장애·검수·개선 제안 분류, 검색·필터, 읽음 상태 |
| 🗣️ **회의실** | 대회의실 포커스 사진 · 참석자 · 회의 안건(진행 중/할 일 업무) · `#strategy` 회의실 메시지 · 회의 소집/종료 |
| 🗂️ **작업실** | 공동 업무 보드 3레인 전체 보기(넓은 칸반), 업무 추가·드래그·단계 이동 |
| 👥 **비서현황** | 7인 상세 카드 — 현재 작업·위치·마지막 업데이트·오늘 메시지, 상태 4버튼으로 직접 변경, 업무 한 줄 저장, 프로필 편집 |
| 📊 **AI 한도** | 멤버별 오늘 메시지 수(비중 막대) · 담당/진행 업무 수 · 가동 상태 요약 |
| 📝 **메모** | 비서실 공유 메모장 — 추가/삭제, `localStorage`(`pickle-hq:memo:v1`)에 저장 |

> 탭 상태는 `localStorage`(`pickle-hq:view:v1`)에 기억되어 새로고침해도 유지됩니다.
> 사옥/층 선택은 화면 상태로만 유지되며 새로고침하면 `🏢 전체 사옥` 뷰로 돌아갑니다.

### 3-1. 사옥 장면 엔진 (P3~P4)

`js/hq-engine.js` 가 층별 배경 위에 캐릭터를 얹고 움직입니다. 상세 기록은
[`docs/p3-p4-layout-engine.md`](docs/p3-p4-layout-engine.md), 캡처는 `docs/p3-p4/`.

- **레이아웃은 JSON** — `assets/layouts/{building,3f,2f,1f}.json` 에 좌석(`groundX/Y`, `anchorX/Y`, `height`,
  `poses`, `occluder`), 웨이포인트 그래프, 사옥 층 밴드·요약 카드 좌표가 들어 있습니다.
- **좌표계는 정규화(0~1) 하나** — 무대는 배경 비율을 유지한 채 contain-fit 하고 배우는 %로 배치하므로
  PC(1536×794)와 모바일(390×844)에서 좌석 앵커가 어긋나지 않습니다(픽셀 오차 dx 0, dy ≤2).
- **가림(occluder)** — 책상·회의 테이블·소파 사각형만큼 배경 원본을 배우 위에 다시 그려 하반신을 덮습니다.
  착석 스프라이트의 책상 조각이 배경 책상 앞 모서리에 겹치도록 앵커를 잡았습니다.
- **상태 머신** — `offline → idle → walk_to_seat → sit_down → working → stand_up → walk_to_meeting → meeting → rest`.
  상태는 실제 데이터(멤버 status·회의 소집·업무)에서만 바뀌고, 9초 랜덤 방문 같은 가짜 움직임은 없습니다.
- **이동** — 웨이포인트 다익스트라 경로를 rAF 로 따라가며 `walk/side-01`(좌우 반전)·`walk/back-01` 을 씁니다.
- **폴링 diff** — `#hqActors` 를 갈아 끼우지 않고 stableId 로 속성만 갱신합니다(순간이동 없음).
- **말풍선** — 클릭해 선택한 1명만. 모바일은 말풍선 대신 하단 상세 패널.
- **낮/야경** — KST 18:00~06:00 자동, `자동 / ☀️ 낮 / 🌙 야경` 토글. 실제 `day.webp` ↔ `night.webp` 를 교차 페이드합니다.

### 캐릭터

| 멤버 | 아바타 |
| --- | --- |
| 김지훈 (`jihun`) | `assets/avatars/jihun.png` — 네이비 정장·넥타이의 리트리버 대표님 |
| 피클 1 (`pickle1`) | `assets/avatars/pickle1.png` — 민트 재킷 + 헤드셋의 하얀 아기 토끼 수석비서 |
| 피클 2 (`pickle2`) | `assets/avatars/pickle2.png` — 스카이블루 니트 + 동그란 안경의 아기 곰 전략비서 |
| Claude (`claude`) | `assets/avatars/claude.png` — 코랄 스웨터에 책을 든 아기 여우 (기술개발) |
| GPT (`gpt`) | `assets/avatars/gpt.png` — 틸 자켓 + 헤드폰의 아기 고양이 (운영총괄) |
| Notion (`notion`) | `assets/avatars/notion.png` — 문서·DB를 든 아기 동물 (업무혁신) |
| Gemini (`gemini`) | `assets/avatars/gemini.png` — 조사 노트를 든 아기 동물 (전략연구) |

캐릭터 아래에 이름표, 위에 상태 말풍선(💻 업무 중 / 🗣️ 회의 중 / ☕ 휴식 중 / ✨ 온라인 / 🚶 자리 비움)이 붙습니다.
이니셜 원형·사각 배지는 쓰지 않습니다(명부 카드·채팅 아바타도 같은 캐릭터).

- 7인 아바타는 `stand-front-01` 정면 컷에서 **얼굴 중심을 같은 비율로 원형 프레이밍**해 216×216 원본을 만들고,
  192×192 PNG(LANCZOS·optimize)로 게시한 것입니다. 모서리 알파 0의 원형 프레임이라 어느 배경에서도 이음새가 없습니다.
  제작 경위와 보완 이력: [`docs/assets-v2-notes.md`](docs/assets-v2-notes.md) §3.
- 표시 크기는 컨테이너별 CSS 높이 규칙(`.ch--img`)으로 맞춥니다. 장면 엔진은 좌석 `height` 값에 맞춰 함께 줄입니다.
- 위 7명 밖의 사용자 추가 멤버는 기존 인라인 SVG 캐릭터로 그려집니다.

### 좌석 · 움직임

| 상태 | 앉는 자리 (층별 레이아웃 JSON) |
| --- | --- |
| `online` · `busy` · `waiting` · `offline` | 자기 책상(대표는 임원 데스크) — `assets/layouts/3f.json` 의 `seats` |
| `meeting` | 대회의실 테이블 좌석(최대 6석) |
| `idle` · `away` | 라운지 소파 · 암체어 · 바 스툴(2F/1F 레이아웃 포함) |

- 좌석은 층별 `assets/layouts/{building,3f,2f,1f}.json` 의 정규화 좌표(`groundX/Y`, `anchorX/Y`, `height`)와
  웨이포인트·가림 사각형으로 정의됩니다. 하드코딩된 `SEATS`/`SEATS_3D` 배열은 더 이상 쓰지 않습니다.
- 이동은 웨이포인트 다익스트라 경로를 rAF 로 따라가고, 상태 머신이 착석·기립 스프라이트를 고릅니다.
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

`messages[].room` 은 메시지를 남긴 구역(`ceo` · `strategy` · `ops` · `lounge`)으로, 회의실 탭의
`#strategy` 목록은 이 값과 본문에 `회의`·`안건` 이 들어간 메시지를 모아 보여 줍니다.

**병합 규칙** — 여러 탭/기기가 동시에 쓸 때 데이터를 잃지 않도록
`members` · `messages` · `tasks` · `activity` 는 `id` 기준 합집합으로 병합하고,
같은 id 는 `updatedAt`(또는 `at`)이 더 최신인 쪽을 남깁니다.
AWS 모드에서는 서버가 원본이므로 화면에서 서버로 되쓰지 않고(에코 방지), 원격 변경만 활동 기록에 남깁니다.

**활동 기록(AWS 모드)** — 서버에는 `activity` 배열이 없으므로,
① 연결 직후 서버 스냅샷(최근 메시지·업무·에이전트 상태)으로 기록을 **채우고**,
② 이후 폴링에서 새 메시지·상태 변경·업무 이동이 발견될 때마다 한 줄씩 덧붙입니다.
그래서 AWS 모드에서도 '활동 기록' 피드가 비어 있지 않습니다.

## 5. 저장소 연결

헤더의 연결 배지를 누르면 설정 모달이 열립니다. 입력값은 이 브라우저의
`localStorage`(`pickle-hq:config:v1`)에만 저장되며 페이지 소스·서버로 나가지 않습니다.

### 5-1. AWS 서버 API (`office_api`) — 기본

1. 설정 모달 → **AWS 서버 API**
2. Base URL — `https://15-165-23-228.sslip.io` (표준 443)
3. **x-api-key** — 서버에서 발급한 키 (입력란은 `password` 타입 + 👁 보기 토글, 화면·소스에 남기지 않음)
4. 폴링 주기(기본 5000ms) → **연결 테스트** → **저장 후 적용**

**폴링 예절** — 5초 간격으로 `GET /api/state` 를 부르고, `document.hidden`(탭이 가려진 상태)이면 폴링을
멈춥니다. 탭으로 돌아오면 즉시 한 번 다시 조회하고 5초 주기를 재시작합니다.

연결 테스트는 `GET /api/state` 로 응답을 확인하고 `에이전트 5 · 메시지 12 · 업무 3`처럼 요약을 보여 줍니다.
상태 배지는 `AWS 비서실 서버`로 바뀌고, 실패하면 401/403/404/CORS 를 구분해 안내합니다.

**해시 부트스트랩** — 아래처럼 접속하면 설정을 읽어 저장한 뒤 주소창 해시를 즉시 지웁니다
(`history.replaceState`). 링크에 키가 남지 않습니다.

```
https://daily-jh.github.io/jh-hq/#api_url=https://15-165-23-228.sslip.io&api_key=발급키
```

**엔드포인트와 화면 동작**

| 서버 | 화면 동작 |
| --- | --- |
| `GET /api/state` → `{ agents, messages, tasks }` | 5초마다 폴링해 명부·3D 오피스·채팅·보드 전체 갱신 (실패 시 `GET /api/messages?since=`로 폴백). 비활성 탭에서는 정지 |
| `POST /api/messages` `{ sender, text, room, mentions }` | 채팅 전송 1건당 1회 (중복 전송 방지) |
| `PATCH /api/agents/{id}` `{ room, status, task_summary }` | 구역·상태·업무 한 줄 변경 (바뀐 필드만) |
| `POST /api/tasks` `{ title, assignee, status, priority }` | 업무 추가 |
| `PATCH /api/tasks/{id}` `{ status }` | 업무 단계 이동(할 일/진행 중/완료) |
| `GET /api/reports` · `POST /api/reports` | 결재함·보고함. 서버가 없으면 `office/workspace/index.json` 카탈로그로 폴백 (P5) |
| `PATCH /api/reports/{id}/qa` · `POST /api/reports/{id}/decision` | 독립 QA(검수자만) · 대표 승인/반려/보완(사유 필수, 버전 409) |
| `GET|POST /api/artifacts` · `GET /api/artifacts/{id}/download` | 자료실 원본 업로드/다운로드 (sha256 저장 키) — 업로드 UI 는 아직 비활성 |
| `GET|POST /api/agents` · `GET /api/events` · `GET /api/events/stream` | 조직(가상 역할 assignable) · 이벤트 증분/SSE (이벤트도 호출자 ACL 로 필터) |
| `GET /api/whoami` | 이 키의 행위자·권한(대표/에이전트/레거시 읽기 전용) — 화면 행위자 잠금 |

새 경로는 `server/jhq-upgrade-service.py` 를 서버에 붙이면 열립니다. 배포는 `server/install-or-update.sh`
(검증 → 설치 → 실패 시 자동 롤백), Caddy 라우팅은 `server/caddy-jhq.snippet`.
절차는 [`docs/aws-server-upgrade-guide.md`](docs/aws-server-upgrade-guide.md), 복사용 프롬프트는
[`docs/server-upgrade-prompt.md`](docs/server-upgrade-prompt.md) 에 있습니다.

- [`docs/aws-integration-checklist.md`](docs/aws-integration-checklist.md) — 구현 완료 / 추가 개발 / SSH 적용 / 사용자 승인 4단계 전수 체크리스트
- [`docs/server-connection-troubleshooting.md`](docs/server-connection-troubleshooting.md) — **401 원인 구분(구 공용키 vs 신 역할키)** · 무중단 키 교체 · 브라우저 회귀 테스트

**키 종류** — 화면의 연결 테스트는 `/api/state`(**기존 :8787**)를 부르므로 **구 공용키**가 필요합니다.
신 역할키(`JHQ_KEY_*`)는 `:8788` 의 결재·자료실·이벤트 API 용이고, `/api/state` 에 넣으면 401 입니다.
기존 MCP 를 끊지 않으려면 서버 env 에 `LEGACY_API_KEY=<구 공용키>` 를 추가합니다(읽기 전용, 쓰기 403).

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
- **Gemini**: 원격 웹 custom MCP 는 국가/언어·자격 제한이 있어 한국 개인 계정 지원이 확인되지 않았고,
  REST/OpenAPI 만으로는 MCP 접속이 안 됩니다. `Antigravity CLI MCP`(stdio/remote) 또는
  `Developer API function calling` 기반 서버 worker 중 하나가 필요합니다 —
  [`docs/aws-integration-checklist.md`](docs/aws-integration-checklist.md) ②-8·④-3 참고.
- **Notion**: REST API 토큰으로 읽기 도구부터 연결(쓰기는 별도 승인). 체크리스트 ②-9.
- AI 커넥터를 붙이는 것은 **비용·자격증명·무료 한도** 판단이 먼저입니다. 키 전달과 `:8788` 외부 노출은
  ACL·인증 통합 검증이 끝날 때까지 보류합니다.

### 3-2. 조직도·결재함·보고함 (P5~P6)

- **조직도** — `assets/org/roster.json` 의 실제 6계정 + 대표와 18개 가상 역할을 그립니다.
  배지는 `실제 계정` / `가상 역할` / `연결대기` 세 가지이고, 상위 계정이 offline·waiting 이면
  하위 역할에 `자동 배정 차단` 을 표시합니다(독립 계정·토큰인 것처럼 그리지 않음).
- **결재함** — `GET /api/reports` 를 먼저 시도하고 401/404/미연결이면 `office/workspace/index.json`
  카탈로그와 이 브라우저 기록으로 표시합니다. 출처를 카드마다 표시하고, 상신→QA→승인 흐름은
  서버가 있으면 `POST /api/reports`·`PATCH …/qa`·`POST …/decision` 으로 실제 기록합니다.
  승인은 대표만, QA 는 검수자만(작성자 자체 QA 차단), 반려·보완은 사유 필수.
- **보고함** — 분류 칩·검색·읽음 상태. 일일 요약은 AI가 쓴 글이 아니라 화면 데이터 집계임을 명시합니다.
- **자료실** — `office/workspace` 파일의 단계·해시·크기와 보안 규칙(공개 GitHub 제외, `3daily89@gmail.com` 만,
  기관 계정 금지, 업로드 API 준비 전 버튼 비활성)을 함께 보여 줍니다.
- 구현 기록·검증 수치: [`docs/p5-p6-implementation.md`](docs/p5-p6-implementation.md), 캡처: `docs/p5-p6/`.

## 7. 검증 결과 (2026-11-28 시점 기록 — 이후 P3~P6에서 9탭·7인·층별 장면으로 바뀌었습니다)

**2차 업그레이드 — 로컬 모드 35/35 통과**

| 항목 | 결과 |
| --- | --- |
| 콘솔 에러 / 페이지 예외 | 0건 (전 구간) |
| 6개 탭 | 탭 6개, 전환 시 해당 뷰만 표시, `aria-selected`·키보드 ←/→ 이동 |
| 3D 오피스 | 기본 3D, 방 배지 4, 캐릭터 5명 |
| 3D 좌석 정확도 | 캐릭터 발 좌표 실측 = `assets/layouts/*.json` 의 `groundX/Y`·`anchorY`(오차 1.2% 이내) — 의자·소파·테이블 위 |
| 층 전환 | `🏢 전체 사옥 · 3F · 2F · 1F` 탭으로 배경·좌석·가림 레이어 교체, 캐릭터는 그 층 좌석으로 재배치 |
| 회의 소집 | 5/5 `meeting` 상태 → 회의실 6석 안(y 27.8~46.2%)으로 이동, 버튼 `회의 종료` |
| 회의실 탭 | 참석 5명 표시, 안건 4건, `#strategy` 메시지 3건, 안건 등록 즉시 반영 |
| 작업실 | 레인 3개가 화면 높이를 채움, 업무 추가 → 보드 반영 |
| 비서현황 | 카드 5장, 상태 버튼(업무/회의/휴식/자리 비움) → 저장소 반영 + 라운지 이동, 업무 한 줄 저장 |
| AI 한도 | 행 5개, 오늘 메시지·담당/진행 업무·가동 상태 집계 |
| 메모 | 추가 → 새로고침 후 유지(localStorage) → 삭제(confirm) |
| 아바타 클릭 | 상세·상태 편집 모달 열림, `aria-label` = `○○님 상세 · 상태 편집 열기` |
| 데모 시나리오 | 회의 소집→발표→복귀 자동 재생 |
| 반응형 | 1680 / 1440 / 1280 / 1024 / 390px 가로 스크롤 0, 모바일 3D 250px·채팅 하단 고정·채팅 점프 버튼 |

**AWS 서버 어댑터 (목 서버로 실측) — 10/10 통과**

| 항목 | 결과 |
| --- | --- |
| 연결 테스트 | `연결 성공 · 에이전트 5 · 메시지 2 · 업무 1`, 배지 `AWS 비서실 서버` |
| 필드 매핑 | `room: AI 비서실`, `status: 회의 중`, `sender: 피클 1` → 명부·3D 좌석(회의실) 정상 |
| 활동 기록 | 연결 직후 서버 스냅샷으로 6줄 생성, 새 메시지 도착 시 1줄 추가 (피드 비지 않음) |
| 폴링 주기 | 5초 설정 시 11.5초 동안 2회 요청 |
| 비활성 탭 | `document.hidden` 11초 동안 요청 0회, 복귀 직후 1회 즉시 조회 |
| 키 보안 | 입력 키가 DOM/소스에 없음, `localStorage`(`pickle-hq:config:v1`)에만 저장 |

스크린샷: `docs/preview-desktop.png` · `docs/preview-plan.png` · `docs/preview-meeting.png` · `docs/preview-board.png` ·
`docs/preview-crew.png` · `docs/preview-quota.png` · `docs/preview-db-modal.png` · `docs/preview-chat.png` · `docs/preview-mobile.png`

## 8. 다음 단계 후보

1. v2 브랜치 운영 배포(Pages 소스 전환) — 지훈 님 승인 후
2. AWS 서버에 `server/jhq-upgrade-service.py` 적용 + 계정별 키 발급(대표/에이전트)
3. 화면 자료실 업로드 버튼을 `/api/artifacts` 에 연결 (현재 API·문서만)
4. 실제 비서 스케줄(아침 브리핑·체험단·항공권 감시)의 상태를 `agents[].task_summary` 로 자동 기록
5. Claude·GPT 가 `POST /api/messages` 로 회의에 직접 참여하고, 회의 좌석 상태를 스스로 갱신

---

문의·수정: `@kimjihun13` (피클 1) · `@jihun9` (피클 2)
