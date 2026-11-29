---
title: 비서실 서버 연결·진단 가이드 (401 · 키 교체 · 브라우저 회귀)
date: 2026-11-29
applies_to: https://daily-jh.github.io/jh-hq/ · AWS :8787(Node) / :8788(jhq-upgrade) · Caddy 2.11.9
related: docs/aws-integration-checklist.md · docs/aws-server-upgrade-guide.md
---

# 연결·진단 가이드

화면(정적 페이지) → Caddy(443) → 두 서버라는 구조를 먼저 잡으면 401 의 절반은 원인이 바로 보인다.

```
브라우저  https://daily-jh.github.io/jh-hq/
   │  x-api-key: (설정 모달의 키 하나)
   ▼
Caddy 443  ── /api/state · /api/messages · /api/tasks · PATCH /api/agents/{id} → :8787 (Node, 구 공용키)
           ── /api/reports · /api/artifacts · /api/events · /api/sync-outbox · /api/whoami
              · GET/POST /api/agents → :8788 (Python, 역할키 + LEGACY_API_KEY)
```

**핵심 두 가지**
1. `/api/state` 는 **:8787** 이고, :8787 은 **구 공용키만** 안다. 신 역할키(`JHQ_KEY_*`)를 넣으면 401 이다.
2. `/api/reports` 는 **:8788** 이고, 역할키(쓰기 가능) 또는 `LEGACY_API_KEY`(읽기 전용)를 받는다.
   → 화면 키 한 칸으로 둘을 동시에 만족시킬 수 없다. 이중 키 지원은 `docs/aws-integration-checklist.md` ②-1.

## 401 원인 구분표

| 보이는 증상 | 원인(추정) | 1분 확인 | 조치 |
|---|---|---|---|
| 연결 테스트 401, 문구에 “키 종류” 안내 | **신 역할키를 화면에 넣음** — `/api/state` 는 :8787 이라 역할키 불가 | `curl -s -o /dev/null -w '%{http_code}\n' -H "x-api-key: $KEY" https://<도메인>/api/state` → 401, 같은 키로 `:8788/api/whoami` → 200 이면 확정 | 화면은 구 공용키로. 역할키는 신규 API 전용 |
| 연결 테스트 401, 두 경로 모두 401 | 오타·앞뒤 공백·키 회전 후 옛 키 | `whoami` 두 서버 모두 401 | 키 다시 입력(붙여넣기 후 공백 제거) |
| 연결은 되는데 **상신/승인 403** | 화면이 **구 공용키**로 연결됨 → 신규 경로에서 `legacy`(읽기 전용) | `whoami` 가 `role=legacy` | 화면 이중 키 지원(②-1) 후 역할키 사용. 그 전엔 API/curl 로 상신 |
| 결재함이 “파일 카탈로그” 로 폴백 | Caddy 라우팅 미적용 → `/api/reports` 404 | `curl -s -o /dev/null -w '%{http_code}\n' https://<도메인>/api/reports` → 404 | Caddy import(④-1 승인 후) |
| 401 은 아닌데 **CORS** 오류 | 허용 origin/헤더 불일치 | 브라우저 콘솔 `Access-Control-Allow-Headers` | `JHQ_CORS_ORIGINS=https://daily-jh.github.io`, 프록시면 same-origin 이라 불필요 |
| 간헐적 401·끊김 | 프록시가 `x-api-key` 헤더를 지움 | `curl -v` 로 헤더 확인 | Caddy `reverse_proxy` 는 헤더를 그대로 전달. 중간 프록시 점검 |

> 키 값을 화면 캡처·채팅·이슈·커밋에 남기지 않는다. 확인은 위처럼 **상태코드와 `actor`/`role` 만** 본다.

## 수동 진단 3줄

```bash
curl -s -o /dev/null -w 'state   %{http_code}\n' -H "x-api-key: $KEY" https://<도메인>/api/state
curl -s -o /dev/null -w 'reports %{http_code}\n' -H "x-api-key: $KEY" https://<도메인>/api/reports
curl -s -H "x-api-key: $KEY" https://<도메인>/api/whoami    # {"actor":"legacy","role":"legacy"...} 등
```

| state | reports | whoami | 해석 |
|---|---|---|---|
| 200 | 200 | `owner`/`agent` | 정상(역할키가 :8787 에도 통하는 별도 구성이거나, 같은 공용키를 쓰는 상태) |
| 401 | 200 | `agent` | 역할키 — 화면 연결(`/api/state`)만 구 공용키가 필요 |
| 200 | 200 | `legacy` | 공용키 — 읽기 정상, 쓰기는 403 |
| 200 | 404 | `legacy` | Caddy 라우팅 전 — 결재함은 카탈로그 폴백 |
| 401 | 401 | 401 | 키 오류 |

## 안전한 키 교체 (요약)

1. **지우지 말고 더한다** — `LEGACY_API_KEY=<기존 공용키>` 를 `/etc/jhq/upgrade.env` 에 추가하고 재시작. 기존 :8787·MCP·브라우저는 그대로 동작한다.
2. 새 역할키를 같은 파일에 추가(기존 키 유지) → 재시작 → `whoami` 로 `actor` 확인.
3. 클라이언트를 **하나씩** 역할키로 전환(피클1 → 피클2 → GPT → Claude → Notion → Gemini). 각 전환 직후 `whoami`·`/api/reports` 200 확인.
4. 브라우저는 이중 키 지원 전까지 구 공용키 유지.
5. 전부 확인된 뒤에만 구 공용키를 legacy(읽기 전용)로 남기거나 제거.

되돌리기: 문제가 생긴 클라이언트만 공용키로 되돌리면 된다. 서버 키를 한 번에 회수하는 단계는 마지막에만 둔다.
자세한 표는 체크리스트의 “안전한 키 교체 · 기존 MCP 무중단 마이그레이션”.

## 서버 쪽 확인(SSH, 키 값 없이)

```bash
sudo systemctl status jhq-upgrade --no-pager | head -5      # active (running)
curl -s http://127.0.0.1:8788/api/health                    # {"ok":true,"keys":7,"legacy":true,...}
sudo journalctl -u jhq-upgrade -n 30 --no-pager             # WARN: LEGACY_API_KEY 중복/짧음 등
grep -c '' /etc/jhq/upgrade.env                             # 파일 존재·권한만 확인(내용 출력 금지)
sudo ls -l /var/backups/jhq | tail -3                       # 최근 백업
```

`WARN LEGACY_API_KEY 가 … 역할 키와 같아 공용키 호환을 끕니다` 가 보이면 그 키는 역할키로만 동작한다.
`WARN 활성 역할 키가 없습니다` 면 env 파일 경로/변수명을 확인한다.

## 브라우저 회귀 테스트 (배포 직후 5분)

체크리스트의 “기존 브라우저 연결 회귀 테스트” 10개 항목을 그대로 쓴다. 자동화는 `tools/e2e-server-test.py` 의 UI 절이 대표·검수자 두 세션으로 같은 흐름(연결 → 상신 → QA → 승인)을 확인한다.

## 하지 말 것

- 주소창 `#api_key=…` 링크를 공유하지 않는다(저장 후 해시는 자동 삭제되지만, 링크 자체에 키가 있다).
- `:8788` 을 방화벽에서 직접 열지 않는다 — Caddy 경유만.
- `:8765`(토스)와 Tailscale 설정을 이 작업과 함께 바꾸지 않는다.
