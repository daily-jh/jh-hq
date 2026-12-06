"""V6.32 resource-aware assignment advice, never a task or execution grant.

Inputs must come from the authenticated task, policy, quota and budget registries.
Manual browser estimates are deliberately ineligible. No provider calls, writes,
reservation, model downgrade, or new assignment. Recheck all facts at claim.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta
import re
from .delegation_policy import plan as delegation_plan, Identity, Source, Target
from .agent_schedules import Profile, ScheduledTask, task_due
from .ops_efficiency import WakeFacts, KST

ID=re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z")
UNITS={"percent","credits","requests","tokens","minutes"}
MAX=10**12
TTL=300

@dataclass(frozen=True)
class Pool:
    pool_id:str
    unit:str
    cap:int
    used:int
    reserved:int
    unknown:int
    safety:int
    observed_at:datetime
    valid_until:datetime
    revision:int
    source:str="manual"
    verified:bool=False

@dataclass(frozen=True)
class Demand:
    pool_id:str
    unit:str
    amount:int

@dataclass(frozen=True)
class Candidate:
    target:Target
    profile:Profile
    priority:int
    duration_minutes:int
    demands:tuple
    required_pool_ids:frozenset
    facts:WakeFacts
    approved_for_task:bool=False
    constraints_verified:bool=False

def _integer(x,lo=0,hi=MAX):return type(x) is int and lo<=x<=hi
def _aware(x):return isinstance(x,datetime) and x.utcoffset() is not None
def _id(x):return type(x) is str and bool(ID.fullmatch(x))

def capacity(pool,demand,now,finish):
    if not isinstance(pool,Pool) or not isinstance(demand,Demand):
        return None
    if (pool.source!="authoritative" or pool.verified is not True or not _id(pool.pool_id)
            or pool.pool_id!=demand.pool_id or pool.unit not in UNITS or pool.unit!=demand.unit
            or not _integer(pool.revision,1) or not _aware(now) or not _aware(finish)
            or not _aware(pool.observed_at) or not _aware(pool.valid_until)
            or not 0<=(now-pool.observed_at).total_seconds()<=TTL
            or pool.valid_until<=now or finish>pool.valid_until):
        return None
    maximum=100 if pool.unit=="percent" else MAX
    if not _integer(pool.cap,1,maximum) or not _integer(demand.amount,1,maximum):
        return None
    if any(not _integer(v,0,maximum) for v in (pool.used,pool.reserved,pool.unknown,pool.safety)):
        return None
    return max(0,pool.cap-pool.used-pool.reserved-pool.unknown-pool.safety)//demand.amount

def _fits_window(profile,now,finish,urgent):
    if urgent is True:return True
    # Check each intersected local minute, including overnight or adjacent windows.
    t=now.astimezone(KST).replace(second=0,microsecond=0)
    while t<finish:
        m=t.hour*60+t.minute
        if not any(a<=m<b if a<b else m>=a or m<b for a,b in profile.windows):
            return False
        t+=timedelta(minutes=1)
    return True

def advise(*,identity,source,grant,roles,scheduled,pools,candidates,now,
           schedule_approved=False,enabled=False,preferred_role=None,
           task_prestart_verified=False):
    """Only explicitly approved candidates, no auto substitution or quota sum.

    scheduled is the verified reservation for the original task. Alternative
    roles must be separately owner-approved for this exact task and can only be
    considered before any execution intent. The caller must resolve that fact
    from the authoritative ledger before setting enabled.
    """
    out={"action":"BLOCKED","preferred":None,"alternatives":[],"checks":[],
         "execution_allowed":False,"assignment_allowed":False,"reservation_allowed":False}
    if (enabled is not True or schedule_approved is not True or task_prestart_verified is not True or not _aware(now)
            or not isinstance(identity,Identity) or identity.actor not in ("jihun","pickle1","pickle2")
            or not isinstance(source,Source) or not isinstance(scheduled,ScheduledTask)
            or scheduled.verified is not True or not _aware(scheduled.not_before)
            or (scheduled.expires_at is not None and (not _aware(scheduled.expires_at)
                or scheduled.expires_at<=scheduled.not_before or now>=scheduled.expires_at))
            or type(candidates) not in (tuple,list) or not 1<=len(candidates)<=24
            or type(pools) is not dict or type(roles) is not dict or type(preferred_role) is not str):
        return out
    if now<scheduled.not_before:
        out["action"]="WAIT_RESERVED_TIME";return out
    valid=[]
    seen=set()
    # A known prior intent anywhere is a task-level barrier, not a reason to switch.
    if any(isinstance(c,Candidate) and isinstance(c.facts,WakeFacts)
           and c.facts.prior_intent is not False for c in candidates):
        out['action']='RECONCILE_NO_REPLAY';return out
    for c in candidates:
        if not isinstance(c,Candidate) or not isinstance(c.target,Target) or not isinstance(c.target.role,str) or c.target.role in seen:
            return out
        seen.add(c.target.role)
        if c.target.role==preferred_role and c.target.account!=scheduled.account:
            return out
    if preferred_role not in seen:return out
    for c in candidates:
        role=c.target.role
        reason="UNVERIFIED_CANDIDATE"
        count=None
        if (c.approved_for_task is True and c.constraints_verified is True
                and isinstance(c.profile,Profile) and isinstance(c.facts,WakeFacts)
                and c.profile.account==c.target.account and _integer(c.priority,0,1000)
                and _integer(c.duration_minutes,1,1440)
                and c.facts.prior_intent is False):
            decision=delegation_plan(identity=identity,source=source,grant=grant,target=c.target,
                    roles=roles,now=int(now.timestamp()),enabled=True)
            if not decision.allowed:
                reason="DELEGATION_DENIED"
            elif decision.delivery!="handoff_pending":
                reason="MANUAL_REQUIRED"
            else:
                finish=now+timedelta(minutes=c.duration_minutes)
                task=ScheduledTask(c.target.account,scheduled.not_before,scheduled.expires_at,True)
                due=task_due(c.profile,task,now,facts=c.facts,schedule_approved=True)
                if due not in ("ELIGIBLE_WINDOW","ELIGIBLE_URGENT"):
                    reason=due
                elif (scheduled.expires_at is not None and finish>scheduled.expires_at) or not _fits_window(c.profile,now,finish,c.facts.urgent_approved):
                    reason="INSUFFICIENT_TIME"
                elif (type(c.demands) is not tuple or not c.demands or len(c.demands)>16
                      or type(c.required_pool_ids) is not frozenset
                      or any(not isinstance(d,Demand) or not _id(d.pool_id) for d in c.demands)
                      or len({d.pool_id for d in c.demands})!=len(c.demands)
                      or {d.pool_id for d in c.demands}!=c.required_pool_ids):
                    reason="POOL_BINDING_UNKNOWN"
                else:
                    counts=[capacity(pools.get(d.pool_id),d,now,finish) for d in c.demands]
                    if any(n is None for n in counts):
                        reason="QUOTA_UNVERIFIED"
                    else:
                        count=min(counts)
                        reason="REVIEW_CANDIDATE" if count>0 else "QUOTA_INSUFFICIENT"
                        if count>0:valid.append((c.priority,role,c.target.account,count))
        out["checks"].append({"role":role,"reason":reason,"estimated_capacity":count})
    for _,role,account,count in sorted(valid):
        row={"role":role,"account":account,"estimated_capacity":count}
        if role==preferred_role:out["preferred"]=row
        else:out["alternatives"].append(row)
    out["action"]="REVIEW_PREFERRED" if out["preferred"] else "REVIEW_ALTERNATIVES" if out["alternatives"] else "WAIT_CAPACITY_OR_CONNECTION"
    return out
