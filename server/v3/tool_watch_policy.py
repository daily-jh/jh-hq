"""V6.27 tool selection and watchtower policy; no installer or execution.

Only trusted server facts may populate these records. No prompt text, network,
filesystem, shell, model calls or notification sends. Decisions are hints;
execution and alert deduplication require authoritative transactional gates.
"""
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
import re

TOOLS={
 "kordoc.read": ("kordoc",frozenset(("gpt","claude","notion")),frozenset(("public","synthetic","internal_deidentified")),"local_offline"),
 "kordoc.compare": ("kordoc",frozenset(("gpt","claude","pickle2")),frozenset(("public","synthetic","internal_deidentified")),"local_offline"),
 "kordoc.form_draft": ("kordoc",frozenset(("gpt","claude","notion")),frozenset(("public","synthetic","internal_deidentified")),"local_offline"),
 "law.lookup": ("korean-law-mcp",frozenset(("gpt","gemini","claude")),frozenset(("public",)),"public_lookup"),
 "law.citation_check": ("korean-law-mcp",frozenset(("gpt","gemini","pickle2")),frozenset(("public",)),"public_lookup"),
 "kskill.railway_timetable": ("k-skill",frozenset(("pickle2","gemini","gpt")),frozenset(("public",)),"public_lookup"),
 "kskill.transit_route": ("k-skill",frozenset(("pickle2","gemini","gpt")),frozenset(("public",)),"public_lookup"),
 "kskill.spell_check": ("k-skill",frozenset(("gpt","claude","notion","pickle2")),frozenset(("public","synthetic")),"public_lookup"),
}
HEX=re.compile(r"[0-9a-f]{64}\Z")
ID=re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}\Z")
ACCOUNTS=frozenset(("pickle1","pickle2","gpt","claude","gemini","notion"))
@dataclass(frozen=True)
class ToolFacts:
 account:str
 operation:str
 data_class:str
 approved_digest:str=""
 installed_digest:str=""
 source_verified:bool=False
 task_scope_verified:bool=False
 owner_approved:bool=False
 runtime_verified:bool=False
 quota_allowed:bool=False
 network_policy_verified:bool=False
 offline_verified:bool=False
 isolated_workspace:bool=False
 kill_switch:bool=True

def tool_decision(f):
 if not isinstance(f,ToolFacts) or not isinstance(f.operation,str) or f.operation not in TOOLS:return "DENY_UNKNOWN_TOOL"
 provider,accounts,classes,mode=TOOLS[f.operation]
 if f.account not in accounts or f.data_class not in classes:return "DENY_SCOPE"
 if f.kill_switch is not False or any(x is not True for x in (f.source_verified,f.task_scope_verified,f.owner_approved,f.runtime_verified,f.quota_allowed,f.network_policy_verified)):return "WAIT_APPROVAL_OR_RUNTIME"
 if not isinstance(f.approved_digest,str) or not HEX.fullmatch(f.approved_digest) or f.installed_digest!=f.approved_digest:return "WAIT_PINNED_RELEASE"
 if mode=="local_offline" and (f.offline_verified is not True or f.isolated_workspace is not True):return "WAIT_OFFLINE_SANDBOX"
 return "ELIGIBLE_RECHECK" # Never authorization, execution or legal conclusion.

@dataclass(frozen=True)
class Watch:
 account:str
 task_id:str
 version:int
 state:str
 observed_at:datetime
 heartbeat_at:datetime|None=None
 evidence_verified:bool=False
 lease_expired:bool=False
 open_intent:bool=True

def _aware(d):return isinstance(d,datetime) and d.utcoffset() is not None
def watch_decision(w,now,*,stale_seconds=900):
 """Only verified facts; no inference that missing data means a failure.
 Same task/version/reason yields a stable notification key across polls.
 A lost execution response always requires reconciliation, never rerun.
 """
 if (not isinstance(w,Watch) or w.account not in ACCOUNTS or not isinstance(w.task_id,str) or not ID.fullmatch(w.task_id)
     or type(w.version) is not int or w.version<1 or not _aware(now) or not _aware(w.observed_at)
     or type(stale_seconds) is not int or not 60<=stale_seconds<=86400):
  return {"action":"UNKNOWN","alert_key":None,"rerun":False}
 reason=None
 if w.evidence_verified is not True or w.observed_at>now or (now-w.observed_at).total_seconds()>stale_seconds:
  reason="OBSERVATION_UNKNOWN"
 elif w.state in ("UNKNOWN","TIMED_OUT") or w.lease_expired is True:
  reason="RECONCILE" if w.open_intent is not False else "REVIEW_REQUIRED"
 elif w.state=="RUNNING":
  if not _aware(w.heartbeat_at) or w.heartbeat_at>now or (now-w.heartbeat_at).total_seconds()>stale_seconds:
   reason="HEARTBEAT_REVIEW"
 elif w.state in ("FAILED","BLOCKED"):reason="REVIEW_REQUIRED"
 elif w.state not in ("QUEUED","WAITING","WAITING_FOR_EXECUTION","ACKNOWLEDGED","REVIEW","APPROVAL","COMPLETED","CANCELLED","HANDOFF"):
  reason="OBSERVATION_UNKNOWN"
 if reason is None:return {"action":"NO_ALERT","alert_key":None,"rerun":False}
 key=sha256(f"{w.account}|{w.task_id}|{w.version}|{reason}".encode()).hexdigest()
 return {"action":reason,"alert_key":"watch:"+key,"rerun":False}
