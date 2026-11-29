#!/usr/bin/env bash
# JH-HQ V3 일상업무 보고창(`daily`) — 안전 설치·갱신·복구 스크립트
#
#   sudo bash server/install-v3-daily.sh                  # 검수 태그(v3-daily-install-20261129) 커밋 설치
#   sudo bash server/install-v3-daily.sh --ref <SHA>      # 특정 커밋으로 고정
#   sudo bash server/install-v3-daily.sh --dry-run        # 계획만 보여 주고 아무것도 바꾸지 않는다
#   sudo bash server/install-v3-daily.sh --no-caddy       # Caddy 라우팅은 건드리지 않는다(공개 검증도 생략)
#   sudo bash server/install-v3-daily.sh --no-tests       # 서버 내 pytest 생략(문법·import 검사는 유지)
#   sudo bash server/install-v3-daily.sh --local-only     # public 헬스체크 생략(권장하지 않음)
#   sudo bash server/install-v3-daily.sh --rollback       # 직전 설치 전 상태로 전부 되돌린다(git 저장소 불필요)
#   sudo bash server/install-v3-daily.sh --sandbox <DIR>  # root·systemd 없이 임시 디렉터리 모의 설치(테스트용)
#
# 무엇을 하는가 (GPT #291 · #297 · #298 피클2 QA 반려 항목 전부 반영)
#   1. 코드: 검수 태그(없으면 이 스크립트를 마지막으로 바꾼 커밋)를 `git archive` 로 임시 디렉터리에 풀어
#      문법·import(가능하면 pytest)를 통과한 뒤 `/opt/jhq-v3.new` → 원자적 교체. 얕은 클론에서 고정 커밋을
#      확인할 수 없으면 **중단**하고 `--ref` 를 요구한다(미검수 main 최신 설치 방지).
#   2. 백업: 바꾸기 전 상태를 통째로 남긴다 — 코드·`/etc/jhq/v3.env`·systemd 유닛·staging DB·Caddy.
#      `/var/backups/jhq-v3/install-<시각>/` + `last-good`(성공 확정 시점에 갱신), 최근 5개 보관.
#      DB 스냅샷이 실패하면 **아무것도 바꾸지 않고 그 자리에서 중단**한다(되돌릴 수 없는 설치는 시작하지 않는다).
#      백업 시점의 DB 유무는 BACKUP.txt 의 `db_was_present` 에 남겨, 롤백이 '스냅샷 없음'을 'DB 없음'으로 오판하지 않는다.
#   3. 계정: 새 SQLite 가 `candidate` 라 피클1·피클2가 403 이 되던 문제를 초기화로 해소하되,
#      **실제 역할 키가 확인된 계정만** active. 설치가 새로 만든 키뿐인 gpt·notion·gemini 는 올리지 않는다
#      (대표 승인 범위 jihun·pickle1·pickle2 만 예외, 결과에 표시).
#      같은 키를 두 계정이 쓰거나 16자 미만이면 중단하고, legacy 공용키가 역할 키와 같은 값이면
#      legacy 공용키만 넣지 않고 경고를 남긴 뒤 계속한다(역할 키는 그대로 쓴다).
#   4. env: `/etc/jhq/v3.env` 가 있으면 덮어쓰지 않는다. 없는 변수만 보충하고, 역할 키는 기존 v3.env →
#      기존 :8788 `/etc/jhq/upgrade.env`(`JHQ_KEY_*`·`JHQ_KEYS`) → 생성 순. 새 키는 `/etc/jhq/v3.keys.generated`(600).
#   5. 서비스: 비특권 `jhqv3`(홈 없음)로 `jhq-v3.service`. `/opt/jhq-v3` 750, staging 750, v3.env 600.
#      `systemctl enable` + `restart`. 이 스크립트가 관리하지 않는 `/opt/jhq-v3` 파일은 지우지 않고 살린다.
#   6. Caddy: 스니펫을 백업한 뒤 보고창 경로만 `127.0.0.1:8789` 로 보내는 블록을 멱등 삽입(문자열 치환 아님).
#      시작 전 `caddy validate` 로 기존 설정도 확인, 삽입 후 실패하면 원본 복원.
#   7. 검증: `v3.install_checks` 로 local/public/기존 경로를 실제 HTTP 코드로 확인한다. 대표·피클1·피클2
#      GET/POST, 금지 권한(403·401), CORS, 기존 :8787/:8788 회귀까지 하나라도 어긋나면 자동 롤백 후 non-zero.
#   8. 롤백 순서: **Caddy 복원·reload → 코드 복원 → 유닛 복원 → env 복원 → DB 복원(‑wal/‑shm 포함)
#      → daemon-reload → restart jhq-v3.** 첫 설치 실패면 새로 만든 유닛은 disable 후 삭제하고 코드도 지운다.
#
# 건드리지 않는 것
#   · 기존 `:8787`(office-api)·`:8788`(jhq-upgrade)·`:8765`(토스)·Tailscale 설정. `/etc/jhq/upgrade.env` 는 읽기만.
#   · 운영 JSON/artifacts(`/var/lib/jhq/` 직하). V3 DB 는 `/var/lib/jhq/staging/` 에만 만든다.
#   · 보류 중인 V3 이미지·모션(`v3/office-motion`, #274). 이 스크립트는 `main` 의 `server/v3` 만 설치한다.
#
# 비밀값
#   · `umask 077`. 키 값은 화면·저널·커밋에 쓰지 않는다. 생성 키는 파일 경로만 안내한다.
#
# 문서: docs/v3-daily-install.md (설치·키 처리·되돌리기·건드리지 않는 것)
#
# 되돌리기
#   · 자동: 검증 실패 시 스크립트가 위 순서로 스스로 되돌린다.
#   · 수동: `sudo bash /opt/jhq-v3/install-v3-daily.sh --rollback`  (git 저장소가 아니어도 동작)
#   · 백업: /var/backups/jhq-v3/install-<시각>/{code/,v3.env,unit.service,v3.sqlite3,caddy.caddy} · last-good
#   · 복원 단계가 하나라도 실패하면 롤백은 **non-zero** 로 끝나고 '롤백 완료' 를 출력하지 않는다.
#     부분 복원된 코드로는 서비스를 다시 올리지 않는다(운영자가 직접 확인해야 한다).
#   · 테스트 전용: `JHQ_V3_INSTALL_SELFTEST_FAILURE=1`(검증 강제 실패 + DB 복원 확인 표식),
#     `JHQ_V3_ORDER_LOG=<파일>`(복원·재시작 순서 기록), `JHQ_V3_SANDBOX_CADDY=1`(샌드박스에서 Caddy 모의),
#     `JHQ_V3_DB_SNAPSHOT_FAILURE=1`(DB 스냅샷 실패 강제), `JHQ_V3_ALLOW_NONROOT=1`(비루트 실행 허용)

set -euo pipefail
umask 077

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." 2>/dev/null && pwd || echo "$SCRIPT_DIR")"

