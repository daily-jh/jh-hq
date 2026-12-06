"""Validated transport-neutral pull endpoint. Mount behind role-key auth.

No external AI invocation, no task content, no owner or cross-agent inbox.
The live server must enforce unique credentials and supply its own clock.
"""
from .delegation_policy import Identity, ACCOUNTS

def handle(delivery,*,identity,method,path,query=None,body=None,now,enabled=False):
    if enabled is not True:return 404,{"error":"delivery_disabled"}
    if (not isinstance(identity,Identity) or identity.credential!="role_key"
            or identity.role!="agent" or identity.actor not in ACCOUNTS):
        return 403,{"error":"role_key_required"}
    if query is None:query={}
    if type(query) is not dict:return 422,{"error":"invalid_query"}
    try:
        if path=="/api/v6/inbox":
            if method!="GET":return 405,{"error":"method_not_allowed"}
            if set(query)-{"limit","after"} or body is not None:
                return 422,{"error":"invalid_fields"}
            def number(key,default):
                if key not in query:return default
                v=query[key]
                if type(v) is not str or not v.isascii() or not v.isdigit() or len(v)>19:
                    raise ValueError("invalid pagination")
                return int(v)
            return 200,delivery.inbox(identity,number("limit",30),number("after",0))
        if path=="/api/v6/inbox/seen":
            if method!="POST":return 405,{"error":"method_not_allowed"}
            if query or type(body) is not dict or set(body)!={"seq","version"}:
                return 422,{"error":"invalid_fields"}
            result=delivery.seen(identity,body["seq"],body["version"],now)
            return (200 if result["state"]=="delivery_seen" else 409),result
        return 404,{"error":"not_found"}
    except ValueError:return 422,{"error":"invalid_fields"}
    except PermissionError:return 403,{"error":"forbidden"}
