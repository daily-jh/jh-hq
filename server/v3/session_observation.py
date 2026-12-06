"""Read-only office telemetry projection, separate from task execution.

Host adapters must authenticate the collector, allocate immutable session IDs,
bind to authoritative account/task, and persist ordered events transactionally.
This pure reducer never grants execution, approves tools, or reads transcripts.
"""
from dataclasses import dataclass
import re

ACCOUNTS=frozenset(("pickle1","pickle2","gpt","claude","gemini","notion"))
PROVIDERS=frozenset(("claude_code","codex","other_verified"))
ID=re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}\Z")
KINDS={"SessionStart":"idle","UserPromptSubmit":"working","PreToolUse":"working",
       "PostToolUse":"working","PermissionRequest":"permission_wait","Stop":"idle",
       "SessionEnd":"ended","PreCompact":"working"}
NOTIFICATIONS={"permission_prompt":"permission_wait","worker_permission_prompt":"permission_wait",
               "agent_needs_input":"permission_wait","elicitation_dialog":"permission_wait"}
TTL=90
MAX_INT=2**63-1

@dataclass(frozen=True)
class Binding:
    session:str
    account:str
    provider:str
    generation:int
    verified:bool=False

@dataclass(frozen=True)
class Observation:
    binding:Binding
    seq:int
    state:str
    observed_at:int

def _int(n):return type(n) is int and 0<=n<=MAX_INT
def _binding(b):
    return (isinstance(b,Binding) and b.verified is True and isinstance(b.session,str)
            and ID.fullmatch(b.session) and b.account in ACCOUNTS
            and b.provider in PROVIDERS and _int(b.generation) and b.generation>0)

def normalize_claude(payload):
    """Return only an enumerated state. Never copy paths, prompt, command or ID."""
    if type(payload) is not dict:return None
    event=payload.get("hook_event_name")
    if not isinstance(event,str):return None
    if payload.get("agent_id") and event not in ("PermissionRequest","Notification"):return None
    if event=="Notification":
        kind=payload.get("notification_type")
        return NOTIFICATIONS.get(kind) if isinstance(kind,str) else None
    # A compact-resume does not mean the active turn ended.
    if event=="SessionStart" and payload.get("source")=="compact":return None
    return KINDS.get(event)

def accept(binding,prior,*,seq,state,now,authenticated=False):
    """Trusted ingestion boundary. Same generation, strictly increasing sequence.
    An ended session never reopens; a server-issued new generation is required.
    A generic heartbeat cannot be used to clear a permission wait.
    """
    if (authenticated is not True or not _binding(binding) or not _int(seq) or seq<1
            or not _int(now) or state not in ("idle","working","permission_wait","ended","heartbeat")):
        return None
    if prior is not None:
        if (not isinstance(prior,Observation) or prior.binding!=binding or seq<=prior.seq
                or now<prior.observed_at or prior.state=="ended"):return None
        if state=="heartbeat":state=prior.state
    elif state=="heartbeat":return None
    return Observation(binding,seq,state,now)

def snapshot(observations,*,now,visible_accounts,coverage_verified=False):
    """Counts are observed sessions, never evidence of task execution or approval.
    Only currently authorized bindings from a trusted registry may be supplied.
    A missing or expired session is unknown rather than idle/offline.
    """
    if not _int(now) or coverage_verified is not True:
        return {"status":"unknown","accounts":[],"execution_authority":False}
    accounts=set(visible_accounts)&ACCOUNTS
    grouped={}
    for o in observations:
        if not isinstance(o,Observation) or not _binding(o.binding) or o.binding.account not in accounts:continue
        if not _int(o.observed_at) or not _int(o.seq) or o.seq<1:continue
        key=o.binding.session
        # Ambiguous account/provider ownership is not a trustworthy observation.
        grouped.setdefault(key,[]).append(o)
    rows={a:{"account":a,"working":0,"permission_wait":0,"idle":0,"unknown":0,"ended":0} for a in accounts}
    for group in grouped.values():
        owners={(o.binding.account,o.binding.provider) for o in group}
        if len(owners)!=1:
            for a,_ in owners:rows[a]["unknown"]+=1
            continue
        gen=max(o.binding.generation for o in group)
        latest=[o for o in group if o.binding.generation==gen]
        seq=max(o.seq for o in latest)
        candidates=[o for o in latest if o.seq==seq]
        o=candidates[0]
        if any(x!=o for x in candidates):state="unknown"
        elif o.observed_at>now or now-o.observed_at>TTL:state="unknown"
        elif o.state not in ("working","permission_wait","idle","ended"):state="unknown"
        else:state=o.state
        rows[o.binding.account][state]+=1
    return {"status":"observed","observed_at":now,"accounts":[rows[a] for a in sorted(rows)],"execution_authority":False}
