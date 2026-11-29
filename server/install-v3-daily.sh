#!/usr/bin/env bash
# JH-HQ V3 일상업무 보고창(`daily`) — 안전 설치·갱신 스크립트
#
#   sudo bash server/install-v3-daily.sh                  # 검수 태그(v3-daily-install-20261129) 커밋 설치
#   sudo bash server/install-v3-daily.sh --ref <SHA>      # 특정 커밋으로 고정
#   sudo bash server/install-v3-daily.sh --dry-run        # 계획만 보여 주고 아무것도 바꾸지 않는다
#   sudo bash server/install-v3-daily.sh --no-caddy       # Caddy 라우팅은 건드리지 않는다(공개 검증도 생략)
#   sudo bash server/install-v3-daily.sh --no-tests       # 서버 내 pytest 생략(문법·import 검사는 유지)
#   sudo bash server/install-v3-daily.sh --local-only     # public 헬스체크 생략(권장하지 않음)
#   sudo bash server/install-v3-daily.sh --rollback       # 직전 설치본·Caddy 원본으로 되돌린다
#   sudo bash server/install-v3-daily.sh --sandbox <DIR>  # root·systemd 없이 임시 디렉터리 모의 설치(테스트용)
#
# 무엇을 하는가 (GPT #291 정적 검수 지적 전부 반영)
#   1. 계정 초기화: 새 SQLite 에 `account_access` 가 비어 피클1·피클2·GPT 가 candidate→403 이 되던
#      문제를 `python3 -m v3.bootstrap_accounts` 로 해소한다. **실제 역할 키가 env 에 있는 계정만**
#      active 로 등록하고(일괄 위조 금지), 키 중복·legacy 공용키 동일값이면 아무것도 쓰지 않고 중단한다.
#   2. env: `/etc/jhq/v3.env` 가 이미 있으면 **덮어쓰지 않고 기존 값을 보존**한다. 없는 변수만 보충하고,
#      역할 키는 (a) 기존 v3.env → (b) 기존 :8788 `/etc/jhq/upgrade.env` 의 `JHQ_KEY_*` → (c) 새로 생성
#      순으로 확보한다. 새로 만든 키만 `/etc/jhq/v3.keys.generated`(600)에 적고 **화면·로그에는 값을 쓰지 않는다.**
#   3. 코드: 검수 커밋을 `git archive` 로 임시 디렉터리에 풀어 문법·import(가능하면 pytest)를 통과한 뒤
#      `/opt/jhq-v3/v3.new` → 기존 코드는 `/var/backups/jhq-v3/` 로 백업 → 원자적 교체. 실패하면 되돌린다.
#   4. 서비스: 비특권 시스템 유저 `jhqv3`(없으면 `useradd --system --no-create-home`)로 `jhq-v3.service`
#      실행. `/opt/jhq-v3` 750, `/var/lib/jhq/staging` 750, `/etc/jhq/v3.env` 600, 모두 jhqv3 그룹.
#      `systemctl enable` + `systemctl restart` — 이미 돌던 프로세스도 반드시 새 코드로 재시작한다.
#   5. Caddy: `/etc/caddy/jhq-routes.caddy` 를 백업한 뒤 보고창 경로(`/api/daily/*`, `/api/rooms/daily/*`)만
#      `127.0.0.1:8789` 로 보내는 블록을 멱등 삽입한다. `caddy validate` 실패 → 원본 즉시 복원 후 종료.
#   6. 검증: `python3 -m v3.install_checks` 로 local/public/기존 경로를 실제 HTTP 코드로 확인한다.
#      대표·피클1·피클2 GET/POST, 금지 권한(403·401), CORS, 기존 :8787/:8788 회귀까지 하나라도 어긋나면
#      Caddy 원본 복원 + `systemctl reload caddy` + 코드 롤백 후 non-zero 종료.
#
# 건드리지 않는 것
#   · 기존 `:8787`(office-api)·`:8788`(jhq-upgrade)·`:8765`(토스)·Tailscale 설정. `/etc/jhq/upgrade.env` 는 **읽기만** 한다.
#   · 운영 JSON/artifacts(`/var/lib/jhq/` 직하). V3 DB 는 `/var/lib/jhq/staging/` 에만 만든다.
#   · `v3/office-motion` 등 보류 중인 V3 이미지·모션 작업(#274). 이 스크립트는 `main` 의 `server/v3` 만 설치한다.
#
# 비밀값
#   · `umask 077`. 키 값은 화면·저널·커밋에 쓰지 않는다. 생성 키는 파일 경로만 안내한다.
#
# 문서: docs/v3-daily-install.md (설치·키 처리·되돌리기·건드리지 않는 것)
#
# 되돌리기
#   · 자동: 위 검증 실패 시 스크립트가 스스로 되돌린다.
#   · 테스트 전용: `JHQ_V3_INSTALL_SELFTEST_FAILURE=1` 이면 검증을 일부러 실패로 처리해
#     자동 롤백 경로를 확인한다(운영에서는 설정하지 않는다).
#   · 수동: `sudo bash server/install-v3-daily.sh --rollback`
#   · 백업 위치: /var/backups/jhq-v3/ (code-<시각>/, caddy-<시각>.caddy, v3.env-<시각>, last-good)

