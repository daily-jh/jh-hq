"""Deterministic, offline operational policy helpers.

No scheduler, filesystem writes, provider calls, authentication or runtime
dispatch. Inputs must come from an authenticated authority; these pure checks
cannot grant a lease, establish data classification, or reserve a write.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import re
import unicodedata


TOPICS = frozenset({"development", "security", "qa", "schedule", "reporting", "workflow"})
ACCOUNTS = frozenset({"gpt", "pickle1", "pickle2", "claude", "notion", "gemini", "ieum"})
KST = timezone(timedelta(hours=9))
HEX = re.compile(r"[0-9a-f]{64}\Z")
IDENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z")


@dataclass(frozen=True)
class ContextBundle:
    names: tuple
    body: bytes
    digest: str
    byte_count: int


def select_context(*, account, topic_ids, documents, approved_hashes, max_bytes=12000):
    """Select an approved core, one role and explicitly requested topics.

    No discovery, directory scans, arbitrary paths or silent truncation.
    documents/approved_hashes must be supplied by the trusted policy registry.
    Byte count is a transport metric, not a provider token count.
    """
    if account not in ACCOUNTS or type(topic_ids) not in (tuple, list):
        raise ValueError("invalid account or topics")
    if any(type(t) is not str or t not in TOPICS for t in topic_ids):
        raise ValueError("unknown topic")
    if len(set(topic_ids)) != len(topic_ids) or len(topic_ids) > 3:
        raise ValueError("duplicate or excessive topics")
    if type(max_bytes) is not int or not 1 <= max_bytes <= 64000:
        raise ValueError("invalid context budget")
    names = ("core", "role:" + account) + tuple("topic:" + t for t in sorted(topic_ids))
    chunks = []
    for name in names:
        data = documents.get(name)
        expected = approved_hashes.get(name)
        if (type(data) is not bytes or not data or type(expected) is not str
                or HEX.fullmatch(expected) is None or sha256(data).hexdigest() != expected):
            raise ValueError("missing or unapproved context: " + name)
        # Validate UTF-8; length framing avoids ambiguous bundle boundaries.
        data.decode("utf-8", errors="strict")
        chunks.append(("%s:%d\n" % (name, len(data))).encode() + data + b"\n")
    body = b"".join(chunks)
    if len(body) > max_bytes:
        raise ValueError("context budget exceeded; do not omit required policy")
    return ContextBundle(names, body, sha256(body).hexdigest(), len(body))


@dataclass(frozen=True)
class WakeFacts:
    release_approved: bool = False
    profile_verified: bool = False
    quota_available: bool = False
    budget_allowed: bool = False
    source_authenticated: bool = False
    kill_switch: bool = True
    prior_intent: bool = True
    pending_count: int = 0
    urgent_approved: bool = False


def wake_decision(facts, now, windows=()):
    """Return an eligibility hint, never dispatch permission.

    Windows are explicit (start_minute, end_minute) pairs in KST.
    Empty windows mean no routine wake. Overnight windows supported.
    Re-check under the real atomic claim before any provider invocation.
    """
    if type(facts.pending_count) is not int or facts.pending_count < 0:
        return "BLOCKED"
    if facts.pending_count == 0:
        return "IDLE"
    if (facts.kill_switch is not False or facts.prior_intent is not False
            or any(v is not True for v in (facts.release_approved, facts.profile_verified,
                                           facts.quota_available, facts.budget_allowed,
                                           facts.source_authenticated))):
        return "BLOCKED"
    if not isinstance(now, datetime) or now.utcoffset() is None:
        return "BLOCKED"
    if type(windows) not in (tuple, list):
        return "BLOCKED"
    for w in windows:
        if (type(w) not in (tuple, list) or len(w) != 2
                or any(type(x) is not int or not 0 <= x < 1440 for x in w)
                or w[0] == w[1]):
            return "BLOCKED"
    if facts.urgent_approved is True:
        return "ELIGIBLE_URGENT"
    local = now.astimezone(KST)
    minute = local.hour * 60 + local.minute
    for start, end in windows:
        if (start <= minute < end if start < end else minute >= start or minute < end):
            return "ELIGIBLE_WINDOW"
    return "WAIT_WINDOW"


def canonical_path(path):
    """Conservative portable Git relative path. Not an OS sandbox."""
    if (type(path) is not str or not path or len(path.encode("utf-8")) > 1024
            or path != unicodedata.normalize("NFC", path)
            or "\\" in path or ":" in path or path.startswith("/")
            or any(unicodedata.category(c).startswith("C") for c in path)):
        raise ValueError("invalid path")
    parts = path.split("/")
    if any(p in ("", ".", "..") or p.casefold() == ".git"
           or p != p.strip() or p.endswith(".") for p in parts):
        raise ValueError("unsafe path segment")
    return path


def overlaps(left, right):
    a, b = canonical_path(left).casefold(), canonical_path(right).casefold()
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


@dataclass(frozen=True)
class WritePlan:
    paths: tuple
    conflicts: tuple


def check_write_set(paths, *, active_paths, expected_revisions, actual_revisions):
    """Plan-only collision/CAS check against trusted current repository data.

    Include both source and destination for renames. None revision denotes
    verified absent path, never a missing map entry. Directories are treated
    conservatively as conflicting with descendants. This is NOT an atomic lock;
    runtime needs a shared lease/fence and OS/worktree isolation.
    """
    if type(paths) not in (list, tuple) or not 1 <= len(paths) <= 100:
        raise ValueError("invalid write set")
    clean = tuple(sorted(canonical_path(p) for p in paths))
    if len({p.casefold() for p in clean}) != len(clean):
        raise ValueError("duplicate path")
    active = tuple(canonical_path(p) for p in active_paths)
    conflicts = []
    for p in clean:
        if p not in expected_revisions or p not in actual_revisions:
            conflicts.append((p, "revision_unknown"))
        else:
            expected, actual = expected_revisions[p], actual_revisions[p]
            valid = lambda x: x is None or (type(x) is str and re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", x) is not None)
            if not valid(expected) or not valid(actual) or expected != actual:
                conflicts.append((p, "stale_or_invalid_revision"))
        if any(overlaps(p, a) for a in active):
            conflicts.append((p, "active_write_overlap"))
    return WritePlan(clean, tuple(conflicts))


def format_report(source_id, account, state, result, evidence, next_step):
    """Three-line summary, never infer completion or redact sensitive content.

    Inputs must already be approved, non-sensitive summary text. Reject
    multiline/oversized fields rather than discard warnings or evidence.
    """
    if (type(source_id) is not str or IDENT.fullmatch(source_id) is None
            or account not in ACCOUNTS
            or state not in ("대기", "진행", "검수 대기", "확인 필요", "실패", "완료")):
        raise ValueError("invalid report identity or state")
    for field in (result, evidence, next_step):
        if (type(field) is not str or not field.strip() or len(field) > 400
                or any(unicodedata.category(c).startswith("C") or c in "\u2028\u2029" for c in field)):
            raise ValueError("invalid summary; attach detailed evidence separately")
    return (f"결과: [{source_id} / {account} / {state}] {result}\n"
            f"근거: {evidence}\n후속: {next_step}")
