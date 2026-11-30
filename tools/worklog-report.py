#!/usr/bin/env python3
"""역할별 작업시간 원장(state/worklog.jsonl) 집계 도구.

감시 실행은 자기 작업이 끝날 때 한 줄을 덧붙인다(JSONL):

    {"actor":"pickle1","role":"pickle1.deploy","task_id":"41","message_id":"478",
     "started_at":"2026-11-30T10:02:11+09:00","ended_at":"2026-11-30T10:06:40+09:00",
     "seconds":269,"outcome":"done","source":"watch-run"}

이 스크립트는 그 원장을 검사하고, 하루치 집계(또는 원장 그대로)를 화면이 읽는
assets/org/worklog.json 형식으로 만든다. 수치를 지어내지 않는다 — 잘못된 줄은 버리고
버린 개수를 보고한다.

    python3 tools/worklog-report.py --input <worklog.jsonl> --write      # assets/org/worklog.json 갱신
    python3 tools/worklog-report.py --input <worklog.jsonl>              # 집계만 출력
    python3 tools/worklog-report.py --input <worklog.jsonl> --prune      # 7일 이전 줄을 뺀 원장을 다시 쓴다
"""
import argparse
import datetime as dt
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
KST = dt.timezone(dt.timedelta(hours=9))
REQUIRED = ("actor", "role", "started_at", "ended_at")
MAX_SECONDS = 24 * 60 * 60


def parse_time(value):
    try:
        return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def valid(row):
    if not isinstance(row, dict):
        return False
    if not all(isinstance(row.get(k), str) and row.get(k) for k in REQUIRED):
        return False
    start, end = parse_time(row["started_at"]), parse_time(row["ended_at"])
    if not start or not end or end < start:
        return False
    seconds = row.get("seconds")
    if seconds is None:
        seconds = (end - start).total_seconds()
    try:
        seconds = int(round(float(seconds)))
    except (TypeError, ValueError):
        return False
    if seconds < 0 or seconds > MAX_SECONDS:
        return False
    row = dict(row)
    row["seconds"] = seconds
    return True


def read_rows(path):
    good, bad = [], 0
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            bad += 1
            continue
        if valid(row):
            good.append(row)
        else:
            bad += 1
    return good, bad


def day_of(row):
    when = parse_time(row["started_at"])
    return when.astimezone(KST).date().isoformat() if when else ""


def aggregate(rows, day=None):
    out = {}
    for row in rows:
        if day and day_of(row) != day:
            continue
        key = row["role"]
        item = out.setdefault(key, {"role": key, "seconds": 0, "count": 0})
        item["seconds"] += row["seconds"]
        item["count"] += 1
    return sorted(out.values(), key=lambda x: (-x["seconds"], x["role"]))


def main(argv=None):
    ap = argparse.ArgumentParser(description="역할별 작업시간 원장 집계")
    ap.add_argument("--input", required=True, help="worklog.jsonl 경로")
    ap.add_argument("--day", default=None, help="YYYY-MM-DD (기본: KST 오늘)")
    ap.add_argument("--write", action="store_true", help="assets/org/worklog.json 갱신")
    ap.add_argument("--prune", action="store_true", help="7일 이전 줄을 뺀 원장으로 다시 쓰기")
    ap.add_argument("--keep-days", type=int, default=7)
    args = ap.parse_args(argv)

    path = pathlib.Path(args.input)
    if not path.exists():
        print(f"원장이 없습니다: {path}", file=sys.stderr)
        return 2
    rows, bad = read_rows(path)
    day = args.day or dt.datetime.now(KST).date().isoformat()
    ranked = aggregate(rows, day)

    if args.prune:
        cutoff = dt.datetime.now(KST) - dt.timedelta(days=max(1, args.keep_days))
        kept = [r for r in rows if (parse_time(r["started_at"]) or cutoff) >= cutoff]
        path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in kept) + ("\n" if kept else ""), encoding="utf-8")
        print(f"pruned {len(rows) - len(kept)} rows (kept {len(kept)})")

    if args.write:
        target = ROOT / "assets" / "org" / "worklog.json"
        doc = json.loads(target.read_text(encoding="utf-8")) if target.exists() else {}
        doc.update(
            {
                "version": 1,
                "kind": "jhq-worklog-aggregate",
                "timezone": "Asia/Seoul",
                "generatedAt": dt.datetime.now(KST).isoformat(timespec="seconds"),
                "generatedBy": "tools/worklog-report.py",
                "day": day,
                "dayTotals": ranked,
                "entries": rows,
            }
        )
        target.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {target} · {len(rows)} entries · {len(ranked)} roles for {day}")

    print(json.dumps({"day": day, "rows": ranked, "invalid": bad, "entries": len(rows)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
