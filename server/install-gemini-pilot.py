#!/usr/bin/env python3
"""JH-HQ Gemini autonomous pilot: one explicitly assigned public-data task.
No arbitrary conversation, personal data, Google OAuth, or paid fallback.
Default is dry run. --apply requires the administrator's free-project attestation.
"""
import argparse, hashlib, json, os, re, subprocess, sys, tempfile, urllib.request, urllib.error
from pathlib import Path

SERVICE="jhq-gemini-pilot"
MODEL="gemini-2.5-flash-lite"
TASK=23
TITLE="[AUTO-PILOT] AWS Gemini 모델 자동 실행 검증: 공개 정보 기반 다중 AI 업무 라우팅 원칙 3개 제안"
STATE=Path("/var/lib/jhq-gemini-pilot/attempt.json")
PROMPT="다중 AI 업무 라우팅 시스템의 공개적이고 일반적인 설계 원칙 3개를 한국어로 제안하세요. 각각 번호와 한 문장만 작성하세요. 개인정보, 외부 검색 결과, 구체적 성과 수치, 비용 추정은 포함하지 마세요."
NODE="http://127.0.0.1:8787"
UPGRADE="http://127.0.0.1:8788"
GOOGLE="https://generativelanguage.googleapis.com/v1beta/models/"+MODEL+":generateContent"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k): return None

def call(method,url,header,key,body=None,timeout=25):
    h={header:key,"Accept":"application/json"}
    raw=None
    if body is not None:
        h["Content-Type"]="application/json"; raw=json.dumps(body,ensure_ascii=False).encode()
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    try:
        with opener.open(urllib.request.Request(url,data=raw,headers=h,method=method),timeout=timeout) as r:
            return r.status,json.loads(r.read(5000000))
    except urllib.error.HTTPError as e:
        return e.code,{}
    except Exception:
        return 0,{}

def jhq(method,path,body=None,upgrade=False):
    return call(method,(UPGRADE if upgrade else NODE)+path,"x-api-key",os.environ["JHQ_KEY_GEMINI"],body)