# ── 경로·이름 (테스트에서는 환경변수로 바꾼다) ─────────────────────────────
INSTALL_DIR="${JHQ_V3_INSTALL_DIR:-/opt/jhq-v3}"
INSTALL_USER="${JHQ_V3_INSTALL_USER:-jhqv3}"
INSTALL_GROUP="${JHQ_V3_INSTALL_GROUP:-jhqv3}"
ENV_DIR="${JHQ_V3_ENV_DIR:-/etc/jhq}"
ENV_FILE="${JHQ_V3_ENV_PATH:-$ENV_DIR/v3.env}"
GENERATED_KEYS_FILE="${JHQ_V3_KEYS_FILE:-$ENV_DIR/v3.keys.generated}"
UPGRADE_ENV="${JHQ_V3_UPGRADE_ENV:-$ENV_DIR/upgrade.env}"
SERVICE="${JHQ_V3_SERVICE:-jhq-v3}"
UNIT_FILE="${JHQ_V3_UNIT_FILE:-/etc/systemd/system/$SERVICE.service}"
DB_DIR="${JHQ_V3_DB_DIR:-/var/lib/jhq/staging}"
DB_PATH="${JHQ_V3_DB_PATH:-$DB_DIR/v3.sqlite3}"
BACKUP_DIR="${JHQ_V3_BACKUP_DIR:-/var/backups/jhq-v3}"
CADDY_SNIPPET="${JHQ_V3_CADDY_SNIPPET:-/etc/caddy/jhq-routes.caddy}"
CADDYFILE="${JHQ_V3_CADDYFILE:-/etc/caddy/Caddyfile}"
PUBLIC_BASE="${JHQ_V3_PUBLIC_BASE:-https://15-165-23-228.sslip.io}"
LOCAL_BASE="${JHQ_V3_LOCAL_BASE:-http://127.0.0.1:8789}"
UPGRADE_BASE="${JHQ_V3_UPGRADE_BASE:-http://127.0.0.1:8788}"
OFFICE_BASE="${JHQ_V3_OFFICE_BASE:-http://127.0.0.1:8787}"
PYTHON="${JHQ_V3_PYTHON:-}"
DEFAULT_TAG="${JHQ_V3_DEFAULT_TAG:-v3-daily-install-20261129}"

REF=""
DRY=0
DO_CADDY=1
DO_TESTS=1
LOCAL_ONLY=0
MODE="install"
SANDBOX=""
BACKUP_STAMP_OPT=""

say() { printf '%s\n' "$*"; }
warn() { printf 'WARN %s\n' "$*" >&2; }
die() { printf 'ERROR %s\n' "$*" >&2; exit 1; }
mask() { sed -E 's/[A-Za-z0-9_-]{24,}/***/g'; }

# 복구·재시작 순서를 테스트에서 확인할 수 있게 남긴다(운영에서는 JHQ_V3_ORDER_LOG 가 없으면 아무것도 쓰지 않는다).
step() {
  if [ -n "${JHQ_V3_ORDER_LOG:-}" ]; then printf '%s\n' "$*" >> "$JHQ_V3_ORDER_LOG"; fi
}

# systemctl 래퍼 — 샌드박스·테스트에서는 기록만 하고 실제로 부르지 않는다.
ctl() {
  step "systemctl $*"
  if [ -n "$SANDBOX" ] || [ -n "${JHQ_V3_SYSTEMCTL_DRYRUN:-}" ]; then return 0; fi
  systemctl "$@"
}

caddy_validate() {
  step "caddy validate"
  if [ -n "${JHQ_V3_SYSTEMCTL_DRYRUN:-}" ]; then return 0; fi
  caddy validate --config "$1" >/dev/null 2>&1
}

usage() {
  local line
  while IFS= read -r line; do
    case "$line" in
      "set -euo pipefail") break ;;
      '#!'*) continue ;;
      '#'*) printf '%s\n' "${line#'#' }" ;;
    esac
  done < "$SCRIPT_PATH"
  exit 0
}

while [ $# -gt 0 ]; do
  case "$1" in
    --ref)
      [ $# -ge 2 ] || die "--ref 뒤에 커밋(SHA·태그)을 지정하세요: --ref <SHA>"
      REF="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --no-caddy) DO_CADDY=0; shift ;;
    --no-tests) DO_TESTS=0; shift ;;
    --local-only) LOCAL_ONLY=1; shift ;;
    --rollback) MODE="rollback"; shift ;;
    --sandbox)
      [ $# -ge 2 ] || die "--sandbox 뒤에 디렉터리를 지정하세요: --sandbox <DIR>"
      SANDBOX="$2"; shift 2 ;;
    --public-base)
      [ $# -ge 2 ] || die "--public-base 뒤에 주소를 지정하세요"
      PUBLIC_BASE="$2"; shift 2 ;;
    --stamp)
      [ $# -ge 2 ] || die "--stamp 뒤에 백업 시각을 지정하세요"
      BACKUP_STAMP_OPT="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) die "알 수 없는 옵션: $1 (--help 참고)" ;;
  esac
done

if [ -n "$SANDBOX" ]; then
  if [ -d "$SANDBOX" ]; then
    SANDBOX="$(cd "$SANDBOX" && pwd)"
  else
    mkdir -p "$SANDBOX" && SANDBOX="$(cd "$SANDBOX" && pwd)" || die "샌드박스 디렉터리를 만들 수 없습니다: $SANDBOX"
  fi
  INSTALL_DIR="$SANDBOX/opt/jhq-v3"
  ENV_DIR="$SANDBOX/etc/jhq"
  ENV_FILE="$ENV_DIR/v3.env"
  GENERATED_KEYS_FILE="$ENV_DIR/v3.keys.generated"
  UPGRADE_ENV="$ENV_DIR/upgrade.env"
  UNIT_FILE="$SANDBOX/systemd/$SERVICE.service"
  DB_DIR="$SANDBOX/var/lib/jhq/staging"
  DB_PATH="$DB_DIR/v3.sqlite3"
  BACKUP_DIR="$SANDBOX/var/backups/jhq-v3"
  CADDY_SNIPPET="$SANDBOX/caddy/jhq-routes.caddy"
  CADDYFILE="$SANDBOX/caddy/Caddyfile"
  # 기본은 Caddy 를 건드리지 않는다. 순서·복원 테스트는 JHQ_V3_SANDBOX_CADDY=1 로 켠다.
  if [ -n "${JHQ_V3_SANDBOX_CADDY:-}" ]; then DO_CADDY=1; else DO_CADDY=0; fi
  LOCAL_ONLY=1
  DO_TESTS=0  # 모의 설치가 자체 테스트를 다시 돌리면 재귀가 된다
  JHQ_V3_SYSTEMCTL_DRYRUN="1"
  export JHQ_V3_SYSTEMCTL_DRYRUN
  say "샌드박스 모드: $SANDBOX (root·systemd·caddy·useradd 를 쓰지 않는다)"
fi

WORK_DIR=""
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR"
  fi
}
trap cleanup EXIT

if [ -z "$PYTHON" ]; then
  if [ -x /usr/bin/python3 ]; then PYTHON=/usr/bin/python3; else PYTHON="$(command -v python3 || true)"; fi
fi

# ── 백업·롤백 (정의는 git 검사보다 먼저 — `--rollback` 은 git 저장소 없이도 돌아야 한다) ──
BACKUP_STAMP=""
BACKUP_PATH=""
DB_WAS_PRESENT=0
GENERATED_NOW=0

