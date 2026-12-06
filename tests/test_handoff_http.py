"""Existing role-key HTTP layer + actual V6TaskStore + atomic fixture intent.
Loopback only, no external model or live message/Notion task.
"""
import sys
import tempfile
import unittest
import json
import threading
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from hashlib import sha256
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3 import db
from v3.http_api import Authenticator,V3Api,make_request_handler
from v3.handoff_http_fixture import HandoffHttpFixture,PREFIX
from v3.handoff_policy import Binding,Profile,Readiness

class TestHttpHandoff(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="jhq-v6-handoff-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.path=str(Path(self.tmp.name)/"fixture.sqlite3")
        self.c=db.connect(self.path)
        self.addCleanup(self.c.close)
        self.clock=1000.
        self.facts=Readiness(True,True,True,False,True)
        self.snapshot=b"synthetic approved policy"
        self.profiles={}
        for actor,role in [("gpt","gpt.plan"),("pickle2","pickle2.qa")]:
            b=Binding(actor,role,"fixture-project","fixture-model","fixture-session","1.0",sha256(self.snapshot).hexdigest())
            self.profiles[role]=Profile(b,True,True,True,True,1000.)
        self.auth=Authenticator({"jihun":"owner-fixture","gpt":"gpt-fixture","pickle2":"qa-fixture"},"legacy-fixture")
        self.api=V3Api(self.c,authenticator=self.auth,handoff_fixture_factory=self.factory)
    def factory(self,c):
        return HandoffHttpFixture(c,profiles=self.profiles,snapshot=self.snapshot,facts=self.facts,clock=lambda:self.clock)
    def call(self,path=PREFIX,body=None,key="owner-fixture",method="POST",api=None,headers=None):
        h={"x-api-key":key} if key else {}
        h.update(headers or {})
        return (api or self.api).handle(method,path,h,body)
    def create(self):
        s,p=self.call(body={"source_id":"fixture-one","role":"gpt.plan"})
        self.assertEqual(s,200,p)
        return p["task"]
    def ack(self,t):
        s,p=self.call(PREFIX+"/"+t["task_id"]+"/ack",{"version":t["version"]},"gpt-fixture")
        self.assertEqual(s,200,p)
        return p["task"]
    def claim(self,t):
        s,p=self.call(PREFIX+"/"+t["task_id"]+"/claim",{"version":t["version"]},"gpt-fixture")
        self.assertEqual(s,200,p)
        self.assertFalse(p["external_dispatch"])
        return p["task"]
    def result(self,t,**kw):
        return self.call(PREFIX+"/"+t["task_id"]+"/result",dict(dict(version=t["version"],fence=t["fencing_token"]),**kw),"gpt-fixture")

    def test_disabled_default_and_nonfixture_db(self):
        self.assertEqual(self.call(body={},api=V3Api(self.c,authenticator=self.auth))[0],404)
        with tempfile.TemporaryDirectory() as d:
            c=db.connect(str(Path(d)/"normal.sqlite3"))
            try:
                with self.assertRaises(ValueError): self.factory(c)
                self.assertIsNone(c.execute("SELECT name FROM sqlite_master WHERE name='v6_handoff_receipts'").fetchone())
            finally:c.close()
    def test_owner_create_idempotency_and_spoof(self):
        body={"source_id":"fixture-one","role":"gpt.plan"}
        self.assertEqual(self.call(body=body,key=None)[0],401)
        self.assertEqual(self.call(body=body,key="legacy-fixture")[0],403)
        self.assertEqual(self.call(body=body,key="gpt-fixture",headers={"x-jhq-actor":"jihun"})[0],403)
        self.assertEqual(self.call(body=dict(body,requester="jihun"))[0],422)
        t=self.create()
        self.assertEqual(self.create()["task_id"],t["task_id"])
        self.assertEqual(self.call(body=dict(body,role="pickle2.qa"))[0],409)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_tasks").fetchone()[0],1)
    def test_ambiguous_credentials_block(self):
        for auth in (Authenticator({"jihun":"same","gpt":"same"}),Authenticator({"jihun":"same"},"same")):
            api=V3Api(self.c,authenticator=auth,handoff_fixture_factory=self.factory)
            self.assertEqual(self.call(body={"source_id":"fixture-one","role":"gpt.plan"},key="same",api=api)[0],403)
    def test_ack_and_claim_exact_actor_version(self):
        t=self.create()
        path=PREFIX+"/"+t["task_id"]
        self.assertEqual(self.call(path,method="GET",key="qa-fixture")[0],404)
        self.assertEqual(self.call(path+"/ack",{"version":t["version"]})[0],403)
        self.assertEqual(self.call(path+"/ack",{"version":True},"gpt-fixture")[0],422)
        self.assertEqual(self.call(path+"/claim",{"version":t["version"]},"gpt-fixture")[0],409)
        a=self.ack(t)
        r=self.claim(a)
        self.assertEqual(r["status"],"RUNNING")
        self.assertEqual(self.call(path+"/claim",{"version":a["version"]},"gpt-fixture")[0],409)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_receipts").fetchone()[0],1)
    def test_claim_rollback_on_policy_or_receipt_failure(self):
        a=self.ack(self.create())
        path=PREFIX+"/"+a["task_id"]+"/claim"
        self.facts=Readiness()
        self.assertEqual(self.call(path,{"version":a["version"]},"gpt-fixture")[0],409)
        self.assertEqual(self.factory(self.c).store.get(a["task_id"])["status"],"ACKNOWLEDGED")
        self.facts=Readiness(True,True,True,False,True)
        self.c.execute("""CREATE TRIGGER fail_fixture_intent BEFORE INSERT ON v6_handoff_receipts
            BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        self.assertEqual(self.call(path,{"version":a["version"]},"gpt-fixture")[0],500)
        self.assertEqual(self.factory(self.c).store.get(a["task_id"])["version"],a["version"])
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_receipts").fetchone()[0],0)
        self.c.execute("DROP TRIGGER fail_fixture_intent")
        self.claim(a)
    def test_result_fence_replay_and_expiry(self):
        t=self.claim(self.ack(self.create()))
        self.assertEqual(self.result(t,fence=t["fencing_token"]+1)[0],409)
        s,p=self.result(t)
        self.assertEqual((s,p["state"]),(200,"result_saved"))
        s,p2=self.result(t)
        self.assertEqual((s,p2["state"],p2["result_hash"]),(200,"duplicate",p["result_hash"]))
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_outbox").fetchone()[0],1)
        self.clock+=180
        self.assertEqual(self.result(t)[0],409)
        self.assertEqual(self.factory(self.c).store.get(t["task_id"])["status"],"RUNNING")
    def test_concurrent_claim_over_real_loopback(self):
        t=self.ack(self.create())
        api=V3Api(db_path=self.path,authenticator=self.auth,handoff_fixture_factory=self.factory)
        srv=ThreadingHTTPServer(("127.0.0.1",0),make_request_handler(api))
        thread=threading.Thread(target=srv.serve_forever,daemon=True)
        thread.start()
        try:
            url="http://127.0.0.1:"+str(srv.server_port)+PREFIX+"/"+t["task_id"]+"/claim"
            def attempt(_):
                req=urllib.request.Request(url,data=json.dumps({"version":t["version"]}).encode(),
                    headers={"x-api-key":"gpt-fixture","Content-Type":"application/json"},method="POST")
                try:
                    with urllib.request.urlopen(req,timeout=8) as response: return response.status
                except urllib.error.HTTPError as e: return e.code
            with ThreadPoolExecutor(max_workers=2) as pool: statuses=list(pool.map(attempt,range(2)))
            self.assertEqual(sorted(statuses),[200,409])
            self.assertEqual(self.c.execute("SELECT COUNT(*) FROM v6_handoff_receipts").fetchone()[0],1)
        finally:
            srv.shutdown();srv.server_close();thread.join(5)

if __name__=="__main__": unittest.main(verbosity=2)
