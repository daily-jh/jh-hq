#!/usr/bin/env python3
"""Register the two existing role-key accounts in the legacy office roster.
Preserve existing rows, secrets, MCP and database. Apply the known private-ACL fix first.
Run with sudo; default is dry-run. No real test messages/tasks are written.
"""
import argparse, datetime, hashlib, json, os, pathlib, shutil, sqlite3, subprocess, tempfile, time, urllib.request, urllib.error
from pathlib import Path

P=Path("/home/ubuntu/office-api/server.js")
DB=Path("/home/ubuntu/office-api/data/office.db")
BASE="https://15-165-23-228.sslip.io"
ROLE_ENV=Path("/etc/jhq/office-role-keys.env")
ENV=Path("/etc/jhq/upgrade.env")
OLD=Path("/home/ubuntu/office-api/.env")
COMMIT="72bcb15"
FILES={
 "server/jhq-upgrade-service.py":"87502ec6f1729d798edb4d6f1137e5f898119ba8",
 "server/install-or-update.sh":"deb26b4767392b820ca300c3b3838a0443326685",
 "server/caddy-jhq.snippet":"5382f0117af1e0d68a793e893cf54505a3c5b1f8",
 "tools/quick-contract-check.py":"88deca600ba21d5efaf423937171a3512e850e99",
}
ROSTER={"notion":"문서·지식관리","gemini":"Google·정보분석"}

def run(*args):
    subprocess.run(args,check=True)
def env(p):
    return dict((k.strip(),v.strip().strip('"').strip("'")) for k,v in (x.split("=",1) for x in p.read_text().splitlines() if "=" in x and not x.strip().startswith("#")))
def check(name, ok):
    if not ok: raise RuntimeError("FAIL "+name)
    print("PASS",name,flush=True)
def replace_once(s,a,b):
    if s.count(a)!=1: raise RuntimeError("STOP: unexpected source anchor")
    return s.replace(a,b,1)
def candidate(s):
    if "JHQ_ROLE_AUTH_V1" not in s: raise RuntimeError("STOP: role authentication patch missing")
    s=replace_once(s,"const AGENTS = ['jihun', 'pickle1', 'pickle2', 'claude', 'gpt'];","const AGENTS = ['jihun', 'pickle1', 'pickle2', 'claude', 'gpt', 'notion', 'gemini'];")
    s=replace_once(s,"const ASSIGNEES = ['pickle1', 'pickle2', 'claude', 'gpt', 'all', 'jihun'];","const ASSIGNEES = ['pickle1', 'pickle2', 'claude', 'gpt', 'all', 'jihun', 'notion', 'gemini'];")
    anchor="  ].forEach(a => seed.run({ ...a, updated_at: t }));"
    return replace_once(s,anchor,
        "    { id: 'notion', name: 'Notion AI', role: '문서·지식관리', room: 'ops', status: 'offline' },\n"
        "    { id: 'gemini', name: 'Gemini', role: 'Google·정보분석', room: 'rnd', status: 'offline' },\n"+anchor)
def call(path,key=None,method="GET",body=None,base=BASE):
    h={"x-api-key":key} if key else {}
    data=None
    if body is not None:
        h["Content-Type"]="application/json"; data=json.dumps(body).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(base+path,headers=h,data=data,method=method),timeout=12) as r:
            return r.status,json.loads(r.read())
    except urllib.error.HTTPError as e:
        try: d=json.loads(e.read())
        except Exception: d={}
        return e.code,d
