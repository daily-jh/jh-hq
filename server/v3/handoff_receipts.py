"""Offline V6 receipt integration. Never starts an AI process or changes task status.

Use only with a synthetic temporary V6 SQLite database. Caller, readiness and
bindings are trusted service inputs, not HTTP request parameters. A committed
intent is not an authorization token for an external provider.
"""
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import tempfile
from .handoff_policy import check_preflight
from . import db


@dataclass(frozen=True)
class Receipt:
    state: str
    reason: str
    result_hash: str | None = None


class HandoffReceipts:
    def __init__(self, store):
        self.store = store
        self.conn = store.conn
        path = Path(self.conn.execute('PRAGMA database_list').fetchone()[2]).resolve()
        if (Path(tempfile.gettempdir()).resolve() not in path.parents
                or not path.parent.name.startswith('jhq-v6-handoff-fixture-')
                or path.suffix != '.sqlite3' or self.conn.in_transaction):
            raise ValueError('isolated fixture database required')
        self.conn.execute('''CREATE TABLE IF NOT EXISTS v6_handoff_receipts (
            task_id TEXT PRIMARY KEY REFERENCES v6_tasks(task_id),
            source_key TEXT UNIQUE NOT NULL, binding_hash TEXT NOT NULL,
            account TEXT NOT NULL, task_version INTEGER NOT NULL,
            fence INTEGER NOT NULL, state TEXT NOT NULL
                CHECK(state IN ('intent','result_saved')),
            result_json TEXT, result_hash TEXT)''')
        self.path = path
        self.conn.execute('''CREATE TABLE IF NOT EXISTS v6_handoff_outbox (
            dedup_key TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES v6_tasks(task_id),
            kind TEXT NOT NULL CHECK(kind IN ('review_pending','final_report')),
            result_hash TEXT NOT NULL, approval_version INTEGER,
            state TEXT NOT NULL CHECK(state IN ('pending','sending_unknown','confirmed')),
            UNIQUE(task_id,kind))''')
        self.conn.execute('''CREATE TABLE IF NOT EXISTS fixture_handoff_worker_links (
            task_id TEXT PRIMARY KEY REFERENCES v6_tasks(task_id),
            worker_id TEXT NOT NULL, slot_id TEXT NOT NULL, task_version INTEGER NOT NULL,
            fence INTEGER NOT NULL, worker_lease_id TEXT UNIQUE)''')

        self.conn.execute('''CREATE TABLE IF NOT EXISTS fixture_worker_usage (
            task_id TEXT PRIMARY KEY REFERENCES fixture_handoff_worker_links(task_id),
            lease_id TEXT UNIQUE NOT NULL REFERENCES leases(lease_id),
            reservation_id TEXT UNIQUE NOT NULL REFERENCES budget_reservations(reservation_id),
            tokens INTEGER, cost_micros INTEGER,
            state TEXT NOT NULL CHECK(state IN ('reserved','observed','reconciled')),
            reconciled_by TEXT)''')

    def _existing(self, task_id):
        return self.conn.execute('SELECT * FROM v6_handoff_receipts WHERE task_id=?', (task_id,)).fetchone()

    def _begin(self):
        if self.conn.in_transaction:
            raise RuntimeError('transaction already active')
        self.conn.execute('BEGIN IMMEDIATE')

    def reserve(self, task_id, *, facts, caller, expected_version, fencing_token,
                requested, profile, snapshot, now, join_transaction=False):
        if self.conn.in_transaction and not join_transaction:
            raise RuntimeError("transaction already active")
        with db.transaction(self.conn, join_existing=join_transaction):
            task = self.store.get(task_id)
            decision = check_preflight(facts=facts, task=task, caller=caller,
                expected_version=expected_version, fencing_token=fencing_token,
                requested=requested, profile=profile, snapshot=snapshot, now=now)
            if not decision.allowed:
                return Receipt('blocked', decision.reason)
            digest = sha256(json.dumps(asdict(requested), sort_keys=True).encode()).hexdigest()
            prev = self._existing(task_id)
            if prev is not None:
                if (prev['source_key'], prev['binding_hash'], prev['account'], prev['task_version'], prev['fence']) != (
                        task['idempotency_key'], digest, caller, expected_version, fencing_token):
                    return Receipt('needs_confirmation', 'receipt_binding_conflict')
                if prev['state'] == 'result_saved':
                    return Receipt('duplicate', 'stored_result', prev['result_hash'])
                return Receipt('needs_confirmation', 'intent_already_recorded')
            self.conn.execute('INSERT INTO v6_handoff_receipts(task_id,source_key,binding_hash,account,task_version,fence,state) VALUES(?,?,?,?,?,?,?)',
                (task_id, task['idempotency_key'], digest, caller, expected_version, fencing_token, 'intent'))
            return Receipt('intent_saved', 'fixture_only_no_dispatch')

    def save_fixture_result(self, task_id, *, caller, expected_version, fencing_token, result, join_transaction=False):
        # Fixed fixture payload: never accept arbitrary documents or provider claims.
        if type(result) is not dict or result != {'fixture': 'success'}:
            return Receipt('blocked', 'invalid_fixture_result')
        raw = json.dumps(result, sort_keys=True)
        digest = sha256(raw.encode()).hexdigest()
        if self.conn.in_transaction and not join_transaction:
            raise RuntimeError("transaction already active")
        with db.transaction(self.conn, join_existing=join_transaction):
            task = self.store.get(task_id)
            prev = self._existing(task_id)
            if (prev is None or type(expected_version) is not int or type(fencing_token) is not int
                    or task['status'] != 'RUNNING' or task['data_scope'] != ['synthetic']
                    or task['requester'] != 'jihun' or task['assigned_account'] != caller
                    or task['executing_account'] != caller
                    or task['version'] != expected_version or task['fencing_token'] != fencing_token
                    or (prev['source_key'], prev['account'], prev['task_version'], prev['fence']) != (
                        task['idempotency_key'], caller, expected_version, fencing_token)):
                return Receipt('blocked', 'stale_or_unauthorized')
            if prev['state'] == 'result_saved':
                return Receipt('duplicate', 'stored_result', prev['result_hash'])
            changed = self.conn.execute("UPDATE v6_handoff_receipts SET state='result_saved',result_json=?,result_hash=? WHERE task_id=? AND state='intent'", (raw, digest, task_id)).rowcount
            if changed != 1:
                raise RuntimeError("receipt conflict")
            self.conn.execute("INSERT INTO v6_handoff_outbox VALUES(?,?,?,?,NULL,'pending')",
                              ("review:" + prev["source_key"], task_id, "review_pending", digest))
            return Receipt('result_saved', 'fixture_only_not_completed', digest)

    def _approved(self, task_id, caller, version):
        task = self.store.get(task_id)
        prev = self._existing(task_id)
        # This gate consumes only synthetic state from the trusted test store.
        # Production requires independent authenticated review evidence.
        if (prev is None or prev["state"] != "result_saved"
                or task.get("status") != "APPROVAL"
                or task.get("review_status") != "approved"
                or task.get("data_scope") != ["synthetic"]
                or task.get("requester") != getattr(self.store, "owner", None)
                or task.get("reviewer") != caller
                or caller not in getattr(self.store, "roles", {}).values()
                or caller == task.get("executing_account")
                or task.get("executing_account") != prev["account"]
                or task.get("idempotency_key") != prev["source_key"]
                or task.get("fencing_token") != prev["fence"]
                or type(version) is not int or task.get("version") != version
                or "fixture:sha256:" + prev["result_hash"] not in task.get("artifact_refs", [])
                or "fixture-review:" + prev["result_hash"] not in task.get("evidence_refs", [])):
            return None
        return prev

    def enqueue_fixture_report(self, task_id, *, reviewer, expected_version, join_transaction=False):
        if self.conn.in_transaction and not join_transaction:
            raise RuntimeError("transaction already active")
        with db.transaction(self.conn, join_existing=join_transaction):
            prev = self._approved(task_id, reviewer, expected_version)
            if prev is None:
                return Receipt("blocked", "independent_fixture_review_required")
            key = "report:" + prev["source_key"]
            row = self.conn.execute("SELECT * FROM v6_handoff_outbox WHERE dedup_key=?", (key,)).fetchone()
            if row:
                if (row["task_id"], row["result_hash"], row["approval_version"]) != (
                        task_id, prev["result_hash"], expected_version):
                    return Receipt("needs_confirmation", "report_binding_conflict")
                return Receipt("duplicate", row["state"], row["result_hash"])
            self.conn.execute("INSERT INTO v6_handoff_outbox VALUES(?,?,?,?,?,'pending')",
                              (key, task_id, "final_report", prev["result_hash"], expected_version))
            return Receipt("report_queued", "fixture_only", prev["result_hash"])

    def _report(self, task_id, caller):
        if caller != getattr(self.store, "owner", None):
            return None
        task = self.store.get(task_id)
        row = self.conn.execute("SELECT * FROM v6_handoff_outbox WHERE task_id=? AND kind='final_report'",
                                (task_id,)).fetchone()
        if row is None or task.get("version") != row["approval_version"]:
            return None
        prev = self._approved(task_id, task.get("reviewer"), row["approval_version"])
        if prev is None or prev["result_hash"] != row["result_hash"]:
            return None
        return row

    def send_fixture_report(self, task_id, *, caller, sink):
        if type(sink) is not MockReportSink or sink.path == self.path:
            return Receipt("blocked", "fixture_sink_required")
        self._begin()
        try:
            row = self._report(task_id, caller)
            if row is None:
                return Receipt("blocked", "approved_report_required")
            if row["state"] == "confirmed":
                return Receipt("duplicate", "confirmed", row["result_hash"])
            if row["state"] == "sending_unknown":
                return Receipt("needs_confirmation", "reconcile_without_resending")
            self.conn.execute("UPDATE v6_handoff_outbox SET state='sending_unknown' WHERE dedup_key=?",
                              (row["dedup_key"],))
            self.conn.commit()
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()
        # No network; the independent temporary SQLite sink models a remote store.
        try:
            sink.deliver(row["dedup_key"], row["result_hash"])
        except Exception:
            return Receipt("needs_confirmation", "fixture_delivery_unknown")
        return self.reconcile_fixture_report(task_id, caller=caller, sink=sink)

    def reconcile_fixture_report(self, task_id, *, caller, sink):
        if type(sink) is not MockReportSink or sink.path == self.path:
            return Receipt("blocked", "fixture_sink_required")
        # A lookup is allowed; never re-send or re-execute the AI here.
        self._begin()
        try:
            row = self._report(task_id, caller)
            if row is None:
                return Receipt("blocked", "approved_report_required")
            if row["state"] == "pending":
                return Receipt("needs_confirmation", "no_delivery_intent")
            remote_hash = sink.lookup(row["dedup_key"])
            if remote_hash != row["result_hash"]:
                return Receipt("needs_confirmation", "remote_absent_or_mismatch")
            if row["state"] == "confirmed":
                return Receipt("duplicate", "confirmed", remote_hash)
            self.conn.execute("UPDATE v6_handoff_outbox SET state='confirmed' WHERE dedup_key=?",
                              (row["dedup_key"],))
            self.conn.commit()
            # This confirms ONLY the mock sink, never live posting or task completion.
            return Receipt("report_confirmed", "fixture_only_not_completed", remote_hash)
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()


