import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3 import sender_auth_probe as probe

KEYS = {"public": "pk_public_test_key_000000"}
KEYS.update({r: "k_%s_test_key_0000000000" % r for r in probe.ROLES})
ACTOR = {v: k for k, v in KEYS.items()}


def make_server(mode):
    """mode: pinned (reject mismatch), overwrite (store as key owner), open (trust body sender)."""
    store = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, obj):
            raw = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _actor(self):
            return ACTOR.get(self.headers.get("x-api-key", ""))

        def do_GET(self):
            actor = self._actor()
            if not actor:
                return self._send(401, {"error": "unauthorized"})
            rows = store if actor == "jihun" or mode == "open" else [m for m in store if m["room"] == "lounge"]
            self._send(200, rows)

        def do_POST(self):
            actor = self._actor()
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            if not actor:
                return self._send(401, {"error": "unauthorized"})
            m = body.get("mentions", [])
            if not isinstance(m, list) or len(m) > 20 or not all(isinstance(x, str) for x in m):
                return self._send(400, {"error": "mentions"})
            sender = body.get("sender")
            room = body.get("room", "lounge")
            if mode != "open":
                if actor == "public":
                    return self._send(403, {"error": "message_write_forbidden"})
                if actor != "jihun" and room != "lounge":
                    return self._send(403, {"error": "role scope denied"})
                if mode == "pinned" and sender != actor and actor != "jihun":
                    return self._send(403, {"error": "role scope denied"})
                if mode == "overwrite" or sender is None:
                    sender = actor if actor != "jihun" or sender is None else sender
            row = {"id": len(store) + 1, "sender": sender, "text": body.get("text"), "room": room, "mentions": m}
            store.append(row)
            self._send(201, row)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class SenderAuthProbeTests(unittest.TestCase):
    def run_mode(self, mode):
        srv = make_server(mode)
        try:
            return probe.summary(probe.run("http://127.0.0.1:%d" % srv.server_port, KEYS))
        finally:
            srv.shutdown()

    def by_case(self, out):
        return {r["case"]: r for r in out["results"]}

    def test_pinned_server_passes(self):
        out = self.run_mode("pinned")
        self.assertEqual(out["gate"], "PASS", out)
        c = self.by_case(out)
        self.assertEqual(c["A04_claude_as_jihun"]["status"], 403)
        self.assertTrue(c["A13_jihun_self_mention"]["mentions_roundtrip"])
        self.assertEqual(c["C01_duplicate_post"]["stored"], 2)

    def test_overwrite_server_passes(self):
        out = self.run_mode("overwrite")
        self.assertEqual(out["gate"], "PASS", out)
        self.assertEqual(self.by_case(out)["A04_claude_as_jihun"]["stored_senders"], ["claude"])

    def test_open_server_detects_spoof(self):
        out = self.run_mode("open")
        self.assertEqual(out["gate"], "FAIL")
        c = self.by_case(out)
        for cid in ("A02_public_as_jihun", "A04_claude_as_jihun", "A10_gpt_as_jihun"):
            self.assertEqual(c[cid]["verdict"], "SPOOF", cid)
        self.assertEqual(c["D01_agent_room_scope"]["verdict"], "WRONG")

    def test_missing_role_key_fails_gate(self):
        srv = make_server("pinned")
        try:
            keys = {k: v for k, v in KEYS.items() if k != "pickle2"}
            out = probe.summary(probe.run("http://127.0.0.1:%d" % srv.server_port, keys))
        finally:
            srv.shutdown()
        self.assertEqual(out["gate"], "FAIL")
        self.assertEqual(self.by_case(out)["A12_pickle2_as_pickle1"]["verdict"], "SKIP")

    def test_refuses_non_isolated_target(self):
        self.assertEqual(probe.main(["--base", "http://127.0.0.1:8787", "--keys", "/nonexistent"]), 2)
        self.assertEqual(probe.main(["--base", "https://15-165-23-228.sslip.io", "--keys", "/nonexistent"]), 2)

    def test_output_never_contains_keys(self):
        out = json.dumps(self.run_mode("open"))
        for v in KEYS.values():
            self.assertNotIn(v, out)


if __name__ == "__main__":
    unittest.main()
