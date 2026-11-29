---
title: AWS 비서실 서버 업그레이드 가이드 — /api/reports · /api/artifacts · /api/agents · /api/events
date: 2026-11-29
branch: feat/jh-hq-v2-rebuild
service: server/jhq-upgrade-service.py
spec: JH-HQ-Pickle-Master-Spec-v1.1.md §10~§13, §15, §17(P5~P6)
---

# AWS 비서실 서버 업그레이드 가이드

이 문서는 지훈 님이 **기존 AWS 비서실 서버를 그대로 두고** 결재·보고·자료실·조직·이벤트 API를
추가하는 방법을 순서대로 적은 것이다. 코드는 저장소의 `server/jhq-upgrade-service.py` 한 파일이고,
Python 3.9+ 표준 라이브러리만 쓴다(설치할 패키지 없음).

## 1. 지금 서버 상태 (2026-11-29 P0 실측)

| 항목 | 확인 결과 |
|---|---|
| `GET /api/health` | 200 `{"ok":true,"time":"…"}` |
| `GET /api/state` 등 기존 5경로 | 키 없이 401 — 인증 미들웨어가 라우팅보다 먼저 동작 |
| `GET /api/reports` | 401 — **계약(openapi 0.2.0)에 없는 경로** |
| `GET /api/artifacts` · `/api/events` · `/api/quotas` | 같음(미구현) |
| `openapi.json` 정의 경로 | `GET /api/state`, `GET|POST /api/messages`, `PATCH /api/agents/{id}`, `POST /api/tasks`, `PATCH /api/tasks/{id}` — 5개뿐 |

즉 화면은 `/api/reports` 를 부르면 401(또는 404)을 받고 **`office/workspace` 파일 카탈로그 + 이 브라우저 기록**으로
폴백한다. 이 가이드를 적용하면 서버가 원본이 되고, 화면의 상신·QA·승인이 실제로 서버에 남는다.

## 2. 구조

```
브라우저 https://daily-jh.github.io/jh-hq/
   │  (same path /api/*)
   ▼
리버스 프록시 (nginx 또는 기존 Node 서버)
   ├─ /api/state · /api/messages · /api/tasks · /api/agents/{id}  → 기존 비서실 서버 (변경 없음)
   └─ /api/reports · /api/reports/{id}/qa · /api/reports/{id}/decision
      /api/artifacts · /api/artifacts/{id}/download
      /api/agents (GET/POST) · /api/events · /api/events/stream · /api/whoami
      /api/reports/{id} · /api/sync-outbox
                                        → jhq-upgrade-service.py (:8788)
```

- 기존 서버 코드는 **한 줄도 고치지 않는다.** 새 경로만 새 서비스가 맡는다.
- CORS 는 프록시에서 같은 origin 이 되므로 브라우저 입장에서 단순해진다. 프록시 없이 다른 포트로
  붙일 때는 `JHQ_CORS_ORIGINS` 에 `https://daily-jh.github.io` 를 넣는다.
- 저장소: `JHQ_DATA`(JSON 1파일) + `JHQ_STORAGE`(원본 바이트, 파일명은 sha256).

## 3. 준비 — 계정별 키 발급

결재 권한과 열람 범위를 서버가 판정하려면 **행위자별 개별 키**가 필요하다. 역할마다 환경변수를 따로 둔다.
키는 32자 이상 무작위로 만들고, 이 저장소·문서·화면에 적지 않는다.

```bash
python3 -c "import secrets;print(secrets.token_urlsafe(32))"   # 키 후보 생성(역할 수만큼)
```

| 환경변수 | 행위자 | 역할 |
|---|---|---|
| `JHQ_KEY_JIHUN` | 김지훈 대표 | `owner` |
| `JHQ_KEY_PICKLE1` · `JHQ_KEY_PICKLE2` | 피클1 · 피클2 | `agent` |
| `JHQ_KEY_GPT` · `JHQ_KEY_CLAUDE` · `JHQ_KEY_NOTION` · `JHQ_KEY_GEMINI` | 외부 AI 계정 | `agent` |
| `LEGACY_API_KEY` (선택) | 기존 :8787 공용키 | `legacy` — **읽기 전용** |

