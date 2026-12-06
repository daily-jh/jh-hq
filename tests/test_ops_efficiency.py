import sys
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.ops_efficiency import (WakeFacts, select_context, wake_decision,
    canonical_path, overlaps, check_write_set, format_report)


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.docs = {"core": b"policy", "role:gpt": b"role", "topic:qa": b"qa",
                     "topic:development": b"dev", "topic:schedule": b"not selected"}
        self.hashes = {k: sha256(v).hexdigest() for k, v in self.docs.items()}

    def bundle(self, **kw):
        args = dict(account="gpt", topic_ids=["qa"], documents=self.docs, approved_hashes=self.hashes)
        return select_context(**dict(args, **kw))

    def test_select_only_needed(self):
        b = self.bundle()
        self.assertEqual(b.names, ("core", "role:gpt", "topic:qa"))
        self.assertNotIn(b"not selected", b.body)
        self.assertEqual(b.byte_count, len(b.body))
        self.assertEqual(b.digest, sha256(b.body).hexdigest())

    def test_deterministic_order(self):
        self.assertEqual(self.bundle(topic_ids=["qa", "development"]),
                         self.bundle(topic_ids=["development", "qa"]))

    def test_missing_or_tampered_policy(self):
        for docs in ({}, dict(self.docs, core=b"changed"), dict(self.docs, **{"topic:qa": b"changed"})):
            with self.assertRaises(ValueError):
                self.bundle(documents=docs)

    def test_topic_validation(self):
        for topics in (["../security"], ["qa", "qa"], ["qa", "security", "workflow", "schedule"], "qa"):
            with self.assertRaises(ValueError):
                self.bundle(topic_ids=topics)

    def test_budget_fails_without_dropping_core(self):
        with self.assertRaises(ValueError):
            self.bundle(max_bytes=5)

    def test_no_unknown_role_fallback(self):
        for account in ("claude", "../gpt", "unknown"):
            with self.assertRaises(ValueError):
                self.bundle(account=account)


class WakeTests(unittest.TestCase):
    def setUp(self):
        self.f = WakeFacts(True, True, True, True, True, False, False, 1)
        self.now = datetime(2026, 12, 6, 0, 0, tzinfo=timezone.utc)

    def test_empty_queue_idle(self):
        self.assertEqual(wake_decision(WakeFacts(), self.now), "IDLE")

    def test_unknown_and_prior_intent_block(self):
        for field, val in (("release_approved",False),("profile_verified",None),
                ("quota_available",False),("budget_allowed",False),("source_authenticated",False),
                ("kill_switch",True),("prior_intent",True),("pending_count",True)):
            self.assertEqual(wake_decision(replace(self.f, **{field:val}), self.now, [(0,1439)]), "BLOCKED")

    def test_kst_boundaries(self):
        self.assertEqual(wake_decision(self.f,self.now,[(540,600)]),"ELIGIBLE_WINDOW")
        self.assertEqual(wake_decision(self.f,self.now,[(480,540)]),"WAIT_WINDOW")
        self.assertEqual(wake_decision(self.f,self.now),"WAIT_WINDOW")

    def test_overnight_window(self):
        at = datetime(2026,12,6,17,0,tzinfo=timezone.utc) # 02:00 KST
        self.assertEqual(wake_decision(self.f,at,[(1320,180)]),"ELIGIBLE_WINDOW")
        self.assertEqual(wake_decision(self.f,self.now,[(1320,180)]),"WAIT_WINDOW")

    def test_urgent_not_override_security(self):
        urgent = replace(self.f,urgent_approved=True)
        self.assertEqual(wake_decision(urgent,self.now),"ELIGIBLE_URGENT")
        self.assertEqual(wake_decision(replace(urgent,kill_switch=True),self.now),"BLOCKED")

    def test_invalid_window_or_clock(self):
        for windows in ([(1,1)],[(0,1440)],[(False,60)],"bad"):
            self.assertEqual(wake_decision(self.f,self.now,windows),"BLOCKED")
        self.assertEqual(wake_decision(self.f,self.now.replace(tzinfo=None)),"BLOCKED")


class WriteTests(unittest.TestCase):
    def test_path_rejects_escapes(self):
        for p in ("../a","/a","a/../b","a//b","a\\b",".git/config","a/.GIT/config","a/.", "a/ ", "a\x00b"):
            with self.assertRaises(ValueError): canonical_path(p)

    def test_folder_and_case_overlap(self):
        self.assertTrue(overlaps("server/v3","server/v3/a.py"))
        self.assertTrue(overlaps("A.py","a.py"))
        self.assertFalse(overlaps("server/v3","server/v30"))

    def test_revision_cas_and_rename(self):
        expected={"a.py":"a"*40,"b.py":None}
        ok=check_write_set(["a.py","b.py"],active_paths=[],expected_revisions=expected,actual_revisions=expected)
        self.assertFalse(ok.conflicts)
        bad=check_write_set(["a.py","b.py"],active_paths=["B.py"],expected_revisions=expected,
                            actual_revisions={"a.py":"b"*40,"b.py":None})
        self.assertIn(("a.py","stale_or_invalid_revision"),bad.conflicts)
        self.assertIn(("b.py","active_write_overlap"),bad.conflicts)

    def test_unknown_revision_not_absent(self):
        self.assertEqual(check_write_set(["x"],active_paths=[],expected_revisions={"x":None},
            actual_revisions={}).conflicts,(("x","revision_unknown"),))

    def test_duplicate_paths(self):
        with self.assertRaises(ValueError):
            check_write_set(["x","X"],active_paths=[],expected_revisions={},actual_revisions={})


class ReportTests(unittest.TestCase):
    def test_three_lines(self):
        s=format_report("msg:hq:1","gpt","검수 대기","가상 결과","PR fixture","독립 QA 필요")
        self.assertEqual(len(s.splitlines()),3)
        self.assertIn("검수 대기",s)

    def test_no_blank_or_multiline_or_truncation(self):
        for evidence in ("", "a\nb", "a\u2028b", "a"*401):
            with self.assertRaises(ValueError):
                format_report("1","gpt","진행","fixture",evidence,"next")

    def test_no_invented_state(self):
        with self.assertRaises(ValueError):
            format_report("1","gpt","자동 완료 추정","fixture","fixture","next")


if __name__ == "__main__":
    unittest.main(verbosity=2)