set -euo pipefail
umask 077

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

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

REF=""
DEFAULT_TAG="${JHQ_V3_DEFAULT_TAG:-v3-daily-install-20261129}"
DRY=0
DO_CADDY=1
DO_TESTS=1
LOCAL_ONLY=0
MODE="install"
SANDBOX=""

say() { printf '%s\n' "$*"; }
warn() { printf 'WARN %s\n' "$*" >&2; }
die() { printf 'ERROR %s\n' "$*" >&2; exit 1; }
mask() { sed -E 's/[A-Za-z0-9_-]{24,}/***/g'; }

usage() {
  sed -n '2,40p' "$SCRIPT_PATH" | sed 's/^# \{0,1\}//'
  exit 0
}

while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --no-caddy) DO_CADDY=0; shift ;;
    --no-tests) DO_TESTS=0; shift ;;
    --local-only) LOCAL_ONLY=1; shift ;;
    --rollback) MODE="rollback"; shift ;;
    --sandbox) SANDBOX="${2:-}"; shift 2 ;;
    --public-base) PUBLIC_BASE="${2:-}"; shift 2 ;;
    -h|--help) usage ;;
    *) die "알 수 없는 옵션: $1 (--help 참고)" ;;
  esac
done

if [ -n "$SANDBOX" ]; then
  SANDBOX="$(cd "$SANDBOX" 2>/dev/null && pwd || (mkdir -p "$SANDBOX" && cd "$SANDBOX" && pwd))"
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
  DO_CADDY=0
  LOCAL_ONLY=1
  DO_TESTS=0  # 모의 설치가 자체 테스트를 다시 돌리면 재귀가 된다
  say "샌드박스 모드: $SANDBOX (root·systemd·caddy·useradd 를 쓰지 않는다)"
fi

WORK_DIR=""
SERVER_PID=""
COMMITTED=0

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

# ── 사전 확인 ──────────────────────────────────────────────
if [ "$DRY" -eq 0 ] && [ -z "$SANDBOX" ] && [ "$(id -u)" -ne 0 ]; then
  die "root 로 실행해야 합니다: sudo bash server/install-v3-daily.sh"
fi
command -v git >/dev/null || die "git 이 필요합니다"
if [ -z "$PYTHON" ]; then
  if [ -x /usr/bin/python3 ]; then PYTHON=/usr/bin/python3; else PYTHON="$(command -v python3 || true)"; fi
fi
[ -n "$PYTHON" ] && [ -x "$PYTHON" ] || die "python3 를 찾을 수 없습니다(JHQ_V3_PYTHON 로 지정 가능)"

cd "$REPO_DIR"
git rev-parse --git-dir >/dev/null 2>&1 || die "저장소에서 실행해야 합니다: $REPO_DIR"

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
  # 얕은 클론 등에 태그가 없으면 한 번만 받아 본다(실패해도 다음 단계로).
  if git fetch --quiet --depth 1 origin \
      "refs/tags/$DEFAULT_TAG:refs/tags/$DEFAULT_TAG" >/dev/null 2>&1; then
    REF_LABEL="검수 태그 $DEFAULT_TAG(방금 받음)"
    RESOLVED_SHA="$(git rev-parse "refs/tags/$DEFAULT_TAG^{commit}")"
    return
  fi
  # 기본값 ②(태그가 없을 때): 이 스크립트를 마지막으로 바꾼 커밋.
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
REF_INPUT="$REF_LABEL"
SHORT_SHA="$(git rev-parse --short "$SHA")"
HEAD_SHA="$(git rev-parse HEAD)"

