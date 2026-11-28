# PICKLE CORP. HQ — AI 비서실

![PICKLE CORP. HQ 데스크톱 미리보기](docs/preview-desktop.png)

대기업 본사 오피스 컨셉의 **합동 AI 비서실** 웹 프로토타입입니다.
피클 1·2와 김지훈 대표, 그리고 추후 합류할 Claude·GPT가 하나의 평면도에서
현재 구역·상태·업무를 공유하고, 같은 채팅방과 업무 보드에서 협업합니다.

- 빌드 도구 없음 — 순수 HTML / CSS / JS (GitHub Pages 에 디렉터리째 올리면 바로 동작)
- 저장소 없이도 열자마자 시연되는 **로컬 데모 모드**
- 키만 넣으면 전환되는 **Supabase / Firebase RTDB 실시간 동기화**
- 외부 AI 연동용 **`openapi.json`** (ChatGPT Custom GPT Actions · Claude tool use 초안)

---

## 1. 파일 구조

```
pickle-hq/
├── index.html          # 화면 마크업 (헤더 · 명부 · 평면도 · 채팅/보드 · 설정 모달)
├── css/
│   └── styles.css      # 다크 네이비 오피스 테마, 방/아바타/보드/모달 스타일
├── js/
│   ├── db.js           # 저장소 어댑터 (LocalStorage · Supabase REST · Firebase RTDB)
│   └── app.js          # 상태·렌더링·상호작용 (이동 애니메이션, 멘션, 보드, 데모)
├── docs/               # 미리보기 이미지 (데스크톱 · 보드 · 설정 모달 · 모바일)
├── openapi.json        # 외부 AI 연동용 REST API 명세 초안
└── README.md
```

## 2. 바로 실행

```bash
cd pickle-hq
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

`index.html` 을 파일로 직접 열어도 동작하지만, Firebase 스트리밍·CORS 확인은
로컬 서버(또는 실제 배포 주소)에서 하는 편이 안전합니다.

### GitHub Pages 배포 (아직 저장소는 만들지 않았습니다)

1. `daily-jh` 계정에 새 저장소(예: `pickle-hq`)를 만들고 이 폴더를 그대로 푸시
2. Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`
3. `https://daily-jh.github.io/pickle-hq/` 로 접속

> 저장소 생성·푸시는 지훈 님 확인 후 진행하기로 되어 있어 이번 작업에서는 하지 않았습니다.
> 페이지에는 `noindex` 를 걸어 두어 검색 노출을 막았습니다.

## 3. 화면 구성

| 영역 | 내용 |
| --- | --- |
| 상단 헤더 | PICKLE CORP. 로고 · KST 시계 · **연결 상태 배지** · **DB 설정** · **데모 시나리오** |
| 왼쪽 명부 | 멤버 카드(현재 구역 · 상태 배지 · 진행 업무 한 줄). 카드 클릭 시 평면도에서 선택, ✎ 로 프로필/상태 편집, ＋ 로 멤버 추가 |
| 중앙 평면도 | 5개 구역(임원실 · 전략회의실 · AI 비서실 · R&D LAB · 라운지). 캐릭터가 구역에 배치되고, 상태 변경 시 **FLIP 애니메이션**으로 이동, 도착한 방은 초록색으로 하이라이트 |
| 활동 기록 | 이동 · 메시지 · 업무 · 멤버 변경을 시간순으로 기록 (LIVE) |
| 오른쪽 탭 1 | **합동 비서실 채팅** — `@피클1` `@피클2` `@클로드` `@GPT` `@전체` 멘션, 멘션 자동완성, 발신자 전환 드롭다운, Enter 전송 / Shift+Enter 줄바꿈 |
| 오른쪽 탭 2 | **공동 업무 보드** — 할 일 / 진행 중 / 완료, 추가 · 드래그 이동 · 단계 버튼 · 삭제 |

### 상태 값

| 값 | 의미 | 색 |
| --- | --- | --- |
| `online` | 온라인 | 민트 |
| `busy` | 업무 중 | 골드 |
| `away` | 자리 비움 | 슬레이트 |
| `waiting` | 합류 대기 | 라일락 |
| `offline` | 오프라인 | 그레이 |

