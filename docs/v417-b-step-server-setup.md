# V4.17 B단계 — AWS 비서실 서버 확장 패키지

A단계(화면·감시)는 서버를 바꾸지 않는다. 이 문서는 **역할이 서버에서 실제로 인식되게** 만드는 B단계 작업을 지훈 님이 AWS에서 그대로 실행할 수 있게 정리한 것이다.

- 대상 서버: `https://15-165-23-228.sslip.io` (단일 호스트, Caddy 뒤에 :8787 · :8788 · :8789)
- 하는 일 3가지
  1. 편제 18직무를 `POST /api/agents`(:8788)로 **가상 에이전트** 등록
  2. Caddy 에 V3(:8789) 경로 라우팅 추가 — 역할 명부·영수증·수신확인·검수방·직급
  3. 역할별 전용 API 키(`JHQ_KEY_*`) 발급·교체 절차
- **하지 않는 것**: 메시지/task 스키마 변경, :8787 소스 수정, 기존 `/api/daily` 라우팅 변경, 토스(:8765) 손대기

> 이 문서의 명령은 모두 **대표 승인 후** 실행한다. 키는 셸 기록·PR·채팅에 남기지 않는다.

---

## 0. 사전 확인

```sh
H=https://15-165-23-228.sslip.io
curl -s -o /dev/null -w 'state %{http_code}\n'  $H/api/state        # 401/200 — :8787 살아 있음
curl -s -o /dev/null -w 'agents %{http_code}\n' $H/api/agents       # 401 — :8788 살아 있음(키 필요)
curl -s -o /dev/null -w 'v3daily %{http_code}\n' $H/api/daily/summary  # 401 — :8789 살아 있음
curl -s -o /dev/null -w 'v3agents %{http_code}\n' $H/api/v3/agents  # 지금은 404
sudo systemctl status jhq-upgrade jhq-v3 --no-pager | head -20
```

지금 상태(2026-11-30 진단 기준): `/api/v3/agents`·`/api/org/ranks` = **404**(Caddy 가 열지 않음), `/api/agents` = 계정 7명만.

## 1. 18직무 등록 (한 줄)

편제 단일 출처(`assets/org/roster.json`)를 그대로 읽어 18개를 올린다. 스크립트는 저장소에 있다: `server/register-virtual-agents.py`.

```sh
# 1-A. 미리보기(쓰지 않음)
cd ~/jh-hq && git pull
python3 server/register-virtual-agents.py --base-url https://15-165-23-228.sslip.io

# 1-B. 실제 등록 + 확인
read -rsp 'JHQ_KEY_JIHUN: ' JHQ_KEY_JIHUN; echo; export JHQ_KEY_JIHUN
python3 server/register-virtual-agents.py --base-url https://15-165-23-228.sslip.io --apply --verify
unset JHQ_KEY_JIHUN
```

기대 결과: 18줄 `ok <역할id> → virtual/<계정>` 뒤 `서버 명부 25명 · 이번 대상 누락 0건`
(계정 7 + 가상 18 = 25. `POST` 는 대표(owner) 키만 허용하며, 같은 값을 다시 올려도 안전하다.)

등록 필드(역할당):

```json
{"id":"pickle1.deploy","parent_id":"pickle1","kind":"virtual","name":"배포","role":"배포",
 "capabilities":["CI","릴리스 기록"],"concurrency":2,"connection_status":"waiting"}
```

- `concurrency: 2` 는 **가안**이다. 대표가 정하면 스크립트 상단 `CONCURRENCY` 를 고쳐 다시 돌린다.
- `connection_status:"waiting"` 으로 올린다. 실제 연결 여부는 서버가 키 활동으로 판정한다(화면은 이 값을 그대로 읽는다).
- 부분 등록: `--only pickle1.deploy,claude.api`

## 2. Caddy 라우팅 추가

파일: `server/caddy-v417-v3.snippet`

