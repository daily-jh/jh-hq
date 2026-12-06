import sys
import tempfile
import unittest
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3 import db
from v3.v6_tasks import V6TaskStore
from v3.policy_checkpoints import PolicyCheckpoints, ProjectBinding, CheckpointError

class TestPolicyCheckpoints(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="jhq-context-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"fixture.sqlite3"
        self.conn=db.connect(str(self.path))
        self.addCleanup(self.conn.close)
        self.store=V6TaskStore(self.conn,{"gpt.plan":"gpt","pickle2.qa":"pickle2"},"1.0")
        self.reg=PolicyCheckpoints(self.store)
        self.docs={"core":b"synthetic core","role:gpt":b"gpt fixture","role:pickle2":b"qa fixture",
                   "topic:qa":b"qa topic","topic:development":b"unselected"}
        self.hashes={k:sha256(v).hexdigest() for k,v in self.docs.items()}
        self.rev=self.reg.approve_manifest(owner="jihun",expected_revision=0,hashes=self.hashes)
        self.binding=ProjectBinding("gpt","gpt.plan","fixture-project","fixture-model","fixture-session","fixture-profile")
        self.result=sha256(b"fixture result").hexdigest()
        for task,actor,role in [("T1","gpt","gpt.plan"),("T2","gpt","gpt.plan"),("T3","pickle2","pickle2.qa"),("T4","gpt","gpt.plan")]:
            self.store.create(dict(task_id=task,requester="jihun",assigned_account=actor,assigned_role=role,
                policy_version="1.0",role_profile_version="fixture",idempotency_key="msg:hq:"+task,
                data_scope=["synthetic"]),"jihun")

    def bind(self,task="T1",**kwargs):
        args=dict(owner="jihun",binding=self.binding,topics=["qa"],documents=self.docs,expected_revision=self.rev)
        return self.reg.bind(task,**dict(args,**kwargs))
    def start(self,task="T1"):
        self.store.transition(task,"ACKNOWLEDGED","gpt")
        return self.store.transition(task,"RUNNING","gpt",{"executing_role":"gpt.plan"})
    def auth(self,t):
        return dict(actor="gpt",version=t["version"],fence=t["fencing_token"])
    def checkpoint(self,t,seq=0):
        return self.reg.save(t["task_id"],**self.auth(t),expected_seq=seq,result_hash=self.result,next_action="continue")
    def wait(self,t):
        return self.store.transition(t["task_id"],"WAITING","gpt",{"waiting_for":"gpt","wait_reason":"fixture"},fencing_token=t["fencing_token"])

    def test_manifest_owner_cas_and_noop(self):
        self.assertEqual(self.reg.approve_manifest(owner="jihun",expected_revision=1,hashes=self.hashes),1)
        for owner,rev in [("gpt",1),("jihun",0)]:
            with self.assertRaises(CheckpointError): self.reg.approve_manifest(owner=owner,expected_revision=rev,hashes=self.hashes)
        with self.assertRaises(CheckpointError): self.reg.approve_manifest(owner="jihun",expected_revision=1,hashes={"core":self.hashes["core"]})

    def test_exact_binding_and_selective_context(self):
        bundle=self.bind()
        self.assertNotIn(b"unselected",bundle.body)
        t=self.start()
        read,unchanged=self.reg.context("T1",**self.auth(t),documents=self.docs,known_bundle_hash=bundle.digest)
        self.assertEqual(read,bundle)
        self.assertTrue(unchanged)
        self.assertFalse(self.reg.context("T1",**self.auth(t),documents=self.docs)[1])

    def test_new_policy_does_not_rewrite_pinned_task(self):
        b=self.bind()
        t=self.start()
        changed=dict(self.docs,core=b"new fixture core")
        hashes={k:sha256(v).hexdigest() for k,v in changed.items()}
        rev=self.reg.approve_manifest(owner="jihun",expected_revision=1,hashes=hashes)
        self.assertEqual(rev,2)
        self.assertEqual(self.reg.context("T1",**self.auth(t),documents=self.docs)[0],b)
        with self.assertRaises(ValueError): self.reg.context("T1",**self.auth(t),documents=changed)
        with self.assertRaises(CheckpointError): self.bind("T2")
        self.assertNotEqual(self.bind("T2",expected_revision=2,documents=changed).digest,b.digest)

    def test_unapproved_or_wrong_actor_binding(self):
        with self.assertRaises(CheckpointError): self.bind(owner="gpt")
        with self.assertRaises(CheckpointError): self.bind("T3")
        self.bind()
        with self.assertRaises(CheckpointError): self.bind()

    def test_checkpoint_cas_and_stale_fence(self):
        self.bind()
        t=self.start()
        self.assertEqual(self.checkpoint(t),1)
        self.assertEqual(self.checkpoint(t,1),2)
        with self.assertRaises(CheckpointError): self.checkpoint(t,0)
        with self.assertRaises(CheckpointError): self.reg.save("T1",actor="gpt",version=t["version"],
            fence=t["fencing_token"]+1,expected_seq=2,result_hash=self.result,next_action="continue")
        self.wait(t)
        with self.assertRaises(CheckpointError): self.checkpoint(t,2)

    def test_continuation_exact_binding_and_latest(self):
        self.bind()
        t=self.start()
        self.checkpoint(t)
        self.checkpoint(t,1)
        with self.assertRaises(CheckpointError): self.bind("T2",source_task_id="T1",source_checkpoint=2)
        self.wait(t)
        for kwargs in [dict(source_checkpoint=1),dict(binding=replace(self.binding,session="other")),
                       dict(binding=replace(self.binding,model="other")),dict(binding=replace(self.binding,project="other"))]:
            args=dict(source_task_id="T1",source_checkpoint=2)
            args.update(kwargs)
            with self.assertRaises(CheckpointError): self.bind("T2",**args)
        self.bind("T2",source_task_id="T1",source_checkpoint=2)
        self.assertEqual(self.reg._pin("T2")["source_checkpoint"],2)

    def test_same_checkpoint_cannot_fork(self):
        self.bind()
        t=self.start()
        self.checkpoint(t)
        self.wait(t)
        self.bind("T2",source_task_id="T1",source_checkpoint=1)
        with self.assertRaises(CheckpointError):
            self.bind("T4",source_task_id="T1",source_checkpoint=1)

    def test_source_reactivated_blocks_continuation(self):
        self.bind()
        t=self.start()
        self.checkpoint(t)
        self.wait(t)
        self.bind("T2",source_task_id="T1",source_checkpoint=1)
        nxt=self.start("T2")
        # Simulate concurrent source state change directly in the synthetic DB.
        self.conn.execute("UPDATE v6_tasks SET status='RUNNING',fencing_token=fencing_token+1 WHERE task_id='T1'")
        with self.assertRaises(CheckpointError):
            self.reg.context("T2",**self.auth(nxt),documents=self.docs)
        with self.assertRaises(CheckpointError):
            self.checkpoint(nxt)

    def test_no_raw_context_or_result_text_stored(self):
        self.bind()
        t=self.start()
        self.checkpoint(t)
        dump="\n".join(self.conn.iterdump())
        self.assertNotIn("synthetic core",dump)
        self.assertNotIn("fixture result",dump)
        self.assertIn(self.result,dump)

    def test_restart_preserves_manifest_and_checkpoint(self):
        self.bind()
        t=self.start()
        self.checkpoint(t)
        c=db.connect(str(self.path))
        try:
            r=PolicyCheckpoints(V6TaskStore(c,self.store.roles,"1.0"))
            self.assertEqual(r.active()["revision"],1)
            self.assertEqual(r.latest("T1")["seq"],1)
            self.assertEqual(r.context("T1",**self.auth(t),documents=self.docs)[0].digest,self.reg._pin("T1")["bundle_hash"])
        finally: c.close()

if __name__=="__main__": unittest.main(verbosity=2)
