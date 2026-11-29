#!/usr/bin/env python3
"""JH-HQ: scoped role access to the existing Node API, plus reports/artifacts routing.
No secrets are printed or committed. Defaults to dry-run. Existing shared-key clients and MCP are unchanged.
"""
import argparse, datetime, json, os, re, shutil, sqlite3, subprocess, tempfile, urllib.request, urllib.error
from pathlib import Path

P = Path("/home/ubuntu/office-api/server.js")
ENV = Path("/etc/jhq/upgrade.env")
OLD = Path("/home/ubuntu/office-api/.env")
ROLE_ENV = Path("/etc/jhq/office-role-keys.env")
DROP = Path("/etc/systemd/system/office-api.service.d/90-jhq-role-auth.conf")
CADDY = Path("/etc/caddy/Caddyfile")
BASE = "https://15-165-23-228.sslip.io"
ACTORS = ("jihun", "gpt", "claude", "pickle1", "pickle2", "notion", "gemini")
MARK = "JHQ_ROLE_AUTH_V1"

AUTH = """const keyBuf = Buffer.from(API_KEY);
app.use('/api', (req, res, next) => {
  const k = req.get('x-api-key') || (typeof req.query.key === 'string' ? req.query.key : '');
  const b = Buffer.from(k);
  if (b.length !== keyBuf.length || !crypto.timingSafeEqual(b, keyBuf)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
});"""

NEW = """// JHQ_ROLE_AUTH_V1: individual roles; legacy compatibility is unchanged.
const keyBuf = Buffer.from(API_KEY);
const jhqRoles = ['jihun','gpt','claude','pickle1','pickle2','notion','gemini'].map(actor => {
  const key = process.env['JHQ_KEY_' + actor.toUpperCase()] || '';
  if (!key || key === API_KEY) throw new Error('Invalid JHQ role configuration: ' + actor);
  return {actor, key: Buffer.from(key)};
});
if (new Set(jhqRoles.map(r => r.key.toString())).size !== jhqRoles.length)
  throw new Error('JHQ role keys must be distinct');
const jhqEqual = (a,b) => a.length === b.length && crypto.timingSafeEqual(a,b);
app.use('/api', (req, res, next) => {
  const header = req.get('x-api-key') || '';
  const k = header || (typeof req.query.key === 'string' ? req.query.key : '');
  const b = Buffer.from(k);
  if (jhqEqual(b,keyBuf)) return next(); // keep existing clients intact
  const match = header && jhqRoles.find(r => jhqEqual(Buffer.from(header),r.key));
  if (!match) return res.status(401).json({error:'unauthorized'});
  req.jhqActor = match.actor;
  req.jhqRole = match.actor === 'jihun' ? 'owner' : 'agent';
  const deny = () => res.status(403).json({error:'role scope denied'});
  const path = req.path, method = req.method;
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const read = method === 'GET' && ['/state','/messages','/tasks','/agents'].includes(path);
  const msg = method === 'POST' && path === '/messages';
  const create = method === 'POST' && path === '/tasks';
  const agent = method === 'PATCH' && /^\\/agents\\/[a-z0-9]+$/.test(path);
  const task = method === 'PATCH' && /^\\/tasks\\/[1-9][0-9]*$/.test(path);
  if (!(read || msg || create || agent || task)) return deny();
  if (req.jhqRole === 'owner') return next();
  if (read) {
    if (path === '/messages' && req.query.room !== undefined && req.query.room !== 'lounge') return deny();
    return next();
  }
  if (msg) {
    if (body.sender !== match.actor || (body.room !== undefined && body.room !== 'lounge')) return deny();
    return next();
  }
  if (agent) return path === '/agents/' + match.actor ? next() : deny();
  if (create) {
    if (body.assignee !== match.actor || (body.status !== undefined && body.status !== 'todo')) return deny();
    return next();
  }
  if (task) {
    const id = Number(path.split('/').pop());
    if (!Number.isSafeInteger(id)) return deny();
    const row = q.task.get(id);
    if (!row) return res.status(404).json({error:'task not found'});
    if (row.assignee !== match.actor || Object.keys(body).some(k => k !== 'status')) return deny();
    return next();
  }
  return deny();
});"""

def run(*args):
    subprocess.run(args, check=True)

def env(path):
    values = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k,v = line.split("=",1)
            values[k.strip()] = v.strip().strip('"').strip("'")
    return values