take_backup() {
  # 바꾸기 **전** 상태를 통째로 남긴다: 코드·env·유닛·DB·Caddy.
  BACKUP_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  BACKUP_PATH="$BACKUP_DIR/install-$BACKUP_STAMP"
  mkdir -p "$BACKUP_PATH" || die "백업 디렉터리를 만들 수 없습니다: $BACKUP_PATH"
  # 빈 디렉터리는 '기존 설치'가 아니다(첫 설치 실패 때 롤백이 빈 코드를 되살리지 않게).
  if [ -d "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    cp -a "$INSTALL_DIR" "$BACKUP_PATH/code" || die "기존 코드 백업 실패(디스크·권한 확인): $INSTALL_DIR"
    step "backup:code"
  fi
  if [ -f "$ENV_FILE" ]; then
    cp -a "$ENV_FILE" "$BACKUP_PATH/v3.env" || die "기존 env 백업 실패: $ENV_FILE"
    step "backup:env"
  fi
  if [ -f "$UNIT_FILE" ]; then
    cp -a "$UNIT_FILE" "$BACKUP_PATH/unit.service" || die "기존 systemd 유닛 백업 실패: $UNIT_FILE"
    step "backup:unit"
  fi
  if [ -f "$CADDY_SNIPPET" ]; then
    cp -a "$CADDY_SNIPPET" "$BACKUP_PATH/caddy.caddy" || die "기존 Caddy 라우팅 백업 실패: $CADDY_SNIPPET"
    step "backup:caddy"
  fi
  if [ -f "$DB_PATH" ]; then
    # 롤백이 '스냅샷 없음'을 '원래 DB 없음'으로 오판해 DB를 지우지 않도록, 백업 시점의 유무를 남긴다.
    DB_WAS_PRESENT=1
    local snapshot_rc=0
    if [ -n "${JHQ_V3_DB_SNAPSHOT_FAILURE:-}" ]; then
      warn "SELFTEST: JHQ_V3_DB_SNAPSHOT_FAILURE 가 설정되어 DB 스냅샷 실패로 처리합니다"
      snapshot_rc=1
    elif "$PYTHON" "$REPO_DIR/server/v3/db_snapshot.py" "$DB_PATH" "$BACKUP_PATH/v3.sqlite3"; then
      snapshot_rc=0
    else
      snapshot_rc=$?
    fi
    if [ "$snapshot_rc" -ne 0 ]; then
      # DB를 되돌릴 수 없는 설치는 시작하지 않는다 — 변경 전에 중단하고 불완전한 백업도 남기지 않는다.
      rm -f "$BACKUP_PATH/v3.sqlite3" 2>/dev/null || true
      rm -rf "$BACKUP_PATH" 2>/dev/null || true
      die "DB 스냅샷 실패 — 롤백으로 되돌릴 수 없는 설치라 여기서 중단합니다(아무것도 바꾸지 않음): $DB_PATH (디스크 여유·DB 권한·lock 을 확인하세요)"
    fi
    step "backup:db"
  fi
  {
    echo "backup_stamp=$BACKUP_STAMP"
    echo "created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "install_dir=$INSTALL_DIR"
    echo "env_file=$ENV_FILE"
    echo "unit_file=$UNIT_FILE"
    echo "db_path=$DB_PATH"
    echo "db_was_present=$DB_WAS_PRESENT"
    echo "caddy_snippet=$CADDY_SNIPPET"
  } > "$BACKUP_PATH/BACKUP.txt"
}

# 롤백: Caddy 복원·reload → 코드 → 유닛 → env → DB → daemon-reload → restart
# 복원 단계가 하나라도 실패하면 **non-zero** 로 끝나고 '롤백 완료' 를 출력하지 않는다.
# 부분 복원된 코드로는 서비스를 다시 올리지 않는다(운영자가 알아야 할 실패를 숨기지 않는다).
RB_FAILED=0
RB_FAILED_STEPS=""

rb_fail() {
  warn "롤백 실패: $1"
  RB_FAILED=$((RB_FAILED + 1))
  RB_FAILED_STEPS="${RB_FAILED_STEPS:+$RB_FAILED_STEPS, }$1"
}

# 백업 시점에 staging DB 가 있었는지(BACKUP.txt). 알 수 없으면 '있었다'로 본다 — DB는 지우지 않는 쪽이 안전하다.
db_was_present_in_backup() {
  local bk="$1" value=""
  if [ -f "$bk/BACKUP.txt" ]; then
    value="$(sed -n 's/^db_was_present=//p' "$bk/BACKUP.txt" 2>/dev/null | tail -n 1)"
  fi
  case "$value" in
    0|1) printf '%s' "$value" ;;
    *) printf '1' ;;
  esac
}

