"""SQLite synthetic backend only; never creates an operational task table."""
import sqlite3
from contextlib import contextmanager
from dataclasses import replace
import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.delegation_policy import Identity,Source,Target,Grant,ExistingTask
from v3.delegation_gateway import apply
from v3.delivery_receipts import Delivery,Current,install

class Fixture:
    def __init__(self):
        self.db=sqlite3.connect(":memory:",isolation_level=None)
        self.db.executescript("CREATE TABLE tasks(k TEXT PRIMARY KEY, project TEXT, original TEXT, target TEXT, version INTEGER, status TEXT, intent INTEGER); CREATE TABLE audit(event TEXT, actor TEXT, k TEXT, role TEXT);")
        self.conn=self.db
        self.fail_audit=False
        self.source=Source("186","jihun","jh-hq","development",True)
    @contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
    def resolve_source(self,mid,item):
        if mid!="186" or item not in ("root","qa","research"):
            return None
        return replace(self.source,work_item=item)
    def roles(self):
        return {"claude.be":"claude","gemini.research":"gemini","pickle2.qa":"pickle2"}
    def resolve_target(self,role):
        if role not in self.roles(): return None
        return Target(self.roles()[role],role,True,False,"manual")
    def resolve_grant(self,actor):
        return Grant(actor,frozenset({"jh-hq"}),200,True,actor=="pickle2")
    def find_task(self,key):
        t=self.db.execute("SELECT k, project, version, status, intent FROM tasks WHERE k=?",(key,)).fetchone()
        return ExistingTask(*t[:4],bool(t[4])) if t else None
    def matches_original_assignment(self,key,source,target):
        return self.db.execute("SELECT original FROM tasks WHERE k=?",(key,)).fetchone()==(target.role,)
    def insert(self,d,source,target,actor):
        self.db.execute("INSERT INTO tasks VALUES(?,?,?,?,1,'QUEUED',0)",(d.source_key,source.project,target.role,target.role))
    def reassign(self,d,source,target,actor,version):
        return self.db.execute("UPDATE tasks SET target=?,version=version+1 WHERE k=? AND version=? AND intent=0 AND status='QUEUED'",(target.role,d.source_key,version)).rowcount==1
    def audit(self,event,actor,key,role):
        if self.fail_audit: raise RuntimeError("fixture audit failure")
        self.db.execute("INSERT INTO audit VALUES(?,?,?,?)",(event,actor,key,role))
    def stored_task_id(self,key):
        return self.db.execute("SELECT rowid FROM tasks WHERE k=?",(key,)).fetchone()[0]
    def count(self):
        return self.db.execute("SELECT count(*) FROM tasks").fetchone()[0]

class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.b=Fixture()
        self.i=Identity("pickle1","role_key","agent")
        self.req=dict(operation="create",message_id="186",work_item="root",role="claude.be")
    def tearDown(self): self.b.db.close()
    def call(self,request=None,**over):
        args=dict(identity=self.i,request=self.req if request is None else request,now=100,enabled=True)
        args.update(over)
        return apply(self.b,**args)
    def test_create_replay_conflict(self):
        status,d=self.call()
        self.assertEqual(status,201); self.assertFalse(d["execution_allowed"]); self.assertEqual(d["task_id"],1)
        self.assertEqual(self.call()[0],200)
        self.assertEqual(self.call(dict(self.req,role="gemini.research"))[0],409)
        self.assertEqual(self.b.count(),1)
        self.assertEqual(self.b.db.execute("SELECT count(*) FROM audit").fetchone()[0],1)
    def test_distinct_approved_items(self):
        self.assertEqual(self.call()[0],201)
        self.assertEqual(self.call(dict(self.req,work_item="qa",role="pickle2.qa"))[0],201)
        self.assertEqual(self.call(dict(self.req,work_item="unapproved"))[0],403)
        self.assertEqual(self.b.count(),2)
    def test_injection_and_invalid_payload(self):
        for k,v in (("actor","jihun"),("project","jh-hq"),("grant",True),("status","RUNNING"),("execution_allowed",True)):
            self.assertEqual(self.call(dict(self.req,**{k:v}))[0],422)
        self.assertEqual(self.call(dict(self.req,message_id="0186"))[0],422)
        self.assertEqual(self.call(enabled=False)[0],404)
        self.assertEqual(self.b.count(),0)
    def test_unauthorized(self):
        self.assertEqual(self.call(identity=Identity("claude","role_key","agent"))[0],403)
        self.assertEqual(self.call(identity=Identity("pickle1","legacy_shared_key","agent"))[0],403)
        self.b.source=replace(self.b.source,classification="restricted")
        self.assertEqual(self.call()[0],403)
        self.assertEqual(self.b.count(),0)
    def test_reassign_cas_and_intent(self):
        self.call()
        r=dict(self.req,operation="reassign",role="gemini.research",expected_version=1)
        self.assertEqual(self.call(r)[0],200)
        self.assertEqual(self.call(r)[0],409)
        self.b.db.execute("UPDATE tasks SET intent=1")
        self.assertEqual(self.call(dict(r,expected_version=2))[0],409)
        self.assertEqual(self.b.count(),1)
    def test_delivery_in_same_transaction(self):
        install(self.b.conn)
        def resolve(key,actor):
            row=self.b.conn.execute('SELECT rowid,version,target,status FROM tasks WHERE k=?',(key,)).fetchone()
            if not row or self.b.roles().get(row[2])!=actor: return None
            return Current(str(row[0]),key,row[1],actor,row[2],row[3],True)
        d=Delivery(self.b.conn,resolve)
        self.assertEqual(self.call(delivery=d)[0],201)
        self.assertEqual(self.call(delivery=d)[0],200)
        i=Identity('claude','role_key','agent')
        self.assertEqual(len(d.inbox(i)['items']),1)
        r=dict(self.req,operation='reassign',role='gemini.research',expected_version=1)
        self.b.conn.execute("CREATE TRIGGER fail_receipt BEFORE INSERT ON v6_delivery_receipts BEGIN SELECT RAISE(ABORT,'fixture failure'); END;")
        with self.assertRaises(sqlite3.IntegrityError):self.call(r,delivery=d)
        self.assertEqual(self.b.conn.execute('SELECT target,version FROM tasks').fetchone(),('claude.be',1))
        self.assertEqual(len(d.inbox(i)['items']),1)
        self.b.conn.execute('DROP TRIGGER fail_receipt')
        self.assertEqual(self.call(r,delivery=d)[0],200)
        self.assertEqual(d.inbox(i)['items'],[])
        self.assertEqual(len(d.inbox(Identity('gemini','role_key','agent'))['items']),1)
    def test_rollback_including_audit(self):
        self.b.fail_audit=True
        with self.assertRaises(RuntimeError): self.call()
        self.assertEqual(self.b.count(),0)
        self.b.fail_audit=False
        self.assertEqual(self.call()[0],201)
        self.b.fail_audit=True
        with self.assertRaises(RuntimeError): self.call(dict(self.req,operation="reassign",role="gemini.research",expected_version=1))
        self.assertEqual(self.b.db.execute("SELECT target,version FROM tasks").fetchone(),("claude.be",1))
if __name__=="__main__": unittest.main()
