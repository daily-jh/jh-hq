import sys
import unittest
from pathlib import Path
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.delegation_policy import Identity
from v3.delivery_receipts import Current
from v3.intake_policy import message_signal, receipt_signal

OWNER=Identity("jihun","role_key","owner")
P1=Identity("pickle1","role_key","agent")
P2=Identity("pickle2","role_key","agent")
ROW=dict(id=1054,sender="jihun",mentions=["pickle2"],text="fixture")
CUR=Current("task-1","msg:hq:1054",1,"pickle2","pickle2","QUEUED",True)
RECEIPT=dict(seq=1,source_key=CUR.source_key,task_id=CUR.task_id,version=1,role=CUR.role,delivery="handoff_pending",execution_allowed=False)

class IntakeTests(unittest.TestCase):
    def msg(self,row=ROW,sender=OWNER,**kwargs):
        args=dict(receiver=P2,sender=sender,visible=True,authenticated_source=True)
        args.update(kwargs)
        return message_signal(row,**args)
    def receipt(self,row=RECEIPT,current=CUR):
        return receipt_signal(row,receiver=P2,current=current)
    def test_owner_notice_no_wake(self):
        r=self.msg()
        self.assertEqual(r["state"],"owner_notice")
        self.assertEqual(r["observation_key"],"notice:hq:1054:pickle2")
        self.assertFalse(r["wake_allowed"])
        self.assertFalse(r["execution_allowed"])
    def test_peer_notice_not_delegated(self):
        r=self.msg(dict(ROW,sender="pickle1"),P1)
        self.assertEqual(r["state"],"peer_notice")
        self.assertEqual(r["reason"],"requires_authoritative_handoff")
        self.assertFalse(r["execution_allowed"])
    def test_text_only_and_other_target(self):
        for mentions in ([],["pickle1"]):
            self.assertEqual(self.msg(dict(ROW,mentions=mentions,text="@피클2"))["state"],"ignored")
    def test_malformed_metadata(self):
        for mentions in (None,["unknown"],["pickle2","pickle2"]):
            self.assertEqual(self.msg(dict(ROW,mentions=mentions))["state"],"blocked")
    def test_auth_visibility_and_spoof(self):
        for args in (dict(visible=False),dict(authenticated_source=False),
                     dict(sender=P1),dict(sender=Identity("jihun","legacy","owner"))):
            self.assertEqual(self.msg(**args)["state"],"blocked")
        with self.assertRaises(PermissionError):
            self.msg(receiver=Identity("pickle2","legacy","agent"))
    def test_current_receipt(self):
        r=self.receipt()
        self.assertEqual(r["state"],"handoff_notice")
        self.assertEqual(r,self.receipt())
        self.assertFalse(r["wake_allowed"])
        self.assertFalse(r["execution_allowed"])
        self.assertEqual(self.receipt(dict(RECEIPT,delivery="manual_required"))["state"],"manual_notice")
    def test_stale_reassigned_closed(self):
        for current in (replace(CUR,version=2),replace(CUR,account="pickle1"),
                        replace(CUR,visible=False),replace(CUR,status="RUNNING")):
            self.assertEqual(self.receipt(current=current)["state"],"blocked")
    def test_fabricated_receipt(self):
        for changes in (dict(task_id="other"),dict(version=True),dict(seq=True),
                        dict(execution_allowed=True),dict(delivery="run")):
            self.assertEqual(self.receipt(dict(RECEIPT,**changes))["state"],"blocked")
if __name__=="__main__": unittest.main()
