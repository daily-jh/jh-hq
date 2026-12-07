import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.responder_audit import inspect_policy

SRC="const allowed=(process.env.ALLOWED_SENDERS || 'jihun').split(','); if(msg.mentions){}; let last_id=0; const MAX_PER_DAY=3;"

class ResponderAuditTests(unittest.TestCase):
    def test_owner_default(self):
        r=inspect_policy(SRC,b"OTHER=value\0")
        self.assertEqual(r["recognized_sender_ids"],["jihun"])
        self.assertTrue(r["owner_only_hint"])
        self.assertEqual(r["sender_policy_origin"],"source_default_hint")
        self.assertFalse(r["semantic_verification"] or r["execution_allowed"])
    def test_override(self):
        r=inspect_policy(SRC,b"ALLOWED_SENDERS=jihun,pickle1\0")
        self.assertEqual(r["recognized_sender_ids"],["jihun","pickle1"])
        self.assertFalse(r["owner_only_hint"])
        self.assertEqual(r["sender_policy_origin"],"launch_environment")
    def test_no_env_access_no_guess(self):
        self.assertIsNone(inspect_policy(SRC,None)["recognized_sender_ids"])
    def test_unrecognized_and_sensitive_values_not_returned(self):
        for raw in (b"ALLOWED_SENDERS=secret-value\0",b"ALLOWED_SENDERS=*\0",
                    b"ALLOWED_SENDERS=jihun,jihun\0",b"ALLOWED_SENDERS=\xff\0",
                    b"ALLOWED_SENDERS=jihun\0ALLOWED_SENDERS=gpt\0"):
            r=inspect_policy(SRC,raw)
            self.assertIsNone(r["recognized_sender_ids"])
            self.assertNotIn("secret-value",str(r))
    def test_ambiguous_source_no_guess(self):
        src=SRC+" const fallback=process.env.ALLOWED_SENDERS || 'gpt';"
        self.assertIsNone(inspect_policy(src,b"OTHER=1\0")["recognized_sender_ids"])
    def test_markers_are_hints(self):
        r=inspect_policy(SRC,b"")
        self.assertTrue(r["structured_mentions_reference"])
        self.assertTrue(r["cursor_reference"])
        self.assertTrue(r["daily_limit_reference"])
        self.assertFalse(r["minute_limit_reference"])
        self.assertFalse(r["semantic_verification"])
if __name__=="__main__": unittest.main()