say "JH-HQ V3 일상업무 보고창 설치"
say "  저장소   : $REPO_DIR"
say "  고정 커밋: $SHA ($REF_INPUT)"
say "  설치 위치: $INSTALL_DIR  ·  서비스: $SERVICE  ·  DB: $DB_PATH"
say "  env      : $ENV_FILE (기존 값 보존)  ·  백업: $BACKUP_DIR"
if [ "$HEAD_SHA" != "$SHA" ]; then
  warn "현재 체크아웃($HEAD_SHA)과 설치 커밋($SHA)이 다릅니다 — 설치 커밋 기준으로만 진행합니다."
fi

# Caddy 사전 확인 — 코드를 바꾸기 **전에** 막을 수 있는 문제는 여기서 막는다(중간에 멈춰
# 코드만 새로 깔리고 라우팅이 없는 상태를 만들지 않는다).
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
  if ! command -v caddy >/dev/null; then
    echo "caddy 명령을 찾을 수 없습니다 — Caddy 설치 상태를 확인하세요"; return 1
  fi
  if ! caddy validate --config "$CADDYFILE" >/dev/null 2>&1; then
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

if [ "$DRY" -eq 1 ]; then
  say ""
  say "[계획] 아래를 수행한다(아무것도 바꾸지 않음):"
  say "  1) git archive $SHORT_SHA → 임시 디렉터리, python compileall·import 검사"
  [ "$DO_TESTS" -eq 1 ] && say "  2) python3 -m pytest tests -q (pytest 가 있을 때)"
  say "  3) 사용자 $INSTALL_USER(시스템·홈 없음) 확인/생성, $INSTALL_DIR 750 · $DB_DIR 750"
  say "  4) $ENV_FILE 병합(기존 값 보존, 없는 역할 키만 :8788 env 에서 복사/생성)"
  say "  5) $UNIT_FILE 설치 후 systemctl enable + restart"
  say "  6) python3 -m v3.bootstrap_accounts (실제 역할 키가 있는 계정만 active)"
  say "  7) /opt/jhq-v3 원자적 교체(이전 코드는 $BACKUP_DIR 백업, 실패 시 자동 롤백)"
  [ "$DO_CADDY" -eq 1 ] && say "  8) $CADDY_SNIPPET 백업 후 보고창 라우팅 삽입 + caddy validate + reload(실패 시 원본 복원)"
  say "  9) local${PUBLIC_BASE:+·public} 검증(대표·피클1·피클2 GET/POST, 403/401, 기존 경로 회귀) — 실패 시 롤백"
  exit 0
fi

# ── 롤백 ──────────────────────────────────────────────────
CURRENT_CODE_BACKUP=""
CURRENT_CADDY_BACKUP=""
ENV_BACKUP=""
CODE_WAS_PRESENT=0

rollback() {
  local reason="${1:-검증 실패}"
  warn "롤백: $reason"
  if [ -n "$CURRENT_CADDY_BACKUP" ] && [ -f "$CURRENT_CADDY_BACKUP" ]; then
    cp -a "$CURRENT_CADDY_BACKUP" "$CADDY_SNIPPET" && warn "Caddy 라우팅 원본 복원: $CADDY_SNIPPET"
    if [ -z "$SANDBOX" ]; then
      systemctl reload caddy 2>/dev/null || warn "caddy reload 실패 — 수동 확인 필요"
    fi
  fi
  if [ "$CODE_WAS_PRESENT" -eq 0 ]; then
    rm -rf "$INSTALL_DIR"
    if [ -z "$SANDBOX" ]; then
      systemctl stop "$SERVICE" 2>/dev/null || true
    fi
  elif [ -n "$CURRENT_CODE_BACKUP" ] && [ -d "$CURRENT_CODE_BACKUP" ]; then
    rm -rf "$INSTALL_DIR.new" "$INSTALL_DIR.old"
    if [ -d "$INSTALL_DIR" ]; then mv "$INSTALL_DIR" "$INSTALL_DIR.old"; fi
    cp -a "$CURRENT_CODE_BACKUP" "$INSTALL_DIR"
    rm -rf "$INSTALL_DIR.old"
    if [ -z "$SANDBOX" ]; then
      systemctl restart "$SERVICE" 2>/dev/null || warn "서비스 재시작 실패 — 수동 확인 필요"
    fi
    warn "이전 코드 복원: $CURRENT_CODE_BACKUP"
  fi
  if [ -n "$ENV_BACKUP" ] && [ -f "$ENV_BACKUP" ]; then
    cp -a "$ENV_BACKUP" "$ENV_FILE"
    warn "v3.env 원본 복원: $ENV_FILE"
  fi
  warn "자동 롤백을 마쳤습니다. 원인 로그: journalctl -u $SERVICE -n 80"
}

