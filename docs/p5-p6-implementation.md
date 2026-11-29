---
title: P5~P6 구현·검증 기록 — 조직 확장·결재/보고함·자료실·모바일·접근성
date: 2026-11-29
branch: feat/jh-hq-v2-rebuild
base: 67e008b (P3~P4, 피클2 독립 QA 조건부 통과)
spec: JH-HQ-Pickle-Master-Spec-v1.1.md §5, §10~§13, §15, §17(P5~P6)
---

# P5~P6 구현·검증 기록

기존 6계정·대표와 층별 장면 엔진(P3~P4)을 그대로 두고, **조직 확장·결재/보고함·자료실 API·모바일·접근성**을
추가했다. 이 문서의 모든 수치는 2026-11-29 KST에 `tools/verify-p5p6.py`(57항목)와
`tools/e2e-server-test.py`(30항목)를 직접 실행한 결과다.

## 0. 한눈에

| 영역 | 산출물 |
|---|---|
| 조직도 | `assets/org/roster.json`, `js/org.js`, 조직도 탭, 상세 패널 |
| 결재함·보고함 | `js/ledger.js`, `office/workspace/index.json`, `tools/build-workspace-index.py`, 결재함·보고함 탭 |
| 자료실 | 결재함 오른쪽 자료실 카드 + 보안 규칙, `docs/aws-server-upgrade-guide.md`, `docs/server-upgrade-prompt.md` |
| 서버 업그레이드 | `server/jhq-upgrade-service.py` (표준 라이브러리), `openapi.json` v0.3.0 |
| 장면·모바일 | `css/hq-p5p6.css`, `js/hq-engine.js`(대회의실 확대·좌석 이름표·모바일 스트립), `assets/layouts/*.json` 이름표 오프셋 |
| 한도 | `js/quota.js` 상태 구분(실측/오래된 값/갱신 대기/미수신/미지원) |
| 검증 | `tools/verify-p5p6.py` 57/57 · `tools/e2e-server-test.py` 30/30 · 캡처 `docs/p5-p6/` |

## 1. 조직 확장 — 실제 계정 / 가상 역할 / 연결대기

### 1-1. 편제 데이터 (`assets/org/roster.json`)

- 대표 1 + 실제 6계정(GPT·피클1·피클2·Claude·Notion·Gemini)과 각 계정의 **가상 역할 3개 = 18직무**.
- 계정마다 `concurrency`(가안), `capabilities`, `dept`, `handle`. 역할마다 `scope`·`capabilities`.
- 명세 §5의 "연결대기 7직무"는 보드 #10 원문을 확인하지 못했으므로 **이름을 임의로 만들지 않았고**,
  화면에는 그 사실과 함께 연결대기 계정·하위 역할에만 배지를 붙인다.

### 1-2. 화면 (`js/org.js`, 조직도 탭)

- 대표 카드 → 6계정 카드(아바타·직함·`실제 계정`·`연결대기`·현재 상태) → 역할 3개(각 `가상 역할` 배지 + 배정 상태).
- 배지 세 종류를 색·문구로 구분: `실제 계정`(파랑) / `가상 역할`(보라) / `연결대기`(주황 점선).
- 상세 패널: 연결 상태·근거(마지막 갱신)·소속·동시 실행(가안)·capability·하위 역할·자동 배정 상태.
  역할 상세에는 "상위 계정의 실행 슬롯을 함께 쓴다. 독립 토큰·병렬 계정 없음"을 명시한다.
- **자동 배정 차단**: 연결 상태는 하드코딩이 아니라 화면이 받은 `members.status` 로 계산한다.
  offline·waiting 이면 그 계정의 18역할 중 해당 3개에 `배정 차단 · 상위 오프라인` 을 표시한다.
- 검증(57/57): 계정 카드 6 · 역할 18 · 실제 계정 배지 6 · 연결대기 배지 3 · 오프라인 계정 상세에 "자동 배정 차단".

## 2. 결재함 · 보고함 (채팅과 분리된 독립 탭)

### 2-1. 데이터 출처를 숨기지 않는다

| 순서 | 출처 | 표시 |
|---|---|---|
| 1 | 서버 `GET /api/reports` | `서버 /api/reports 응답 수신` |
| 2 | 서버 401/403/404/연결 실패 | `서버 401 인증 필요` / `404 경로 없음(/api/reports 미구현)` … + 파일 카탈로그 사용 |
| 3 | 로컬 모드 | `로컬 모드 · 서버 호출 없음` |
| 4 | `office/workspace/index.json` | 카드마다 `파일 카탈로그` |
| 5 | 이 브라우저 기록(localStorage) | 카드마다 `로컬 기록`, 상신 시 "서버 미전송" 문구 |

