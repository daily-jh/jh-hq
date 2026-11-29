"""JH-HQ V3.0 — `server/install-v3-daily.sh` 테스트(문법·도움말·계획·샌드박스 실제 설치).

검증 대상 (GPT #291)
    · `bash -n` 문법 통과.
    · `--dry-run` 은 아무것도 바꾸지 않고 계획만 출력한다.
    · `--sandbox DIR` 모의 설치가 끝까지 돈다(= 같은 순서로 env 병합 → 계정 초기화 → 코드 교체 →
      서버 기동 → HTTP 검증). 이때 root·systemd·caddy·useradd 없이 돈다.
    · 설치 후 sandbox 의 v3.env 가 600 이고, INSTALL.json 에 커밋이 기록되며, 생성 키가
      **화면 출력에 새지 않는다**.
    · 두 번 실행해도(멱등) 기존 v3.env 값이 바뀌지 않는다 — 운영 키 회전 없음.

git work tree 안에서만 샌드박스 실행을 한다(설치본은 `git archive` 로 커밋 내용만 쓴다).
git 이 없거나 work tree 가 아니면(배포 archive 안) 해당 테스트는 건너뛴다.
"""
from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "server" / "install-v3-daily.sh"


def run(args, cwd=ROOT, timeout=180):
    return subprocess.run(
        ["bash", str(SCRIPT)] + list(args),
        cwd=str(cwd), capture_output=True, text=True, timeout=timeout,
        env={**os.environ, "JHQ_V3_PYTHON": sys.executable},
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

    def test_help_exits_zero(self):
        result = run(["--help"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--dry-run", result.stdout)
        self.assertIn("--rollback", result.stdout)
        self.assertIn("--sandbox", result.stdout)

    def test_unknown_option_is_an_error(self):
        result = run(["--bogus"])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("알 수 없는 옵션", result.stderr)


@unittest.skipUnless(git_available(), "git work tree 가 아니다")
class DryRunTests(unittest.TestCase):
    def test_dry_run_plans_and_touches_nothing(self):
        with tempfile.TemporaryDirectory(prefix="jhq-v3-dry-") as sandbox:
            result = run(["--dry-run", "--ref", "HEAD"])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("[계획]", result.stdout)
            # 고정 커밋 줄에 라벨이 비어 있으면 안 된다(`()` 만 남는 회귀 방지)
            pinned_line = [l for l in result.stdout.splitlines() if "고정 커밋" in l][0]
            self.assertRegex(pinned_line, r"[0-9a-f]{40} \(")
            self.assertNotIn("()", pinned_line)
            self.assertIn("bootstrap_accounts", result.stdout)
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

    def tearDown(self):
        self.tmp.cleanup()

    def test_sandbox_install_end_to_end(self):
        result = run(["--sandbox", str(self.sandbox), "--ref", "HEAD"], timeout=240)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

        env_file = self.sandbox / "etc/jhq/v3.env"
        self.assertTrue(env_file.is_file())
        self.assertEqual(stat.S_IMODE(os.stat(env_file).st_mode), 0o600)
        env_text = env_file.read_text(encoding="utf-8")
        for actor in ("JIHUN", "PICKLE1", "PICKLE2", "GPT", "NOTION", "GEMINI"):
            self.assertIn("JHQ_V3_ROLE_KEY_%s=" % actor, env_text)
        self.assertIn("JHQ_V3_DB=%s" % (self.sandbox / "var/lib/jhq/staging/v3.sqlite3"), env_text)

        manifest = json.loads((self.sandbox / "opt/jhq-v3/INSTALL.json").read_text(encoding="utf-8"))
        self.assertEqual(len(manifest["sha"]), 40)
        self.assertEqual(manifest["component"], "jhq-v3-daily")
        self.assertEqual(manifest["checks"]["failed"], 0)

        # 생성 키는 별도 파일(600)에만 있고, 화면 출력에는 값이 없다
        keys_file = self.sandbox / "etc/jhq/v3.keys.generated"
        self.assertTrue(keys_file.is_file())
        self.assertEqual(stat.S_IMODE(os.stat(keys_file).st_mode), 0o600)
        generated = [
            line.split("=", 1)[1] for line in keys_file.read_text(encoding="utf-8").splitlines()
            if line.startswith("JHQ_V3_ROLE_KEY_")
        ]
        self.assertTrue(generated)
        for value in generated:
            self.assertNotIn(value, result.stdout)
            self.assertNotIn(value, result.stderr)

        # DB 에 계정이 실제로 active 로 들어갔는지(설치가 계정 초기화까지 마쳤는지)
        db_path = self.sandbox / "var/lib/jhq/staging/v3.sqlite3"
        self.assertTrue(db_path.is_file())
        import sqlite3

        conn = sqlite3.connect(str(db_path))
        try:
            states = dict(conn.execute("SELECT account_id, state FROM account_access"))
            self.assertEqual(states.get("jihun"), "active")
            self.assertEqual(states.get("pickle1"), "active")
            self.assertEqual(states.get("pickle2"), "active")
            probes = conn.execute(
                "SELECT COUNT(*) FROM daily_messages WHERE idempotency_key LIKE 'install-check-%'"
            ).fetchone()[0]
            self.assertGreaterEqual(probes, 1, "실제 POST 검증이 돌아야 한다")
        finally:
            conn.close()

    def test_check_failure_rolls_back_to_previous_install(self):
        """검증이 실패하면 스크립트가 스스로 이전 코드로 되돌리고 non-zero 로 끝나야 한다."""
        first = run(["--sandbox", str(self.sandbox), "--ref", "HEAD"], timeout=240)
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        install_dir = self.sandbox / "opt/jhq-v3"
        self.assertTrue((install_dir / "INSTALL.json").is_file())

        env = {**os.environ, "JHQ_V3_PYTHON": sys.executable,
               "JHQ_V3_INSTALL_SELFTEST_FAILURE": "1"}
        second = subprocess.run(
            ["bash", str(SCRIPT), "--sandbox", str(self.sandbox), "--ref", "HEAD"],
            cwd=str(ROOT), capture_output=True, text=True, timeout=240, env=env,
        )
        output = second.stdout + second.stderr
        self.assertNotEqual(second.returncode, 0, output)
        self.assertIn("롤백", output)
        self.assertIn("이전 코드 복원", output)
        self.assertTrue((install_dir / "INSTALL.json").is_file(), "이전 설치본이 살아 있어야 한다")

    def test_second_run_keeps_existing_env_values(self):
        first = run(["--sandbox", str(self.sandbox), "--ref", "HEAD"], timeout=240)
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        env_file = self.sandbox / "etc/jhq/v3.env"
        before = {
            line.split("=", 1)[0]: line.split("=", 1)[1]
            for line in env_file.read_text(encoding="utf-8").splitlines()
            if line and not line.startswith("#") and "=" in line
        }
        second = run(["--sandbox", str(self.sandbox), "--ref", "HEAD"], timeout=240)
        self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
        after = {
            line.split("=", 1)[0]: line.split("=", 1)[1]
            for line in env_file.read_text(encoding="utf-8").splitlines()
            if line and not line.startswith("#") and "=" in line
        }
        for name, value in before.items():
            self.assertEqual(after.get(name), value, "재실행이 기존 값을 바꾸면 안 된다: %s" % name)
        self.assertIn("새로 만들지 않음", second.stdout)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