```sh
sudo cp server/caddy-v417-v3.snippet /etc/caddy/jhq-v417-v3.caddy
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%Y%m%d%H%M)
sudoedit /etc/caddy/Caddyfile     # 사이트 블록({ ... }) 안에 한 줄:  import /etc/caddy/jhq-v417-v3.caddy
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

열리는 경로:

| 경로 | 메서드 | 서비스 | 뜻 |
|---|---|---|---|
| `/api/v3/agents` | GET | :8789 | 역할·계정 명부(영수증 기준) |
| `/api/v3/models` | GET | :8789 | 모델 카탈로그 |
| `/api/messages/{id}/receipts` | GET | :8789 | 메시지별 수신→열람→수락→완료 |
| `/api/messages/{id}/ack` | POST | :8789 | 수신확인 |
| `/api/messages/{id}/seen` | POST | :8789 | 열람 |
| `/api/v3/receipts` | GET | :8789 | 위 영수증의 별칭 경로(없으면 404) |
| `/api/rooms/review/*` | GET/POST | :8789 | 보고·검수방 |
| `/api/org/ranks` | GET | :8789 | 직급 메타(직급≠권한) |
| `/api/v3/worklog` | GET | :8789 | (선택) 역할별 작업시간 원장 — 없으면 404, 화면은 '미집계' |

**중요**: 메시지 컬렉션(`POST /api/messages`)과 `/api/tasks`, `PATCH /api/agents/{id}` 는 :8787 그대로다. 스니펫의 매처는 하위 경로만 잡는다.

검증:

```sh
curl -s -o /dev/null -w 'v3agents %{http_code}\n' $H/api/v3/agents     # 401 (키 없음) — 404 아님
curl -s -o /dev/null -w 'ranks   %{http_code}\n' $H/api/org/ranks      # 401
curl -s -o /dev/null -w 'state   %{http_code}\n' $H/api/state          # 그대로 200/401
curl -s -o /dev/null -w 'daily   %{http_code}\n' $H/api/daily/summary  # 그대로 401
```

키를 넣어 역할 명부가 보이는지:(키는 화면에서 복사해 붙여 넣고, 셸 기록에 남기지 않는다)

```sh
curl -s -H "x-api-key: $JHQ_KEY_PICKLE1" $H/api/v3/agents | head -c 300
curl -s -H "x-api-key: $JHQ_KEY_PICKLE1" $H/api/org/ranks | head -c 300
```

## 3. 역할별 전용 키(`JHQ_KEY_*`) 발급·교체

지금 이 기기(피클1)는 공용키(`pk_xjpm…`)만 쓴다. 공용키는 `/api/whoami` 에서 `legacy` 로 떨어져 **업무 배정·보고창 쓰기가 막힌다**(A단계 진단 ⑧). 역할키가 있어야 "누가 했는지"가 사실이 된다.

### 3-1. 발급

```sh
cd ~/jh-hq
python3 - <<'PY'
import secrets, string
alphabet = string.ascii_letters + string.digits
for actor in ("jihun", "pickle1", "pickle2", "gpt", "notion", "gemini", "claude"):
    print(f"JHQ_KEY_{actor.upper()}={''.join(secrets.choice(alphabet) for _ in range(48))}")
PY
```

- 출력은 **한 번만** 보인다. `/etc/jhq/upgrade.env`(권한 600)에 넣고 셸 기록·PR·채팅에 남기지 않는다.
- 키를 나눠 주는 범위: `jihun`(쓰기·대표), `pickle1`·`pickle2`(보고창 쓰기), 나머지는 **조회 전용**으로 쓰는 것을 권장.
- 같은 키를 두 계정에 쓰면 서버가 거부한다(`bootstrap_accounts` 충돌 검사).

```sh
sudo install -m 600 -o root -g root /dev/null /etc/jhq/upgrade.env.new
sudoedit /etc/jhq/upgrade.env.new      # 위에서 만든 JHQ_KEY_* 줄을 붙여 넣는다
sudo mv /etc/jhq/upgrade.env.new /etc/jhq/upgrade.env
sudo systemctl restart jhq-upgrade
```

### 3-2. V3 보고창 계정 활성화

V3 는 `account_access` 에 증거가 있는 계정만 `active` 로 본다(없으면 403).

```sh
cd ~/jh-hq/server && python3 -m v3.bootstrap_accounts --env-file /etc/jhq/upgrade.env --dry-run
cd ~/jh-hq/server && python3 -m v3.bootstrap_accounts --env-file /etc/jhq/upgrade.env
```

### 3-3. 교체(정기·유출 의심 시)

1. 새 키 생성 → `upgrade.env` 에 `JHQ_KEY_PICKLE1` 을 **새 값으로** 교체(이전 값은 `JHQ_KEY_PICKLE1_OLD` 로 잠시 보관하지 말고 즉시 제거)
2. `sudo systemctl restart jhq-upgrade` → `curl -s -H "x-api-key: <새 키>" $H/api/whoami` 로 `actor=pickle1` 확인
3. 화면(연결 설정)과 감시 스크립트의 키를 새 값으로 바꾼다 — **스크립트에 키를 적어 두지 말고** 환경변수/설정 파일에서 읽게 한다
4. 통과하면 서버에서 이전 키 삭제(이미 위에서 제거됨) · `sudo systemctl restart jhq-v3`

### 3-4. 이 기기에 키를 넣는 곳

- 앱: 연결 설정에서 Base URL + 역할 키 입력(공용키 금지)
- 감시 스크립트: `state/` 밖 비밀 파일 또는 환경변수. **PR·문서·채팅에 키를 쓰지 않는다.**

## 4. B단계 후 화면에서 달라지는 것

| 화면 | 지금 | B단계 후 |
|---|---|---|
| 업무 배정 | 공용키라 `읽기 전용` 배너 | 역할키로 로그인하면 배정·이동 가능 |
| 조직도 '배정 가능' | 계정 6 연결 기준 | `/api/v3/agents` 응답이 있으면 역할 단위 수신 상태까지 반영(없으면 계정 기준 유지) |
| 감시 응답 | 큐를 비우면 사라짐 | `receipts`·`ack` 로 수신→열람→수락→완료가 남아 미응답자가 사실이 됨 |
| 작업시간 순위 | `state/worklog.jsonl`(감시 런) 집계 | `/api/v3/worklog` 가 생기면 서버 원장으로 자동 전환 |

## 5. 되돌리기

```sh
sudo cp /etc/caddy/Caddyfile.bak-YYYYMMDDHHMM /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
# 가상 에이전트 등록 취소는 :8788 에 DELETE 가 없다 → 서버 데이터에서 직접 빼야 한다.
#   (지금은 kind:"virtual" 행이 화면에만 영향. 필요하면 DB 백업 후 제거)
```

## 6. 이 문서가 하지 않은 것

- `:8787` 소스 수정(메시지에 `role` 필드 추가) — 저장소 밖이라 별도 작업
- `POST /api/messages` 의 `sender` 위조 검증 — 서버 코드 밖
- 비용·토큰 상한(C단계) — 대표가 숫자를 정해야 한다