- `LEGACY_API_KEY` 는 기존 MCP·스크립트를 끊지 않기 위한 호환용이다. 설정하면 그 키로 인증한 호출자는
  `legacy` 로 식별되어 **읽기만** 된다(상신·QA·결재·업로드·조직 등록 모두 `403`).
  설정하지 않으면(기본) 구 공용키는 `401` 이다. 역할 키와 같은 값을 넣으면 공용키 호환이 꺼진다(역할 키 우선).
  → 401 원인 구분과 무중단 키 교체 절차: [`docs/server-connection-troubleshooting.md`](server-connection-troubleshooting.md), [`docs/aws-integration-checklist.md`](aws-integration-checklist.md)

- `role=owner` 는 **대표(`jihun`) 한 명뿐**이다. 다른 이름에 `owner` 를 줘도 서버가 `agent` 로 낮춘다.
- 승인·반려는 대표 키로만 가능하다. 브라우저 화면도 대표 키를 쓴다.
- **`PICKLE_HQ_API_KEY` 단일 공용키 fallback 은 없어졌다.** 이 값은 이제 읽지 않으며,
  같은 값을 역할 키로 재사용하면 그 역할은 비활성(로그 경고 + 모든 요청 `401`)이 된다.
- 키가 없는 역할은 비활성이다(`401`). 서버는 역할 키가 하나도 없어도 기동하지만 `/api/health` 의
  `keys` 가 0 이고 모든 업무 API 는 `401` 이다.
- 같은 키를 두 역할에 넣으면 뒤 역할이 무시된다(한 키가 두 행위자로 동작하지 않게).
- 여러 키를 한 번에 넣고 싶으면 `JHQ_KEYS` JSON 을 써도 된다(개별 `JHQ_KEY_*` 가 우선).

### 3-1. 열람 범위(`visibility`) — 서버가 강제

| visibility | 대표(owner) | 일반 직원(agent) |
|---|---|---|
| `public_runtime` | 열람 | 열람 |
| `internal_staff` | 열람 | 열람 |
| `ceo_only` | 열람 | **차단(403)** |
| `private` | 열람 | 올린 본인(자료)·작성/검수/담당(보고)만, 타인은 **차단(403)** |

- 보고·결재(`POST /api/reports`)의 기본값은 `internal_staff`, 자료(`x-visibility`)의 기본값은 `private`.
- **자료(`artifact`)의 `private` 은 업무 참여자에게 열리지 않는다** — 올린 본인(`created_by`/`owner_id`)과
  대표만 내려받을 수 있다. 같은 `task_id` 로는 누구나 보고를 상신할 수 있어, 참여자 기반 열람은 타인
  `private` 자료 열람 우회가 되기 때문이다(2026-11-29 M-1 패치). 여러 사람이 함께 봐야 하는 자료는
  `internal_staff` 로 올린다. 보고(`report`)의 `private` 은 기존대로 작성·검수·담당자가 볼 수 있다.
- 목록(`GET /api/reports`, `GET /api/artifacts`)은 **볼 수 있는 항목만 걸러서** 돌려준다(유출 없음).
  단건 조회(`GET /api/reports/{id}`)와 다운로드(`GET /api/artifacts/{id}/download`)는 권한이 없으면 `403`.
- `assignee_id`(또는 `assignee`)는 **그 보고**를 볼 수 있는 사람을 정한다(업무 자료 열람권은 주지 않는다).
  타인을 지정하려면 키가 발급된 행위자이거나 조직도에 등록된 에이전트여야 하고(`422`), 지정은 감사 로그에 남는다.