# ── 수동 롤백 모드 ─────────────────────────────────────────
if [ "$MODE" = "rollback" ]; then
  [ -f "$BACKUP_DIR/last-good" ] || die "직전 설치 기록이 없습니다: $BACKUP_DIR/last-good"
  LAST="$(cat "$BACKUP_DIR/last-good")"
  CODE_BACKUP="$BACKUP_DIR/code-$LAST"
  CADDY_BACKUP="$BACKUP_DIR/caddy-$LAST.caddy"
  [ -d "$CODE_BACKUP" ] || die "코드 백업이 없습니다: $CODE_BACKUP"
  CODE_WAS_PRESENT=1
  CURRENT_CODE_BACKUP="$CODE_BACKUP"
  if [ -f "$CADDY_BACKUP" ]; then CURRENT_CADDY_BACKUP="$CADDY_BACKUP"; else DO_CADDY=0; fi
  rollback "수동 롤백 요청(--rollback, 기준 $LAST)"
  exit 0
fi

# ── 1) 코드 준비·검증 ─────────────────────────────────────
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jhq-v3-install.XXXXXX")"
SRC_DIR="$WORK_DIR/src"
STAGE_DIR="$INSTALL_DIR.new"
mkdir -p "$SRC_DIR"
say ""
say "[1/8] 코드 준비 — git archive $SHORT_SHA"
git archive --format=tar "$SHA" | tar -x -C "$SRC_DIR"
[ -f "$SRC_DIR/server/v3/http_api.py" ] || die "설치 커밋에 server/v3 가 없습니다: $SHA"
if [ -n "$(git status --porcelain server/ 2>/dev/null)" ] && [ "$SHA" = "$(git rev-parse HEAD)" ]; then
  warn "server/ 에 커밋되지 않은 변경이 있습니다 — 설치에는 커밋된 내용만 쓰입니다."
fi

