"""JH-HQ V6 S1-3 업무 저장소·전이 검증기 단위 테스트.

표준 라이브러리 unittest 만 쓴다. 임시 디렉터리 SQLite, 합성 데이터만 쓰며
운영 서버·네트워크·유료 API 에 접근하지 않는다.
Run: python3 -m pytest tests/test_v6_tasks.py  (또는 python3 -m unittest tests.test_v6_tasks)
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from v3 import db, v6_tasks  # noqa: E402
from v3.v6_tasks import (  # noqa: E402
    Forbidden, IdempotencyConflict, InvalidTask, InvalidTransition, MissingEvidence, PolicyMismatch,
    StaleFencingToken, V6TaskStore, VersionConflict,
)

ROSTER = json.loads((ROOT / "assets" / "org" / "roster.json").read_text(encoding="utf-8"))
ROLES = v6_tasks.roles_from_roster(ROSTER)
PROFILE_VERSION = json.loads((ROOT / "docs" / "v6" / "role-profiles-v6.json").read_text(encoding="utf-8"))["profiles_version"]


def task(task_id="T1", **over):
    t = {"task_id": task_id, "requester": "jihun", "assigned_account": "claude", "assigned_role": "claude.fe",
         "policy_version": "1.0", "role_profile_version": PROFILE_VERSION, "priority": "normal"}
    t.update(over)
    return t


class V6TaskStoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="jhq-v6-test-")
        self.conn = db.connect(str(Path(self.tmp.name) / "v6.sqlite3"))
        self.store = V6TaskStore(self.conn, ROLES, "1.0")
        self.t = 1_700_000_000.0

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def tick(self):
        self.t += 1
        return self.t

    def run_to_running(self, task_id="T1"):
        self.store.create(task(task_id), "jihun", now=self.tick())
        self.store.transition(task_id, "ACKNOWLEDGED", "claude", now=self.tick())
        return self.store.transition(task_id, "RUNNING", "claude", {"executing_role": "claude.fe"}, now=self.tick())

    # ── 스키마 ───────────────────────────────────────────
    def test_schema_is_additive_and_not_created_by_default_connect(self):
        with tempfile.TemporaryDirectory(prefix="jhq-v6-plain-") as d:
            plain = db.connect(str(Path(d) / "plain.sqlite3"))
            names = set(db.table_names(plain))
            plain.close()
        self.assertNotIn("v6_tasks", names, "db.connect 는 V6 테이블을 만들지 않는다(미연결)")
        self.assertIn("leases", names)
        mine = set(db.table_names(self.conn))
        self.assertTrue({"v6_tasks", "v6_task_transitions"} <= mine)
        self.assertTrue(names <= mine, "기존 V3 테이블은 그대로 남는다")
        v6_tasks.ensure_v6_schema(self.conn)  # 멱등

    def test_contract_required_fields_have_columns(self):
        cols = {r[1] for r in self.conn.execute("PRAGMA table_info(v6_tasks)")}
        contract = v6_tasks.load_contract()
        for f in contract["task_fields"]["required"] + contract["task_fields"]["optional"]:
            self.assertTrue(f in cols or f + "_json" in cols, f)

    # ── 생성 ─────────────────────────────────────────────
    def test_create_starts_queued_without_executor(self):
        t = self.store.create(task(), "jihun", now=self.tick())
        self.assertEqual(t["status"], "QUEUED")
        self.assertIsNone(t["executing_account"])
        self.assertEqual(t["fencing_token"], 0)
        self.assertEqual(t["cost_status"], "unknown")

    def test_create_rejects_missing_fields_wrong_role_and_policy(self):
        with self.assertRaises(InvalidTask):
            self.store.create(task(requester=""), "jihun")
        with self.assertRaises(InvalidTask):
            self.store.create(task(assigned_role="gpt.plan"), "jihun")
        with self.assertRaises(InvalidTask):
            self.store.create(task(assigned_role="claude.zzz"), "jihun")
        with self.assertRaises(PolicyMismatch):
            self.store.create(task(policy_version="0.9"), "jihun")
        with self.assertRaises(InvalidTransition):
            self.store.create(task(status="RUNNING"), "jihun")
        with self.assertRaises(MissingEvidence):
            self.store.create(task(status="WAITING"), "jihun")

    def test_idempotent_create(self):
        a = self.store.create(task(idempotency_key="k1"), "jihun", now=self.tick())
        b = self.store.create(task(idempotency_key="k1"), "jihun", now=self.tick())
        self.assertEqual(a["task_id"], b["task_id"])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM v6_tasks").fetchone()[0], 1)
        with self.assertRaises(IdempotencyConflict):
            self.store.create(task(idempotency_key="k1", priority="high"), "jihun")
        with self.assertRaises(InvalidTask):
            self.store.create(task(), "jihun")  # 같은 task_id 재사용 금지(키 없음)

    def test_parent_and_dependencies_must_exist(self):
        with self.assertRaises(v6_tasks.TaskNotFound):
            self.store.create(task("C1", parent_task_id="P-none"), "jihun")
        self.store.create(task("P1", assigned_account="gpt", assigned_role="gpt.plan"), "jihun")
        self.store.create(task("C1", parent_task_id="P1"), "gpt")
        self.store.create(task("C2", parent_task_id="P1", assigned_account="pickle2", assigned_role="pickle2.qa",
                               dependency_ids=["C1"]), "gpt")
        self.assertEqual([c["task_id"] for c in self.store.children("P1")], ["C1", "C2"])

    # ── 전이: 증거 없는 승격 금지 ────────────────────────
    def test_cannot_skip_ack_or_review(self):
        self.store.create(task(), "jihun")
        with self.assertRaises(InvalidTransition):
            self.store.transition("T1", "RUNNING", "claude", {"executing_role": "claude.fe"})
        with self.assertRaises(InvalidTransition):
            self.store.transition("T1", "COMPLETED", "claude")
        self.run_to_running("T2")
        with self.assertRaises(InvalidTransition):
            self.store.transition("T2", "COMPLETED", "claude", fencing_token=1)

    def test_only_assigned_account_acks_and_starts(self):
        self.store.create(task(), "jihun")
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "ACKNOWLEDGED", "gpt")
        t = self.store.transition("T1", "ACKNOWLEDGED", "claude")
        self.assertEqual(t["executing_account"], "claude")
        self.assertIsNotNone(t["acknowledged_at"])
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "RUNNING", "claude", {"executing_role": "claude.be"})
        with self.assertRaises(MissingEvidence):
            self.store.transition("T1", "RUNNING", "claude")  # executing_role 누락

    def test_running_issues_fencing_token_and_blocks_stale_holder(self):
        t = self.run_to_running()
        self.assertEqual(t["fencing_token"], 1)
        with self.assertRaises(StaleFencingToken):
            self.store.transition("T1", "WAITING", "claude", {"waiting_for": "gpt", "wait_reason": "spec"})
        w = self.store.transition("T1", "WAITING", "claude", {"waiting_for": "gpt", "wait_reason": "spec"},
                                  fencing_token=1)
        self.assertEqual(w["waiting_for"], "gpt")
        r = self.store.transition("T1", "RUNNING", "claude", {"executing_role": "claude.fe"})
        self.assertEqual(r["fencing_token"], 2)
        self.assertIsNone(r["waiting_for"], "대기에서 벗어나면 대기 사유를 지운다")
        with self.assertRaises(StaleFencingToken):
            self.store.transition("T1", "REVIEW", "claude", {"artifact_refs": ["pr:1"], "reviewer": "pickle2"},
                                  fencing_token=1)

    def test_review_and_completion_need_independent_reviewer(self):
        self.run_to_running()
        with self.assertRaises(MissingEvidence):
            self.store.transition("T1", "REVIEW", "claude", fencing_token=1)
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "REVIEW", "claude", {"artifact_refs": ["pr:92"], "reviewer": "claude"},
                                  fencing_token=1)
        self.store.transition("T1", "REVIEW", "claude", {"artifact_refs": ["pr:92"], "reviewer": "pickle2"},
                              fencing_token=1)
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "COMPLETED", "claude", {"review_status": "approved",
                                                                "evidence_refs": ["qa:1"]})
        with self.assertRaises(MissingEvidence):
            self.store.transition("T1", "COMPLETED", "pickle2", {"review_status": "changes_requested",
                                                                 "evidence_refs": ["qa:1"]})
        done = self.store.transition("T1", "COMPLETED", "pickle2", {"review_status": "approved",
                                                                    "evidence_refs": ["office:#999"]})
        self.assertEqual(done["status"], "COMPLETED")
        self.assertEqual(done["evidence_status"], "verified")
        with self.assertRaises(InvalidTransition):
            self.store.transition("T1", "RUNNING", "claude", {"executing_role": "claude.fe"})
        self.assertEqual([h["to_status"] for h in self.store.history("T1")],
                         ["QUEUED", "ACKNOWLEDGED", "RUNNING", "REVIEW", "COMPLETED"])

    def test_approval_completion_is_owner_only(self):
        self.run_to_running()
        self.store.transition("T1", "REVIEW", "claude", {"artifact_refs": ["pr:1"], "reviewer": "pickle2"},
                              fencing_token=1)
        self.store.transition("T1", "APPROVAL", "pickle2")
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "COMPLETED", "pickle2", {"review_status": "approved",
                                                                 "evidence_refs": ["x"]})
        self.store.transition("T1", "COMPLETED", "jihun", {"review_status": "approved", "evidence_refs": ["x"]})

    def test_version_conflict(self):
        t = self.store.create(task(), "jihun")
        self.store.transition("T1", "ACKNOWLEDGED", "claude", expected_version=t["version"])
        with self.assertRaises(VersionConflict):
            self.store.transition("T1", "RUNNING", "claude", {"executing_role": "claude.fe"},
                                  expected_version=t["version"])

    def test_policy_change_blocks_new_transitions(self):
        self.store.create(task(), "jihun")
        newer = V6TaskStore(self.conn, ROLES, "1.1")
        with self.assertRaises(PolicyMismatch):
            newer.transition("T1", "ACKNOWLEDGED", "claude")
        self.assertEqual(self.store.get("T1")["status"], "QUEUED")

    # ── 인계(HANDOFF) ────────────────────────────────────
    def test_handoff_between_pickles_reassigns_and_requires_new_ack(self):
        self.store.create(task(assigned_account="pickle1", assigned_role="pickle1.infra"), "jihun")
        self.store.transition("T1", "ACKNOWLEDGED", "pickle1")
        self.store.transition("T1", "RUNNING", "pickle1", {"executing_role": "pickle1.infra"})
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "HANDOFF", "gemini", {"waiting_for": "pickle2", "wait_reason": "quota"},
                                  fencing_token=1)
        self.store.transition("T1", "HANDOFF", "pickle1", {"waiting_for": "pickle2", "wait_reason": "quota"},
                              fencing_token=1)
        with self.assertRaises(InvalidTask):
            self.store.transition("T1", "ACKNOWLEDGED", "pickle2",
                                  {"assigned_account": "pickle2", "assigned_role": "pickle1.infra"})
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "ACKNOWLEDGED", "pickle1",
                                  {"assigned_account": "pickle2", "assigned_role": "pickle2.qa"})
        t = self.store.transition("T1", "ACKNOWLEDGED", "pickle2",
                                  {"assigned_account": "pickle2", "assigned_role": "pickle2.qa"})
        self.assertEqual((t["assigned_account"], t["executing_account"]), ("pickle2", "pickle2"))
        r = self.store.transition("T1", "RUNNING", "pickle2", {"executing_role": "pickle2.qa"})
        self.assertEqual(r["fencing_token"], 2, "이전 수행자의 토큰 1은 무효")
        with self.assertRaises(StaleFencingToken):
            self.store.transition("T1", "FAILED", "pickle1", {"error_code": "late_worker"}, fencing_token=1)

    def test_reassignment_only_through_handoff(self):
        self.store.create(task(), "jihun")
        with self.assertRaises(Forbidden):
            self.store.transition("T1", "ACKNOWLEDGED", "gpt", {"assigned_account": "gpt",
                                                                "assigned_role": "gpt.ux"})

    # ── 레거시 호환 ──────────────────────────────────────
    def test_legacy_import_never_promotes_doing_and_keeps_display(self):
        doing = self.store.import_legacy({"id": 42, "title": "x", "assignee": "claude", "status": "doing"},
                                         "claude.fe", "migrator", PROFILE_VERSION)
        self.assertEqual(doing["status"], "QUEUED")
        self.assertEqual(doing["evidence_status"], "legacy_unverified")
        self.assertEqual(self.store.legacy_projection(doing), "doing")
        done = self.store.import_legacy({"id": 43, "status": "done"}, "gpt.plan", "migrator", PROFILE_VERSION)
        self.assertEqual(done["status"], "COMPLETED")
        self.assertEqual(done["evidence_status"], "legacy_unverified")
        self.assertEqual(self.store.legacy_projection(done), "done")
        again = self.store.import_legacy({"id": 42, "status": "doing"}, "claude.fe", "migrator", PROFILE_VERSION)
        self.assertEqual(again["task_id"], doing["task_id"], "같은 레거시 업무 재수입은 멱등")
        with self.assertRaises(InvalidTask):
            self.store.import_legacy({"id": 44, "status": "보류"}, "claude.fe", "migrator", PROFILE_VERSION)

    def test_v6_projection_only_completed_is_done(self):
        t = self.run_to_running()
        self.assertEqual(self.store.legacy_projection(t), "doing")
        c = self.store.transition("T1", "CANCELLED", "jihun", fencing_token=1)
        self.assertEqual(self.store.legacy_projection(c), "todo")

    def test_every_transition_is_audited(self):
        self.store.create(task(), "jihun")
        self.store.transition("T1", "WAITING", "claude", {"waiting_for": "gpt", "wait_reason": "spec"})
        rows = self.conn.execute("SELECT type FROM v3_events WHERE aggregate_id='T1' ORDER BY seq").fetchall()
        self.assertEqual([r[0] for r in rows], ["v6.task.queued", "v6.task.waiting"])


if __name__ == "__main__":
    unittest.main()
