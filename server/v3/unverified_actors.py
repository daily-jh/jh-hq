"""설치 스크립트 보조: env-merge 결과에서 '새로 만든 키' 계정 목록만 뽑는다.

    python3 server/v3/unverified_actors.py <env-report.json>   →  "gpt,notion"

값(키)은 읽지도 출력하지도 않는다 — env-merge 보고에는 actor 이름만 있다.
"""
from __future__ import annotations

import json
import sys


def main(argv: list) -> int:
    if len(argv) != 1:
        print("사용법: unverified_actors.py <env-report.json>", file=sys.stderr)
        return 2
    try:
        report = json.load(open(argv[0], encoding="utf-8"))
    except (OSError, ValueError):
        return 0
    actors = sorted({str(item.get("actor")) for item in report.get("generated", [])
                     if item.get("actor")}
                    | {str(actor) for actor in report.get("carried_generated", [])})
    print(",".join(actors))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