def record(data):
    fd,tmp=tempfile.mkstemp(dir=STATE.parent,prefix=".attempt-")
    try:
        with os.fdopen(fd,"w") as f:
            json.dump(data,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
        os.replace(tmp,STATE)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def report(text):
    status,data=jhq("POST","/api/messages",{"sender":"gemini","room":"lounge","text":text[:1800],"mentions":["gpt"]})
    return status in (200,201) and isinstance(data,dict) and data.get("id") is not None

def output_of(data):
    if not isinstance(data,dict):return ""
    cs=data.get("candidates",[])
    if not cs or not isinstance(cs[0],dict) or cs[0].get("finishReason")!="STOP":return ""
    parts=cs[0].get("content",{}).get("parts",[])
    return "\n".join(p.get("text","") for p in parts if isinstance(p,dict) and not p.get("thought") and isinstance(p.get("text"),str)).strip()

def run_worker():
    if os.geteuid()==0:raise SystemExit("Refusing root runtime")
    if not os.environ.get("JHQ_KEY_GEMINI") or not os.environ.get("GEMINI_API_KEY"):raise SystemExit("Missing credentials")
    st,who=jhq("GET","/api/whoami",upgrade=True)
    if st!=200 or who.get("actor")!="gemini" or who.get("role")!="agent":
        print("WORKER auth failure",st);return 1
    st,d=jhq("GET","/api/state")
    if st!=200 or not isinstance(d.get("tasks"),list):
        print("WORKER state failure",st);return 1
    # Every tick reads real work using the actual role credential. No model call on an idle tick.
    if STATE.exists():
        print("WORKER poll OK; pilot already attempted; no new model call");return 0
    t=next((x for x in d["tasks"] if str(x.get("id"))==str(TASK) and x.get("assignee")=="gemini" and x.get("title")==TITLE and x.get("status")=="todo"),None)
    if not t:
        print("WORKER poll OK; no authorized pilot job");return 0
    # Persist the one-time intent BEFORE any model request; uncertain outcomes are never retried.
    record({"task":TASK,"state":"attempt_started","model":MODEL})
    st,_=jhq("PATCH","/api/tasks/"+str(TASK),{"status":"doing"})
    if st not in (200,204):
        record({"task":TASK,"state":"task_claim_failed","http":st});print("TASK claim failed",st);return 1
    st,d=call("POST",GOOGLE,"x-goog-api-key",os.environ["GEMINI_API_KEY"],{
        "contents":[{"parts":[{"text":PROMPT}]}],
        "generationConfig":{"temperature":0.2,"maxOutputTokens":400}
    },timeout=60)
    out=output_of(d) if st==200 else ""
    if not out:
        record({"task":TASK,"state":"model_failed","http":st})
        report("[AWS Gemini pilot #23] 모델 실행 실패 또는 완전한 응답 없음. HTTP "+str(st)+" · 자동 재시도 중단. 운영부장 확인 필요.")
        print("MODEL failed",st);return 1
    usage=d.get("usageMetadata",{})
    actual=d.get("modelVersion",MODEL)
    actual=actual if isinstance(actual,str) and re.fullmatch(r"[A-Za-z0-9._-]{1,100}",actual) else MODEL
    tokens=usage.get("totalTokenCount") if isinstance(usage,dict) else None
    meta={"task":TASK,"state":"result_generated","http":200,"requested_model":MODEL,"reported_model":actual,"total_tokens":tokens if isinstance(tokens,int) else None,"sha256":hashlib.sha256(out.encode()).hexdigest(),"result":out[:4000]}
    record(meta)
    ok=report("[AWS Gemini 자동실행 #23 / 검수 요청] 모델="+actual+" · 실제 API 응답 200 · 사용 토큰="+str(meta["total_tokens"])+" (잔여 한도 아님)\n"+out[:1200]+"\n#23은 QA 전 진행 중 유지.")
    meta["state"]="reported" if ok else "report_unconfirmed";record(meta)
    print("GEMINI AUTO PILOT "+("PASS — report stored; QA pending" if ok else "REPORT UNCONFIRMED; manual recovery"))
    return 0 if ok else 1

def get_env(path,key):
    lines=Path(path).read_text().splitlines()
    vals=[l.split("=",1)[1].strip().strip('"').strip("'") for l in lines if l.startswith(key+"=")]
    if len(vals)!=1 or not re.fullmatch(r"[A-Za-z0-9_.-]{20,250}",vals[0]):raise RuntimeError("Invalid or absent "+key+" in "+path)
    return vals[0]

UNIT="""[Unit]
Description=JH-HQ Gemini restricted autonomous pilot
After=network-online.target office-api.service jhq-upgrade.service
Wants=network-online.target

[Service]
Type=oneshot
DynamicUser=yes
StateDirectory=jhq-gemini-pilot
StateDirectoryMode=0700
EnvironmentFile=/etc/jhq/gemini-pilot.env
ExecStart=/usr/bin/python3 /opt/jhq/gemini-pilot.py --run
TimeoutStartSec=180
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=96M
"""
TIMER="""[Unit]
Description=JH-HQ Gemini pilot real authenticated work poll

[Timer]
OnBootSec=60s
OnUnitActiveSec=5min
AccuracySec=10s
Unit=jhq-gemini-pilot.service

[Install]
WantedBy=timers.target
"""

def safe_new(path,content,mode):
    p=Path(path)
    if p.exists():
        if p.read_bytes()!=content:raise RuntimeError("Existing file differs; refusing overwrite: "+path)
        return
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode)
    with os.fdopen(fd,"wb") as f:f.write(content)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--apply",action="store_true");p.add_argument("--confirm-free-project",action="store_true");p.add_argument("--run",action="store_true")
    a=p.parse_args()
    if a.run:return run_worker()
    if os.geteuid()!=0:raise SystemExit("Run installer with sudo")
    source=Path(__file__).read_bytes();compile(source,__file__,"exec")
    k=get_env("/etc/jhq/upgrade.env","JHQ_KEY_GEMINI")
    g=get_env("/etc/jhq/gemini.env","GEMINI_API_KEY")
    if k==g:raise RuntimeError("Distinct key types required")
    print("PASS local role and provider key present (not displayed)")
    print("PASS syntax; restricted single-task pilot; no private conversation sent")
    if not a.apply:print("DRY RUN PASS — no changes or API calls");return 0
    if not a.confirm_free_project:raise SystemExit("Verify the exact AI Studio project is Free Tier with billing disabled, then use --confirm-free-project")
    entries=[
      ("/opt/jhq/gemini-pilot.py",source,0o644),
      ("/etc/jhq/gemini-pilot.env",("JHQ_KEY_GEMINI="+k+"\nGEMINI_API_KEY="+g+"\n").encode(),0o600),
      ("/etc/systemd/system/"+SERVICE+".service",UNIT.encode(),0o644),
      ("/etc/systemd/system/"+SERVICE+".timer",TIMER.encode(),0o644)
    ]
    for path,data,_ in entries:
        if Path(path).exists() and Path(path).read_bytes()!=data:raise RuntimeError("Existing file differs; no change: "+path)
    for path,data,mode in entries:safe_new(path,data,mode)
    subprocess.run(["systemd-analyze","verify","/etc/systemd/system/"+SERVICE+".service","/etc/systemd/system/"+SERVICE+".timer"],check=True)
    subprocess.run(["systemctl","daemon-reload"],check=True)
    subprocess.run(["systemctl","enable","--now",SERVICE+".timer"],check=True)
    print("TIMER ENABLED — pilot runs independently of PC; check journal for actual result.")
    print("Stop: sudo systemctl disable --now "+SERVICE+".timer; sudo systemctl stop "+SERVICE+".service")
    return 0
if __name__=="__main__":sys.exit(main())
