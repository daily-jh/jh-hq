---
title: JH-HQ V3.0 일상업무 보고창 — AWS 설치·갱신·되돌리기 안내
date: 2026-11-29
scope: server/install-v3-daily.sh · server/v3/bootstrap_accounts.py · server/v3/install_support.py · server/v3/install_checks.py · server/v3/run.py · server/jhq-v3.service · server/jhq-v3-entrypoint.py
status: 로컬 샌드박스 설치·재실행·자동 롤백 테스트 통과 (AWS 실서버 실행은 대표 승인 후)
---

# 일상업무 보고창(V3) — AWS 설치 안내

화면(`https://daily-jh.github.io/jh-hq/` → **📋 일상업무 보고**)은 이미 운영에 올라가 있고,
서버 쪽 V3 API(`127.0.0.1:8789`)만 아직 없다. 이 스크립트가 그 서버 부분을 한 번에 설치한다.

## 한 줄 실행

```bash
cd /tmp && rm -rf jh-hq && git clone --depth 1 https://github.com/daily-jh/jh-hq.git && \
  sudo bash jh-hq/server/install-v3-daily.sh
```

먼저 무엇을 할지 보려면 `--dry-run` 을 붙인다(아무것도 바꾸지 않는다).
설치 커밋은 `v3-daily-install-20261129` 태그로 고정돼 있고, 스크립트가 시작할 때 그 SHA 를 출력한다.

## 하는 일

| 단계 | 내용 |
|---|---|
| 코드 | 저장소에 박아 둔 **검수 태그**(`v3-daily-install-20261129`)가 가리키는 커밋을 `git archive` 로 임시 디렉터리에 풀고 문법·import(+pytest) 검사. `--ref <SHA>` 로 커밋 고정 가능. 태그가 없으면 이 스크립트를 마지막으로 바꾼 커밋을 쓴다(main 최신을 그대로 따라가지 않는다) |
| 계정 | `python3 -m v3.bootstrap_accounts` — 실제 역할 키가 env 에 있는 계정만 `active`. 새 SQLite 가 `candidate` 라 피클1·피클2가 403 이 되던 문제 해소 |
| env | `/etc/jhq/v3.env` 가 있으면 **덮어쓰지 않는다**. 없는 변수만 보충하고, 역할 키는 기존 v3.env → 기존 :8788 `/etc/jhq/upgrade.env`(`JHQ_KEY_*`) → 새로 생성 순 |
| 서비스 | 비특권 사용자 `jhqv3`(홈 없음)로 `jhq-v3.service`. `/opt/jhq-v3` 750, `/var/lib/jhq/staging` 750, `/etc/jhq/v3.env` 600 · `systemctl enable` + `restart` |
| 교체 | `/opt/jhq-v3/v3.new` → 기존 코드는 `/var/backups/jhq-v3/code-<시각>/` 로 백업 → 원자적 `mv` |
| Caddy | `/etc/caddy/jhq-routes.caddy` 백업 후 `/api/daily/*`·`/api/rooms/daily/*` 만 `127.0.0.1:8789` 로 보내는 블록 삽입(멱등). `caddy validate` 실패 → 원본 즉시 복원 |
| 검증 | local/public 에서 대표·피클1·피클2 whoami·contract·GET·POST, gpt 보고 403, 익명 401, legacy 403, CORS 204, 기존 :8787/:8788 회귀. **하나라도 어긋나면 자동 롤백 후 non-zero** |

## 키 처리

- 키 **값**은 화면·로그·DB·감사이벤트에 남기지 않는다(이름·길이만).
- 기존 :8788 키(`JHQ_KEY_PICKLE1` 등)를 그대로 복사하므로, 앱에 이미 넣어 둔 `x-api-key` 가 보고창에도 그대로 통한다.
- 새로 만든 키가 있으면 `/etc/jhq/v3.keys.generated`(600, root)에만 적고 경로를 알려 준다.
  ```bash
  sudo cat /etc/jhq/v3.keys.generated   # 앱의 x-api-key 칸/각 서비스 설정에 넣는다
  ```
- 같은 키를 두 사람이 쓰거나, 역할 키가 `LEGACY_API_KEY` 와 같거나, 16자 미만이면 **아무것도 쓰지 않고 중단**한다.

## 확인

```bash
systemctl status jhq-v3
journalctl -u jhq-v3 -n 50 --no-pager
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8789/api/health          # 200
sudo -u jhqv3 python3 -m v3.install_checks --env-file /etc/jhq/v3.env --local http://127.0.0.1:8789 --public https://15-165-23-228.sslip.io 2>/dev/null || true
```

설치 뒤 사이트의 **📋 일상업무 보고** 탭 배지가 `서버 연결됨` 으로 바뀐다.

## 되돌리기

```bash
sudo bash /opt/jhq-v3/install-v3-daily.sh --rollback     # 직전 설치본·Caddy 원본으로
```

- 자동 롤백: 검증 실패 시 Caddy 원본 복원 + `systemctl reload caddy` + 코드 복원 + `restart`.
- 백업 위치: `/var/backups/jhq-v3/` (`code-<시각>/`, `caddy-<시각>.caddy`, `v3.env-<시각>`, `last-good`).

## 건드리지 않는 것

- `:8787` office-api · `:8788` jhq-upgrade · `:8765` 토스 · Tailscale 설정. `/etc/jhq/upgrade.env` 는 읽기만 한다.
- `/var/lib/jhq/` 직하 운영 JSON/artifacts. V3 DB 는 `/var/lib/jhq/staging/` 에만 만든다.
- 보류 중인 V3 이미지·모션(`v3/office-motion`, #274). 이 스크립트는 `main` 의 `server/v3` 만 설치한다.

## 알아 둘 점

- V3 는 `JHQ_V3_ENV=production` 기동을 거부한다(스테이징만). 이 설치도 staging DB 로 뜬다.
- `--no-caddy` 로 Caddy 를 건드리지 않으면 공개 검증을 생략한다(권장하지 않음).
- 테스트 전용: `JHQ_V3_INSTALL_SELFTEST_FAILURE=1` 은 검증을 일부러 실패시켜 자동 롤백을 확인하는 스위치다. 운영에서는 쓰지 않는다.
