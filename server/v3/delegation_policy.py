"""V6.24 delegation boundary for the existing task server.

The caller, source, grant and target registry MUST be resolved from authenticated
server state in the same transaction as a task write. This is not an auth
provider, worker, task ledger or execution permission. No external calls.
"""
from dataclasses import dataclass
from hashlib import sha256
import re

POLICY_VERSION = "v6.24-delegation-1"
ACCOUNTS = frozenset(("pickle1", "pickle2", "gpt", "claude", "gemini", "notion"))
GENERAL = frozenset(("general", "development"))
ID = re.compile(r"[1-9][0-9]{0,19}\Z")
ITEM = re.compile(r"[a-z0-9][a-z0-9_-]{0,47}\Z")
PROJECT = re.compile(r"[a-z0-9][a-z0-9_.-]{0,63}\Z")
ROLE = re.compile(r"[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_-]*)?\Z")
PENDING = frozenset(("QUEUED", "WAITING", "WAITING_FOR_EXECUTION"))

@dataclass(frozen=True)
class Identity:
    actor: str
    credential: str
    role: str

@dataclass(frozen=True)
class Source:
    message_id: str
    requester: str
    project: str
    classification: str
    verified: bool = False
    work_item: str = "root"  # server-resolved, immutable approved plan slot

@dataclass(frozen=True)
class Grant:
    """Owner-approved server grant, never constructed from a request body."""
    actor: str
    projects: frozenset
    expires_at: int
    approved: bool = False
    acting_for_pickle1: bool = False
    version: str = POLICY_VERSION

@dataclass(frozen=True)
class Target:
    account: str
    role: str
    registered: bool = False
    online: bool = False
    transport: str = "manual"
    verified_until: int = 0

@dataclass(frozen=True)
class ExistingTask:
    source_key: str
    project: str
    version: int
    status: str
    has_execution_intent: bool = True

@dataclass(frozen=True)
class Decision:
    allowed: bool
    reason: str
    source_key: str = ""
    task_id: str = ""
    delivery: str = "blocked"
    execution_allowed: bool = False

def deny(reason):
    return Decision(False, reason)

def plan(*, identity, source, grant, target, roles, now,
         operation="create", existing=None, expected_version=None,
         enabled=False):
    """Fail closed. A successful plan permits task metadata only, not dispatch.

    A single canonical source identifies a task across chat and Notion; an
    identical replay must return the existing record, while a changed payload
    must conflict. Any reassign must compare version and intent atomically.
    """
    if enabled is not True:
        return deny("disabled")
    if type(now) is not int or now < 0:
        return deny("invalid_clock")
    if (not isinstance(identity, Identity) or identity.credential != "role_key"
            or identity.role not in ("owner", "agent")):
        return deny("role_key_required")
    actor = identity.actor
    if (actor == "jihun") != (identity.role == "owner"):
        return deny("invalid_identity")
    if (not isinstance(source, Source) or source.verified is not True
            or type(source.message_id) is not str or not ID.fullmatch(source.message_id)
            or type(source.project) is not str or not PROJECT.fullmatch(source.project)
            or type(source.work_item) is not str or not ITEM.fullmatch(source.work_item)
            or source.requester != "jihun" or source.classification not in GENERAL):
        return deny("unverified_or_restricted_source")
    if actor != "jihun":
        if actor not in ("pickle1", "pickle2", "gpt"):
            return deny("actor_not_delegated")
        if (not isinstance(grant, Grant) or grant.actor != actor
                or grant.version != POLICY_VERSION or grant.approved is not True
                or type(grant.expires_at) is not int or grant.expires_at <= now
                or type(grant.projects) is not frozenset
                or source.project not in grant.projects):
            return deny("grant_missing_expired_or_out_of_scope")
        if actor == "pickle2" and grant.acting_for_pickle1 is not True:
            return deny("deputy_not_active")
        if actor == "gpt" and source.classification != "development":
            return deny("development_only")
    if (not isinstance(target, Target) or target.registered is not True
            or target.account not in ACCOUNTS or type(target.role) is not str
            or not ROLE.fullmatch(target.role) or roles.get(target.role) != target.account):
        return deny("unknown_target_role")
    if operation not in ("create", "reassign"):
        return deny("operation_not_permitted")
    key = "msg:hq:" + source.message_id
    if source.work_item != "root":
        key += ":item:" + source.work_item
    if operation == "reassign":
        if (not isinstance(existing, ExistingTask) or existing.source_key != key
                or existing.project != source.project or existing.status not in PENDING
                or existing.has_execution_intent is not False
                or type(expected_version) is not int or type(existing.version) is not int
                or expected_version != existing.version or expected_version < 1):
            return deny("stale_or_started_task")
    elif existing is not None or expected_version is not None:
        return deny("create_requires_idempotent_insert")
    # Registration does not mean connected; no chat/app is woken by this plan.
    delivery = "manual_required"
    if (target.online is True and target.transport in ("api", "cli", "session")
            and type(target.verified_until) is int and target.verified_until > now):
        delivery = "handoff_pending"
    return Decision(True, "metadata_only", key, "hq-" + sha256(key.encode()).hexdigest(), delivery)
