---
title: P0 인벤토리 및 인계서 — JH-HQ v2 재구축
date: 2026-11-29
branch: feat/jh-hq-v2-rebuild
base: e421d92be3dc7e51e611f9468c68ec971bf253f4 (main, v37)
author: 피클1 (구현총괄)
related: JH-HQ-Pickle-Master-Spec-v1.1.md
---

# P0 인벤토리 및 인계서

이 문서는 마스터 명세 v1.1의 **P0(데이터·보안·백업 조사)** 결과와, 같은 작업에서 실제로
수행한 **P1~P2 에셋 후처리** 결과를 함께 기록한다. 모든 수치는 2026-11-29 KST에
직접 실행해 확인한 값이며, 확인하지 못한 항목은 "미확인"으로 남겼다.

## 1. 저장소 기준점

| 항목 | 값 | 확인 방법 |
|---|---|---|
| 저장소 | `daily-jh/jh-hq` (public) | `gh api repos/daily-jh/jh-hq` |
| 운영 브랜치 HEAD | `e421d92` — "Fix room close-up height crop, prevent MutationObserver jump after collab walk, and refine lounge/collab coords (?v=37)" | `git log -1` |
| `origin/main` | `e421d92…` (로컬 main과 동일, `Already up to date`) | `git fetch && git rev-parse origin/main` |
| 운영 사이트 | https://daily-jh.github.io/jh-hq/ (Pages: built, source `main` `/`) | `gh api .../pages` |
| 마지막 Pages 배포 | run `46170959765` success, 2026-11-28T17:31:48Z | `gh run list` |
| 작업 브랜치 | `feat/jh-hq-v2-rebuild` (main에서 분기) | `git branch` |

`?v=37`은 캐시버스터일 뿐 버전 고정자가 아니다. 이번 작업의 기준점은 commit `e421d92`다.

### 1.1 열린 PR

| PR | 제목 | 상태 | 비고 |
|---|---|---|---|
| #13 | 작업실 단계별 실제 건수와 버전별 결재 시범 적용 | **OPEN / CONFLICTING** | `css/styles.css` +3, `index.html` +4/-5, `js/app.js` +44/-1, 2026-11-28T16:25Z 생성 |
| #12 | 오피스 좌석에서 전체 업무 확인 및 모바일 메뉴 개선 | MERGED 2026-11-28T15:09Z | main에 반영 |
| #14 | AI 한도·오피스 하단에 계정별 관측 잔여 토큰 표시 | MERGED 2026-11-28T16:41Z | main에 반영 |

#13은 main과 충돌 상태이며 이번 브랜치에서 건드리지 않았다. 결재 파이프라인(P5)에서
`board-approval-pilot`의 로컬 결재 상태 기록(idempotency, 버전 반려→재상신)을 참고 자료로만 쓴다.

## 2. `office/` 실행 엔진 현황

| 구성 | 실제 내용 |
|---|---|
| `office/CLAUDE.md` | 운영 헌법: 7인 체제(대표+6계정), 사례관리 자료 전면 금지, 키 하드코딩 금지(`PICKLE_HQ_API_KEY`), 단계별 `sync_dashboard.py` 호출 규칙, 결재함 상신 규칙 |
| `office/agents/` | 6인 SOP — `01_gpt_coo`(운영총괄·UI/UX), `02_pickle1_sysops`(시스템운영·배포·메인비서), `03_pickle2_qa`(운영지원·독립 QA), `04_claude_tech`(기술개발·백엔드·아키텍처), `05_notion_ops`(업무혁신·지식관리), `06_gemini_strategy`(전략연구·시장분석) |
| `office/company_profile.md` | 회사 소개·톤 기준 |
| `office/skills/sync_dashboard.py` | `PATCH /api/agents/{id}` + `POST /api/messages` 로 상태/업무요약/로그를 동기화. `x-api-key` 헤더, `PICKLE_HQ_API_KEY` 환경변수 필수, `.sync_cache.json` 기반 idempotency |
| `office/workspace/01_inbox` | `TASK-12_이번-오피스-변경-검수보고서.md` (frontmatter: stage `01_inbox`, owner pickle1, reviewer pickle2, approver 지훈) |
| `office/workspace/02_in_progress` | `TASK-12_…_v1.md` |
| `office/workspace/03_approval_queue` | `README.md`만 (대기 업무 0) |
| `office/workspace/04_archive` | `TASK-12_…_v1.md` (승인 후 보관된 v1) |