rollback() {
  local reason="${1:-검증 실패}"
  warn "롤백: $reason"
  RB_FAILED=0
  RB_FAILED_STEPS=""
  local bk="$BACKUP_PATH"
  if [ -z "$bk" ] || [ ! -d "$bk" ]; then
    warn "롤백 기준 백업이 없습니다 — 자동 복원할 수 없습니다. 수동 확인이 필요합니다."
    return 1
  fi
  local code_ok=1

  # 1) 공개 경로(Caddy)부터 되돌리고 reload — 사이트가 반쯤 설치된 서비스를 보지 않게.
  if [ -f "$bk/caddy.caddy" ]; then
    if cp -a "$bk/caddy.caddy" "$CADDY_SNIPPET" 2>/dev/null; then
      step "restore:caddy"
      if ! ctl reload caddy; then rb_fail "caddy reload 실패"; fi
    else
      rb_fail "Caddy 라우팅 복원 실패($CADDY_SNIPPET)"
    fi
  fi

  # 2) 서비스 정지 후 파일 복원 (DB 파일을 갈아끼우기 전에 프로세스를 멈춘다).
  ctl stop "$SERVICE" >/dev/null 2>&1 || true

  # 2-1) 코드 — 실패하면 부분 복원본을 버리고 롤백 직전 코드로 되돌린다(그 코드로 재시작하지 않는다).
  rm -rf "$INSTALL_DIR.new" 2>/dev/null || true
  rm -rf "$INSTALL_DIR.rollback" 2>/dev/null || true
  if [ -d "$bk/code" ]; then
    if [ -d "$INSTALL_DIR" ] && ! mv "$INSTALL_DIR" "$INSTALL_DIR.rollback" 2>/dev/null; then
      rb_fail "현재 코드를 롤백 임시본으로 옮기지 못했습니다($INSTALL_DIR)"
      code_ok=0
    fi
    if [ "$code_ok" -eq 1 ]; then
      if cp -a "$bk/code" "$INSTALL_DIR" 2>/dev/null; then
        rm -rf "$INSTALL_DIR.rollback" 2>/dev/null || rmdir "$INSTALL_DIR.rollback" 2>/dev/null || true
        step "restore:code"
      else
        rb_fail "코드 복원 실패 — 이전 코드: $bk/code"
        code_ok=0
        # 부분 복원본(새 코드 + 일부 옛 파일)은 지우고, 롤백 직전 코드로 되돌린다.
        rm -rf "$INSTALL_DIR" 2>/dev/null || true
        if [ -d "$INSTALL_DIR.rollback" ] && mv "$INSTALL_DIR.rollback" "$INSTALL_DIR" 2>/dev/null; then
          warn "부분 복원 코드를 버리고 롤백 직전 코드로 되돌렸습니다 — 이 코드로는 서비스를 올리지 않습니다."
        fi
      fi
    fi
  elif [ -d "$INSTALL_DIR" ]; then
    # 설치 전에 없던 코드 — 지운다. 이 스크립트를 그 디렉터리에서 실행 중이면 파일이 잠겨
    # 삭제가 실패할 수 있으므로, 그때는 이름을 바꿔 설치 경로에서만 치운다(서비스는 뜨지 않는다).
    if rm -rf "$INSTALL_DIR" 2>/dev/null; then
      step "restore:code(원래 없음 → 삭제)"
    elif mv "$INSTALL_DIR" "$INSTALL_DIR.rollback-$BACKUP_STAMP" 2>/dev/null; then
      step "restore:code(원래 없음 → 옮김)"
      warn "코드 디렉터리를 $INSTALL_DIR.rollback-$BACKUP_STAMP 로 옮겼습니다(실행 중인 스크립트 때문에 삭제 불가)"
      warn "설치본이 정리되어 이 스크립트 사본이 사라졌습니다 — 이후 복구는 저장소의 server/install-v3-daily.sh 로 하세요."
    else
      rb_fail "설치 전에 없던 코드를 정리하지 못했습니다($INSTALL_DIR)"
      code_ok=0
    fi
  fi

  # 2-2) systemd 유닛 — 이번 실행에서 새로 만든 유닛이면 disable 하고 지운다(부팅 실패 방지).
  if [ -f "$bk/unit.service" ]; then
    if cp -a "$bk/unit.service" "$UNIT_FILE" 2>/dev/null; then
      step "restore:unit"
    else
      rb_fail "systemd 유닛 복원 실패($UNIT_FILE)"
    fi
  elif [ -f "$UNIT_FILE" ]; then
    ctl disable "$SERVICE" >/dev/null 2>&1 || true
    if rm -f "$UNIT_FILE" 2>/dev/null; then
      step "restore:unit(원래 없음 → disable·삭제)"
    else
      rb_fail "설치 전에 없던 유닛을 지우지 못했습니다($UNIT_FILE)"
    fi
  fi

  # 2-3) env
  if [ -f "$bk/v3.env" ]; then
    if cp -a "$bk/v3.env" "$ENV_FILE" 2>/dev/null; then
      step "restore:env"
    else
      rb_fail "env 복원 실패($ENV_FILE)"
    fi
  fi

  # 2-4) staging DB — ‑wal/‑shm 까지 지우고 스냅샷으로 되돌린다(계정 상태 포함).
  #      스냅샷이 없을 때는 **백업 시점에 DB가 없었던 경우에만** 지운다. 그 외에는 절대 지우지 않는다.
  if [ -f "$bk/v3.sqlite3" ]; then
    rm -f "$DB_PATH-wal" "$DB_PATH-shm" 2>/dev/null || true
    if cp -a "$bk/v3.sqlite3" "$DB_PATH" 2>/dev/null; then
      step "restore:db"
    else
      rb_fail "DB 복원 실패($DB_PATH)"
    fi
  elif [ -f "$DB_PATH" ]; then
    if [ "$(db_was_present_in_backup "$bk")" = "0" ]; then
      rm -f "$DB_PATH-wal" "$DB_PATH-shm" 2>/dev/null || true
      if rm -f "$DB_PATH" 2>/dev/null; then
        step "restore:db(원래 없음 → 삭제)"
      else
        rb_fail "설치 전에 없던 DB를 지우지 못했습니다($DB_PATH)"
      fi
    else
      warn "롤백: 백업에 DB 스냅샷이 없어 staging DB를 그대로 둡니다(지우지 않음) — $DB_PATH"
    fi
  fi

  # 3) **복원이 모두 끝난 뒤에만** 데몬 재적재 → 서비스 재시작.
  ctl daemon-reload
  if [ "$code_ok" -eq 0 ]; then
    ctl stop "$SERVICE" >/dev/null 2>&1 || true
    warn "코드 복원이 실패해 서비스를 다시 올리지 않았습니다 — 수동 복구가 필요합니다."
  elif [ -f "$UNIT_FILE" ] && [ -d "$INSTALL_DIR" ]; then
    ctl restart "$SERVICE" || rb_fail "서비스 재시작 실패"
  else
    ctl disable "$SERVICE" >/dev/null 2>&1 || true
  fi

  # 4) 롤백이 남긴 빈 임시 디렉터리 정리(코드 사본이 없을 때만 지워진다).
  rmdir "$INSTALL_DIR.rollback" 2>/dev/null || true
  rmdir "$INSTALL_DIR.rollback-$BACKUP_STAMP" 2>/dev/null || true

  if [ "$RB_FAILED" -ne 0 ]; then
    warn "롤백 불완전 — 복원 실패 ${RB_FAILED}건: $RB_FAILED_STEPS"
    warn "백업: $bk · 수동 확인 필요: journalctl -u $SERVICE -n 80 --no-pager"
    return 1
  fi
  warn "롤백 완료 — Caddy·코드·유닛·env·DB 를 모두 되돌린 뒤 서비스를 다시 올렸습니다."
  warn "백업: $bk · 원인 로그: journalctl -u $SERVICE -n 80 --no-pager"
  return 0
}

fail_step() { rollback "$1" || true; exit 1; }

# ── 권한 검사 (수동 롤백 포함 — 설치도 롤백도 root 만) ─────
# 예외: `--dry-run`(아무것도 바꾸지 않음), `--sandbox`(임시 디렉터리 모의 설치),
#       테스트용 `JHQ_V3_ALLOW_NONROOT=1`.
require_root() {
  [ "$DRY" -eq 1 ] && return 0
  [ -n "$SANDBOX" ] && return 0
  [ "$(id -u)" -eq 0 ] && return 0
  [ -n "${JHQ_V3_ALLOW_NONROOT:-}" ] && return 0
  return 1
}
if ! require_root; then
  if [ "$MODE" = "rollback" ]; then
    die "root 로 실행해야 합니다: sudo bash $SCRIPT_PATH --rollback"
  fi
  die "root 로 실행해야 합니다: sudo bash server/install-v3-daily.sh"
fi


# ── 수동 롤백 모드 (git 저장소·사전확인 불필요) ───────────
if [ "$MODE" = "rollback" ]; then
  [ -f "$BACKUP_DIR/last-good" ] || die "직전 설치 기록이 없습니다: $BACKUP_DIR/last-good"
  BACKUP_STAMP="$([ -n "$BACKUP_STAMP_OPT" ] && echo "$BACKUP_STAMP_OPT" || cat "$BACKUP_DIR/last-good")"
  BACKUP_PATH="$BACKUP_DIR/install-$BACKUP_STAMP"
  [ -d "$BACKUP_PATH" ] || die "설치 백업이 없습니다: $BACKUP_PATH"
  rollback "수동 롤백 요청(--rollback, 기준 $BACKUP_STAMP)" \
    || die "롤백 실패 — 복원되지 않은 항목이 있습니다(위 WARN 을 확인하고 수동 복구하세요)"
  exit 0
fi

