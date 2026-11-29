"""JH-HQ V3.0 — HTTP 서버 기동 진입점.

    python3 -m v3.run                 # systemd(jhq-v3.service) 표준 기동
    JHQ_V3_ENV_FILE=/etc/jhq/v3.env python3 -m v3.run

설정은 `v3.config` 가 읽는다(환경변수 우선, `JHQ_V3_ENV_FILE` 이 있으면 그 파일도 읽는다).
비밀키 값은 로그에 남기지 않고, 기동 요약(`as_public_dict`)만 journald 에 한 줄 남긴다.
이 프로세스는 운영 `:8787`/`:8788` 과 DB 를 공유하지 않는다(포트 8789, staging SQLite).
"""
from __future__ import annotations

import os
import signal
import sys
from typing import Optional

from . import config
from .http_api import Authenticator, V3Api, V3HTTPServer, serve


def build_api(env_file: Optional[str] = None) -> V3Api:
    settings = config.get_settings(env_file=env_file or os.environ.get("JHQ_V3_ENV_FILE") or None)
    settings.assert_startable()
    return V3Api(
        db_path=settings.db_path,
        authenticator=Authenticator.from_settings(settings),
        settings=settings,
    )


def main(argv: Optional[list] = None) -> int:
    api = build_api()
    settings = api.settings
    assert settings is not None
    server: V3HTTPServer = serve(api)
    host, port = server.server_address[0], server.server_address[1]

    def _stop(signum, _frame):  # pragma: no cover - signal path
        print("jhq-v3: 종료 신호 %s" % signum, file=sys.stderr, flush=True)
        import threading

        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    print(
        "jhq-v3: listening %s:%s %s"
        % (host, port, json_public(settings.as_public_dict())),
        file=sys.stderr,
        flush=True,
    )
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
    return 0


def json_public(payload: dict) -> str:
    import json

    return json.dumps(payload, ensure_ascii=False, sort_keys=True)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
