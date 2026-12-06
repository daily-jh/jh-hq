import sqlite3
import unittest
import sys
from pathlib import Path
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3 import db
from v3.delivery_receipts import Delivery,Current,install
from v3.delegation_policy import Identity
from v3.delivery_endpoint import handle

class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.c=sqlite3.connect(":memory:",isolation_level=None)
        install(self.c)
        self.c.execute("CREATE TABLE authoritative(id TEXT PRIMARY KEY, version INT, account TEXT, role TEXT, status TEXT, visible INT)")
        self.c.execute("INSERT INTO authoritative VALUES('1',1,'claude','claude.be','QUEUED',1)")
        self.i=Identity("claude","role_key","agent")
        self.g=Identity("gemini","role_key","agent")
        self.key="msg:hq:186"
        def resolve(key,actor):
            if key!=self.key:return None
            r=self.c.execute("SELECT * FROM authoritative").fetchone()
            if not r or r[2]!=actor:return None
            return Current(str(r[0]),key,r[1],r[2],r[3],r[4],bool(r[5]))
        self.d=Delivery(self.c,resolve)
    def tearDown(self):self.c.close()
    def queue(self,actor="claude",mode="manual_required"):
        with db.transaction(self.c):return self.d.enqueue(self.key,actor,mode,100)
    def test_atomic_task_and_receipt(self):
        with self.assertRaises(RuntimeError):
            with db.transaction(self.c):
                self.c.execute("UPDATE authoritative SET version=2")
                self.d.enqueue(self.key,"claude","manual_required",100)
                raise RuntimeError("rollback")
        self.assertEqual(self.c.execute("SELECT version FROM authoritative").fetchone()[0],1)
        self.assertEqual(self.d.inbox(self.i)["items"],[])
    def test_repeat_poll_and_receipt_idempotency(self):
        seq=self.queue()
        self.assertEqual(self.queue(),seq)
        self.assertEqual(self.d.inbox(self.i),self.d.inbox(self.i))
        self.assertFalse(self.d.inbox(self.i)["items"][0]["execution_allowed"])
        self.assertEqual(self.d.seen(self.i,seq,1,101)["state"],"delivery_seen")
        self.assertEqual(self.d.seen(self.i,seq,1,102)["state"],"delivery_seen")
        self.assertEqual(self.d.inbox(self.i)["items"],[])
        self.assertEqual(self.c.execute("SELECT seen_at FROM v6_delivery_receipts").fetchone()[0],101)
        self.assertEqual(self.c.execute("SELECT status FROM authoritative").fetchone()[0],"QUEUED")
    def test_wrong_account_and_shared_key(self):
        seq=self.queue()
        self.assertEqual(self.d.inbox(self.g)["items"],[])
        self.assertEqual(self.d.seen(self.g,seq,1,101)["state"],"not_current")
        with self.assertRaises(PermissionError):self.d.inbox(Identity("claude","legacy_shared_key","agent"))
        with self.assertRaises(PermissionError):self.d.seen(Identity("claude","role_key","owner"),seq,1,100)
    def test_reassignment_supersedes_and_rechecks(self):
        seq=self.queue()
        self.c.execute("UPDATE authoritative SET version=2, account='gemini', role='gemini.research'")
        self.assertEqual(self.d.inbox(self.i)["items"],[])
        self.assertEqual(self.d.seen(self.i,seq,1,101)["state"],"not_current")
        new=self.queue("gemini","handoff_pending")
        self.assertNotEqual(seq,new)
        self.assertEqual(self.d.inbox(self.g)["items"][0]["version"],2)
        self.assertEqual(self.c.execute("SELECT superseded FROM v6_delivery_receipts WHERE seq=?",(seq,)).fetchone()[0],1)
    def test_revoke_and_running(self):
        seq=self.queue()
        self.c.execute("UPDATE authoritative SET visible=0")
        self.assertEqual(self.d.inbox(self.i)["items"],[])
        self.assertEqual(self.d.seen(self.i,seq,1,101)["state"],"not_current")
        self.c.execute("UPDATE authoritative SET visible=1,status='RUNNING'")
        self.assertEqual(self.d.inbox(self.i)["items"],[])
        with self.assertRaises(ValueError):self.queue()
    def test_no_transaction_or_changed_mode(self):
        with self.assertRaises(RuntimeError):self.d.enqueue(self.key,"claude","manual_required",100)
        self.queue()
        with self.assertRaises(ValueError):self.queue(mode="handoff_pending")
    def test_endpoint(self):
        seq=self.queue()
        def call(**kw):
            args=dict(identity=self.i,method="GET",path="/api/v6/inbox",now=101,enabled=True)
            args.update(kw);return handle(self.d,**args)
        self.assertEqual(call(enabled=False)[0],404)
        self.assertEqual(call(identity=Identity("claude","legacy_shared_key","agent"))[0],403)
        self.assertEqual(call(query={"actor":"gemini"})[0],422)
        self.assertEqual(call(query={"after":"9999999999999999999"})[0],422)
        self.assertEqual(call(query={"after":"0","limit":"1"})[1]["items"][0]["seq"],seq)
        self.assertEqual(call(method="POST",path="/api/v6/inbox/seen",body={"seq":seq,"version":1,"actor":"claude"})[0],422)
        self.assertEqual(call(method="POST",path="/api/v6/inbox/seen",body={"seq":seq,"version":1})[0],200)
        self.assertEqual(call()[1]["items"],[])
    def test_input_and_pagination(self):
        seq=self.queue()
        for kw in ({"limit":True},{"limit":101},{"after":-1},{"after":2**63}):
            with self.assertRaises(ValueError):self.d.inbox(self.i,**kw)
        with self.assertRaises(ValueError):self.d.seen(self.i,True,1,101)
        with self.assertRaises(ValueError):self.d.seen(self.i,2**63,1,101)
        self.assertEqual(self.d.seen(self.i,seq,2,101)["state"],"not_current")
        self.assertEqual(self.d.inbox(self.i,after=seq)["items"],[])
if __name__=="__main__":unittest.main()
