"""Pure connector mention contract. No network, credentials or wake authority.

Caller must supply authenticated sender and a server-authoritative roster.
This validates a proposed payload/readback, not access to any account or task.
Never use message text as proof of routing, delegation or execution authority.
"""
import re

ROLE = re.compile(r"[a-z][a-z0-9_-]{0,49}\Z")
MAX_TARGETS = 20
MAX_TEXT = 2000

def _role(value):
    return isinstance(value, str) and ROLE.fullmatch(value) is not None

def _roster(roster):
    if (not isinstance(roster, (set, frozenset)) or not roster
            or not all(_role(x) for x in roster)):
        raise ValueError("invalid authoritative roster")
    return roster

def _mentions(value, roster):
    if (not isinstance(value, list) or len(value) > MAX_TARGETS
            or not all(_role(x) and x in roster for x in value)
            or len(value) != len(set(value))):
        raise ValueError("invalid explicit mentions")
    return list(value)

def prepare(request, *, actor, roster):
    """Allow old text-only requests; require explicit canonical IDs for mentions.
    Actor is resolved by the real authenticated transport, not request input.
    Existing message ACL and per-target visibility checks remain mandatory.
    """
    roster = _roster(roster)
    if not _role(actor) or actor not in roster:
        raise PermissionError("unverified sender")
    if not isinstance(request, dict) or set(request) not in ({"text"}, {"text", "mentions"}):
        raise ValueError("invalid connector fields")
    body = request["text"]
    if not isinstance(body, str) or not body.strip() or len(body) > MAX_TEXT:
        raise ValueError("invalid text")
    mentions = _mentions(request.get("mentions", []), roster)
    if actor in mentions:
        raise ValueError("self mention")
    return {"sender": actor, "text": body, "mentions": mentions}

def check_readback(expected, row, *, roster):
    """Compare actual stored server response. A mismatch is unknown delivery.
    Never repair by blind repost: reconcile message identity first.
    """
    roster = _roster(roster)
    if (not isinstance(expected, dict)
            or set(expected) != {"sender", "text", "mentions"}):
        raise ValueError("invalid expected payload")
    prepare({"text": expected["text"], "mentions": expected["mentions"]},
            actor=expected["sender"], roster=roster)
    ok = False
    mid = None
    if isinstance(row, dict):
        mid = row.get("id")
        try:
            actual = _mentions(row.get("mentions"), roster)
            ok = (type(mid) is int and mid > 0
                  and row.get("sender") == expected["sender"]
                  and row.get("text") == expected["text"]
                  and set(actual) == set(expected["mentions"]))
        except ValueError:
            pass
    return {"state": "stored_verified" if ok else "delivery_unknown",
            "message_id": mid if type(mid) is int and mid > 0 else None,
            "retry_allowed": False, "execution_allowed": False}

def target_signal(row, *, account, roster):
    """Structured signal only, never an instruction to wake or run a model.
    Receiver must verify sender, scope, durable cursor, approval and dedup.
    Missing or malformed metadata must not be inferred from @ text.
    """
    roster = _roster(roster)
    if not _role(account) or account not in roster:
        raise PermissionError("unknown receiver")
    if (not isinstance(row, dict) or type(row.get("id")) is not int
            or row["id"] <= 0 or not _role(row.get("sender"))
            or row["sender"] not in roster):
        raise ValueError("invalid message identity")
    try:
        explicit = _mentions(row.get("mentions"), roster)
        state = ("addressed" if account in explicit and row["sender"] != account
                 else "not_addressed")
    except ValueError:
        state = "metadata_invalid"
    return {"state": state, "message_id": row["id"],
            "execution_allowed": False}
