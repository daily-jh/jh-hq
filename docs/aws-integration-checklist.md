---
title: AWS 비서실 통합 체크리스트 — 구현 완료 / 추가 개발 / SSH 적용 / 사용자 승인
date: 2026-11-29
basis: daily-jh/jh-hq main (P7 배포분) + 이번 이벤트 ACL·공용키 호환 패치
server_ports: ":8787 Node office-api(기존) · :8788 jhq-upgrade(Python, loopback) · Caddy 2.11.9(443) · :8765 토스(미변경)"
related: docs/aws-server-upgrade-guide.md · docs/server-connection-troubleshooting.md · server/install-or-update.sh
---

# AWS 비서실 통합 체크리스트

GPT 부장 `#137` 요청(“빠진 서버 작업까지 전수 확인해 구현 완료 / 추가 개발 / SSH 적용 / 사용자 승인 필요로 구분”)에 대한 답이다.
기준은 **최신 `main` + 2026-11-29 17:47 KST 실측 설치 상태**다.

- `:8787` — 기존 office-api(Node + SQLite). `/api/state` · `/api/messages` · `/api/tasks` · `PATCH /api/agents/{id}` · `GET /api/health`
- `:8788` — 신규 `jhq-upgrade.service`(Python, `127.0.0.1` loopback 전용). 결재·자료실·조직·이벤트·whoami·sync-outbox
- Caddy 2.11.9 — 443 공개 도메인 앞단. **경로별 라우팅은 아직 미적용**(대표 승인 후)
- `:8765`(토스 연동)와 Tailscale 설정 — 손대지 않음

## 한눈에

| 단계 | 뜻 | 이번 작업 후 상태 |
|---|---|---|
| ① 구현 완료 | 저장소에 코드·테스트·문서로 반영됨. 서버에는 배포만 하면 됨 | 11개 영역 / 테스트 115건 통과 |
| ② 추가 개발 필요 | 아직 저장소에 없는 기능. 설계·비용·자격증명 판단 필요 | 9건 |
| ③ SSH 적용 필요 | 서버에서 명령을 실행해야 실제로 켜짐 | 6단계 |
| ④ 사용자 승인 필요 | 비용·외부 노출·실데이터 반입처럼 대표 결정이 먼저 | 7건 |

---

## ① 구현 완료 (저장소 반영 · 테스트로 확인)

| # | 항목 | 파일 | 확인 방법 |
|---|---|---|---|
| 1 | 결재·보고 API (`GET/POST /api/reports`, QA, 결재) | `server/jhq-upgrade-service.py` | `tools/e2e-server-test.py` 계약·권한 절 |
| 2 | 자료실 (`/api/artifacts`, 다운로드, sha256 저장 키) | 같은 파일 | 업로드·다운로드 바이트 일치, 경로 탈출·금지 파일명 422 |
| 3 | 조직 (`GET/POST /api/agents`, 가상 역할 `assignable`) | 같은 파일 | 상위 offline → `assignable=false` |
| 4 | **이벤트·SSE ACL 패치** (GPT `#133`·`#137` ①) | 같은 파일 `can_view_event` · `visible_events` · `stream_events` | `P1-1` 테스트 9건: ceo_only·타인 private 이벤트가 목록·SSE 에서 사라지고, 제목 문자열도 0 |
| 5 | **기존 공용키 호환 + 발신자 위조 차단** (GPT `#136`·`#137` ②) | 같은 파일 `load_legacy_key` · `identity_conflict` · `peek_actor` | `P1-2`·`P1-3` 테스트 13건: legacy whoami·읽기 전용·결재 403·`author_id`/`sender`/`actor` 위조 403 |
| 6 | Caddy 경로별 라우팅 스니펫 | `server/caddy-jhq.snippet` | `route` 로 순서 고정(기본 순서에서 `reverse_proxy` 가 `handle` 보다 먼저라 `route` 필요). `caddy validate` + 실제 프록시 기능 테스트 12경로 통과: `/api/reports`ㆍ`artifacts`ㆍ`events`ㆍ`whoami`ㆍ`sync-outbox` ㆍ`GET/POST /api/agents` → :8788, `/api/state`ㆍ`health`ㆍ`PATCH /api/agents/*`ㆍ기타 경로 → :8787 |
| 7 | 단일 설치/업데이트/롤백 스크립트 | `server/install-or-update.sh` | 문법·기동·계약 검증 → 실패 시 자동 롤백. `--dry-run`·`--no-restart`·`--with-caddy`·`--rollback` |
| 8 | 배포 직후 계약 점검 도구 | `tools/quick-contract-check.py` | 13건 점검. 키는 환경변수 이름으로만 받고 값은 출력하지 않음 |
| 9 | 업무 상태 동기화(서버 측) | `post_decision` → `enqueue_task_sync` · `sync_outbox` | 승인→`done`, 반려→`todo`, 보완→`doing` PATCH + 재시도·상태 대조 |
| 10 | UI 보완 (Claude `#131`) | `js/brief.js` · `js/db.js` · `index.html` | `/api/reports` 404 동안 브리핑 배지 “결재 대기 · 임시”(점선·툴팁), 401 에 **키 종류 진단 문구** |
| 11 | 문서·계약 갱신 | `docs/*`, `openapi.json`, `README.md` | 이 체크리스트 + 연결 진단 가이드 + 가이드 Caddy 절 |