**TASK-12 판정**: 접수→진행→보관 3단계 파일이 실제로 존재하고 03_approval_queue는 비어 있다.
즉 "승인 후 보관"은 파일 기준으로 성립하지만, **서버 측 승인 트랜잭션·버전 고정·감사로그는
없다**(아래 3절 참조). 파일 워크플로는 P5에서 그대로 보존하고, 서버 결재 API가 생기면
파일과 서버 상태를 `task_id`로 연결한다.

## 3. AWS 비서실 서버 실측 (2026-11-29 10:46~11:04 KST)

서버: `https://15-165-23-228.sslip.io`

| 요청 | 결과 | 응답 본문 |
|---|---|---|
| `GET /api/health` | **200** | `{"ok":true,"time":"2026-11-29T02:04:25.700Z"}` |
| `GET /api/state` | **401** | `{"error":"unauthorized"}` |
| `GET /api/tasks` | 401 | `{"error":"unauthorized"}` |
| `GET /api/messages` | 401 | `{"error":"unauthorized"}` |
| `GET /api/agents` | 401 | `{"error":"unauthorized"}` |
| `GET /api/artifacts` | 401 | `{"error":"unauthorized"}` |
| `GET /api/files` | 401 | `{"error":"unauthorized"}` |
| `GET /api/upload` | 401 | `{"error":"unauthorized"}` |
| `GET /api/reports` | 401 | `{"error":"unauthorized"}` |
| `GET /api/quotas` | 401 | `{"error":"unauthorized"}` |
| `GET /api/events` | 401 | `{"error":"unauthorized"}` |
| `GET /api/nonexistent-xyz` | 401 | `{"error":"unauthorized"}` |
| `OPTIONS /api/state` (Origin `https://daily-jh.github.io`) | 204 | CORS preflight 통과 |

### 3.1 해석 (중요)

- **인증 미들웨어가 라우팅보다 먼저 동작한다.** 존재하지 않는 `/api/nonexistent-xyz`도
  401이므로, 401은 "엔드포인트가 없다"는 증거가 될 수 없다.
- 이 실행 환경에는 `PICKLE_HQ_API_KEY`가 설정되어 있지 않다(환경변수 확인). 따라서
  인증이 필요한 모든 조회는 이번 작업에서 **미확인**이다.
- 저장소의 API 계약(`openapi.json`, v0.2.0)에 정의된 경로는 다음 5개뿐이다:
  `GET /api/state`, `GET|POST /api/messages`, `PATCH /api/agents/{id}`,
  `POST /api/tasks`, `PATCH /api/tasks/{id}`.
  즉 `/api/artifacts`, `/api/files`, `/api/upload`, `/api/reports`, `/api/quotas`,
  `/api/events`는 **계약상 존재하지 않는다**(미구현).

### 3.2 원본 ZIP 서버 업로드 — 미완료 및 원인

대표가 첨부한 `JH-HQ-assets-v2.zip`을 서버에 올리는 단계는 **완료하지 못했다.** 원인은 두 가지다.

1. **업로드 API가 없다** — `openapi.json` 계약에 업로드 경로가 없고, `/api/upload`·`/api/files`는
   계약 밖이다(3.1).
2. **인증 키가 없다** — 이 실행 환경에 `PICKLE_HQ_API_KEY`가 없어 인증이 필요한 요청을
   시도할 수 없다. 추측으로 다른 경로를 찔러보지 않았다.

업로드를 완료하려면 (a) 대표가 `PICKLE_HQ_API_KEY`를 전달하거나 서버 측 업로드 API를
구현해야 하고, (b) 업로드 후 SHA-256 비교와 계정별 다운로드 검증이 필요하다.
그때까지 원본 ZIP은 **워크스페이스에 보관**되어 있다(아래 4절, 해시 일치 확인).

