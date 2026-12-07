"""V6.38 read-only intake classification; no wake, claim or execution.

The real transport must resolve identities, source visibility, approval and
current assignment from authoritative state. Never expose these parameters as
client assertions. A text mention or a sender string is not authorization.
"""
from .delegation_policy import Identity, ACCOUNTS
from .delivery_receipts import Current, KEY, TID, MAX_INT, PENDING
from .mention_contract import target_signal

ROSTER = ACCOUNTS | {"jihun"}

def _receiver(identity):
    if (not isinstance(identity, Identity) or identity.credential != "role_key"
            or identity.role != "agent" or identity.actor not in ACCOUNTS):
        raise PermissionError("role-key receiver required")
    return identity.actor

def _result(state, reason, key=None):
    return {"state": state, "reason": reason, "observation_key": key,
            "wake_allowed": False, "execution_allowed": False}

def message_signal(row, *, receiver, sender, visible=False,
                   authenticated_source=False):
    """Classify only; existing responder filters are NOT replaced by this helper."""
    account = _receiver(receiver)
    if visible is not True or authenticated_source is not True:
        return _result("blocked", "unverified_source")
    if (not isinstance(sender, Identity) or sender.credential != "role_key"
            or sender.actor not in ROSTER
            or sender.role != ("owner" if sender.actor == "jihun" else "agent")):
        return _result("blocked", "unverified_sender")
    if (not isinstance(row, dict) or row.get("sender") != sender.actor
            or type(row.get("id")) is not int
            or not 1 <= row["id"] <= MAX_INT):
        return _result("blocked", "identity_mismatch")
    signal = target_signal(row, account=account, roster=ROSTER)
    if signal["state"] == "metadata_invalid":
        return _result("blocked", "invalid_mentions")
    if signal["state"] != "addressed":
        return _result("ignored", "not_addressed")
    key = "notice:hq:" + str(row["id"]) + ":" + account
    if sender.actor == "jihun":
        return _result("owner_notice", "structured_owner_mention", key)
    # Peer reports may be visible, but are not delegated tasks or permission.
    return _result("peer_notice", "requires_authoritative_handoff", key)

def receipt_signal(row, *, receiver, current):
    """Consume the existing Delivery.inbox projection, not a second ledger.

    current MUST be resolved from the real task store, including source ACL,
    in the same read snapshot. Existing gateway approval is a prerequisite.
    This does not mark seen or change task state. A caller cannot fabricate
    current or use this result as a provider execution grant.
    """
    account = _receiver(receiver)
    if (not isinstance(current, Current) or current.visible is not True
            or current.account != account or current.status not in PENDING
            or type(current.source_key) is not str or not KEY.fullmatch(current.source_key)
            or type(current.task_id) is not str or not TID.fullmatch(current.task_id)
            or type(current.version) is not int or not 1 <= current.version <= MAX_INT):
        return _result("blocked", "unverified_assignment")
    if (not isinstance(row, dict) or type(row.get("seq")) is not int
            or not 1 <= row["seq"] <= MAX_INT
            or type(row.get("version")) is not int
            or row.get("execution_allowed") is not False
            or (row.get("source_key"),row.get("task_id"),row.get("version"),row.get("role"))
            != (current.source_key,current.task_id,current.version,current.role)):
        return _result("blocked", "stale_or_mismatched_receipt")
    mode = row.get("delivery")
    if mode not in ("handoff_pending", "manual_required"):
        return _result("blocked", "unknown_delivery_mode")
    key = "receipt:" + current.source_key + ":" + str(current.version) + ":" + account
    return _result("handoff_notice" if mode == "handoff_pending" else "manual_notice",
                   "current_assignment_metadata_only", key)
