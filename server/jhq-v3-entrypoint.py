#!/usr/bin/env python3
"""JH-HQ V3 일상업무 보고창 — 설치본 기동 진입점(`/opt/jhq-v3/run.py`).

`server/v3/run.py`(패키지 안)로 넘기는 얇은 실행 파일이다. systemd 유닛
(`server/jhq-v3.service`)의 `ExecStart=/usr/bin/python3 /opt/jhq-v3/run.py` 가 이 파일을
실행하며, 같은 디렉터리의 `v3/` 패키지를 import 한다.

직접 실행: `sudo -u jhqv3 JHQ_V3_ENV_FILE=/etc/jhq/v3.env python3 /opt/jhq-v3/run.py`
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from v3.run import main  # noqa: E402  (경로를 먼저 넣어야 한다)

if __name__ == "__main__":
    raise SystemExit(main())
