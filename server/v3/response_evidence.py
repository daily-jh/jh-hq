"""Read-only ACK audit for a bounded HQ message snapshot; never dispatches.

Callers must obtain message rows through authorized server reads. Sender fields
are evidence only to the extent that the upstream server authenticates them.
A self-reported route is not independent proof of scheduler/provider execution.
"""
import re

ACCOUNTS = ("pickle1", "pickle2", "gpt", "claude", "gemini", "notion", "ieum")
ROUTES = ("자동", "예약", "수동", "불명")
TEST = re.compile(r"TEST-[0-9]{8}-[0-9]{2}\Z")

def audit(request, messages, targets, test_id):
    if not isinstance(test_id, str) or not TEST.fullmatch(test_id):
        raise ValueError("invalid test id")
    if not isinstance(request, dict) or type(request.get("id")) is not int or request["id"] <= 0:
        raise ValueError("invalid request")
    if not isinstance(request.get("room"), str) or not request["room"]:
        raise ValueError("invalid room")
    if not isinstance(request.get("text"), str) or test_id not in request["text"]:
        raise ValueError("request does not contain test id")
    if not isinstance(targets, (list, tuple)) or not targets or any(
        not isinstance(x, str) or x not in ACCOUNTS for x in targets
    ) or len(set(targets)) != len(targets):
        raise ValueError("invalid targets")
    mentions = request.get("mentions")
    if not isinstance(mentions, list) or any(not isinstance(x, str) for x in mentions):
        raise ValueError("invalid mention metadata")
    if not isinstance(messages, list) or len(messages) > 10000:
        raise ValueError("invalid snapshot")
    seen = set()
    accepted = {a: [] for a in targets}
    prefix = "[" + test_id + "]"
    for row in messages:
        if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] <= 0:
            raise ValueError("invalid message id")
        mid = row["id"]
        if mid in seen:
            raise ValueError("duplicate message id")
        seen.add(mid)
        actor = row.get("sender")
        if (mid <= request["id"] or row.get("room") != request["room"]
            or not isinstance(actor, str) or actor not in accepted
            or actor == request.get("sender")):
            continue
        body = row.get("text")
        if not isinstance(body, str) or not body.startswith(prefix):
            continue
        parts = body[len(prefix):].strip().split("|")
        if len(parts) != 5 or parts[1].strip() != "수신 OK" or not all(p.strip() for p in parts):
            continue
        route = parts[2].strip()
        mode = next((r for r in ROUTES if route == r or
                     (route.startswith(r+"(") and route.endswith(")"))), None)
        if mode is None:
            continue
        accepted[actor].append((mid, mode))
    result = {}
    for actor, items in accepted.items():
        items.sort()
        result[actor] = {
            "structured_mention": actor in mentions,
            "state": "ack_observed" if items else "not_observed",
            "ack_id": items[0][0] if items else None,
            "reported_route": items[0][1] if items else None,
            "additional_ack_count": max(0, len(items)-1),
            "automatic_execution_verified": False,
        }
    return {"test_id": test_id, "request_id": request["id"],
            "scope": "supplied_authorized_snapshot_only",
            "execution_allowed": False, "targets": result}