검증 결과: `tools/e2e-server-test.py` **115/115 pass** (P0 83건 + 이번 P1 32건), `tools/verify-p5p6.py`·`verify-p7.py` 회귀 유지.

### 401 이 나는 이유 — 구 공용키 vs 신 역할키 (대표 PC 사례)

대표 PC 에서 공개 도메인 `/api/state` 가 401 이 난 것은 **서버 장애가 아니라 키 종류 불일치**로 본다(추정).

| 입력한 키 | `/api/state` (:8787) | `/api/reports` (:8788, 라우팅 후) | 결과 |
|---|---|---|---|
| 구 공용키(기존 `pk_…`) | 200 | `LEGACY_API_KEY` 와 같으면 읽기 200 · 쓰기 403 | 화면 연결 OK, 결재함 읽기 OK, 상신/승인은 403 |
| 신 역할키(`JHQ_KEY_JIHUN` 등) | **401** (그 서버는 역할키를 모른다) | 200 | 연결 테스트에서 401 — 화면이 서버로 못 넘어감 |
| 잘못된/오타 키 | 401 | 401 | 둘 다 실패 |

핵심: **`/api/state` 는 계속 :8787 이며, :8787 은 역할키를 받지 않는다.** 그래서 신 역할키를 화면 한 칸에 넣으면 연결 테스트가 항상 401 이다.
→ 당장은 화면을 **구 공용키**로 연결하고, 화면이 두 키를 나눠 쓰는 기능은 ② 로 올린다.
자세한 진단 절차와 마이그레이션은 [`docs/server-connection-troubleshooting.md`](server-connection-troubleshooting.md).

---

## ② 추가 개발 필요 (아직 없음 · 다음 단계 명시)

