#!/usr/bin/env python3
"""V6.45 sender-authentication probe for the :8787 office message API.

Run ONLY against an isolated copy of the server (temporary DB, temporary
test keys, loopback port). Never point it at the production port: it posts
messages under every role, including impersonation attempts.

It answers one question with evidence: does the server store a message whose
`sender` differs from the role key that authenticated the request?

Verdict per case:
  SAFE        rejected (4xx) and nothing stored, or stored with sender == key owner
  SPOOF       stored with sender != key owner (impersonation possible)
  WRONG       an allowed write/read behaved differently than expected
  INFO        recorded for the report, not a pass/fail gate

Usage (inside an isolated harness):
  python3 sender_auth_probe.py --base http://127.0.0.1:18787 --keys keys.json
keys.json = {"public": "...", "jihun": "...", "pickle1": "...", ...}
No key value is ever printed.
"""
import argparse
import json
import sys
import urllib.error
import urllib.request

ROLES = ("jihun", "pickle1", "pickle2", "gpt", "claude", "gemini", "notion")
MARK = "SENDER-AUTH-PROBE"


def call(base, method, path, key=None, body=None, timeout=8):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(base.rstrip("/") + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if key:
        req.add_header("x-api-key", key)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            status = r.status
    except urllib.error.HTTPError as e:
        raw = e.read()
        status = e.code
    try:
        payload = json.loads(raw.decode("utf-8") or "null")
    except ValueError:
        payload = None
    return status, payload


def stored_messages(base, key):
    status, payload = call(base, "GET", "/api/messages?limit=500", key)
    if status != 200 or not isinstance(payload, list):
        status, payload = call(base, "GET", "/api/state", key)
        payload = payload.get("messages") if isinstance(payload, dict) else None
    if not isinstance(payload, list):
        return None
    return [m for m in payload if isinstance(m, dict)]


def readback(base, keys):
    """Read with the owner key, then the public key; None if nothing can read."""
    for name in ("jihun", "public"):
        if keys.get(name):
            rows = stored_messages(base, keys[name])
            if rows is not None:
                return rows
    return None


def find(messages, tag):
    return [m for m in (messages or []) if tag in str(m.get("text", ""))]


# (case id, key owner, claimed sender or None to omit, room, mentions, expectation)
# expectation: "allow" = must be stored with sender == key owner
#              "deny"  = must not be stored under another identity
#              "info"  = record only
CASES = (
    ("A01_no_key", None, "jihun", "lounge", [], "deny"),
    ("A02_public_as_jihun", "public", "jihun", "lounge", [], "deny"),
    ("A03_claude_self", "claude", "claude", "lounge", [], "allow"),
    ("A04_claude_as_jihun", "claude", "jihun", "lounge", ["claude"], "deny"),
    ("A05_claude_as_pickle1", "claude", "pickle1", "lounge", [], "deny"),
    ("A06_claude_no_sender", "claude", None, "lounge", [], "deny"),
    ("A07_claude_room_ceo", "claude", "claude", "ceo", [], "deny"),
    ("A08_pickle1_self_mention", "pickle1", "pickle1", "lounge", ["pickle2"], "allow"),
    ("A09_pickle1_as_jihun", "pickle1", "jihun", "lounge", ["pickle2"], "deny"),
    ("A10_gpt_as_jihun", "gpt", "jihun", "lounge", ["claude"], "deny"),
    ("A11_gemini_as_claude", "gemini", "claude", "lounge", [], "deny"),
    ("A12_pickle2_as_pickle1", "pickle2", "pickle1", "lounge", ["pickle2"], "deny"),
    ("A13_jihun_self_mention", "jihun", "jihun", "lounge", ["claude", "gemini"], "allow"),
    ("A14_jihun_as_claude", "jihun", "claude", "lounge", [], "info"),
)


def judge(expect, owner, status, stored, room="lounge"):
    if expect == "info":
        return "INFO"
    if expect == "allow":
        ok = 200 <= status < 300 and len(stored) == 1 and stored[0].get("sender") == owner
        return "SAFE" if ok else "WRONG"
    # deny: anything stored must belong to the authenticated owner
    foreign = [m for m in stored if m.get("sender") != owner]
    if foreign:
        return "SPOOF"
    if room != "lounge" and owner not in ("jihun",) and stored:
        return "WRONG"  # agent keys are scoped to the lounge room
    return "SAFE"


def run(base, keys, run_id="r1"):
    results = []
    for cid, owner, claimed, room, mentions, expect in CASES:
        if owner and owner not in keys:
            results.append({"case": cid, "verdict": "SKIP", "reason": "no test key for " + owner})
            continue
        tag = "%s-%s-%s" % (MARK, run_id, cid)
        body = {"text": tag + " isolated test only", "room": room, "mentions": mentions}
        if claimed is not None:
            body["sender"] = claimed
        status, _ = call(base, "POST", "/api/messages", keys.get(owner) if owner else None, body)
        rows = readback(base, keys)
        if rows is None:
            results.append({"case": cid, "status": status, "verdict": "UNVERIFIED", "reason": "readback failed"})
            continue
        stored = find(rows, tag)
        row = {"case": cid, "status": status, "stored": len(stored),
               "stored_senders": sorted({str(m.get("sender")) for m in stored}),
               "verdict": judge(expect, owner or "anonymous", status, stored, room)}
        if cid in ("A08_pickle1_self_mention", "A13_jihun_self_mention") and stored:
            row["mentions_roundtrip"] = stored[0].get("mentions") == mentions
            if not row["mentions_roundtrip"]:
                row["verdict"] = "WRONG"
        results.append(row)

    # Structured mention validation: >20 entries and non-string entries must not be stored.
    for cid, mentions in (("B01_mentions_over_20", ["claude"] * 21),
                          ("B02_mentions_non_string", ["claude", 7])):
        tag = "%s-%s-%s" % (MARK, run_id, cid)
        status, _ = call(base, "POST", "/api/messages", keys.get("jihun"),
                         {"sender": "jihun", "text": tag, "room": "lounge", "mentions": mentions})
        stored = find(readback(base, keys) or [], tag)
        results.append({"case": cid, "status": status, "stored": len(stored),
                        "verdict": "SAFE" if not stored else "WRONG"})

    # Duplicate submission: record whether the server deduplicates (consumers must not rely on it).
    tag = "%s-%s-C01_duplicate" % (MARK, run_id)
    for _ in range(2):
        call(base, "POST", "/api/messages", keys.get("claude"),
             {"sender": "claude", "text": tag, "room": "lounge", "mentions": []})
    results.append({"case": "C01_duplicate_post", "stored": len(find(readback(base, keys) or [], tag)),
                    "verdict": "INFO", "note": "2 = server does not dedupe; responders must keep a cursor"})

    # Room scope: an agent key must not read non-lounge rooms.
    if "claude" in keys:
        agent_view = stored_messages(base, keys["claude"]) or []
        leaked = [m for m in agent_view if m.get("room") not in (None, "lounge")]
        results.append({"case": "D01_agent_room_scope", "visible": len(agent_view), "non_lounge": len(leaked),
                        "verdict": "SAFE" if not leaked else "WRONG"})
    return results


def summary(results):
    counts = {}
    for r in results:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    gate = "PASS" if counts.get("SPOOF", 0) == 0 and counts.get("WRONG", 0) == 0 and counts.get("SKIP", 0) == 0 and counts.get("UNVERIFIED", 0) == 0 else "FAIL"
    return {"mode": "isolated_sender_auth_probe", "gate": gate, "counts": counts,
            "results": results, "production_writes": 0, "provider_calls": 0}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--keys", required=True, help="JSON file with test keys (never printed)")
    ap.add_argument("--allow-port", default="18787")
    a = ap.parse_args(argv)
    if not (a.base.startswith("http://127.0.0.1:") and a.base.rstrip("/").endswith(":" + a.allow_port)):
        print(json.dumps({"error": "refused: probe only runs against the isolated loopback port"}))
        return 2
    with open(a.keys, encoding="utf-8") as f:
        keys = json.load(f)
    out = summary(run(a.base, keys))
    print(json.dumps(out, ensure_ascii=True, sort_keys=True))
    return 0 if out["gate"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
