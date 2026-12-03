import contextlib
import importlib.util
import io
import json
import sqlite3
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "relay", Path(__file__).resolve().parents[1] / "server" / "jhq-dot-wake-relay.py"
)
relay = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(relay)


def msg(mid, sender="owner", mentions=None, room="lounge"):
    return {"id": mid, "sender": sender, "room": room,
            "mentions": ["gpt"] if mentions is None else mentions, "text": "not forwarded"}


class RelayTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        relay.setup(self.db, 100)

    def tearDown(self):
        self.db.close()

    def run_step(self, rows, send, maximum=1):
        with contextlib.redirect_stdout(io.StringIO()):
            return relay.step(self.db, rows, "owner", "lounge", send, maximum)

    def test_only_owner_explicit_gpt_in_room(self):
        sent = []
        stopped = self.run_step([
            (101, msg(101, sender="other")),
            (102, msg(102, mentions=["gpt2"])),
            (103, msg(103, room="other")),
            (104, msg(104)),
        ], sent.append)
        self.assertTrue(stopped)
        self.assertEqual(sent, [104])
        self.assertEqual(relay.current(self.db), 104)

    def test_duplicate_and_default_one_attempt(self):
        sent = []
        self.run_step([(101, msg(101)), (102, msg(102))], sent.append)
        relay.setup(self.db, 999)
        self.run_step([(101, msg(101)), (102, msg(102))], sent.append)
        self.assertEqual(sent, [101])
        self.assertEqual(relay.current(self.db), 101)

    def test_failed_send_recorded_not_retried(self):
        tries = []
        def fail(mid):
            tries.append(mid)
            raise TimeoutError("synthetic failure")
        self.assertTrue(self.run_step([(101, msg(101))], fail))
        self.run_step([(101, msg(101))], fail)
        self.assertEqual(tries, [101])
        self.assertEqual(self.db.execute("SELECT state FROM attempts").fetchone(), ("unconfirmed",))

    def test_no_source_body_in_mail(self):
        m = relay.wake_message("101", "sender@example.test", "recipient@example.test")
        self.assertEqual(m["Subject"], "JHQ-DOT-WAKE #101")
        self.assertEqual(m.get_content().strip(), "")
        self.assertIsNone(m["Cc"])
        with self.assertRaises(ValueError):
            relay.wake_message("101\nBcc:other@example.test", "sender@example.test", "recipient@example.test")

    def test_exact_id_and_origin(self):
        for invalid in (0, "01", "123x", True):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                relay.valid_id(invalid)
        with self.assertRaises(ValueError):
            relay.fetch_messages("http://example.test", "unused", 100)

    def test_metadata_page_and_strict_order(self):
        with patch.object(relay, "build_opener") as opener:
            reader = opener.return_value.open.return_value.__enter__.return_value
            reader.read.return_value = json.dumps({"messages": [msg(101), msg("102")]}).encode()
            rows = relay.fetch_messages("https://example.test", "test", 100)
            self.assertEqual([mid for mid, _ in rows], [101, 102])
            req = opener.return_value.open.call_args.args[0]
            self.assertTrue(req.full_url.endswith("/api/messages?since=100&limit=100"))
            reader.read.return_value = json.dumps([msg(102), msg(101)]).encode()
            with self.assertRaises(ValueError):
                relay.fetch_messages("https://example.test", "test", 100)


if __name__ == "__main__":
    unittest.main()