say "[2/8] 문법·import 검사"
( cd "$SRC_DIR" && PYTHONPATH="$SRC_DIR/server" "$PYTHON" - <<'PY'
import compileall, sys
ok = True
ok = compileall.compile_dir("server/v3", quiet=1, force=True) and ok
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

# ── 3) env 병합(기존 값 보존) ─────────────────────────────
say "[4/8] v3.env 병합 — 기존 값 보존, 없는 변수만 보충"
if [ -f "$ENV_FILE" ]; then
  ENV_BACKUP="$BACKUP_DIR/v3.env-$(date -u +%Y%m%dT%H%M%SZ)"
  cp -a "$ENV_FILE" "$ENV_BACKUP"
  say "  기존 env 백업: $ENV_BACKUP"
fi
ENV_REPORT="$WORK_DIR/env-report.json"
( cd "$STAGE_DIR" && PYTHONPATH="$STAGE_DIR" "$PYTHON" -m v3.install_support env-merge \
    --existing "$ENV_FILE" \
    --defaults "$STAGE_DIR/staging.env.example" \
    --import-env "$UPGRADE_ENV" \
    --out "$ENV_FILE" \
    --keys-out "$GENERATED_KEYS_FILE" \
    --db-path "$DB_PATH" \
    --ensure jihun,pickle1,pickle2,gpt,notion,gemini >"$ENV_REPORT" ) \
  || die "v3.env 병합 실패(충돌·중복 키) — 아무것도 설치하지 않았습니다"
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
if [ -f "$GENERATED_KEYS_FILE" ] && [ -z "$SANDBOX" ]; then
  chown root:root "$GENERATED_KEYS_FILE"
  chmod 600 "$GENERATED_KEYS_FILE"
fi

# ── 4) systemd 유닛 ──────────────────────────────────────
say "[5/8] systemd 유닛"
if [ -n "$SANDBOX" ]; then
  mkdir -p "$(dirname "$UNIT_FILE")"
  cp -a "$STAGE_DIR/jhq-v3.service" "$UNIT_FILE"
  say "  샌드박스: 유닛 파일만 기록($UNIT_FILE), systemctl 생략"
else
  if [ -f "$UNIT_FILE" ]; then
    cp -a "$UNIT_FILE" "$BACKUP_DIR/$SERVICE.service-$(date -u +%Y%m%dT%H%M%SZ)"
  fi
  install -m 644 -o root -g root "$STAGE_DIR/jhq-v3.service" "$UNIT_FILE"
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1 || warn "systemctl enable 실패 — 수동 확인 필요"
  say "  유닛 설치: $UNIT_FILE (enable 완료)"
fi

# ── 5) 코드 교체(원자적) ─────────────────────────────────
say "[6/8] 코드 교체"
if [ -d "$INSTALL_DIR/v3" ] || [ -f "$INSTALL_DIR/run.py" ]; then
  CODE_WAS_PRESENT=1
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  CURRENT_CODE_BACKUP="$BACKUP_DIR/code-$STAMP"
  mkdir -p "$CURRENT_CODE_BACKUP"
  cp -a "$INSTALL_DIR/." "$CURRENT_CODE_BACKUP/" 2>/dev/null || true
  echo "$STAMP" > "$BACKUP_DIR/last-good"
  say "  이전 코드 백업: $CURRENT_CODE_BACKUP"
fi
chmod -R go-w "$STAGE_DIR" 2>/dev/null || true
if [ -z "$SANDBOX" ]; then
  chown -R root:"$INSTALL_GROUP" "$STAGE_DIR"
  chmod 750 "$STAGE_DIR"
  find "$STAGE_DIR/v3" -type f -name '*.py' -exec chmod 640 {} +
  chmod 750 "$STAGE_DIR/v3"
  if [ -f "$STAGE_DIR/run.py" ]; then chmod 750 "$STAGE_DIR/run.py"; fi
fi
rm -rf "$INSTALL_DIR.old"
if [ -d "$INSTALL_DIR" ]; then mv "$INSTALL_DIR" "$INSTALL_DIR.old"; fi
mv "$STAGE_DIR" "$INSTALL_DIR"
rm -rf "$INSTALL_DIR.old"
say "  설치 위치: $INSTALL_DIR (커밋 $SHORT_SHA)"

# ── 6) 계정 초기화 ───────────────────────────────────────
say "[7/8] 계정 초기화 — 실제 역할 키가 있는 계정만 active"
BOOTSTRAP_REPORT="$WORK_DIR/bootstrap.json"
set +e
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.bootstrap_accounts \
    --env-file "$ENV_FILE" --db "$DB_PATH" --json >"$BOOTSTRAP_REPORT" 2>"$WORK_DIR/bootstrap.err" )
BOOT_RC=$?
set -e
if [ "$BOOT_RC" -ne 0 ]; then
  mask < "$WORK_DIR/bootstrap.err" >&2 || true
  head -c 2000 "$BOOTSTRAP_REPORT" | mask >&2 || true
  rollback "계정 초기화 실패(rc=$BOOT_RC)"
  exit 1
fi
if [ -z "$SANDBOX" ]; then
  chown -R "$INSTALL_USER":"$INSTALL_GROUP" "$DB_DIR"
  chmod 750 "$DB_DIR"
  find "$DB_DIR" -maxdepth 1 -type f -exec chmod 640 {} +
fi
"$PYTHON" - "$BOOTSTRAP_REPORT" <<'PY'
import json, sys
report = json.load(open(sys.argv[1], encoding="utf-8"))
print("  활성화 %s · 유지 %s · 운영자 상태 보존 %s" % (
    report.get("activated", 0), report.get("kept", 0), report.get("left_operator_state", 0)))
