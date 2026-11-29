---
title: JH-HQ V3.0 일상업무 보고창 — AWS 설치·갱신·되돌리기 안내
date: 2026-11-29
scope: server/install-v3-daily.sh · server/v3/bootstrap_accounts.py · server/v3/install_support.py · server/v3/install_checks.py · server/v3/run.py · server/v3/db_snapshot.py · server/jhq-v3.service · server/jhq-v3-entrypoint.py
status: 샌드박스 설치·갱신·전체 롤백(코드·env·유닛·DB·Caddy)·순서 검증 테스트 통과 (AWS 실서버 실행은 대표 승인 후)
---

# 일상업무 보고창(V3) — AWS 설치·갱신 안내

화면(`https://daily-jh.github.io/jh-hq/` → **📋 일상업무 보고**)은 이미 운영에 올라가 있고,
서버 쪽 V3 API(`127.0.0.1:8789`)만 아직 없다. 이 스크립트가 그 서버 부분을 설치하거나,
이미 있는 V3 설치를 **지우지 않고 갱신**한다.

## 설치 — 검수 커밋으로 고정해서 받는다

```bash
cd /tmp && rm -rf jh-hq && \
  git clone --depth 1 --branch v3-daily-install-20261129 https://github.com/daily-jh/jh-hq.git && \
  sudo bash jh-hq/server/install-v3-daily.sh
```

- **검수 태그를 지정해** 받는다(`--branch v3-daily-install-20261129`). 태그 없이 `--depth 1` 로 받으면
  이력이 1개뿐이라 "이 스크립트를 마지막으로 바꾼 커밋 = HEAD" 가 되어 **미검수 main 최신이 설치될 수 있다.**
  그래서 스크립트는 얕은 클론에서 검수 태그를 확인할 수 없으면 **중단하고 `--ref <SHA>` 를 요구**한다.
- 먼저 무엇을 할지 보려면 `--dry-run`(아무것도 바꾸지 않는다). 시작할 때 실제 설치 SHA 와 라벨을 출력한다.
- 이미 받아 둔 저장소가 있으면: `git fetch --tags && sudo bash server/install-v3-daily.sh`.

## 이미 V3 가 설치돼 있는 경우 (`/opt/jhq-v3` 존재)

- **지우지 않는다.** 바꾸기 전 상태를 통째로 백업하고 갱신한다.
  ```
  /var/backups/jhq-v3/install-<시각>/
      BACKUP.txt      ← 이 백업이 무엇을 담았는지(경로·시각)
      code/           ← 기존 /opt/jhq-v3 전체
      v3.env          ← 기존 /etc/jhq/v3.env
      unit.service    ← 기존 /etc/systemd/system/jhq-v3.service
      v3.sqlite3      ← staging DB 스냅샷(SQLite backup API — 실행 중에도 일관)
      caddy.caddy     ← 기존 /etc/caddy/jhq-routes.caddy
  /var/backups/jhq-v3/last-good   ← 되돌릴 기준 시각(설치가 **성공**했을 때만 갱신)
  ```
  최근 5개만 남기고 오래된 것은 지운다. `/etc/jhq/upgrade.env` 는 읽기만 한다.
- `/opt/jhq-v3` 안의 **관리 대상이 아닌 파일**(가상환경·자체 데이터·로그 등)은 갱신 후에도 그대로 살려 둔다.
- `/etc/jhq/v3.env` 는 **덮어쓰지 않는다**. 없는 변수만 보충하고 기존 키는 유지한다.
- 이미 `active`/`suspended`/`retired` 로 기록된 계정 상태는 함부로 바꾸지 않는다(`suspended`·`retired` 는 `--force` 없이는 유지).

## 계정 초기화와 키 (중요)

- 초기화(`python3 -m v3.bootstrap_accounts`)는 **키 증거가 있는 계정만** `active` 로 올린다.
  키 출처: 기존 `/etc/jhq/v3.env` → 기존 `:8788` `/etc/jhq/upgrade.env`(`JHQ_KEY_*`, `JHQ_KEYS`) → 설치가 발급.
- **설치가 새로 발급한 키**는 '그 사람이 실제로 쓰는 키'라는 증거가 아니므로 `gpt`·`notion`·`gemini` 는
  `active` 로 올리지 않는다(`skipped_unverified_key`). 예외는 대표 승인 범위의 **`jihun`·`pickle1`·`pickle2`** 뿐이고,
  그 경우도 결과에 `(새로 만든 키)` 로 표시한다. 지난 실행이 만든 키도 계속 '검증 전'으로 취급한다.
- 새로 만든 키는 `/etc/jhq/v3.keys.generated`(600, root)에만 적고 경로만 안내한다. 값은 화면·로그·DB에 남기지 않는다.
  ```bash
  sudo cat /etc/jhq/v3.keys.generated   # 앱의 x-api-key 칸/각 서비스 설정에 넣는다
  ```
- 같은 키를 두 사람이 쓰거나 16자 미만이면 **아무것도 쓰지 않고 중단**한다(rc=2). 역할 키가 `LEGACY_API_KEY` 와
  같은 값이면 **legacy 공용키만 v3.env 에 넣지 않고 경고를 남긴 뒤 계속한다**(rc=0, 역할 키는 그대로 쓴다).

## 하는 일

