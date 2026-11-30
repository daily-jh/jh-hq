"""V4.12 independent meeting contract tests (temporary store, no live service)."""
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
    spec = importlib.util.spec_from_file_location("meeting_test_service", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def invoke(service, actor, method, body=None, sid=None):
    class Fake:
        def require_auth(self): return actor
        def is_owner(self, a): return a == "jihun"
        def read_json(self): return body or {}, ""
        def error(self, code, msg, **extra): return code, {"error": msg, **extra}
        def send_json(self, code, data): return code, data
    return service.Handler.meeting_sessions(Fake(), method, sid)

def test_meeting_acl_lifecycle_and_persistence(service):
    create = {"title": "QA", "invited": ["gpt"], "request_id": "test-meeting-001"}
    assert invoke(service, "gpt", "POST", create)[0] == 403
    assert invoke(service, service.LEGACY_ACTOR, "GET")[0] == 403
    assert invoke(service, "jihun", "POST", {**create, "actor": "gpt"})[0] == 403
    assert invoke(service, "jihun", "POST", {**create, "invited": ["fake"]})[0] == 422
    code, payload = invoke(service, "jihun", "POST", create)
    assert code == 201
    sid = payload["session"]["id"]
    assert invoke(service, "jihun", "POST", create)[0] == 200
    assert invoke(service, "jihun", "POST", {**create, "title": "changed"})[0] == 409
    assert invoke(service, "claude", "GET")[1]["sessions"] == []
    assert invoke(service, "claude", "POST", {"action": "join", "version": 1}, sid)[0] == 404
    assert invoke(service, "gpt", "POST", {"action": "speak", "version": 1, "text": "before join"}, sid)[0] == 409
    assert invoke(service, "gpt", "POST", {"action": "join", "version": 1}, sid)[0] == 200
    assert invoke(service, "gpt", "POST", {"action": "join", "version": 1}, sid)[0] == 409
    assert invoke(service, "gpt", "POST", {"action": "join", "version": 2}, sid)[1]["idempotent"]
    assert invoke(service, "gpt", "POST", {"action": "close", "version": 2}, sid)[0] == 403
    assert invoke(service, "gpt", "POST", {"action": "speak", "version": 2, "text": "QA done"}, sid)[0] == 200
    assert invoke(service, "gpt", "POST", {"action": "leave", "version": 3}, sid)[0] == 200
    assert invoke(service, "gpt", "POST", {"action": "leave", "version": 4}, sid)[0] == 409
    assert invoke(service, "jihun", "POST", {"action": "close", "version": 4, "text": "accepted"}, sid)[0] == 200
    assert invoke(service, "gpt", "POST", {"action": "join", "version": 5}, sid)[0] == 409
    saved = service.Store(service.DATA_FILE).data["meeting_sessions"][0]
    assert saved["result"] == "accepted" and saved["closed_at"]
    assert [e["action"] for e in saved["events"]] == ["join", "speak", "leave", "close"]
    assert not saved["people"]["gpt"]["joined"]

def test_save_failure_rolls_back_meeting(service, monkeypatch):
    payload = {"title": "Rollback", "invited": ["gpt"], "request_id": "test-meeting-002"}
    sid = invoke(service, "jihun", "POST", payload)[1]["session"]["id"]
    def broken(): raise OSError("test write failure")
    monkeypatch.setattr(service.STORE, "save", broken)
    with pytest.raises(OSError):
        invoke(service, "gpt", "POST", {"action": "join", "version": 1}, sid)
    row = service.STORE.data["meeting_sessions"][0]
    assert row["version"] == 1 and row["people"] == {} and row["events"] == []
