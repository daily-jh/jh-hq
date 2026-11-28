#!/usr/bin/env python3
"""Sync local office/ pipeline state with the jh-hq AWS API (with idempotency guard)."""
import argparse
import hashlib
import json
import os
import pathlib
import sys
import urllib.request

DEFAULT_API_BASE = "https://15-165-23-228.sslip.io"
CACHE_PATH = pathlib.Path(__file__).resolve().parent.parent / "workspace" / ".sync_cache.json"


def load_cache() -> dict:
    if CACHE_PATH.exists():
        try:
            return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_cache(cache: dict) -> None:
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")


def request(base_url: str, api_key: str, method: str, path: str, payload: dict | None = None) -> dict:
    url = base_url.rstrip("/") + path
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("x-api-key", api_key)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync agent status/task/message to jh-hq AWS API")
    parser.add_argument("--agent", required=True, help="Agent id (e.g. gpt, pickle1, pickle2)")
    parser.add_argument("--status", choices=["working", "busy", "meeting", "approval", "idle", "offline"])
    parser.add_argument("--task", help="Current task summary text")
    parser.add_argument("--room", default="ceo", choices=["ceo", "lounge"], help="Chat room for log message")
    parser.add_argument("--message", help="Optional log message to post")
    parser.add_argument("--idempotency-key", help="Optional key to prevent duplicate sends on retry")
    parser.add_argument("--api-base", default=os.environ.get("PICKLE_HQ_API_URL", DEFAULT_API_BASE))
    args = parser.parse_args()

    api_key = os.environ.get("PICKLE_HQ_API_KEY")
    if not api_key:
        print("Error: PICKLE_HQ_API_KEY environment variable is required.", file=sys.stderr)
        return 1

    dedup_raw = json.dumps(
        {
            "key": args.idempotency_key or "",
            "agent": args.agent,
            "status": args.status or "",
            "task": args.task or "",
            "room": args.room,
            "message": args.message or "",
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    dedup_hash = hashlib.sha256(dedup_raw.encode("utf-8")).hexdigest()[:16]
    cache_key = args.idempotency_key or dedup_hash
    cache = load_cache()

    if cache.get(cache_key):
        print(json.dumps({"ok": True, "idempotent_skip": True, "cache_key": cache_key}, ensure_ascii=False))
        return 0

    result = {"ok": True, "idempotent_skip": False, "cache_key": cache_key}

    if args.status or args.task:
        patch_body = {}
        if args.status:
            patch_body["status"] = "working" if args.status in ("busy", "approval") else args.status
        if args.task:
            prefix = "[승인대기] " if args.status == "approval" and not args.task.startswith("[승인대기]") else ""
            patch_body["task_summary"] = prefix + args.task
        result["agent"] = request(args.api_base, api_key, "PATCH", f"/api/agents/{args.agent}", patch_body)

    if args.message:
        result["message"] = request(
            args.api_base,
            api_key,
            "POST",
            "/api/messages",
            {"sender": args.agent, "room": args.room, "text": args.message},
        )

    cache[cache_key] = dedup_hash
    save_cache(cache)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