| 단계 | 내용 |
|---|---|
| 코드 | **검수 태그** 커밋을 `git archive` 로 임시 디렉터리에 받아 문법·import(+pytest) 검사 후 `/opt/jhq-v3.new` → 원자적 교체 |
| 백업 | 위 `install-<시각>/` (코드·env·유닛·DB·Caddy). 복사·**DB 스냅샷** 실패는 숨기지 않고, 아무것도 바꾸지 않은 채 중단 |
| 계정 | 실제 키가 확인된 계정만 `active`, 새로 발급한 키뿐인 협업 계정은 보류 |
| env | 기존 값 보존, 없는 변수만 보충 |
| 서비스 | 비특권 `jhqv3`(홈 없음), `/opt/jhq-v3` 750 · staging 750 · v3.env 600 · `systemctl enable` + `restart` |
| Caddy | 스니펫 백업 후 `/api/daily/*`·`/api/rooms/daily/*` 만 `127.0.0.1:8789` 로 보내는 블록 삽입(멱등, matcher 이름 기준). 시작 전 `caddy validate` 로 기존 설정도 확인 |
| 검증 | local/public 에서 대표·피클1·피클2 whoami·contract·GET·POST, 협업 계정 보고 403, 익명 401, legacy 조회 200·쓰기 403, CORS 204, 기존 :8787/:8788 회귀. **하나라도 어긋나면 자동 롤백 후 non-zero** |

## 되돌리기 — 전체 복원

```bash
sudo bash /opt/jhq-v3/install-v3-daily.sh --rollback              # last-good 기준
sudo bash /opt/jhq-v3/install-v3-daily.sh --rollback --stamp 20261129T140406Z   # 특정 백업
```

**git 저장소가 아니어도 동작한다**(설치본 디렉터리에서 그대로 실행). Caddy 설정이 깨져 있어도 롤백은 막히지 않는다.
순서를 지킨다(복원이 재시작보다 먼저).

1. **Caddy** 라우팅 복원 + `systemctl reload caddy` — 공개 경로부터 정상으로
2. 서비스 정지(`systemctl stop jhq-v3`)
3. **코드** 복원 → **systemd 유닛** 복원 → **`/etc/jhq/v3.env`** 복원 → **staging DB** 복원(`-wal`/`-shm` 포함, 계정 상태 포함)
4. `systemctl daemon-reload` → `systemctl restart jhq-v3`

설치 전에 없던 것은 되살리지 않는다(첫 설치 실패면 새로 만든 유닛은 `disable` 후 삭제, 코드·DB도 정리).
검증 실패 시 스크립트가 위 순서로 **자동** 수행하고 non-zero 로 끝난다.

- **복원이 하나라도 실패하면 롤백은 non-zero 로 끝나고 `롤백 완료` 를 출력하지 않는다**(`롤백 불완전 — 복원 실패 N건: …`).
  성공 문구만 믿지 말고 종료 코드를 확인한다.
- 코드 복원이 실패하면 부분 복원본을 버리고 롤백 직전 코드로 되돌리되, **그 코드로 서비스를 다시 올리지 않는다**.
- 백업 시점에 DB가 없었던 경우(`BACKUP.txt` 의 `db_was_present=0`)에만 롤백이 staging DB를 지운다.
  스냅샷이 없거나 유무를 알 수 없으면 **DB를 지우지 않고** 그대로 둔다(수동 확인).
- `--rollback` 도 root 로만 실행된다(설치와 같은 검사).

## 확인

```bash
systemctl status jhq-v3
journalctl -u jhq-v3 -n 50 --no-pager
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8789/api/health          # 200
# v3.env 는 600 root 라 root 로 실행한다
sudo env PYTHONPATH=/opt/jhq-v3 /usr/bin/python3 -m v3.install_checks \
  --env-file /etc/jhq/v3.env --local http://127.0.0.1:8789 --public https://15-165-23-228.sslip.io
```

설치 뒤 사이트의 **📋 일상업무 보고** 탭 배지가 `서버 연결됨` 으로 바뀐다.

## 건드리지 않는 것

- `:8787` office-api · `:8788` jhq-upgrade · `:8765` 토스 · Tailscale 설정. `/etc/jhq/upgrade.env` 는 읽기만 한다.
- `/var/lib/jhq/` 직하 운영 JSON/artifacts. V3 DB 는 `/var/lib/jhq/staging/` 에만 만든다.
- 보류 중인 V3 이미지·모션(`v3/office-motion`, #274). 이 스크립트는 `main` 의 `server/v3` 만 설치한다.

## 알아 둘 점

- V3 는 `JHQ_V3_ENV=production` 기동을 거부한다(스테이징만). 이 설치도 staging DB 로 뜬다.
- `--no-caddy` 로 Caddy 를 건드리지 않으면 공개 검증을 생략한다(권장하지 않음).
- 설치 검증은 daily 방에 `[설치 점검]` note 를 남긴다(멱등키 고정 — 재실행해도 늘지 않는다). 보고창 UI에 보인다.
- 테스트 전용 스위치(운영에서는 쓰지 않는다):
  `JHQ_V3_INSTALL_SELFTEST_FAILURE=1` — 검증을 일부러 실패시켜 자동 롤백을 확인하고,
  DB 복원 여부를 볼 표식(`selftest.rollback_marker`)을 남긴다.
  `JHQ_V3_ORDER_LOG=<파일>` — 복원·재시작 순서를 파일로 남긴다.
  `JHQ_V3_SANDBOX_CADDY=1` — `--sandbox` 에서도 Caddy 단계를 모의 실행한다.
  `JHQ_V3_DB_SNAPSHOT_FAILURE=1` — DB 스냅샷 실패를 강제해 '변경 전 중단'을 확인한다.
  `JHQ_V3_ALLOW_NONROOT=1` — 비루트에서 root 검사를 건너뛴다(테스트 전용).