`office/workspace` 의 4단계(접수·진행·결재·보관)와 `TASK-12` 파일럿 3개 파일을 그대로 읽는다
(`tools/build-workspace-index.py` 가 frontmatter·SHA-256·크기·커밋 시각을 인덱스로 만든다).

### 2-2. 흐름과 권한

```
상신(qa_pending) → 검수자 QA 통과(approval_pending) → 대표 승인(approved) | 반려(rejected) | 보완(supplement)
                     └ QA 반려(qa_failed) → 작성자 재상신(v2)
```

- **승인·반려·보완은 대표만**: 화면 가드 + 서버 RBAC. 다른 행위자로 누르면 `403 · 최종 승인은 대표(김지훈)만…`.
- **작성자 자체 QA 차단**: 작성자가 QA를 누르면 `403 · 작성자는 자기 산출물의 QA를 할 수 없습니다.`
- **검수자만 QA**: 검수자가 아니면 403. 상신 폼에서 작성자=검수자를 고르면 거부.
- **사유 필수**: 반려·보완·QA 반려는 사유가 비면 422/입력 오류로 막는다.
- **버전 고정**: 이미 승인된 버전을 다시 승인하면 `409 · 이미 승인된 버전입니다`.
- **멱등**: 서버는 `Idempotency-Key`/`idem_key` 로 같은 상신·결정을 한 번만 기록한다(중복 0).
- 서버가 연결되면 상신은 `POST /api/reports` 로, QA는 `PATCH …/qa`, 승인은 `POST …/decision` 으로 실제 전송한다.
  화면은 `GET /api/whoami` 로 인증된 행위자를 표시하고 행위자 전환을 잠근다(권한은 서버가 판정).

### 2-3. 보고함

- 분류 7종(일일·주간·진행·완료·장애·검수·개선 제안) 칩 + 검색(제목·업무 ID·작성자·본문) + 읽음 상태.
- 문구를 사실대로 구분: `파일`(workspace) / `화면 집계`(현재 상태 자동 집계) / `시스템`(장애) / `서버`.
- **일일 운영 요약**은 AI가 쓴 글이 아니라 현재 화면 데이터의 집계임을 본문과 각주에 적는다.
- 서버 `/api/reports` 가 401·404면 **장애 보고**를 자동으로 만들어 원인(HTTP 코드·시각)과 대응 문서를 남긴다.

### 2-4. 대표 화면 상단 카운트

상단 바에 `🗳️ 결재 대기 N` 버튼, 탭에는 결재 대기(주황)·보고함 안 읽음(파랑) 배지를 붙인다.
누르면 결재함으로 이동한다. 값은 `approval_pending + qa_pending`(대기)과 읽지 않은 보고 수다.

## 3. 자료실 · 파일 파이프라인

- 결재함 오른쪽에 workspace 카탈로그(단계·버전·경로·SHA-256·크기·승인 시각·파일 열기/해시 복사)를 표시한다.
- 보안 규칙을 화면에 그대로 적는다:
  - 공개 GitHub 에는 승인된 공개 런타임 에셋만. 비공개 원본·대표 자료 금지.
  - Google 개인 계정 `3daily89@gmail.com` 만 허용, 기관 계정 `3daily89@osgwc.or.kr` 금지.
  - 서버 업로드 API 준비 전에는 업로드 버튼을 **비활성**으로 두고 "서버 준비 후"라고 표시한다(거짓 성공 방지).
- 문서: `docs/aws-server-upgrade-guide.md`(배포·검증·롤백·보안), `docs/server-upgrade-prompt.md`(복사용 프롬프트).

## 4. 서버 업그레이드 — `server/jhq-upgrade-service.py`

기존 `/api/state`·`/api/messages`·`/api/tasks` 는 건드리지 않고 새 경로만 맡는 독립 서비스다.
Python 3.9+ 표준 라이브러리만 쓰고, JSON 1파일 + sha256 파일 저장소로 동작한다.

| 경로 | 권한 | 핵심 |
|---|---|---|
| `GET /api/whoami` | 인증 | 키의 행위자·role(owner/agent) |
| `GET/POST /api/reports` | 인증 / 작성자·대표 | 멱등 키, 상신 시 `qa_pending` |
| `PATCH /api/reports/{id}/qa` | 검수자만(작성자 차단) | 통과→`approval_pending`, 실패 사유 필수 |
| `POST /api/reports/{id}/decision` | **owner만** | 승인은 QA 통과 후, 반려·보완 사유 필수, 버전 409 |
| `GET/POST /api/artifacts` | 인증 | raw 바이트, 파일명 basename 정리, sha256 저장 |
| `GET /api/artifacts/{id}/download` | 인증 | 접근 감사로그, `nosniff` |
| `GET/POST /api/agents` | 인증 / owner 등록 | 가상 역할 `assignable`(상위 offline 차단) |
| `GET /api/events` · `/stream` | 인증 | 증분/SSE, `Last-Event-ID` |
| `GET /api/health` | 공개 | 상태 |

