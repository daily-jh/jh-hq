"""JH-HQ V3.0 — 계정 초기화(`v3.bootstrap_accounts`) 테스트.

검증 대상 (GPT #291 치명 지적)
    · 새 SQLite 에서 피클1·피클2·GPT 는 `candidate` → 403 이다(설치 직후 보고창이 막히는 원인).
    · 실제 역할 키가 env 에 있는 계정만 `active` 로 등록한다 — 키 없는 계정은 등록하지 않는다.
    · 키 값 중복(두 사람이 같은 키) · legacy 공용키와 역할 키 동일값 · 너무 짧은 키는
      **아무것도 쓰지 않고** 중단한다.
    · 이미 `suspended`/`retired` 로 기록된 운영자 결정은 `--force` 없이는 덮지 않는다.
    · 키 값은 출력·JSON·감사 이벤트에 남지 않는다.
    · 같은 초기화를 다시 돌려도 결과가 같다(멱등).

네트워크·외부 호출 없음 — 임시 SQLite 만 쓴다.
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import db  # noqa: E402
from v3.bootstrap_accounts import (  # noqa: E402
    BootstrapError,
    KeyEvidence,
    bootstrap,
    bootstrap_from_env,
    collect_evidence,
    main as bootstrap_main,
    validate,
)
from v3.daily_room import DailyRoomService  # noqa: E402
from v3.http_api import Authenticator, V3Api  # noqa: E402
from v3.registry import Registry  # noqa: E402

OWNER_KEY = "bootstrap-owner-key-0001-abcdef"
P1_KEY = "bootstrap-pickle1-key-0002-abcdef"
P2_KEY = "bootstrap-pickle2-key-0003-abcdef"
GPT_KEY = "bootstrap-gpt-key-0004-abcdefgh"
LEGACY_KEY = "bootstrap-legacy-key-0005-abcdef"

ENV = {
    "JHQ_V3_ROLE_KEY_JIHUN": OWNER_KEY,
    "JHQ_V3_ROLE_KEY_PICKLE1": P1_KEY,
    "JHQ_V3_ROLE_KEY_PICKLE2": P2_KEY,
    "JHQ_V3_ROLE_KEY_GPT": GPT_KEY,
    "JHQ_V3_LEGACY_API_KEY": LEGACY_KEY,
}


class BootstrapCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-bootstrap-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.daily = DailyRoomService(self.conn, self.registry)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    def api(self, keys=None, legacy=None):
        return V3Api(
            self.conn,
            registry=self.registry,
            daily=self.daily,
            authenticator=Authenticator(role_keys=keys or ENV_KEYS, legacy_api_key=legacy),
        )

    def state(self, account: str):
        row = self.conn.execute(
            "SELECT state FROM account_access WHERE account_id=?", (account,)
        ).fetchone()
        return row["state"] if row else None


ENV_KEYS = {
    "jihun": OWNER_KEY,
    "pickle1": P1_KEY,
    "pickle2": P2_KEY,
    "gpt": GPT_KEY,
}


class FreshDatabaseTests(BootstrapCase):
    def test_fresh_database_blocks_everyone_but_owner(self):
        """초기화 전 — 대표는 200, 피클1 은 403 candidate(설치 직후 차단의 실체)."""
        api = self.api()
        status, _ = api.handle("GET", "/api/rooms/daily/contract", {"x-api-key": OWNER_KEY}, None)
        self.assertEqual(status, 200)
        status, payload = api.handle(
            "GET", "/api/rooms/daily/contract", {"x-api-key": P1_KEY}, None)
        self.assertEqual(status, 403)
        self.assertEqual(payload["error"], "account_not_active")
        self.assertEqual(payload["state"], "candidate")

    def test_bootstrap_activates_only_accounts_with_keys(self):
        report = bootstrap_from_env(self.conn, environ=ENV)
        self.assertEqual(report["activated"], 4)
        self.assertEqual(report["missing"], ["gemini", "notion"])
        self.assertEqual(self.state("pickle1"), "active")
        self.assertEqual(self.state("pickle2"), "active")
        self.assertEqual(self.state("gpt"), "active")
        self.assertIsNone(self.state("notion"), "키가 없는 계정은 등록하지 않는다")
        self.assertIsNone(self.state("gemini"))

        api = self.api()
        for key, actor in ((P1_KEY, "pickle1"), (P2_KEY, "pickle2"), (GPT_KEY, "gpt")):
            status, payload = api.handle(
                "GET", "/api/rooms/daily/contract", {"x-api-key": key}, None)
            self.assertEqual(status, 200, actor)
        status, payload = api.handle(
            "GET", "/api/rooms/daily/contract", {"x-api-key": OWNER_KEY}, None)
        self.assertEqual(status, 200)

    def test_owner_can_post_and_pickle_reads(self):
        bootstrap_from_env(self.conn, environ=ENV)
        api = self.api()
        body = json.dumps({"kind": "note", "text": "설치 점검"}).encode()
        status, payload = api.handle(
            "POST", "/api/rooms/daily/messages", {"x-api-key": OWNER_KEY}, body)
        self.assertEqual(status, 201, payload)
        status, payload = api.handle(
            "GET", "/api/rooms/daily/messages", {"x-api-key": P1_KEY}, None)
        self.assertEqual(status, 200)
        self.assertEqual([m["sender"] for m in payload["messages"]], ["jihun"])

    def test_upgrade_env_key_names_are_accepted_as_evidence(self):
        """기존 :8788 env 파일의 `JHQ_KEY_*` 이름도 같은 사람의 키 증거로 인정한다."""
        evidence, warnings = collect_evidence(environ={"JHQ_KEY_PICKLE1": P1_KEY})
        self.assertEqual(list(evidence), ["pickle1"])
        self.assertEqual(evidence["pickle1"].source, "JHQ_KEY_PICKLE1")
        self.assertEqual(evidence["pickle1"].origin, "upgrade")
        self.assertEqual(warnings, [])

    def test_extra_account_is_registered_only_on_request(self):
        env = dict(ENV, **{"JHQ_V3_ROLE_KEY_CLAUDE": "bootstrap-claude-key-0006-abcd"})
        report = bootstrap_from_env(self.conn, environ=env)
        self.assertNotIn("claude", [a["account_id"] for a in report["accounts"]])
        self.assertIsNone(self.state("claude"))
        from v3.bootstrap_accounts import bootstrap_from_env as run

        report = run(self.conn, environ=env,
                     accounts=("jihun", "pickle1", "pickle2", "gpt", "notion", "gemini", "claude"))
        self.assertIn("claude", [a["account_id"] for a in report["accounts"]])
        self.assertEqual(self.state("claude"), "active")


class ValidationTests(BootstrapCase):
    def test_duplicate_role_key_stops_without_writing(self):
        env = dict(ENV, **{"JHQ_V3_ROLE_KEY_PICKLE2": P1_KEY})
        with self.assertRaises(BootstrapError) as ctx:
            bootstrap_from_env(self.conn, environ=env)
        self.assertIn("같은 키 값", str(ctx.exception))
        self.assertIsNone(self.state("pickle1"))
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM account_access").fetchone()["n"], 0)

    def test_role_key_equal_to_legacy_key_stops(self):
        env = dict(ENV, **{"JHQ_V3_LEGACY_API_KEY": P1_KEY})
        with self.assertRaises(BootstrapError) as ctx:
            bootstrap_from_env(self.conn, environ=env)
        self.assertIn("공용키", str(ctx.exception))
        self.assertIsNone(self.state("pickle1"))

    def test_short_key_is_rejected(self):
        env = {"JHQ_V3_ROLE_KEY_PICKLE1": "short-key"}
        with self.assertRaises(BootstrapError) as ctx:
            bootstrap_from_env(self.conn, environ=env)
        self.assertIn("너무 짧습니다", str(ctx.exception))
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM account_access").fetchone()["n"], 0)

    def test_validate_reports_all_problems_at_once(self):
        evidence = {
            "pickle1": KeyEvidence("pickle1", "A", "x" * 20),
            "pickle2": KeyEvidence("pickle2", "B", "x" * 20),
            "gpt": KeyEvidence("gpt", "C", "tiny"),
        }
        with self.assertRaises(BootstrapError) as ctx:
            validate(evidence)
        reasons = [p["reason"] for p in ctx.exception.detail["problems"]]
        self.assertIn("duplicate_role_key", reasons)
        self.assertIn("key_too_short", reasons)


class UnverifiedKeyTests(BootstrapCase):
    """대표 승인 범위 밖 계정은 **새로 만든 키**로 active 로 올리지 않는다(#297·#298 지시)."""

    def test_generated_key_does_not_activate_collab_accounts(self):
        report = bootstrap_from_env(
            self.conn, environ=ENV,
            unverified=["jihun", "pickle1", "pickle2", "gpt", "notion", "gemini"],
        )
        outcomes = {a["account_id"]: a["outcome"] for a in report["accounts"]}
        self.assertEqual(outcomes["gpt"], "skipped_unverified_key")
        # notion·gemini 는 키 자체가 없어 등록 대상이 아니다
        self.assertEqual(report["missing"], ["gemini", "notion"])
        # 대표 승인 범위의 셋은 등록하되 generated_key 로 표시한다
        for actor in ("jihun", "pickle1", "pickle2"):
            self.assertTrue(outcomes[actor].startswith(("activated", "kept")), actor)
        self.assertEqual(self.state("gpt"), None)
        self.assertEqual(report["skipped_unverified"], 1)
        flagged = [a for a in report["accounts"] if a["account_id"] == "pickle1"][0]
        self.assertTrue(flagged["generated_key"])

    def test_verified_key_still_activates_collab_account(self):
        report = bootstrap_from_env(self.conn, environ=ENV, unverified=["pickle2"])
        outcomes = {a["account_id"]: a["outcome"] for a in report["accounts"]}
        self.assertEqual(outcomes["gpt"], "activated_new")
        self.assertEqual(outcomes["pickle2"], "activated_new")

    def test_already_active_account_is_not_demoted_by_unverified_marking(self):
        bootstrap_from_env(self.conn, environ=ENV)
        report = bootstrap_from_env(self.conn, environ=ENV, unverified=["gpt"])
        outcomes = {a["account_id"]: a["outcome"] for a in report["accounts"]}
        self.assertEqual(outcomes["gpt"], "kept_active")
        self.assertEqual(self.state("gpt"), "active")


class IdempotencyAndOperatorStateTests(BootstrapCase):
    def test_second_run_keeps_active_without_new_event(self):
        bootstrap_from_env(self.conn, environ=ENV)
        before = self.conn.execute(
            "SELECT COUNT(*) AS n FROM v3_events WHERE type='account.bootstrap_active'"
        ).fetchone()["n"]
        report = bootstrap_from_env(self.conn, environ=ENV)
        self.assertEqual(report["activated"], 0)
        self.assertEqual(report["kept"], 4)
        after = self.conn.execute(
            "SELECT COUNT(*) AS n FROM v3_events WHERE type='account.bootstrap_active'"
        ).fetchone()["n"]
        self.assertEqual(before, after)

    def test_offline_and_candidate_are_reactivated(self):
        now = db.utc_iso()
        self.conn.execute(
            "INSERT INTO account_access(account_id, state, updated_at) VALUES ('pickle1','offline',?)",
            (now,),
        )
        self.conn.execute(
            "INSERT INTO account_access(account_id, state, updated_at) VALUES ('pickle2','candidate',?)",
            (now,),
        )
        report = bootstrap_from_env(self.conn, environ=ENV)
        outcomes = {a["account_id"]: a["outcome"] for a in report["accounts"]}
        self.assertEqual(outcomes["pickle1"], "reactivated_offline")
        self.assertEqual(outcomes["pickle2"], "reactivated_candidate")
        self.assertEqual(self.state("pickle1"), "active")

    def test_suspended_is_preserved_without_force(self):
        now = db.utc_iso()
        self.conn.execute(
            "INSERT INTO account_access(account_id, state, note, updated_at) "
            "VALUES ('gpt','suspended','운영자 정지',?)",
            (now,),
        )
        report = bootstrap_from_env(self.conn, environ=ENV)
        outcomes = {a["account_id"]: a["outcome"] for a in report["accounts"]}
        self.assertEqual(outcomes["gpt"], "left_suspended")
        self.assertEqual(self.state("gpt"), "suspended")
        self.assertEqual(report["left_operator_state"], 1)

        report = bootstrap_from_env(self.conn, environ=ENV, force=True)
        self.assertEqual(self.state("gpt"), "active")

    def test_dry_run_writes_nothing(self):
        report = bootstrap_from_env(self.conn, environ=ENV, dry_run=True)
        self.assertTrue(report["dry_run"])
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM account_access").fetchone()["n"], 0)
        self.assertEqual(
            self.conn.execute("SELECT COUNT(*) AS n FROM v3_events").fetchone()["n"], 0)


class SecretHygieneTests(BootstrapCase):
    def test_report_and_events_never_contain_key_values(self):
        report = bootstrap_from_env(self.conn, environ=ENV)
        text = json.dumps(report, ensure_ascii=False)
        for key in (OWNER_KEY, P1_KEY, P2_KEY, GPT_KEY, LEGACY_KEY):
            self.assertNotIn(key, text)
        rows = self.conn.execute("SELECT payload_json FROM v3_events").fetchall()
        for row in rows:
            for key in (OWNER_KEY, P1_KEY, P2_KEY, GPT_KEY, LEGACY_KEY):
                self.assertNotIn(key, row["payload_json"])

    def test_public_dict_has_names_and_lengths_only(self):
        evidence, _ = collect_evidence(environ=ENV)
        public = evidence["pickle1"].as_public_dict()
        self.assertEqual(public["actor"], "pickle1")
        self.assertEqual(public["source"], "JHQ_V3_ROLE_KEY_PICKLE1")
        self.assertEqual(public["length"], len(P1_KEY))
        self.assertNotIn(P1_KEY, json.dumps(public))


class CliTests(BootstrapCase):
    def _write_env(self, values) -> str:
        path = Path(self.tmp.name) / "v3.env"
        path.write_text("\n".join("%s=%s" % kv for kv in values.items()) + "\n", encoding="utf-8")
        return str(path)

    def test_cli_activates_and_exits_zero(self):
        env_path = self._write_env(ENV)
        rc = bootstrap_main(["--env-file", env_path, "--db", self.db_path, "--json"])
        self.assertEqual(rc, 0)
        self.assertEqual(self.state("pickle1"), "active")

    def test_cli_exits_three_when_no_key_evidence(self):
        env_path = self._write_env({"JHQ_V3_ENV": "staging"})
        rc = bootstrap_main(["--env-file", env_path, "--db", self.db_path, "--json"])
        self.assertEqual(rc, 3)

    def test_cli_exits_two_on_conflict(self):
        env_path = self._write_env(dict(ENV, **{"JHQ_V3_ROLE_KEY_PICKLE2": P1_KEY}))
        rc = bootstrap_main(["--env-file", env_path, "--db", self.db_path, "--json"])
        self.assertEqual(rc, 2)
        self.assertIsNone(self.state("pickle1"))

    def test_cli_dry_run_does_not_create_accounts(self):
        env_path = self._write_env(ENV)
        rc = bootstrap_main(["--env-file", env_path, "--db", self.db_path, "--json", "--dry-run"])
        self.assertEqual(rc, 0)
        self.assertIsNone(self.state("pickle1"))


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