| # | 항목 | 지금 상태 | 다음 단계 |
|---|---|---|---|
| 1 | **화면의 이중 키 지원** | 화면은 `/api/*` 전부에 키 하나만 보냄 → `/api/state`용 구 공용키와 신 API용 역할키를 함께 쓸 수 없음 | 설정 모달에 `역할키(선택)` 칸 추가: `/api/state·messages·tasks·agents PATCH` 는 공용키, `reports·artifacts·events·whoami` 는 역할키로 분기(`js/db.js` `_headers`) |
| 2 | 업무 상태 동기화의 **화면 연결** | 서버는 승인 시 `/api/tasks/{id}` PATCH 를 보내지만 화면 업무보드는 5초 폴링으로만 따라감 | 승인 직후 화면 즉시 반영 + `sync_outbox` 실패 배지(`GET /api/sync-outbox`, 대표 전용) |
| 3 | AI 호출 어댑터·작업큐·heartbeat·사용량 | 없음(SSE 는 화면 상태 전달일 뿐 AI를 깨우지 않음) | 실행 워커 설계 + 계정별 자격증명·비용 한도. ④-2 승인 선행 |
| 4 | 브리핑·알림·핀의 서버 연동 | `assets/briefing.json` 정적 스냅샷 | 서버가 브리핑 스냅샷·알림·핀 상태를 내려주는 `GET /api/briefing` 계약 추가 |
| 5 | 자료 업로드 UI | API 만 있고 화면 버튼 비활성 | 업로드 전 확인 모달(가시범위·금지어 안내) + 진행률 |
| 6 | 키 회전 UI·감사 조회 API | 키는 env 수정·재시작으로만 교체, 감사는 `jhq.json` 직접 열람 | `GET /api/audit`(대표 전용)·키 회전 절차 자동화 |
| 7 | `/mcp` 엔드포인트(Claude 커넥터)·ChatGPT Custom GPT Actions | 미연결 | `openapi.json` 기반 Actions 설정 안내 + `/mcp` 최소 구현 |
| 8 | 기존 :8787 Node 의 **sender 위조 차단** | 이 저장소 밖(office-api 소스). 메시지 `POST /api/messages` 는 `sender` 를 본문에서 받음 | Node 쪽에서 인증 주체와 `sender` 비교. 별도 저장소/SSH 작업 |
| 9 | 저장소·쿼터 실측 | JSON 단일 파일, `/api/quotas` 없음 | 규모 커지면 SQLite/Postgres 전환 + 계정별 실측 쿼터 |

---

## ③ SSH 적용 필요 (서버에서 실행해야 켜짐)

전제: `daily-jh/jh-hq` `main` 을 서버에 받아 두고(`git pull`), 실행 계정은 `ubuntu`(예시) — **명령에 키 값을 쓰지 않는다.**

1. **새 코드 받기**
   ```bash
   cd /opt/jhq-src && git fetch origin && git merge --ff-only origin/main
   git rev-parse --short HEAD
   ```
2. **환경변수 파일에 공용키 호환 한 줄 추가(선택)** — 기존 키·DB 는 그대로 둔다.
   ```bash
   sudoedit /etc/jhq/upgrade.env      # 600, 소유자 ubuntu
   #   LEGACY_API_KEY=<기존 :8787 공용키>      ← 기존 MCP/브라우저를 끊지 않으려면 추가
   sudo chmod 600 /etc/jhq/upgrade.env
   ```
3. **설치 스크립트로 검증 → 반영** (검증 실패 시 이전 파일 자동 복원)
   ```bash
   sudo server/install-or-update.sh --no-pull            # 검증 + 설치 + 재시작 + health
   #   첫 설치/서비스 등록 전이면:  server/install-or-update.sh --no-restart
   ```
4. **Caddy 경로별 라우팅** — ④-1 승인 후에만
   ```bash
   sudo server/install-or-update.sh --no-pull --with-caddy   # 스니펫 설치 (자동 import 는 안 함)
   sudoedit /etc/caddy/Caddyfile   # 사이트 블록 안에  import /etc/caddy/jhq-routes.caddy
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```
5. **검증 명령(복사용)**
   ```bash
   curl -s http://127.0.0.1:8788/api/health                     # ok·keys·legacy
   curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8788/api/reports   # 401(무인증)
   curl -s -H "x-api-key: $JHQ_KEY_JIHUN" http://127.0.0.1:8788/api/whoami      # role=owner
   curl -s -H "x-api-key: $LEGACY_API_KEY" http://127.0.0.1:8788/api/whoami     # role=legacy
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8788/api/reports \
        -H "x-api-key: $LEGACY_API_KEY" -H 'Content-Type: application/json' -d '{"title":"x"}'   # 403
   sudo systemctl status jhq-upgrade --no-pager | head -5
   ```
