"""V6.26 per-account scheduling. Pure eligibility only; never wakes a model.

Clock, approval, assigned pending count, quota and last poll must be obtained
from authenticated server state. A successful decision is not execution authority.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import re
from .ops_efficiency import WakeFacts, wake_decision

ACCOUNTS=frozenset(("pickle1","pickle2","gpt","claude","gemini","notion","ieum"))
MODES={"pickle1":"coordinator","pickle2":"worker","gpt":"worker","claude":"worker",
       "gemini":"worker","notion":"worker","ieum":"manual"}
KST=timezone(timedelta(hours=9))
TIME=re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]\Z")
PATH=Path(__file__).resolve().parents[2]/"assets"/"org"/"agent-schedules.json"

@dataclass(frozen=True)
class Profile:
    account: str
    mode: str
    poll_minutes: int | None
    windows: tuple

@dataclass(frozen=True)
class ScheduledTask:
    account: str
    not_before: datetime
    expires_at: datetime | None = None
    verified: bool = False

def _minute(s):
    if type(s) is not str or not TIME.fullmatch(s):raise ValueError("invalid time")
    h,m=map(int,s.split(":"));return h*60+m

def parse(config):
    if (type(config) is not dict or set(config)!={"schema_version","timezone","status","profiles"}
            or type(config["schema_version"]) is not int or config["schema_version"]!=1
            or config["timezone"]!="Asia/Seoul" or config["status"]!="proposed_disabled"
            or type(config["profiles"]) is not dict or set(config["profiles"])!=ACCOUNTS):
        raise ValueError("invalid schedule config")
    out={}
    for account,p in config["profiles"].items():
        if type(p) is not dict or set(p)!={"mode","poll_minutes","windows"} or p["mode"]!=MODES[account]:
            raise ValueError("invalid account mode")
        n=p["poll_minutes"]; w=p["windows"]
        if type(w) is not list or len(w)>6:raise ValueError("invalid windows")
        if account=="ieum":
            if n is not None or w:raise ValueError("manual only")
        elif type(n) is not int or not 5<=n<=1440:
            raise ValueError("invalid polling interval")
        mins=[]
        occupied=set()
        for x in w:
            if type(x) is not list or len(x)!=2:raise ValueError("invalid window")
            a,b=map(_minute,x)
            if a==b:raise ValueError("zero window")
            slots=set(range(a,b)) if a<b else set(range(a,1440))|set(range(b))
            if occupied&slots:raise ValueError("overlapping windows")
            occupied|=slots;mins.append((a,b))
        out[account]=Profile(account,p["mode"],n,tuple(mins))
    return out

def load(path=PATH):
    return parse(json.loads(Path(path).read_text(encoding="utf-8")))

def _aware(v):
    return isinstance(v,datetime) and v.utcoffset() is not None

def poll_due(profile,now,last_poll=None,*,schedule_approved=False,kill_switch=True):
    """Poll local inbox only, 24h; no provider quota query or LLM."""
    if not isinstance(profile,Profile) or profile.account not in ACCOUNTS or profile.mode!=MODES[profile.account]:
        return "BLOCKED"
    if profile.mode=="manual":return "MANUAL"
    if schedule_approved is not True or kill_switch is not False:return "DISABLED"
    if type(profile.poll_minutes) is not int or not 5<=profile.poll_minutes<=1440 or not _aware(now):
        return "BLOCKED"
    if last_poll is None:return "POLL_INBOX"
    if not _aware(last_poll) or last_poll>now:return "BLOCKED"
    return "POLL_INBOX" if now-last_poll>=timedelta(minutes=profile.poll_minutes) else "WAIT_INTERVAL"

def task_due(profile,task,now,*,facts,schedule_approved=False):
    """One-shot not-before constraint and account window. Never bypass quota."""
    if not isinstance(profile,Profile) or profile.account not in ACCOUNTS or profile.mode!=MODES[profile.account]:
        return "BLOCKED"
    if profile.mode=="manual":return "MANUAL"
    if schedule_approved is not True:return "DISABLED"
    if (not isinstance(task,ScheduledTask) or task.verified is not True
            or task.account!=profile.account or not _aware(now) or not _aware(task.not_before)
            or not isinstance(facts,WakeFacts)):
        return "BLOCKED"
    if task.expires_at is not None:
        if not _aware(task.expires_at) or task.expires_at<=task.not_before:return "BLOCKED"
        if now>=task.expires_at:return "EXPIRED"
    if now<task.not_before:return "WAIT_RESERVED_TIME"
    return wake_decision(facts,now,profile.windows)