- `public` 은 구 표기 호환으로만 받고 `public_runtime` 으로 저장한다.
- 사례관리 원본·개인정보 자료는 업로드 단계에서 거부한다(파일명 금지어 검사 + 감사 로그).

### 3-1-1. 이벤트도 같은 ACL 을 따른다

`GET /api/events` · `GET /api/events/stream`(SSE)은 인증된 호출자의 `actor` 기준으로 걸러서 준다.
보고 이벤트는 그 보고의 `visibility`, 자료 이벤트는 그 자료의 `visibility` 를 그대로 따르므로
직원에게는 `ceo_only`·타인 `private` 이벤트가 **목록·스트림 모두** 나오지 않는다.
분류되지 않은 새 이벤트 유형은 기본값이 **숨김**이므로, 이벤트를 추가할 때 `can_view_event()` 에 규칙을 넣어야 화면에 보인다.
응답의 `cursor` 를 다음 `since` 로 쓰면 숨겨진 이벤트를 반복 조회하지 않는다.

### 3-2. 무결성 규칙 — 멱등·버전·중복

| 항목 | 규칙 | 위반 시 |
|---|---|---|
| 멱등키 | `Idempotency-Key`(또는 `idem_key`)는 `(actor, kind, task_id, version, payload)` 에 묶인다 | 같은 키·다른 요청 → `409` |
| 중복 상신 | 같은 `(task_id, kind, version)` 은 한 번만 | `409` + 기존 `id` |
| 버전 전환 | 같은 업무에 새 버전을 상신하면 이전 버전은 `superseded` | 구버전 QA·승인 → `409` |
| QA·결재 | `version` 필드 필수, 해당 업무의 최신 버전만 | 누락 `422`, 구버전 `409` |
| 자료 중복 | `(task_id, version, visibility, digest, filename)` 이 같으면 멱등 | 같고 내용만 다르면 `409` |
| 업무 동기화 | 승인→`done`, 반려→`todo`, 보완→`doing` 을 `/api/tasks/{id}` 로 PATCH, 실패는 재시도 큐 | `GET /api/sync-outbox` 로 대조 |

업로드 메타데이터(`x-visibility`, 파일명, MIME)는 **디스크에 쓰기 전에** 검증한다. 잘못된 값이면 파일을
저장하지 않고 `422`/`415` 로 끝낸다. `image/svg+xml`·`text/html`·`application/x-sh` 는 XSS/실행 위험으로 차단한다.
`POST /api/agents` 의 `concurrency` 가 숫자가 아니면 `500` 이 아니라 `422` 다.

## 4. 배포 — 4단계

### 4-1. 파일 복사

```bash
# 로컬(이 저장소) → 서버
scp server/jhq-upgrade-service.py  ubuntu@<서버>:/opt/jhq/jhq-upgrade-service.py
ssh ubuntu@<서버> 'sudo mkdir -p /var/lib/jhq/artifacts && sudo chown -R $USER:$USER /var/lib/jhq'
```

반복 배포는 `server/install-or-update.sh` 로 한다(검증 → 백업 → 교체 → 재시작 → 실패 시 자동 롤백).
이 스크립트의 health 판정은 `ok:true` 만이 아니라 **`service:"jhq-upgrade"` 식별자까지** 확인하므로,
`JHQ_PORT` 가 :8788 이 아니거나 그 포트에 기존 Node(:8787) 가 답해도 성공으로 오판하지 않고 롤백한다.
systemd 서비스 파일이 없거나 재시작이 실패해도 백업에서 되돌린 뒤 종료한다(되돌릴 이전 파일이 없으면 경고 후 종료).

### 4-2. 환경변수 파일

`/etc/jhq/upgrade.env` (권한 600, 소유자 실행 계정):

