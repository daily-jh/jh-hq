#!/usr/bin/env python3
"""Sync local office/ pipeline state with the jh-hq AWS API."""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

DEFAULT_API_BASE = "https://15-165-23-228.sslip.io"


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
    parser.add_argument("--agent", required=True, help="Agent id (e.g. gpt, pickle1, pickle2, claude)")
    parser.add_argument("--status", choices=["online", "busy", "meeting", "approval", "idle", "offline"])
    parser.add_argument("--task", help="Current task or speech bubble text")
    parser.add_argument("--room", default="ceo", choices=["ceo", "lounge"], help="Chat room for log message")
    parser.add_argument("--message", help="Optional log message to post")
    parser.add_argument("--api-base", default=os.environ.get("PICKLE_HQ_API_URL", DEFAULT_API_BASE))
    args = parser.parse_args()

    api_key = os.environ.get("PICKLE_HQ_API_KEY")
    if not api_key:
        print("Error: PICKLE_HQ_API_KEY environment variable is required.", file=sys.stderr)
        return 1

    if args.status or args.task:
        patch_body = {}
        if args.status:
            patch_body["status"] = args.status
        if args.task:
            patch_body["task"] = args.task
            patch_body["speech"] = args.task
        res = request(args.api_base, api_key, "PATCH", f"/api/agents/{args.agent}", patch_body)
        print("agent updated:", json.dumps(res, ensure_ascii=False))

    if args.message:
        msg_res = request(
            args.api_base,
            api_key,
            "POST",
            "/api/messages",
            {"sender": args.agent, "room": args.room, "text": args.message},
        )
        print("message posted:", json.dumps(msg_res, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
