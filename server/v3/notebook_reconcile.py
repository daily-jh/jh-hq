"""Read-only classification of fixed public Notebook source candidates.

Consumes an already authorized source-list snapshot for ONE approved notebook.
Never creates a notebook/source, reads credentials or performs network I/O.
Pagination is not atomic; even a complete scan is not a write reservation.
"""
import re
from .notebook_preview import plan

RESOURCE=re.compile(r"notebooks/[A-Za-z0-9_-]{1,128}\Z")
SOURCE_ID=re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
STATES={"ACTIVE":"active","PROCESSING":"processing","FAILED":"failed"}

def reconcile(notebook, pages, *, destination_verified=False):
    if destination_verified is not True or type(notebook) is not str or not RESOURCE.fullmatch(notebook):
        raise PermissionError("approved destination required")
    if type(pages) is not list or not 1<=len(pages)<=20:
        raise ValueError("invalid pages")
    # Trusted collector supplies requested page token separately, preserving
    # opaque token continuity. Never output page tokens or source names.
    expected=""
    seen_tokens=set()
    seen_ids=set()
    grouped={}
    for index,page in enumerate(pages):
        if (type(page) is not dict or set(page)!={"requested_token","response"}
                or type(page["requested_token"]) is not str
                or page["requested_token"]!=expected or expected in seen_tokens):
            raise ValueError("page continuity mismatch")
        seen_tokens.add(expected)
        body=page["response"]
        if type(body) is not dict:
            raise ValueError("invalid source response")
        rows=body.get("sources",[])
        token=body.get("nextPageToken","")
        if type(rows) is not list or len(rows)>100 or type(token) is not str or len(token)>8192:
            raise ValueError("invalid pagination")
        if index<len(pages)-1 and not token:
            raise ValueError("unexpected extra page")
        if token and token in seen_tokens:
            raise ValueError("pagination loop")
        for row in rows:
            if type(row) is not dict or type(row.get("name")) is not str:
                raise ValueError("invalid source")
            prefix=notebook+"/sources/"
            name=row["name"]
            if not name.startswith(prefix) or not SOURCE_ID.fullmatch(name[len(prefix):]) or name in seen_ids:
                raise ValueError("source identity conflict")
            seen_ids.add(name)
            url=row.get("originalUrl")
            if url is not None and type(url) is not str:
                raise ValueError("invalid source URL")
            if url:
                grouped.setdefault(url,[]).append(STATES.get(row.get("state"),"state_unknown"))
        expected=token
    complete=not expected
    items=[]
    for candidate in plan()["candidates"]:
        url=candidate["source"]["webContent"]["url"]
        matches=grouped.get(url,[])
        if len(matches)>1:
            state="duplicate_review"
        elif len(matches)==1:
            state=matches[0] if complete else "partial_match_review"
        else:
            state="not_observed" if complete else "incomplete_scan"
        items.append({"candidate_key":candidate["candidate_key"],"public_url":url,
                      "state":state,"matches":len(matches)})
    return {"state":"complete_scan" if complete else "incomplete_scan",
            "candidates":items,"write_allowed":False,"retry_allowed":False,
            "execution_allowed":False}
