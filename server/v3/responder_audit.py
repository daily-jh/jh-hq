#!/usr/bin/env python3
"""Authorized-host read-only inventory of the existing JH-HQ responders.

No API calls, model invocation, config changes, raw logs or secret output.
This is evidence collection, not a wake/dispatch gate. Source patterns are
hints, not semantic proof. /proc environ reflects initial process environment.
"""
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

RESPONDERS = {
    "claude": ("claude-responder.service", "/home/ubuntu/claude-responder/responder.js"),
    "gemini": ("gemini-responder.service", "/home/ubuntu/gemini-responder/responder.js"),
}
ROSTER = frozenset(("jihun","pickle1","pickle2","gpt","claude","gemini","notion"))
PROPS = ("LoadState","ActiveState","SubState","MainPID","Result")
DEFAULT = re.compile(r"""process\.env\.ALLOWED_SENDERS\s*\|\|\s*(['"])([a-z0-9_,\s]+)\1""")

def inspect_policy(source, raw_env):
    matches = {m.group(2) for m in DEFAULT.finditer(source)}
    value = None
    origin = "unverified"
    if raw_env is not None:
        entries = [x.split(b"=",1)[1] for x in raw_env.split(b"\0")
                   if x.startswith(b"ALLOWED_SENDERS=")]
        if len(entries) == 1:
            try:
                value = entries[0].decode("ascii")
                origin = "launch_environment"
            except UnicodeDecodeError:
                origin = "invalid_environment"
        elif len(entries) > 1:
            origin = "ambiguous_environment"
        elif len(matches) == 1:
            value = next(iter(matches))
            origin = "source_default_hint"
    accounts = None
    if value is not None:
        parsed = [x.strip() for x in value.split(",")]
        if parsed and all(x in ROSTER for x in parsed) and len(set(parsed)) == len(parsed):
            accounts = sorted(parsed)
        else:
            origin = "invalid_or_unrecognized_policy"
    return {
        "sender_policy_origin": origin,
        "recognized_sender_ids": accounts,
        "owner_only_hint": accounts == ["jihun"] if accounts is not None else None,
        "structured_mentions_reference": bool(re.search(r"\.mentions\b|\[['\"]mentions['\"]\]",source)),
        "sender_filter_reference": "ALLOWED_SENDERS" in source,
        "cursor_reference": bool(re.search(r"last_id|lastId|cursor",source)),
        "daily_limit_reference": bool(re.search(r"MAX_PER_DAY|dailyLimit",source)),
        "minute_limit_reference": bool(re.search(r"MAX_PER_MIN|minuteLimit",source)),
        "semantic_verification": False,
        "execution_allowed": False,
    }

def process_runs_source(args, cwd, source_path):
    """True if the process command line names source_path, absolutely or relative to its cwd.

    systemd units here run `node responder.js` with WorkingDirectory, so the absolute
    path never appears in argv; resolve each argument against the process cwd instead.
    """
    target = os.path.normpath(source_path)
    for raw in args:
        if not raw:
            continue
        try:
            arg = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if os.path.normpath(arg) == target:
            return True
        if cwd and not os.path.isabs(arg) and arg.endswith(".js") and os.path.normpath(os.path.join(cwd, arg)) == target:
            return True
    return False

def properties(unit):
    p = subprocess.run(["systemctl","show",unit,*[f"--property={x}" for x in PROPS]],
                       capture_output=True,text=True,timeout=8,check=False)
    if p.returncode != 0:
        return {}
    result = {}
    for line in p.stdout.splitlines():
        k,sep,v=line.partition("=")
        if sep and k in PROPS:
            result[k]=v
    return result

def read_small(path, limit):
    with open(path,"rb") as f:
        raw=f.read(limit+1)
    if len(raw)>limit:
        raise ValueError("input_too_large")
    return raw

def inspect_responder(account):
    unit,source_path=RESPONDERS[account]
    props=properties(unit)
    pid_text=props.get("MainPID","")
    pid=int(pid_text) if pid_text.isascii() and pid_text.isdecimal() and len(pid_text)<=10 else 0
    result={"account":account,"unit":unit,"loaded":props.get("LoadState")=="loaded",
            "active":props.get("ActiveState")=="active","running":props.get("SubState")=="running",
            "main_pid":pid,"source_path_matches_process":False,"source_sha256":None,
            "policy":None,"error":None,"execution_allowed":False}
    try:
        raw=read_small(source_path,512*1024)
        result["source_sha256"]=hashlib.sha256(raw).hexdigest()
        source=raw.decode("utf-8")
        env=None
        if pid>0 and result["running"]:
            args=read_small(f"/proc/{pid}/cmdline",128*1024).split(b"\0")
            try:
                cwd=os.readlink(f"/proc/{pid}/cwd")
            except OSError:
                cwd=None
            result["source_path_matches_process"]=process_runs_source(args,cwd,source_path)
            if result["source_path_matches_process"]:
                # Never display the raw environment, command line or source.
                env=read_small(f"/proc/{pid}/environ",512*1024)
                again=properties(unit)
                if again.get("MainPID")!=pid_text or again.get("SubState")!="running":
                    result["source_path_matches_process"]=False
                    env=None
        result["policy"]=inspect_policy(source,env)
    except (OSError,ValueError,UnicodeError):
        result["error"]="read_or_identity_unverified"
    return result

def main():
    output={"mode":"read_only_host_inventory","responders":[],
            "gemini_pilot_timer_active":False,"provider_calls":0,
            "actual_reply_verified":False,"execution_allowed":False}
    for account in RESPONDERS:
        try:
            output["responders"].append(inspect_responder(account))
        except (OSError,subprocess.SubprocessError):
            output["responders"].append({"account":account,"error":"systemctl_unavailable","execution_allowed":False})
    try:
        output["gemini_pilot_timer_active"]=properties("jhq-gemini-pilot.timer").get("ActiveState")=="active"
    except (OSError,subprocess.SubprocessError):
        output["gemini_pilot_timer_active"]=None
    print(json.dumps(output,ensure_ascii=False,sort_keys=True))
    return 0
if __name__=="__main__":
    raise SystemExit(main())
