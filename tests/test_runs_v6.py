"""AI 업무성과 실행기록(run) API — 임시 저장소, 실서비스 없음."""
import importlib.util
from pathlib import Path
import pytest


@pytest.fixture
def service(tmp_path, monkeypatch):
    monkeypatch.setenv("JHQ_DATA", str(tmp_path / "db.json"))
    monkeypatch.setenv("JHQ_STORAGE", str(tmp_path / "artifacts"))
    monkeypatch.setenv("JHQ_KEY_JIHUN", "unit-test-owner-key")
    monkeypatch.setenv("JHQ_KEY_GPT", "unit-test-gpt-key")
    monkeypatch.setenv("JHQ_KEY_CLAUDE", "unit-test-claude-key")
    path = Path(__file__).resolve().parents[1] / "server" / "jhq-upgrade-service.py"
    spec = importlib.util.spec_from_file_location("runs_test_service", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def call(service, actor, method, body=None, rid=None, query=None):
    class Fake:
        def require_auth(self): return actor
        def is_owner(self, a): return a == "jihun"
        def read_json(self): return body or {}, ""
        def error(self, code, msg, **extra): return code, {"error": msg, **extra}
        def send_json(self, code, data): return code, data
    return service.Handler.runs(Fake(), method, rid, query=query)


def test_run_lifecycle_idempotency_and_persistence(service):
    start = {"task_id": "47", "idem_key": "gpt-47-a", "title": "좌표 인계"}
    code, p = call(service, "gpt", "POST", start)
    assert code == 201 and p["run"]["status"] == "running" and p["run"]["agent"] == "gpt"
    rid = p["run"]["id"]
    assert call(service, "gpt", "POST", start)[1]["idempotent"]
    assert call(service, "gpt", "POST", {**start, "task_id": "48"})[0] == 409
    assert call(service, "gpt", "POST", {**start, "idem_key": "other"})[0] == 409  # 같은 업무 중복 실행
    assert call(service, "claude", "PATCH", {"version": 1, "status": "succeeded"}, rid)[0] == 403
    assert call(service, "gpt", "PATCH", {"version": 1, "status": "succeeded"}, rid)[0] == 422  # 근거 없음
    done = {"version": 1, "status": "succeeded", "evidence": [{"kind": "pr", "ref": "https://github.com/daily-jh/jh-hq/pull/132"}],
            "usage": {"input_tokens": 1200, "output_tokens": None, "cost": None, "currency": None}}
    code, p = call(service, "gpt", "PATCH", done, rid)
    assert code == 200 and p["run"]["finished_at"] and p["run"]["duration_ms"] is not None
    assert call(service, "gpt", "PATCH", done, rid)[1]["idempotent"]
    assert call(service, "gpt", "PATCH", {"version": 2, "status": "running"}, rid)[0] == 409  # 끝난 run
    saved = service.Store(service.DATA_FILE).data
    assert saved["runs"][0]["status"] == "succeeded"
    assert [e["type"] for e in saved["events"]] == ["run.started", "run.succeeded"]


def test_read_with_legacy_key_but_no_writes(service):
    call(service, "gpt", "POST", {"task_id": "1", "idem_key": "k1"})
    code, p = call(service, service.LEGACY_ACTOR, "GET", query={"task_id": ["1"]})
    assert code == 200 and p["total"] == 1
    assert call(service, service.LEGACY_ACTOR, "POST", {"task_id": "1", "idem_key": "k2"})[0] == 403
    assert call(service, "claude", "POST", {"task_id": "1", "idem_key": "k3", "agent": "gpt"})[0] == 403


def test_failure_needs_reason_and_masks_secrets(service):
    rid = call(service, "claude", "POST", {"task_id": "2", "idem_key": "c2"})[1]["run"]["id"]
    assert call(service, "claude", "PATCH", {"version": 1, "status": "failed"}, rid)[0] == 422
    code, p = call(service, "claude", "PATCH", {"version": 1, "status": "failed", "error": "401 api_key=abc123 rejected"}, rid)
    assert code == 200 and "abc123" not in p["run"]["error"]
    bad = {"version": 2, "evidence": [{"kind": "url", "ref": "https://x.test/?token=zzz"}]}
    assert call(service, "claude", "PATCH", bad, rid)[0] in (409, 422)


def test_delegation_and_retry_links(service):
    first = call(service, "gpt", "POST", {"task_id": "5", "idem_key": "g5"})[1]["run"]["id"]
    call(service, "gpt", "PATCH", {"version": 1, "status": "blocked", "checkpoint": "3/5 done"}, first)
    code, p = call(service, "claude", "POST", {"task_id": "5", "idem_key": "c5", "delegated_from": "gpt", "retry_of": first})
    assert code == 201 and p["run"]["delegated_from"] == "gpt" and p["run"]["retry_of"] == first
    assert call(service, "claude", "POST", {"task_id": "5", "idem_key": "c6", "delegated_from": "nobody"})[0] == 422


def test_save_failure_rolls_back(service, monkeypatch):
    def broken(): raise OSError("disk")
    monkeypatch.setattr(service.STORE, "save", broken)
    assert call(service, "gpt", "POST", {"task_id": "9", "idem_key": "g9"})[0] == 503
    assert service.STORE.data["runs"] == [] and service.STORE.data["events"] == []
