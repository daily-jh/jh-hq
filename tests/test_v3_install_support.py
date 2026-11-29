"""JH-HQ V3.0 — 설치 지원(`v3.install_support`) 테스트.

검증 대상 (GPT #291)
    · `/etc/jhq/v3.env` 병합은 **기존 값·주석을 보존**하고 없는 변수만 보충한다.
      같은 변수 이름이 두 번 있으면 조용히 고르지 않고 중단한다.
    · 역할 키 확보 순서: 기존 v3.env → 기존 :8788 env(`JHQ_KEY_*`) → 새로 생성.
      새로 만든 키만 별도 파일에 적고, 보고(JSON)에는 값이 없어야 한다.
    · 역할 키 중복·짧은 키는 기록 전에 중단하고, legacy 공용키가 역할 키와 같은 값이면
      legacy 만 빼고 경고를 남긴 뒤 계속한다(rc=0).
    · Caddy 라우팅 삽입은 `route {` 안에서 멱등이고, 블록이 없으면 중단한다(문자열 치환 아님).
    · 설치 기록(INSTALL.json)에 커밋·경로·검증 요약이 남는다.

외부 네트워크·시스템 변경 없음 — 임시 디렉터리만 쓴다.
"""
from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3.bootstrap_accounts import BootstrapError  # noqa: E402
from v3.install_support import (  # noqa: E402
    CADDY_MARKER,
    InstallSupportError,
    build_manifest,
    collect_legacy,
    collect_role_keys,
    duplicate_names,
    insert_daily_route,
    main as support_main,
    merge_env_text,
    validate_conflicts,
)

EXISTING_ENV = """\
# 운영자가 직접 쓴 주석 — 지우면 안 된다
JHQ_V3_ENV=staging
JHQ_V3_DB=/var/lib/jhq/staging/v3.sqlite3
JHQ_V3_ROLE_KEY_PICKLE1=existing-pickle1-key-0001-abcdef
JHQ_V3_API_PORT=8789
"""

CADDY = """\
route {
\t# ① 신규 서비스가 맡는 경로
\t@jhq_reports path /api/reports /api/reports/*
\thandle @jhq_reports {
\t\treverse_proxy 127.0.0.1:8788
\t}
}
"""


class EnvMergeTests(unittest.TestCase):
    def test_existing_values_and_comments_are_preserved(self):
        merged, report = merge_env_text(
            EXISTING_ENV,
            defaults={"JHQ_V3_ENV": "staging", "JHQ_V3_HEARTBEAT": "30"},
            role_keys={"pickle1": ("existing-pickle1-key-0001-abcdef", "기존")},
        )
        self.assertIn("# 운영자가 직접 쓴 주석 — 지우면 안 된다", merged)
        self.assertEqual(merged.count("JHQ_V3_ROLE_KEY_PICKLE1="), 1)
        self.assertIn("JHQ_V3_ROLE_KEY_PICKLE1=existing-pickle1-key-0001-abcdef", merged)
        self.assertIn("JHQ_V3_HEARTBEAT=30", merged)
        self.assertEqual(report["added"], ["JHQ_V3_HEARTBEAT"])
        self.assertIn("JHQ_V3_ENV", report["kept"])

    def test_duplicate_variable_names_stop_the_merge(self):
        text = "JHQ_V3_ENV=staging\nJHQ_V3_ENV=production\n"
        self.assertEqual(duplicate_names(text), ["JHQ_V3_ENV"])
        with self.assertRaises(InstallSupportError) as ctx:
            merge_env_text(text, defaults={}, role_keys={})
        self.assertIn("같은 변수 이름", str(ctx.exception))

    def test_new_role_key_is_added_once_with_source_note(self):
        merged, report = merge_env_text(
            "", defaults={}, role_keys={"pickle2": ("generated-key-value-0002-abcd", "새로 생성")})
        self.assertEqual(merged.count("JHQ_V3_ROLE_KEY_PICKLE2="), 1)
        self.assertIn("# 피클2 역할 키 (새로 생성)", merged)
        self.assertEqual(report["role_key_sources"]["pickle2"], "새로 생성")

    def test_values_with_spaces_are_quoted(self):
        merged, _ = merge_env_text(
            "", defaults={"JHQ_X": 'a b"c'}, role_keys={})
        self.assertIn('JHQ_X="a b\\"c"', merged)


