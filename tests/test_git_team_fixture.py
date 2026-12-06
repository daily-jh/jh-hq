import sys
import unittest
from pathlib import Path
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.git_team_fixture import FixtureGit, TeamError, Step, team_ready

class GitTests(unittest.TestCase):
    def setUp(self):
        self.g=FixtureGit()
        self.addCleanup(self.g.close)
    def test_real_worktrees_and_main_unchanged(self):
        a=self.g.create("one",["a.txt"])
        b=self.g.create("two",["b.txt"])
        self.g.write("one","a.txt",b"fixture change A\n")
        self.g.write("two","b.txt",b"fixture change B\n")
        self.assertEqual((a/"b.txt").read_bytes(),b"fixture B\n")
        self.assertEqual((b/"a.txt").read_bytes(),b"fixture A\n")
        x=self.g.commit("one")
        y=self.g.commit("two")
        self.assertNotEqual(x["commit"],y["commit"])
        with self.assertRaises(TeamError): self.g.integrate(["one","two"],expected_base=self.g.base)
        sha=self.g.integrate(["one","two"],expected_base=self.g.base,approved=True)
        self.assertNotEqual(sha,self.g.base)
        self.assertEqual((self.g.root/"integration"/"a.txt").read_bytes(),b"fixture change A\n")
        self.assertEqual((self.g.root/"integration"/"b.txt").read_bytes(),b"fixture change B\n")
        self.assertEqual((self.g.repo/"a.txt").read_bytes(),b"fixture A\n")
        self.assertEqual(self.g._git(self.g.repo,"rev-parse","HEAD").decode().strip(),self.g.base)
    def test_overlap_and_unreserved_write(self):
        self.g.create("one",["a.txt"])
        with self.assertRaises(TeamError): self.g.create("two",["a.txt"])
        with self.assertRaises(TeamError): self.g.write("one","b.txt",b"fixture change B\n")
        with self.assertRaises(TeamError): self.g.write("one","a.txt",b"not fixture")
    def test_outside_edit_rejects_candidate(self):
        a=self.g.create("one",["a.txt"])
        self.g.write("one","a.txt",b"fixture change A\n")
        (a/"b.txt").write_bytes(b"fixture change B\n")
        with self.assertRaises(TeamError): self.g.commit("one")
    def test_symlink_rejected(self):
        a=self.g.create("one",["a.txt"])
        (a/"a.txt").unlink()
        (a/"a.txt").symlink_to(self.g.repo/"a.txt")
        with self.assertRaises(TeamError): self.g.write("one","a.txt",b"fixture change A\n")
        with self.assertRaises(TeamError): self.g.commit("one")
    def test_stale_or_unfinalized_candidate(self):
        self.g.create("one",["a.txt"])
        with self.assertRaises(TeamError): self.g.integrate(["one"],expected_base="wrong",approved=True)
        with self.assertRaises(TeamError): self.g.integrate(["one"],expected_base=self.g.base,approved=True)

class TeamTests(unittest.TestCase):
    def setUp(self):
        self.a=Step("a","gpt",(),("a.txt",),2)
        self.b=Step("b","claude",(),("b.txt",),2)
        self.c=Step("c","pickle2",("a","b"),(),1)
        self.steps=[self.a,self.b,self.c]
        self.states={s.id:"QUEUED" for s in self.steps}
    def ready(self,steps=None,states=None,**kw):
        return team_ready(steps or self.steps,states or self.states,**dict(dict(approved=True,reserved_budget=5),**kw))
    def test_parallel_and_dependencies(self):
        self.assertEqual(self.ready(),("a","b"))
        self.assertEqual(self.ready(states=dict(self.states,a="VERIFIED",b="RUNNING")),())
        self.assertEqual(self.ready(states=dict(self.states,a="VERIFIED",b="VERIFIED")),("c",))
    def test_approval_budget_unknown(self):
        self.assertEqual(self.ready(approved=False),())
        self.assertEqual(self.ready(reserved_budget=4),())
        self.assertEqual(self.ready(states=dict(self.states,a="UNKNOWN")),())
    def test_same_account_or_path_sequential(self):
        for b in [replace(self.b,account="gpt"),replace(self.b,paths=("a.txt",))]:
            steps=[self.a,b,self.c]
            self.assertEqual(self.ready(steps),("a",))
            self.assertEqual(self.ready(steps,dict(self.states,a="RUNNING")),())
    def test_invalid_dependency_and_cycles(self):
        for a in [replace(self.a,dependencies=("missing",)),replace(self.a,dependencies=("c",))]:
            with self.assertRaises(TeamError): self.ready([a,self.b,self.c])
    def test_verified_not_reexecuted(self):
        self.assertEqual(self.ready(states={k:"VERIFIED" for k in self.states}),())
        self.assertEqual(self.ready(states=dict(self.states,a="BLOCKED",b="VERIFIED")),())

if __name__=="__main__": unittest.main(verbosity=2)