## 4. 첨부 ZIP 검증

| 항목 | 값 |
|---|---|
| 파일 | `attachments/2026-11-29/JH-HQ-assets-v2-59988f4c043445908a889ebd85ec25db.zip` |
| 크기 | 52,096,137 bytes |
| SHA-256 | `5dfa13a2de611a118cbaeabaeff81f23a68c3f4749974fb25f51bd466ef3ead6` |
| 명세 부록 A 대조 | **일치** |
| 엔트리 수 | 273 (draft-sprites 245, source-images 19, avatars 7, manifest.json, README.txt) |
| `zipfile.testzip()` | `None` (CRC 이상 없음) |

**보안 판정**: 이 ZIP과 그 추출 원본(`source-images/`, `draft-sprites/`, `avatars/` 원본)은
공개 저장소에 커밋하지 않는다. 공개 저장소에는 이 작업에서 승인한 런타임 WebP/PNG만 올린다.
현재 브랜치 커밋 대상은 `assets/office/backgrounds/**`, `assets/characters/**`,
`assets/avatars/**`, `assets/office/asset-manifest.json` 이다.

## 5. 기존 기능별 보존/수정/교체 판정표

기준 HEAD `e421d92`의 실제 코드를 읽고 판정했다. "교체"는 화면·렌더 계층만 바꾸고
기능 계약(상태·저장·API)은 유지한다는 뜻이다.

| 기능 (현재 구현) | 위치 | 판정 | 근거·계획 |
|---|---|---|---|
| 방별 채팅·멘션·전송 | `index.html` chat, `app.js` `renderChat/sendMessage` | **보존** | 데이터 계약 유지, 말풍선만 축소·선택 표시 |
| 업무보드(할일/진행/완료) + 담당자·상태 편집 | `viewWork`, `renderBoard`, `setMember` | **보존** | P5에서 서버 상태 매핑 추가 |
| 멤버 상세 패널 | `renderRail/selectMember` | **수정** | y=870 화면 밖 문제 → drawer/in-viewport panel |
| AI 연결 상태 표시 | `connBtn`, `db.js` | **보존** | 하드코딩 상태값 제거 검증만 |
| 사무실 맵(단층 3D) | `viewMap`, `office-3d.png`, `buildFloor` | **교체** | 새 층별 배경+좌표 레이어(P3)로 대체, 기존은 호환 뷰로 보존 |
| 전체 빌딩(3층 캠퍼스) | `campus.js`, `campus-hq.png` | **교체** | `backgrounds/building/{day,night}.webp` 기반으로 재구현 |
| 방별 클로즈업 | `room-ceo/desks/lounge/meeting.png` | **교체** | 새 층 배경에서 별도 좌표·카메라로 도출 |
| 캐릭터(아바타·착석 이미지) | `avatar-*.png`, `iso-*-sit.png`, SVG 폴백 | **교체** | `assets/characters/{agent}/{pose}` 신규 스프라이트로 단계적 교체, SVG 폴백 유지 |
| 좌석 배치·이동 transition | `allocSeats`, `renderFloor`, CSS transition | **수정** | 배경 좌표계가 바뀌므로 P3에서 좌석표 재산출 필요 |
| 낮/야경 토글 | 테마·배경 전환 | **수정** | 현재 배경을 바꾸지 못하는 결함 → `{day,night}` 배경 세트로 실제 전환 |
| 라이트/다크 테마 | `themeSwitch` | **보존** | — |
| AI 한도(quota) | `js/quota.js`, `viewQuota` | **보존** | 실측 계약 유지, 하드코딩 금지 재확인 |
| 공유 메모 | `viewMemo` | **보존** | — |
| 실시간 상태 폴링 | `db.js` poll, `handleRemote` | **보존** | `replaceChildren`로 인한 순간이동만 수정 |
| 자동감시 업무(항공권·특가·체험단) | 서버 태스크 데이터 | **보존** | 임의 변경 금지 |
| 자료실·결재·보고 파이프라인 | `office/workspace`, 화면 카운트 | **수정** | 파일 워크플로 보존 + 서버 승인 API 추가(P5) |
| 데모 모드 | `demoBtn` | **보존** | 실데이터와 혼동 방지 문구 유지 |
| 모바일 3×2 탭·라벨 | `modebar`, CSS | **수정** | 잘림·겹침 잔존 항목 P4에서 재검수 |

