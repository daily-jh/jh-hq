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

    def _existing(self, task_id):
        return self.conn.execute('SELECT * FROM v6_handoff_receipts WHERE task_id=?', (task_id,)).fetchone()

    def _begin(self):
        if self.conn.in_transaction:
            raise RuntimeError('transaction already active')
        self.conn.execute('BEGIN IMMEDIATE')

    def reserve(self, task_id, *, facts, caller, expected_version, fencing_token,
                requested, profile, snapshot, now):
        self._begin()
        try:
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
            self.conn.commit()
            return Receipt('intent_saved', 'fixture_only_no_dispatch')
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()

    def save_fixture_result(self, task_id, *, caller, expected_version, fencing_token, result):
        # Fixed fixture payload: never accept arbitrary documents or provider claims.
        if type(result) is not dict or result != {'fixture': 'success'}:
            return Receipt('blocked', 'invalid_fixture_result')
        raw = json.dumps(result, sort_keys=True)
        digest = sha256(raw.encode()).hexdigest()
        self._begin()
        try:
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
            self.conn.execute("UPDATE v6_handoff_receipts SET state='result_saved',result_json=?,result_hash=? WHERE task_id=? AND state='intent'", (raw, digest, task_id))
            self.conn.commit()
            return Receipt('result_saved', 'fixture_only_not_completed', digest)
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()
