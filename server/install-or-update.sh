#!/usr/bin/env bash
# JH-HQ :8788 단일 설치/업데이트/롤백 스크립트
#
#   server/install-or-update.sh            # 저장소 → 설치본 반영 + 검증 + 재시작 (+ 실패 시 자동 롤백)
#   server/install-or-update.sh --dry-run  # 무엇을 할지만 보여 주고 아무것도 바꾸지 않는다
#   server/install-or-update.sh --no-restart   # 첫 설치/검증만 (systemd 등록 전)
#   server/install-or-update.sh --with-caddy   # Caddy 스니펫 설치(+검증·reload)
#   server/install-or-update.sh --rollback     # 직전 버전으로 되돌린다
#
# 지키는 것
#   · 기존 DB(JHQ_DATA)·환경변수 파일(JHQ_ENV_FILE)·키는 **읽기만** 한다. 덮어쓰지 않는다.
#   · 비밀값을 출력하지 않는다 — 상태코드·행위자 이름·건수만 찍는다. 실패 로그는 긴 토큰을 마스킹한다.
#   · :8765(토스) 와 Tailscale 설정은 건드리지 않는다. 기존 :8787(Node office-api)도 건드리지 않는다.
#   · 검증(문법·기동·계약) → 실패하면 이전 파일로 자동 롤백하고 재시작한다.
#
# 환경변수 파일 기본 경로: /etc/jhq/upgrade.env  (JHQ_PORT=8788 · JHQ_HOST=127.0.0.1 · JHQ_KEY_* · LEGACY_API_KEY)

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC="$REPO_DIR/server/jhq-upgrade-service.py"
SNIPPET_SRC="$REPO_DIR/server/caddy-jhq.snippet"
CHECK_TOOL="$REPO_DIR/tools/quick-contract-check.py"

INSTALL_DIR="/opt/jhq"
ENV_FILE="/etc/jhq/upgrade.env"
SERVICE="jhq-upgrade"
SERVICE_FILE="/etc/systemd/system/jhq-upgrade.service"
PORT="8788"
BACKUP_ROOT="/var/backups/jhq"
DO_PULL=1
DO_RESTART=1
DO_CADDY=0
CADDYFILE="/etc/caddy/Caddyfile"
CADDY_SNIPPET="/etc/caddy/jhq-routes.caddy"
AUTO_IMPORT=0
MODE="install"
DRY=0
KEEP_BACKUPS=5

say() { printf '%s\n' "$*"; }
warn() { printf 'WARN %s\n' "$*" >&2; }
die() { printf 'ERROR %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 0
}

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO_DIR="$2"; SRC="$2/server/jhq-upgrade-service.py"; SNIPPET_SRC="$2/server/caddy-jhq.snippet"; CHECK_TOOL="$2/tools/quick-contract-check.py"; shift 2 ;;
    --install-dir) INSTALL_DIR="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --service) SERVICE="$2"; SERVICE_FILE="/etc/systemd/system/$2.service"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --backup-root) BACKUP_ROOT="$2"; shift 2 ;;
    --caddyfile) CADDYFILE="$2"; shift 2 ;;
    --caddy-snippet) CADDY_SNIPPET="$2"; shift 2 ;;
    --no-pull) DO_PULL=0; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    --with-caddy) DO_CADDY=1; shift ;;
    --caddy-auto-import) AUTO_IMPORT=1; shift ;;
    --rollback) MODE="rollback"; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage ;;
    *) die "알 수 없는 옵션: $1 (--help 참고)" ;;
  esac
done

# ── 공통 ────────────────────────────────────────────────
mask() { sed -E 's/[A-Za-z0-9_-]{24,}/***/g'; }

sha12() { [ -f "$1" ] && sha256sum "$1" | cut -c1-12 || echo "-"; }