```ini
JHQ_PORT=8788
JHQ_HOST=127.0.0.1
JHQ_DATA=/var/lib/jhq/jhq.json
JHQ_STORAGE=/var/lib/jhq/artifacts
JHQ_KEY_JIHUN=…
JHQ_KEY_PICKLE1=…
JHQ_KEY_PICKLE2=…
JHQ_KEY_GPT=…
JHQ_KEY_CLAUDE=…
JHQ_KEY_NOTION=…
JHQ_KEY_GEMINI=…
JHQ_TASKS_URL=https://15-165-23-228.sslip.io
JHQ_TASKS_KEY=…기존 메인 서버 키…
JHQ_CORS_ORIGINS=https://daily-jh.github.io
JHQ_MAX_UPLOAD_MB=50
JHQ_RATE_PER_MIN=240
JHQ_SYNC_RETRY_SEC=30
JHQ_SYNC_MAX_ATTEMPTS=6
# 선택 — 기존 :8787 공용키 호환(읽기 전용). 기존 MCP·브라우저를 끊지 않으려면 설정한다.
LEGACY_API_KEY=…기존 공용키…
```

```bash
sudo chmod 600 /etc/jhq/upgrade.env
```

### 4-3. systemd 서비스

`/etc/systemd/system/jhq-upgrade.service`:

```ini
[Unit]
Description=JH-HQ P5~P6 upgrade API (reports/artifacts/agents/events)
After=network.target

[Service]
Type=simple
User=ubuntu
EnvironmentFile=/etc/jhq/upgrade.env
Environment=PYTHONUNBUFFERED=1
ExecStart=/usr/bin/python3 /opt/jhq/jhq-upgrade-service.py
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/jhq

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now jhq-upgrade
sudo systemctl status jhq-upgrade --no-pager
curl -s http://127.0.0.1:8788/api/health
# → {"ok":true,"service":"jhq-upgrade","version":"1.1",…}  — service 값으로 :8787 이 아닌지 확인한다
curl -sI http://127.0.0.1:8788/api/health | head -1   # HEAD 도 200
```

### 4-4. 리버스 프록시 라우팅

>> 이 서버는 nginx 가 아니라 **Caddy 2.11** 로 443 을 받고 있다. 아래 nginx 예시는 개념 설명이고,
>> 실제 적용은 `server/caddy-jhq.snippet` 를 Caddyfile 의 사이트 블록 안에 `import` 한다.
>> 스니펫은 `route` 로 순서를 고정해 `/api/reports` 가 :8787 로 새지 않게 하고,
>> `/api/agents` 는 `GET/POST` 만 :8788, `PATCH /api/agents/{id}` 는 :8787 에 남긴다. SSE 는 `flush_interval -1`.
>>
>> ```bash
>> sudo cp server/caddy-jhq.snippet /etc/caddy/jhq-routes.caddy
>> sudoedit /etc/caddy/Caddyfile     # 사이트 블록 안에  import /etc/caddy/jhq-routes.caddy
>> sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
>> ```
>>
>> 되돌리기: import 한 줄 삭제 → validate → reload. `:8765`·Tailscale 은 건드리지 않는다.

기존 서버가 이미 443 에 떠 있다면 그 server 블록에 새 location 만 추가한다.

```nginx
# 결재·보고·자료실·조직·이벤트 → 새 서비스
location ~ ^/api/(reports|artifacts|agents|events|whoami) {
    proxy_pass         http://127.0.0.1:8788;
    proxy_http_version 1.1;
    proxy_set_header   Host $host;
    proxy_set_header   X-Real-IP $remote_addr;
    proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 360s;

    # SSE 는 버퍼링을 끈다
    proxy_buffering    off;
    proxy_cache        off;
    add_header         X-Accel-Buffering no;

    client_max_body_size 50m;
}

# 기존 경로는 그대로 (예시 — 실제 upstream 으로 바꾸세요)
location /api/ {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
}
```

