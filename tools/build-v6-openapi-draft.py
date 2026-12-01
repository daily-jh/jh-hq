#!/usr/bin/env python3
"""V6 S1-4: docs/v6/contract-v6.json 에서 /api/v6/tasks OpenAPI 초안을 생성한다.

생성물: docs/v6/openapi-v6-tasks.draft.json (직접 수정 금지, 이 스크립트로 다시 만든다)
기존 openapi.json 은 건드리지 않는다. 서버 노출은 G5 + 피클1 배포 승인 이후.
Run: python3 tools/build-v6-openapi-draft.py   (검사만: --check)
"""
import json
import sys
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
contract = json.loads((ROOT / "docs/v6/contract-v6.json").read_text(encoding="utf-8"))
OUT = ROOT / "docs/v6/openapi-v6-tasks.draft.json"

STATES = contract["states"]["main"] + contract["states"]["exception"]
F = contract["task_fields"]

# server/v3/v6_tasks.py 예외 code → HTTP 상태
ERRORS = OrderedDict([
    ("invalid_task", 422),
    ("missing_evidence", 422),
    ("invalid_transition", 409),
    ("version_conflict", 409),
    ("idempotency_conflict", 409),
    ("stale_fencing_token", 409),
    ("policy_mismatch", 409),
    ("forbidden", 403),
    ("task_not_found", 404),
])

LIST = {"dependency_ids", "data_scope", "artifact_refs", "evidence_refs"}
INT = {"fencing_token"}
ENUMS = {"status": STATES, "cost_status": F["cost_status"], "review_status": F["review_status"],
         "evidence_status": F["evidence_status"], "legacy_status": contract["legacy"]["statuses"]}


def prop(name):
    if name in LIST:
        return {"type": "array", "items": {"type": "string"}}
    if name in INT:
        return {"type": "integer", "minimum": 0}
    p = {"type": ["string", "null"]} if name not in F["required"] else {"type": "string"}
    if name in ENUMS:
        p["enum"] = list(ENUMS[name]) + ([None] if name not in F["required"] else [])
    if name.endswith("_at") or name == "lease_until":
        p["format"] = "date-time"
    return p


fields = F["required"] + F["optional"]
task_schema = {"type": "object", "required": F["required"] + ["version", "fencing_token"],
               "properties": OrderedDict((f, prop(f)) for f in fields)}
task_schema["properties"]["version"] = {"type": "integer", "minimum": 1, "description": "낙관적 동시성 버전"}

create_fields = ["task_id", "parent_task_id", "requester", "assigned_account", "assigned_role", "policy_version",
                 "role_profile_version", "status", "priority", "dependency_ids", "waiting_for", "wait_reason",
                 "data_scope", "idempotency_key"]
create_schema = {"type": "object", "additionalProperties": False,
                 "required": [f for f in F["required"] if f != "created_at" and f != "status"],
                 "properties": OrderedDict((f, prop(f)) for f in create_fields)}
create_schema["properties"]["status"] = {"type": "string", "enum": ["QUEUED", "WAITING", "WAITING_FOR_EXECUTION"],
                                         "default": "QUEUED"}

transition_fields = ["executing_account", "executing_role", "waiting_for", "wait_reason", "review_status",
                     "reviewer", "cost_status", "error_code", "artifact_refs", "evidence_refs", "assigned_account",
                     "assigned_role", "priority"]
transition_schema = {
    "type": "object", "additionalProperties": False, "required": ["to_status"],
    "properties": OrderedDict([
        ("to_status", {"type": "string", "enum": STATES}),
        ("expected_version", {"type": "integer", "minimum": 1}),
        ("fencing_token", {"type": "integer", "minimum": 0,
                           "description": "RUNNING 에서 나가는 전이에 필수. 현재 토큰과 다르면 409 stale_fencing_token"}),
        ("fields", {"type": "object", "additionalProperties": False,
                    "properties": OrderedDict((f, prop(f)) for f in transition_fields)}),
    ]),
}
error_schema = {"type": "object", "required": ["error", "message"], "properties": OrderedDict([
    ("error", {"type": "string", "enum": list(ERRORS)}),
    ("message", {"type": "string"}),
    ("detail", {"type": "object"}),
])}