# ── 사전 확인 ──────────────────────────────────────────────
command -v git >/dev/null || die "git 이 필요합니다"
[ -n "$PYTHON" ] && [ -x "$PYTHON" ] || die "python3 를 찾을 수 없습니다(JHQ_V3_PYTHON 로 지정 가능)"

cd "$REPO_DIR"
git rev-parse --git-dir >/dev/null 2>&1 \
  || die "저장소에서 실행해야 합니다: $REPO_DIR (롤백은 --rollback 으로 설치본 디렉터리에서 실행하세요)"

REF_LABEL=""
RESOLVED_SHA=""
resolve_ref() {
  # 함수 안에서 전역(REF_LABEL·RESOLVED_SHA)을 채운다 — `$(...)` 서브셸이면 라벨이 사라진다.
  if [ -n "$REF" ]; then
    REF_LABEL="$REF"
    RESOLVED_SHA="$(git rev-parse --verify --quiet "$REF^{commit}")" \
      || die "커밋을 찾을 수 없습니다: $REF"
    return
  fi
  # 기본값 ①: 검수 태그 — 저장소에 박아 둔 '설치해도 되는 커밋'(main 최신 자동 추종 금지).
  if git rev-parse --verify --quiet "refs/tags/$DEFAULT_TAG^{commit}" >/dev/null 2>&1; then
    REF_LABEL="검수 태그 $DEFAULT_TAG"
    RESOLVED_SHA="$(git rev-parse "refs/tags/$DEFAULT_TAG^{commit}")"
    return
  fi
  # 태그가 없으면 한 번만 받아 본다(얕은 클론 대비).
  if git fetch --quiet --depth 1 origin \
      "refs/tags/$DEFAULT_TAG:refs/tags/$DEFAULT_TAG" >/dev/null 2>&1; then
    REF_LABEL="검수 태그 $DEFAULT_TAG(방금 받음)"
    RESOLVED_SHA="$(git rev-parse "refs/tags/$DEFAULT_TAG^{commit}")"
    return
  fi
  # 기본값 ②(태그가 없을 때): 이 스크립트를 마지막으로 바꾼 커밋.
  # 얕은 클론에서는 이 값이 HEAD 와 같아져 '고정'이 무력화되므로 중단하고 --ref 를 요구한다.
  if [ "$(git rev-parse --is-shallow-repository 2>/dev/null || echo false)" = "true" ]; then
    die "얕은 클론이라 검수 커밋(태그 $DEFAULT_TAG)을 확인할 수 없습니다. 전체 클론을 쓰거나 --ref <SHA> 로 고정하세요."
  fi
  local pinned
  pinned="$(git log -1 --format=%H -- server/install-v3-daily.sh 2>/dev/null || true)"
  if [ -n "$pinned" ]; then
    REF_LABEL="이 스크립트를 마지막으로 바꾼 커밋(검수 태그 없음)"
    RESOLVED_SHA="$pinned"
  else
    REF_LABEL="HEAD(검수 태그 없음)"
    RESOLVED_SHA="$(git rev-parse HEAD)"
  fi
}

resolve_ref
SHA="$RESOLVED_SHA"
[ -n "$SHA" ] || die "설치 커밋을 정하지 못했습니다"
SHORT_SHA="$(git rev-parse --short "$SHA")"
HEAD_SHA="$(git rev-parse HEAD)"
REF_INPUT="$REF_LABEL"

# Caddy 사전 확인 — 코드를 바꾸기 **전에** 막을 수 있는 문제는 여기서 막는다.
caddy_preflight_problem() {
  if [ ! -f "$CADDY_SNIPPET" ]; then
    echo "Caddy 라우팅 파일이 없습니다: $CADDY_SNIPPET (기존 :8787/:8788 라우팅을 먼저 확인하세요)"; return 1
  fi
  if ! grep -qE '^[[:space:]]*route[[:space:]]*\{' "$CADDY_SNIPPET"; then
    echo "$CADDY_SNIPPET 안에 'route {' 블록이 없습니다 — 이 스크립트는 사이트 블록을 새로 만들지 않습니다."; return 1
  fi
  if [ ! -f "$CADDYFILE" ]; then
    echo "Caddyfile 이 없습니다: $CADDYFILE"; return 1
  fi
  if ! grep -q 'jhq-routes.caddy' "$CADDYFILE"; then
    echo "$CADDYFILE 에 'import /etc/caddy/jhq-routes.caddy' 가 없습니다 — 사이트 블록에 한 줄을 추가한 뒤 다시 실행하세요."; return 1
  fi
  if [ -z "${JHQ_V3_SYSTEMCTL_DRYRUN:-}" ] && ! command -v caddy >/dev/null; then
    echo "caddy 명령을 찾을 수 없습니다 — Caddy 설치 상태를 확인하세요"; return 1
  fi
  if ! caddy_validate "$CADDYFILE"; then
    echo "기존 Caddy 설정이 이미 유효하지 않습니다(caddy validate 실패). 먼저 원인을 해결하세요."; return 1
  fi
  return 0
}

if [ "$DO_CADDY" -eq 1 ]; then
  if ! CADDY_PROBLEM="$(caddy_preflight_problem)"; then
    if [ "$DRY" -eq 1 ]; then
      warn "Caddy 사전 확인: $CADDY_PROBLEM"
    else
      die "$CADDY_PROBLEM"
    fi
  fi
fi

say "JH-HQ V3 일상업무 보고창 설치"
say "  저장소   : $REPO_DIR"
say "  고정 커밋: $SHA ($REF_INPUT)"
say "  설치 위치: $INSTALL_DIR  ·  서비스: $SERVICE  ·  DB: $DB_PATH"
say "  env      : $ENV_FILE (기존 값 보존)  ·  백업: $BACKUP_DIR"
if [ "$HEAD_SHA" != "$SHA" ]; then
  warn "현재 체크아웃($HEAD_SHA)과 설치 커밋($SHA)이 다릅니다 — 설치 커밋 기준으로만 진행합니다."
fi

if [ "$DRY" -eq 1 ]; then
  say ""
  say "[계획] 아래를 수행한다(아무것도 바꾸지 않음):"
  say "  1) git archive $SHORT_SHA → 임시 디렉터리, python compileall·import 검사"
  [ "$DO_TESTS" -eq 1 ] && say "  2) python3 -m pytest tests -q (pytest 가 있을 때)"
  say "  3) 사용자 $INSTALL_USER(시스템·홈 없음) 확인/생성, $INSTALL_DIR 750 · $DB_DIR 750"
  say "  4) 백업: $BACKUP_DIR/install-<시각>/{code,v3.env,unit.service,v3.sqlite3,caddy.caddy}"
  say "  5) $ENV_FILE 병합(기존 값 보존, 없는 역할 키만 :8788 env 에서 복사/생성)"
  say "  6) $UNIT_FILE 설치 후 systemctl enable + restart"
  say "  7) python3 -m v3.bootstrap_accounts (실제 역할 키가 있는 계정만 active)"
  say "  8) /opt/jhq-v3 원자적 교체(이전 코드는 백업, 실패 시 자동 롤백)"
  [ "$DO_CADDY" -eq 1 ] && say "  9) $CADDY_SNIPPET 백업 후 보고창 라우팅 삽입 + caddy validate + reload"
  say " 10) local${PUBLIC_BASE:+·public} 검증 — 실패 시 자동 롤백(Caddy→코드→유닛→env→DB→재시작)"
  exit 0
