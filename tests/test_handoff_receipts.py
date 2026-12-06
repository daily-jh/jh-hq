"""Tests using a minimal SQLite fixture of the V6 store.get contract.
Real V6TaskStore/HTTP/auth integration remains a separate required test.
"""
import sys
import tempfile
import unittest
import sqlite3
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from v3.handoff_policy import Binding, Profile, Readiness
from v3.handoff_receipts import HandoffReceipts

class StoreFixture:
    def __init__(self, path):
        self.conn = sqlite3.connect(path, isolation_level=None, timeout=10)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute('PRAGMA foreign_keys=ON')
        self.conn.execute('CREATE TABLE IF NOT EXISTS v6_tasks(task_id TEXT PRIMARY KEY, version INTEGER, fencing_token INTEGER, status TEXT)')
        self.conn.execute("INSERT OR IGNORE INTO v6_tasks VALUES('T1',3,1,'RUNNING')")
    def get(self, task_id):
        row = dict(self.conn.execute('SELECT * FROM v6_tasks WHERE task_id=?', (task_id,)).fetchone())
        return dict(row, idempotency_key='msg:hq:123', requester='jihun', parent_task_id=None,
            assigned_account='gpt', executing_account='gpt', assigned_role='gpt.plan', executing_role='gpt.plan',
            data_scope=['synthetic'], started_at='fixture', policy_version='1.0')

class TestReceipts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='jhq-v6-handoff-fixture-')
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'fixture.sqlite3'
        self.store = StoreFixture(self.path)
        self.addCleanup(self.store.conn.close)
        self.r = HandoffReceipts(self.store)
        snap = b'fixture policy'
        binding = Binding('gpt','gpt.plan','project','model','new','1.0',sha256(snap).hexdigest())
        self.args = dict(facts=Readiness(True,True,True,False,True),caller='gpt',expected_version=3,fencing_token=1,
            requested=binding,profile=Profile(binding,True,True,True,True,100),snapshot=snap,now=101)
    def reserve(self, **kw):
        return self.r.reserve('T1', **dict(self.args, **kw))
    def save(self, **kw):
        return self.r.save_fixture_result('T1', **dict(dict(caller='gpt',expected_version=3,fencing_token=1,result={'fixture':'success'}), **kw))
    def test_intent_then_save_and_replay(self):
        self.assertEqual(self.reserve().state,'intent_saved')
        self.assertEqual(self.reserve().state,'needs_confirmation')
        saved = self.save()
        self.assertEqual(saved.state,'result_saved')
        self.assertEqual(self.reserve().result_hash,saved.result_hash)
        self.assertEqual(self.save().state,'duplicate')
        self.assertEqual(self.store.get('T1')['status'],'RUNNING')
    def test_denied_no_receipt(self):
        self.assertEqual(self.reserve(caller='claude').state,'blocked')
        self.assertEqual(self.reserve(facts=Readiness()).state,'blocked')
        self.assertEqual(self.store.conn.execute('SELECT COUNT(*) FROM v6_handoff_receipts').fetchone()[0],0)
    def test_stale_after_intent(self):
        self.reserve()
        self.store.conn.execute("UPDATE v6_tasks SET version=4,fencing_token=2")
        self.assertEqual(self.save().state,'blocked')
        self.assertEqual(self.reserve(expected_version=4,fencing_token=2).state,'needs_confirmation')
    def test_missing_and_invalid_result(self):
        self.assertEqual(self.save().state,'blocked')
        self.reserve()
        self.assertEqual(self.save(result={'fixture':'other'}).state,'blocked')
        self.assertEqual(self.save(caller='claude').state,'blocked')
    def test_restart(self):
        self.reserve()
        s=StoreFixture(self.path)
        try:
            self.assertEqual(HandoffReceipts(s).reserve('T1',**self.args).state,'needs_confirmation')
        finally: s.conn.close()
    def test_concurrent(self):
        def run(_):
            s=StoreFixture(self.path)
            try: return HandoffReceipts(s).reserve('T1',**self.args).state
            finally: s.conn.close()
        with ThreadPoolExecutor(max_workers=4) as p: states=list(p.map(run,range(4)))
        self.assertEqual(states.count('intent_saved'),1)
        self.assertEqual(states.count('needs_confirmation'),3)
    def test_path_guard(self):
        with tempfile.TemporaryDirectory() as d:
            s=StoreFixture(Path(d)/'fixture.sqlite3')
            try:
                with self.assertRaises(ValueError): HandoffReceipts(s)
            finally: s.conn.close()
    def test_nested_transaction_refused(self):
        self.store.conn.execute('BEGIN IMMEDIATE')
        try:
            with self.assertRaises(RuntimeError): self.reserve()
        finally: self.store.conn.rollback()

if __name__=='__main__': unittest.main()
