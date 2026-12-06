"""Offline V6.30 release inventory; no deployment, network, or authority.

Reads only the fixed public source paths named in this module. No credentials,
environment dumps, private data, arbitrary manifest paths, or installer calls.
A passing inventory is NOT proof of production readiness or artifact approval.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[2]
MANIFEST="assets/org/v6-release-readiness.json"
EXPECTED={"delegation": ["server/v3/delegation_policy.py","server/v3/delegation_gateway.py","docs/v6/delegation-ssh-handoff.md"],"delivery": ["server/v3/delivery_receipts.py","server/v3/delivery_endpoint.py","docs/v6/pull-delivery-contract.md"],"schedule": ["assets/org/agent-schedules.json","server/v3/agent_schedules.py","js/v6/schedule-draft.js"],"knowledge": ["office/context/README.md","server/v3/ops_efficiency.py","server/v3/policy_checkpoints.py"],"tools": ["server/v3/tool_watch_policy.py","docs/v6/korean-tools-watchtower.md"],"session": ["server/v3/session_observation.py","js/v6/session-observation.js","js/hq-office-core-v6.js"],"recovery": ["server/v3/v6_tasks.py","server/v3/handoff_http_fixture.py","docs/v6/recovery-safety-20261207.md"],"release": [".github/workflows/v6-full-integration.yml","docs/v6/release-readiness-20261207.md"]}
MAX_BYTES=4*1024*1024

def read_public(root,relative):
    """Do not follow symlink components or accept paths from user requests."""
    root=Path(root).resolve()
    p=root
    for part in relative.split("/"):
        if part in ("",".",".."):raise ValueError("invalid fixed path")
        p=p/part
        if p.is_symlink():raise ValueError("symlink not allowed")
    if not p.is_file() or p.stat().st_size>MAX_BYTES:
        raise ValueError("file missing or too large")
    with p.open("rb") as f:
        raw=f.read(MAX_BYTES+1)
    if not raw or len(raw)>MAX_BYTES:raise ValueError("empty or oversized file")
    return raw

def inventory(root=ROOT):
    result={"version":"6.30","inventory_ok":False,"activation_authorized":False,
            "production_verified":False,"gates":[]}
    try:
        raw=read_public(root,MANIFEST)
        m=json.loads(raw)
        if (type(m) is not dict or set(m)!={"schema","version","status","gates"}
                or type(m["schema"]) is not int or m["schema"]!=1
                or m["version"]!="6.30" or m["status"]!="not_activated"
                or type(m["gates"]) is not list or len(m["gates"])!=len(EXPECTED)):
            raise ValueError("invalid manifest")
        seen=set()
        for row in m["gates"]:
            if (type(row) is not dict or set(row)!={"id","label","files","remaining"}
                    or type(row["id"]) is not str or row["id"] not in EXPECTED
                    or row["id"] in seen or row["files"]!=EXPECTED[row["id"]]
                    or any(type(row[k]) is not str or not row[k].strip()
                           or len(row[k])>240 for k in ("label","remaining"))):
                raise ValueError("invalid gate")
            seen.add(row["id"])
        result["manifest_sha256"]=hashlib.sha256(raw).hexdigest()
    except (OSError,ValueError,TypeError,UnicodeError):
        result["error"]="manifest_missing_or_invalid"
        return result
    for row in m["gates"]:
        files=[]
        for path in EXPECTED[row["id"]]:
            try:
                data=read_public(root,path)
                files.append({"path":path,"present":True,"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data)})
            except (OSError,ValueError):
                files.append({"path":path,"present":False})
        result["gates"].append({"id":row["id"],"files":files,
            "inventory_ok":all(f["present"] for f in files),"runtime":"UNVERIFIED"})
    result["inventory_ok"]=all(g["inventory_ok"] for g in result["gates"])
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    out=inventory()
    print(json.dumps(out,ensure_ascii=False,indent=2))
    return 0 if out["inventory_ok"] else 1

if __name__=="__main__":sys.exit(main())