fi

# ── 1) 코드 준비·검증 ─────────────────────────────────────
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jhq-v3-install.XXXXXX")"
SRC_DIR="$WORK_DIR/src"
STAGE_DIR="$INSTALL_DIR.new"
mkdir -p "$SRC_DIR"
say ""
say "[1/8] 코드 준비 — git archive $SHORT_SHA"
git archive --format=tar "$SHA" | tar -x -C "$SRC_DIR" \
  || die "설치 커밋을 풀 수 없습니다: $SHA"
[ -f "$SRC_DIR/server/v3/http_api.py" ] || die "설치 커밋에 server/v3 가 없습니다: $SHA"
if [ -n "$(git status --porcelain server/ 2>/dev/null || true)" ] && [ "$SHA" = "$HEAD_SHA" ]; then
  warn "server/ 에 커밋되지 않은 변경이 있습니다 — 설치에는 커밋된 내용만 쓰입니다."
fi

say "[2/8] 문법·import 검사"
( cd "$SRC_DIR" && PYTHONPATH="$SRC_DIR/server" "$PYTHON" - <<'PY'
import compileall, sys
ok = compileall.compile_dir("server/v3", quiet=1, force=True)
import v3.http_api, v3.daily_room, v3.review_room, v3.registry, v3.bootstrap_accounts
import v3.install_support, v3.install_checks, v3.run
sys.exit(0 if ok else 1)
PY
) || die "staged 코드가 import/compile 을 통과하지 못했습니다"

if [ "$DO_TESTS" -eq 1 ]; then
  if ( cd "$SRC_DIR" && "$PYTHON" -c "import pytest" >/dev/null 2>&1 ); then
    say "[2b/8] 서버 내 테스트 — python3 -m pytest tests -q"
    if ! ( cd "$SRC_DIR" && PYTHONPATH="$SRC_DIR/server" "$PYTHON" -m pytest tests -q >"$WORK_DIR/pytest.log" 2>&1 ); then
      tail -n 30 "$WORK_DIR/pytest.log" | mask >&2 || true
      die "staged 테스트가 실패했습니다 — 설치하지 않습니다(로그: 위 30줄)"
    fi
    say "  테스트 통과"
  else
    warn "pytest 가 없어 서버 내 테스트를 건너뜁니다(문법·import 검사는 통과)"
  fi
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -a "$SRC_DIR/server/v3" "$STAGE_DIR/v3"
cp -a "$SRC_DIR/server/jhq-v3-entrypoint.py" "$STAGE_DIR/run.py"
cp -a "$SRC_DIR/server/jhq-v3.service" "$STAGE_DIR/jhq-v3.service"
cp -a "$SRC_DIR/server/install-v3-daily.sh" "$STAGE_DIR/install-v3-daily.sh"
cp -a "$SRC_DIR/server/v3/staging.env.example" "$STAGE_DIR/staging.env.example"
if [ "$PYTHON" != "/usr/bin/python3" ]; then
  # 유닛은 표준 경로(/usr/bin/python3)를 쓰지만, 이 서버의 python3 가 다른 곳이면 그 경로로 고친다.
  sed -i "s#^ExecStart=/usr/bin/python3 #ExecStart=$PYTHON #" "$STAGE_DIR/jhq-v3.service"
  warn "유닛 ExecStart 파이썬 경로를 $PYTHON 로 맞췄습니다"
fi
find "$STAGE_DIR" -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true

# ── 2) 사용자·디렉터리 ────────────────────────────────────
say "[3/8] 사용자·디렉터리"
if [ -z "$SANDBOX" ]; then
  if ! id -u "$INSTALL_USER" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin --user-group "$INSTALL_USER" \
      || die "시스템 사용자 생성 실패: $INSTALL_USER"
    say "  시스템 사용자 생성: $INSTALL_USER(비특권·홈 없음)"
  else
    say "  시스템 사용자 유지: $INSTALL_USER"
  fi
  INSTALL_GROUP="$(id -gn "$INSTALL_USER")"
  mkdir -p "$INSTALL_DIR" "$DB_DIR" "$ENV_DIR" "$BACKUP_DIR"
  chown root:"$INSTALL_GROUP" "$INSTALL_DIR"
  chown "$INSTALL_USER":"$INSTALL_GROUP" "$DB_DIR"
  chmod 750 "$INSTALL_DIR" "$DB_DIR"
  # /etc/jhq 는 기존 :8788 설정이 있는 디렉터리다 — 소유권·권한을 바꾸지 않는다.
  if [ -f "$CADDY_SNIPPET" ]; then chown root:root "$CADDY_SNIPPET"; chmod 644 "$CADDY_SNIPPET"; fi
else
  mkdir -p "$INSTALL_DIR" "$DB_DIR" "$ENV_DIR" "$BACKUP_DIR"
  INSTALL_GROUP="$(id -gn 2>/dev/null || id -g)"
fi

# ── 3) 백업(코드·env·유닛·DB·Caddy) ───────────────────────
say "[4/8] 기존 설치 백업"
take_backup
say "  백업: $BACKUP_PATH"
[ -f "$BACKUP_PATH/v3.env" ] && say "    · /etc/jhq/v3.env 보존"
[ -f "$BACKUP_PATH/v3.sqlite3" ] && say "    · staging DB 스냅샷 보존"
[ -f "$BACKUP_PATH/unit.service" ] && say "    · 기존 systemd 유닛 보존"
[ -d "$BACKUP_PATH/code" ] && say "    · 기존 /opt/jhq-v3 코드 보존"
[ -f "$BACKUP_PATH/caddy.caddy" ] && say "    · 기존 Caddy 라우팅 보존"

say "[4b/8] v3.env 병합 — 기존 값 보존, 없는 변수만 보충"
ENV_REPORT="$WORK_DIR/env-report.json"
( cd "$STAGE_DIR" && PYTHONPATH="$STAGE_DIR" "$PYTHON" -m v3.install_support env-merge \
    --existing "$ENV_FILE" \
    --defaults "$STAGE_DIR/staging.env.example" \
    --import-env "$UPGRADE_ENV" \
    --out "$ENV_FILE" \
    --keys-out "$GENERATED_KEYS_FILE" \
    --db-path "$DB_PATH" \
    --ensure jihun,pickle1,pickle2,gpt,notion,gemini >"$ENV_REPORT" ) \
  || fail_step "v3.env 병합 실패(충돌·중복 키)"
if [ -z "$SANDBOX" ]; then
  chown root:root "$ENV_FILE"   # systemd 가 root 로 읽는다 — 서비스 계정에는 열지 않는다
  chmod 600 "$ENV_FILE"
fi
"$PYTHON" - "$ENV_REPORT" <<'PY'
import json, sys
report = json.load(open(sys.argv[1], encoding="utf-8"))
if report.get("generated"):
    print("  새로 만든 역할 키: %s → %s (값은 파일에서만 확인)"
          % (", ".join(item["actor"] for item in report["generated"]), report.get("keys_written")))
else:
    print("  역할 키: 기존 env/업그레이드 env 에서 확보(새로 만들지 않음)")