## 6. 이번 작업에서 실제로 한 일 (P1~P2)

| 단계 | 산출물 | 상태 |
|---|---|---|
| P0 백업·브랜치 분리 | `feat/jh-hq-v2-rebuild`, 이 문서 | 완료 |
| P1 원본 검수·저장 | ZIP 해시 검증, 19종 원본 contact sheet 시각 검수 | 완료(서버 업로드는 3.2 사유로 미완료) |
| P2 빈 배경 | `assets/office/backgrounds/{building,1f,2f,3f}/{day,night}.webp` 8장 | 완료·시각 검수 |
| P2 캐릭터 정제 | `assets/characters/{agent}/{idle,walk,working,rest}/*.webp` 91컷 | 완료·시각 검수 |
| P2 아바타 | `assets/avatars/{agent}.png` 7종 (192px 최적화) | 완료 |
| P2 매니페스트 | `assets/office/asset-manifest.json` (sourceHash·status·width·height·pivot·trim·scale) | 완료 |

에셋 상세·검수 결과는 `docs/assets-v2-notes.md`에 적었다.

## 7. 백업·롤백

- `main`은 이번 작업에서 **한 번도 수정·푸시하지 않았다.** 모든 변경은 `feat/jh-hq-v2-rebuild`에만 있다.
- 신규 에셋은 기존 파일을 덮어쓰지 않는다(새 경로에만 추가). `assets/office-3d.png`,
  `room-*.png`, `campus-hq.png`, `avatar-*.png`, `iso-*-sit.png`는 그대로 남아 있다.
- 롤백: `git checkout main` (운영은 계속 `main` 배포본을 본다). 브랜치를 배포하려면
  Pages 소스 전환이나 PR 병합이 필요하며, 이는 대표 승인 대상이다.
- 원본 에셋 복구: `attachments/2026-11-29/JH-HQ-assets-v2-*.zip` (해시 4절) 에서 언제든 재추출 가능.

## 8. 미완료·보완 필요

1. **서버 원본 업로드** — 3.2의 두 원인 해소 필요(키 전달 또는 업로드 API 구현).
2. **인증 후 서버 상태 실측** — `/api/state`·`/api/tasks`·`/api/messages`의 실제 스키마,
   `quotas` 수신 여부, CORS 허용 origin을 키 확보 후 재확인해야 한다.
3. **PR #13 충돌 해소** — 결재 파이프라인(P5) 착수 시 main 기준으로 재적용.
4. **좌석 좌표(P3)** — 새 배경은 기존 좌표계와 다르다. 좌석·통로·가구 가림 폴리곤을
   새 배경 기준으로 다시 산출해야 한다(특히 1F 라운지·2F 데스크).
5. **착석 스프라이트** — 원본 시트의 "책상 앞 착석" 컷은 책상 높이에서 잘려 있어 단독 사용 시
   하반신이 없다. P3에서 스프라이트 안의 책상 조각을 배경 책상 앞 모서리에 겹치는 방식으로 검수해
   `working/desk-01` 을 `approved` 로 승격했고, 현재 매니페스트는 캐릭터 91/91 approved 다.
   (P3 기록: `docs/p3-p4-layout-engine.md` §4)
6. **야경** — 좌표 일치를 위해 낮 배경을 릴라이트해 파생했다(독립 야경 렌더가 아님).
   독립 AI 야경 렌더는 좌표가 달라 채택하지 않았다. 필요하면 P3 좌표 확정 후 재생성한다.
7. **모바일 저해상도 variant·lazy load** — 아직 생성하지 않았다(현재 WebP 1장당 150~400KB).
