"""Repository integration test; requires the real V6 store and contract."""
import sys
import tempfile
import unittest
import sqlite3
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from v3 import db
from v3.v6_tasks import V6TaskStore
from v3.handoff_policy import Binding, Profile, Readiness
from v3.handoff_receipts import HandoffReceipts, MockReportSink


class TestActualV6Store(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='jhq-v6-handoff-fixture-')
        self.addCleanup(self.tmp.cleanup)
        self.conn = db.connect(str(Path(self.tmp.name) / 'fixture.sqlite3'))
        self.addCleanup(self.conn.close)
        self.store = V6TaskStore(self.conn, {'gpt.plan': 'gpt', 'pickle2.qa': 'pickle2'}, '1.0')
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

    def save_result(self):
        self.assertEqual(self.receipts.reserve('T1', **self.args).state, 'intent_saved')
        return self.receipts.save_fixture_result('T1', caller='gpt',
            expected_version=self.args['expected_version'], fencing_token=self.args['fencing_token'],
            result={'fixture':'success'})

    def approve(self, digest):
        self.store.transition('T1', 'REVIEW', 'gpt',
            {'artifact_refs': ['fixture:sha256:' + digest], 'reviewer': 'pickle2'},
            fencing_token=self.args['fencing_token'])
        return self.store.transition('T1', 'APPROVAL', 'pickle2',
            {'review_status':'approved','evidence_refs':['fixture-review:' + digest]})

    def test_result_and_review_event_atomic_rollback(self):
        self.receipts.reserve('T1', **self.args)
        self.conn.execute("""CREATE TRIGGER fail_review BEFORE INSERT ON v6_handoff_outbox
            BEGIN SELECT RAISE(ABORT, 'synthetic outbox failure'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.receipts.save_fixture_result('T1', caller='gpt',
                expected_version=self.args['expected_version'], fencing_token=self.args['fencing_token'],
                result={'fixture':'success'})
        row = self.conn.execute("SELECT state,result_hash FROM v6_handoff_receipts").fetchone()
        self.assertEqual((row['state'],row['result_hash']), ('intent',None))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM v6_handoff_outbox").fetchone()[0],0)
        self.conn.execute("DROP TRIGGER fail_review")
        self.assertEqual(self.receipts.save_fixture_result('T1',caller='gpt',
            expected_version=self.args['expected_version'], fencing_token=self.args['fencing_token'],
            result={'fixture':'success'}).state,'result_saved')
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM v6_handoff_outbox WHERE kind='review_pending'").fetchone()[0],1)

    def test_no_report_before_independent_review(self):
        result = self.save_result()
        self.assertEqual(self.receipts.enqueue_fixture_report('T1', reviewer='pickle2',
            expected_version=self.args['expected_version']).state,'blocked')
        approved = self.approve(result.result_hash)
        for reviewer in ('gpt','unknown'):
            self.assertEqual(self.receipts.enqueue_fixture_report('T1',reviewer=reviewer,
                expected_version=approved['version']).state,'blocked')
        self.assertEqual(self.receipts.enqueue_fixture_report('T1',reviewer='pickle2',
            expected_version=approved['version']).state,'report_queued')
        self.assertEqual(self.receipts.enqueue_fixture_report('T1',reviewer='pickle2',
            expected_version=approved['version']).state,'duplicate')

    def test_report_response_loss_reconciles_without_resend(self):
        saved = self.save_result()
        t = self.approve(saved.result_hash)
        self.receipts.enqueue_fixture_report('T1', reviewer='pickle2', expected_version=t['version'])
        sink = MockReportSink(Path(self.tmp.name)/'remote.sqlite3', lose_response=True)
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='gpt',sink=sink).state,'blocked')
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='jihun',sink=sink).state,'needs_confirmation')
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='jihun',sink=sink).state,'needs_confirmation')
        self.assertEqual(sink.deliveries,1)
        self.assertEqual(self.receipts.reconcile_fixture_report('T1',caller='jihun',sink=sink).state,'report_confirmed')
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='jihun',sink=sink).state,'duplicate')
        self.assertEqual(sink.deliveries,1)
        self.assertEqual(self.store.get('T1')['status'],'APPROVAL')

    def test_remote_absent_does_not_blindly_resend(self):
        saved = self.save_result()
        t = self.approve(saved.result_hash)
        self.receipts.enqueue_fixture_report('T1', reviewer='pickle2', expected_version=t['version'])
        sink = MockReportSink(Path(self.tmp.name)/'remote.sqlite3',drop_before_write=True)
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='jihun',sink=sink).state,'needs_confirmation')
        self.assertEqual(self.receipts.reconcile_fixture_report('T1',caller='jihun',sink=sink).state,'needs_confirmation')
        self.assertEqual(self.receipts.send_fixture_report('T1',caller='jihun',sink=sink).state,'needs_confirmation')
        self.assertEqual(sink.deliveries,1)

if __name__=='__main__': unittest.main()