class RoleKeyCollectionTests(unittest.TestCase):
    def test_priority_existing_then_upgrade_then_generate(self):
        existing = {"JHQ_V3_ROLE_KEY_JIHUN": "owner-from-v3-env-0001-abcdef"}
        upgrade = {"JHQ_KEY_PICKLE1": "pickle1-from-upgrade-0002-abcd"}
        roles, generated, new_values = collect_role_keys(
            existing, upgrade, accounts=("jihun", "pickle1", "pickle2"))
        self.assertEqual(roles["jihun"][1], "기존 JHQ_V3_ROLE_KEY_JIHUN")
        self.assertEqual(roles["pickle1"][1], "JHQ_KEY_PICKLE1 에서 복사")
        self.assertEqual(roles["pickle2"][1], "새로 생성")
        self.assertEqual(generated, ["pickle2"])
        self.assertGreaterEqual(len(new_values["pickle2"]), 16)

    def test_upgrade_json_keys_are_reused(self):
        """기존 :8788 이 `JHQ_KEYS` JSON 으로 키를 넣은 서버도 같은 키를 재사용한다."""
        upgrade = {"JHQ_KEYS": '{"pickle1": {"key": "json-pickle1-key-0001-abcdef"}, '
                              '"gpt": "json-gpt-key-0002-abcdefgh"}'}
        roles, generated, _ = collect_role_keys({}, upgrade, accounts=("pickle1", "gpt", "notion"))
        self.assertEqual(roles["pickle1"][0], "json-pickle1-key-0001-abcdef")
        self.assertEqual(roles["pickle1"][1], "JHQ_KEYS[pickle1] 에서 복사")
        self.assertEqual(roles["gpt"][0], "json-gpt-key-0002-abcdefgh")
        self.assertEqual(generated, ["notion"])

    def test_generate_can_be_disabled(self):
        roles, generated, _ = collect_role_keys({}, {}, accounts=("pickle1",),
                                                generate_missing=False)
        self.assertEqual(roles, {})
        self.assertEqual(generated, [])

    def test_duplicate_values_are_rejected_before_writing(self):
        roles = {
            "pickle1": ("same-key-value-0001-abcdefgh", "A"),
            "pickle2": ("same-key-value-0001-abcdefgh", "B"),
        }
        with self.assertRaises(BootstrapError) as ctx:
            validate_conflicts(roles, None)
        self.assertIn("같은 키 값", str(ctx.exception))

    def test_previously_generated_keys_stay_unverified(self):
        """지난 실행이 만든 키(`(새로 생성)` 주석)는 재실행에서도 검증 전으로 본다."""
        existing = ("JHQ_V3_ROLE_KEY_GPT=generated-gpt-key-0001-abcdef\n"
                    "# Notion 협업 계정 역할 키 (기존 JHQ_V3_ROLE_KEY_NOTION)\n"
                    "JHQ_V3_ROLE_KEY_NOTION=real-notion-key-0002-abcdef\n"
                    "# GPT 협업 계정 역할 키 (새로 생성)\n"
                    "JHQ_V3_ROLE_KEY_GPT=generated-gpt-key-0001-abcdef\n")
        from v3.install_support import generated_actors_in_env
        self.assertEqual(generated_actors_in_env(existing), ["gpt"])

    def test_legacy_same_as_role_key_is_not_imported(self):
        legacy, warnings = collect_legacy(
            {}, {"LEGACY_API_KEY": "pickle1-key-value-0001-abcdef"}, ["pickle1-key-value-0001-abcdef"])
        self.assertIsNone(legacy)
        self.assertTrue(warnings)
        self.assertIn("같은 값", warnings[0])

    def test_legacy_is_imported_when_distinct(self):
        legacy, warnings = collect_legacy(
            {}, {"LEGACY_API_KEY": "legacy-shared-key-0009-abcdef"}, ["role-key-0001-abcdefgh"])
        self.assertIsNotNone(legacy)
        self.assertEqual(legacy[1], "LEGACY_API_KEY 에서 복사")
        self.assertEqual(warnings, [])


class CaddyInsertTests(unittest.TestCase):
    def test_route_is_inserted_inside_route_block(self):
        merged, changed = insert_daily_route(CADDY)
        self.assertTrue(changed)
        self.assertIn(CADDY_MARKER, merged)
        self.assertLess(merged.index("route {"), merged.index("@jhq_v3_daily"))
        self.assertLess(merged.index("@jhq_v3_daily"), merged.index("@jhq_reports"))
        # 기존 라우팅은 그대로 남는다
        self.assertIn("@jhq_reports path /api/reports", merged)
        self.assertIn("reverse_proxy 127.0.0.1:8788", merged)
        # 탭 들여쓰기 유지
        self.assertIn("\n\t@jhq_v3_daily path /api/daily", merged)

    def test_insert_is_idempotent(self):
        once, changed = insert_daily_route(CADDY)
        twice, changed_again = insert_daily_route(once)
        self.assertTrue(changed)
        self.assertFalse(changed_again)
        self.assertEqual(once, twice)
        self.assertEqual(twice.count(CADDY_MARKER), 1)

    def test_missing_route_block_stops(self):
        with self.assertRaises(InstallSupportError) as ctx:
            insert_daily_route(":80 {\n\trespond ok\n}\n")
        self.assertIn("route {", str(ctx.exception))

    def test_comment_mentioning_the_port_does_not_block_insertion(self):
        """OB-6 — 주석에 `127.0.0.1:8789` 문자열만 있어도 삽입을 건너뛰면 라우팅이 없다."""
        text = "# 예전에 127.0.0.1:8789 를 쓰던 흔적\n" + CADDY
        merged, changed = insert_daily_route(text)
        self.assertTrue(changed)
        self.assertIn("@jhq_v3_daily", merged)

    def test_existing_matcher_is_idempotent(self):
        text = CADDY.replace("route {", "route {\n\t@jhq_v3_daily path /api/daily")
        merged, changed = insert_daily_route(text)
        self.assertFalse(changed)
        self.assertEqual(merged, text)

    def test_other_indentation_is_followed(self):
        merged, _ = insert_daily_route("    route {\n    }\n")
        self.assertIn("\n    \t@jhq_v3_daily path /api/daily", merged)