for name in report.get("added", []):
    if name.startswith("JHQ_V3_ROLE_KEY_") or name == "JHQ_V3_LEGACY_API_KEY":
        continue
    print("  보충: %s" % name)
for warning in report.get("warnings", []):
    print("  WARN %s" % warning)
PY
# 이번 실행이 키를 **_새로 만들었는지**를 기록한다(재실행에서 v3.keys.generated 안내를 중복 출력하지 않게).
GENERATED_NOW="$("$PYTHON" - "$ENV_REPORT" <<'PY'
import json, sys
try:
    report = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    print(0)
    raise SystemExit(0)
print(1 if report.get("generated") else 0)
PY
)"
case "$GENERATED_NOW" in 1) ;; *) GENERATED_NOW=0 ;; esac
if [ -f "$GENERATED_KEYS_FILE" ] && [ -z "$SANDBOX" ]; then
  chown root:root "$GENERATED_KEYS_FILE"
  chmod 600 "$GENERATED_KEYS_FILE"
fi

# ── 4) systemd 유닛 ──────────────────────────────────────
say "[5/8] systemd 유닛"
if [ -n "$SANDBOX" ]; then
  mkdir -p "$(dirname "$UNIT_FILE")"
  cp -a "$STAGE_DIR/jhq-v3.service" "$UNIT_FILE" || fail_step "샌드박스 유닛 기록 실패"
  say "  샌드박스: 유닛 파일만 기록($UNIT_FILE), systemctl 생략"
else
  install -m 644 -o root -g root "$STAGE_DIR/jhq-v3.service" "$UNIT_FILE" \
    || fail_step "systemd 유닛 설치 실패: $UNIT_FILE"
  ctl daemon-reload
  ctl enable "$SERVICE" >/dev/null 2>&1 || warn "systemctl enable 실패 — 수동 확인 필요"
  say "  유닛 설치: $UNIT_FILE (enable 완료)"
fi

# ── 5) 코드 교체(원자적) ─────────────────────────────────
say "[6/8] 코드 교체 — 기존 코드는 $BACKUP_PATH/code 에 보존"
chmod -R go-w "$STAGE_DIR" 2>/dev/null || true
if [ -z "$SANDBOX" ]; then
  chown -R root:"$INSTALL_GROUP" "$STAGE_DIR"
  chmod 750 "$STAGE_DIR"
  find "$STAGE_DIR/v3" -type f -name '*.py' -exec chmod 640 {} +
  chmod 750 "$STAGE_DIR/v3"
  if [ -f "$STAGE_DIR/run.py" ]; then chmod 750 "$STAGE_DIR/run.py"; fi