health_ok() {  # $1 = port · $2 = strict(기본 1: service 식별자까지 확인) | 0(ok:true 만 — 롤백 진단용)
  python3 - "$1" "${2:-1}" <<'PY'
import json, sys, urllib.request
port, strict = sys.argv[1], sys.argv[2] != "0"
try:
    with urllib.request.urlopen("http://127.0.0.1:%s/api/health" % port, timeout=3) as r:
        d = json.loads(r.read().decode() or "{}")
except Exception as e:
    print("health 실패: %r" % (e,))
    raise SystemExit(1)
print("ok=%s service=%s version=%s keys=%s legacy=%s" % (
    d.get("ok"), d.get("service"), d.get("version"), d.get("keys"), d.get("legacy")))
if d.get("ok") is not True:
    print("health 실패: ok=true 가 아닙니다")
    raise SystemExit(1)
if strict and d.get("service") != "jhq-upgrade":
    # :8787 Node office-api 도 ok:true 를 돌려준다 — 서비스 식별자 없이는 성공으로 보지 않는다(M-2).
    print("health 실패: service 식별자가 jhq-upgrade 가 아닙니다 — 이 포트는 다른 서비스입니다")
    raise SystemExit(1)
raise SystemExit(0)
PY
}

wait_health() {  # $1 = port · $2 = strict(기본 1)
  local i
  for i in $(seq 1 40); do
    if health_ok "$1" "${2:-1}" >/dev/null 2>&1; then health_ok "$1" "${2:-1}"; return 0; fi
    sleep 0.25
  done
  health_ok "$1" "${2:-1}" || true
  return 1
}

load_env() {
  [ -f "$ENV_FILE" ] || { warn "환경변수 파일이 없습니다: $ENV_FILE (검증은 키 없이 진행)"; return 0; }
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
}

# ── 검증: 새 파일을 임시 포트·임시 데이터로 띄워 계약을 본다 ──
verify_candidate() {  # $1 = python 파일 경로
  local src="$1" tport tmpd pid rc=0
  tport="$(python3 - <<'PY'
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()
PY
)"
  tmpd="$(mktemp -d "${TMPDIR:-/tmp}/jhq-verify.XXXXXX")"
  say "  · 문법 검사"
  python3 - "$src" <<'PY' || return 1
import sys
path = sys.argv[1]
src = open(path, encoding="utf-8").read()
try:
    compile(src, path, "exec")
except SyntaxError as e:
    print("  · 문법 오류: line %s — %s" % (e.lineno, e.msg))
    raise SystemExit(1)
print("  · 문법 OK (%d bytes)" % len(src.encode("utf-8")))
PY
  say "  · 임시 기동 :$tport (데이터 $tmpd — 운영 DB 미사용)"
  (
    set -a
    [ -f "$ENV_FILE" ] && . "$ENV_FILE"
    set +a
    JHQ_PORT="$tport" JHQ_HOST=127.0.0.1 JHQ_DATA="$tmpd/jhq.json" JHQ_STORAGE="$tmpd/artifacts" \
      python3 "$src" >"$tmpd/service.log" 2>&1 &
    echo $! >"$tmpd/pid"
  )
  if ! wait_health "$tport" >/dev/null 2>&1; then
    say "  · 새 파일이 기동하지 못했습니다. 로그(토큰 마스킹):"
    tail -n 20 "$tmpd/service.log" 2>/dev/null | mask || true
    rc=1
  else
    say "  · 임시 기동 OK — 계약 점검"
    (
      set -a
      [ -f "$ENV_FILE" ] && . "$ENV_FILE"
      set +a
      python3 "$CHECK_TOOL" --base "http://127.0.0.1:$tport" \
        --owner-env JHQ_KEY_JIHUN --agent-env JHQ_KEY_PICKLE1 --legacy-env LEGACY_API_KEY
    ) || rc=1
  fi
  pid="$(cat "$tmpd/pid" 2>/dev/null || true)"
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$tmpd"
  return $rc
}

