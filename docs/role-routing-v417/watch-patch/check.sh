#!/bin/sh
# 🏢 피클 합동 비서실 메시지 감시 — check.sh (V4.17 역할 라우팅 초안)
#
#   기존과 같은 계약: 표준출력에 pending JSON 을 내고 exit 0 이면 런이 열린다. 아니면 exit 1.
#   달라진 점
#     ① sender != pickle1 인 모든 메시지를 pending 에 담지 않는다.
#        - 역할 태그([pickle1.deploy] 등) → state/inbox/<role>.json 으로 라우팅
#        - 대표(jihun) 지시·@피클1 멘션·pickle1 하위 역할 → pending (런이 처리)
#        - GPT 시스템/자동 보고 → silent 로 집계만 하고 런을 열지 않는다
#     ② 큐를 비우지 않는다 — inbox 는 처리 전까지 남는다(미처리분이 보인다).
#     ③ 모든 유입은 state/inbox/_log.jsonl 에 한 줄씩 남는다(누가 무엇을 언제 보냈는지).
#
#   역할 목록은 assets/org/roster.json 의 18직무와 같다. 편제가 바뀌면 이 표도 같이 고친다
#   (tests/roster-ssot-v417.test.js 가 이 파일의 표를 편제와 대조한다).
set -eu
python3 - <<'PY'
import json, os, sys, time, urllib.request
from pathlib import Path

BASE_URL = "https://15-165-23-228.sslip.io"
API_KEY = "pk_xjpmF1Ra6rpQSYd3vJgwXBKySmiXF9ypQQQseS-D3U8"
STATE = Path("state/cursor.json")
INBOX = Path("state/inbox")
ROLE_PARENT = {
    "gpt.plan": "gpt", "gpt.ux": "gpt", "gpt.coord": "gpt",
    "pickle1.infra": "pickle1", "pickle1.security": "pickle1", "pickle1.deploy": "pickle1",
    "pickle2.qa": "pickle2", "pickle2.schedule": "pickle2", "pickle2.life": "pickle2",
    "claude.fe": "claude", "claude.be": "claude", "claude.api": "claude",
    "notion.docs": "notion", "notion.db": "notion", "notion.knowledge": "notion",
    "gemini.research": "gemini", "gemini.analysis": "gemini", "gemini.strategy": "gemini",
}
MENTIONS = {"pickle1": "pickle1", "피클1": "pickle1", "pickle2": "pickle2", "피클2": "pickle2",
            "gpt": "gpt", "지피티": "gpt", "claude": "claude", "클로드": "claude",
            "notion": "notion", "노션": "notion", "gemini": "gemini", "제미나이": "gemini"}
SILENT = ("[시스템 보고]", "[자동 보고]", "[운영 보고]", "[점검 보고]", "[시스템 점검]")
MAX_TEXT = 4000


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def append_log(rows):
    if not rows:
        return
    INBOX.mkdir(parents=True, exist_ok=True)
    with (INBOX / "_log.jsonl").open("a", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def role_of(text):
    """본문 맨 앞쪽의 [역할id] 태그를 찾는다."""
    body = str(text or "").lstrip()
    for _ in range(3):
        if not body.startswith("["):
            break
        end = body.find("]")
        if end < 0:
            break
        tag = body[1:end].strip()
        if tag in ROLE_PARENT:
            return tag
        body = body[end + 1:].lstrip()
    return ""


def mentioned(text, mentions):
    found = set()
    for value in mentions or []:
        key = str(value).strip().lstrip("@").lower().replace(" ", "")
        if key in MENTIONS:
            found.add(MENTIONS[key])
    body = str(text or "")
    for word, account in MENTIONS.items():
        if "@" + word in body:
            found.add(account)
    if "@전체" in body or "@all" in body:
        found.update({"gpt", "pickle1", "pickle2", "claude", "notion", "gemini"})
    return found


def route(msg):
    """(kind, target, role) — kind: pending | inbox | silent"""
    sender = str(msg.get("sender") or "")
    text = str(msg.get("text") or "")
    role = role_of(text)
    if role:
        parent = ROLE_PARENT[role]
        return ("pending" if parent == "pickle1" else "inbox", role, role)
    who = mentioned(text, msg.get("mentions"))
    if sender == "jihun":
        return ("pending", "jihun", "")
    if "pickle1" in who:
        return ("pending", "pickle1", "")
    if who:
        return ("inbox", sorted(who)[0], "")
    if sender == "gpt" and (text.strip().startswith(SILENT) or text.lstrip().startswith(SILENT)):
        return ("silent", "gpt", "")
    return ("inbox", sender or "unknown", "")


try:
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {"last_id": 4}
    if not isinstance(state, dict) or not isinstance(state.get("last_id"), int):
        raise ValueError("invalid cursor state")
    if state.get("pending"):
        print(json.dumps({"pending": state["pending"]}, ensure_ascii=False))
        sys.exit(0)

    url = f"{BASE_URL}/api/messages?since={state['last_id']}&limit=50"
    req = urllib.request.Request(url, headers={
        "x-api-key": API_KEY,
        "Accept": "application/json",
        "Accept-Encoding": "identity",
        "User-Agent": "PickleOfficeWatch/1.1",
    })
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read(1_048_577)
    if len(raw) > 1_048_576:
        raise ValueError("response too large")
    data = json.loads(raw)
    msgs = data if isinstance(data, list) else data.get("messages", [])
    if not isinstance(msgs, list):
        raise ValueError("unexpected messages payload")

    max_id = state["last_id"]
    pending, routed, log = [], {}, []
    now = time.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    for m in msgs:
        mid = m.get("id")
        if isinstance(mid, int) and mid > max_id:
            max_id = mid
        if m.get("sender") == "pickle1":
            continue
        item = {
            "id": mid,
            "sender": m.get("sender"),
            "room": m.get("room"),
            "text": str(m.get("text") or "")[:MAX_TEXT],
            "mentions": m.get("mentions", []),
            "created_at": m.get("created_at"),
        }
        kind, target, role = route(item)
        item["route"] = kind
        item["target"] = target
        item["role"] = role
        item["received_at"] = now
        log.append(item)
        if kind == "pending":
            item["started_at"] = now
            pending.append(item)
        elif kind == "inbox":
            routed.setdefault(target, []).append(item)
        # kind == silent → 기록만 남기고 런을 열지 않는다

    for target, items in routed.items():
        path = INBOX / (target.replace("/", "_") + ".json")
        box = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"items": []}
        seen = {str(x.get("id")) for x in box.get("items", [])}
        box["items"] = [x for x in box.get("items", []) if str(x.get("id")) not in {str(i["id"]) for i in items}] + items
        box["updated_at"] = now
        box["unread"] = len(box["items"])
        save(path, box)

    append_log(log)
    updated = {"last_id": max_id}
    if pending:
        updated["pending"] = pending
        save(STATE, updated)
        print(json.dumps({"pending": pending}, ensure_ascii=False))
        sys.exit(0)
    if max_id != state["last_id"] or log:
        save(STATE, updated)
    sys.exit(1)
except (OSError, ValueError, TypeError, KeyError) as err:
    print(f"Office check failed: {err}", file=sys.stderr)
    sys.exit(2)
PY
