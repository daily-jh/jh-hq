"""Pure rules for handoff readiness; no dispatch, persistence or authentication.

All facts must come from an authenticated server-side authority. This module
is not a substitute for V6 claim/fencing, provider evidence or release approval.
Defaults are deliberately fail closed. No model calls or filesystem access.
"""
from dataclasses import dataclass
from hashlib import sha256
from math import isfinite
import re


@dataclass(frozen=True)
class Readiness:
    aws_ok: bool = False
    release_approved: bool = False
    p0_passed: bool = False
    kill_switch: bool = True
    pickle1_ready: bool = False
    pickle2_ready: bool = False
    alternate_ready: bool = False
    alternate_approved: bool = False


def operating_mode(facts: Readiness) -> str:
    """System mode, never permission to substitute a task's designated executor."""
    if (facts.aws_ok is not True or facts.release_approved is not True
            or facts.p0_passed is not True or facts.kill_switch is not False):
        return "SAFE_HANDOFF"
    if facts.pickle1_ready is True or facts.pickle2_ready is True:
        return "PRIMARY"
    if facts.alternate_ready is True and facts.alternate_approved is True:
        return "SERVER_LED"
    return "SAFE_HANDOFF"


def policy_matches(snapshot: bytes, expected_sha256: str) -> bool:
    """Compare only to a hash read from the approved policy authority."""
    return (isinstance(snapshot, bytes) and isinstance(expected_sha256, str)
            and re.fullmatch(r"[0-9a-f]{64}", expected_sha256) is not None
            and sha256(snapshot).hexdigest() == expected_sha256)


@dataclass(frozen=True)
class Binding:
    account: str
    role: str
    project: str
    model: str
    session: str
    policy_version: str
    policy_sha256: str


@dataclass(frozen=True)
class Profile:
    binding: Binding
    enabled: bool = False
    approved: bool = False
    quota_available: bool = False
    budget_allowed: bool = False
    verified_at: float | None = None
    mode: str = "PRIMARY"


@dataclass(frozen=True)
class Decision:
    allowed: bool
    reason: str


def check_preflight(*, facts: Readiness, task: dict, caller: str,
                    expected_version: int, fencing_token: int,
                    requested: Binding, profile: Profile, snapshot: bytes,
                    now: float, verification_ttl: float = 900) -> Decision:
    """Read-only gate. Recheck inside the eventual atomic dispatch transaction.

    task must be a V6TaskStore.get() record. caller and both bindings must be
    loaded from trusted authentication/approved registry, not request JSON.
    now is server time. A positive decision alone cannot authorize invocation.
    """
    def deny(reason):
        return Decision(False, reason)

    mode = operating_mode(facts)
    if mode == "SAFE_HANDOFF":
        return deny("safe_handoff")
    if (profile.mode != mode or profile.enabled is not True
            or profile.approved is not True):
        return deny("profile_not_approved_for_mode")
    if profile.quota_available is not True or profile.budget_allowed is not True:
        return deny("quota_or_budget_unknown")
    if (type(now) not in (int, float) or not isfinite(now)
            or type(verification_ttl) not in (int, float)
            or not isfinite(verification_ttl) or not 0 < verification_ttl <= 900
            or type(profile.verified_at) not in (int, float)
            or not isfinite(profile.verified_at)
            or not 0 <= now - profile.verified_at < verification_ttl):
        return deny("verification_stale_or_unknown")
    if requested != profile.binding:
        return deny("exact_binding_mismatch")
    if not all(isinstance(x, str) and x.strip() for x in (
        requested.account, requested.role, requested.project, requested.model,
        requested.session, requested.policy_version,
    )) or not policy_matches(snapshot, requested.policy_sha256):
        return deny("policy_or_binding_invalid")
    if task.get("policy_version") != requested.policy_version:
        return deny("policy_version_mismatch")
    # Root only in this phase; TEAM child authority requires a separate contract.
    key = task.get("idempotency_key")
    if (not isinstance(key, str) or re.fullmatch(r"msg:hq:[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", key) is None
            or task.get("parent_task_id") is not None
            or task.get("requester") != "jihun"):
        return deny("canonical_source_required")
    if (caller != requested.account or task.get("assigned_account") != caller
            or task.get("executing_account") != caller
            or task.get("assigned_role") != requested.role
            or task.get("executing_role") != requested.role):
        return deny("actor_or_role_mismatch")
    if task.get("data_scope") != ["synthetic"]:
        return deny("fixture_scope_only")
    if task.get("status") != "RUNNING" or not task.get("started_at"):
        return deny("not_started")
    if (type(expected_version) is not int or expected_version < 1
            or task.get("version") != expected_version
            or type(fencing_token) is not int or fencing_token < 1
            or task.get("fencing_token") != fencing_token):
        return deny("stale_version_or_fence")
    return Decision(True, "preflight_only")
