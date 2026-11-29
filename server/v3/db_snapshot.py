"""V3 staging SQLite 스냅샷 — 설치 스크립트의 롤백 백업용(표준 라이브러리만).

    python3 server/v3/db_snapshot.py <원본.sqlite3> <대상.sqlite3>

`sqlite3.Connection.backup()` 은 실행 중인 DB(WAL 포함)에서도 일관된 사본을 만든다.
대상은 600 권한으로 만들고, 실패하면 non-zero 로 끝나 설치 스크립트가 'DB 백업 없음'을
알리고 진행 여부를 판단하게 한다.
"""
from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path


def snapshot(source: str, target: str) -> None:
    src_path = Path(source)
    if not src_path.is_file():
        raise SystemExit("원본 DB가 없습니다: %s" % source)
    dst_path = Path(target)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    if dst_path.exists():
        dst_path.unlink()
    source_conn = sqlite3.connect(str(src_path), timeout=10.0)
    target_conn = sqlite3.connect(str(dst_path))
    try:
        source_conn.backup(target_conn)
        target_conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        target_conn.close()
        source_conn.close()
    os.chmod(dst_path, 0o600)


def main(argv: list) -> int:
    if len(argv) != 2:
        print("사용법: db_snapshot.py <원본.sqlite3> <대상.sqlite3>", file=sys.stderr)
        return 2
    snapshot(argv[0], argv[1])
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
