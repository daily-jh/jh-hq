"""V6.42 bounded, read-only observer evidence collection on the AWS host.

Use only on an authorized host. No credentials, model calls, service changes,
API writes or raw journal output. Logs are observations, not execution proof.
"""
import json
import subprocess
import time

UNITS={
    "main":("jhq-main-observer.timer","jhq-main-observer.service"),
    "run":("jhq-run-observer.timer","jhq-run-observer.service"),
}
MAX_INT=2**63-1
MAX_AGE=180

def integer(value):
    return type(value) is int and 0<=value<=MAX_INT

def parse_observation(lines,kind,*,now):
    if kind not in UNITS or not integer(now):
        raise ValueError("invalid observation context")
    latest=None
    for line in lines.splitlines():
        try:
            row=json.loads(line)
            stamp=row.get("__REALTIME_TIMESTAMP")
            if type(stamp) is not str or not stamp.isascii() or not stamp.isdecimal() or len(stamp)>20:
                continue
            stamp=int(stamp)//1000000
            if not integer(stamp):
                continue
            msg=json.loads(row.get("MESSAGE",""))
            if type(msg) is not dict or msg.get("execution_allowed") is not False:
                continue
            state=msg.get("state")
            if kind=="main":
                if state not in ("baseline","observed") or not integer(msg.get("message_cursor")) or not integer(msg.get("task_count")):
                    continue
                fields={"cursor":msg["message_cursor"],"task_count":msg["task_count"]}
                if state=="observed":
                    if not integer(msg.get("new_messages")):
                        continue
                    fields["new_messages"]=msg["new_messages"]
            else:
                if state not in ("baseline","no_run_change","observed","updated","resync_required","resynced") or not integer(msg.get("cursor")):
                    continue
                fields={"cursor":msg["cursor"]}
            candidate={"state":state,"observed_at":stamp,**fields}
            if latest is None or stamp>=latest["observed_at"]:
                latest=candidate
        except (ValueError,TypeError,AttributeError):
            continue
    if latest is None:
        return {"freshness":"unverified"}
    age=now-latest["observed_at"]
    return {**latest,"freshness":"fresh" if 0<=age<=MAX_AGE else "stale_or_clock_invalid"}

def show(unit,fields):
    p=subprocess.run(["systemctl","show",unit,*["--property="+x for x in fields]],
                     capture_output=True,text=True,check=False,timeout=8)
    if p.returncode!=0:
        return {}
    out={}
    for line in p.stdout.splitlines():
        k,sep,v=line.partition("=")
        if sep and k in fields:
            out[k]=v
    return out

def collect(kind,*,now):
    timer,service=UNITS[kind]
    t=show(timer,("LoadState","ActiveState","UnitFileState"))
    s=show(service,("Result","ExecMainStatus"))
    p=subprocess.run(["journalctl","-u",service,"-n","24","--no-pager","-o","json"],
                     capture_output=True,text=True,check=False,timeout=8)
    observation=parse_observation(p.stdout,kind,now=now) if p.returncode==0 else {"freshness":"unverified"}
    active=t.get("ActiveState")=="active" if "ActiveState" in t else None
    enabled=t.get("UnitFileState")=="enabled" if "UnitFileState" in t else None
    success=(s.get("Result")=="success" and s.get("ExecMainStatus")=="0") if {"Result","ExecMainStatus"}<=set(s) else None
    return {"timer_active":active,"timer_enabled":enabled,
            "last_service_success":success,"observation":observation,
            "execution_allowed":False}

def main():
    out={"mode":"readonly_observer_audit","observed_at":int(time.time()),
         "observers":{},"provider_calls":0,"execution_allowed":False}
    for kind in UNITS:
        try:
            out["observers"][kind]=collect(kind,now=out["observed_at"])
        except (OSError,subprocess.SubprocessError,UnicodeError):
            out["observers"][kind]={"state":"unverified","execution_allowed":False}
    print(json.dumps(out,sort_keys=True))
    return 0
if __name__=="__main__":
    raise SystemExit(main())
