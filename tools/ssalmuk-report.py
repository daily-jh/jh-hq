#!/usr/bin/env python3
"""Explicit post-run reporting adapter. Does not run surveys, purchases or schedules."""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from v3.daily_room import _ssalmuk_metrics, _ssalmuk_details, _scan_sensitive

KST = timezone(timedelta(hours=9))
SLOTS = {
    "events": ({"events_applied"}, {"events"}, "경품 실행 후 보고"),
    "surveys": ({"today_points", "month_points", "joined_panels", "total_panels", "withdrawable_panels"}, {"panels"}, "설문 실행 후 보고"),
    "shopping": ({"today_points"}, set(), "쇼핑 적립 실행 후 보고"),
}
MAX_BYTES = 262144

class ReportError(Exception):
    pass

def make_payload(slot, observation, now=None):
    if slot not in SLOTS or not isinstance(observation, dict) or set(observation) - {"observed_at", "metrics", "details"}:
        raise ReportError("invalid_observation")
    try:
        observed = datetime.fromisoformat(observation["observed_at"].replace("Z", "+00:00"))
        now = now or datetime.now(timezone.utc)
        if observed.tzinfo is None or now.tzinfo is None or not 0 <= (now-observed).total_seconds() <= 900:
            raise ValueError()
        if observed.astimezone(KST).date() != now.astimezone(KST).date():
            raise ValueError()
    except (KeyError, AttributeError, ValueError, TypeError):
        raise ReportError("stale_or_invalid_observation_time") from None
    allowed_metrics, allowed_details, headline = SLOTS[slot]
    raw_metrics = observation.get("metrics", {})
    raw_details = observation.get("details", {})
    if not isinstance(raw_metrics, dict) or not isinstance(raw_details, dict):
        raise ReportError("invalid_fields")
    if set(raw_metrics) - allowed_metrics or set(raw_details) - allowed_details:
        raise ReportError("slot_field_mismatch")
    if not raw_metrics and not raw_details:
        raise ReportError("no_observed_fields")
    try:
        metrics = _ssalmuk_metrics(raw_metrics)
        details = _ssalmuk_details(raw_details)
        _scan_sensitive({"metrics": metrics, "details": details}, "categories")
    except Exception:
        raise ReportError("invalid_or_sensitive_observation") from None
    if "joined_panels" in metrics and "total_panels" in metrics and metrics["joined_panels"] > metrics["total_panels"]:
        raise ReportError("invalid_panel_counts")
    category = {"key": "ssalmuk", "status": "done", "headline": headline, "metrics": metrics}
    if raw_details:
        category["details"] = details
    return {"mode": "merge", "categories": [category]}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def client(base, key):
    p = urlsplit(base)
    if not p.hostname or p.username or p.password or p.query or p.fragment or p.path not in ("", "/"):
        raise ReportError("invalid_api_base")
    if p.scheme != "https" and not (p.scheme == "http" and p.hostname in ("127.0.0.1", "::1", "localhost")):
        raise ReportError("https_required")
    if not key or any(c in key for c in "\r\n"):
        raise ReportError("role_key_required")
    opener = build_opener(NoRedirect())
    def request(method, path, payload=None):
        data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
        req = Request(base.rstrip("/") + path, data=data, method=method,
                      headers={"x-api-key": key, "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with opener.open(req, timeout=12) as res:
                raw = res.read(MAX_BYTES+1)
                if len(raw) > MAX_BYTES:
                    raise ReportError("response_too_large")
                body = json.loads(raw)
                if not isinstance(body, dict):
                    raise ReportError("invalid_response")
                return body
        except HTTPError as exc:
            raise ReportError("http_" + str(exc.code)) from None
        except (URLError, TimeoutError, ValueError, OSError):
            raise ReportError("transport_or_response_unverified") from None
    return request

def preflight(request, actor):
    if actor not in ("pickle1", "pickle2"):
        raise ReportError("unsupported_actor")
    contract = request("GET", "/api/rooms/daily/contract")
    if not any(isinstance(c, dict) and c.get("key") == "ssalmuk" for c in contract.get("categories", [])):
        raise ReportError("manual_required_contract_missing")
    response = request("GET", "/api/daily/summary")
    reader = response.get("reader") or {}
    if reader.get("actor") != actor or reader.get("credential") != "role_key" or reader.get("can_write_summary") is not True:
        raise ReportError("manual_required_role_not_confirmed")
    if not isinstance(response.get("summary"), dict):
        raise ReportError("summary_unverified")
    return response

def publish(request, actor, payload):
    preflight(request, actor)
    # No automatic retry: an unknown POST outcome can already have committed.
    try:
        request("POST", "/api/daily/summary", payload)
        result = request("GET", "/api/daily/summary")
        if (result.get("reader") or {}).get("actor") != actor:
            raise ReportError("actor_changed")
        wanted = payload["categories"][0]
        saved = next(c for c in result["summary"]["categories"] if c.get("key") == "ssalmuk")
        if any(saved.get("metrics", {}).get(k) != v for k,v in wanted["metrics"].items()):
            raise ReportError("metric_readback_mismatch")
        if any(saved.get("details", {}).get(k) != v for k,v in wanted.get("details", {}).items()):
            raise ReportError("detail_readback_mismatch")
        return {"status": "reported", "actor": actor, "revision": result["summary"].get("revision")}
    except Exception:
        raise ReportError("write_or_readback_unverified_check_server_before_retry") from None

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor", choices=("pickle1","pickle2"), required=True)
    parser.add_argument("--slot", choices=tuple(SLOTS))
    parser.add_argument("--input", type=Path, help="fresh observation JSON (local private file)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="read-only contract and role check")
    mode.add_argument("--send", action="store_true", help="explicitly publish actual observed data")
    args = parser.parse_args(argv)
    try:
        if args.check:
            preflight(client(os.environ.get("JHQ_SSALMUK_API_BASE",""), os.environ.get("JHQ_SSALMUK_ROLE_KEY","")), args.actor)
            result = {"status": "contract_and_role_ready", "actor": args.actor}
        else:
            if not args.input or not args.slot:
                raise ReportError("input_and_slot_required")
            with args.input.open("rb") as f:
                raw = f.read(MAX_BYTES+1)
            if len(raw)>MAX_BYTES:
                raise ReportError("input_too_large")
            payload = make_payload(args.slot, json.loads(raw))
            if args.send:
                result = publish(client(os.environ.get("JHQ_SSALMUK_API_BASE",""), os.environ.get("JHQ_SSALMUK_ROLE_KEY","")), args.actor, payload)
            else:
                result = {"status": "validated_dry_run", "actor": args.actor, "slot": args.slot, "sent": False}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (ReportError, OSError, ValueError):
        exc = sys.exc_info()[1]
        print(json.dumps({"status": "manual_required", "reason": str(exc) if isinstance(exc, ReportError) else "invalid_or_unreadable_input"}, ensure_ascii=False))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