for entry in report.get("accounts", []):
    print("   - %-8s %s" % (entry["account_id"], entry["outcome"]))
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
  systemctl restart "$SERVICE" || { tail -n 20 "$WORK_DIR"/*.log 2>/dev/null | mask >&2; rollback "systemctl restart 실패"; exit 1; }
  for _ in $(seq 1 60); do
    if systemctl is-active --quiet "$SERVICE"; then break; fi
    sleep 0.5
  done
  systemctl is-active --quiet "$SERVICE" || {
    journalctl -u "$SERVICE" -n 40 --no-pager 2>/dev/null | mask >&2 || true
    rollback "서비스가 기동하지 않았습니다"
    exit 1
  }
  say "  서비스 활성: $SERVICE"
fi

# ── 8) Caddy 라우팅 ──────────────────────────────────────
if [ "$DO_CADDY" -eq 1 ]; then
  say "[Caddy] 보고창 경로 라우팅"
  [ -f "$CADDY_SNIPPET" ] || { rollback "Caddy 라우팅 파일이 사라졌습니다: $CADDY_SNIPPET"; exit 1; }
  CURRENT_CADDY_BACKUP="$BACKUP_DIR/caddy-$(date -u +%Y%m%dT%H%M%SZ).caddy"
  cp -a "$CADDY_SNIPPET" "$CURRENT_CADDY_BACKUP"
  say "  원본 백업: $CURRENT_CADDY_BACKUP"
  ( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_support caddy-insert \
      --file "$CADDY_SNIPPET" ) >"$WORK_DIR/caddy.json" \
    || { rollback "Caddy 라우팅 삽입 실패"; exit 1; }
  if [ -z "$SANDBOX" ]; then
    if ! caddy validate --config "$CADDYFILE" >/dev/null 2>"$WORK_DIR/caddy-validate.err"; then
      mask < "$WORK_DIR/caddy-validate.err" >&2 || true
      rollback "caddy validate 실패"
      exit 1
    fi
    if ! systemctl reload caddy; then
      rollback "caddy reload 실패"
      exit 1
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
if [ "$LOCAL_ONLY" -eq 1 ] || [ "$DO_CADDY" -eq 0 ]; then
  CHECK_ARGS+=(--allow-local-only)
else
  CHECK_ARGS+=(--public "$PUBLIC_BASE")
fi
set +e
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_checks "${CHECK_ARGS[@]}" ) \
  >"$WORK_DIR/checks.json" 2>"$WORK_DIR/checks.err"
CHECK_RC=$?
set -e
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
  rollback "HTTP 검증 실패(rc=$CHECK_RC)"
  exit 1
fi

# ── 설치 기록 ────────────────────────────────────────────
CHECKS_JSON="$("$PYTHON" - "$WORK_DIR/checks.json" <<'PY'
import json, sys
try:
    report = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    report = {}
print(json.dumps({"total": report.get("total"), "failed": report.get("failed"),
                  "passed_at": report.get("results", [{}])[-1].get("status") if report else None},
                 ensure_ascii=False))
PY
)"
( cd "$INSTALL_DIR" && PYTHONPATH="$INSTALL_DIR" "$PYTHON" -m v3.install_support manifest \
    --out "$INSTALL_DIR/INSTALL.json" --ref "$REF_INPUT" --sha "$SHA" --repo "$(git remote get-url origin 2>/dev/null || echo daily-jh/jh-hq)" \
    --install-dir "$INSTALL_DIR" --env-file "$ENV_FILE" --db-path "$DB_PATH" \
    --keys-file "$([ -f "$GENERATED_KEYS_FILE" ] && echo "$GENERATED_KEYS_FILE" || echo "")" \
    --checks "$CHECKS_JSON" ) >/dev/null
COMMITTED=1

say ""
say "설치 완료 — 커밋 $SHORT_SHA"
say "  서비스: systemctl status $SERVICE"
say "  로그  : journalctl -u $SERVICE -n 50 --no-pager"
say "  기록  : $INSTALL_DIR/INSTALL.json"
if [ -f "$GENERATED_KEYS_FILE" ]; then
  say "  새로 만든 역할 키: $GENERATED_KEYS_FILE (600, root) — 앱의 x-api-key 칸에 넣어야 보고창 쓰기가 열립니다."
  say "    확인: sudo cat $GENERATED_KEYS_FILE   (화면·로그에는 값을 남기지 않습니다)"
fi
say "  되돌리기: sudo bash $INSTALL_DIR/install-v3-daily.sh --rollback"
