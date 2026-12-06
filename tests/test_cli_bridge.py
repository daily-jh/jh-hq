"""No network or real CLI. Tests for the offline receipt prototype."""
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.cli_bridge import CliGuard, MockCli, Profile, Request


class TestCliGuard(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-cli-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "fixture.sqlite3"
        self.guard = CliGuard(self.path, enabled=True, kill_switch=False)
        self.req = Request("101", "gpt", "fixture-project", "fixture-model", "a" * 64)
        self.profile = Profile("codex", "gpt", "fixture-project", "fixture-model", "a" * 64, fixture_approved=True)

    def run_fixture(self, mock=None, req=None, profile=None):
        return self.guard.dispatch(req or self.req, profile or self.profile, mock or MockCli())

    def test_disabled_default(self):
        mock = MockCli()
        self.assertEqual(CliGuard(self.path).dispatch(self.req, self.profile, mock).state, "blocked")
        self.assertEqual(mock.calls, 0)

    def test_unapproved_and_wrong_binding(self):
        mock = MockCli()
        for p in [replace(self.profile, fixture_approved=False), replace(self.profile, model="other"), replace(self.profile, project="other"), replace(self.profile, session="other"), replace(self.profile, policy_hash="b" * 64)]:
            self.assertEqual(self.run_fixture(mock, profile=p).state, "blocked")
        self.assertEqual(mock.calls, 0)

    def test_scope_and_injection(self):
        mock = MockCli()
        for r in [replace(self.req, scope="internal"), replace(self.req, source_id="x;echo unsafe"), replace(self.req, policy_hash="bad")]:
            self.assertEqual(self.run_fixture(mock, req=r).state, "blocked")
        self.assertEqual(mock.calls, 0)

    def test_replay_after_restart(self):
        mock = MockCli()
        first = self.run_fixture(mock)
        self.assertEqual(first.state, "result_saved")
        replay = CliGuard(self.path, enabled=True, kill_switch=False).dispatch(self.req, self.profile, mock)
        self.assertEqual((replay.state, replay.result, mock.calls), ("duplicate", first.result, 1))

    def test_cross_actor_and_provider_conflict(self):
        mock = MockCli()
        self.run_fixture(mock)
        self.assertEqual(self.run_fixture(mock, req=replace(self.req, actor="claude"), profile=replace(self.profile, actor="claude")).state, "conflict")
        self.assertEqual(self.run_fixture(mock, profile=replace(self.profile, provider="claude")).state, "conflict")
        self.assertEqual(mock.calls, 1)

    def test_concurrent_claim(self):
        mocks = [MockCli(), MockCli()]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.run_fixture, mocks))
        self.assertEqual(sum(m.calls for m in mocks), 1)
        self.assertEqual(sum(r.state == "result_saved" for r in results), 1)
        self.assertTrue(all(r.state in ("result_saved", "duplicate", "needs_confirmation") for r in results))

    def test_timeout_no_retry(self):
        mock = MockCli("timeout")
        self.assertEqual(self.run_fixture(mock).state, "needs_confirmation")
        self.assertEqual(self.run_fixture(mock).state, "needs_confirmation")
        self.assertEqual(mock.calls, 1)

    def test_crash_no_retry(self):
        mock = MockCli("crash")
        with self.assertRaises(KeyboardInterrupt):
            self.run_fixture(mock)
        after = MockCli()
        self.assertEqual(CliGuard(self.path, enabled=True, kill_switch=False).dispatch(self.req, self.profile, after).state, "needs_confirmation")
        self.assertEqual(after.calls, 0)

    def test_invalid_result_never_completed(self):
        for n, scenario in enumerate(["wrong_model", "wrong_project", "wrong_session", "empty"]):
            mock = MockCli(scenario)
            req = replace(self.req, source_id=str(n))
            self.assertEqual(self.run_fixture(mock, req=req).state, "needs_confirmation")
            self.assertEqual(self.run_fixture(mock, req=req).state, "needs_confirmation")
            self.assertEqual(mock.calls, 1)

    def test_other_transport_and_database_rejected(self):
        self.assertEqual(self.guard.dispatch(self.req, self.profile, object()).state, "blocked")
        with self.assertRaises(ValueError):
            CliGuard("/var/lib/jhq/production.sqlite3")


if __name__ == "__main__":
    unittest.main()
