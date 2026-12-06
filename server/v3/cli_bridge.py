"""Offline CLI handoff guard. Not wired to HTTP or a real provider.

Only synthetic fixtures in temporary SQLite files are supported. This receipt
prototype is not a second task ledger. Production integration must reuse the
existing V6 authority, authenticated claim/fence, budget and result outbox.
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

PROVIDERS = {"codex", "claude", "gemini"}
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z")
HASH = re.compile(r"[0-9a-f]{64}\Z")


@dataclass(frozen=True)
class Request:
    source_id: str
    actor: str
    project: str
    model: str
    policy_hash: str
    session: str = "new"
    scope: str = "synthetic"

    @property
    def key(self):
        return "msg:hq:" + self.source_id

    @property
    def fingerprint(self):
        raw = json.dumps(asdict(self), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(raw.encode()).hexdigest()


@dataclass(frozen=True)
class Profile:
    provider: str
    actor: str
    project: str
    model: str
    policy_hash: str
    session: str = "new"
    fixture_approved: bool = False


@dataclass(frozen=True)
class Outcome:
    state: str
    reason: str
    result: str | None = None


class MockCli:
    """No subprocess, network, secrets or user data; deterministic fixture only."""

    def __init__(self, scenario="success"):
        self.scenario = scenario
        self.calls = 0

    def invoke(self, request):
        self.calls += 1
        if self.scenario == "timeout":
            raise TimeoutError("fixture")
        if self.scenario == "crash":
            raise KeyboardInterrupt("fixture")
        return {
            "model": "wrong" if self.scenario == "wrong_model" else request.model,
            "project": "wrong" if self.scenario == "wrong_project" else request.project,
            "session": "wrong" if self.scenario == "wrong_session" else request.session,
            "result": "" if self.scenario == "empty" else "synthetic fixture result",
        }


class CliGuard:
    """Explicit offline harness. A committed intent survives ambiguous failures."""

    def __init__(self, path, *, enabled=False, kill_switch=True):
        p = Path(path).resolve()
        root = Path(tempfile.gettempdir()).resolve()
        if root not in p.parents or p.suffix != ".sqlite3" or not p.parent.name.startswith("jhq-cli-fixture-"):
            raise ValueError("temporary fixture database required")
        self.path = str(p)
        self.enabled = enabled is True
        self.kill_switch = kill_switch is not False
        with self._connect() as conn:
            conn.execute("""CREATE TABLE IF NOT EXISTS cli_fixture_receipts (
                source_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('sent_or_unknown','result_saved')),
                result TEXT)""")

    def _connect(self):
        return sqlite3.connect(self.path, timeout=10, isolation_level=None)

    def dispatch(self, request: Request, profile: Profile, mock: MockCli) -> Outcome:
        if not self.enabled or self.kill_switch:
            return Outcome("blocked", "disabled")
        if type(mock) is not MockCli or request.scope != "synthetic":
            return Outcome("blocked", "fixture_only")
        fields = (request.source_id, request.actor, request.project, request.model, request.session)
        if not all(isinstance(v, str) and ID.fullmatch(v) for v in fields):
            return Outcome("blocked", "invalid_request")
        if not isinstance(request.policy_hash, str) or not HASH.fullmatch(request.policy_hash):
            return Outcome("blocked", "invalid_policy")
        if profile.fixture_approved is not True or profile.provider not in PROVIDERS:
            return Outcome("blocked", "profile_not_approved")
        if (request.actor, request.project, request.model, request.policy_hash, request.session) != (
            profile.actor, profile.project, profile.model, profile.policy_hash, profile.session
        ):
            return Outcome("blocked", "binding_mismatch")
        # Include provider to prevent a same-source replay under another provider.
        fingerprint = hashlib.sha256((request.fingerprint + ":" + profile.provider).encode()).hexdigest()
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT fingerprint,state,result FROM cli_fixture_receipts WHERE source_key=?", (request.key,)).fetchone()
            if row:
                conn.commit()
                if row[0] != fingerprint:
                    return Outcome("conflict", "source_already_bound")
                if row[1] == "result_saved":
                    return Outcome("duplicate", "stored_result", row[2])
                return Outcome("needs_confirmation", "unknown_or_in_flight")
            conn.execute("INSERT INTO cli_fixture_receipts VALUES (?,?,?,NULL)", (request.key, fingerprint, "sent_or_unknown"))
            conn.commit()
        finally:
            conn.close()
        # Never hold a database transaction while invoking the adapter.
        # Any failure after the durable intent is ambiguous; no automatic retry.
        try:
            reply = mock.invoke(request)
        except Exception:
            return Outcome("needs_confirmation", "unknown_outcome")
        if (reply.get("model"), reply.get("project"), reply.get("session")) != (request.model, request.project, request.session):
            return Outcome("needs_confirmation", "evidence_mismatch")
        result = reply.get("result")
        if not isinstance(result, str) or not result.strip():
            return Outcome("needs_confirmation", "missing_result")
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            changed = conn.execute("UPDATE cli_fixture_receipts SET state='result_saved',result=? WHERE source_key=? AND fingerprint=? AND state='sent_or_unknown'", (result, request.key, fingerprint)).rowcount
            if changed != 1:
                conn.rollback()
                return Outcome("needs_confirmation", "receipt_conflict")
            conn.commit()
        finally:
            conn.close()
        # Saved fixture result is NOT verified production completion.
        return Outcome("result_saved", "fixture_only", result)
