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
                                        → jhq-upgrade-service.py (:8787)
```

- 기존 서버 코드는 **한 줄도 고치지 않는다.** 새 경로만 새 서비스가 맡는다.
- CORS 는 프록시에서 같은 origin 이 되므로 브라우저 입장에서 단순해진다. 프록시 없이 다른 포트로
  붙일 때는 `JHQ_CORS_ORIGINS` 에 `https://daily-jh.github.io` 를 넣는다.
- 저장소: `JHQ_DATA`(JSON 1파일) + `JHQ_STORAGE`(원본 바이트, 파일명은 sha256).

## 3. 준비 — 계정별 키 발급

지금은 서버 전체 키 1개(`PICKLE_HQ_API_KEY`)만 쓴다. 결재 권한을 서버가 판정하려면 **행위자별 키**가 필요하다.
`JHQ_KEYS` 환경변수에 JSON 으로 넣는다. 키는 32자 이상 무작위로 만들고, 이 저장소·문서·화면에 적지 않는다.

```bash
python3 -c "import secrets;print(secrets.token_urlsafe(32))"   # 키 후보 생성
```

```json
{
  "jihun":   {"key": "…대표 키…",      "role": "owner"},
  "pickle1": {"key": "…피클1 키…",     "role": "agent"},
  "pickle2": {"key": "…피클2 키…",     "role": "agent"},
  "claude":  {"key": "…클로드 키…",    "role": "agent"},
  "notion":  {"key": "…노션 키…",      "role": "agent"},
  "gemini":  {"key": "…제미니 키…",    "role": "agent"},
  "gpt":     {"key": "…GPT 키…",       "role": "agent"}
}
```

- `role=owner` 는 **한 명(대표)** 만. 승인·반려는 이 키로만 가능하다.
- 브라우저 화면은 대표 키를 쓴다. 각 AI 는 자기 키로 `POST /api/reports`, `PATCH …/qa` 를 호출한다.
- `JHQ_KEYS` 가 없으면 `PICKLE_HQ_API_KEY` 단일 키를 대표 키로 쓴다(기존 호환). 이 경우 화면의
  행위자 구분은 로컬 시험용일 뿐, 서버는 모두 대표로 본다.

## 4. 배포 — 4단계

### 4-1. 파일 복사

```bash
# 로컬(이 저장소) → 서버
scp server/jhq-upgrade-service.py  ubuntu@<서버>:/opt/jhq/jhq-upgrade-service.py
ssh ubuntu@<서버> 'sudo mkdir -p /var/lib/jhq/artifacts && sudo chown -R $USER:$USER /var/lib/jhq'
```

### 4-2. 환경변수 파일

`/etc/jhq/upgrade.env` (권한 600, 소유자 실행 계정):

```ini
JHQ_PORT=8787
JHQ_HOST=127.0.0.1
JHQ_DATA=/var/lib/jhq/jhq.json
JHQ_STORAGE=/var/lib/jhq/artifacts
JHQ_KEYS={"jihun":{"key":"…","role":"owner"},"pickle1":{"key":"…","role":"agent"},"pickle2":{"key":"…","role":"agent"}}
JHQ_CORS_ORIGINS=https://daily-jh.github.io
JHQ_MAX_UPLOAD_MB=50
JHQ_RATE_PER_MIN=240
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
curl -s http://127.0.0.1:8787/api/health
```

### 4-4. nginx 라우팅

기존 서버가 이미 443 에 떠 있다면 그 server 블록에 새 location 만 추가한다.

```nginx
# 결재·보고·자료실·조직·이벤트 → 새 서비스
location ~ ^/api/(reports|artifacts|agents|events|whoami) {
    proxy_pass         http://127.0.0.1:8787;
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
location = /api/agents        { proxy_pass http://127.0.0.1:8787; proxy_set_header Host $host; }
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

## 6. 화면 연결

1. `https://daily-jh.github.io/jh-hq/` → 우측 상단 **로컬 데모 모드** 버튼 → `AWS 서버 API`
2. Base URL: 기존 서버 주소, `x-api-key`: **대표 키**
3. 저장 후 적용 → 결재함 탭 → `↻ 새로고침`
4. 결재함 상단이 `서버 /api/reports 응답 수신` 이면 연결 완료. 이때 행위자 선택은 서버 인증값으로 잠긴다.

## 7. 데이터·백업·복구

| 항목 | 위치 | 백업 |
|---|---|---|
| 결재·보고·조직·이벤트 | `JHQ_DATA`(기본 `/var/lib/jhq/jhq.json`) | 매일 `cp jhq.json jhq-$(date +%F).json` |
| 원본 파일 | `JHQ_STORAGE`(sha256 파일명) | 같은 볼륨 스냅샷 |

복구: 서비스를 멈추고 `jhq.json` 을 되돌린 뒤 재시작. 손상 파일은 서비스가 읽지 못하면
`jhq.corrupt-<시각>.json` 으로 옆에 보존하고 종료한다(덮어쓰지 않는다). 파일은 sha256 이 이름이라
`jhq.json` 만 되돌려도 원본은 그대로 남는다.

## 8. 보안 체크리스트

- [ ] 키를 저장소·문서·화면에 적지 않았다. `/etc/jhq/upgrade.env` 는 600.
- [ ] CORS 는 `https://daily-jh.github.io` 만. 테스트에서만 `*`.
- [ ] 승인·반려는 `role=owner` 만 (서버가 검사). 화면 버튼 숨김은 보안이 아니다.
- [ ] QA 는 지정 검수자만, 작성자 자체 QA 차단.
- [ ] 업로드 파일명은 basename 만, 저장 키는 sha256 — 경로 탈출 불가.
- [ ] `text/html`, `application/x-sh` 등 실행형 MIME 차단, 50MB 제한.
- [ ] 공개 GitHub 에는 승인된 공개 에셋만. **비공개 원본·대표 자료·사례관리 자료는 올리지 않는다.**
- [ ] Google 은 개인 계정 `3daily89@gmail.com` 만. 기관 계정 `3daily89@osgwc.or.kr` 은 접근·업로드·공유 금지.
- [ ] `/api/artifacts/{id}/download` 접근 로그(`audit`)가 쌓이는지 확인.
- [ ] 외부 공개 전 Git history secret scan.

## 9. 롤백

```bash
sudo systemctl disable --now jhq-upgrade
# nginx 에서 새 location 블록 제거 후
sudo nginx -t && sudo systemctl reload nginx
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
