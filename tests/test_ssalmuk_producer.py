"""Offline and loopback-only post-run adapter tests."""
import importlib.util
import json
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("ssalmuk_report", Path(__file__).resolve().parents[1]/"tools"/"ssalmuk-report.py")
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)

class ProducerTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026,12,7,9,30,tzinfo=timezone.utc)
        self.obs = {"observed_at":self.now.isoformat(),"metrics":{"month_points":120,"withdrawable_panels":["테스트"]},"details":{"panels":[{"name":"테스트","status":"완료","points":200,"threshold":100}]}}
        self.payload = m.make_payload("surveys",self.obs,self.now)
        self.reader = {"actor":"pickle1","credential":"role_key","can_write_summary":True}
        self.calls=[]
        self.saved=[]
        self.enabled=True
        self.bad_readback=False
        outer=self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def reply(self, body, status=200):
                raw=json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type","application/json")
                self.end_headers()
                self.wfile.write(raw)
            def do_GET(self):
                outer.calls.append(("GET",self.path))
                if self.headers.get("x-api-key")!="fixture-key":
                    self.reply({},403);return
                if self.path=="/api/rooms/daily/contract":
                    self.reply({"categories":[{"key":"ssalmuk"}] if outer.enabled else []})
                elif self.path=="/api/daily/summary":
                    self.reply({"reader":outer.reader,"summary":{"revision":2,"categories":[] if outer.bad_readback else outer.saved}})
                else:self.reply({},404)
            def do_POST(self):
                outer.calls.append(("POST",self.path))
                data=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                outer.saved=data["categories"]
                self.reply({"summary":{"categories":outer.saved}},201)
        self.server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.request=m.client("http://127.0.0.1:%s"%self.server.server_port,"fixture-key")
    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
    def test_payload(self):
        row=self.payload["categories"][0]
        self.assertEqual(row["details"]["panels"][0]["progress"],100)
        self.assertEqual(row["metrics"]["withdrawable_panels"],["테스트"])
        self.assertNotIn("today_points",row["metrics"])
        self.assertEqual(self.payload["mode"],"merge")
    def test_stale_cross_slot_sensitive(self):
        for slot,obs in [
            ("events",self.obs),
            ("surveys",{**self.obs,"observed_at":(self.now-timedelta(minutes=16)).isoformat()}),
            ("surveys",{**self.obs,"observed_at":"2026-12-07T09:30:00"}),
            ("surveys",{**self.obs,"metrics":{"withdrawable_panels":["abc@example.com"]}}),
            ("shopping",{"observed_at":self.now.isoformat(),"metrics":{"today_points":True}}),
        ]:
            with self.assertRaises(m.ReportError):m.make_payload(slot,obs,self.now)
    def test_check_only_and_publish(self):
        m.preflight(self.request,"pickle1")
        self.assertTrue(all(x[0]=="GET" for x in self.calls))
        result=m.publish(self.request,"pickle1",self.payload)
        self.assertEqual(result["status"],"reported")
        self.assertEqual([x[0] for x in self.calls].count("POST"),1)
    def test_old_contract_and_wrong_actor_no_post(self):
        self.enabled=False
        with self.assertRaisesRegex(m.ReportError,"contract_missing"):m.publish(self.request,"pickle1",self.payload)
        self.enabled=True
        with self.assertRaisesRegex(m.ReportError,"role_not_confirmed"):m.publish(self.request,"pickle2",self.payload)
        self.assertFalse(any(x[0]=="POST" for x in self.calls))
    def test_unknown_result_no_retry(self):
        self.bad_readback=True
        with self.assertRaisesRegex(m.ReportError,"before_retry"):m.publish(self.request,"pickle1",self.payload)
        self.assertEqual([x[0] for x in self.calls].count("POST"),1)
    def test_transport_guard(self):
        for base in ("http://example.com","https://example.com/path","https://a:b@example.com","https://example.com?secret=abc"):
            with self.assertRaises(m.ReportError):m.client(base,"fixture-key")

if __name__=="__main__":unittest.main()