> **주의** — `location ~ ^/api/(reports|artifacts|agents|events|whoami)` 는 정규식이라 `location /api/` 보다 먼저
> 매칭된다. `PATCH /api/agents/{id}`(기존 서버)도 여기로 잡히므로 **기존 서버가 그 경로를 처리해야 한다**.
> 기존 `PATCH /api/agents/{id}` 를 그대로 두고 싶으면 정규식에서 `agents` 를 빼고 아래처럼 정확 경로만 보낸다.

```nginx
location = /api/agents        { proxy_pass http://127.0.0.1:8788; proxy_set_header Host $host; }
```
(화면의 조직도는 `GET /api/agents` 와 `POST /api/agents` 만 쓰고, 상태 변경은 기존 `PATCH /api/agents/{id}` 를 쓴다.)

```bash
sudo nginx -t && sudo systemctl reload nginx
```

## 5. 검증 — 복사해서 실행

```bash
BASE=https://<서버주소>
OWNER=<대표 키>
P2=<피클2 키>

# 1) 상태
curl -s $BASE/api/health
curl -s -H "x-api-key: $OWNER" $BASE/api/whoami

# 2) 상신
curl -s -X POST $BASE/api/reports \
  -H "x-api-key: $OWNER" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: test-1' \
  -d '{"kind":"approval","task_id":"TASK-TEST","title":"업그레이드 검증","author_id":"jihun","reviewer_id":"pickle2","version":"v1"}'

# 3) 같은 키 재전송 → 200 + 같은 id (중복 0)
# 4) 검수자 QA
curl -s -X PATCH $BASE/api/reports/<id>/qa \
  -H "x-api-key: $P2" -H 'Content-Type: application/json' \
  -d '{"result":"passed","version":"v1"}'

# 5) 대표 승인
curl -s -X POST $BASE/api/reports/<id>/decision \
  -H "x-api-key: $OWNER" -H 'Content-Type: application/json' \
  -d '{"decision":"approve","version":"v1"}'

# 6) 권한 확인 (피클2 키로 승인 → 403)
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/api/reports/<id>/decision \
  -H "x-api-key: $P2" -H 'Content-Type: application/json' -d '{"decision":"approve","version":"v1"}'

# 7) 자료실 업로드/다운로드
printf '검수 원문' > /tmp/a.md
curl -s -X POST $BASE/api/artifacts -H "x-api-key: $OWNER" \
  -H 'Content-Type: text/markdown' -H 'x-file-name: report.md' --data-binary @/tmp/a.md
curl -s -H "x-api-key: $OWNER" $BASE/api/artifacts/<id>/download

# 8) 이벤트
curl -s -H "x-api-key: $OWNER" "$BASE/api/events?since=0"
```

기대값: 상신 201 → QA 200(`approval_pending`) → 승인 200(`approved`) → 비대표 승인 403,
QA 전 승인 422, 오래된 버전 409, 없는 키 401, 파일 다운로드 바이트 일치.

추가 확인(P0 보완):

```bash
# 9) version 누락 QA → 422
curl -s -o /dev/null -w '%{http_code}\n' -X PATCH $BASE/api/reports/<id>/qa \
  -H "x-api-key: $P2" -H 'Content-Type: application/json' -d '{"result":"passed"}'

# 10) 같은 멱등키·다른 본문 → 409 / 같은 본문 재전송 → 200 같은 id
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/api/reports \
  -H "x-api-key: $OWNER" -H 'Content-Type: application/json' -H 'Idempotency-Key: test-1' \
  -d '{"kind":"approval","task_id":"TASK-TEST","title":"다른 제목","version":"v1"}'

# 11) 교차 계정 자료 열람 → 403 (피클2 키로 대표 ceo_only 자료 다운로드)
curl -s -o /dev/null -w '%{http_code}\n' -H "x-api-key: $P2" $BASE/api/artifacts/<id>/download

# 12) tasks 동기화 아웃박스 상태 (대표만)
curl -s -H "x-api-key: $OWNER" $BASE/api/sync-outbox

# 13) 이벤트 ACL — 직원 키로 ceo_only 보고의 이벤트가 안 보이는지
curl -s -H "x-api-key: $P2" "$BASE/api/events?since=0" | grep -c '대표 전용'   # 0 이어야 함

# 14) legacy 공용키 호환 — 읽기 200 · 쓰기 403
curl -s -H "x-api-key: $LEGACY" $BASE/api/whoami          # role=legacy
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/api/reports \
  -H "x-api-key: $LEGACY" -H 'Content-Type: application/json' -d '{"title":"x"}'   # 403
```