def install_source(text):
    st=P.stat()
    fd,tmp=tempfile.mkstemp(dir=P.parent,prefix=".jhq-roster-")
    try:
        with os.fdopen(fd,"w") as f:f.write(text)
        os.chmod(tmp,st.st_mode & 0o777);os.chown(tmp,st.st_uid,st.st_gid)
        os.replace(tmp,P)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def ready():
    for _ in range(40):
        try:
            if call("/api/health",base="http://127.0.0.1:8787")[0]==200:return
        except (OSError,ValueError):pass
        time.sleep(.25)
    raise RuntimeError("Node health timeout")
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--apply",action="store_true");args=ap.parse_args()
    if os.geteuid()!=0:raise SystemExit("Run with sudo")
    original=P.read_text();new=candidate(original)
    keys=env(ENV);copies=env(ROLE_ENV);old=env(OLD)["API_KEY"]
    for actor in ROSTER:
        k="JHQ_KEY_"+actor.upper()
        check(actor+" synchronized role key",keys[k]==copies[k])
        st,d=call("/api/whoami",keys[k]);check(actor+" public identity",st==200 and d.get("actor")==actor and d.get("role")=="agent")
    check("legacy API",call("/api/state",old)[0]==200)
    with tempfile.TemporaryDirectory(prefix="jhq-roster-check-") as td:
        root=Path(td);js=root/"candidate.js";js.write_text(new);run("node","--check",str(js))
        with sqlite3.connect(DB.as_uri()+"?mode=ro",uri=True,timeout=10) as c:
            original_ids={x[0] for x in c.execute("SELECT id FROM agents")}
            check("existing five agents preserved",{"jihun","pickle1","pickle2","claude","gpt"}.issubset(original_ids))
        for f,sha in FILES.items():
            target=root/f;target.parent.mkdir(parents=True,exist_ok=True)
            with urllib.request.urlopen("https://raw.githubusercontent.com/daily-jh/jh-hq/"+COMMIT+"/"+f,timeout=30) as r:
                data=r.read()
            check("upstream "+f,hashlib.sha1(("blob %d\0"%len(data)).encode()+data).hexdigest()==sha)
            target.write_bytes(data)
        if not args.apply:
            print("DRY RUN PASS — no production changes")
            return
        bk=Path("/var/backups/jhq/roster-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
        bk.mkdir(parents=True,mode=0o700)
        shutil.copy2(P,bk/"server.js");shutil.copy2("/etc/caddy/Caddyfile",bk/"Caddyfile")
        with sqlite3.connect(DB.as_uri()+"?mode=ro",uri=True,timeout=10) as src, sqlite3.connect(str(bk/"office.db")) as dst:
            src.backup(dst);check("SQLite backup integrity",dst.execute("PRAGMA integrity_check").fetchone()[0]=="ok")
        os.chmod(bk/"office.db",0o600)
        print("BACKUP",bk,flush=True)
        # Apply original upstream security update first; do NOT modify Caddy or existing role keys.
        run("bash",str(root/"server/install-or-update.sh"),"--no-pull","--backup-root",str(bk/"upgrade"))
        st,d=call("/api/health",base="http://127.0.0.1:8788")
        check("patched upgrade service identity",st==200 and d.get("service")=="jhq-upgrade")
        try:
            if P.read_text()!=original:raise RuntimeError("STOP: Node source changed during migration")
            install_source(new);run("systemctl","restart","office-api");ready()
            st,d=call("/api/state",old)
            check("legacy state and roster",st==200 and (original_ids|set(ROSTER)).issubset({a["id"] for a in d["agents"]}))
            for actor in ROSTER:
                k=keys["JHQ_KEY_"+actor.upper()]
                st,d=call("/api/state",k)
                check(actor+" roster",st==200 and sum(a["id"]==actor for a in d["agents"])==1)
                for p in ("/api/messages","/api/tasks","/api/agents","/api/reports","/api/artifacts"):
                    check(actor+" GET "+p,call(p,k)[0]==200)
                st,d=call("/api/messages",k,"POST",{"sender":actor,"text":"","room":"lounge"})
                check(actor+" sender accepted; empty message rejected",st==400 and "text required" in str(d.get("error","")))
                check(actor+" spoof denied",call("/api/messages",k,"POST",{"sender":"jihun","text":""})[0]==403)
                st,d=call("/api/tasks",k,"POST",{"assignee":actor,"title":"valid test title","status":"todo","priority":"INVALID"})
                check(actor+" assignee accepted; invalid priority rejected",st==400 and "invalid priority" in str(d.get("error","")))
                st,d=call("/api/agents/"+actor,k,"PATCH",{})
                check(actor+" status route accepted; empty update rejected",st==400 and "nothing to update" in str(d.get("error","")))
            check("unauth state rejected",call("/api/state")[0]==401)
            for svc in ("office-api","jhq-upgrade","caddy"):run("systemctl","is-active",svc)
            print("JHQ ROSTER PASS — 7 accounts registered; real client writes still need verification.")
        except BaseException:
            print("RESTORE NODE SOURCE; do not restore DB over concurrent writes. New seed rows may remain.",flush=True)
            install_source(original);subprocess.run(["systemctl","restart","office-api"])
            raise

if __name__=="__main__":main()
