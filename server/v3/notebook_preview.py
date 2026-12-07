#!/usr/bin/env python3
"""Notebook Preview pilot: fixed public source plan and optional read-only probe.

No remote writes, uploads, model calls, credentials in output or background
scheduling. Not a production credential broker. Run the probe only in an
explicitly authorized personal-account environment with read-only ADC.
"""
import argparse
import hashlib
import json
import re

API = "https://notebook.googleapis.com/v1"
READONLY = "https://www.googleapis.com/auth/notebook.readonly"
PROJECT = re.compile(r"[a-z][a-z0-9-]{4,28}[a-z0-9]\Z")
PUBLIC_SOURCES = (
    ("API overview", "https://developers.google.com/notebook/docs"),
    ("MCP", "https://developers.google.com/notebook/docs/mcp"),
    ("Authentication", "https://developers.google.com/notebook/docs/authentication"),
    ("Source ingestion", "https://developers.google.com/notebook/docs/sources"),
    ("Quotas", "https://developers.google.com/notebook/docs/rate-limits"),
    ("Roadmap", "https://developers.google.com/notebook/docs/roadmap"),
)

def plan():
    """Fixed public URL candidates; no arbitrary file, private URL or content."""
    items = []
    for title,url in PUBLIC_SOURCES:
        key=hashlib.sha256(url.encode("utf-8")).hexdigest()
        items.append({"candidate_key":key,"data_class":"public",
                      "source":{"displayName":title,"webContent":{"url":url}}})
    return {"mode":"dry_run_only","suggested_notebook":"JH-HQ | Public AI development reference",
            "candidates":items,"write_allowed":False,"execution_allowed":False}

def summarize_readback(status, payload):
    """Never expose notebook metadata or server error body."""
    result={"mode":"readonly_probe","state":"unverified","http_status":None,
            "write_allowed":False,"execution_allowed":False}
    if type(status) is not int or not 100 <= status <= 599:
        return result
    result["http_status"]=status
    if status==200 and isinstance(payload,dict):
        items=payload.get("notebooks",[])
        if isinstance(items,list) and len(items)<=1 and all(
            isinstance(x,dict) and isinstance(x.get("name"),str)
            and re.fullmatch(r"notebooks/[A-Za-z0-9_-]{1,128}",x["name"])
            for x in items
        ) and (not payload.get("nextPageToken") or isinstance(payload["nextPageToken"],str)):
            result["state"]="readback_verified"
            result["visible_on_sample_page"]=len(items)
            result["has_more"]=bool(payload.get("nextPageToken"))
    elif status in (401,403):
        result["state"]="authorization_required"
    elif status==429:
        result["state"]="quota_or_rate_limited"
    return result

def probe(project):
    if not isinstance(project,str) or not PROJECT.fullmatch(project):
        raise ValueError("invalid project id")
    # Imported only for the explicitly selected host probe; offline tests
    # require standard library only. No login or credential setup here.
    import google.auth
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2.credentials import Credentials
    credentials,_=google.auth.default(scopes=[READONLY])
    # Reject service accounts and other non-user credential types.
    # Explicit grant inspection fails closed for broad/unknown grants.
    if not isinstance(credentials,Credentials):
        raise ValueError("personal user ADC required")
    with AuthorizedSession(credentials,max_refresh_attempts=0) as session:
        # Refresh if needed before sending a request, then require the exact
        # Notebook read-only scope (cloud-platform may be needed for ADC).
        from google.auth.transport.requests import Request
        if not credentials.valid:
            credentials.refresh(Request())
        granted=set(credentials.granted_scopes or ())
        if READONLY not in granted or not granted <= {READONLY,"https://www.googleapis.com/auth/cloud-platform","openid","https://www.googleapis.com/auth/userinfo.email","https://www.googleapis.com/auth/userinfo.profile"}:
            raise ValueError("read-only grant not independently confirmed")
        response=session.get(API+"/notebooks",params={"pageSize":1,"filter":"notebook.is_owner = true"},
                             headers={"x-goog-user-project":project},
                             timeout=15,allow_redirects=False)
        body=None
        if response.status_code==200 and len(response.content)<=262144:
            body=response.json()
        return summarize_readback(response.status_code,body)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-project",help="opt-in read-only probe, existing user ADC required")
    args=parser.parse_args()
    if args.check_project:
        try:
            result=probe(args.check_project)
        except Exception:
            # Do not emit credential exceptions, URLs or remote response body.
            result={"mode":"readonly_probe","state":"unverified",
                    "write_allowed":False,"execution_allowed":False}
        print(json.dumps(result,ensure_ascii=False))
        return 0 if result["state"]=="readback_verified" else 1
    print(json.dumps(plan(),ensure_ascii=False,indent=2))
    return 0

if __name__=="__main__":
    raise SystemExit(main())
