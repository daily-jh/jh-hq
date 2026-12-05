"""Repository integration test; requires the real V6 store and contract."""
import sys
import tempfile
import unittest
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from v3 import db
from v3.v6_tasks import V6TaskStore
from v3.handoff_policy import Binding, Profile, Readiness
from v3.handoff_receipts import HandoffReceipts


class TestActualV6Store(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='jhq-v6-handoff-fixture-')
        self.addCleanup(self.tmp.cleanup)
        self.conn = db.connect(str(Path(self.tmp.name) / 'fixture.sqlite3'))
        self.addCleanup(self.conn.close)
        self.store = V6TaskStore(self.conn, {'gpt.plan': 'gpt'}, '1.0')
        self.store.create(dict(task_id='T1', requester='jihun', assigned_account='gpt',
            assigned_role='gpt.plan', policy_version='1.0', role_profile_version='fixture',
            idempotency_key='msg:hq:123', data_scope=['synthetic']), 'jihun')
        self.store.transition('T1', 'ACKNOWLEDGED', 'gpt')
        t = self.store.transition('T1', 'RUNNING', 'gpt', {'executing_role': 'gpt.plan'})
        self.receipts = HandoffReceipts(self.store)
        snap = b'fixture policy'
        b = Binding('gpt','gpt.plan','project','model','new','1.0',sha256(snap).hexdigest())
        self.args = dict(facts=Readiness(True,True,True,False,True), caller='gpt',
            expected_version=t['version'], fencing_token=t['fencing_token'], requested=b,
            profile=Profile(b,True,True,True,True,100), snapshot=snap, now=101)

    def test_real_store_receipt_and_stale_fence(self):
        self.assertEqual(self.receipts.reserve('T1',**self.args).state,'intent_saved')
        self.assertEqual(self.receipts.reserve('T1',**self.args).state,'needs_confirmation')
        self.store.transition('T1','WAITING','gpt',{'waiting_for':'gpt','wait_reason':'fixture'},
                              fencing_token=self.args['fencing_token'])
        self.assertEqual(self.receipts.save_fixture_result('T1',caller='gpt',
            expected_version=self.args['expected_version'],fencing_token=self.args['fencing_token'],
            result={'fixture':'success'}).state,'blocked')
        self.assertEqual(self.store.get('T1')['status'],'WAITING')

    def test_real_store_save_does_not_complete(self):
        self.assertEqual(self.receipts.reserve('T1',**self.args).state,'intent_saved')
        r = self.receipts.save_fixture_result('T1',caller='gpt',
            expected_version=self.args['expected_version'],fencing_token=self.args['fencing_token'],
            result={'fixture':'success'})
        self.assertEqual(r.state,'result_saved')
        self.assertEqual(self.store.get('T1')['status'],'RUNNING')
        self.assertEqual(self.receipts.reserve('T1',**self.args).result_hash,r.result_hash)

if __name__=='__main__': unittest.main()
