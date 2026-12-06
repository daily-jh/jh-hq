"""Exercise the existing 8788 HTTP handler on an isolated local JSON store."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import sqlite3
import sys
import threading
import unittest
import urllib.request
import urllib.error
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'server'))
from v3.run_observer import Observer,local_transport

class EventHarnessTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        with patch.dict(os.environ,{"JHQ_DATA":str(Path(self.tmp.name)/"data.json"),
            "JHQ_STORAGE":str(Path(self.tmp.name)/"artifacts"),
            "JHQ_KEY_JIHUN":"owner-fixture-key","JHQ_KEY_GPT":"gpt-fixture-key",
            "JHQ_KEY_CLAUDE":"claude-fixture-key","LEGACY_API_KEY":"legacy-fixture-key",
            "JHQ_RATE_PER_MIN":"0"},clear=True):
            spec=importlib.util.spec_from_file_location("event_fixture",ROOT/"server/jhq-upgrade-service.py")
            self.m=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.m)
        self.server=self.m.ThreadingHTTPServer(("127.0.0.1",0),self.m.Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base="http://127.0.0.1:%d"%self.server.server_port
    def req(self,path,actor="gpt",method="GET",body=None):
        raw=None if body is None else json.dumps(body).encode()
        key={"jihun":"owner","gpt":"gpt","claude":"claude","legacy":"legacy"}[actor]+"-fixture-key"
        r=urllib.request.Request(self.base+path,data=raw,method=method,
            headers={"x-api-key":key,"content-type":"application/json"})
        try:
            with urllib.request.urlopen(r,timeout=3) as resp:
                return resp.status,json.load(resp)
        except urllib.error.HTTPError as e:
            with e:return e.code,json.load(e)
    def create(self):
        code,r=self.req("/api/runs",method="POST",body={"task_id":"fixture-1","idem_key":"fixture-1"})
        self.assertEqual(code,201,r)
        return r["run"]["id"]
    def test_run_events_visible_only_to_owner_and_creator(self):
        rid=self.create()
        for actor in ("gpt","jihun"):
            self.assertEqual(self.req("/api/runs/"+rid,actor)[0],200)
            data=self.req("/api/events",actor)[1]
            self.assertEqual(data["events"][0]["type"],"run.started")
            self.assertFalse(data["events"][0]["execution_authority"])
            self.assertTrue(data["baseline_only"])
        self.assertEqual(self.req("/api/runs","gpt")[1]["scope"],"self")
        self.assertEqual(self.req("/api/runs","jihun")[1]["scope"],"owner")
        self.assertEqual(self.req("/api/runs/"+rid,"claude")[0],404)
        self.assertEqual(self.req("/api/runs","claude")[1]["runs"],[])
        self.assertEqual(self.req("/api/runs","legacy")[0],403)
        for actor in ("claude","legacy"):
            data=self.req("/api/events",actor)[1]
            self.assertEqual(data["events"],[])
            self.assertEqual(data["cursor"],1)
    def test_incremental_and_anchor(self):
        rid=self.create()
        first=self.req("/api/events")[1]
        self.assertEqual(first["cursor"],1)
        self.assertEqual(self.req("/api/runs/"+rid,method="PATCH",body={"version":1,"status":"blocked"})[0],200)
        p="/api/events?since=1&anchor="+first["anchor"]
        code,data=self.req(p)
        self.assertEqual(code,200)
        self.assertEqual(data["events"][0]["type"],"run.blocked")
        self.assertFalse(data["baseline_only"])
        self.assertEqual(self.req("/api/events?since=1&anchor=wrong")[0],409)
        self.assertEqual(self.req("/api/events?since=999")[0],409)
    def test_retention_gap_and_initial_baseline(self):
        with self.m.STORE.lock:
            for i in range(5002):self.m.STORE.event("agent.upserted","fixture","gpt",{})
        code,data=self.req("/api/events?since=1")
        self.assertEqual(code,409)
        self.assertEqual(data["reason"],"retention_gap")
        self.assertEqual(data["events"],[])
        code,data=self.req("/api/events?limit=1")
        self.assertEqual(code,200)
        self.assertTrue(data["baseline_only"] and data["resync_required"])
        self.assertEqual(data["oldest_seq"],3)
        self.assertEqual(self.req("/api/events/stream?since=1")[0],409)
    def test_failed_save_restores_full_retention_window(self):
        with self.m.STORE.lock:
            for i in range(5000):self.m.STORE.event("agent.upserted","fixture","gpt",{})
            before=json.dumps(self.m.STORE.data,sort_keys=True)
        with patch.object(self.m.STORE,"save",side_effect=OSError("fixture")):
            code,_=self.req("/api/runs",method="POST",body={"task_id":"fixture","idem_key":"fixture"})
        self.assertEqual(code,503)
        self.assertEqual(before,json.dumps(self.m.STORE.data,sort_keys=True))
    def test_atomic_baseline_is_minimal_and_scoped(self):
        rid=self.create()
        status,b=self.req("/api/events/baseline")
        self.assertEqual(status,200)
        self.assertEqual(b["cursor"],1)
        self.assertTrue(b["baseline_only"])
        self.assertFalse(b["execution_authority"])
        self.assertEqual(b["runs"][0]["id"],rid)
        self.assertEqual(set(b["runs"][0]),{"id","task_id","agent","status","version","updated_at"})
        self.assertEqual(self.req("/api/events/baseline","claude")[1]["runs"],[])
        self.assertEqual(self.req("/api/events/baseline","legacy")[0],403)
        self.assertEqual(self.req("/api/events?since=1&anchor="+b["anchor"])[1]["events"],[])
    def test_observer_real_http_baseline_incremental_and_gap(self):
        rid=self.create()
        with sqlite3.connect(":memory:") as conn:
            obs=Observer(conn,"gpt",local_transport("gpt-fixture-key",self.server.server_port))
            b=obs.poll_once()
            self.assertEqual(b,{"state":"baseline","cursor":1,"count":1,"execution_allowed":False})
            self.assertEqual(obs.poll_once()["state"],"no_run_change")
            self.assertEqual(self.req("/api/runs/"+rid,method="PATCH",body={"version":1,"status":"blocked"})[0],200)
            self.assertEqual(obs.poll_once()["state"],"updated")
            self.assertEqual(conn.execute("SELECT id,status,version FROM observed_runs").fetchall(),[(rid,"blocked",2)])
            with self.m.STORE.lock:
                for i in range(5002):self.m.STORE.event("agent.upserted","fixture","gpt",{})
            self.assertEqual(obs.poll_once()["state"],"resynced")
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM observed_runs").fetchone()[0],1)
            self.assertEqual(conn.execute("SELECT cursor FROM observer_state").fetchone()[0],5004)
            with self.assertRaises(ValueError):Observer(conn,"claude",local_transport("claude-fixture-key",self.server.server_port))
    def test_observer_identity_failure_and_cas(self):
        rid=self.create()
        with sqlite3.connect(":memory:") as conn:
            wrong=Observer(conn,"gpt",local_transport("claude-fixture-key",self.server.server_port))
            with self.assertRaises(PermissionError):wrong.poll_once()
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM observer_state").fetchone()[0],0)
            obs=Observer(conn,"gpt",local_transport("gpt-fixture-key",self.server.server_port))
            obs.poll_once()
            before=conn.execute("SELECT * FROM observer_state").fetchone()
            with self.assertRaises(ValueError):
                with obs._commit(None):pass
            self.assertEqual(conn.execute("SELECT * FROM observer_state").fetchone(),before)
    def test_declared_delegation_does_not_grant_access(self):
        code,r=self.req("/api/runs",method="POST",body={"task_id":"fixture","idem_key":"fixture","delegated_from":"claude"})
        self.assertEqual(code,201)
        self.assertEqual(self.req("/api/runs/"+r["run"]["id"],"claude")[0],404)
        self.assertEqual(self.req("/api/events","claude")[1]["events"],[])
if __name__=="__main__":unittest.main()
