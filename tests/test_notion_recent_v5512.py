"""No network, no real Notion records, no persistent test store."""
import importlib.util
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"JHQ_DATA": str(Path(tmp)/"test.json"), "JHQ_STORAGE": str(Path(tmp)/"artifacts")}):
    spec = importlib.util.spec_from_file_location("jhq_recent_test", Path(__file__).resolve().parents[1]/"server"/"jhq-upgrade-service.py")
    service = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(service)

class RecentTests(unittest.TestCase):
    def test_kst_window_and_exclusion(self):
        first, current = service.notion_recent_window(datetime(2026,12,1,0,0,tzinfo=timezone.utc))
        self.assertEqual(first.isoformat(),"2026-11-18T00:00:00+09:00")
        self.assertEqual(current.date().isoformat(),"2026-12-01")
        rows = [
            {"id":"one","object":"page","last_edited_time":"2026-11-17T15:00:00Z","properties":{"private":"not exported"}},
            {"id":"one","object":"page","last_edited_time":"2026-11-17T15:00:00Z"},
            {"id":"old","object":"page","last_edited_time":"2026-11-17T14:59:59Z"},
            {"id":"future","object":"page","last_edited_time":"2026-12-01T00:00:01Z"},
            {"id":"archived","object":"page","last_edited_time":"2026-11-30T10:00:00Z","archived":True},
        ]
        summary = service.notion_recent_query("dummy","dummy",first,current,lambda body: {"results":rows,"has_more":False})
        self.assertEqual(summary["count"],1)
        self.assertEqual(len(summary["days"]),14)
        self.assertEqual(summary["days"]["2026-11-18"],1)
        self.assertNotIn("private",str(summary))
    def test_partial_pagination(self):
        first,current=service.notion_recent_window(datetime(2026,12,1,0,0,tzinfo=timezone.utc))
        calls=[]
        def query(body):
            calls.append(body)
            return {"results":[],"has_more":True,"next_cursor":str(len(calls))}
        result=service.notion_recent_query("dummy","dummy",first,current,query)
        self.assertTrue(result["partial"])
        self.assertEqual(len(calls),5)
    def test_disabled_default_and_bad_source(self):
        with patch.dict(os.environ,{},clear=True):
            self.assertEqual(service.notion_recent_summary()["status"],"not_configured")
        with patch.dict(os.environ,{"JHQ_NOTION_RECENT_TOKEN":"dummy","JHQ_NOTION_RECENT_TASK_SOURCE":"bad"},clear=True):
            self.assertEqual(service.notion_recent_summary()["status"],"configuration_error")

if __name__=="__main__":
    unittest.main()
