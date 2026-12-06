"""Durable read-only observer for the existing 8788 run-event API.

This is an observation cache, not a task ledger or execution queue. It stores
only the server's minimal run projection and cursor. No model calls, remote
writes, task assignments, or automatic retries of work. The transport is
loopback-only in the CLI; use an explicitly authorized role key.
"""
import argparse
from contextlib import contextmanager
import json
import os
import re
import sqlite3
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MAX_SEQ=2**63-1
EVENT_ID=re.compile(r"evt_[0-9]+_[0-9]+\Z")
RUN_ID=re.compile(r"run_[0-9]+\Z")
ACCOUNTS=frozenset(("jihun","pickle1","pickle2","gpt","claude","gemini","notion"))
FIELDS=frozenset(("id","task_id","agent","status","version","updated_at"))
STATES=frozenset(("running","succeeded","failed","blocked","canceled"))

def integer(x,lo=0):return type(x) is int and lo<=x<=MAX_SEQ

def cursor_pair(data):
    c=data.get("cursor")
    a=data.get("anchor")
    if not integer(c) or (c==0 and a is not None) or (
            c>0 and (type(a) is not str or not EVENT_ID.fullmatch(a)
                     or a.rsplit("_",1)[-1]!=str(c))):
        raise ValueError("invalid cursor or anchor")
    return c,a

class Observer:
    def __init__(self,conn,account,transport):
        if account not in ACCOUNTS:raise ValueError("invalid observer account")
        self.conn=conn
        self.account=account
        self.transport=transport
        # One private cache file, one account. Never silently change scope.
        self.conn.executescript("""
        CREATE TABLE IF NOT EXISTS observer_state(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1),
            account TEXT NOT NULL, cursor INTEGER NOT NULL, anchor TEXT);
        CREATE TABLE IF NOT EXISTS observed_runs(
            id TEXT PRIMARY KEY, task_id TEXT NOT NULL, agent TEXT NOT NULL,
            status TEXT NOT NULL, version INTEGER NOT NULL, updated_at TEXT NOT NULL);
        """)
        row=self.conn.execute("SELECT account FROM observer_state").fetchone()
        if row and row[0]!=account:raise ValueError("cache scope mismatch")

    def _get(self,path):
        status,body=self.transport(path)
        if type(body) is not dict:raise ValueError("invalid observer response")
        return status,body

    def _check_identity(self):
        status,body=self._get("/api/whoami")
        if (status!=200 or body.get("actor")!=self.account
                or body.get("scope")!="full"
                or body.get("role")!=("owner" if self.account=="jihun" else "agent")):
            raise PermissionError("observer identity mismatch")

    @contextmanager
    def _commit(self,expected):
        # Network I/O happens before this short transaction. Concurrent
        # observers cannot replace a newer cursor or change account scope.
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            current=self.conn.execute("SELECT account,cursor,anchor FROM observer_state").fetchone()
            if current!=expected:raise ValueError("observer cursor changed; poll again")
            yield
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    def _baseline(self,reason,expected):
        code,b=self._get("/api/events/baseline")
        if (code!=200 or b.get("execution_authority") is not False
                or b.get("baseline_only") is not True):
            raise ValueError("baseline unavailable")
        cursor,anchor=cursor_pair(b)
        runs=b.get("runs")
        if type(runs) is not list or len(runs)>5000:raise ValueError("invalid runs")
        rows=[];seen=set()
        for r in runs:
            if (type(r) is not dict or set(r)!=FIELDS or type(r["id"]) is not str
                    or not RUN_ID.fullmatch(r["id"]) or r["id"] in seen
                    or type(r["agent"]) is not str or not r["agent"] or len(r["agent"])>128
                    or (self.account!="jihun" and r["agent"]!=self.account)
                    or type(r["status"]) is not str or r["status"] not in STATES
                    or not integer(r["version"],1)
                    or type(r["task_id"]) is not str or not r["task_id"] or len(r["task_id"])>80
                    or type(r["updated_at"]) is not str or not r["updated_at"] or len(r["updated_at"])>64):
                raise ValueError("invalid scoped run")
            seen.add(r["id"])
            rows.append(tuple(r[k] for k in ("id","task_id","agent","status","version","updated_at")))
        self._check_identity()
        with self._commit(expected):
            self.conn.execute("DELETE FROM observed_runs")
            self.conn.executemany("INSERT INTO observed_runs VALUES(?,?,?,?,?,?)",rows)
            self.conn.execute("INSERT OR REPLACE INTO observer_state VALUES(1,?,?,?)",
                              (self.account,cursor,anchor))
        return {"state":reason,"cursor":cursor,"count":len(rows),"execution_allowed":False}

    def poll_once(self):
        # Serialize externally (single worker); cache uses transactions. On any
        # error the caller must treat the previous observations as stale.
        self._check_identity()
        row=self.conn.execute("SELECT account,cursor,anchor FROM observer_state").fetchone()
        if row is None:return self._baseline("baseline",None)
        account,since,anchor=row
        if account!=self.account:raise PermissionError("cache scope changed")
        query={"since":since,"limit":200}
        if anchor is not None:query["anchor"]=anchor
        code,b=self._get("/api/events?"+urllib.parse.urlencode(query))
        if code==409 and b.get("resync_required") is True:
            return self._baseline("resynced",row)
        if code!=200 or b.get("execution_authority") is not False:raise ValueError("event response unavailable")
        if b.get("resync_required") is True or since==0:
            return self._baseline("resynced",row)
        cursor,next_anchor=cursor_pair(b)
        if cursor<since or not integer(b.get("last_seq")) or b["last_seq"]<cursor:
            raise ValueError("invalid event range")
        events=b.get("events")
        if type(events) is not list or len(events)>200:raise ValueError("invalid events")
        previous=since
        run_change=False
        for e in events:
            if (type(e) is not dict or not integer(e.get("seq"),1)
                    or not previous<e["seq"]<=cursor or type(e.get("type")) is not str):
                raise ValueError("invalid event sequence")
            previous=e["seq"]
            if e["type"].startswith("run."):
                if e.get("execution_authority") is not False:raise ValueError("unsafe observation")
                run_change=True
        # Refresh current authorized snapshot when run events occur. Never
        # replay event payloads as commands. A pruned run disappears on refresh.
        if run_change:return self._baseline("updated",row)
        self._check_identity()
        with self._commit(row):
            self.conn.execute("UPDATE observer_state SET cursor=?,anchor=? WHERE singleton=1",(cursor,next_anchor))
        return {"state":"no_run_change","cursor":cursor,"execution_allowed":False}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