fi
rm -rf "$INSTALL_DIR.old"
if [ -d "$INSTALL_DIR" ]; then mv "$INSTALL_DIR" "$INSTALL_DIR.old" || fail_step "기존 코드 이동 실패"; fi
mv "$STAGE_DIR" "$INSTALL_DIR" || fail_step "새 코드 반영 실패"
rm -rf "$INSTALL_DIR.old"
# 이 스크립트가 관리하지 않는 파일(예: 가상환경·자체 데이터·로그)은 지우지 않고 되살린다.
if [ -d "$BACKUP_PATH/code" ]; then
  for entry in "$BACKUP_PATH/code"/*; do
    [ -e "$entry" ] || continue
    base="$(basename "$entry")"
    case "$base" in
      v3|run.py|INSTALL.json|install-v3-daily.sh|jhq-v3.service|staging.env.example|__pycache__) continue ;;
    esac
    if [ ! -e "$INSTALL_DIR/$base" ]; then
      cp -a "$entry" "$INSTALL_DIR/$base" && step "preserve:unmanaged:$base"
    fi
  done
fi
say "  설치 위치: $INSTALL_DIR (커밋 $SHORT_SHA)"

# ── 6) 계정 초기화 ───────────────────────────────────────
say "[7/8] 계정 초기화 — 실제 역할 키가 있는 계정만 active"
# 설치가 **새로 만든** 키를 쓰는 계정은 active 로 올리지 않는다(대표 승인 범위 3명만 예외).
UNVERIFIED_ACCOUNTS="$("$PYTHON" "$REPO_DIR/server/v3/unverified_actors.py" "$ENV_REPORT")"
BOOTSTRAP_REPORT="$WORK_DIR/bootstrap.json"
set +e
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.bootstrap_accounts \
    --env-file "$ENV_FILE" --db "$DB_PATH" --json \
    --unverified "$UNVERIFIED_ACCOUNTS" >"$BOOTSTRAP_REPORT" 2>"$WORK_DIR/bootstrap.err" )
BOOT_RC=$?
set -e
if [ "$BOOT_RC" -ne 0 ]; then
  mask < "$WORK_DIR/bootstrap.err" >&2 || true
  head -c 2000 "$BOOTSTRAP_REPORT" | mask >&2 || true
  if [ "$BOOT_RC" -eq 3 ]; then
    fail_step "역할 키 증거가 하나도 없습니다 — /etc/jhq/v3.env 또는 /etc/jhq/upgrade.env 의 역할 키를 확인하세요"
  fi
  fail_step "계정 초기화 실패(rc=$BOOT_RC)"
fi
if [ -n "${JHQ_V3_INSTALL_SELFTEST_FAILURE:-}" ]; then
  # 테스트 전용: DB 복원 여부를 확인할 표식을 남긴다(롤백되면 사라져야 한다).
  "$PYTHON" "$REPO_DIR/server/v3/selftest_marker.py" "$DB_PATH" || warn "selftest 표식 기록 실패"
fi
if [ -z "$SANDBOX" ]; then
  chown -R "$INSTALL_USER":"$INSTALL_GROUP" "$DB_DIR"
  chmod 750 "$DB_DIR"
  find "$DB_DIR" -maxdepth 1 -type f -exec chmod 640 {} +
fi
"$PYTHON" - "$BOOTSTRAP_REPORT" <<'PY'
import json, sys
report = json.load(open(sys.argv[1], encoding="utf-8"))
print("  활성화 %s · 유지 %s · 운영자 상태 보존 %s · 새 키라 보류 %s" % (
    report.get("activated", 0), report.get("kept", 0),
    report.get("left_operator_state", 0), report.get("skipped_unverified", 0)))
for entry in report.get("accounts", []):
    mark = " (새로 만든 키)" if entry.get("generated_key") else ""
    print("   - %-8s %s%s" % (entry["account_id"], entry["outcome"], mark))
if report.get("missing"):
    print("  키 없음(등록 안 함): %s" % ", ".join(report["missing"]))
PY

# ── 7) 서비스 시작 ───────────────────────────────────────
say "[8/8] 서비스 시작·재시작"
if [ -n "$SANDBOX" ]; then
  PORT="$("$PYTHON" - <<'PY'
import socket
s = socket.socket()
s.bind(("127.0.0.1", 0))
print(s.getsockname()[1])
s.close()
PY
)"
  LOCAL_BASE="http://127.0.0.1:$PORT"
  JHQ_V3_ENV_FILE="$ENV_FILE" JHQ_V3_API_PORT="$PORT" "$PYTHON" "$INSTALL_DIR/run.py" \
    >"$WORK_DIR/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 50); do
    if "$PYTHON" - "$LOCAL_BASE" <<'PY' >/dev/null 2>&1
import sys, urllib.request
urllib.request.urlopen(sys.argv[1] + "/api/health", timeout=1).read()
PY
    then break; fi
    sleep 0.2
  done
  say "  샌드박스 서버 기동(pid $SERVER_PID, $LOCAL_BASE)"
else
  ctl restart "$SERVICE" || { tail -n 20 "$WORK_DIR"/*.log 2>/dev/null | mask >&2 || true; fail_step "systemctl restart 실패"; }
  for _ in $(seq 1 60); do
    if ctl is-active --quiet "$SERVICE"; then break; fi
    sleep 0.5
  done
  ctl is-active --quiet "$SERVICE" || {
    journalctl -u "$SERVICE" -n 40 --no-pager 2>/dev/null | mask >&2 || true
    fail_step "서비스가 기동하지 않았습니다"
  }
  say "  서비스 활성: $SERVICE"
fi

# ── 8) Caddy 라우팅 ──────────────────────────────────────
if [ "$DO_CADDY" -eq 1 ]; then
  say "[Caddy] 보고창 경로 라우팅"
  [ -f "$CADDY_SNIPPET" ] || fail_step "Caddy 라우팅 파일이 사라졌습니다: $CADDY_SNIPPET"
  ( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_support caddy-insert \
      --file "$CADDY_SNIPPET" ) >"$WORK_DIR/caddy.json" 2>"$WORK_DIR/caddy.err" || {
    # 트레이스백 대신 원인 한 줄만 보여 준다(경로·권한을 바로 알 수 있게).
    awk 'NF && $0 !~ /^Traceback/ && $0 !~ /^  File / && $0 !~ /^    /' "$WORK_DIR/caddy.err" \
      | tail -n 3 >&2 || true
    fail_step "Caddy 라우팅 삽입 실패 — $CADDY_SNIPPET 는 백업에서 복원합니다"
  }
  "$PYTHON" - "$WORK_DIR/caddy.json" <<'PY'
import json, sys
report = json.load(open(sys.argv[1], encoding="utf-8"))
print("  라우팅: %s" % ("삽입함" if report.get("changed") else "이미 있음(변경 없음)"))
PY
  if [ -z "$SANDBOX" ]; then
    if ! caddy_validate "$CADDYFILE"; then
      fail_step "caddy validate 실패 — Caddy 원본을 복원합니다"
    fi
    if ! ctl reload caddy; then
      fail_step "caddy reload 실패"
    fi
    say "  caddy validate·reload 통과"
  fi
fi

# ── 검증 ─────────────────────────────────────────────────
say "[검증] 실제 HTTP 계약 확인"
if [ -n "$SANDBOX" ]; then
  # 샌드박스에는 기존 :8787/:8788 서비스가 없다 — 회귀 항목은 비운다(운영 설치에서는 항상 확인).
  CHECK_ARGS=(--env-file "$ENV_FILE" --local "$LOCAL_BASE" --upgrade "" --office "")
else
  CHECK_ARGS=(--env-file "$ENV_FILE" --local "$LOCAL_BASE" --upgrade "$UPGRADE_BASE" --office "$OFFICE_BASE")
fi
if [ "$LOCAL_ONLY" -eq 1 ] || [ "$DO_CADDY" -eq 0 ] || [ -n "$SANDBOX" ]; then
  CHECK_ARGS+=(--allow-local-only)
else
  CHECK_ARGS+=(--public "$PUBLIC_BASE")
fi
set +e
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_checks "${CHECK_ARGS[@]}" ) \
  >"$WORK_DIR/checks.json" 2>"$WORK_DIR/checks.err"
CHECK_RC=$?
set -e
CHECKED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
"$PYTHON" - "$WORK_DIR/checks.json" <<'PY' || true
import json, sys
try:
    report = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    raise SystemExit(0)
for item in report.get("results", []):
    mark = "OK  " if item.get("ok") else "FAIL"
    print("  %s %-34s %-8s status=%s %s" % (
        mark, item.get("check"), item.get("where"), item.get("status"), item.get("detail") or ""))
print("  합계: %s개 중 실패 %s" % (report.get("total"), report.get("failed")))
PY
if [ -n "${JHQ_V3_INSTALL_SELFTEST_FAILURE:-}" ]; then
  # 테스트 전용: 검증을 일부러 실패시켜 자동 롤백 경로를 실제로 확인한다(운영에서는 쓰지 않는다).
  warn "SELFTEST: JHQ_V3_INSTALL_SELFTEST_FAILURE 가 설정되어 검증 실패로 처리합니다"
  CHECK_RC=1
fi
if [ "$CHECK_RC" -ne 0 ]; then
  mask < "$WORK_DIR/checks.err" >&2 || true
  fail_step "HTTP 검증 실패(rc=$CHECK_RC)"
fi

# ── 성공 확정: last-good·설치 기록 ───────────────────────
printf '%s\n' "$BACKUP_STAMP" > "$BACKUP_DIR/last-good"
step "last-good:$BACKUP_STAMP"
# 최근 5개만 남긴다(전체 코드 사본이라 계속 쌓이면 디스크를 먹는다).
if [ -d "$BACKUP_DIR" ]; then
  ls -1d "$BACKUP_DIR"/install-* 2>/dev/null | sort | head -n -5 | while read -r old; do
    case "$old" in "$BACKUP_PATH") continue ;; esac
    rm -rf "$old"
  done
fi

CHECKS_JSON="$("$PYTHON" - "$WORK_DIR/checks.json" "$CHECKED_AT" <<'PY'
import json, sys
try:
    report = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    report = {}
print(json.dumps({
    "ok": bool(report.get("ok")),
    "total": report.get("total"),
    "failed": report.get("failed"),
    "checked_at": sys.argv[2],
}, ensure_ascii=False))
PY
)"
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_support manifest \
    --out "$INSTALL_DIR/INSTALL.json" --ref "$REF_INPUT" --sha "$SHA" \
    --repo "$(git remote get-url origin 2>/dev/null || echo daily-jh/jh-hq)" \
    --install-dir "$INSTALL_DIR" --env-file "$ENV_FILE" --db-path "$DB_PATH" \
    --keys-file "$([ -f "$GENERATED_KEYS_FILE" ] && echo "$GENERATED_KEYS_FILE" || echo "")" \
    --checks "$CHECKS_JSON" ) >/dev/null || warn "INSTALL.json 기록 실패 — 설치 자체는 완료"

say ""
say "설치 완료 — 커밋 $SHORT_SHA"
say "  서비스: systemctl status $SERVICE"
say "  로그  : journalctl -u $SERVICE -n 50 --no-pager"
say "  기록  : $INSTALL_DIR/INSTALL.json"
say "  백업  : $BACKUP_PATH (되돌리기: sudo bash $INSTALL_DIR/install-v3-daily.sh --rollback)"
if [ "$GENERATED_NOW" -eq 1 ] && [ -f "$GENERATED_KEYS_FILE" ]; then
  say "  새로 만든 역할 키: $GENERATED_KEYS_FILE (600, root) — 앱의 x-api-key 칸에 넣어야 보고창 쓰기가 열립니다."
  say "    확인: sudo cat $GENERATED_KEYS_FILE   (화면·로그에는 값을 남기지 않습니다)"
fi
