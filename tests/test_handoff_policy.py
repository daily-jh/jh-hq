import sys
import unittest
from dataclasses import replace
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.handoff_policy import Binding, Profile, Readiness, check_preflight, operating_mode, policy_matches


class TestPolicy(unittest.TestCase):
    def setUp(self):
        self.snapshot = b"approved synthetic fixture"
        self.binding = Binding("gpt", "gpt.plan", "fixture-project", "fixture-model", "new", "1.0", sha256(self.snapshot).hexdigest())
        self.facts = Readiness(True, True, True, False, True, False, False, False)
        self.profile = Profile(self.binding, True, True, True, True, 100.0)
        self.task = dict(idempotency_key="msg:hq:123", requester="jihun", parent_task_id=None,
                         assigned_account="gpt", executing_account="gpt", assigned_role="gpt.plan", executing_role="gpt.plan",
                         policy_version="1.0", data_scope=["synthetic"], status="RUNNING", started_at="fixture", version=3, fencing_token=1)

    def decision(self, **overrides):
        args = dict(facts=self.facts, task=self.task, caller="gpt", expected_version=3, fencing_token=1,
                    requested=self.binding, profile=self.profile, snapshot=self.snapshot, now=101)
        args.update(overrides)
        return check_preflight(**args)

    def test_modes(self):
        self.assertEqual(operating_mode(Readiness()), "SAFE_HANDOFF")
        self.assertEqual(operating_mode(self.facts), "PRIMARY")
        self.assertEqual(operating_mode(replace(self.facts, pickle1_ready=False, pickle2_ready=True)), "PRIMARY")
        alt = replace(self.facts, pickle1_ready=False, alternate_ready=True, alternate_approved=True)
        self.assertEqual(operating_mode(alt), "SERVER_LED")
        self.assertEqual(operating_mode(replace(alt, alternate_approved=False)), "SAFE_HANDOFF")
        self.assertEqual(operating_mode(replace(alt, kill_switch=True)), "SAFE_HANDOFF")

    def test_positive_is_only_preflight(self):
        self.assertEqual(self.decision().reason, "preflight_only")
        self.assertTrue(self.decision().allowed)

    def test_unknown_and_kill_switch(self):
        for field, value in [("aws_ok", None), ("release_approved", False), ("p0_passed", False), ("kill_switch", True)]:
            self.assertFalse(self.decision(facts=replace(self.facts, **{field: value})).allowed)

    def test_mode_not_substitution(self):
        alt = replace(self.facts, pickle1_ready=False, alternate_ready=True, alternate_approved=True)
        self.assertFalse(self.decision(facts=alt).allowed)
        self.assertTrue(self.decision(facts=alt, profile=replace(self.profile, mode="SERVER_LED")).allowed)
        self.assertFalse(self.decision(facts=alt, profile=replace(self.profile, mode="SERVER_LED", binding=replace(self.binding, account="claude"))).allowed)

    def test_profile_and_quota(self):
        for field in ["enabled", "approved", "quota_available", "budget_allowed"]:
            self.assertFalse(self.decision(profile=replace(self.profile, **{field: False})).allowed)

    def test_verification_time(self):
        for value in [None, float("nan"), float("inf"), 102, -800]:
            self.assertFalse(self.decision(profile=replace(self.profile, verified_at=value)).allowed)
        self.assertFalse(self.decision(now=1000).allowed)
        self.assertFalse(self.decision(verification_ttl=901).allowed)

    def test_exact_binding(self):
        for field in ["account", "role", "project", "model", "session", "policy_version", "policy_sha256"]:
            self.assertFalse(self.decision(requested=replace(self.binding, **{field: "wrong"})).allowed)

    def test_policy_snapshot(self):
        self.assertTrue(policy_matches(self.snapshot, self.binding.policy_sha256))
        self.assertFalse(self.decision(snapshot=b"changed").allowed)
        self.assertFalse(self.decision(task=dict(self.task, policy_version="old")).allowed)

    def test_canonical_and_scope(self):
        for change in [dict(idempotency_key="arbitrary"), dict(parent_task_id="parent"), dict(requester="gpt"), dict(data_scope=["internal"]), dict(data_scope=["synthetic", "restricted"])]:
            self.assertFalse(self.decision(task=dict(self.task, **change)).allowed)

    def test_actor_and_started(self):
        self.assertFalse(self.decision(caller="claude").allowed)
        for change in [dict(executing_account="claude"), dict(assigned_role="gpt.ux"), dict(executing_role="gpt.ux"), dict(status="ACKNOWLEDGED"), dict(started_at=None)]:
            self.assertFalse(self.decision(task=dict(self.task, **change)).allowed)

    def test_version_and_fence(self):
        for change in [dict(expected_version=2), dict(fencing_token=0), dict(fencing_token=True), dict(expected_version=None)]:
            self.assertFalse(self.decision(**change).allowed)


if __name__ == "__main__":
    unittest.main()
