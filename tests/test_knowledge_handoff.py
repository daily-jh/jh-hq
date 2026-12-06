import sys,sqlite3,unittest
from pathlib import Path
from hashlib import sha256
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.knowledge_handoff import *

class KnowledgeTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(":memory:",isolation_level=None)
        self.db.execute("CREATE TABLE fixture_marker(id INTEGER)")
        self.i=Identity("gpt","role_key","agent")
        self.docs={"core":b"Core","role:gpt":b"Role","topic:development":b"Dev"}
        self.policy=Policy(1,self.docs,{k:sha256(v).hexdigest() for k,v in self.docs.items()},True)
        body=b"Approved public reference"
        self.ref=Reference("ref-1","jh-hq",1,sha256(body).hexdigest(),"public",True)
        self.material=Material(self.ref,body,True)
        self.t=TaskContext("task-1","msg:hq:186",1,"gpt","gpt.dev","jh-hq","QUEUED","synthetic",1,("development",),(self.ref,),True)
        def task(tid,actor):
            self.assertTrue(self.db.in_transaction)
            return self.t
        def policy(t):
            self.assertTrue(self.db.in_transaction)
            return self.policy
        def material(t,pin):
            self.assertTrue(self.db.in_transaction)
            return self.material
        self.h=ContextHandoff(self.db,task,policy,material)
    def tearDown(self):self.db.close()
    def read(self,**kw):
        args=dict(identity=self.i,task_id="task-1",version=1)
        args.update(kw);return self.h.read(**args)
    def test_bundle_and_delta(self):
        before=list(self.db.iterdump())
        status,r=self.read()
        self.assertEqual(status,200)
        self.assertIn("Approved public reference",r["body"])
        self.assertIn("Core",r["body"])
        self.assertFalse(r["execution_allowed"])
        status,b=self.read(known_digest=r["sha256"])
        self.assertEqual(status,200)
        self.assertEqual(b["state"],"unchanged")
        self.assertNotIn("body",b)
        self.assertEqual(before,list(self.db.iterdump()))
    def test_current_acl_even_for_cache_hit(self):
        digest=self.read()[1]["sha256"]
        for t in (replace(self.t,visible=False),replace(self.t,account="claude"),replace(self.t,version=2),replace(self.t,status="COMPLETED"),replace(self.t,data_class="case_private")):
            original=self.t;self.t=t
            self.assertEqual(self.read(known_digest=digest)[0],404)
            self.t=original
    def test_policy_revision_and_hash(self):
        self.policy=replace(self.policy,revision=2)
        self.assertEqual(self.read()[0],409)
        self.policy=replace(self.policy,revision=1,documents={**self.docs,"core":b"changed"})
        self.assertEqual(self.read()[0],409)
    def test_cross_project_and_sensitive_references(self):
        for p in (replace(self.ref,project="other"),replace(self.ref,data_class="case_private"),replace(self.ref,approved=False)):
            self.t=replace(self.t,references=(p,))
            self.assertEqual(self.read()[0],409)
        self.t=replace(self.t,references=(self.ref,self.ref))
        self.assertEqual(self.read()[0],409)
    def test_revoked_and_tampered_material(self):
        digest=self.read()[1]["sha256"]
        self.material=replace(self.material,current=False)
        self.assertEqual(self.read(known_digest=digest)[0],409)
        self.material=replace(self.material,current=True,body=b"changed")
        self.assertEqual(self.read()[0],409)
    def test_auth_and_query(self):
        for identity in (Identity("gpt","legacy_shared_key","agent"),Identity("jihun","role_key","owner"),Identity("claude","role_key","agent")):
            self.assertNotEqual(self.read(identity=identity)[0],200)
        def call(**kw):
            a=dict(identity=self.i,method="GET",path="/api/v6/context-handoff",query={"task_id":"task-1","version":"1"},now_enabled=True)
            a.update(kw);return handle(self.h,**a)
        self.assertEqual(call()[0],200)
        self.assertEqual(call(now_enabled=False)[0],404)
        self.assertEqual(call(method="POST")[0],405)
        self.assertEqual(call(query={"task_id":"task-1","version":"1","actor":"jihun"})[0],422)
        self.assertEqual(call(query={"task_id":"task-1","version":"01"})[0],422)
        self.assertEqual(self.read(known_digest="bad")[0],422)
    def test_cache_bound_to_task_and_version(self):
        old=self.read()[1]["sha256"]
        self.t=replace(self.t,version=2)
        status,r=self.read(version=2,known_digest=old)
        self.assertEqual(status,200);self.assertEqual(r["state"],"context_ready")
        self.assertNotEqual(old,r["sha256"])
    def test_budget_does_not_truncate_required_material(self):
        b=b"x"*MAX_BODY
        pin=replace(self.ref,digest=sha256(b).hexdigest())
        self.t=replace(self.t,references=(pin,))
        self.material=Material(pin,b,True)
        self.assertEqual(self.read()[0],409)
if __name__=="__main__":unittest.main()
