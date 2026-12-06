"""V6.33 scoped context handoff for an existing authoritative task store.

No Notion calls, model calls, task writes, arbitrary filesystem access, or
execution permission. The resolver must authenticate upstream, use one read
snapshot, and return only current owner-approved task/policy/reference pins.
"""
from dataclasses import dataclass
from hashlib import sha256
import json
from .delegation_policy import Identity, ACCOUNTS, ROLE, PROJECT, PENDING
from .delivery_receipts import KEY, TID, MAX_INT, _read_snapshot
from .ops_efficiency import HEX, IDENT, select_context

VISIBLE_STATES=PENDING|frozenset(("ACKNOWLEDGED","RUNNING","REVIEW"))
SAFE_CLASSES=frozenset(("public","synthetic"))
MAX_BODY=24000
MAX_REF=6

@dataclass(frozen=True)
class Reference:
    ref_id:str
    project:str
    revision:int
    digest:str
    data_class:str
    approved:bool=False

@dataclass(frozen=True)
class TaskContext:
    task_id:str
    source_key:str
    version:int
    account:str
    role:str
    project:str
    status:str
    data_class:str
    policy_revision:int
    topics:tuple
    references:tuple
    visible:bool=False

@dataclass(frozen=True)
class Policy:
    revision:int
    documents:dict
    hashes:dict
    approved:bool=False

@dataclass(frozen=True)
class Material:
    reference:Reference
    body:bytes
    current:bool=False

def _match(pattern,v):return type(v) is str and bool(pattern.fullmatch(v))
def _pos(v):return type(v) is int and 1<=v<=MAX_INT
def _identity(i):
    return (isinstance(i,Identity) and i.credential=="role_key"
            and i.role=="agent" and i.actor in ACCOUNTS)

def _valid_task(t,i,task_id,version):
    return (isinstance(t,TaskContext) and t.task_id==task_id and t.version==version
            and _pos(t.version) and _match(KEY,t.source_key)
            and t.account==i.actor and _match(ROLE,t.role)
            and _match(PROJECT,t.project) and t.status in VISIBLE_STATES
            and t.data_class in SAFE_CLASSES and t.visible is True
            and _pos(t.policy_revision) and type(t.topics) is tuple
            and type(t.references) is tuple and len(t.references)<=MAX_REF)

def _frame(label,body):
    return ("%s:%d\n"%(label,len(body))).encode()+body+b"\n"

class ContextHandoff:
    def __init__(self,conn,resolve_task,resolve_policy,resolve_material):
        # All resolvers must share the same transaction and have no side effects.
        self.conn=conn
        self.resolve_task=resolve_task
        self.resolve_policy=resolve_policy
        self.resolve_material=resolve_material

    def read(self,identity,task_id,version,known_digest=None):
        if not _identity(identity):return 403,{"error":"role_key_required"}
        if (not _match(TID,task_id) or not _pos(version)
                or (known_digest is not None and not _match(HEX,known_digest))):
            return 422,{"error":"invalid_request"}
        with _read_snapshot(self.conn):
            task=self.resolve_task(task_id,identity.actor)
            if not _valid_task(task,identity,task_id,version):
                return 404,{"error":"context_not_current"}
            policy=self.resolve_policy(task)
            if (not isinstance(policy,Policy) or policy.approved is not True
                    or not _pos(policy.revision) or policy.revision!=task.policy_revision
                    or type(policy.documents) is not dict or type(policy.hashes) is not dict):
                return 409,{"error":"policy_not_current"}
            try:
                bundle=select_context(account=task.account,topic_ids=task.topics,
                    documents=policy.documents,approved_hashes=policy.hashes)
                chunks=[_frame("approved_policy",bundle.body)]
                refs=[]
                seen=set()
                for pin in task.references:
                    if (not isinstance(pin,Reference) or not _match(IDENT,pin.ref_id)
                            or pin.ref_id in seen or pin.project!=task.project
                            or not _pos(pin.revision) or not _match(HEX,pin.digest)
                            or pin.data_class not in SAFE_CLASSES or pin.approved is not True):
                        raise ValueError("reference scope")
                    seen.add(pin.ref_id)
                    material=self.resolve_material(task,pin)
                    if (not isinstance(material,Material) or material.current is not True
                            or material.reference!=pin or type(material.body) is not bytes
                            or not material.body or len(material.body)>MAX_BODY
                            or sha256(material.body).hexdigest()!=pin.digest):
                        raise ValueError("reference not current")
                    material.body.decode("utf-8",errors="strict")
                    chunks.append(_frame("reference:"+pin.ref_id,material.body))
                    refs.append({"id":pin.ref_id,"revision":pin.revision,"sha256":pin.digest})
                body=b"".join(chunks)
                if len(body)>MAX_BODY:raise ValueError("context too large")
            except (ValueError,TypeError,UnicodeError):
                return 409,{"error":"approved_context_unavailable"}
            binding={"task_id":task.task_id,"source_key":task.source_key,"version":task.version,
                "account":task.account,"role":task.role,"project":task.project,
                "policy_revision":policy.revision,"policy_sha256":bundle.digest,"references":refs}
            digest=sha256(_frame("binding",json.dumps(binding,sort_keys=True,separators=(",",":")).encode())+body).hexdigest()
            out={"state":"unchanged" if known_digest==digest else "context_ready",
                "binding":binding,"sha256":digest,"bytes":len(body),"execution_allowed":False}
            # Even unchanged rechecks all ACL, scope, policy, material and hash.
            if known_digest!=digest:out["body"]=body.decode("utf-8")
            return 200,out

def handle(service,*,identity,method,path,query,now_enabled=False):
    """Transport-neutral read-only endpoint; mount only behind role-key auth."""
    if now_enabled is not True:return 404,{"error":"context_disabled"}
    if not _identity(identity):return 403,{"error":"role_key_required"}
    if path!="/api/v6/context-handoff":return 404,{"error":"not_found"}
    if method!="GET":return 405,{"error":"method_not_allowed"}
    if type(query) is not dict or not {"task_id","version"}<=set(query)<= {"task_id","version","known_digest"}:
        return 422,{"error":"invalid_query"}
    v=query["version"]
    if type(v) is not str or not v.isascii() or not v.isdigit() or len(v)>19 or v.startswith("0"):
        return 422,{"error":"invalid_version"}
    return service.read(identity,query["task_id"],int(v),query.get("known_digest"))
