#!/usr/bin/env python3
"""Track successful role-key API requests without logging secrets or payloads."""
import argparse, datetime, json, os, shutil, subprocess, tempfile, time, urllib.request, urllib.error
from pathlib import Path
P=Path("/home/ubuntu/office-api/server.js")
BASE="http://127.0.0.1:8787"
MARK="JHQ_PRESENCE_V1"
def replace(s,a,b):
    if s.count(a)!=1: raise RuntimeError("Unexpected source anchor; no blind edit")
    return s.replace(a,b,1)
def patch(s):
    if "JHQ_ROLE_AUTH_V1" not in s or "'gpt', 'notion', 'gemini']" not in s:
        raise RuntimeError("Apply role authentication and roster registration first")
    s=replace(s,"const jhqEqual = (a,b) => a.length === b.length && crypto.timingSafeEqual(a,b);", """const jhqEqual = (a,b) => a.length === b.length && crypto.timingSafeEqual(a,b);
// JHQ_PRESENCE_V1: recent authenticated API activity, not a persistent model session.
const jhqPresence = new Map();
const jhqPresenceSnapshot = () => {
  const ts = Date.now();
  return Object.fromEntries(Array.from(jhqPresence.entries()).map(([actor, at]) => [
    actor, {last_seen: new Date(at).toISOString(), age_seconds: Math.max(0, Math.floor((ts-at)/1000)), source:'role_key'}
  ]));
};""")
    s=replace(s,"  req.jhqActor = match.actor;", """  req.jhqActor = match.actor;
  res.once('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) jhqPresence.set(match.actor, Date.now());
  });""")
    s=replace(s,"capture('GET', '/api/state', (req, res) => {\n  res.json({","capture('GET', '/api/state', (req, res) => {\n  res.json({\n    presence: jhqPresenceSnapshot(),")
    return s
def call(path,key=None):
    h={"x-api-key":key} if key else {}
    try:
        with urllib.request.urlopen(urllib.request.Request(BASE+path,headers=h),timeout=5) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,{}
def check(label,ok):
    if not ok:raise RuntimeError("FAIL "+label)
    print("PASS",label,flush=True)
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--apply",action="store_true");args=ap.parse_args()
    if os.geteuid()!=0:raise SystemExit("Run with sudo")
    original=P.read_text()
    if MARK in original:print("Presence already installed; no changes");return
    new=patch(original)
    with tempfile.TemporaryDirectory() as td:
        candidate=Path(td)/"candidate.js";candidate.write_text(new)
        subprocess.run(["node","--check",str(candidate)],check=True)
    vals=dict(line.split("=",1) for line in Path("/etc/jhq/office-role-keys.env").read_text().splitlines() if "=" in line)
    old=next(line.split("=",1)[1].strip().strip('"').strip("'") for line in Path("/home/ubuntu/office-api/.env").read_text().splitlines() if line.startswith("API_KEY="))
    owner=vals["JHQ_KEY_JIHUN"]
    check("legacy API",call("/api/state",old)[0]==200)
    if not args.apply:print("DRY RUN PASS");return
    backup=Path("/var/backups/jhq/presence-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    backup.mkdir(parents=True,mode=0o700);shutil.copy2(P,backup/"server.js")
    def write(s):
        st=P.stat();fd,t=tempfile.mkstemp(dir=P.parent,prefix=".presence-")
        try:
            with os.fdopen(fd,"w") as f:f.write(s)
            os.chmod(t,st.st_mode & 0o777);os.chown(t,st.st_uid,st.st_gid);os.replace(t,P)
        finally:
            if os.path.exists(t):os.unlink(t)
    try:
        if P.read_text()!=original:raise RuntimeError("Source changed")
        write(new);subprocess.run(["systemctl","restart","office-api"],check=True)
        for _ in range(40):
            try:
                if call("/api/health")[0]==200:break
            except (OSError,ValueError):pass
            time.sleep(.25)
        check("unauthorized blocked",call("/api/state")[0]==401)
        # Test only the representative's key; never simulate activity for an AI.
        check("owner authenticated read",call("/api/state",owner)[0]==200)
        st,d=call("/api/state",old)
        p=d.get("presence",{})
        check("owner activity recorded",st==200 and p.get("jihun",{}).get("source")=="role_key")
        check("legacy state intact",isinstance(d.get("agents"),list))
        print("JHQ PRESENCE PASS — actual AI requests will update their own last_seen.")
        print("BACKUP",backup)
    except BaseException:
        write(original);subprocess.run(["systemctl","restart","office-api"]);raise
if __name__=="__main__":main()