# ── 백업 ────────────────────────────────────────────────
make_backup() {
  BK="$BACKUP_ROOT/$(date +%Y%m%dT%H%M%S)"
  mkdir -p "$BK"; chmod 700 "$BK"
  [ -f "$INSTALL_DIR/jhq-upgrade-service.py" ] && cp -p "$INSTALL_DIR/jhq-upgrade-service.py" "$BK/jhq-upgrade-service.py"
  [ -f "$SERVICE_FILE" ] && cp -p "$SERVICE_FILE" "$BK/jhq-upgrade.service"
  if [ "$DO_CADDY" = 1 ] && [ -f "$CADDYFILE" ]; then cp -p "$CADDYFILE" "$BK"; fi
  if [ -n "${JHQ_DATA:-}" ] && [ -f "${JHQ_DATA}" ]; then
    cp -p "$JHQ_DATA" "$BK/jhq.json" && chmod 600 "$BK/jhq.json"
    say "  · 운영 DB 스냅샷: $BK/jhq.json (읽기 복사 — 원본 유지)"
  fi
  say "  · 백업: $BK"
  # 오래된 백업 정리(최근 $KEEP_BACKUPS 개만)
  ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | while read -r old; do
    case "$old" in "$BACKUP_ROOT"/*) rm -rf "$old" ;; esac
  done
}

# ── 재시작·되돌리기 ─────────────────────────────────────
service_reload() {
  [ "$DO_RESTART" = 1 ] || { say "  · --no-restart: systemd 재시작 생략"; return 0; }
  [ -f "$SERVICE_FILE" ] || { warn "서비스 파일이 없습니다: $SERVICE_FILE — 첫 설치면 systemd 등록 후 --no-restart 없이 다시 실행하세요."; return 1; }
  systemctl restart "$SERVICE" || { warn "systemctl restart $SERVICE 실패"; return 1; }
  say "  · 재시작: $SERVICE"
  return 0
}

do_rollback() {  # $1 = soft — 되돌릴 파일이 없어도 종료하지 않는다(설치 실패 경로)
  local soft="${1:-}"
  say "↩ 롤백 — 이전 설치본으로 되돌립니다"
  if [ ! -f "$INSTALL_DIR/jhq-upgrade-service.py.prev" ]; then
    if [ "$soft" = "soft" ]; then
      warn "이전 버전이 없습니다($INSTALL_DIR/jhq-upgrade-service.py.prev) — 되돌릴 파일 없이 종료합니다. 백업 폴더: ${BK:-$BACKUP_ROOT}"
      return 0
    fi
    die "이전 버전이 없습니다($INSTALL_DIR/jhq-upgrade-service.py.prev). 백업 폴더를 확인하세요: ${BK:-$BACKUP_ROOT}"
  fi
  ts="$(date +%Y%m%dT%H%M%S)"
  [ -f "$INSTALL_DIR/jhq-upgrade-service.py" ] && cp -p "$INSTALL_DIR/jhq-upgrade-service.py" \
    "$BACKUP_ROOT/failed-$ts.py" || true
  cp -p "$INSTALL_DIR/jhq-upgrade-service.py.prev" "$INSTALL_DIR/jhq-upgrade-service.py"
  say "  · 복원 파일 sha256(12): $(sha12 "$INSTALL_DIR/jhq-upgrade-service.py")"
  if [ "$DO_RESTART" = 1 ] && [ -f "$SERVICE_FILE" ]; then
    systemctl restart "$SERVICE" || warn "서비스 재시작 실패 — 수동 확인 필요"
    if wait_health "$PORT" 0; then say "  · 롤백 후 health 응답 있음(ok:true — 서비스 식별자는 검사하지 않음: 이전 버전엔 없을 수 있음)"; else warn "롤백 후 health 응답 없음 — 수동 확인 필요"; fi
  fi
  say "  · 실패본 보관: $BACKUP_ROOT/failed-$ts.py (원인 분석용, 비밀값 없음)"
}

# ── Caddy ───────────────────────────────────────────────
apply_caddy() {
  command -v caddy >/dev/null 2>&1 || { warn "caddy 명령이 없어 Caddy 단계를 건너뜁니다"; return 0; }
  [ -f "$CADDYFILE" ] || { warn "Caddyfile 이 없습니다: $CADDYFILE"; return 0; }
  install -d -m 755 "$(dirname "$CADDY_SNIPPET")"
  install -m 644 "$SNIPPET_SRC" "$CADDY_SNIPPET"
  say "  · 스니펫 설치: $CADDY_SNIPPET"
  if ! grep -qF "import $CADDY_SNIPPET" "$CADDYFILE"; then
    if [ "$AUTO_IMPORT" = 1 ] && grep -qF "# >>> jhq-routes" "$CADDYFILE" && grep -qF "# <<< jhq-routes" "$CADDYFILE"; then
      cp -p "$CADDYFILE" "$CADDYFILE.bak-jhq-$(date +%Y%m%dT%H%M%S)"
      python3 - "$CADDYFILE" "$CADDY_SNIPPET" <<'PY'
import sys, re
path, snippet = sys.argv[1], sys.argv[2]
text = open(path, encoding="utf-8").read()
block = "# >>> jhq-routes\nimport %s\n# <<< jhq-routes" % snippet
new = re.sub(r"# >>> jhq-routes.*?# <<< jhq-routes", block, text, flags=re.S)
open(path, "w", encoding="utf-8").write(new)
print("  · Caddyfile 마커 구간 갱신")
PY
    else
      say "  · Caddyfile 에 아래 한 줄을 사이트 블록 안에 추가하세요(자동 편집 안 함):"
      say "      import $CADDY_SNIPPET"
      return 0
    fi
  fi
  say "  · caddy validate"
  if ! caddy validate --config "$CADDYFILE" --adapter caddyfile; then
    warn "Caddyfile 검증 실패 — 백업에서 되돌립니다"
    latest="$(ls -1t "$CADDYFILE".bak-jhq-* 2>/dev/null | head -1 || true)"
    [ -n "$latest" ] && cp -p "$latest" "$CADDYFILE"
    return 1
  fi
  systemctl reload caddy || { warn "caddy reload 실패 — Caddyfile 은 유효하지만 반영되지 않았습니다"; return 1; }
  say "  · caddy reload 완료 (:8787 유지 · 신규 경로만 :8788)"
}

# ── 본문 ────────────────────────────────────────────────
say "JH-HQ 설치/업데이트 — $(date '+%Y-%m-%d %H:%M:%S')"
say "  저장소: $REPO_DIR"
say "  설치본: $INSTALL_DIR/jhq-upgrade-service.py"
say "  환경변수: $ENV_FILE (읽기만)"
say "  포트 :$PORT (loopback) · 건드리지 않음: :8765 · Tailscale · 기존 :8787"

[ -f "$SRC" ] || die "소스를 찾을 수 없습니다: $SRC"
[ -f "$CHECK_TOOL" ] || die "검증 도구가 없습니다: $CHECK_TOOL (tools/quick-contract-check.py)"

load_env
if [ -z "${JHQ_PORT:-}" ]; then PORT="$PORT"; else PORT="${JHQ_PORT}"; fi
say "  · 적용 포트: $PORT (환경변수 기준) · keys=$( [ -n "${JHQ_KEY_JIHUN:-}" ] && echo owner ✓ || echo '미설정' )"
if [ -z "${LEGACY_API_KEY:-}" ]; then say "  · LEGACY_API_KEY: 미설정(구 공용키 호환 꺼짐 — 필요하면 환경변수 파일에 추가)"; else say "  · LEGACY_API_KEY: 설정됨(읽기 전용 호환 켜짐)"; fi

if [ "$MODE" = "rollback" ]; then
  [ "$DRY" = 1 ] && { say "[dry-run] 롤백 예정"; exit 0; }
  do_rollback
  exit 0
fi

# 1) 소스 위생 검사
if grep -nE 'x-api-key["'"'"':= ]+[A-Za-z0-9_-]{20,}' "$SRC" >/dev/null 2>&1; then
  die "소스에 키로 보이는 문자열이 있습니다 — 커밋 전에 지우세요(출력하지 않음)"
fi

# 2) 저장소 최신화
if [ "$DO_PULL" = 1 ] && [ -d "$REPO_DIR/.git" ]; then
  if ! git -C "$REPO_DIR" diff --quiet || ! git -C "$REPO_DIR" diff --cached --quiet; then
    warn "작업 트리에 커밋되지 않은 변경이 있어 git pull 을 건너뜁니다"
  else
    say "  · git fetch + ff-only merge"
    git -C "$REPO_DIR" fetch --prune origin
    git -C "$REPO_DIR" merge --ff-only "@{u}" >/dev/null
  fi
  say "  · 현재 커밋: $(git -C "$REPO_DIR" rev-parse --short HEAD)"
fi

# 3) 검증(설치 전) — 새 파일을 임시 포트로
say "· 검증: 후보 파일 → 임시 인스턴스"
if ! verify_candidate "$SRC"; then
  die "검증 실패 — 설치하지 않았습니다(운영 서비스·DB·키 변경 없음)"
fi

if [ "$DRY" = 1 ]; then
  say "[dry-run] 검증 통과. 설치·재시작·Caddy 는 하지 않았습니다."
  exit 0
fi

# 4) 백업 → 설치(원자적 교체, 직전 파일 .prev 보존)
say "· 설치"
make_backup
install -d -m 755 "$INSTALL_DIR"
if [ -f "$INSTALL_DIR/jhq-upgrade-service.py" ]; then
  cp -p "$INSTALL_DIR/jhq-upgrade-service.py" "$INSTALL_DIR/jhq-upgrade-service.py.prev"
fi
install -m 755 "$SRC" "$INSTALL_DIR/jhq-upgrade-service.py.new"
mv -f "$INSTALL_DIR/jhq-upgrade-service.py.new" "$INSTALL_DIR/jhq-upgrade-service.py"
say "  · 설치 파일 sha256(12): $(sha12 "$INSTALL_DIR/jhq-upgrade-service.py")"
if [ -f "$INSTALL_DIR/jhq-upgrade-service.py.prev" ]; then
  say "  · 이전 파일 보존: $INSTALL_DIR/jhq-upgrade-service.py.prev"
else
  say "  · 첫 설치(이전 파일 없음) — 되돌리기는 백업 폴더에서 파일을 꺼내 쓰세요"
fi

# 5) 재시작 → 실서비스 health 확인, 실패 시 자동 롤백
say "· 재시작·확인"
if ! service_reload; then
  do_rollback soft
  die "재시작 실패 — 이전 버전으로 롤백했습니다"
fi
if [ "$DO_RESTART" = 1 ]; then
  if ! wait_health "$PORT"; then
    do_rollback soft
    die "실서비스 health 실패(:8788 이 jhq-upgrade 가 아님) — 이전 버전으로 롤백했습니다"
  fi
fi

# 6) Caddy (선택)
if [ "$DO_CADDY" = 1 ]; then
  say "· Caddy 경로별 라우팅(선택)"
  if ! apply_caddy; then
    warn "Caddy 적용 실패 — 서비스(:8788)는 정상이며 외부 라우팅만 미적용 상태입니다"
  fi
fi

say ""
say "완료"
say "  · 파일: $INSTALL_DIR/jhq-upgrade-service.py (sha256 12: $(sha12 "$INSTALL_DIR/jhq-upgrade-service.py"))"
say "  · 백업: ${BK:-$BACKUP_ROOT}"
say "  · 되돌리기: $0 --rollback$( [ "$DO_RESTART" = 0 ] && echo ' --no-restart' )"
say "  · 확인: curl -s http://127.0.0.1:$PORT/api/health"
[ "$DO_CADDY" = 1 ] && say "  · 외부 노출: Caddy import 후에만 — 대표 승인 없이는 하지 않음"
exit 0