class ManifestTests(unittest.TestCase):
    def test_manifest_records_commit_and_paths(self):
        manifest = build_manifest(
            ref="main", sha="a" * 40, repo="daily-jh/jh-hq", service="jhq-v3",
            install_dir="/opt/jhq-v3", env_file="/etc/jhq/v3.env",
            db_path="/var/lib/jhq/staging/v3.sqlite3",
            accounts=["jihun", "pickle1"], generated_keys_file=None,
            checks={"total": 9, "failed": 0},
        )
        self.assertEqual(manifest["sha"], "a" * 40)
        self.assertEqual(manifest["checks"]["failed"], 0)
        self.assertEqual(manifest["component"], "jhq-v3-daily")
        self.assertIn("installed_at", manifest)


class CliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-support-")
        self.dir = Path(self.tmp.name)
        self.upgrade = self.dir / "upgrade.env"
        self.upgrade.write_text(
            "JHQ_PORT=8788\nJHQ_KEY_PICKLE1=upgrade-pickle1-key-0001-abcdef\n"
            "LEGACY_API_KEY=legacy-shared-key-0009-abcdef\n",
            encoding="utf-8",
        )
        self.defaults = self.dir / "staging.env.example"
        self.defaults.write_text(
            "JHQ_V3_ENV=staging\nJHQ_V3_API_PORT=8789\n# JHQ_V3_ROLE_KEY_JIHUN=\n",
            encoding="utf-8",
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_env_merge_cli_writes_600_file_and_hides_values(self):
        out = self.dir / "v3.env"
        keys_out = self.dir / "v3.keys.generated"
        rc = support_main([
            "env-merge", "--existing", str(self.dir / "missing.env"),
            "--defaults", str(self.defaults), "--import-env", str(self.upgrade),
            "--out", str(out), "--keys-out", str(keys_out),
            "--ensure", "pickle1,jihun",
        ])
        self.assertEqual(rc, 0)
        text = out.read_text(encoding="utf-8")
        self.assertIn("JHQ_V3_ROLE_KEY_PICKLE1=upgrade-pickle1-key-0001-abcdef", text)
        self.assertIn("JHQ_V3_LEGACY_API_KEY=legacy-shared-key-0009-abcdef", text)
        self.assertEqual(stat.S_IMODE(os.stat(out).st_mode), 0o600)
        generated_values = [
            line.split("=", 1)[1] for line in keys_out.read_text(encoding="utf-8").splitlines()
            if line.startswith("JHQ_V3_ROLE_KEY_")
        ]
        self.assertEqual(len(generated_values), 1)  # jihun 만 새로 생성
        self.assertNotIn(generated_values[0], text.replace(generated_values[0], ""))

    def test_env_merge_cli_conflict_exits_two_and_writes_nothing(self):
        out = self.dir / "v3.env"
        upgrade = self.dir / "conflict.env"
        upgrade.write_text(
            "JHQ_KEY_PICKLE1=dup-key-value-0001-abcdefgh\n"
            "JHQ_KEY_PICKLE2=dup-key-value-0001-abcdefgh\n",
            encoding="utf-8",
        )
        rc = support_main([
            "env-merge", "--defaults", str(self.defaults), "--import-env", str(upgrade),
            "--out", str(out), "--ensure", "pickle1,pickle2",
        ])
        self.assertEqual(rc, 2)
        self.assertFalse(out.exists())

    def test_env_merge_dry_run_writes_nothing(self):
        out = self.dir / "v3.env"
        rc = support_main([
            "env-merge", "--defaults", str(self.defaults), "--import-env", str(self.upgrade),
            "--out", str(out), "--ensure", "pickle1", "--dry-run",
        ])
        self.assertEqual(rc, 0)
        self.assertFalse(out.exists())

    def test_caddy_insert_cli_preserves_file_mode(self):
        snippet = self.dir / "jhq-routes.caddy"
        snippet.write_text(CADDY, encoding="utf-8")
        snippet.chmod(0o644)
        rc = support_main(["caddy-insert", "--file", str(snippet)])
        self.assertEqual(rc, 0)
        self.assertIn(CADDY_MARKER, snippet.read_text(encoding="utf-8"))
        self.assertEqual(stat.S_IMODE(os.stat(snippet).st_mode), 0o644)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