추가로 401/403/409/422/429, CORS allowlist, 분당 요청 제한, 경로 탈출 차단, 실행형 MIME 차단,
50MB 제한, 원자적 저장, 손상 파일 보존, 감사로그를 구현했다. `openapi.json` 은 v0.3.0 으로 확장했다.

## 5. P6 — 모바일·대회의실·한도·접근성

### 5-1. 대회의실 7명

- 회의 인원 3명 이상이면 3F 대회의실을 자동 확대(`transform: scale(1.95)`, 방 중심을 무대 중앙으로)한다.
  `🔍 대회의실 / 원래 보기` 버튼으로 고정할 수 있다.
- 좌석마다 `tagDx/tagDy` 로 이름표를 2~3줄로 엇갈리게 배치하고, 회의 좌석 이름표는 작게(짧은 이름) 표시한다.
- 좌석 높이를 키워(0.072→0.105 등) 인물이 테이블 위로 보이게 했고, 테이블 앞쪽 좌석은 가림 레이어 위에
  그려 발만 보이던 문제를 없앴다.
- 검증: 7명 착석 후 이름표 쌍별 교차 **0건**.

### 5-2. 모바일 (390×844)

- 16px 캐릭터 위 이름표를 **숨기고**(`display:none`), 무대 아래 **직원 스트립**(44px 버튼)으로 이름·상태를 보여 준다.
- 상세는 화면을 덮는 시트가 아니라 **무대 아래 독립 패널**이다(무대 가림 0). 선택 시 패널로 스크롤한다.
- 탭 9개는 3×3(48px 행), 터치 타깃 44px(탭·스트립·버튼·필터·입력). 가로 잘림 0, safe-area 반영.
- 사옥 뷰의 층 요약 카드는 모바일에서 숨겨 배경 라벨과 겹치지 않게 했다.

### 5-3. AI 한도

- 하드코딩 비율(72/55/28/0 등) 제거. `quotas[agentId]` 의 `remaining_tokens`·`source`·`observed_at`·`window` 만 그린다.
- 상태를 구분: `실측` / `오래된 값(10분 초과)` / `갱신 대기(리셋 시각 지남)` / `미수신(응답에 없음)` /
  `미지원(형식 불충분)` / `서버 미연결`. 추정치를 실측처럼 표시하지 않는다.
- API 호출 한도(RPM/TPM)와 구독 메시지 한도를 별개로 본다는 설명을 탭에 적었다.

### 5-4. 접근성

- 모든 아이콘·버튼에 `aria-label`/`title`, 탭 `aria-selected`, 결재/보고 목록 `aria-live`, 상세는 `aria-expanded`.
- 키보드: 탭 ←/→, 조직도 카드 ←/→/↑/↓ 이동, 모든 버튼 Tab 포커스 + `:focus-visible` 윤곽.
- `prefers-reduced-motion`: 이동 속도 단축(착석 90ms), CSS 애니메이션·전환 제거, 상태는 텍스트로도 제공
  (`aria-live` "○○ 선택 · 상태 · 좌석").
- 상태를 색만으로 구분하지 않는다(배지 문구 + 아이콘 + 텍스트).

## 6. P3~P4 독립 QA 지적 수정 (피클2, `67e008b`)

| 지적 | 수정 | 검증 |
|---|---|---|
| 다른 층 캐릭터가 클릭 가로챔 | `.hq-actor.is-away, .hq-actor.is-away .hq-actor__img { pointer-events:none !important }` | is-away 배우의 img `pointer-events = none` (5/5) |
| 같은 층 좌석 이동 시 `--h` 미갱신 | 착석 완료 시 새 좌석 `height`·`tagDx/tagDy`·`seatKind` 즉시 적용 | 데스크 0.158 → 라운지 0.115 → 복귀 0.158, 이미지 폭 41px 변화 확인 |
| 사옥 1F 요약 카드 하단 잘림 | `building.json` 카드 y 상향(1F 0.845·2F 0.60·3F 0.315) | 카드 하단이 프레임 하단보다 4px 이상 위(PC) |
| 모바일 상세가 무대 46.9% 덮음 | 무대 아래 독립 패널로 변경 | 패널 top ≥ 무대 bottom, 무대 가림 0 |
| 회의실·라운지·문서실 이름표 겹침 | 좌석별 이름표 오프셋(3F 회의/라운지, 2F 라운지, 1F 라운지·카페) | 회의 7명 교차 0, 모바일은 이름표 숨김 |

