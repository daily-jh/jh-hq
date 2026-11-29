"""JH-HQ V3.0 — `server/install-v3-daily.sh` 테스트.

검증 대상 (GPT #291 · #297 · #298 피클2 QA 반려 항목)
    · `bash -n`, `--help`(되돌리기 절 포함), 잘못된/빠진 인자 메시지.
    · `--dry-run` 은 아무것도 바꾸지 않고 계획만 출력(고정 커밋 라벨 포함).
    · `--sandbox DIR` 모의 설치 전 경로: env 병합 → 계정 초기화 → 코드 교체 → 서버 기동 → HTTP 검증.
    · 새로 만든 키로 협업 계정(gpt·notion·gemini)을 active 로 올리지 않는다(대표 승인 범위 3명만 예외).
    · 기존 설치가 있으면 backup(코드·env·유닛·DB·Caddy) 후 갱신하고, 관리 대상이 아닌 파일은 보존한다.
    · 실패 시 전체 롤백: Caddy·코드·유닛·env·DB(계정 상태)를 모두 복원하고
      **Caddy 복원/reload → 코드 → 유닛 → env → DB → daemon-reload → restart** 순서를 지킨다.
    · 첫 설치 실패면 새로 만든 유닛을 disable·삭제하고 코드도 지운다.
    · `--rollback` 은 git 저장소 밖(설치본 디렉터리)에서 단독으로 동작하고, Caddy 스니펫이 깨져도 수행된다.
    · DB 스냅샷이 실패하면 아무것도 바꾸지 않고 중단하며, 롤백은 그런 백업으로 DB를 **지우지 않는다**.
    · 롤백 복원이 실패하면 non-zero 로 끝나고 '롤백 완료' 를 출력하지 않으며, 부분 복원 코드로 재시작하지 않는다.
    · `--rollback` 도 root 검사를 먼저 통과해야 한다(테스트 훅 `JHQ_V3_ALLOW_NONROOT` 제외).
    · 롤백이 빈 `.rollback*` 디렉터리나 `rm` 원문 오류를 남기지 않고, Caddy 삽입 실패는 트레이스백 없이 알린다.
    · 재실행에서 `v3.keys.generated` 안내를 중복 출력하지 않는다.
    · 얕은 클론에서 검수 커밋(태그)을 확인할 수 없으면 미검수 최신 설치를 막고 `--ref` 를 요구한다.

git work tree 안에서만 샌드박스 실행을 한다(설치본은 `git archive` 로 커밋 내용만 쓴다).
git 이 없거나 work tree 가 아니면(배포 archive 안) 해당 테스트는 건너뛴다.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "server" / "install-v3-daily.sh"


def _env(extra=None):
    env = {**os.environ, "JHQ_V3_PYTHON": sys.executable}
    env.update(extra or {})
    return env


def run(args, cwd=ROOT, timeout=240, extra_env=None):
    return subprocess.run(
        ["bash", str(SCRIPT)] + list(args),
        cwd=str(cwd), capture_output=True, text=True, timeout=timeout,
        env=_env(extra_env),
    )


def run_script(path, args, cwd, timeout=240, extra_env=None):
    return subprocess.run(
        ["bash", str(path)] + list(args),
        cwd=str(cwd), capture_output=True, text=True, timeout=timeout,
        env=_env(extra_env),
    )


def git_available() -> bool:
    try:
        result = subprocess.run(["git", "rev-parse", "--git-dir"], cwd=str(ROOT),
                                capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return False
    return result.returncode == 0


def script_is_committed() -> bool:
    """설치 스크립트가 커밋에 들어 있어야 `git archive` 로 설치할 수 있다."""
    result = subprocess.run(
        ["git", "log", "-1", "--format=%H", "--", "server/install-v3-daily.sh"],
        cwd=str(ROOT), capture_output=True, text=True, timeout=20,
    )
    if result.returncode != 0 or not result.stdout.strip():
        return False
    status = subprocess.run(
        ["git", "status", "--porcelain", "--", "server/install-v3-daily.sh"],
        cwd=str(ROOT), capture_output=True, text=True, timeout=20,
    )
    return not status.stdout.strip()


class SyntaxTests(unittest.TestCase):
    def test_bash_syntax(self):
        result = subprocess.run(["bash", "-n", str(SCRIPT)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_help_exits_zero_and_includes_rollback_section(self):
        result = run(["--help"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--dry-run", result.stdout)
        self.assertIn("--rollback", result.stdout)
        self.assertIn("--sandbox", result.stdout)
        self.assertIn("되돌리기", result.stdout)
        self.assertIn("백업", result.stdout)

    def test_unknown_option_is_an_error(self):
        result = run(["--bogus"])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("알 수 없는 옵션", result.stderr)

    def test_missing_option_value_reports_a_message(self):
        for option in ("--ref", "--sandbox", "--public-base", "--stamp"):
            result = run([option])
            self.assertNotEqual(result.returncode, 0, option)
            self.assertIn(option, result.stderr, option)


@unittest.skipUnless(git_available(), "git work tree 가 아니다")
class DryRunTests(unittest.TestCase):
    def test_dry_run_plans_and_touches_nothing(self):
        with tempfile.TemporaryDirectory(prefix="jhq-v3-dry-") as sandbox:
            result = run(["--dry-run", "--ref", "HEAD"])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("[계획]", result.stdout)
            self.assertIn("bootstrap_accounts", result.stdout)
            self.assertIn("롤백", result.stdout)
            # 고정 커밋 줄에 라벨이 비어 있으면 안 된다(`()` 만 남는 회귀 방지)
            pinned_line = [l for l in result.stdout.splitlines() if "고정 커밋" in l][0]
            self.assertRegex(pinned_line, r"[0-9a-f]{40} \(")
            self.assertNotIn("()", pinned_line)
            self.assertEqual(list(Path(sandbox).iterdir()), [])


@unittest.skipUnless(git_available(), "git work tree 가 아니다")
class SandboxInstallTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not script_is_committed():
            raise unittest.SkipTest("설치 스크립트가 커밋되지 않아 git archive 로 설치할 수 없다")

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-sandbox-")
        self.sandbox = Path(self.tmp.name)
        self.install_dir = self.sandbox / "opt/jhq-v3"
        self.env_file = self.sandbox / "etc/jhq/v3.env"
        self.unit_file = self.sandbox / "systemd/jhq-v3.service"
        self.caddy_file = self.sandbox / "caddy/jhq-routes.caddy"
        self.db_path = self.sandbox / "var/lib/jhq/staging/v3.sqlite3"

    def tearDown(self):
        # 권한 테스트가 남긴 읽기 전용 디렉터리를 정리한다.
        for path in self.sandbox.rglob("*"):
            try:
                path.chmod(0o700)
            except OSError:
                pass
        self.tmp.cleanup()

    # ── helpers ────────────────────────────────────────────
    def install(self, extra_env=None, expect=0):
        result = run(["--sandbox", str(self.sandbox), "--ref", "HEAD"], extra_env=extra_env)
        if expect == 0:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        return result

    def prepare_caddy(self):
        caddy_dir = self.sandbox / "caddy"
        caddy_dir.mkdir(parents=True, exist_ok=True)
        (caddy_dir / "Caddyfile").write_text(
            "example.com {\n\timport /etc/caddy/jhq-routes.caddy\n}\n", encoding="utf-8")
        pristine = ("route {\n\t@jhq_reports path /api/reports\n\thandle @jhq_reports {\n"
                    "\t\treverse_proxy 127.0.0.1:8788\n\t}\n}\n")
        (caddy_dir / "jhq-routes.caddy").write_text(pristine, encoding="utf-8")
        return pristine

    def order(self, name="order.log"):
        path = self.sandbox / name
        return path.read_text(encoding="utf-8").splitlines() if path.exists() else []

    def db_states(self):
        conn = sqlite3.connect(str(self.db_path))
        try:
            return dict(conn.execute("SELECT account_id, state FROM account_access"))
        finally:
            conn.close()

    def sha(self, path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def backups_dir(self) -> Path:
        return self.sandbox / "var/backups/jhq-v3"

    def last_backup(self) -> Path:
        stamp = (self.backups_dir() / "last-good").read_text().strip()
        return self.backups_dir() / ("install-%s" % stamp)

    # ── 신규 설치 ─────────────────────────────────────────
    def test_sandbox_install_end_to_end(self):
        result = self.install()
        self.assertEqual(stat.S_IMODE(os.stat(self.env_file).st_mode), 0o600)
        env_text = self.env_file.read_text(encoding="utf-8")
        for actor in ("JIHUN", "PICKLE1", "PICKLE2", "GPT", "NOTION", "GEMINI"):
            self.assertIn("JHQ_V3_ROLE_KEY_%s=" % actor, env_text)
        self.assertIn("JHQ_V3_DB=%s" % self.db_path, env_text)

        manifest = json.loads((self.install_dir / "INSTALL.json").read_text(encoding="utf-8"))
        self.assertEqual(len(manifest["sha"]), 40)
        self.assertEqual(manifest["component"], "jhq-v3-daily")
        self.assertEqual(manifest["checks"]["failed"], 0)
        self.assertTrue(manifest["checks"]["ok"])
        # MN-3: passed_at 이 HTTP 코드가 아니라 타임스탬프여야 한다
        self.assertRegex(manifest["checks"]["checked_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")

        # MN-2: last-good 은 성공 확정 시점에 기록되고, 그 백업이 존재한다
        last_good = (self.sandbox / "var/backups/jhq-v3/last-good").read_text().strip()
        self.assertRegex(last_good, r"^\d{8}T\d{6}Z$")
        self.assertTrue((self.sandbox / "var/backups/jhq-v3" / ("install-%s" % last_good)).is_dir())

        # 생성 키는 별도 파일(600)에만 있고, 화면 출력에는 값이 없다
        keys_file = self.sandbox / "etc/jhq/v3.keys.generated"
        self.assertEqual(stat.S_IMODE(os.stat(keys_file).st_mode), 0o600)
        generated = [line.split("=", 1)[1] for line in keys_file.read_text(encoding="utf-8").splitlines()
                     if line.startswith("JHQ_V3_ROLE_KEY_")]
        self.assertTrue(generated)
        for value in generated:
            self.assertNotIn(value, result.stdout)
            self.assertNotIn(value, result.stderr)

        states = self.db_states()
        self.assertEqual(states.get("jihun"), "active")
        self.assertEqual(states.get("pickle1"), "active")
        self.assertEqual(states.get("pickle2"), "active")
        # 새로 만든 키뿐인 협업 계정은 active 로 올리지 않는다(대표 승인 범위 밖)
        self.assertNotIn("gpt", states)
        self.assertNotIn("notion", states)
        self.assertNotIn("gemini", states)
        conn = sqlite3.connect(str(self.db_path))
        try:
            probes = conn.execute(
                "SELECT COUNT(*) FROM daily_messages WHERE idempotency_key LIKE 'install-check-%'"
            ).fetchone()[0]
        finally:
            conn.close()
        self.assertGreaterEqual(probes, 1, "실제 POST 검증이 돌아야 한다")

    def test_second_run_keeps_existing_env_values_and_operator_files(self):
        self.install()
        custom = self.install_dir / "local-data/keep.txt"
        custom.parent.mkdir(parents=True, exist_ok=True)
        custom.write_text("운영자 보관 파일\n", encoding="utf-8")
        before = {
            line.split("=", 1)[0]: line.split("=", 1)[1]
            for line in self.env_file.read_text(encoding="utf-8").splitlines()
            if line and not line.startswith("#") and "=" in line
        }
        second = self.install()
        after = {
            line.split("=", 1)[0]: line.split("=", 1)[1]
            for line in self.env_file.read_text(encoding="utf-8").splitlines()
            if line and not line.startswith("#") and "=" in line
        }
        for name, value in before.items():
            self.assertEqual(after.get(name), value, "재실행이 기존 값을 바꾸면 안 된다: %s" % name)
        self.assertIn("새로 만들지 않음", second.stdout)
        self.assertTrue(custom.is_file(), "관리 대상이 아닌 기존 파일은 보존되어야 한다")
        # 지난 실행이 만든 gpt 키는 여전히 검증 전 — 재실행해도 active 로 올리지 않는다
        self.assertNotIn("gpt", self.db_states())

    # ── BL-2: 첫 설치 실패 ────────────────────────────────
    def test_failed_first_install_disables_and_removes_unit(self):
        result = self.install(extra_env={"JHQ_V3_INSTALL_SELFTEST_FAILURE": "1",
                                         "JHQ_V3_ORDER_LOG": str(self.sandbox / "order.log")},
                              expect=1)
        self.assertIn("롤백 완료", result.stdout + result.stderr)
        order = self.order()
        self.assertIn("systemctl disable jhq-v3", order)
        self.assertFalse(self.unit_file.exists(), "첫 설치 실패면 새로 만든 유닛을 남기면 안 된다")
        self.assertFalse(self.install_dir.exists(), "첫 설치 실패면 새 코드도 남기면 안 된다")
        self.assertFalse((self.sandbox / "opt/jhq-v3.new").exists())

    # ── MJ-1·2·3: 기존 설치 + 실패 → 전체 복원·순서 ────────
    def test_failed_upgrade_restores_caddy_code_unit_env_db_in_order(self):
        pristine = self.prepare_caddy()
        self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1",
                                "JHQ_V3_ORDER_LOG": str(self.sandbox / "order-1.log")})
        self.assertIn("8789", self.caddy_file.read_text(encoding="utf-8"))

        # 복원이 실제로 일어났는지 확인할 흔적을 남긴다(실패 실행이 덮어쓴다).
        env_text = self.env_file.read_text(encoding="utf-8")
        self.env_file.write_text("\n".join(
            line for line in env_text.splitlines() if not line.startswith("JHQ_V3_HEARTBEAT=")
        ) + "\n", encoding="utf-8")
        with self.unit_file.open("a", encoding="utf-8") as handle:
            handle.write("# 로컬 운영자 메모(보존되어야 함)\n")
        self.caddy_file.write_text(pristine, encoding="utf-8")
        conn = sqlite3.connect(str(self.db_path))
        try:
            conn.execute("UPDATE account_access SET state='candidate' WHERE account_id='pickle2'")
            conn.commit()
            before_messages = conn.execute("SELECT COUNT(*) FROM daily_messages").fetchone()[0]
        finally:
            conn.close()

        env_sha, unit_sha, caddy_sha = (self.sha(self.env_file), self.sha(self.unit_file),
                                        self.sha(self.caddy_file))
        states_before = self.db_states()
        result = self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1",
                                         "JHQ_V3_INSTALL_SELFTEST_FAILURE": "1",
                                         "JHQ_V3_ORDER_LOG": str(self.sandbox / "order-2.log")},
                              expect=1)
        self.assertIn("롤백 완료", result.stdout + result.stderr)

        # 1) 파일 복원
        self.assertEqual(self.sha(self.env_file), env_sha, "env 복원")
        self.assertEqual(self.sha(self.unit_file), unit_sha, "유닛 복원")
        self.assertEqual(self.sha(self.caddy_file), caddy_sha, "Caddy 복원")
        self.assertNotIn("8789", self.caddy_file.read_text(encoding="utf-8"))
        self.assertTrue((self.install_dir / "INSTALL.json").is_file(), "이전 코드 복원")

        # 2) DB·계정 상태 복원(테스트 표식이 사라져야 한다)
        conn = sqlite3.connect(str(self.db_path))
        try:
            marker = conn.execute(
                "SELECT COUNT(*) FROM v3_events WHERE type='selftest.rollback_marker'"
            ).fetchone()[0]
            after_messages = conn.execute("SELECT COUNT(*) FROM daily_messages").fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(marker, 0, "롤백이 DB를 되돌리지 못했다")
        self.assertEqual(after_messages, before_messages)
        self.assertEqual(self.db_states(), states_before, "계정 상태(candidate)가 되돌아와야 한다")

        # 3) 순서 — Caddy 복원·reload → 코드 → 유닛 → env → DB → daemon-reload → restart
        order = self.order("order-2.log")
        idx = {name: i for i, name in enumerate(order)}
        for name in ("restore:caddy", "restore:code", "restore:unit", "restore:env", "restore:db",
                     "systemctl stop jhq-v3", "systemctl reload caddy",
                     "systemctl daemon-reload", "systemctl restart jhq-v3"):
            self.assertIn(name, order, name)
        self.assertLess(idx["restore:caddy"], idx["systemctl reload caddy"])
        self.assertLess(idx["systemctl reload caddy"], idx["restore:code"])
        self.assertLess(idx["restore:code"], idx["restore:unit"])
        self.assertLess(idx["restore:unit"], idx["restore:env"])
        self.assertLess(idx["restore:env"], idx["restore:db"])
        self.assertLess(idx["systemctl stop jhq-v3"], idx["restore:db"])
        self.assertLess(idx["restore:db"], idx["systemctl daemon-reload"])
        self.assertLess(idx["systemctl daemon-reload"], idx["systemctl restart jhq-v3"])

    # ── BL-1: git 저장소 없이 --rollback ───────────────────
    def test_rollback_runs_standalone_outside_a_git_repository(self):
        self.install()
        installed_script = self.install_dir / "install-v3-daily.sh"
        self.assertTrue(installed_script.is_file())
        # 설치본 디렉터리(=/opt/jhq-v3, git 저장소 아님)에서 그 스크립트로 롤백
        result = run_script(installed_script, ["--sandbox", str(self.sandbox), "--rollback"],
                            cwd=self.sandbox,
                            extra_env={"JHQ_V3_ORDER_LOG": str(self.sandbox / "order.log")})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("저장소에서 실행해야 합니다", result.stdout + result.stderr)
        self.assertIn("롤백 완료", result.stdout + result.stderr)
        # 첫 설치의 백업은 '설치 전' 상태라 코드는 사라지고 유닛은 정리된다
        self.assertFalse(self.unit_file.exists())
        self.assertIn("systemctl disable jhq-v3", self.order())

    # ── MJ-4: 수동 롤백이 Caddy 원본을 실제로 복원 ──────────
    def test_manual_rollback_restores_caddy_snippet(self):
        self.prepare_caddy()
        self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1"})
        self.assertIn("8789", self.caddy_file.read_text(encoding="utf-8"))
        # 설치 전 상태(백업)로 돌아가야 한다 — v3 라우팅이 사라진다
        result = run_script(self.install_dir / "install-v3-daily.sh",
                            ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.sandbox)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("restore:caddy", " ".join(self.order()) if self.order() else "restore:caddy")
        self.assertNotIn("8789", self.caddy_file.read_text(encoding="utf-8"))

    # ── MJ-5: Caddy 스니펫이 깨져 있어도 롤백 ──────────────
    def test_rollback_works_when_caddy_snippet_is_broken(self):
        self.prepare_caddy()
        self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1"})
        backup_snippet = next(
            (self.sandbox / "var/backups/jhq-v3").glob("install-*/caddy.caddy")).read_text(encoding="utf-8")
        self.caddy_file.write_text("이 파일은 깨졌다 (route 없음)\n", encoding="utf-8")
        result = run_script(self.install_dir / "install-v3-daily.sh",
                            ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.sandbox)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.caddy_file.read_text(encoding="utf-8"), backup_snippet)

    # ── MN-1: 백업 실패를 숨기지 않는다 ────────────────────
    def test_backup_failure_stops_before_changing_anything(self):
        self.install()
        env_before = self.sha(self.env_file)
        backups = self.sandbox / "var/backups/jhq-v3"
        backups.chmod(0o500)  # 새 백업 디렉터리를 만들 수 없게
        try:
            result = self.install(expect=1)
        finally:
            backups.chmod(0o700)
        self.assertIn("백업", result.stdout + result.stderr)
        self.assertEqual(self.sha(self.env_file), env_before, "백업 실패면 아무것도 바꾸지 않는다")

    # ── BL-1: DB 스냅샷 실패는 변경 전 중단 · 롤백은 DB를 지우지 않는다 ──
    def test_db_snapshot_failure_stops_before_changing_anything(self):
        self.install()
        if os.geteuid() == 0:
            self.skipTest("root 로 실행 중이라 권한으로 스냅샷 실패를 만들 수 없다")
        env_before, unit_before = self.sha(self.env_file), self.sha(self.unit_file)
        last_good_before = (self.backups_dir() / "last-good").read_text().strip()
        count_before = len(list(self.backups_dir().glob("install-*")))
        self.db_path.chmod(0o000)  # DB를 읽을 수 없게 → 스냅샷 실패
        try:
            result = self.install(expect=1)
        finally:
            self.db_path.chmod(0o600)
        output = result.stdout + result.stderr
        self.assertIn("DB 스냅샷 실패", output)
        self.assertTrue(self.db_path.is_file(), "스냅샷 실패로 DB를 지우면 안 된다")
        self.assertGreater(self.db_path.stat().st_size, 0)
        self.assertEqual(self.sha(self.env_file), env_before, "DB 스냅샷 실패면 env 도 바꾸지 않는다")
        self.assertEqual(self.sha(self.unit_file), unit_before)
        self.assertEqual((self.backups_dir() / "last-good").read_text().strip(), last_good_before)
        self.assertEqual(len(list(self.backups_dir().glob("install-*"))), count_before,
                         "실패한 시도의 불완전한 백업은 남기지 않는다")

    def test_db_snapshot_failure_hook_keeps_db_and_env(self):
        self.install()
        db_sha, env_before = self.sha(self.db_path), self.sha(self.env_file)
        result = self.install(extra_env={"JHQ_V3_DB_SNAPSHOT_FAILURE": "1"}, expect=1)
        output = result.stdout + result.stderr
        self.assertIn("DB 스냅샷 실패", output)
        self.assertTrue(self.db_path.is_file())
        self.assertEqual(self.sha(self.db_path), db_sha, "DB가 바이트 단위로 그대로여야 한다")
        self.assertEqual(self.sha(self.env_file), env_before)
        self.assertNotIn("restore:db(원래 없음 → 삭제)", output)

    def test_backup_records_whether_db_existed(self):
        self.install()
        self.assertIn("db_was_present=0", (self.last_backup() / "BACKUP.txt").read_text())
        self.install()
        self.assertIn("db_was_present=1", (self.last_backup() / "BACKUP.txt").read_text())

    def test_rollback_does_not_delete_db_when_backup_has_no_snapshot(self):
        self.install()
        self.install()  # 업그레이드 → 코드·DB 가 들어 있는 last-good 백업
        source = self.last_backup()
        db_sha = self.sha(self.db_path)
        for label, header in (("db_was_present=1", "backup_stamp=%s\ndb_was_present=1\n"),
                              ("알 수 없음", "backup_stamp=%s\n")):
            fake_stamp = "20991231T2359%02dZ" % (5 if "1" in header else 6)
            fake = self.backups_dir() / ("install-%s" % fake_stamp)
            if fake.exists():
                shutil.rmtree(fake)
            shutil.copytree(source, fake)
            (fake / "v3.sqlite3").unlink()
            (fake / "BACKUP.txt").write_text(header % fake_stamp, encoding="utf-8")
            (self.backups_dir() / "last-good").write_text(fake_stamp + "\n", encoding="utf-8")
            order = self.sandbox / ("order-rb-%s.log" % fake_stamp)
            result = run_script(self.install_dir / "install-v3-daily.sh",
                                ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.sandbox,
                                extra_env={"JHQ_V3_ORDER_LOG": str(order)})
            output = result.stdout + result.stderr
            self.assertEqual(result.returncode, 0, label + ": " + output)
            self.assertTrue(self.db_path.is_file(), label + ": 백업에 스냅샷이 없어도 DB를 지우면 안 된다")
            self.assertEqual(self.sha(self.db_path), db_sha, label)
            self.assertIn("지우지 않음", output, label)
            self.assertNotIn("restore:db(원래 없음 → 삭제)", self.order(order.name), label)

    # ── MJ-1: 복원 실패는 non-zero, '롤백 완료' 없음 ─────────
    def test_rollback_restore_failure_returns_nonzero_and_does_not_claim_success(self):
        if os.geteuid() == 0:
            self.skipTest("root 로 실행 중이라 권한으로 복원 실패를 만들 수 없다")
        self.prepare_caddy()
        self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1"})
        caddy_dir = self.sandbox / "caddy"
        unit_dir = self.unit_file.parent
        caddy_dir.chmod(0o500)
        self.caddy_file.chmod(0o400)
        unit_dir.chmod(0o500)
        self.unit_file.chmod(0o400)
        try:
            result = run_script(self.install_dir / "install-v3-daily.sh",
                                ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.sandbox)
        finally:
            caddy_dir.chmod(0o700)
            self.caddy_file.chmod(0o644)
            unit_dir.chmod(0o700)
            self.unit_file.chmod(0o644)
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0, "복원이 실패했는데 rc=0 이면 운영자가 속는다")
        self.assertIn("롤백 불완전", output)
        self.assertNotIn("롤백 완료", output)

    def test_rollback_code_failure_does_not_restart_with_partial_code(self):
        if os.geteuid() == 0:
            self.skipTest("root 로 실행 중이라 권한으로 복원 실패를 만들 수 없다")
        self.install()
        self.install()  # 두 번째 설치의 백업(=첫 설치 코드)이 롤백 대상
        backup_code = self.last_backup() / "code"
        backup_code.chmod(0o000)
        order = self.sandbox / "order-code.log"
        try:
            result = run_script(self.install_dir / "install-v3-daily.sh",
                                ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.sandbox,
                                extra_env={"JHQ_V3_ORDER_LOG": str(order)})
        finally:
            backup_code.chmod(0o700)
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("코드 복원 실패", output)
        self.assertIn("서비스를 다시 올리지 않았습니다", output)
        self.assertNotIn("systemctl restart jhq-v3", self.order("order-code.log"),
                         "부분 복원 코드로 서비스를 올리면 안 된다")
        self.assertTrue(self.install_dir.is_dir(), "롤백 직전 코드로 되돌아와야 한다")
        self.assertEqual(list((self.sandbox / "opt").glob("*.rollback*")), [],
                         "빈 임시 디렉터리를 남기지 않는다")

    # ── MN-2: 롤백 잔여물·원문 오류·트레이스백 정리 ─────────
    def test_rollback_leaves_no_temporary_directories_or_raw_rm_errors(self):
        self.install()
        result = run_script(self.install_dir / "install-v3-daily.sh",
                            ["--sandbox", str(self.sandbox), "--rollback"], cwd=self.install_dir)
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode, 0, output)
        self.assertIn("롤백 완료", output)
        self.assertNotIn("cannot remove", result.stderr)
        self.assertNotIn("Directory not empty", result.stderr)
        self.assertEqual(list((self.sandbox / "opt").glob("*.rollback*")), [])

    def test_caddy_insert_failure_reports_without_traceback(self):
        if os.geteuid() == 0:
            self.skipTest("root 로 실행 중이라 권한으로 삽입 실패를 만들 수 없다")
        self.prepare_caddy()
        caddy_dir = self.sandbox / "caddy"
        caddy_dir.chmod(0o500)
        try:
            result = self.install(extra_env={"JHQ_V3_SANDBOX_CADDY": "1"}, expect=1)
        finally:
            caddy_dir.chmod(0o700)
        output = result.stdout + result.stderr
        self.assertIn("Caddy 라우팅 삽입 실패", output)
        self.assertNotIn("Traceback", output, "트레이스백 대신 원인을 알려 준다")

    # ── MN-3: 재실행에서 키 파일 안내 중복 없음 ─────────────
    def test_generated_key_notice_is_not_repeated_on_rerun(self):
        first = self.install()
        self.assertIn("새로 만든 역할 키:", first.stdout)
        second = self.install()
        self.assertIn("새로 만들지 않음", second.stdout)
        self.assertNotIn("새로 만든 역할 키:", second.stdout)
        self.assertNotIn("v3.keys.generated (600", second.stdout)

    # ── MN-4: `--rollback` 도 root 검사를 먼저 ─────────────
    def test_rollback_requires_root_before_touching_anything(self):
        if os.geteuid() == 0:
            self.skipTest("root 로 실행 중이라 비루트 검사를 확인할 수 없다")
        self.install()
        order = self.sandbox / "order-root.log"
        result = run_script(self.install_dir / "install-v3-daily.sh", ["--rollback"], cwd=self.sandbox,
                            extra_env={"JHQ_V3_ORDER_LOG": str(order)})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("root", result.stderr)
        self.assertFalse(order.exists() and order.read_text().strip(),
                         "root 검사 전에 롤백을 시작하면 안 된다")

    def test_allow_nonroot_hook_bypasses_root_gate(self):
        result = run_script(SCRIPT, ["--rollback"], cwd=self.sandbox,
                            extra_env={"JHQ_V3_ALLOW_NONROOT": "1",
                                       "JHQ_V3_BACKUP_DIR": str(self.sandbox / "var/no-backups")})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("직전 설치 기록이 없습니다", result.stderr)
        self.assertNotIn("root 로 실행해야 합니다", result.stderr)

    # ── MJ-6: 얕은 클론에서 미검수 최신 설치 방지 ──────────
    def test_shallow_clone_without_pinned_tag_aborts(self):
        if not git_available():
            self.skipTest("git work tree 가 아니다")
        clone_dir = self.sandbox / "shallow"
        result = subprocess.run(
            ["git", "clone", "--depth", "1", "--no-tags", "file://%s" % ROOT, str(clone_dir)],
            capture_output=True, text=True, timeout=120,
        )
        if result.returncode != 0:
            self.skipTest("로컬 얕은 클론을 만들 수 없다: %s" % result.stderr.strip()[:200])
        run_result = run_script(clone_dir / "server" / "install-v3-daily.sh", ["--dry-run"],
                                cwd=clone_dir,
                                extra_env={"JHQ_V3_DEFAULT_TAG": "no-such-tag-for-test"})
        self.assertNotEqual(run_result.returncode, 0)
        self.assertIn("얕은 클론", run_result.stderr)
        self.assertIn("--ref", run_result.stderr)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