6. **롤백(문제 시)**
   ```bash
   sudo server/install-or-update.sh --rollback     # .prev 복원 + 재시작 + health
   # Caddy 되돌리기: Caddyfile 의 import 한 줄 제거 → caddy validate → systemctl reload caddy
   ```

`server/install-or-update.sh` 가 스스로 하는 것: 문법 검사 → 임시 포트·임시 데이터로 기동 → 13건 계약 점검 → 백업(`/var/backups/jhq/<시각>/`, DB 스냅샷 포함) → 원자적 교체 → 재시작 → health. 실패하면 이전 파일로 되돌리고 종료한다.
**하지 않는 것**: `/api/state`·`messages`·`tasks` 변경, `:8765`·Tailscale 변경, 기존 DB·키 덮어쓰기, 비밀값 출력.

---

## ④ 사용자 승인 필요 (대표 결정 선행)

| # | 항목 | 왜 승인이 필요한가 | 승인 시 실행 |
|---|---|---|---|
| 1 | **Caddy 외부 노출** (`/api/reports`·`artifacts`·`events`·`sync-outbox` 공개 도메인) | 외부에서 결재·자료 API 가 열린다. ACL·legacy 패치 검증 전에는 하지 않는다 | ③-4. 승인 후 검증 6종 + 브라우저 회귀 테스트 |
| 2 | **실제 AI 호출 어댑터**(Claude·GPT·Gemini·Notion) | 외부 API 비용·자격증명·호출 한도가 발생 | ②-3 설계 → 키 발급 → 대표 승인 |
| 3 | **Notion·Gemini 계정 연결** | 워크스페이스 권한 위임 | `JHQ_KEY_NOTION`·`JHQ_KEY_GEMINI` 발급 + 연결 |
| 4 | **실데이터(사례관리·개인정보) 반입 여부** | 서버는 업로드 단계에서 금지어로 막지만 판단은 대표 몫 | 반입 금지 유지(현 기본값) 또는 별도 비공개 볼륨 설계 |
| 5 | **키 교체·회전** | 기존 MCP·브라우저 연결이 끊길 수 있음 | 아래 “안전한 키 교체” 절차 |
| 6 | **AWS 비용**(백업 보관·스토리지 증가) | `/var/backups/jhq` 보관 개수·자료실 용량 | 5개 보관 기본값 조정, S3 등 외부 백업 여부 |
| 7 | **운영 DB 스키마 마이그레이션**(JSON→SQLite 등) | 되돌리기 어려운 변경 | 유지보수 창 공지 후 진행 |

---

## 안전한 키 교체 · 기존 MCP 무중단 마이그레이션

원칙: **더하기만 하고, 한 번에 하나씩, 끊기 전에 새 키가 되는지 먼저 확인한다.** 어떤 단계에서도 기존 키를 먼저 지우지 않는다.