기대값: 9) 422, 10) 409, 11) 403, 12) `summary` 에 `synced`(또는 `JHQ_TASKS_URL` 미설정 시 `pending`)가 보인다.

## 6. 화면 연결

1. `https://daily-jh.github.io/jh-hq/` → 우측 상단 **로컬 데모 모드** 버튼 → `AWS 서버 API`
2. Base URL: 기존 서버 주소, `x-api-key`: **대표 키**
3. 저장 후 적용 → 결재함 탭 → `↻ 새로고침`
4. 결재함 상단이 `서버 /api/reports 응답 수신` 이면 연결 완료. 이때 행위자 선택은 서버 인증값으로 잠긴다.

## 7. 데이터·백업·복구

| 항목 | 위치 | 백업 |
|---|---|---|
| 결재·보고·조직·이벤트 | `JHQ_DATA`(기본 `/var/lib/jhq/jhq.json`) | 매일 `cp jhq.json jhq-$(date +%F).json` |
| 동기화 아웃박스 | 같은 `jhq.json` 의 `sync_outbox` | 같은 백업에 포함 |
| 원본 파일 | `JHQ_STORAGE`(sha256 파일명) | 같은 볼륨 스냅샷 |

복구: 서비스를 멈추고 `jhq.json` 을 되돌린 뒤 재시작. 손상 파일은 서비스가 읽지 못하면
`jhq.corrupt-<시각>.json` 으로 옆에 보존하고 종료한다(덮어쓰지 않는다). 파일은 sha256 이 이름이라
`jhq.json` 만 되돌려도 원본은 그대로 남는다.

## 8. 보안 체크리스트

- [ ] 키를 저장소·문서·화면에 적지 않았다. `/etc/jhq/upgrade.env` 는 600.
- [ ] `PICKLE_HQ_API_KEY` 공용키를 역할 키로 재사용하지 않았다(같으면 그 역할은 `401`).
- [ ] 역할 키가 없는 계정은 비활성(`401`)임을 확인했다 — 모든 AI 가 자기 키를 받았는지 점검.
- [ ] CORS 는 `https://daily-jh.github.io` 만. 테스트에서만 `*`.
- [ ] 승인·반려는 `role=owner` 만 (서버가 검사). 화면 버튼 숨김은 보안이 아니다.
- [ ] QA 는 지정 검수자만, 작성자 자체 QA 차단. QA·결재에 `version` 필수.
- [ ] `visibility` 가 `private`/`ceo_only` 인 자료와 보고가 직원 키로 `403`(목록에서 제외)인지 확인.
- [ ] 타인이 같은 `task_id` 로 보고를 상신해도 **타인 `private` 자료는 `403`** 인지 확인(참여자 기반 우회 차단, M-1).
- [ ] `/api/health` 에 `service:"jhq-upgrade"` 가 있는지 확인 — 없으면 그 포트는 기존 :8787 서비스다(M-2).
- [ ] **이벤트·SSE 에서도** 같은 항목이 보이지 않는지 확인(`/api/events`, `/api/events/stream`).
- [ ] `LEGACY_API_KEY` 를 켰다면 legacy 읽기 전용(쓰기 `403`)이고 `jihun` 결재가 막히는지 확인.
- [ ] 업로드 파일명은 basename 만, 저장 키는 sha256 — 경로 탈출 불가.
- [ ] `text/html`, `image/svg+xml`, `application/x-sh` 등 실행형 MIME 차단, 50MB 제한.
- [ ] 잘못된 `visibility`/MIME 업로드는 디스크에 파일을 남기지 않는지(고아 blob 0) 확인.
- [ ] 사례관리 원본·개인정보 파일명은 업로드 단계에서 거부되는지 확인(`감사 로그 outcome=forbidden`).
- [ ] `JHQ_TASKS_URL`·`JHQ_TASKS_KEY` 설정 시 승인/반려가 `/api/tasks/{id}` 로 전달되고
      `GET /api/sync-outbox` 의 `summary.synced` 가 올라가는지 확인. 실패건은 `failed`+`last_error` 로 남는다.