def local_transport(key,port):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    def get(path):
        if not path.startswith("/api/") or "//" in path:raise ValueError("invalid fixed API path")
        request=urllib.request.Request("http://127.0.0.1:%d%s"%(port,path),
            headers={"x-api-key":key},method="GET")
        try:
            response=opener.open(request,timeout=5)
        except urllib.error.HTTPError as e:response=e
        with response:
            body=response.read(8*1024*1024+1)
            if len(body)>8*1024*1024:raise ValueError("response too large")
            return response.status,json.loads(body)
    return get

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--account",choices=sorted(ACCOUNTS),required=True)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--port",type=int,default=8788)
    args=p.parse_args()
    key=os.environ.get("JHQ_OBSERVER_KEY","")
    if not key or not 1<=args.port<=65535:
        print("observer disabled: missing key or invalid port",file=sys.stderr);return 2
    os.umask(0o077)
    # Host operator must provision a private cache directory and serialize
    # timer invocations. Never accept an arbitrary URL or store credentials.
    if (args.cache.is_symlink() or not args.cache.parent.is_dir()
            or args.cache.parent.stat().st_mode & 0o077
            or (args.cache.exists() and (not args.cache.is_file() or args.cache.stat().st_mode & 0o077))):
        print("observer disabled: invalid cache path",file=sys.stderr);return 2
    try:
        conn=sqlite3.connect(args.cache,timeout=5)
        try:
            print(json.dumps(Observer(conn,args.account,local_transport(key,args.port)).poll_once()))
        finally:conn.close()
        return 0
    except (OSError,ValueError,sqlite3.Error,PermissionError):
        print("observer unavailable; prior cache is stale",file=sys.stderr);return 1

if __name__=="__main__":sys.exit(main())