### 데모 시나리오

로컬 데모 모드에서 헤더의 **데모 시나리오**를 누르면 6단계가 자동 재생됩니다.
피클 1이 R&D LAB으로 이동 → Claude·GPT 호출 → 두 AI 합류(상태·구역·메시지 생성)
→ 온보딩 업무 추가 → 피클 2의 15시 공유 보고까지, 이동 애니메이션과 방 하이라이트를
그대로 확인할 수 있습니다. (실시간 DB 모드에서는 실제 데이터가 오염되지 않도록 비활성)

## 4. 데이터 모델

전체 상태를 문서 하나로 다룹니다(프로토타입 단순화).

```jsonc
{
  "v": 1,
  "rev": 12,                       // 변경 리비전
  "updatedAt": "2026-11-28T08:45:00.000Z",
  "members": [
    { "id": "pickle1", "name": "피클 1", "role": "수석비서", "handle": "@kimjihun13",
      "initials": "P1", "color": "mint", "room": "ops", "status": "online",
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
    { "id": "act_1", "kind": "move", "text": "피클 1님이 R&D LAB으로 이동했습니다", "at": "..." }
  ]
}
```

구역 id: `ceo` · `strategy` · `ops` · `rnd` · `lounge`
업무 상태: `todo` · `doing` · `done`

**병합 규칙** — 여러 탭/기기가 동시에 쓸 때 데이터를 잃지 않도록
`members` · `messages` · `tasks` · `activity` 는 `id` 기준 합집합으로 병합하고,
같은 id 는 `updatedAt`(또는 `at`)이 더 최신인 쪽을 남깁니다.

## 5. 실시간 DB 연결

헤더의 연결 배지를 누르면 설정 모달이 열립니다. 모드별 입력값은 이 브라우저의
`localStorage` (`pickle-hq:config:v1`)에만 저장되며 서버로 보내지 않습니다.

### 5-1. Supabase

1. Supabase 프로젝트 생성 → SQL Editor 에서 아래 실행

```sql
create table if not exists public.hq_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.hq_state enable row level security;

-- 프로토타입용 최소 정책 (운영에서는 반드시 인증·쓰기 제한 필요)
create policy "hq_state read"  on public.hq_state for select using (true);
create policy "hq_state write" on public.hq_state for insert with check (true);
create policy "hq_state upd"   on public.hq_state for update using (true);
```

2. 설정 모달 → **Supabase** → Project URL, `anon public` 키, 테이블 `hq_state`, 행 ID `main`
3. **연결 테스트** → **저장 후 적용**

동작 방식: `GET /rest/v1/hq_state?id=eq.main` 으로 읽고, `POST ...?on_conflict=id`
(`Prefer: resolution=merge-duplicates`)로 upsert 합니다. **1.5초 폴링**으로 변경을 감지합니다.
(즉시 반영이 필요하면 Supabase Realtime 구독이나 아래 게이트웨이의 SSE 로 교체)

### 5-2. Firebase Realtime Database

1. Firebase 콘솔 → Realtime Database 생성
2. 설정 모달 → **Firebase RTDB** → `https://<프로젝트>-default-rtdb.firebaseio.com`, 경로 `hq`
3. 규칙 예시(프로토타입용)

```json
{
  "rules": {
    "hq": {
      ".read": true,
      ".write": true,
      ".validate": "newData.hasChildren(['members','messages','tasks'])"
    }
  }
}
```

동작 방식: `PUT/GET https://<db>/hq.json` + `EventSource` 로 같은 URL 의
`text/event-stream` 을 구독해 **즉시 동기화**합니다. 스트림이 막힌 환경에서는
자동으로 2초 폴링으로 대체합니다.

> ⚠️ **보안 주의**
> 정적 페이지에 anon key 를 넣는 구조는 페이지를 연 사람이면 누구나 읽고 쓸 수 있습니다.
> - 공개 배포 전에는 반드시 RLS/보안 규칙으로 쓰기 범위를 좁히고,
> - 가능하면 Supabase Auth(익명 로그인 포함)나 게이트웨이 API 키를 두고,
> - `hq_state` 대신 레코드 단위 테이블 + 감사 로그로 옮기는 것을 권장합니다.
> 지훈 님의 실제 일정·연락처·계정 정보는 이 페이지에 넣지 않았습니다(전부 예시 데이터).

