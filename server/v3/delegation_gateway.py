"""Server integration boundary for task metadata writes, not AI execution.

Implement Backend against the EXISTING task/message DB. No parallel ledger.
All backend methods, including resolution and audit, must use the same atomic
transaction. The route must authenticate first and pass an Identity derived
from the key; caller-provided actor/project/classification/grant are forbidden.
"""
from .delegation_policy import plan, Identity, ID, ITEM, ROLE

def apply(backend, *, identity, request, now, enabled=False, delivery=None):
    if enabled is not True:
        return 404, {"error":"delegation_disabled"}
    if not isinstance(identity, Identity) or identity.credential != "role_key":
        return 403, {"error":"role_key_required"}
    if delivery is not None and (getattr(backend, "conn", None) is not delivery.conn):
        raise RuntimeError("delivery must use the task connection")
    if type(request) is not dict:
        return 422, {"error":"invalid_fields"}
    op = request.get("operation")
    fields = {"operation","message_id","work_item","role"}
    if op == "reassign":
        fields.add("expected_version")
    elif op != "create":
        return 422, {"error":"invalid_operation"}
    if set(request) != fields:
        return 422, {"error":"invalid_fields"}
    for field, pattern in (("message_id",ID),("work_item",ITEM),("role",ROLE)):
        if type(request[field]) is not str or not pattern.fullmatch(request[field]):
            return 422, {"error":"invalid_fields"}
    if op == "reassign" and (type(request["expected_version"]) is not int
                              or request["expected_version"] < 1):
        return 422, {"error":"invalid_version"}
    with backend.transaction():
        source = backend.resolve_source(request["message_id"],request["work_item"])
        target = backend.resolve_target(request["role"])
        # Don't rely on client-provided project, actor, readiness, or approval.
        grant = backend.resolve_grant(identity.actor) if identity else None
        if (source is not None and (source.message_id != request["message_id"]
                or source.work_item != request["work_item"])) or (target is not None
                and target.role != request["role"]):
            return 403, {"error":"resolver_mismatch"}
        d = plan(identity=identity,source=source,grant=grant,target=target,
                 roles=backend.roles(),now=now,enabled=True)
        if not d.allowed:
            return 403, {"error":d.reason}
        prior = backend.find_task(d.source_key)
        if op == "reassign":
            if prior is None:
                return 404, {"error":"task_not_found"}
            d=plan(identity=identity,source=source,grant=grant,target=target,
                   roles=backend.roles(),now=now,enabled=True,operation=op,
                   existing=prior,expected_version=request["expected_version"])
            if not d.allowed:
                return 409, {"error":d.reason}
            # CAS must check absence of ALL execution intent and version again.
            changed=backend.reassign(d,source,target,identity.actor,prior.version)
            if changed is not True:
                return 409, {"error":"version_or_intent_conflict"}
            backend.audit("delegation.reassigned",identity.actor,d.source_key,target.role)
            if delivery is not None:
                delivery.enqueue(d.source_key,target.account,d.delivery,now)
            return 200, {"task_id":backend.stored_task_id(d.source_key),"state":d.delivery,
                         "execution_allowed":False}
        if prior is not None:
            # Replay only for exactly the same original task assignment. Do not
            # let a second create overwrite the target or revive a past task.
            if not backend.matches_original_assignment(d.source_key,source,target):
                return 409, {"error":"canonical_source_conflict"}
            return 200, {"task_id":backend.stored_task_id(d.source_key),"state":"existing_task",
                         "execution_allowed":False}
        backend.insert(d,source,target,identity.actor)
        backend.audit("delegation.created",identity.actor,d.source_key,target.role)
        if delivery is not None:
            delivery.enqueue(d.source_key,target.account,d.delivery,now)
        return 201, {"task_id":backend.stored_task_id(d.source_key),"state":d.delivery,
                     "execution_allowed":False}