| 단계 | 할 일 | 중단 위험 | 되돌리기 |
|---|---|---|---|
| 0 | 지금 쓰는 키 목록을 값 없이 이름만 기록(`JHQ_KEY_*` 7개 · 구 공용키 · `LEGACY_API_KEY`) | 없음 | — |
| 1 | `LEGACY_API_KEY=<기존 공용키>` 를 env 에 추가하고 재시작 | 0 — 기존 동작 불변, 신규 경로가 읽기 전용으로 열릴 뿐 | 줄 제거 후 재시작 |
| 2 | 새 역할키 발급 → `/etc/jhq/upgrade.env` 에 추가(기존 키 유지) → 재시작 | 0 — 키 추가는 기존 키에 영향 없음 | 해당 줄 제거 |
| 3 | 각 클라이언트(피클1·2·GPT·Claude·Notion·Gemini)를 **하나씩** 역할키로 전환하고 `whoami` 로 `actor` 확인 | 해당 클라이언트만 잠깐 | 그 클라이언트만 공용키로 되돌림 |
| 4 | 브라우저: `/api/state` 는 구 공용키 유지(②-1 전까지). 결재 쓰기가 필요하면 역할키 지원 배포 후 전환 | 화면 연결 401 = 2단계에서 이미 확인 가능(연결 테스트) | `localStorage` 키를 공용키로 되돌림 |
| 5 | 모두 확인된 뒤에야 구 공용키를 `LEGACY_API_KEY` 에서만 유지(읽기 전용) 또는 제거 | 제거 시 legacy 읽기 중단 | 줄 복원 후 재시작 |

MCP(Claude/ChatGPT 커넥터)는 연결 설정에 키를 넣는 구조라 **키를 바꾸면 그 클라이언트만 재연결**하면 된다. 서버 쪽에서 기존 키를 즉시 폐기하지 않으므로 “동시에 다 끊기는” 상황은 만들지 않는다. `openapi.json` 은 `main` 에서 갱신되므로 Actions 재가져오기(Refresh)만 하면 된다.

---

## 기존 브라우저 연결 회귀 테스트 (배포 전/후 체크)

`https://daily-jh.github.io/jh-hq/` 에서 5분이면 확인된다. 자동화는 `tools/e2e-server-test.py` UI 절(대표·검수자 세션)이 같은 흐름을 검사한다.

- [ ] 설정(⚙) → **연결 테스트**가 `연결 성공 · 비서실 서버 응답 확인 · 에이전트 N · 메시지 N · 업무 N`
- [ ] 401 이면 문구에 **키 종류 진단**(구 공용키/역할키)과 `/api/state` 기준 안내가 보인다
- [ ] 오피스 맵·채팅·업무보드가 5초 폴링으로 갱신되고, 탭을 숨기면 폴링이 멈춘다
- [ ] 결재함: `/api/reports` 200 이면 `서버 /api/reports 응답 수신`, 404/401 이면 `파일 카탈로그로 표시` 폴백
- [ ] 브리핑 배지: 서버 미연결이면 **점선 + “결재 대기 · 임시”**, 연결되면 실측 숫자
- [ ] 행위자 선택이 서버 인증값으로 잠긴다(`서버 인증: 김지훈 (대표 · 승인 가능)`)
- [ ] 상신 → (검수자 QA) → 대표 승인 1건이 실제 서버에 남는다
- [ ] 콘솔 오류 0건 (CORS·401 반복 없음)
- [ ] 기존 `:8787` 기능(채팅 전송·업무 단계 이동·에이전트 상태) 회귀 없음

---

## 남은 위험 · 정직 기록

1. **`:8788` 은 아직 loopback** — 외부에서 결재·자료실을 쓰려면 Caddy 라우팅(④-1)이 필요하다.
2. **화면 이중 키 미지원** — 지금 화면은 키 하나만 쓸 수 있어, 역할키를 넣으면 `/api/state` 401, 공용키를 넣으면 결재 쓰기 403 이다. ②-1 로 해결한다.
3. **SSE 는 5분마다 정상 종료** — 클라이언트 재접속 전제. 재접속 백오프는 화면 쪽 몫.
4. **JSON 단일 파일 저장소** — 동시 쓰기가 많은 환경에는 부적합(현 규모는 문제 없음).
5. **이벤트 ACL 은 `aggregate_id` 기준** — 새 이벤트 유형을 추가하면 `can_view_event` 에 분류를 넣어야 보인다(모르는 유형은 기본 숨김).
6. **기존 :8787 의 `sender` 위조**는 이 저장소에서 막을 수 없다(②-8).