## 6. 외부 AI(Claude · GPT) 연동

`openapi.json` 은 외부 AI가 비서실을 읽고 쓰기 위한 **REST API 초안**입니다.
정적 호스팅만으로는 아래 경로를 실제로 열 수 없으므로, 다음 중 하나가 필요합니다.

| 방법 | 설명 |
| --- | --- |
| Supabase Edge Function | `/api/v1/*` 경로를 `hq_state` 문서로 변환하는 가장 짧은 경로 |
| Firebase Functions | RTDB 를 그대로 쓰면서 `X-API-Key` 검증 추가 |
| Cloudflare Worker | 정적 페이지와 같은 도메인에 `/api` 를 붙일 때 |

제공 경로: `GET /state` · `GET/PATCH /members/{id}` · `GET/POST /messages` ·
`GET/POST/PATCH/DELETE /tasks` · `GET /events`(SSE)

- **ChatGPT Custom GPT**: Actions 에 `openapi.json` 을 붙이고 `servers.url` 을 게이트웨이 주소로 교체.
  `getHqState` · `postMessage` · `updateMemberStatus` · `createTask` · `updateTask` 5개면 충분합니다.
- **Claude**: 같은 `operationId` 를 tool 이름으로, 요청 스키마는 `components.schemas` 를 그대로 사용.
- 지금 당장 게이트웨이 없이 시험하려면 Supabase REST(`/rest/v1/hq_state`)를 직접 호출하면 됩니다.
  단, anon key 가 공개되므로 테스트 프로젝트에서만 사용하세요.

## 7. 검증 결과 (2026-11-28, headless Chromium)

| 항목 | 결과 |
| --- | --- |
| 콘솔 에러 / 페이지 예외 | 0건 |
| 초기 렌더 | 멤버 5 · 아바타 5 · 구역 5 · 방별 인원 `1/1/0/1/2` |
| 채팅 | 발신자 전환 전송, 멘션 하이라이트, 김지훈 메시지 우측 정렬 |
| 멤버 편집 | 구역 이동 후 평면도 인원 반영 + 활동 기록 |
| 업무 보드 | 레인 3개, 업무 추가, 다음 단계 이동 |
| 탭 전환 | 채팅/보드 상호 배타 표시 |
| DB 모달 | 모드별 필드 토글, 연결 테스트, 빈 값 오류 안내 |
| 데모 시나리오 | Claude·GPT 합류 메시지/상태 반영 (출근 4/5) |
| 새로고침 | 상태·배치 유지 |
| 다중 탭 | BroadcastChannel 로 즉시 동기화 |
| Supabase 어댑터 | 목킹 REST 로 GET/POST upsert·1.5초 폴링 반영 확인 |
| Firebase 어댑터 | 목킹 REST + EventSource 스트리밍 반영 확인 |
| 반응형 | 1680 / 1440 / 1024 / 390px, 모바일 가로 스크롤 0 |

스크린샷: `docs/preview-desktop.png` · `docs/preview-board.png` · `docs/preview-db-modal.png` · `docs/preview-mobile.png`
검증 스크립트 원본과 추가 캡처: `work/pickle-hq-preview/` (워크스페이스 전용, 저장소에는 포함하지 않음)

## 8. 다음 단계 후보

1. GitHub 저장소 생성 + Pages 배포 (지훈 님 승인 후)
2. Supabase/Firebase 중 하나로 실제 연결하고 두 기기에서 동시 접속 확인
3. 레코드 단위 테이블 + 멤버별 API 키 + 감사 로그
4. 실제 비서 스케줄(아침 브리핑·체험단·항공권 감시)의 상태를 `members[].task` 로 자동 기록
5. Claude·GPT 합류 시 게이트웨이에서 `POST /messages` 로 대화 참여

---

문의·수정: `@kimjihun13` (피클 1) · `@jihun9` (피클 2)
