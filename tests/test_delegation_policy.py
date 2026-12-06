import sys
import unittest
from dataclasses import replace
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.delegation_policy import *

class DelegationTests(unittest.TestCase):
    def setUp(self):
        self.identity = Identity("pickle1", "role_key", "agent")
        self.source = Source("186", "jihun", "jh-hq", "development", True)
        self.grant = Grant("pickle1", frozenset({"jh-hq"}), 200, True)
        self.target = Target("claude", "claude.be", True, True, "cli", 200)
        self.roles = {"claude.be":"claude","gemini.research":"gemini"}
    def decide(self, **kw):
        args = dict(identity=self.identity, source=self.source, grant=self.grant,
                    target=self.target, roles=self.roles, now=100, enabled=True)
        args.update(kw)
        return plan(**args)
    def test_coordinator(self):
        d=self.decide()
        self.assertTrue(d.allowed)
        self.assertEqual(d.source_key,"msg:hq:186")
        self.assertEqual(d.delivery,"handoff_pending")
        self.assertFalse(d.execution_allowed)
    def test_default_disabled(self):
        self.assertEqual(self.decide(enabled=False).reason,"disabled")
    def test_shared_key(self):
        self.assertFalse(self.decide(identity=replace(self.identity,credential="legacy_shared_key")).allowed)
    def test_impersonated_owner(self):
        self.assertFalse(self.decide(identity=Identity("pickle1","role_key","owner")).allowed)
    def test_owner(self):
        self.assertTrue(self.decide(identity=Identity("jihun","role_key","owner"),grant=None).allowed)
    def test_unprivileged(self):
        self.assertFalse(self.decide(identity=Identity("claude","role_key","agent")).allowed)
    def test_deputy(self):
        i=Identity("pickle2","role_key","agent")
        g=replace(self.grant,actor="pickle2")
        self.assertFalse(self.decide(identity=i,grant=g).allowed)
        self.assertTrue(self.decide(identity=i,grant=replace(g,acting_for_pickle1=True)).allowed)
    def test_gpt_scope(self):
        i=Identity("gpt","role_key","agent"); g=replace(self.grant,actor="gpt")
        self.assertTrue(self.decide(identity=i,grant=g).allowed)
        self.assertFalse(self.decide(identity=i,grant=g,source=replace(self.source,classification="general")).allowed)
    def test_grant_expiry_scope_and_owner_approval(self):
        for g in (None,replace(self.grant,expires_at=100),replace(self.grant,projects=frozenset({"other"})),replace(self.grant,approved=False),replace(self.grant,version="old")):
            with self.subTest(g=g): self.assertFalse(self.decide(grant=g).allowed)
    def test_source_integrity(self):
        for src in (replace(self.source,verified=False),replace(self.source,requester="gpt"),replace(self.source,classification="case_private"),replace(self.source,message_id="0186"),replace(self.source,message_id="msg:hq:186")):
            with self.subTest(src=src): self.assertFalse(self.decide(source=src).allowed)
    def test_invalid_roles(self):
        for t in (replace(self.target,registered=False),replace(self.target,account="gemini"),replace(self.target,role="claude.fake"),replace(self.target,account="jihun")):
            with self.subTest(t=t): self.assertFalse(self.decide(target=t).allowed)
    def test_manual_offline_and_expired(self):
        for t in (replace(self.target,online=False),replace(self.target,transport="notion"),replace(self.target,verified_until=100)):
            with self.subTest(t=t): self.assertEqual(self.decide(target=t).delivery,"manual_required")
    def test_canonical_source_stable_across_targets_and_actor(self):
        d=self.decide()
        b=self.decide(identity=Identity("jihun","role_key","owner"),grant=None,
            target=Target("gemini","gemini.research",True))
        self.assertEqual((d.source_key,d.task_id),(b.source_key,b.task_id))
    def test_reassign_version_and_intent(self):
        t=ExistingTask("msg:hq:186","jh-hq",3,"QUEUED",False)
        self.assertTrue(self.decide(operation="reassign",existing=t,expected_version=3).allowed)
        for bad in (replace(t,has_execution_intent=True),replace(t,status="RUNNING"),replace(t,source_key="msg:hq:187"),replace(t,project="other")):
            with self.subTest(t=bad): self.assertFalse(self.decide(operation="reassign",existing=bad,expected_version=3).allowed)
        for version in (2,True,None):
            self.assertFalse(self.decide(operation="reassign",existing=t,expected_version=version).allowed)
    def test_no_privileged_operations(self):
        for op in ("approve","execute","issue_key","budget","delete"):
            self.assertFalse(self.decide(operation=op).allowed)
    def test_no_silent_upsert(self):
        self.assertFalse(self.decide(existing=ExistingTask("msg:hq:186","jh-hq",1,"QUEUED",False)).allowed)
if __name__=="__main__": unittest.main()