def replace_once(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError("Unexpected source anchor; no blind patch")
    return text.replace(old,new,1)

def call(base, path, key=None, method="GET", body=None):
    h = {"x-api-key":key} if key else {}
    data = None
    if body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(base+path, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=12) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, None

def check(label, ok):
    if not ok: raise RuntimeError("FAIL: "+label)
    print("PASS",label,flush=True)

def put(path, text, mode, template=None):
    path.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp = tempfile.mkstemp(dir=path.parent,prefix=".jhq-")
    try:
        with os.fdopen(fd,"w") as f: f.write(text)
        os.chmod(tmp,mode)
        if template and template.exists():
            st = template.stat()
            os.chown(tmp,st.st_uid,st.st_gid)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def snapshot(path, target):
    if path.exists():
        shutil.copy2(path,target)
        os.chmod(target,0o600)
        return True
    return False

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--apply",action="store_true")
    args=ap.parse_args()
    if os.geteuid()!=0: raise SystemExit("Run with sudo")
    keys=env(ENV)
    roles={a:keys["JHQ_KEY_"+a.upper()] for a in ACTORS}
    old=env(OLD)["API_KEY"]
    if len(set(roles.values()))!=7 or old in roles.values() or not all(re.fullmatch(r"[A-Za-z0-9_-]{24,}",k) for k in roles.values()):
        raise SystemExit("STOP: role key configuration invalid")
    source=P.read_text()
    if MARK in source or DROP.exists() or ROLE_ENV.exists():
        raise SystemExit("STOP: role patch/config already present; inspect instead of overwriting")
    source=replace_once(source,AUTH,NEW)
    state_anchor = """capture('GET', '/api/state', (req, res) => {
  res.json({
    agents: q.agents.all(),
    messages: q.msgsLatest.all(100).map(rowMsg),
    tasks: q.tasks.all(),
    time: now(),
  });
});"""
    state_new = state_anchor.replace("messages: q.msgsLatest.all(100).map(rowMsg),",
        "messages: (req.jhqRole === 'agent' ? q.msgsLatestRoom.all('lounge',100) : q.msgsLatest.all(100)).map(rowMsg),").replace("tasks: q.tasks.all(),",
        "tasks: req.jhqRole === 'agent' ? q.tasks.all().filter(t => t.assignee === req.jhqActor || t.assignee === 'all') : q.tasks.all(),")
    source=replace_once(source,state_anchor,state_new)
    source=replace_once(source,"const room = req.query.room;",
        "const room = req.jhqRole === 'agent' ? 'lounge' : req.query.room;")
    source=replace_once(source,"capture('GET', '/api/tasks', (req, res) => res.json(q.tasks.all()));",
        "capture('GET', '/api/tasks', (req, res) => res.json(req.jhqRole === 'agent' ? q.tasks.all().filter(t => t.assignee === req.jhqActor || t.assignee === 'all') : q.tasks.all()));")
    caddy=CADDY.read_text()
    anchor=r"(?m)^([ \t]*(?:https://)?15-165-23-228\.sslip\.io[ \t]*\{[ \t]*)$"
    matches=list(re.finditer(anchor,caddy))
    if len(matches)!=1 or "/api/reports" in caddy or "/api/artifacts" in caddy or "jhq-routes.caddy" in caddy:
        raise SystemExit("STOP: Caddy layout changed; inspect instead of overwriting")
    m=matches[0]
    route="\n    # JHQ role report and artifact routes\n    @jhq_role_data path /api/reports /api/reports/* /api/artifacts /api/artifacts/*\n    route @jhq_role_data {\n        reverse_proxy 127.0.0.1:8788\n    }\n"
    caddy_new=caddy[:m.end()]+route+caddy[m.end():]
    # Node syntax and Caddy validation before touching production.
    with tempfile.TemporaryDirectory(prefix="jhq-role-check-") as tmp:
        js=Path(tmp)/"server.js"; js.write_text(source)
        cf=Path(tmp)/"Caddyfile"; cf.write_text(caddy_new)
        run("node","--check",str(js))
        run("caddy","validate","--config",str(cf),"--adapter","caddyfile")
    check("existing public state",call(BASE,"/api/state",old)[0]==200)
    check("existing public state rejects no key",call(BASE,"/api/state")[0]==401)
    for a in ("notion","gemini"):
        st,d=call(BASE,"/api/whoami",roles[a])
        check(a+" public identity",st==200 and d.get("actor")==a and d.get("role")=="agent")
        for p in ("/api/reports","/api/artifacts"):
            check(a+" internal "+p,call("http://127.0.0.1:8788",p,roles[a])[0]==200)
    if not args.apply:
        print("DRY RUN PASS: no files or services changed. --apply enables scoped role access.")
        return
    bk=Path("/var/backups/jhq/role-auth-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    bk.mkdir(parents=True,mode=0o700)
    shutil.copy2(P,bk/"server.js")
    shutil.copy2(CADDY,bk/"Caddyfile")
    db=Path("/home/ubuntu/office-api/data/office.db")
    if not db.is_file(): raise SystemExit("STOP: existing database path missing")
    with sqlite3.connect(db.as_uri()+"?mode=ro",uri=True,timeout=10) as src, sqlite3.connect(str(bk/"office.db")) as dst:
        src.backup(dst)
        check("database backup integrity",dst.execute("PRAGMA integrity_check").fetchone()[0]=="ok")
    os.chmod(bk/"office.db",0o600)
    print("BACKUP",bk,flush=True)
    try:
        put(ROLE_ENV,"".join("JHQ_KEY_"+a.upper()+"="+v+"\n" for a,v in roles.items()),0o600)
        put(DROP,"[Service]\nEnvironmentFile="+str(ROLE_ENV)+"\n",0o644)
        put(P,source,P.stat().st_mode & 0o777,P)
        run("systemctl","daemon-reload")
        run("systemctl","restart","office-api")
        # Wait for the Node listener; health is intentionally public.
        import time
        for _ in range(25):
            try:
                if call("http://127.0.0.1:8787","/api/health")[0]==200: break
            except (OSError,ValueError): pass
            time.sleep(0.4)
        check("existing public state after restart",call(BASE,"/api/state",old)[0]==200)
        put(CADDY,caddy_new,CADDY.stat().st_mode & 0o777,CADDY)
        run("caddy","validate","--config",str(CADDY),"--adapter","caddyfile")
        run("systemctl","reload","caddy")
        for a in ("notion","gemini"):
            k=roles[a]
            st,d=call(BASE,"/api/state",k)
            check(a+" state scoped",st==200 and all(m.get("room")=="lounge" for m in d["messages"]) and all(t.get("assignee") in (a,"all") for t in d["tasks"]))
            for p in ("/api/messages","/api/tasks","/api/agents","/api/reports","/api/artifacts"):
                check(a+" GET "+p,call(BASE,p,k)[0]==200)
            check(a+" restricted room denied",call(BASE,"/api/messages?room=ceo",k)[0]==403)
            # Invalid payloads deliberately prevent any live writes even if a guard fails.
            check(a+" spoof blocked",call(BASE,"/api/messages",k,"POST",{"sender":"jihun","text":""})[0]==403)
            check(a+" own message reaches validation",call(BASE,"/api/messages",k,"POST",{"sender":a,"text":""})[0]==400)
            check(a+" foreign agent update blocked",call(BASE,"/api/agents/jihun",k,"PATCH",{})[0]==403)
            check(a+" foreign task create blocked",call(BASE,"/api/tasks",k,"POST",{"assignee":"jihun","title":""})[0]==403)
        for p in ("/api/state","/api/messages","/api/tasks","/api/reports","/api/artifacts"):
            check("unauth "+p,call(BASE,p)[0]==401)
        check("legacy state preserved",call(BASE,"/api/state",old)[0]==200)
        for svc in ("office-api","jhq-upgrade","caddy"):
            run("systemctl","is-active",svc)
        print("JHQ ROLE ACCESS PASS; real writes and client-side verification still pending.")
        print("Role key rotation must also refresh "+str(ROLE_ENV)+" and restart office-api.")
        print("Backup:",bk)
    except BaseException:
        print("ROLLBACK: restoring source and Caddy; database remains untouched",flush=True)
        shutil.copy2(bk/"server.js",P)
        shutil.copy2(bk/"Caddyfile",CADDY)
        DROP.unlink(missing_ok=True); ROLE_ENV.unlink(missing_ok=True)
        subprocess.run(["systemctl","daemon-reload"])
        subprocess.run(["systemctl","restart","office-api"])
        subprocess.run(["systemctl","reload","caddy"])
        raise

if __name__=="__main__":
    main()
