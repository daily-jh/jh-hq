"""JH-HQ V3.0 — 설치 후 검증(`v3.install_checks`) 테스트.

검증 대상 (GPT #291)
    · 401/403/502 를 '설치 성공'으로 착각하지 않도록 **경로별 기대 코드**를 실제로 확인한다.
    · 대표·피클1·피클2: whoami·contract·messages GET 200, note POST 200/201(실제 쓰기 경로).
    · 협업(gpt)의 `report` POST 는 403 `daily_report_kind_forbidden`(쓰지 않고 거부).
    · 익명 401 · legacy 공용키 조회 200 · 쓰기 403 `legacy_shared_key_forbidden` ·
      CORS 프리플라이트 204.
    · active 가 아닌 계정이 섞이면 검증이 실패로 끝난다(설치 스크립트가 롤백하는 조건).
    · 키 값은 결과에 남지 않는다.

loopback 소켓만 쓰고 외부 호출은 없다.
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
from v3.bootstrap_accounts import bootstrap_from_env  # noqa: E402
from v3.daily_room import DailyRoomService  # noqa: E402
from v3.http_api import Authenticator, V3Api, make_request_handler, V3HTTPServer  # noqa: E402
from v3.install_checks import (  # noqa: E402
    CheckFailure,
    main as checks_main,
    run_checks,
    summarize,
)
from v3.registry import Registry  # noqa: E402

OWNER_KEY = "checks-owner-key-0001-abcdefgh"
P1_KEY = "checks-pickle1-key-0002-abcdef"
P2_KEY = "checks-pickle2-key-0003-abcdef"
GPT_KEY = "checks-gpt-key-0004-abcdefgh"
LEGACY_KEY = "checks-legacy-key-0005-abcdef"

KEYS = {
    "JHQ_V3_ROLE_KEY_JIHUN": OWNER_KEY,
    "JHQ_V3_ROLE_KEY_PICKLE1": P1_KEY,
    "JHQ_V3_ROLE_KEY_PICKLE2": P2_KEY,
    "JHQ_V3_ROLE_KEY_GPT": GPT_KEY,
    "JHQ_V3_LEGACY_API_KEY": LEGACY_KEY,
}


class LiveServerCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v3-checks-")
        self.db_path = str(Path(self.tmp.name) / "v3.sqlite3")
        self.conn = db.connect(self.db_path)
        self.registry = Registry(self.conn)
        self.server = None

    def start(self, activate=("pickle1", "pickle2", "gpt")):
        env = dict(KEYS)
        if not activate:
            env = {"JHQ_V3_ROLE_KEY_JIHUN": OWNER_KEY}
        else:
            env = {
                "JHQ_V3_ROLE_KEY_JIHUN": OWNER_KEY,
                "JHQ_V3_LEGACY_API_KEY": LEGACY_KEY,
            }
            for actor in activate:
                env["JHQ_V3_ROLE_KEY_%s" % actor.upper()] = {
                    "pickle1": P1_KEY, "pickle2": P2_KEY, "gpt": GPT_KEY,
                }[actor]
        bootstrap_from_env(self.conn, environ=env)
        role_keys = {"jihun": OWNER_KEY, "pickle1": P1_KEY, "pickle2": P2_KEY, "gpt": GPT_KEY}
        api = V3Api(
            db_path=self.db_path,
            authenticator=Authenticator(role_keys=role_keys, legacy_api_key=LEGACY_KEY),
        )
        self.server = V3HTTPServer(("127.0.0.1", 0), make_request_handler(api))
        self.server.daemon_threads = True
        import threading

        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        host, port = self.server.server_address[:2]
        return "http://127.0.0.1:%d" % port

    def tearDown(self):
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()
        self.conn.close()
        self.tmp.cleanup()

    def keys(self):
        return {"jihun": OWNER_KEY, "pickle1": P1_KEY, "pickle2": P2_KEY, "gpt": GPT_KEY}


class PassingChecksTests(LiveServerCase):
    def test_all_checks_pass_on_a_bootstrapped_server(self):
        base = self.start()
        results = run_checks(self.keys(), LEGACY_KEY, local_base=base, public_base=None,
                             upgrade_base=None, office_base=None, allow_local_only=True)
        summary = summarize(results)
        failed = [item for item in summary["results"] if not item["ok"]]
        self.assertEqual(failed, [])
        names = {item["check"] for item in summary["results"]}
        for expected in ("local_health", "whoami_jihun", "contract_pickle1", "read_messages_pickle2",
                         "write_note_jihun", "write_note_pickle1", "gpt_report_forbidden",
                         "anonymous_contract", "legacy_read_contract", "legacy_read_messages",
                         "legacy_write_forbidden", "cors_preflight"):
            self.assertIn(expected, names)
        self.assertTrue(summary["ok"])

    def test_probe_is_idempotent(self):
        base = self.start()
        first = run_checks(self.keys(), LEGACY_KEY, local_base=base, allow_local_only=True)
        second = run_checks(self.keys(), LEGACY_KEY, local_base=base, allow_local_only=True)
        self.assertTrue(summarize(first)["ok"])
        self.assertTrue(summarize(second)["ok"])
        row = self.conn.execute(
            "SELECT COUNT(*) AS n FROM daily_messages WHERE idempotency_key LIKE 'install-check-%'"
        ).fetchone()
        self.assertLessEqual(row["n"], 3, "재실행해도 설치 점검 줄이 늘어나지 않는다")

    def test_no_key_values_in_results(self):
        base = self.start()
        results = run_checks(self.keys(), LEGACY_KEY, local_base=base, allow_local_only=True)
        text = json.dumps(results, ensure_ascii=False)
        for key in (OWNER_KEY, P1_KEY, P2_KEY, GPT_KEY, LEGACY_KEY):
            self.assertNotIn(key, text)

    def test_public_base_is_required_unless_local_only(self):
        base = self.start()
        with self.assertRaises(CheckFailure):
            run_checks(self.keys(), None, local_base=base, public_base=None, allow_local_only=False)


class FailingChecksTests(LiveServerCase):
    def test_inactive_pickle2_fails_installation_checks(self):
        """pickle2 키가 env 에 없어 active 로 등록되지 않은 경우 — 설치 검증이 실패해야 한다."""
        base = self.start(activate=("pickle1",))
        results = run_checks(self.keys(), LEGACY_KEY, local_base=base, allow_local_only=True)
        summary = summarize(results)
        self.assertFalse(summary["ok"])
        bad = {item["check"] for item in summary["results"] if not item["ok"]}
        self.assertIn("contract_pickle2", bad)
        self.assertIn("write_note_pickle2", bad)

    def test_wrong_service_fails_health(self):
        base = self.start()
        results = run_checks(self.keys(), LEGACY_KEY, local_base=base + "/nope",
                             allow_local_only=True)
        self.assertFalse(summarize(results)["ok"])


class CliTests(LiveServerCase):
    def test_cli_env_file_returns_zero(self):
        base = self.start()
        env_path = Path(self.tmp.name) / "v3.env"
        env_path.write_text("\n".join("%s=%s" % kv for kv in KEYS.items()) + "\n", encoding="utf-8")
        rc = checks_main(["--env-file", str(env_path), "--local", base,
                          "--upgrade", "", "--office", "", "--allow-local-only"])
        self.assertEqual(rc, 0)

    def test_cli_without_owner_key_returns_two(self):
        env_path = Path(self.tmp.name) / "empty.env"
        env_path.write_text("JHQ_V3_ENV=staging\n", encoding="utf-8")
        rc = checks_main(["--env-file", str(env_path), "--local", "http://127.0.0.1:1",
                          "--upgrade", "", "--office", "", "--allow-local-only"])
        self.assertEqual(rc, 2)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
