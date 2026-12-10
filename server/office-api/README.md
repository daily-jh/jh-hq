# office-api (Node :8787) 운영 코드 사본

사무실 서버(toss-server, `~/office-api`)에서 실제로 돌아가는 `server.js`를 **읽기 전용으로 복사**한 것. 2026-12-10 시스템 정리 1단계.

| 항목 | 값 |
|---|---|
| server.js sha256 (서버 실측) | `37cc14752a9598c241478918299ae9fd9f3eb671c6eb34b40cbf0582c20680a4` |
| 줄 수 | 448 |
| 비밀값 검사 | 서버에서 0건, 저장소 사본에서 재검사 0건 |
| 서버 변경 | 없음 (백업 `server.js.bak-import-20261210`만 생성, 재시작 없음) |

- 이 파일에는 기존 패치가 이미 합쳐져 있다: 역할키 발신자 고정(12-02), 상황판 읽기 키(BOARD_READ_PATCH), GPT 멘션 파생(GPT_MENTION_DERIVE), 법정 키 처리. 역할키 값은 서버의 `/etc/jhq/upgrade.env`에만 있다.
- 환경변수(값은 서버 `.env`에만): `API_KEY, PORT, HOST, ALLOWED_ORIGINS, DB_PATH, MCP_TOKEN, BOARD_READ_KEYS`. 예시는 `.env.example`.
- `notion-board.js`는 프로젝트 폴더의 `office-api/notion-board/` 사본이며 **운영본과의 일치는 아직 확인하지 않았다**(다음 확인 항목).
- 서버와 저장소 비교: 서버에서 `sha256sum ~/office-api/server.js`가 위 값과 같으면 일치.
- 저장소에 두지 않는 것: 실제 API 키, 토큰, `data/` 의 DB.
