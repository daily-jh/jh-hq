"""Real V6TaskStore in a temporary synthetic DB. No Git/filesystem writes."""
import sys
import tempfile
import unittest
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from hashlib import sha256
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3 import db
from v3.v6_tasks import V6TaskStore
from v3.workspace_guard import WorkspaceGuard, GuardError

class TestWorkspace(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="jhq-workspace-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"fixture.sqlite3"
        self.conn=db.connect(str(self.path))
        self.addCleanup(self.conn.close)
        self.roles={"gpt.plan":"gpt","pickle2.qa":"pickle2"}
        self.store=V6TaskStore(self.conn,self.roles,"1.0")
        self.tasks={}
        for task,actor,role in [("T1","gpt","gpt.plan"),("T2","pickle2","pickle2.qa")]:
            self.store.create(dict(task_id=task,requester="jihun",assigned_account=actor,
                assigned_role=role,policy_version="1.0",role_profile_version="fixture",
                idempotency_key="msg:hq:"+task,data_scope=["synthetic"]),"jihun")
            self.store.transition(task,"ACKNOWLEDGED",actor)
            self.tasks[task]=self.store.transition(task,"RUNNING",actor,{"executing_role":role})
        self.guard=WorkspaceGuard(self.store)
        self.digest=sha256(b"synthetic fixture").hexdigest()

    def reserve(self,expected,task="T1",now=100,ttl=60,guard=None,actor=None):
        t=self.tasks[task]
        return (guard or self.guard).reserve(task,actor=actor or t["executing_account"],version=t["version"],
            fence=t["fencing_token"],expected=expected,now=now,ttl=ttl)

    def seed(self,path="a"):
        l=self.reserve({path:0})
        self.guard.write(l,actor="gpt",digests={path:self.digest},now=101)

    def test_single_write_set_and_revision(self):
        l=self.reserve({"a":0,"b":0})
        with self.assertRaises(GuardError): self.guard.write(l,actor="gpt",digests={"a":self.digest},now=101)
        self.guard.write(l,actor="gpt",digests={"a":self.digest,"b":self.digest},now=101)
        self.assertEqual(self.guard.current("a")["generation"],1)
        self.assertEqual(self.guard.current("b")["digest"],self.digest)
        with self.assertRaises(GuardError): self.guard.write(l,actor="gpt",digests={"a":self.digest,"b":self.digest},now=102)
        with self.assertRaises(GuardError): self.reserve({"a":0})

    def test_folder_case_conflict_and_nonoverlap(self):
        self.reserve({"server":0})
        for p in ["SERVER","server/a","server"]:
            with self.assertRaises(GuardError): self.reserve({p:0},task="T2")
        self.assertGreater(self.reserve({"other":0},task="T2"),0)

    def test_existing_file_blocks_parent_or_descendant(self):
        self.seed("dir/file")
        for path in ["dir","dir/file/sub","DIR/FILE"]:
            with self.assertRaises(GuardError): self.reserve({path:0},now=103)
        self.assertGreater(self.reserve({"dir/other":0},now=103),0)

    def test_quarantined_path_cannot_restore_over_live_descendant(self):
        self.seed("a")
        l=self.reserve({"a":1},now=102)
        self.guard.approve_recovery(l,owner="jihun",path="a",operation="quarantine",now=103)
        self.guard.recover(l,actor="gpt",path="a",operation="quarantine",now=104)
        child=self.reserve({"a/b":0},now=105)
        self.guard.write(child,actor="gpt",digests={"a/b":self.digest},now=106)
        with self.assertRaises(GuardError): self.reserve({"a":2},now=107)
        self.assertIsNone(self.guard.current("a")["digest"])

    def test_concurrent_two_agents_one_lease(self):
        def run(task):
            c=db.connect(str(self.path))
            try:
                g=WorkspaceGuard(V6TaskStore(c,self.roles,"1.0"))
                try: return self.reserve({"same":0},task=task,guard=g)
                except GuardError: return None
            finally: c.close()
        with ThreadPoolExecutor(max_workers=2) as p:
            results=list(p.map(run,["T1","T2"]))
        self.assertEqual(sum(x is not None for x in results),1)

    def test_expiry_and_stale_worker(self):
        old=self.reserve({"a":0},ttl=1)
        new=self.reserve({"a":0},task="T2",now=101)
        self.assertGreater(new,old)
        with self.assertRaises(GuardError): self.guard.write(old,actor="gpt",digests={"a":self.digest},now=101)
        self.guard.write(new,actor="pickle2",digests={"a":self.digest},now=102)
        self.assertEqual(self.guard.current("a")["actor"],"pickle2")

    def test_wrong_actor_and_changed_v6_state(self):
        with self.assertRaises(GuardError): self.reserve({"a":0},actor="pickle2")
        l=self.reserve({"a":0})
        with self.assertRaises(GuardError): self.guard.write(l,actor="pickle2",digests={"a":self.digest},now=101)
        self.store.transition("T1","WAITING","gpt",{"waiting_for":"gpt","wait_reason":"fixture"},fencing_token=self.tasks["T1"]["fencing_token"])
        with self.assertRaises(GuardError): self.guard.write(l,actor="gpt",digests={"a":self.digest},now=101)

    def test_write_rollback_all_paths(self):
        l=self.reserve({"a":0,"b":0})
        self.conn.execute("""CREATE TRIGGER fail_b BEFORE INSERT ON fixture_revisions
            WHEN NEW.path='b' BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        with self.assertRaises(sqlite3.IntegrityError): self.guard.write(l,actor="gpt",digests={"a":self.digest,"b":self.digest},now=101)
        self.assertEqual(self.guard.current("a")["generation"],0)
        self.conn.execute("DROP TRIGGER fail_b")
        self.guard.write(l,actor="gpt",digests={"a":self.digest,"b":self.digest},now=102)

    def test_quarantine_restore_new_revision(self):
        self.seed()
        l=self.reserve({"a":1},now=102)
        with self.assertRaises(GuardError): self.guard.recover(l,actor="gpt",path="a",operation="quarantine",now=103)
        with self.assertRaises(GuardError): self.guard.approve_recovery(l,owner="gpt",path="a",operation="quarantine",now=103)
        self.guard.approve_recovery(l,owner="jihun",path="a",operation="quarantine",now=103)
        self.assertIsNone(self.guard.recover(l,actor="gpt",path="a",operation="quarantine",now=104)["digest"])
        with self.assertRaises(GuardError): self.guard.recover(l,actor="gpt",path="a",operation="quarantine",now=105)
        l2=self.reserve({"a":2},now=105)
        with self.assertRaises(GuardError): self.guard.write(l2,actor="gpt",digests={"a":self.digest},now=106)
        self.guard.approve_recovery(l2,owner="jihun",path="a",operation="restore",restored_from=1,now=106)
        r=self.guard.recover(l2,actor="gpt",path="a",operation="restore",now=107)
        self.assertEqual((r["generation"],r["digest"],r["restored_from"]),(3,self.digest,1))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM fixture_revisions WHERE path='a'").fetchone()[0],3)

    def test_restore_cannot_overwrite_live(self):
        self.seed()
        l=self.reserve({"a":1},now=102)
        with self.assertRaises(GuardError): self.guard.approve_recovery(l,owner="jihun",path="a",operation="restore",restored_from=1,now=103)

    def test_restart_preserves_lease_and_revision(self):
        self.seed()
        l=self.reserve({"a":1},now=102)
        c=db.connect(str(self.path))
        try:
            g=WorkspaceGuard(V6TaskStore(c,self.roles,"1.0"))
            self.assertEqual(g.current("a")["generation"],1)
            with self.assertRaises(GuardError): self.reserve({"a":1},task="T2",guard=g,now=103)
            g.write(l,actor="gpt",digests={"a":self.digest},now=103)
        finally: c.close()
        self.assertEqual(self.guard.current("a")["generation"],2)

    def test_invalid_paths_and_clock(self):
        for p in ["../a",".git/config","/tmp/a"]:
            with self.assertRaises(ValueError): self.reserve({p:0})
        with self.assertRaises(GuardError): self.reserve({"a":0},now=float("nan"))
        with self.assertRaises(GuardError): self.reserve({"a":True})
        with self.assertRaises(GuardError): self.reserve({"a":0,"a/b":0})

if __name__=="__main__": unittest.main(verbosity=2)