- [ ] 공개 GitHub 에는 승인된 공개 에셋만. **비공개 원본·대표 자료·사례관리 자료는 올리지 않는다.**
- [ ] Google 은 개인 계정 `3daily89@gmail.com` 만. 기관 계정 `3daily89@osgwc.or.kr` 은 접근·업로드·공유 금지.
- [ ] `/api/artifacts/{id}/download` 접근 로그(`audit` outcome=ok/denied)가 쌓이는지 확인.
- [ ] 외부 공개 전 Git history secret scan.

## 9. 롤백

스크립트로 한 번에(권장):

```bash
sudo server/install-or-update.sh --rollback     # 직전 파일 복원 + 재시작 + health 확인
```

수동:

```bash
sudo systemctl disable --now jhq-upgrade
# 프록시(Caddy)에서 import 한 줄 제거 후
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

화면은 `/api/reports` 가 401/404 를 받으면 자동으로 파일 카탈로그로 돌아간다. 기존 `/api/state`·
`/api/messages`·`/api/tasks` 는 손대지 않았으므로 오피스·채팅·업무보드는 영향이 없다.

## 10. 이 업그레이드가 하지 않는 것 (정직 기록)

1. **AI 를 깨우는 실행 트리거가 아니다.** SSE 는 화면 상태 전달이다. 실제 이벤트 워커는 별도 자격증명·비용·권한 승인이 필요하다.
2. **업로드 UI 는 아직 비활성**이다. 화면의 업로드 버튼은 `/api/artifacts` 가 생겨도 연결 코드를 추가해야 동작한다(현재는 API·문서만).
   - 이유: 브라우저에서 대표 자료를 잘못 올리는 사고를 막기 위해 이번 단계에서는 API 계약만 확정했다.
3. **JSON 단일 파일 저장소**라 동시 쓰기가 아주 많은 환경에는 맞지 않는다(현재 규모: 결재·보고 수십~수백 건).
   커지면 같은 API 계약으로 SQLite/Postgres 로 바꾸면 된다.
4. SSE 연결은 5분마다 정상 종료된다(클라이언트 재접속 전제).
5. 서버의 `/api/state.quotas` 는 이 서비스가 만들지 않는다. 기존 서버가 계정별 실측값을 줘야 화면이 표시한다.
6. **tasks 동기화는 상태 필드만 보낸다** — `PATCH /api/tasks/{id}` 에 `{"status": "done|todo|doing"}` 만 보낸다(openapi `TaskPatch` 준수).
   기존 서버가 다른 필드/어휘를 요구하면 `JHQ_TASKS_*` 호출부만 고치면 된다. 응답의 `status` 가 기대값과 다르면
   `failed`(`status mismatch`) 로 남기고 재시도한다 — 원격 반영 여부를 선불로 단정하지 않는다.
7. **키 회전 UI·감사 조회 API 는 없다.** 키 교체는 `/etc/jhq/upgrade.env` 수정 후 재시작,
   감사 로그는 `jhq.json` 의 `audit` 를 직접 본다.
