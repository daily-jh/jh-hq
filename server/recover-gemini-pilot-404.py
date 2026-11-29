#!/usr/bin/env python3
"""One controlled recovery from the recorded Gemini pilot HTTP 404."""
import argparse, hashlib, json, os, shutil, subprocess, tempfile
from pathlib import Path

p=argparse.ArgumentParser()
p.add_argument("--apply",action="store_true")
p.add_argument("--confirm-free-project",action="store_true")
a=p.parse_args()
if os.geteuid()!=0: raise SystemExit("Run with sudo")
worker=Path("/opt/jhq/gemini-pilot.py")
old=Path("/var/lib/jhq-gemini-pilot/attempt.json")
new=old.with_name("attempt-v31.json")
timer="jhq-gemini-pilot.timer"
service="jhq-gemini-pilot.service"
def check():
    raw=worker.read_bytes()
    sha=hashlib.sha1(("blob "+str(len(raw))+"\0").encode()+raw).hexdigest()
    if sha!="530b2a2f925cd75b325acb3c5e5827b8b62d9023":
        raise SystemExit("STOP: installed worker differs or recovery already applied")
    data=json.loads(old.read_text())
    if data.get("task")!=23 or data.get("state")!="model_failed" or data.get("http")!=404 or new.exists():
        raise SystemExit("STOP: only the original recorded 404 can be recovered")
    s=raw.decode()
    for before,after in [
        ('MODEL="gemini-2.5-flash-lite"','MODEL="gemini-3.1-flash-lite"'),
        ('/var/lib/jhq-gemini-pilot/attempt.json','/var/lib/jhq-gemini-pilot/attempt-v31.json'),
        ('x.get("status")=="todo"','x.get("status") in ("todo","doing")'),
        ('"temperature":0.2,"maxOutputTokens":400','"temperature":0.2,"maxOutputTokens":800,"thinkingConfig":{"thinkingLevel":"MINIMAL"}')
    ]:
        if s.count(before)!=1:raise SystemExit("STOP: unexpected worker anchor")
        s=s.replace(before,after)
    compile(s,str(worker),"exec")
    return s.encode()
candidate=check()
print("PASS original 404 recorded, prior attempt preserved, new model gemini-3.1-flash-lite")
if not a.apply:
    print("DRY RUN PASS — no model request or service changes")
    raise SystemExit(0)
if not a.confirm_free_project:raise SystemExit("Verify API project free tier and billing disabled first")
subprocess.run(["systemctl","stop",timer],check=True)
try:
    subprocess.run(["systemctl","stop",service],check=True)
    candidate=check()
    backup=Path("/var/backups/jhq/gemini-pilot-before-v31.py")
    backup.parent.mkdir(parents=True,exist_ok=True)
    if backup.exists():raise SystemExit("STOP: backup already exists")
    shutil.copy2(worker,backup)
    fd,tmp=tempfile.mkstemp(dir=worker.parent,prefix=".gemini-pilot-")
    try:
        with os.fdopen(fd,"wb") as f:f.write(candidate);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,0o644)
        os.replace(tmp,worker)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print("PASS model migration; one additional pilot attempt maximum")
finally:
    subprocess.run(["systemctl","start",timer],check=True)
subprocess.run(["systemctl","start",service],check=False)
subprocess.run(["journalctl","-u",service,"-n","15","--no-pager"],check=False)