def err(*codes):
    out = OrderedDict()
    for c in codes:
        st = str(ERRORS[c])
        out.setdefault(st, {"description": "", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/V6Error"}}}})
        out[st]["description"] = (out[st]["description"] + " " + c).strip()
    out["401"] = {"description": "x-api-key 없음/무효"}
    return out


def ok(schema_ref, desc):
    return {"description": desc, "content": {"application/json": {"schema": {"$ref": schema_ref}}}}


doc = OrderedDict([
    ("openapi", "3.1.0"),
    ("info", {"title": "JH-HQ V6 업무 API (초안)", "version": contract["contract_version"],
              "x-status": "draft",
              "description": "정책 JHQ-OPS-V6 v%s (%s) 기반 V6 업무 API 계약 초안. **서버에 노출되지 않음**. "
                             "기존 openapi.json(/api/state·tasks 등)은 그대로 유지되며, 레거시 todo/doing/done 투영은 "
                             "docs/v6/contract-v6.json legacy 규칙을 따른다. 실제 노출은 G5 및 pickle1.deploy 승인 후."
                             % (contract["policy"]["version"], contract["policy"]["commit"][:7])}),
    ("x-policy", contract["policy"]),
    ("x-error-status", ERRORS),
    ("security", [{"ApiKeyAuth": []}]),
    ("paths", OrderedDict([
        ("/api/v6/tasks", {
            "post": {"operationId": "v6CreateTask", "summary": "업무 생성(QUEUED/WAITING*). Idempotency-Key 지원",
                     "parameters": [{"name": "Idempotency-Key", "in": "header", "required": False,
                                     "schema": {"type": "string", "maxLength": 200}}],
                     "requestBody": {"required": True, "content": {"application/json": {
                         "schema": {"$ref": "#/components/schemas/V6TaskCreate"}}}},
                     "responses": OrderedDict([("201", ok("#/components/schemas/V6Task", "생성됨")),
                                               ("200", ok("#/components/schemas/V6Task", "같은 키·같은 내용 재전송: 기존 업무"))]
                                              + list(err("invalid_task", "missing_evidence", "policy_mismatch",
                                                         "idempotency_conflict", "invalid_transition", "task_not_found").items()))},
            "get": {"operationId": "v6ListTasks", "summary": "업무 목록(호출자 ACL 기준으로 걸러짐)",
                    "parameters": [{"name": "status", "in": "query", "schema": {"type": "string", "enum": STATES}},
                                   {"name": "assigned_account", "in": "query", "schema": {"type": "string"}},
                                   {"name": "parent_task_id", "in": "query", "schema": {"type": "string"}}],
                    "responses": {"200": {"description": "목록", "content": {"application/json": {"schema": {
                        "type": "object", "properties": {"tasks": {"type": "array", "items": {
                            "$ref": "#/components/schemas/V6Task"}}}}}}}, "401": {"description": "x-api-key 없음/무효"}}},
        }),
        ("/api/v6/tasks/{task_id}", {
            "parameters": [{"name": "task_id", "in": "path", "required": True, "schema": {"type": "string"}}],
            "get": {"operationId": "v6GetTask", "responses": OrderedDict(
                [("200", ok("#/components/schemas/V6Task", "업무"))] + list(err("task_not_found", "forbidden").items()))},
        }),
        ("/api/v6/tasks/{task_id}/transitions", {
            "parameters": [{"name": "task_id", "in": "path", "required": True, "schema": {"type": "string"}}],
            "post": {"operationId": "v6TransitionTask",
                     "summary": "상태 전이. 행위자는 x-api-key 로 인증된 계정(본문으로 위조 불가)",
                     "requestBody": {"required": True, "content": {"application/json": {
                         "schema": {"$ref": "#/components/schemas/V6Transition"}}}},
                     "responses": OrderedDict([("200", ok("#/components/schemas/V6Task", "전이 후 업무"))]
                                              + list(err(*ERRORS.keys()).items()))},
            "get": {"operationId": "v6TaskHistory", "summary": "전이 감사 기록",
                    "responses": {"200": {"description": "기록", "content": {"application/json": {"schema": {
                        "type": "object", "properties": {"transitions": {"type": "array", "items": {"type": "object"}}}}}}},
                        "404": {"description": "task_not_found"}}},
        }),
    ])),
    ("components", {
        "securitySchemes": {"ApiKeyAuth": {"type": "apiKey", "in": "header", "name": "x-api-key"}},
        "schemas": OrderedDict([("V6Task", task_schema), ("V6TaskCreate", create_schema),
                                ("V6Transition", transition_schema), ("V6Error", error_schema)]),
    }),
])

text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
if "--check" in sys.argv:
    same = OUT.exists() and OUT.read_text(encoding="utf-8") == text
    print("up to date" if same else "stale: run python3 tools/build-v6-openapi-draft.py")
    sys.exit(0 if same else 1)
OUT.write_text(text, encoding="utf-8")
print("wrote", OUT.relative_to(ROOT))
