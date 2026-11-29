"""설치 스크립트 테스트 전용: 롤백이 DB까지 되돌리는지 확인할 표식을 남긴다.

    JHQ_V3_INSTALL_SELFTEST_FAILURE=1 일 때만 설치 스크립트가 부른다(운영에서는 쓰지 않는다).
    python3 server/v3/selftest_marker.py <v3.sqlite3>
"""
from __future__ import annotations

import sqlite3
import sys


def main(argv: list) -> int:
    if len(argv) != 1:
        print("사용법: selftest_marker.py <v3.sqlite3>", file=sys.stderr)
        return 2
    conn = sqlite3.connect(argv[0], timeout=10)
    try:
        conn.execute(
            "INSERT INTO v3_events(type, aggregate_id, actor, payload_json, created_at) "
            "VALUES ('selftest.rollback_marker','install','selftest','{}',datetime('now'))"
        )
        conn.commit()
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