문서 정합성: `docs/assets-v2-notes.md`·`docs/p0-inventory-and-handoff.md`·`README.md` 의 옛 `draft` 표기와
탭 수(6→9)·저장소 상태(미개설→`daily-jh/jh-hq`)·파일 구조를 실제 값(매니페스트 91/91 approved)으로 정정했다.

## 7. 기존 기능 회귀

`tools/verify-p5p6.py` 에서 직접 확인: 채팅 전송, 업무보드 단계 이동, 담당자 상태 편집, 메모 추가,
라이트/다크 테마, 결재 상신·QA·승인·반려, 모바일 탭·스트립·패널. 콘솔 오류·페이지 예외 0.
자동감시 업무(후쿠오카·특가·체험단) 데이터와 스케줄은 건드리지 않았다.

## 8. 검증 결과

### 8-1. UI (`tools/verify-p5p6.py`) — 57/57

- PC 1536×794 · 모바일 390×844 · API 폴백(401 목 서버) 시나리오
- 조직도 6계정/18역할/배지/차단, 결재 0→상신→자체 QA 차단→검수자 QA→비대표 403→대표 승인→반려 사유,
  보고함 필터·검색·읽음, 한도 상태 6종, 대회의실 확대·이름표 교차 0, QA 지적 4건, 회귀 5종
- 콘솔 0 · 페이지 예외 0 · 가로 잘림 0

### 8-2. 서버 계약·UI 통합 (`tools/e2e-server-test.py`) — 30/30

실제로 `server/jhq-upgrade-service.py` 를 띄우고(임시 데이터·키 3개) 프록시로 UI 와 연결해 확인:

- 401/403/409/422, 멱등 재전송 200, QA 전 승인 422, 비대표 승인 403, 오래된 버전 409
- 업로드 sha256·다운로드 바이트 일치, 경로 탈출 파일명 정리
- 가상 역할 assignable(상위 offline=false / online=true), parent 누락 422
- 이벤트 created/qa/approved/artifact 기록
- UI: 서버 응답 표시, 서버 인증 행위자 잠금, 상신→검수자 QA→대표 승인이 서버에 기록(이력 `상신·QA 통과·승인`)

### 8-3. 캡처 (`docs/p5-p6/`, 26장)

`pc-map` · `pc-org` · `pc-org-detail` · `pc-org-role` · `pc-approval-empty/submitted/qa-passed/approved/rejected` ·
`pc-approval-dark` · `pc-reports` · `pc-reports-detail` · `pc-quota` · `pc-work` · `pc-meeting-focus/normal` ·
`mobile-map/3f/sheet/org/approval/reports` · `pc-api-fallback/connected/qa/approved`

## 9. 남은 한계 · Claude 인계

1. **자료실 업로드 UI 미연결** — API·문서는 완성했지만 화면 업로드 버튼은 의도적으로 비활성이다.
   `/api/artifacts` 에 `fetch` + `x-file-name` 을 붙이는 작업이 남았다(권한·사고 방지 검토 후).
2. **대회의실 인물이 크게 보이지 않는다** — 좌석 높이를 키워 테이블 위로 보이게 했지만, 원본 배경이 넓은 샷이라
   7명이 작다. 전용 회의실 클로즈업 배경/좌표가 있으면 더 좋다.
3. **연결대기 7직무 목록 미확정** — 보드 #10 원문 확인 후 `roster.json` 의 `pending` 에 매핑해야 한다.
4. **서버 저장소가 JSON 1파일** — 현재 규모에는 충분하지만 결재·보고가 수천 건으로 늘면 SQLite/Postgres 로
   같은 계약을 유지한 채 교체해야 한다. SSE 는 5분마다 재접속한다.
5. **실제 AI 실행 트리거 없음** — SSE·이벤트는 화면 상태 전달이다. AI 를 깨우는 워커는 별도 승인·비용이 필요하다.
6. **서버 서비스는 운영 서버에 아직 배포하지 않았다** — 이 저장소에서 임시 포트로만 검증했다(30/30).
   실제 배포는 `docs/aws-server-upgrade-guide.md` 절차와 대표 승인이 필요하다.
7. 배경을 다시 생성하면 `assets/layouts/*.json` 의 좌석·이름표 좌표(특히 3F 회의실)를 다시 재야 한다.

## 10. 재현 방법

```bash
cd work/pickle-hq
python3 -m http.server 8130            # 화면

# UI 검증 (Playwright Chromium)
LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu \
  python3 tools/verify-p5p6.py

# 서버 계약 + UI 통합 검증 (임시 포트 8790/8791, 데이터는 임시 폴더)
LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu \
  python3 tools/e2e-server-test.py

# workspace 카탈로그 재생성 (파일 추가/수정 시)
python3 tools/build-workspace-index.py
```
