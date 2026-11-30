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

def invoke(service, actor, method, body=None, sid=None, query=None):
    class Fake:
        def require_auth(self): return actor
        def is_owner(self, a): return a == "jihun"
        def read_json(self): return body or {}, ""
        def error(self, code, msg, **extra): return code, {"error": msg, **extra}
        def send_json(self, code, data): return code, data
    return service.Handler.meeting_sessions(Fake(), method, sid, query=query)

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

def test_archive_pagination_and_full_record_acl(service):
    for i in range(32):
        body = {"title": "archive %d" % i, "invited": ["gpt"], "request_id": "archive-%03d" % i}
        assert invoke(service, "jihun", "POST", body)[0] == 201
    first = invoke(service, "gpt", "GET")[1]
    assert len(first["sessions"]) == 30 and first["total"] == 32 and first["next_offset"] == 30
    second = invoke(service, "gpt", "GET", query={"offset": ["30"], "limit": ["30"]})[1]
    assert len(second["sessions"]) == 2 and second["next_offset"] is None
    assert not ({r["id"] for r in first["sessions"]} & {r["id"] for r in second["sessions"]})
    sid = second["sessions"][-1]["id"]
    assert invoke(service, "claude", "GET", sid=sid)[0] == 404
    assert invoke(service, service.LEGACY_ACTOR, "GET", sid=sid)[0] == 403
    assert invoke(service, "gpt", "GET", query={"offset": ["-1"]})[0] == 400
    assert invoke(service, "gpt", "GET", query={"limit": ["51"]})[0] == 400
    assert invoke(service, "gpt", "POST", {"action": "join", "version": 1}, sid)[0] == 200
    for version in range(2, 55):
        assert invoke(service, "gpt", "POST", {"action": "speak", "version": version, "text": "event"}, sid)[0] == 200
    listed = invoke(service, "gpt", "GET", query={"offset": ["30"]})[1]["sessions"][-1]
    assert listed["event_count"] == 54 and len(listed["events"]) == 50
    detail = invoke(service, "gpt", "GET", sid=sid)[1]["session"]
    assert len(detail["events"]) == 54 and detail["events"][0]["action"] == "join"