class MockReportSink:
    """Independent temporary SQLite sink, no provider, network or real report."""
    def __init__(self, path, *, lose_response=False, drop_before_write=False):
        p = Path(path).resolve()
        if (Path(tempfile.gettempdir()).resolve() not in p.parents
                or not p.parent.name.startswith("jhq-v6-handoff-fixture-")
                or p.suffix != ".sqlite3"):
            raise ValueError("isolated mock sink required")
        self.path = p
        self.lose_response = lose_response
        self.drop_before_write = drop_before_write
        self.deliveries = 0
        conn = sqlite3.connect(str(p))
        try:
            conn.execute("CREATE TABLE IF NOT EXISTS fixture_remote_reports(dedup_key TEXT PRIMARY KEY,result_hash TEXT NOT NULL)")
            conn.commit()
        finally:
            conn.close()

    def deliver(self, key, digest):
        self.deliveries += 1
        if self.drop_before_write:
            raise TimeoutError("synthetic drop before write")
        conn = sqlite3.connect(str(self.path))
        try:
            conn.execute("INSERT OR IGNORE INTO fixture_remote_reports VALUES(?,?)", (key, digest))
            conn.commit()
        finally:
            conn.close()
        if self.lose_response:
            raise TimeoutError("synthetic response loss after write")

    def lookup(self, key):
        conn = sqlite3.connect(str(self.path))
        try:
            row = conn.execute("SELECT result_hash FROM fixture_remote_reports WHERE dedup_key=?", (key,)).fetchone()
            return row[0] if row else None
        finally:
            conn.close()
